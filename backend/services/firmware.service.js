const pool = require("../db");

// Logical identifier for the one device configured via ESP32_URL.
const DEVICE_ID = "esp32-c6";
const updateDetails = `
    SELECT firmware_updates.*, firmware_versions.version AS target_version
    FROM firmware_updates
    JOIN firmware_versions ON firmware_versions.id = firmware_updates.firmware_version_id
`;

async function createFirmwareVersion({ version, storageKey, sizeBytes, sha256, description = null }) {
    const result = await pool.query(
        `INSERT INTO firmware_versions (version, storage_key, size_bytes, sha256, description)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [version, storageKey, sizeBytes, sha256, description]
    );
    return result.rows[0];
}

async function listFirmwareVersions() {
    const result = await pool.query(
        "SELECT * FROM firmware_versions ORDER BY created_at DESC, id DESC"
    );
    return result.rows;
}

async function getFirmwareVersion(id) {
    const result = await pool.query("SELECT * FROM firmware_versions WHERE id = $1", [id]);
    return result.rows[0] ?? null;
}

async function createFirmwareUpdate({ firmwareVersionId, previousVersion = null }) {
    const result = await pool.query(
        `INSERT INTO firmware_updates (firmware_version_id, device_id, previous_version)
         VALUES ($1, $2, $3)
         RETURNING *`,
        [firmwareVersionId, DEVICE_ID, previousVersion]
    );
    return result.rows[0];
}

async function getActiveFirmwareUpdate() {
    const result = await pool.query(
        `${updateDetails}
         WHERE firmware_updates.device_id = $1 AND firmware_updates.status = 'in_progress'`,
        [DEVICE_ID]
    );
    return result.rows[0] ?? null;
}

async function completeFirmwareUpdate(id, status, errorMessage = null) {
    if (!["success", "failed", "unknown"].includes(status)) {
        throw new RangeError("Expected a terminal firmware update status");
    }

    const result = await pool.query(
        `UPDATE firmware_updates
         SET status = $3, completed_at = clock_timestamp(), error_message = $4
         WHERE id = $1 AND device_id = $2 AND status = 'in_progress'
         RETURNING *`,
        [id, DEVICE_ID, status, errorMessage]
    );
    return result.rows[0] ?? null;
}

async function expireFirmwareUpdates() {
    await pool.query(
        `UPDATE firmware_updates
         SET status = 'unknown', completed_at = clock_timestamp(),
             error_message = 'OTA outcome could not be confirmed within 180 seconds'
         WHERE device_id = $1 AND status = 'in_progress'
           AND started_at <= statement_timestamp() - INTERVAL '180 seconds'`,
        [DEVICE_ID]
    );
}

async function listFirmwareUpdates() {
    const result = await pool.query(
        `${updateDetails}
         WHERE firmware_updates.device_id = $1
         ORDER BY firmware_updates.requested_at DESC, firmware_updates.id DESC`,
        [DEVICE_ID]
    );
    return result.rows;
}

async function getFirmwareUpdate(id) {
    const result = await pool.query(
        `${updateDetails}
         WHERE firmware_updates.device_id = $1 AND firmware_updates.id = $2`,
        [DEVICE_ID, id]
    );
    return result.rows[0] ?? null;
}

module.exports = {
    createFirmwareVersion,
    listFirmwareVersions,
    getFirmwareVersion,
    createFirmwareUpdate,
    getActiveFirmwareUpdate,
    completeFirmwareUpdate,
    expireFirmwareUpdates,
    listFirmwareUpdates,
    getFirmwareUpdate
};
