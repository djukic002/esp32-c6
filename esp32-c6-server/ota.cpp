#include "ota.h"

#include <HTTPClient.h>
#include <Update.h>
#include <esp_ota_ops.h>
#include <mbedtls/sha256.h>

namespace {
constexpr uint32_t IDLE_TIMEOUT_MS = 5000;
constexpr uint32_t TRANSFER_TIMEOUT_MS = 120000;

bool writeAndVerify(HTTPClient& http, const FirmwareUpdate& request) {
  auto* stream = http.getStreamPtr();
  if (!stream) {
    return false;
  }

  mbedtls_sha256_context sha;
  mbedtls_sha256_init(&sha);
  bool ok = mbedtls_sha256_starts(&sha, 0) == 0;
  uint8_t buffer[1024];
  size_t remaining = request.sizeBytes;
  const uint32_t started = millis();
  uint32_t lastProgress = started;

  while (ok && remaining > 0 && millis() - started < TRANSFER_TIMEOUT_MS) {
    const int available = stream->available();
    if (available <= 0) {
      if (!http.connected() || millis() - lastProgress >= IDLE_TIMEOUT_MS) {
        break;
      }
      delay(1);
      continue;
    }

    const size_t count = min(min(static_cast<size_t>(available), sizeof(buffer)), remaining);
    const int bytesRead = stream->read(buffer, count);
    if (bytesRead <= 0) {
      break;
    }
    ok = Update.write(buffer, bytesRead) == static_cast<size_t>(bytesRead) &&
         mbedtls_sha256_update(&sha, buffer, bytesRead) == 0;
    remaining -= bytesRead;
    lastProgress = millis();
  }

  uint8_t digest[32];
  ok = ok && remaining == 0 && mbedtls_sha256_finish(&sha, digest) == 0;
  mbedtls_sha256_free(&sha);

  if (!ok) {
    Serial.println("[OTA] Download or flash write failed");
    return false;
  }
  if (memcmp(digest, request.sha256, sizeof(digest)) != 0) {
    Serial.println("[OTA] SHA-256 mismatch");
    return false;
  }
  return true;
}
}

bool firmwareFitsOtaPartition(size_t sizeBytes) {
  const esp_partition_t* partition = esp_ota_get_next_update_partition(nullptr);
  const esp_partition_t* running = esp_ota_get_running_partition();
  return partition && running && partition->address != running->address &&
         sizeBytes > 0 && sizeBytes <= partition->size;
}

bool updateFirmware(const FirmwareUpdate& request) {
  Serial.printf("[OTA] Receiving firmware %s\n", request.version.c_str());
  HTTPClient http;
  http.setConnectTimeout(IDLE_TIMEOUT_MS);
  http.setTimeout(IDLE_TIMEOUT_MS);
  http.useHTTP10(true);
  const char* headers[] = {"Content-Encoding", "Transfer-Encoding"};
  if (!http.begin(request.url)) {
    Serial.println("[OTA] Could not initialize HTTP connection");
    return false;
  }
  http.collectHeaders(headers, 2);

  const int status = http.GET();
  const int length = http.getSize();
  if (status != HTTP_CODE_OK || length <= 0 || static_cast<size_t>(length) != request.sizeBytes ||
      http.header("Transfer-Encoding").length() || http.header("Content-Encoding").length()) {
    Serial.println("[OTA] Unexpected download response or content length");
    http.end();
    return false;
  }
  if (!firmwareFitsOtaPartition(request.sizeBytes) || !Update.begin(request.sizeBytes, U_FLASH)) {
    Serial.println("[OTA] Could not open the OTA partition for writing");
    http.end();
    return false;
  }

  const bool verified = writeAndVerify(http, request);
  http.end();
  if (!verified) {
    Update.abort();
    return false;
  }
  if (!Update.end()) {
    Serial.println("[OTA] Could not finalize OTA");
    Update.abort();
    return false;
  }
  return true;
}
