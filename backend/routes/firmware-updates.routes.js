const express = require("express");
const { isFirmwareVersionId } = require("../services/firmware-artifact");
const { listFirmwareUpdates, getFirmwareUpdate } = require("../services/firmware.service");

const router = express.Router();

router.get("/", async (req, res) => {
    try {
        return res.json(await listFirmwareUpdates());
    } catch (error) {
        console.error("Could not list firmware updates:", error.code);
        return res.status(500).json({ error: "Could not list firmware updates" });
    }
});

router.get("/:id", async (req, res) => {
    const id = Number(req.params.id);
    if (!isFirmwareVersionId(id) || String(id) !== req.params.id) {
        return res.status(400).json({ error: "Invalid firmware update ID" });
    }
    try {
        const attempt = await getFirmwareUpdate(id);
        return attempt ? res.json(attempt) : res.status(404).json({ error: "Firmware update not found" });
    } catch (error) {
        console.error("Could not read firmware update:", error.code);
        return res.status(500).json({ error: "Could not read firmware update" });
    }
});

module.exports = router;
