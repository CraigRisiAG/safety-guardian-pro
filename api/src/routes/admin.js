import { Router } from "express";
import { z } from "zod";

import { logAdminAction } from "../db/admin-audit.js";
import { query } from "../db/pool.js";
import { requireRoles } from "../middleware/authorize.js";

export const adminRouter = Router();

const ALLOWED_SETTING_KEYS = new Set([
  "branding",
  "compliance_scoring",
  "default_language",
  "drill_operation_types",
  "drill_success_criteria",
  "health_officials_required_days",
  "supported_languages",
  "compliance_checks",
  "safety_check_items",
  "custom_incident_fields",
  "check_type_fields"
]);

const updateSettingSchema = z.object({
  value: z.unknown()
});

const userPermissionsSchema = z.object({
  permissions: z.array(z.record(z.unknown()))
});

adminRouter.get("/settings", async (req, res, next) => {
  try {
    const orgId = req.auth.orgId;

    const result = await query(
      `
        SELECT
          setting_key,
          setting_value_json,
          updated_at
        FROM admin_settings
        WHERE organization_id = $1
        ORDER BY setting_key ASC
      `,
      [orgId]
    );

    return res.json({
      data: result.rows,
      count: result.rowCount,
      requestId: req.requestId
    });
  } catch (error) {
    return next(error);
  }
});

adminRouter.put(
  "/settings/:settingKey",
  requireRoles(["site-admin", "org-admin", "super-admin"]),
  async (req, res, next) => {
    try {
      const parsed = updateSettingSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: "Validation Error",
          message: "Settings payload must include a value.",
          requestId: req.requestId
        });
      }

      const orgId = req.auth.orgId;
      const actorUserId = Number(req.auth.sub);
      const settingKey = req.params.settingKey;
      const settingValue = parsed.data.value;

      if (!ALLOWED_SETTING_KEYS.has(settingKey)) {
        return res.status(400).json({
          error: "Validation Error",
          message: "Unsupported setting key.",
          requestId: req.requestId
        });
      }

      const result = await query(
        `
          INSERT INTO admin_settings (
            organization_id,
            setting_key,
            setting_value_json,
            updated_by_user_id,
            updated_at
          )
          VALUES ($1, $2, $3::jsonb, $4, NOW())
          ON CONFLICT (organization_id, setting_key)
          DO UPDATE SET
            setting_value_json = EXCLUDED.setting_value_json,
            updated_by_user_id = EXCLUDED.updated_by_user_id,
            updated_at = NOW()
          RETURNING setting_key, setting_value_json, updated_at
        `,
        [orgId, settingKey, JSON.stringify(settingValue), actorUserId]
      );

      await logAdminAction({
        userId: actorUserId,
        action: "UPSERT_SETTING",
        entityType: "admin_settings",
        entityId: null,
        changes: {
          settingKey,
          settingValue
        }
      });

      return res.json({
        data: result.rows[0],
        requestId: req.requestId
      });
    } catch (error) {
      return next(error);
    }
  }
);

adminRouter.get("/user-permissions", async (req, res, next) => {
  try {
    const orgId = req.auth.orgId;

    const result = await query(
      `
        SELECT setting_value_json
        FROM admin_settings
        WHERE organization_id = $1
          AND setting_key = 'user_permissions'
        LIMIT 1
      `,
      [orgId]
    );

    const permissions = result.rowCount > 0 && Array.isArray(result.rows[0].setting_value_json)
      ? result.rows[0].setting_value_json
      : [];

    return res.json({
      data: permissions,
      count: permissions.length,
      requestId: req.requestId
    });
  } catch (error) {
    return next(error);
  }
});

adminRouter.put(
  "/user-permissions",
  requireRoles(["site-admin", "org-admin", "super-admin"]),
  async (req, res, next) => {
    try {
      const parsed = userPermissionsSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: "Validation Error",
          message: "permissions must be an array.",
          requestId: req.requestId
        });
      }

      const orgId = req.auth.orgId;
      const actorUserId = Number(req.auth.sub);

      const result = await query(
        `
          INSERT INTO admin_settings (
            organization_id,
            setting_key,
            setting_value_json,
            updated_by_user_id,
            updated_at
          )
          VALUES ($1, 'user_permissions', $2::jsonb, $3, NOW())
          ON CONFLICT (organization_id, setting_key)
          DO UPDATE SET
            setting_value_json = EXCLUDED.setting_value_json,
            updated_by_user_id = EXCLUDED.updated_by_user_id,
            updated_at = NOW()
          RETURNING setting_key, setting_value_json, updated_at
        `,
        [orgId, JSON.stringify(parsed.data.permissions), actorUserId]
      );

      await logAdminAction({
        userId: actorUserId,
        action: "UPSERT_USER_PERMISSIONS",
        entityType: "admin_settings",
        entityId: null,
        changes: {
          count: parsed.data.permissions.length
        }
      });

      return res.json({
        data: result.rows[0].setting_value_json,
        count: parsed.data.permissions.length,
        requestId: req.requestId
      });
    } catch (error) {
      return next(error);
    }
  }
);
