import { Router } from "express";
import { z } from "zod";

import { logAdminAction } from "../db/admin-audit.js";
import { query } from "../db/pool.js";
import { requireRoles } from "../middleware/authorize.js";

export const adminRouter = Router();

const ALLOWED_SETTING_KEYS = new Set([
  "branding",
  "buildings",
  "compliance_scoring",
  "compliance_categories",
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

const workDaySchema = z.enum([
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday"
]);

const settingValueSchemas = {
  branding: z.object({
    appName: z.string().min(1),
    appShortName: z.string().min(1),
    appDescription: z.string().min(1),
    themeColor: z.string().min(1),
    backgroundColor: z.string().min(1),
    faviconUrl: z.string().min(1),
    appleTouchIconUrl: z.string().min(1),
    socialImageUrl: z.string().min(1)
  }),
  buildings: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string().min(1),
      address: z.string().optional(),
      floors: z.array(
        z.object({
          id: z.string().min(1),
          buildingId: z.string().min(1),
          name: z.string().min(1),
          level: z.number(),
          areas: z.array(
            z.object({
              id: z.string().min(1),
              floorId: z.string().min(1),
              name: z.string().min(1),
              capacity: z.number().optional(),
              expectedHeadcount: z.number().optional(),
              hasEmergencyEquipment: z.boolean().optional()
            })
          )
        })
      ),
      createdAt: z.union([z.string(), z.date()]),
      updatedAt: z.union([z.string(), z.date()])
    })
  ),
  compliance_scoring: z.object({
    weights: z.object({
      checksQuality: z.number(),
      officialCoverage: z.number(),
      drillSuccess: z.number(),
      areaReportCoverage: z.number()
    }),
    checksPartialCredit: z.number(),
    overduePenaltyPerCheck: z.number(),
    drillFailureThresholdPercent: z.number(),
    areaReportPeriod: z.enum(["monthly", "quarterly"])
  }),
  compliance_categories: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string().min(1),
      color: z.string().min(1),
      icon: z.string().optional()
    })
  ),
  default_language: z.string().min(1),
  drill_operation_types: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string().min(1),
      category: z.enum(["drill", "emergency"]),
      enabled: z.boolean()
    })
  ),
  drill_success_criteria: z.object({
    drillPassThresholdPercent: z.number(),
    drillPassThresholdMinutes: z.number()
  }),
  health_officials_required_days: z.array(workDaySchema),
  supported_languages: z.array(z.string().min(1)),
  compliance_checks: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string().min(1),
      description: z.string(),
      frequency: z.enum(["daily", "weekly", "monthly", "quarterly", "annually"]),
      buildingIds: z.array(z.string()),
      floorIds: z.array(z.string()).optional(),
      areaIds: z.array(z.string()).optional(),
      lastCompleted: z.union([z.string(), z.date()]).optional(),
      nextDue: z.union([z.string(), z.date()]),
      assignedTo: z.string().optional(),
      assignedUsers: z.array(z.string()),
      assignedSafetyRoles: z.array(z.string()).optional(),
      status: z.enum(["pending", "completed", "overdue", "not_applicable"]),
      category: z.string().min(1),
      isRecurring: z.boolean(),
      recurrencePattern: z.enum(["none", "monthly_same_date", "monthly_last_day", "monthly_last_working_day", "monthly_week_of_month"]).optional(),
      recurrenceWeekOfMonth: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal("last")]).optional(),
      recurrenceWeekday: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(6)]).optional(),
      customFrequencyDays: z.number().optional(),
      startDate: z.union([z.string(), z.date()]).optional(),
      endDate: z.union([z.string(), z.date()]).optional(),
      reminderDaysBefore: z.number().optional(),
      lastMissedDueAt: z.union([z.string(), z.date()]).optional(),
      lastMissedNotificationAt: z.union([z.string(), z.date()]).optional(),
      trainingDetails: z.record(z.unknown()).optional()
    })
  ),
  safety_check_items: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string().min(1),
      description: z.string(),
      category: z.string().min(1),
      required: z.boolean(),
      order: z.number()
    })
  ),
  custom_incident_fields: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string().min(1),
      label: z.string().min(1),
      type: z.enum(["text", "textarea", "select", "checkbox", "date", "number"]),
      required: z.boolean(),
      options: z.array(z.string()).optional(),
      placeholder: z.string().optional(),
      order: z.number(),
      enabled: z.boolean()
    })
  ),
  check_type_fields: z.array(z.record(z.unknown()))
};

const updateSettingSchema = z.object({
  value: z.unknown()
});

const userPermissionSchema = z.object({
  id: z.string().min(1),
  userId: z.string().min(1),
  staffCode: z.string().max(8).optional(),
  userName: z.string().min(1),
  email: z.string().email(),
  requiresAdditionalAssistance: z.boolean().optional(),
  role: z.enum(["viewer", "reporter", "responder", "admin", "super_admin"]),
  buildingAccess: z.array(z.string()),
  primaryFloorId: z.string().optional(),
  primaryAreaId: z.string().optional(),
  workDays: z.array(workDaySchema),
  safetyRoles: z.array(z.enum(["fire_marshall", "evacuation_warden", "first_aider", "health_safety_officer"])),
  canStartDrills: z.boolean(),
  canResolveIncidents: z.boolean(),
  canManageUsers: z.boolean(),
  createdAt: z.union([z.string(), z.date()]),
  updatedAt: z.union([z.string(), z.date()])
});

const userPermissionsSchema = z.object({
  permissions: z.array(userPermissionSchema)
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

adminRouter.get("/settings-sync-status", async (req, res, next) => {
  try {
    const orgId = req.auth.orgId;

    const result = await query(
      `
        SELECT MAX(updated_at) AS last_sync_at
        FROM admin_settings
        WHERE organization_id = $1
      `,
      [orgId]
    );

    const lastSyncAt = result.rows[0]?.last_sync_at ?? null;

    return res.json({
      data: {
        lastSyncAt
      },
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

      const schema = settingValueSchemas[settingKey];
      const valueParsed = schema?.safeParse(settingValue);
      if (!valueParsed?.success) {
        return res.status(400).json({
          error: "Validation Error",
          message: "Invalid setting value payload.",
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
