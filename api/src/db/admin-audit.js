import { query } from "./pool.js";

export const logAdminAction = async ({ userId, action, entityType, entityId, changes }) => {
  const profileResult = await query(
    `
      SELECT id
      FROM admin_profiles
      WHERE user_id = $1
      LIMIT 1
    `,
    [userId]
  );

  if (profileResult.rowCount === 0) {
    return;
  }

  await query(
    `
      INSERT INTO admin_audit_log (
        admin_profile_id,
        action,
        entity_type,
        entity_id,
        changes_json
      )
      VALUES ($1, $2, $3, $4, $5)
    `,
    [
      profileResult.rows[0].id,
      action,
      entityType,
      entityId ?? null,
      changes ? JSON.stringify(changes) : null
    ]
  );
};
