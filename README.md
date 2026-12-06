# ESP32 RGB Controller

IoT application for controlling an ESP32-C6 RGB LED and monitoring environmental data from a BME280 sensor.

The project consists of:

- **ESP32-C6** firmware
- **Node.js + Express** backend
- **PostgreSQL** database
- **Angular** frontend

The system supports RGB LED control, real-time device status, temperature/humidity/pressure monitoring, sensor history, and OTA firmware updates.

## Screenshots

### Dashboard
![Dashboard image](dashboard.png)

### History
![History image](history.png)
---

## Architecture

```text
Angular Frontend
       │
       ▼
Node.js / Express API
       │
       ├── PostgreSQL
       │
       ▼
   ESP32-C6
       │
       ├── RGB LED
       └── BME280
```

---

## Project Structure

```text
esp32-custom-server/
├── backend/
│   ├── firmware/
│   │   └── firmware.bin
│   ├── routes/
│   ├── services/
│   ├── db.js
│   ├── server.js
│   └── package.json
│
├── frontend/
│
├── esp32-c6-server/
│   ├── esp32-c6-server.ino
│   ├── rgb.h
│   ├── rgb.cpp
│   ├── sensor.h
│   ├── sensor.cpp
│   ├── ota.h
│   ├── ota.cpp
│   └── secrets.h
│
└── README.md
```

---

## Hardware

### ESP32-C6

The project uses a **Waveshare ESP32-C6-DEV-KIT-NX (N16)**.

The board has an integrated addressable RGB LED, so no external RGB LED is required.

```text
RGB LED → GPIO8
```

### BME280

The BME280 is connected using I²C:

```text
BME280    ESP32-C6
------------------
VCC   →   3V3
GND   →   GND
SCL   →   GPIO7
SDA   →   GPIO6
CSB   →   not connected
SDO   →   not connected
```

---

## Requirements

- ESP32-C6 development board
- BME280 sensor
- Arduino IDE
- Node.js
- Angular CLI
- PostgreSQL

---

## 1. ESP32 Firmware

Open:

```text
esp32-c6-server/esp32-c6-server.ino
```

Create `secrets.h` in the same directory:

```cpp
#ifndef SECRETS_H
#define SECRETS_H

#define WIFI_SSID "YOUR_WIFI"
#define WIFI_PASSWORD "YOUR_PASSWORD"

#define FIRMWARE_URL "http://YOUR_PC_IP:3000/api/firmware"

#endif
```

Replace the Wi-Fi credentials and the PC IP address.

The IP address can change depending on your network configuration, so update `FIRMWARE_URL` if the computer running the backend receives a different local IP.

Upload the firmware to the ESP32-C6 using Arduino IDE.

---

## 2. PostgreSQL

Create a database:

```sql
CREATE DATABASE esp32_controller;
```

Create the sensor table:

```sql
CREATE TABLE sensor_readings (
    id SERIAL PRIMARY KEY,
    timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    temperature DOUBLE PRECISION NOT NULL,
    humidity DOUBLE PRECISION NOT NULL,
    pressure DOUBLE PRECISION NOT NULL
);
```

---

### Firmware database foundation

From the repository root, apply the migration using a PostgreSQL role that can create tables in the application's schema. Use the host, port, user, and database configured in `backend/.env`.

```powershell
psql -h localhost -p 5432 -U postgres -d esp32_controller -v ON_ERROR_STOP=1 -f backend/sql/001_firmware_management.sql
```

The script runs in a transaction and can be reapplied to the same schema. It creates firmware tables and indexes and leaves `sensor_readings` intact. The Express server does not apply migrations on startup.

`firmware_versions` stores a unique release label, artifact path or storage key, positive byte size, lowercase hexadecimal SHA-256 digest, optional description, ESP32-C6 target, and creation time. The database validates the digest format. Verifying it against binary contents belongs to the future upload workflow.

`firmware_updates` references the target release and retains the device's prior version as nullable text, so an unregistered or unobserved prior version can be recorded. The backend uses the stable logical ID `esp32-c6` for its single configured device. A partial unique index enforces one `requested` or `in_progress` attempt per device, including concurrent inserts. History is indexed by device and request time, and the release foreign key prevents deleting releases referenced by update history.

The pool-backed [firmware service](backend/services/firmware.service.js) creates and reads releases, creates attempts, records start and completion, and lists device history. An attempt starts as `requested` and moves to `in_progress` when started. `success` requires a start. `failed` and `unknown` may also close a request before it starts. Here, `unknown` is terminal and means the outcome could not be established. Future retry logic should reconcile the device before dispatching another install. Stale transition calls return `null`, and duplicate active requests surface PostgreSQL error `23505` with constraint name `firmware_updates_one_active_per_device`. The service is available for future integration. The existing OTA route continues using its current behavior.

#### Manual verification

