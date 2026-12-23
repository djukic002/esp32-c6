const {
    getActiveFirmwareUpdate, completeFirmwareUpdate, expireFirmwareUpdates
} = require("./firmware.service");

const OTA_PROTOCOL = 2;

async function reconcileFirmwareUpdate(device) {
    await processOtaOutcome(device);
    await expireFirmwareUpdates();
}

async function processOtaOutcome(device) {
    const ota = device?.ota;
    if (device?.otaProtocol !== OTA_PROTOCOL || !ota ||
        (ota.outcome !== "success" && ota.outcome !== "failed")) {
        return;
    }

    const attempt = await getActiveFirmwareUpdate();
    if (!attempt || ota.attemptId !== attempt.id || ota.targetVersion !== attempt.target_version) {
        return;
    }

    if (ota.outcome === "failed") {
        await completeFirmwareUpdate(attempt.id, "failed", "ESP32 reported an OTA failure");
    } else if (device.firmwareVersion === attempt.target_version) {
        await completeFirmwareUpdate(attempt.id, "success");
    }
}

module.exports = { OTA_PROTOCOL, reconcileFirmwareUpdate };
