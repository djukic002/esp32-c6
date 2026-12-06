# ESP32-C6 platform roadmap

## Current functionality

- The ESP32-C6 reads BME280 measurements and controls the onboard RGB LED. Express proxies device commands and stores sensor readings in PostgreSQL. Angular displays live status and sensor history.
- The firmware catalog API accepts standalone ESP32-C6 application binaries, stores versioned files locally, and records metadata in PostgreSQL. It provides release listing, metadata, and download endpoints.
- PostgreSQL can record update attempts and enforce one active attempt per device. The current OTA route has yet to use this history.
- The dashboard triggers the ESP32 to pull the manually staged binary over HTTP. The acknowledgement precedes flashing. The device reports its build version when it returns online.

## Planned improvements

1. Add Angular firmware upload and release selection. Show available releases, the reported installed version, and compatibility information.
2. Connect OTA requests to a specific catalog release and persist attempt results. Verify the expected version and device health after reboot, and handle interrupted or ambiguous attempts.
3. Compare backend-triggered pull, device polling, and direct upload on the target hardware. Measure update time, service interruption, and recovery. Discuss the results before changing the delivery mechanism.
4. Define the deployment scope and trust model, including access control, artifact signing, credential provisioning, and release retention.

## Technical decisions

- Preserve the existing triggered pull while evaluating alternatives.
- Keep binary artifacts on the backend filesystem and firmware metadata in PostgreSQL. Back up both together.
- Default the upload limit to the Minimal SPIFFS OTA slot size of **1,966,080 bytes**. Confirm the deployed layout, rollback behavior, and recovery procedure on hardware. [Arduino partition definition](https://raw.githubusercontent.com/espressif/arduino-esp32/3.3.12/tools/partitions/min_spiffs.csv)
- Keep the unauthenticated API on a trusted local network. Treat an update request acknowledgement and a verified boot as separate events.
