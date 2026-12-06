# ESP32-C6 platform roadmap

## Current functionality

- The ESP32-C6 reads BME280 measurements and controls the onboard RGB LED. Express proxies device commands and stores sensor readings in PostgreSQL. Angular displays live status and sensor history.
- The firmware catalog API accepts standalone ESP32-C6 application binaries, stores versioned files locally, and records metadata in PostgreSQL. It provides release listing, metadata, and download endpoints.
- The OTA API verifies a selected artifact and creates a PostgreSQL attempt before asking the ESP32 to pull it over HTTP. The device checks available partition space, exact size, and SHA-256 before activation.
- Protocol 2 persists device OTA evidence across reboot. Express monitors attempts, resumes polling after restart within the persisted verification window, and exposes update history. Confirmation requires the expected version, a changed boot ID, and matching attempt evidence.
- An unknown outcome blocks further dispatch until operator reconciliation. Legacy active attempts become unknown because they lack pre-dispatch boot evidence. The legacy staged download remains available.
- The version-specific pull was confirmed on hardware for firmware 1.0.1. Protocol 2 lifecycle behavior still needs hardware verification.

## Planned improvements

1. Add Angular firmware upload and release selection. Show available releases, the reported installed version, and compatibility information.
2. Surface OTA history and operator reconciliation in the firmware management UI. Evaluate additional post-boot health checks and recovery procedures.
3. Compare backend-triggered pull, device polling, and direct upload on the target hardware. Measure update time, service interruption, and recovery. Discuss the results before changing the delivery mechanism.
4. Define the deployment scope and trust model, including access control, artifact signing, credential provisioning, and release retention.

## Technical decisions

- Preserve the existing triggered pull while evaluating alternatives.
- Require an explicit catalog ID and device protocol support before dispatch. The former dashboard update button was removed pending release selection.
- Persist verification deadlines in PostgreSQL so restarting Express never extends the window or redispatches a request.
- Keep binary artifacts on the backend filesystem and firmware metadata in PostgreSQL. Back up both together.
- Default the upload limit to the Minimal SPIFFS OTA slot size of **1,966,080 bytes**. Confirm the deployed layout, rollback behavior, and recovery procedure on hardware. [Arduino partition definition](https://raw.githubusercontent.com/espressif/arduino-esp32/3.3.12/tools/partitions/min_spiffs.csv)
- Keep the unauthenticated API on a trusted local network. Treat an update request acknowledgement and a verified boot as separate events.
