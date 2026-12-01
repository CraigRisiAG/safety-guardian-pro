import { Router } from "express";
import { z } from "zod";

import { logAdminAction } from "../db/admin-audit.js";
import { query } from "../db/pool.js";
import { requireRoles } from "../middleware/authorize.js";

export const adminRouter = Router();

const updateSettingSchema = z.object({
  value: z.unknown()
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
