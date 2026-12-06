const pool = require("../db");

// Logical identifier for the one device configured via ESP32_URL.
const DEVICE_ID = "esp32-c6";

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

async function createFirmwareUpdate({ firmwareVersionId, previousVersion, previousBootId, verificationTimeoutMs }) {
    const result = await pool.query(
        `INSERT INTO firmware_updates (
             firmware_version_id, device_id, previous_version, previous_boot_id,
             status, requested_at, started_at, verification_deadline_at
         )
         VALUES ($1, $2, $3, $4, 'in_progress', statement_timestamp(), statement_timestamp(),
                 statement_timestamp() + $5::integer * interval '1 millisecond')
         RETURNING *`,
        [firmwareVersionId, DEVICE_ID, previousVersion, previousBootId, verificationTimeoutMs]
    );
    return result.rows[0];
}

async function getUnresolvedFirmwareUpdate() {
    const result = await pool.query(
        `${updateHistoryQuery}
           AND (firmware_updates.status IN ('requested', 'in_progress') OR requires_reconciliation)`,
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
         SET status = $3, completed_at = clock_timestamp(), error_message = $4,
             requires_reconciliation = ($3 = 'unknown')
         WHERE id = $1 AND device_id = $2
           AND (status = 'in_progress' OR (status = 'requested' AND $3 <> 'success'))
         RETURNING *`,
        [id, DEVICE_ID, status, errorMessage]
    );
    return result.rows[0] ?? null;
}

const updateHistoryQuery = `
    SELECT firmware_updates.*, firmware_versions.version AS target_version
    FROM firmware_updates
    JOIN firmware_versions ON firmware_versions.id = firmware_updates.firmware_version_id
    WHERE firmware_updates.device_id = $1
`;

async function listFirmwareUpdates() {
    const result = await pool.query(
        `${updateHistoryQuery}
         ORDER BY firmware_updates.requested_at DESC, firmware_updates.id DESC`,
        [DEVICE_ID]
    );
    return result.rows;
}

async function getFirmwareUpdate(id) {
    const result = await pool.query(
        `${updateHistoryQuery} AND firmware_updates.id = $2`,
        [DEVICE_ID, id]
    );
    return result.rows[0] ?? null;
}

module.exports = {
    createFirmwareVersion,
    listFirmwareVersions,
    getFirmwareVersion,
    createFirmwareUpdate,
    getUnresolvedFirmwareUpdate,
    completeFirmwareUpdate,
    listFirmwareUpdates,
    getFirmwareUpdate
};
