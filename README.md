# ESP32-C6 IoT monitoring and firmware management

Master’s thesis project at the Faculty of Technical Sciences, University of Novi Sad. The platform monitors temperature, humidity, and pressure, controls the onboard RGB LED, and supports OTA firmware updates.

- **Device** — ESP32-C6 with Arduino C/C++, an I²C BME280, and an onboard RGB LED.
- **Backend** — Node.js and Express REST API with PostgreSQL for sensor history and firmware metadata.
- **Frontend** — Angular dashboard for device status, RGB control, and sensor history.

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

Create `esp32-c6-server/secrets.h` with your Wi-Fi details. Upload the initial sketch over USB.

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

Exit with `\q` and apply the firmware migration. It can be reapplied and preserves existing sensor data.

```powershell
psql -U postgres -d esp32_controller -v ON_ERROR_STOP=1 -f backend/sql/001_firmware_management.sql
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
| `GET /api/status` | Device status, sensor readings, and reported firmware version |
| `POST /api/color` | Set RGB values |
| `GET /api/history` | Recent sensor readings |
| `POST /api/firmware/releases` | Upload a release |
| `GET /api/firmware/releases` | List releases |
| `GET /api/firmware/releases/:id` | Get release metadata |
| `GET /api/firmware/releases/:id/download` | Download a release |
| `GET /api/firmware` | Download the legacy staged binary |
| `POST /api/update` | Request installation of a catalog release by numeric `firmwareVersionId` |

## Firmware catalog and OTA

For the catalog, export a standalone ESP32-C6 application binary from Arduino IDE. Send it as the multipart field `firmware` with a semantic `version` such as `1.0.0` and optional `releaseNotes`. The backend stores each release separately and records its metadata in PostgreSQL. The default upload limit is **1,966,080 bytes** per Minimal SPIFFS OTA slot. Set `FIRMWARE_MAX_BYTES` in `backend/.env` if the deployed partition size differs. [Arduino partition definition](https://raw.githubusercontent.com/espressif/arduino-esp32/3.3.12/tools/partitions/min_spiffs.csv)

Set the sketch's `FIRMWARE_VERSION` to the same SemVer label used for its catalog release. Install the updated sketch once over USB to enable version-specific OTA. Then send JSON such as `{"firmwareVersionId": 1}` to `POST /api/update`. Express gives the device a release URL built from `OTA_BACKEND_BASE_URL`, which must be reachable from the ESP32. The device checks the binary size and SHA-256 before activating the new partition.

HTTP `202` confirms device acknowledgement and returns an attempt ID. Check `GET /api/status` after reboot for the reported version. Acknowledged or ambiguous attempts remain active and block further dispatch pending operator reconciliation. The original staged binary remains available through the legacy download endpoint.

The API is unauthenticated and intended for trusted local networks. Keep credentials and compiled binaries out of Git.
