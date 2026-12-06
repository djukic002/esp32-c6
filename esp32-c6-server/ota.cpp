#include "ota.h"

#include <HTTPClient.h>
#include <Preferences.h>
#include <Update.h>
#include <esp_ota_ops.h>
#include <esp_random.h>
#include <mbedtls/sha256.h>

namespace {
constexpr uint32_t IDLE_TIMEOUT_MS = 5000;
constexpr uint32_t TRANSFER_TIMEOUT_MS = 120000;

enum class Outcome : uint8_t { Pending, Verified, Download, Integrity, Flash, Persistence };
struct OtaRecord {
  uint32_t attemptId;
  uint32_t partitionAddress;
  char previousBootId[33];
  char targetVersion[129];
  Outcome outcome;
};

Preferences preferences;
bool preferencesReady = false;
char bootId[33];
OtaRecord record{};

bool saveRecord(const OtaRecord& next) {
  return preferencesReady && preferences.putBytes("attempt-v2", &next, sizeof(next)) == sizeof(next);
}

bool failAttempt(Outcome reason) {
  record.outcome = reason;
  if (!saveRecord(record)) {
    Serial.println("[OTA] Could not persist failure. Status retains it until reboot");
  }
  return false;
}

Outcome writeAndVerify(HTTPClient& http, const FirmwareUpdate& request) {
  auto* stream = http.getStreamPtr();
  if (!stream) {
    return Outcome::Download;
  }

  mbedtls_sha256_context sha;
  mbedtls_sha256_init(&sha);
  Outcome result = mbedtls_sha256_starts(&sha, 0) == 0 ? Outcome::Verified : Outcome::Integrity;
  uint8_t buffer[1024];
  size_t remaining = request.sizeBytes;
  const uint32_t started = millis();
  uint32_t lastProgress = started;

  while (result == Outcome::Verified && remaining > 0 && millis() - started < TRANSFER_TIMEOUT_MS) {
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
    if (Update.write(buffer, bytesRead) != static_cast<size_t>(bytesRead)) {
      result = Outcome::Flash;
    } else if (mbedtls_sha256_update(&sha, buffer, bytesRead) != 0) {
      result = Outcome::Integrity;
    }
    remaining -= bytesRead;
    lastProgress = millis();
  }

  uint8_t digest[32];
  if (result == Outcome::Verified) {
    if (remaining != 0) {
      result = Outcome::Download;
    } else if (mbedtls_sha256_finish(&sha, digest) != 0 ||
               memcmp(digest, request.sha256, sizeof(digest)) != 0) {
      Serial.println("[OTA] SHA-256 verification failed");
      result = Outcome::Integrity;
    }
  }
  mbedtls_sha256_free(&sha);
  return result;
}
}

void initOtaState() {
  uint8_t randomBytes[16];
  esp_fill_random(randomBytes, sizeof(randomBytes));
  for (size_t i = 0; i < sizeof(randomBytes); i++) {
    snprintf(bootId + i * 2, 3, "%02x", randomBytes[i]);
  }
  preferencesReady = preferences.begin("firmware-ota");
  if (preferencesReady && preferences.getBytesLength("attempt-v2") == sizeof(record)) {
    OtaRecord saved{};
    if (preferences.getBytes("attempt-v2", &saved, sizeof(saved)) == sizeof(saved) &&
        saved.previousBootId[32] == '\0' && saved.targetVersion[128] == '\0') {
      record = saved;
    }
  }
}

const char* otaBootId() {
  return bootId;
}

void addOtaStatus(JsonDocument& response, const char* runningVersion) {
  response["bootId"] = bootId;
  if (record.attemptId == 0) {
    return;
  }
  JsonObject ota = response["ota"].to<JsonObject>();
  ota["attemptId"] = record.attemptId;
  ota["previousBootId"] = record.previousBootId;
  ota["targetVersion"] = record.targetVersion;
  const esp_partition_t* running = esp_ota_get_running_partition();
  const char* error = nullptr;
  switch (record.outcome) {
    case Outcome::Pending:
      ota["state"] = "pending";
      break;
    case Outcome::Verified:
      ota["state"] = running && running->address == record.partitionAddress &&
                     strcmp(bootId, record.previousBootId) != 0 &&
                     strcmp(runningVersion, record.targetVersion) == 0 ? "booted" : "pending";
      break;
    case Outcome::Download: error = "download"; break;
    case Outcome::Integrity: error = "integrity"; break;
    case Outcome::Flash: error = "flash"; break;
    case Outcome::Persistence: error = "persistence"; break;
  }
  if (error) {
    ota["state"] = "failed";
    ota["error"] = error;
  }
}

bool rememberFirmwareAttempt(uint32_t attemptId, const FirmwareUpdate& request) {
  const esp_partition_t* partition = esp_ota_get_next_update_partition(nullptr);
  if (!partition || (record.attemptId == attemptId && strcmp(record.previousBootId, bootId) == 0)) {
    return false;
  }
  OtaRecord next{};
  next.attemptId = attemptId;
  next.partitionAddress = partition->address;
  memcpy(next.previousBootId, bootId, sizeof(bootId));
  request.version.toCharArray(next.targetVersion, sizeof(next.targetVersion));
  next.outcome = Outcome::Pending;
  if (!saveRecord(next)) {
    return false;
  }
  record = next;
  return true;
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
    return failAttempt(Outcome::Download);
  }
  http.collectHeaders(headers, 2);

  const int status = http.GET();
  const int length = http.getSize();
  if (status != HTTP_CODE_OK || length <= 0 || static_cast<size_t>(length) != request.sizeBytes ||
      http.header("Transfer-Encoding").length() || http.header("Content-Encoding").length()) {
    Serial.println("[OTA] Unexpected download response or content length");
    http.end();
    return failAttempt(Outcome::Download);
  }
  if (!firmwareFitsOtaPartition(request.sizeBytes) || !Update.begin(request.sizeBytes, U_FLASH)) {
    Serial.println("[OTA] Could not open the OTA partition for writing");
    http.end();
    return failAttempt(Outcome::Flash);
  }

  const Outcome outcome = writeAndVerify(http, request);
  http.end();
  if (outcome != Outcome::Verified) {
    Update.abort();
    return failAttempt(outcome);
  }
  // Persist verified bytes before activation. Only a boot from the target partition
  // with the expected build can turn this record into boot evidence.
  record.outcome = Outcome::Verified;
  if (!saveRecord(record)) {
    Update.abort();
    return failAttempt(Outcome::Persistence);
  }
  if (!Update.end()) {
    Serial.println("[OTA] Could not finalize OTA");
    Update.abort();
    return failAttempt(Outcome::Flash);
  }
  return true;
}
