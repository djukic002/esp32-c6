# ESP32-C6 platform roadmap

Master’s thesis project at the Faculty of Technical Sciences, University of Novi Sad. This baseline reflects the working-tree source. Device behavior, the installed firmware version, and the deployed partition scheme were not verified on hardware.

## Implemented architecture and features

| Location | Responsibility |
| --- | --- |
| [esp32-c6-server/](esp32-c6-server/) | Arduino sketch hosts a port-80 HTTP server. The RGB module controls the onboard NeoPixel on GPIO8. The sensor module reads a BME280 over I²C at address `0x76` (SDA GPIO6, SCL GPIO7). The OTA module handles download, flash write, and reboot. |
| [backend/](backend/) | Node.js/Express API targets one device via `ESP32_URL`. Routes proxy RGB, status, and OTA initiation, serve a local firmware binary, and query sensor history. The collector reads the device status immediately at startup and every 60 seconds. |
| [backend/db.js](backend/db.js) and [README.md](README.md) | PostgreSQL access uses a connection pool. The README provides manual setup for `sensor_readings`, which holds timestamps, temperatures, humidity, and pressure. The history API returns the latest 100 entries. |
| [frontend/esp32-rgb-ui/](frontend/esp32-rgb-ui/) | Angular dashboard polls status every five seconds and supports manual refresh, RGB selection and off, and last-command feedback. It shows reachability, IP, uptime, Wi-Fi signal, color, environmental readings, and the firmware version reported by the device. The history page provides line charts and a toggleable table. |

Angular uses `http://localhost:3000/api`. Express relays browser commands to the device, while its own collector reads the sensor fields from the device's `GET /api/status`. The device also exposes a separate `GET /api/sensor`. Firmware binaries and local configuration are ignored by Git.

## Completed firmware database foundation

