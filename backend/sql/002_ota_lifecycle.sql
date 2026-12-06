BEGIN;

ALTER TABLE firmware_updates
    ADD COLUMN IF NOT EXISTS previous_boot_id TEXT,
    ADD COLUMN IF NOT EXISTS verification_deadline_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS requires_reconciliation BOOLEAN NOT NULL DEFAULT FALSE
        CHECK (NOT requires_reconciliation OR status = 'unknown'),
    ADD COLUMN IF NOT EXISTS reconciled_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS firmware_updates_one_unresolved_per_device
    ON firmware_updates (device_id)
    WHERE status IN ('requested', 'in_progress') OR requires_reconciliation;

COMMIT;
