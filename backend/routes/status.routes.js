const express = require("express");
const { getDeviceStatus } = require("../services/device.service");

module.exports = function (esp32Url) {
    const router = express.Router();

    router.get("/", async (req, res) => {
        try {
            const data = await getDeviceStatus(esp32Url);

            res.json({
                ...data,
                online: true
            });

        } catch (error) {
            console.error("ESP32 status error:", error);

            res.status(503).json({
                device: "esp32-c6",
                online: false,
                ip: esp32Url.replace("http://", "")
            });
        }
    });

    return router;
};
