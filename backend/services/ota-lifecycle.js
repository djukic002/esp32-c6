const { getUnresolvedFirmwareUpdate, completeFirmwareUpdate } = require("./firmware.service");

const OTA_PROTOCOL = 2;
const DEVICE_TIMEOUT_MS = 5000;
const verificationSeconds = Number(process.env.OTA_VERIFICATION_TIMEOUT_SECONDS ?? 180);
if (!Number.isInteger(verificationSeconds) || verificationSeconds < 10 || verificationSeconds > 3600) {
    throw new Error("OTA_VERIFICATION_TIMEOUT_SECONDS must be an integer between 10 and 3600");
}
const verificationTimeoutMs = verificationSeconds * 1000;

function isBootId(value) {
    return typeof value === "string" && value.length === 32 && /^[0-9a-f]+$/.test(value);
}

async function readDeviceStatus(esp32Url, timeoutMs = DEVICE_TIMEOUT_MS) {
    const response = await fetch(`${esp32Url}/api/status`, {
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs)
    });
    if (!response.ok) {
        throw new Error("Device status request failed");
    }
    return response.json();
}

const failureMessages = {
    download: "ESP32 firmware download failed",
    integrity: "ESP32 firmware integrity verification failed",
    flash: "ESP32 firmware flash failed",
    persistence: "ESP32 could not persist OTA verification evidence"
};

async function reconcile(esp32Url) {
    const attempt = await getUnresolvedFirmwareUpdate();
    if (!attempt || attempt.requires_reconciliation) {
        return;
    }
    if (!isBootId(attempt.previous_boot_id) || !attempt.verification_deadline_at) {
        await completeFirmwareUpdate(attempt.id, "unknown", "Legacy attempt has no pre-dispatch boot evidence");
        return;
    }

    // An offline or busy device is expected during the synchronous device-side flash.
    const deadline = attempt.verification_deadline_at.getTime();
    const remaining = deadline - Date.now();
    const device = remaining > 0
        ? await readDeviceStatus(esp32Url, Math.min(remaining, DEVICE_TIMEOUT_MS)).catch(() => null)
        : null;
    const ota = device?.ota;
    if (Date.now() < deadline && device?.otaProtocol === OTA_PROTOCOL && isBootId(device.bootId) &&
        ota?.attemptId === attempt.id && ota.previousBootId === attempt.previous_boot_id &&
        ota.targetVersion === attempt.target_version) {
        if (ota.state === "failed" && Object.hasOwn(failureMessages, ota.error)) {
            await completeFirmwareUpdate(attempt.id, "failed", failureMessages[ota.error]);
            return;
        }
        if (ota.state === "booted" && device.bootId !== attempt.previous_boot_id &&
            device.firmwareVersion === attempt.target_version) {
            await completeFirmwareUpdate(attempt.id, "success");
            return;
        }
    }

    if (Date.now() >= deadline) {
        await completeFirmwareUpdate(attempt.id, "unknown", "OTA verification timed out without correlated device evidence");
    }
}

function startOtaMonitor(esp32Url) {
    let polling = false;
    async function poll() {
        if (polling) {
            return;
        }
        polling = true;
        try {
            await reconcile(esp32Url);
        } catch (error) {
            console.error("OTA reconciliation failed:", error.code ?? error.name);
        } finally {
            polling = false;
        }
    }
    void poll();
    setInterval(poll, 3000).unref();
}

module.exports = { OTA_PROTOCOL, DEVICE_TIMEOUT_MS, verificationTimeoutMs, isBootId, readDeviceStatus, startOtaMonitor };
