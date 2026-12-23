require("dotenv").config();

const express = require("express");
const cors = require("cors");

const { getDeviceStatus } = require("./services/device.service");
const { saveSensorReading } = require("./services/sensor.service");
const { reconcileFirmwareUpdate } = require("./services/ota.service");

const colorRoutes = require("./routes/color.routes");
const statusRoutes = require("./routes/status.routes");
const historyRoutes = require("./routes/history.routes");
const firmwareRoutes = require("./routes/firmware.routes");
const updateRoutes = require("./routes/update.routes");

const app = express();

const PORT = process.env.PORT || 3000;
const ESP32_URL = process.env.ESP32_URL;

app.use(cors());
app.use(express.json());

app.get("/", (req, res) => {
    res.json({
        message: "ESP32 RGB Controller API"
    });
});

app.use("/api/color", colorRoutes(ESP32_URL));
app.use("/api/status", statusRoutes(ESP32_URL));
app.use("/api/history", historyRoutes);
app.use("/api/firmware", firmwareRoutes);
app.use("/api/update", updateRoutes(ESP32_URL));


let polling = false;

async function pollDevice() {
    if (polling) {
        return;
    }
    polling = true;
    try {
        let device;
        try {
            device = await getDeviceStatus(ESP32_URL);
        } catch (error) {
            console.error("Failed to fetch ESP32 status:", error.message);
        }

        try {
            await reconcileFirmwareUpdate(device);
        } catch (error) {
            console.error("Failed to reconcile firmware update:", error.message);
        }

        if (device) {
            await collectSensorData(device.sensor);
        }
    } finally {
        polling = false;
    }
}

async function collectSensorData(sensor) {
    try {
        if (!sensor) {
            throw new Error("ESP32 response does not contain sensor data");
        }
        const reading = await saveSensorReading(sensor);
        console.log(
            `Sensor reading saved: ${reading.temperature} °C, ` +
            `${reading.humidity} %, ` +
            `${reading.pressure} hPa`
        );
    } catch (error) {
        console.error("Failed to collect sensor data:", error.message);
    }
}

const DEVICE_POLL_INTERVAL = 30 * 1000;

pollDevice();
setInterval(pollDevice, DEVICE_POLL_INTERVAL);

app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
});
