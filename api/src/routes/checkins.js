import { Router } from "express";
import { z } from "zod";

import { logAdminAction } from "../db/admin-audit.js";
import { query } from "../db/pool.js";
import { isAdminRole } from "../middleware/authorize.js";

const listSchema = z.object({
  limit: z.coerce.number().int().positive().max(100).default(50),
  drillId: z.coerce.number().int().positive().optional()
});

const upsertSchema = z.object({
  drillId: z.coerce.number().int().positive(),
  userId: z.coerce.number().int().positive().optional(),
  status: z.enum(["safe", "needs-assistance", "pending", "unreachable"]),
  location: z.string().max(200).optional(),
  notes: z.string().max(2_000).optional(),
  source: z.enum(["web", "mobile", "public_link"]).default("web")
});

export const checkinsRouter = Router();

checkinsRouter.get("/", async (req, res, next) => {
  try {
    const parsed = listSchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({
        error: "Validation Error",
        message: "Invalid query parameters.",
        requestId: req.requestId
      });
    }

    const { limit, drillId } = parsed.data;
    const orgId = req.auth.orgId;

    const params = [orgId, limit];
    let whereClause = "WHERE d.organization_id = $1";

    if (drillId) {
      params.push(drillId);
      whereClause += ` AND sc.drill_id = $${params.length}`;
    }

    const result = await query(
      `
        SELECT
          sc.id,
          sc.drill_id,
          sc.user_id,
          sc.status,
          sc.checked_in_at,
          sc.location,
          sc.source,
          d.drill_name,
          u.first_name,
          u.last_name
        FROM safety_checkins sc
        INNER JOIN drills d ON d.id = sc.drill_id
        INNER JOIN users u ON u.id = sc.user_id
        ${whereClause}
        ORDER BY sc.created_at DESC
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

checkinsRouter.post("/", async (req, res, next) => {
  try {
    const parsed = upsertSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "Validation Error",
        message: "Invalid check-in payload.",
        requestId: req.requestId
      });
    }

    const actorUserId = Number(req.auth.sub);
    const adminRole = isAdminRole(req.auth.role);
    const requestedUserId = parsed.data.userId ?? actorUserId;

    if (!adminRole && requestedUserId !== actorUserId) {
      return res.status(403).json({
        error: "Forbidden",
        message: "You can only submit your own safety check-in.",
        requestId: req.requestId
      });
    }

    const result = await query(
      `
        INSERT INTO safety_checkins (
          drill_id,
          user_id,
          status,
          checked_in_at,
          location,
          notes,
          source
        )
        VALUES (
          $1,
          $2,
          $3,
          CASE WHEN $3 = 'pending' THEN NULL ELSE NOW() END,
          $4,
          $5,
          $6
        )
        ON CONFLICT (drill_id, user_id)
        DO UPDATE SET
          status = EXCLUDED.status,
          checked_in_at = EXCLUDED.checked_in_at,
          location = EXCLUDED.location,
          notes = EXCLUDED.notes,
          source = EXCLUDED.source,
          updated_at = NOW()
        RETURNING id, drill_id, user_id, status, checked_in_at, location, notes, source
      `,
      [
        parsed.data.drillId,
        requestedUserId,
        parsed.data.status,
        parsed.data.location ?? null,
        parsed.data.notes ?? null,
        parsed.data.source
      ]
    );

    if (adminRole) {
      await logAdminAction({
        userId: actorUserId,
        action: "UPSERT_CHECKIN",
        entityType: "safety_checkins",
        entityId: result.rows[0].id,
        changes: {
          drillId: parsed.data.drillId,
          userId: requestedUserId,
          status: parsed.data.status
        }
      });
    }

    return res.status(201).json({
      data: result.rows[0],
      requestId: req.requestId
    });
  } catch (error) {
    return next(error);
  }
});