1. Create an empty test database and run the same migration twice. Both runs should succeed. These commands assume the same local PostgreSQL settings as the example above.

   ```powershell
   psql -h localhost -p 5432 -U postgres -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE esp32_firmware_test"
   psql -h localhost -p 5432 -U postgres -d esp32_firmware_test -v ON_ERROR_STOP=1 -c "CREATE TABLE sensor_readings (id integer PRIMARY KEY); INSERT INTO sensor_readings VALUES (42);"
   psql -h localhost -p 5432 -U postgres -d esp32_firmware_test -v ON_ERROR_STOP=1 -f backend/sql/001_firmware_management.sql
   psql -h localhost -p 5432 -U postgres -d esp32_firmware_test -v ON_ERROR_STOP=1 -f backend/sql/001_firmware_management.sql
   psql -h localhost -p 5432 -U postgres -d esp32_firmware_test -v ON_ERROR_STOP=1
   ```

2. Paste the following into the test database's `psql` session. Expect sensor row `42`, then a `requested` attempt. The duplicate check raises an exception if PostgreSQL accepts a second active attempt.

   ```sql
   SELECT * FROM sensor_readings;
   BEGIN;
   INSERT INTO firmware_versions (version, storage_key, size_bytes, sha256)
   VALUES ('manual-test', 'test/manual.bin', 1024, repeat('a', 64));

   INSERT INTO firmware_updates (firmware_version_id, previous_version)
   SELECT id, 'legacy-build' FROM firmware_versions WHERE version = 'manual-test'
   RETURNING device_id, status, requested_at, started_at, completed_at;

   DO $$
   DECLARE
       violated_constraint text;
   BEGIN
       INSERT INTO firmware_updates (firmware_version_id)
       SELECT id FROM firmware_versions WHERE version = 'manual-test';
       RAISE EXCEPTION 'Expected duplicate active attempt to be rejected';
   EXCEPTION WHEN unique_violation THEN
       GET STACKED DIAGNOSTICS violated_constraint = CONSTRAINT_NAME;
       IF violated_constraint <> 'firmware_updates_one_active_per_device' THEN
           RAISE;
       END IF;
   END;
   $$;

   UPDATE firmware_updates
   SET status = 'in_progress', started_at = clock_timestamp()
   WHERE device_id = 'esp32-c6' AND status = 'requested'
   RETURNING status, started_at;

   UPDATE firmware_updates
   SET status = 'success', completed_at = clock_timestamp()
   WHERE device_id = 'esp32-c6' AND status = 'in_progress'
   RETURNING status, completed_at;

   INSERT INTO firmware_updates (firmware_version_id)
   SELECT id FROM firmware_versions WHERE version = 'manual-test'
   RETURNING status;
   ROLLBACK;
   ```

   Expect `in_progress` with a start time, `success` with a completion time, and then a new `requested` attempt. The rollback removes the test release and attempts.

## 3. Backend

Navigate to:

```text
backend/
```

Install dependencies:

```bash
npm install
```

Create `.env`:

```env
PORT=3000
ESP32_URL=http://ESP32_IP
DB_HOST=localhost
DB_PORT=5432
DB_NAME=esp32_controller
DB_USER=postgres
DB_PASSWORD=YOUR_PASSWORD
```

Replace `ESP32_IP` with the current IP address of the ESP32.

The ESP32 IP can change if your router uses DHCP.

Start the backend:

```bash
node server.js
```

The API will be available at:

```text
http://localhost:3000
```

---

## 4. Frontend

Navigate to:

```text
frontend/
```

Install dependencies:

```bash
npm install
```

Start Angular:

```bash
ng serve
```

Open:

```text
http://localhost:4200
```

---

## API

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/api/color` | Set RGB color |
| `GET` | `/api/status` | Get device status |
| `GET` | `/api/history` | Get sensor history |
| `GET` | `/api/firmware` | Download firmware |
| `POST` | `/api/update` | Start OTA update |

---

## OTA Firmware Updates

Firmware updates are performed through the backend:

```text
Angular
   ↓
POST /api/update
   ↓
Node.js Backend
   ↓
POST /api/update
   ↓
ESP32
   ↓
Downloads firmware from
/api/firmware
   ↓
Installs update
   ↓
Restarts
```

The current firmware version is displayed on the dashboard.

To release a new firmware version:

1. Change `FIRMWARE_VERSION` in the ESP32 firmware.
2. Compile the firmware.
3. Place the generated `.bin` file in:

```text
backend/firmware/firmware.bin
```

4. Start the backend.
5. Use **Update Firmware** from the dashboard.

---

## Running the Full System

Start the following components:

### PostgreSQL

Make sure the database is running.

### Backend

```bash
cd backend
node server.js
```

### Angular

```bash
cd frontend
ng serve
```

### ESP32

Power the ESP32 and make sure it is connected to the configured Wi-Fi network.

Then open:

```text
http://localhost:4200
```

The dashboard can be used to control the RGB LED, view the current device status, monitor sensor data, view historical measurements, and update the firmware.
