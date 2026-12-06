BEGIN;

CREATE TABLE IF NOT EXISTS firmware_versions (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    version TEXT NOT NULL UNIQUE CHECK (version = btrim(version) AND version <> ''),
    storage_key TEXT NOT NULL CHECK (btrim(storage_key) <> ''),
    size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
    sha256 TEXT NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    description TEXT,
    target_chip TEXT NOT NULL DEFAULT 'ESP32-C6' CHECK (target_chip = 'ESP32-C6'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp()
);

CREATE TABLE IF NOT EXISTS firmware_updates (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    firmware_version_id INTEGER NOT NULL REFERENCES firmware_versions(id) ON DELETE RESTRICT,
    device_id TEXT NOT NULL DEFAULT 'esp32-c6'
        CHECK (device_id = btrim(device_id) AND device_id <> ''),
    previous_version TEXT CHECK (previous_version = btrim(previous_version) AND previous_version <> ''),
    status TEXT NOT NULL DEFAULT 'requested',
    requested_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    error_message TEXT,

    CONSTRAINT firmware_updates_status_timestamps CHECK (
        (status = 'requested' AND started_at IS NULL AND completed_at IS NULL)
        OR (status = 'in_progress' AND started_at IS NOT NULL AND completed_at IS NULL)
        OR (status = 'success' AND started_at IS NOT NULL AND completed_at IS NOT NULL)
        OR (status IN ('failed', 'unknown') AND completed_at IS NOT NULL)
    ),
    CONSTRAINT firmware_updates_time_order CHECK (
        (started_at IS NULL OR started_at >= requested_at)
        AND (completed_at IS NULL OR completed_at >= COALESCE(started_at, requested_at))
    ),
    CONSTRAINT firmware_updates_error_status CHECK (
        error_message IS NULL OR status IN ('failed', 'unknown')
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS firmware_updates_one_active_per_device
    ON firmware_updates (device_id)
    WHERE status IN ('requested', 'in_progress');

CREATE INDEX IF NOT EXISTS firmware_updates_device_history_idx
    ON firmware_updates (device_id, requested_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS firmware_updates_firmware_version_idx
    ON firmware_updates (firmware_version_id);

COMMIT;
