BEGIN;

-- Adds credential storage and lockout metadata for API authentication.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS user_credentials (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    password_hash VARCHAR(255) NOT NULL,
    password_changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    failed_login_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until TIMESTAMPTZ,
    last_login_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_user_credentials_user UNIQUE (user_id),
    CONSTRAINT chk_user_credentials_failed_attempts_nonnegative CHECK (failed_login_attempts >= 0)
);

CREATE INDEX IF NOT EXISTS idx_user_credentials_locked_until ON user_credentials (locked_until);

COMMIT;
