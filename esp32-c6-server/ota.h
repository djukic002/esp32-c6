#ifndef OTA_H
#define OTA_H

#include <Arduino.h>
#include <ArduinoJson.h>

struct FirmwareUpdate {
  String url;
  String version;
  size_t sizeBytes;
  uint8_t sha256[32];
};

bool firmwareFitsOtaPartition(size_t sizeBytes);
void initOtaState();
const char* otaBootId();
void addOtaStatus(JsonDocument& response, const char* runningVersion);
bool rememberFirmwareAttempt(uint32_t attemptId, const FirmwareUpdate& request);
bool updateFirmware(const FirmwareUpdate& request);

#endif
