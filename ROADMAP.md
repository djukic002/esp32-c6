# ESP32-C6 platform roadmap

## Current functionality

- The ESP32-C6 reads BME280 measurements and controls the onboard RGB LED. Express proxies device commands and stores sensor readings in PostgreSQL. Angular displays live status and sensor history.
- The firmware catalog API accepts standalone ESP32-C6 application binaries, stores versioned files locally, and records metadata in PostgreSQL. It provides release listing, metadata, and download endpoints.
- The OTA API checks the catalog entry, artifact existence and size, and device readiness before recording an `in_progress` attempt and triggering an HTTP pull. The device checks partition capacity, exact size, and SHA-256 before activation.
- OTA protocol 2 requires a USB bootstrap. The device persists its latest attempt in Preferences and reports it through `GET /api/status` with the compiled firmware version. A successful installation triggers a restart even if the final NVS write fails. The shared 30-second poll processes the OTA report before checking the 180-second deadline. Matching flash success and the expected running version confirm `success`. Explicit rejection or a matching device failure records `failed`. Attempts still unresolved at or after 180 seconds become `unknown` on that poll, even while the board is offline.
- PostgreSQL permits one active attempt per device. The update history endpoints expose all four statuses and attempt metadata. The legacy staged download remains available.
- Angular provides a dedicated Firmware page for uploads, release selection, device readiness, and OTA history. It refreshes device status every five seconds and tracks active attempts using backend history.

## Hardware verification

- A successful OTA update from 1.0.0 to 1.1.0 was confirmed on a physical ESP32-C6 through Postman. Angular OTA, failure, and timeout scenarios still require hardware verification.

## Planned improvements

1. Verify the Angular OTA workflow on the target board and exercise timeout, final NVS write failure, corrupt or interrupted downloads, power loss, and partition recovery.
2. Compare backend-triggered pull, device polling, and direct upload on the target hardware. Measure update time, service interruption, and recovery. Discuss the results before changing the delivery mechanism.
3. Evaluate access control, artifact signing, credential provisioning, and release retention for any deployment beyond the prototype.

## Technical decisions

- Preserve the existing triggered pull while evaluating alternatives.
- Require an explicit catalog ID and device protocol support before dispatch. The catalog does not report protocol support for individual release artifacts.
- Keep binary artifacts on the backend filesystem and firmware metadata in PostgreSQL. Back up both together.
- Default the upload limit to the Minimal SPIFFS OTA slot size of **1,966,080 bytes**. Confirm the deployed layout, rollback behavior, and recovery procedure on hardware. [Arduino partition definition](https://raw.githubusercontent.com/espressif/arduino-esp32/3.3.12/tools/partitions/min_spiffs.csv)
- Keep the unauthenticated HTTP API on a trusted local network. The digest verifies integrity against the catalog. The prototype relies on the local network and catalog for trust.
- Reconciliation uses the latest device report only. A power interruption, a missed report, or a version mismatch can leave the result unknown. Terminal history stays fixed. An `unknown` attempt allows a new request under the usual checks. The backend never retries automatically. Confirmation covers the reported running version. Board health and rollback behavior require separate hardware verification.
