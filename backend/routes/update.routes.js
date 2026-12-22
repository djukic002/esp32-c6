const express = require("express");
const { lstat } = require("node:fs/promises");
const { DEVICE_TIMEOUT_MS, getDeviceStatus } = require("../services/device.service");
const { getArtifactPath, isFirmwareVersion, isFirmwareVersionId } = require("../services/firmware-artifact");
const {
    getFirmwareVersion, createFirmwareUpdate, getActiveFirmwareUpdate, completeFirmwareUpdate
} = require("../services/firmware.service");
const { OTA_PROTOCOL } = require("../services/ota.service");

function getDownloadUrl(id) {
    let base;
    try {
        base = new URL(process.env.OTA_BACKEND_BASE_URL);
    } catch {
        return null;
    }
    if (base.protocol !== "http:" || base.username || base.password) {
        return null;
    }
    return new URL(`/api/firmware/releases/${id}/download`, base).href;
}

async function artifactHasExpectedSize(release) {
    const filePath = getArtifactPath(release.storage_key);
    if (!filePath) {
        return false;
    }
    try {
        const stat = await lstat(filePath);
        return stat.isFile() && stat.size === release.size_bytes;
    } catch (error) {
        if (error.code === "ENOENT") {
            return false;
        }
        throw error;
    }
}

module.exports = esp32Url => {
    const router = express.Router();

    router.post("/", async (req, res) => {
        const { firmwareVersionId } = req.body ?? {};
        if (!isFirmwareVersionId(firmwareVersionId)) {
            return res.status(400).json({ error: "Provide a positive integer firmwareVersionId" });
        }

        let attempt;
        try {
            const release = await getFirmwareVersion(firmwareVersionId);
            if (!release) {
                return res.status(404).json({ error: "Firmware release not found" });
            }
            const active = await getActiveFirmwareUpdate();
            if (active) {
                return res.status(409).json({ error: "An OTA attempt is already active for this device", attemptId: active.id });
            }
            if (release.target_chip !== "ESP32-C6" || !isFirmwareVersion(release.version) ||
                !Number.isInteger(release.size_bytes) || release.size_bytes < 1 ||
                !/^[0-9a-f]{64}$/.test(release.sha256) ||
                !(await artifactHasExpectedSize(release))) {
                return res.status(409).json({ error: "Firmware release is incompatible or its artifact is missing or has the wrong size" });
            }
            const url = getDownloadUrl(release.id);
            if (!url) {
                return res.status(503).json({ error: "Configure OTA_BACKEND_BASE_URL as an HTTP origin reachable by the ESP32" });
            }

            let device;
            try {
                device = await getDeviceStatus(esp32Url);
            } catch {
                return res.status(502).json({ error: "Could not verify ESP32 OTA capability" });
            }
            if (device?.otaProtocol !== OTA_PROTOCOL) {
                return res.status(409).json({ error: "Install OTA protocol 2 firmware on the ESP32 over USB" });
            }
            if (device.otaReady !== true || !isFirmwareVersion(device.firmwareVersion)) {
                return res.status(409).json({ error: "ESP32 is not ready for OTA" });
            }
            if (device.firmwareVersion === release.version) {
                return res.status(409).json({ error: "The selected firmware version is already running" });
            }

            attempt = await createFirmwareUpdate({
                firmwareVersionId,
                previousVersion: device.firmwareVersion
            });

            let response;
            let reply;
            try {
                response = await fetch(`${esp32Url}/api/update`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        attemptId: attempt.id,
                        url,
                        version: release.version,
                        sizeBytes: release.size_bytes,
                        sha256: release.sha256
                    }),
                    redirect: "error",
                    signal: AbortSignal.timeout(DEVICE_TIMEOUT_MS)
                });
                reply = await response.json();
            } catch {
                // Treat timeout, disconnect and malformed responses as ambiguous delivery.
            }
            if (reply?.otaProtocol === OTA_PROTOCOL && reply.attemptId === attempt.id) {
                if (response.status === 202 && reply.status === "accepted") {
                    return res.status(202).json({ attemptId: attempt.id, firmwareVersionId, status: "in_progress" });
                }
                if ([400, 413, 503].includes(response.status) && reply.status === "rejected") {
                    const reason = {
                        400: "ESP32 rejected the OTA parameters",
                        413: "Firmware exceeds ESP32 OTA partition capacity",
                        503: "ESP32 could not persist the OTA attempt"
                    }[response.status];
                    if (!(await completeFirmwareUpdate(attempt.id, "failed", reason))) {
                        throw new Error("Could not record OTA rejection");
                    }
                    return res.status(response.status).json({ error: reason, attemptId: attempt.id, status: "failed" });
                }
            }
            return res.status(502).json({
                error: "ESP32 acknowledgement could not be verified. The attempt remains active",
                attemptId: attempt.id,
                status: "in_progress"
            });
        } catch (error) {
            if (error.code === "23505" && error.constraint === "firmware_updates_one_active_per_device") {
                return res.status(409).json({ error: "An OTA attempt is already active for this device" });
            }
            console.error("OTA request failed:", error.code ?? error.name);
            return res.status(500).json({ error: "Could not dispatch or record the OTA request", attemptId: attempt?.id });
        }
    });

    return router;
};
