# ESP32-C6 IoT monitoring and firmware management

Master’s thesis project at the Faculty of Technical Sciences, University of Novi Sad. The platform monitors temperature, humidity, and pressure, controls the onboard RGB LED, and supports OTA firmware updates.

- **Device** — ESP32-C6 with Arduino C/C++, an I²C BME280, and an onboard RGB LED.
- **Backend** — Node.js and Express REST API with PostgreSQL for sensor history and firmware metadata.
- **Frontend** — Angular dashboard for device status, RGB control, sensor history, and firmware management.

## Arduino IDE

Open `esp32-c6-server/esp32-c6-server.ino`. Install the Arduino ESP32 core and the ArduinoJson, Adafruit NeoPixel, and Adafruit BME280 libraries.

| Setting | Value |
| --- | --- |
| Board | ESP32C6 Dev Module |
| Flash size | 16 MB |
| Partition scheme | Minimal SPIFFS (1.9MB APP with OTA/128KB SPIFFS) |
| Flash mode and frequency | DIO, 80 MHz |
| USB CDC On Boot | Enabled |

Connect the BME280 to 3.3 V and GND with SDA on GPIO6 and SCL on GPIO7. The sketch expects I²C address `0x76`.

Create `esp32-c6-server/secrets.h` with your Wi-Fi details. Install the updated sketch over USB once to bootstrap OTA protocol 2.

```cpp
#define WIFI_SSID "YOUR_WIFI"
#define WIFI_PASSWORD "YOUR_PASSWORD"
```

## PostgreSQL

Run these commands from the repository root. For an existing installation, use its database name and keep its sensor table.

```powershell
psql -U postgres -d postgres -c "CREATE DATABASE esp32_controller;"
psql -U postgres -d esp32_controller -v ON_ERROR_STOP=1
```

In the second session, create the sensor table if needed.

```sql
CREATE TABLE IF NOT EXISTS sensor_readings (
    id SERIAL PRIMARY KEY,
    timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    temperature DOUBLE PRECISION NOT NULL,
    humidity DOUBLE PRECISION NOT NULL,
    pressure DOUBLE PRECISION NOT NULL
);
```

Exit with `\q` and apply the firmware migrations in order. If `001` is already applied, run only `002` before starting the updated backend.

```powershell
psql -U postgres -d esp32_controller -v ON_ERROR_STOP=1 -f backend/sql/001_firmware_management.sql
psql -U postgres -d esp32_controller -v ON_ERROR_STOP=1 -f backend/sql/002_simplified_ota_lifecycle.sql
```

## Backend and frontend

Create `backend/.env` using the device IP printed in Arduino’s Serial Monitor and your PostgreSQL connection settings.

```dotenv
PORT=3000
ESP32_URL=http://ESP32_IP
OTA_BACKEND_BASE_URL=http://YOUR_PC_IP:3000
DB_HOST=localhost
DB_PORT=5432
DB_NAME=esp32_controller
DB_USER=postgres
DB_PASSWORD=YOUR_PASSWORD
```

Run the two applications in separate terminals from the repository root.

| Application | Commands |
| --- | --- |
| Backend | `cd backend`, `npm ci`, `node server.js` |
| Frontend | `cd frontend/esp32-rgb-ui`, `npm ci`, `npm start` |

Open the dashboard at `http://localhost:4200`. The frontend uses `http://localhost:3000/api`.

## API overview

| Endpoint | Purpose |
| --- | --- |
| `GET /api/status` | Device status, sensor readings, compiled firmware version, and latest OTA report |
| `POST /api/color` | Set RGB values |
| `GET /api/history` | Recent sensor readings |
| `POST /api/firmware/releases` | Upload a release |
| `GET /api/firmware/releases` | List releases |
| `GET /api/firmware/releases/:id` | Get release metadata |
| `GET /api/firmware/releases/:id/download` | Download a release |
| `GET /api/firmware/updates` | List OTA attempts, newest first |
| `GET /api/firmware/updates/:id` | Get the result and timestamps for an OTA attempt |
| `GET /api/firmware` | Download the legacy staged binary |
| `POST /api/update` | Request installation of a catalog release by numeric `firmwareVersionId` |

## Firmware catalog and OTA

Open **Firmware** in the Angular navigation to upload a release, check which version is running, and install a catalog release. The device card shows active attempts even when **Update History** is collapsed.

For the catalog, export a standalone ESP32-C6 application binary from Arduino IDE. Send it as the multipart field `firmware` with a semantic `version` such as `1.0.0` and optional `releaseNotes`. The backend stores each release separately and records its metadata in PostgreSQL. The default upload limit is **1,966,080 bytes** per Minimal SPIFFS OTA slot. Set `FIRMWARE_MAX_BYTES` in `backend/.env` if the deployed partition size differs. [Arduino partition definition](https://raw.githubusercontent.com/espressif/arduino-esp32/3.3.12/tools/partitions/min_spiffs.csv)

Set the sketch's `FIRMWARE_VERSION` to the same SemVer label used for its catalog release. To install a different version, send JSON such as `{"firmwareVersionId": 1}` to `POST /api/update`. Express gives the device a release URL built from `OTA_BACKEND_BASE_URL`, which must be reachable from the ESP32. The device checks the binary size and SHA-256 before activating the new partition.

HTTP `202` acknowledges the request and returns an attempt ID. Every 30 seconds the backend shares one device status request between sensor collection and OTA reconciliation. It processes the device report before expiring attempts that are still unresolved at or after 180 seconds. These attempts become `unknown`, including when the ESP32 is offline. This status is final and allows a new attempt under the usual checks. The history endpoints report `in_progress`, `success`, `failed`, or `unknown`. The original staged binary remains available through the legacy download endpoint.

Protocol 2 status includes `otaReady` and an `ota` report with `attemptId`, `targetVersion`, and `outcome` (`pending`, `success`, or `failed`). The report is `null` until the device has a persisted attempt. After successful installation, the device restarts even if the final NVS write fails. A failed write can leave the report at `pending`.

The API uses unauthenticated HTTP and is intended for a trusted local network. SHA-256 checks the downloaded bytes against the catalog digest. Keep credentials and compiled binaries out of Git.
