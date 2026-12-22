BEGIN;

ALTER TABLE firmware_updates
    DROP CONSTRAINT firmware_updates_status_timestamps;

UPDATE firmware_updates
SET status = 'unknown',
    completed_at = GREATEST(statement_timestamp(), requested_at),
    error_message = 'Legacy request has no recorded dispatch'
WHERE status = 'requested';

ALTER TABLE firmware_updates
    ALTER COLUMN status SET DEFAULT 'in_progress',
    ALTER COLUMN started_at SET DEFAULT statement_timestamp(),
    ADD CONSTRAINT firmware_updates_status_timestamps CHECK (
        (status = 'in_progress' AND started_at IS NOT NULL AND completed_at IS NULL)
        OR (status = 'success' AND started_at IS NOT NULL AND completed_at IS NOT NULL)
        OR (status IN ('failed', 'unknown') AND completed_at IS NOT NULL)
    );

DROP INDEX firmware_updates_one_active_per_device;
CREATE UNIQUE INDEX firmware_updates_one_active_per_device
    ON firmware_updates (device_id)
    WHERE status = 'in_progress';

COMMIT;
