#ifndef OTA_H
#define OTA_H

#include <Arduino.h>

struct FirmwareUpdate {
  String url;
  String version;
  size_t sizeBytes;
  uint8_t sha256[32];
};

bool firmwareFitsOtaPartition(size_t sizeBytes);
bool updateFirmware(const FirmwareUpdate& request);

#endif
