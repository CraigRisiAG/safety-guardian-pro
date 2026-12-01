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
  startTime: z.string().datetime().optional(),
  notes: z.string().max(2_000).optional()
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
          d.drill_name,
          d.drill_type,
          d.status,
          d.start_time,
          d.end_time,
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
    const { siteId, drillName, drillType, startTime, notes } = parsed.data;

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
        VALUES ($1, $2, $3, $4, 'scheduled', $5::timestamptz, $6, $7)
        RETURNING id, drill_name, drill_type, status, start_time
      `,
      [orgId, siteId ?? null, drillName, drillType, startTime ?? null, initiatorId, notes ?? null]
    );

    await logAdminAction({
      userId: initiatorId,
      action: "CREATE_DRILL",
      entityType: "drills",
      entityId: insertResult.rows[0].id,
      changes: {
        drillName,
        drillType,
        startTime: startTime ?? null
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
