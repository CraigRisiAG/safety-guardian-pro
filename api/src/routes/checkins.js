import { Router } from "express";
import { z } from "zod";

import { query } from "../db/pool.js";

const listSchema = z.object({
  limit: z.coerce.number().int().positive().max(100).default(50),
  drillId: z.coerce.number().int().positive().optional()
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
