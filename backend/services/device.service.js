const DEVICE_TIMEOUT_MS = 5000;

async function getDeviceStatus(esp32Url) {
    const response = await fetch(`${esp32Url}/api/status`, {
        redirect: "error",
        signal: AbortSignal.timeout(DEVICE_TIMEOUT_MS)
    });
    if (!response.ok) {
        throw new Error("ESP32 returned a status error");
    }
    return response.json();
}

module.exports = { DEVICE_TIMEOUT_MS, getDeviceStatus };
