const express = require("express");
const path = require("path");
const { isFirmwareVersionId } = require("../services/firmware-artifact");
const { listFirmwareUpdates, getFirmwareUpdate } = require("../services/firmware.service");

const router = express.Router();

router.use("/releases", require("./firmware-releases.routes"));

router.get("/updates", async (req, res) => {
    res.json(await listFirmwareUpdates());
});

router.get("/updates/:id", async (req, res) => {
    const id = Number(req.params.id);
    if (!isFirmwareVersionId(id) || String(id) !== req.params.id) {
        return res.status(400).json({ error: "Provide a positive integer update ID" });
    }
    const attempt = await getFirmwareUpdate(id);
    if (!attempt) {
        return res.status(404).json({ error: "Firmware update not found" });
    }
    res.json(attempt);
});

router.get("/", (req, res) => {
    const firmwarePath = path.join(
        __dirname,
        "..",
        "firmware",
        "firmware.bin"
    );

    res.download(
        firmwarePath,
        "firmware.bin",
        error => {
            if (error) {
                console.error("Firmware error:", error);

                if (!res.headersSent) {
                    res.status(404).json({
                        error: "Firmware file not found"
                    });
                }
            }
        }
    );
});

module.exports = router;
