BEGIN;

-- Dev/test credentials only. Rotate immediately in any shared environment.
INSERT INTO user_credentials (user_id, password_hash)
SELECT
    u.id,
    crypt('ChangeMe123!', gen_salt('bf', 12))
FROM users u
ON CONFLICT (user_id)
DO UPDATE SET
    password_hash = EXCLUDED.password_hash,
    password_changed_at = NOW(),
    failed_login_attempts = 0,
    locked_until = NULL,
    updated_at = NOW();

COMMIT;
