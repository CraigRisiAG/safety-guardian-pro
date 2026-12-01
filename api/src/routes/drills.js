import { Router } from "express";
import { z } from "zod";

import { logAdminAction } from "../db/admin-audit.js";
import { query } from "../db/pool.js";
import { requireRoles } from "../middleware/authorize.js";

const listSchema = z.object({
  limit: z.coerce.number().int().positive().max(100).default(25),
  status: z.string().optional()
});

const createSchema = z.object({
  siteId: z.coerce.number().int().positive().optional(),
  drillName: z.string().min(3).max(200),
  drillType: z.string().min(2).max(60),
  status: z.enum(["scheduled", "active"]).optional(),
  startTime: z.string().datetime().optional(),
  notes: z.string().max(2_000).optional()
});

const statusUpdateSchema = z.object({
  status: z.enum(["completed", "cancelled"])
});

export const drillsRouter = Router();

drillsRouter.get("/", async (req, res, next) => {
  try {
    const parsed = listSchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({
        error: "Validation Error",
        message: "Invalid query parameters.",
        requestId: req.requestId
      });
    }

    const { limit, status } = parsed.data;
    const orgId = req.auth.orgId;

    const params = [orgId, limit];
    let whereClause = "WHERE d.organization_id = $1";

    if (status) {
      params.push(status);
      whereClause += ` AND d.status = $${params.length}`;
    }

    const result = await query(
      `
        SELECT
          d.id,
          d.site_id,
          d.drill_name,
          d.drill_type,
          d.status,
          d.start_time,
          d.end_time,
          d.notes,
          d.initiated_by_user_id,
          s.name AS site_name
        FROM drills d
        LEFT JOIN sites s ON s.id = d.site_id
        ${whereClause}
        ORDER BY d.created_at DESC
        LIMIT $2
      `,
      params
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

drillsRouter.post("/", requireRoles(["site-admin", "org-admin", "super-admin"]), async (req, res, next) => {
  try {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "Validation Error",
        message: "Invalid drill payload.",
        requestId: req.requestId
      });
    }

    const orgId = req.auth.orgId;
    const initiatorId = Number(req.auth.sub);
    const { siteId, drillName, drillType, status, startTime, notes } = parsed.data;
    const resolvedStatus = status ?? (startTime ? "scheduled" : "active");
    const resolvedStartTime = startTime ?? (resolvedStatus === "active" ? new Date().toISOString() : null);

    const insertResult = await query(
      `
        INSERT INTO drills (
          organization_id,
          site_id,
          drill_name,
          drill_type,
          status,
          start_time,
          initiated_by_user_id,
          notes
        )
        VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7, $8)
        RETURNING id, site_id, drill_name, drill_type, status, start_time, end_time, notes, initiated_by_user_id
      `,
      [orgId, siteId ?? null, drillName, drillType, resolvedStatus, resolvedStartTime, initiatorId, notes ?? null]
    );

    await logAdminAction({
      userId: initiatorId,
      action: "CREATE_DRILL",
      entityType: "drills",
      entityId: insertResult.rows[0].id,
      changes: {
        drillName,
        drillType,
        status: resolvedStatus,
        startTime: resolvedStartTime
      }
    });

    return res.status(201).json({
      data: insertResult.rows[0],
      requestId: req.requestId
    });
  } catch (error) {
    return next(error);
  }
});

drillsRouter.patch("/:drillId/status", requireRoles(["site-admin", "org-admin", "super-admin"]), async (req, res, next) => {
  try {
    const parsed = statusUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "Validation Error",
        message: "Invalid drill status payload.",
        requestId: req.requestId
      });
    }

    const drillId = Number(req.params.drillId);
    if (!Number.isFinite(drillId)) {
      return res.status(400).json({
        error: "Validation Error",
        message: "drillId must be numeric.",
        requestId: req.requestId
      });
    }

    const orgId = req.auth.orgId;
    const actorUserId = Number(req.auth.sub);
    const endTimeSql = parsed.data.status === "completed" ? "NOW()" : "end_time";

    const result = await query(
      `
        UPDATE drills
        SET
          status = $1,
          end_time = ${endTimeSql},
          updated_at = NOW()
        WHERE organization_id = $2
          AND id = $3
        RETURNING id, site_id, drill_name, drill_type, status, start_time, end_time, notes, initiated_by_user_id
      `,
      [parsed.data.status, orgId, drillId]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({
        error: "Not Found",
        message: "Drill not found.",
        requestId: req.requestId
      });
    }

    await logAdminAction({
      userId: actorUserId,
      action: "UPDATE_DRILL_STATUS",
      entityType: "drills",
      entityId: drillId,
      changes: parsed.data
    });

    return res.json({
      data: result.rows[0],
      requestId: req.requestId
    });
  } catch (error) {
    return next(error);
  }
});
