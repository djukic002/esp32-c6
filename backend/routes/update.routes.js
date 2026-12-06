const express = require("express");
const { createHash } = require("node:crypto");
const { createReadStream } = require("node:fs");
const { lstat } = require("node:fs/promises");
const { getArtifactPath, isFirmwareVersion, isFirmwareVersionId } = require("../services/firmware-artifact");
const {
    getFirmwareVersion, createFirmwareUpdate, getActiveFirmwareUpdate, startFirmwareUpdate, completeFirmwareUpdate
} = require("../services/firmware.service");

const OTA_PROTOCOL = 1;
const DEVICE_TIMEOUT_MS = 5000;

function getDownloadUrl(id) {
    let base;
    try {
        base = new URL(process.env.OTA_BACKEND_BASE_URL);
    } catch {
        return null;
    }
    if (base.protocol !== "http:" || base.username || base.password ||
        base.pathname !== "/" || base.search || base.hash ||
        ["localhost", "0.0.0.0", "[::]", "[::1]"].includes(base.hostname) ||
        base.hostname.startsWith("127.")) {
        return null;
    }
    return new URL(`/api/firmware/releases/${id}/download`, base).href;
}

async function artifactMatches(release) {
    const filePath = getArtifactPath(release.storage_key);
    if (!filePath || !/^[0-9a-f]{64}$/.test(release.sha256)) {
        return false;
    }
    try {
        const stat = await lstat(filePath);
        if (!stat.isFile() || stat.size !== release.size_bytes) {
            return false;
        }
        const hash = createHash("sha256");
        let size = 0;
        for await (const chunk of createReadStream(filePath)) {
            size += chunk.length;
            if (size > release.size_bytes) {
                return false;
            }
            hash.update(chunk);
        }
        return size === release.size_bytes && hash.digest("hex") === release.sha256;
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
        if (!isFirmwareVersionId(firmwareVersionId) || Object.keys(req.body).length !== 1) {
            return res.status(400).json({ error: "Provide a numeric firmwareVersionId as the only JSON field" });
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
                !(await artifactMatches(release))) {
                return res.status(409).json({ error: "Firmware release is incompatible or its artifact failed verification" });
            }
            const url = getDownloadUrl(release.id);
            if (!url) {
                return res.status(503).json({ error: "Configure OTA_BACKEND_BASE_URL as an HTTP origin reachable by the ESP32" });
            }

            // Older firmware accepts a bodyless trigger and ignores release parameters.
            let device;
            try {
                const status = await fetch(`${esp32Url}/api/status`, {
                    redirect: "error",
                    signal: AbortSignal.timeout(DEVICE_TIMEOUT_MS)
                });
                if (!status.ok) {
                    throw new Error("Device status request failed");
                }
                device = await status.json();
            } catch {
                return res.status(502).json({ error: "Could not verify ESP32 OTA capability" });
            }
            if (device?.otaProtocol !== OTA_PROTOCOL) {
                return res.status(409).json({ error: "ESP32 requires USB installation of version-specific OTA firmware" });
            }

            attempt = await createFirmwareUpdate({
                firmwareVersionId,
                previousVersion: isFirmwareVersion(device.firmwareVersion) ? device.firmwareVersion : null
            });
            // Persist the dispatch boundary first. A lost response must leave the device locked.
            if (!(await startFirmwareUpdate(attempt.id))) {
                throw new Error("Could not record OTA dispatch");
            }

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
                if ([400, 413].includes(response.status) && reply.status === "rejected") {
                    const reason = response.status === 413 ? "Firmware exceeds ESP32 OTA partition capacity" :
                        "ESP32 rejected the OTA parameters";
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