The [SQL migration](backend/sql/001_firmware_management.sql) adds a release metadata catalog and update history alongside sensor data. It defines the five attempt states and enforces one active attempt per logical device. The [backend service](backend/services/firmware.service.js) exposes release and attempt operations through the existing connection pool. See the [README](README.md#firmware-database-foundation) for application and verification steps. The OTA endpoint has yet to use these tables.

## Current OTA flow

1. **Operator stages the image.** Update the sketch's `FIRMWARE_VERSION`, compile an ESP32-C6 application binary, and place it at `backend/firmware/firmware.bin`. [Express serves that fixed path](backend/routes/firmware.routes.js) at `GET /api/firmware`. The route has no version selection.
2. **Angular initiates the request.** The dashboard's Update Firmware button calls [DeviceService](frontend/esp32-rgb-ui/src/app/services/device.service.ts), which sends `POST /api/update` with an empty JSON object. The [Express update route](backend/routes/update.routes.js) sends a bodyless POST to `${ESP32_URL}/api/update`.
3. **The device acknowledges before doing the work.** The [sketch handler](esp32-c6-server/esp32-c6-server.ino) returns HTTP 200 with `OTA update started`, waits 100 ms, and calls `updateFirmware()` synchronously. Express maps a successful acknowledgement to HTTP 200 JSON and Angular displays “Firmware update started”. The button becomes available again when that request settles.
4. **The ESP32 pulls and flashes the binary.** [ota.cpp](esp32-c6-server/ota.cpp) makes a separate GET to the compile-time `FIRMWARE_URL` from local `secrets.h`. The documented URL points to Express. The device requires HTTP 200 and a positive content length, initializes Arduino `Update`, and streams data to flash in chunks of up to 1 KiB. It checks write lengths and total byte count, finalizes with `Update.end(true)`, and restarts on success.
5. **Normal polling resumes when the device responds.** Dashboard status shows the responding sketch's compiled version string. The update handler ignores the OTA function's result. Transfer progress and failures are logged over serial, with no attempt ID, completion callback, or post-boot confirmation tied to the request.

## Limitations observed in source

| Area | Finding |
| --- | --- |
| Release management | The server exposes one mutable file. The firmware metadata catalog exists in PostgreSQL and still needs upload and release-selection integration. The UI calls the staged image the latest version. Board and partition compatibility checks remain pending. The source version string is a build label, and deployed device state requires a live status response. |
| Availability | The OTA loop runs inside the device HTTP handler, holding up status, sensor, and RGB requests. There is no explicit OTA transfer deadline or no-progress timeout in the stream loop. Device startup waits indefinitely for Wi-Fi. Express device calls have no application-defined deadline, and periodic collection and UI status requests can overlap. A device reboot or busy OTA handler can appear as an offline device. |
| Attempt handling | The acknowledgement can be displayed for an image that is missing, truncated, or fails validation. The database supports durable attempts and a one-active-attempt guard. Applying them to live OTA, along with a bounded recovery policy, rollback, and boot health checks, remains pending. The deployed partition and bootloader settings determine the available recovery behavior. |
| Trust and access | The documented flow uses plain HTTP. Express permits all CORS origins, and the Express and device control routes have no authentication or authorization in application code. The firmware download has no access control. Application code performs no cryptographic authenticity verification, version policy, or downgrade protection. A downloaded binary may contain sensitive deployment configuration compiled from `secrets.h`. |
| Monitoring and deployment | Frontend loopback URL and separately configured device/backend addresses assume a local setup and can break with remote browsers or DHCP address changes. Failed BME280 initialization only logs an error, and the collector checks for a sensor object without checking each measurement for validity. History has a fixed result limit and no retention policy in source. There is no backend test suite, and Angular's scaffolded tests include stale app assertions. OTA has no automated end-to-end coverage in the repository. |

## Planned milestones

1. **Establish the OTA baseline and compare delivery approaches.** Record the Arduino core, board, flash layout, available OTA slot size, and serial recovery procedure. On the target board measure request-to-verified-boot time, memory use, and status downtime. Exercise missing and truncated images, wrong targets, duplicate requests, disconnects, and power interruptions. Compare the existing backend-triggered pull, device-initiated polling for jobs, and direct device upload. Triggered pull reuses the current topology but requires backend-to-device reachability. Device polling reduces the need for inbound access to devices and introduces job polling and latency. Direct upload simplifies artifact delivery for a single reachable device while coupling the uploader to the device and its update window. Evaluate authenticated HTTPS and signed artifacts across the candidates, including trust provisioning, storage costs, and recovery behavior. Document evidence and agree whether to preserve or revise the current mechanism before replacing it.
2. **Upload and publish firmware.** Add authorized web upload for compiled application `.bin` files and publish immutable artifacts through the existing metadata catalog. Validate upload size, image format, and target metadata before publishing. Extend compatibility metadata with board and partition information as needed. Decide where to store binary bytes and how to recover cleanly when an upload or metadata write fails. Keep previously released artifacts addressable.
3. **Display and select compatible releases.** Show the reported installed version, its freshness, and available releases for the selected device. Use server-side compatibility checks and bind the install request to a specific artifact. Define version and downgrade policies. Verify artifact authenticity on the device under the agreed trust model.
4. **Track attempts through reboot.** Integrate the existing attempt service into OTA dispatch and reconcile attempts after a backend restart. Use the database guard for duplicate requests. Show requested, in-progress, confirmed, failed, or unknown states in Angular. Confirm the expected image and a healthy device after reboot, and measure recovery behavior before enabling automatic retries.

## Open decisions

- What build profile, OTA partition capacity, bootloader settings, and recovery procedure are actually deployed on the thesis board?
- Will the platform remain on an isolated lab LAN, or should it support remote access and multiple devices? What device identity and operator roles follow from that scope?
- Where should artifact bytes live, how long should releases and attempts be retained, and how will binary releases avoid carrying site credentials?
- What health signal and boot timeout will confirm installation, and which downgrade or rollback cases must be supported?
