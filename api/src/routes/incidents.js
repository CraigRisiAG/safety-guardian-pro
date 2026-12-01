import { Router } from "express";
import { z } from "zod";

import { query } from "../db/pool.js";

const listSchema = z.object({
  limit: z.coerce.number().int().positive().max(100).default(25),
  status: z.string().optional()
});

export const incidentsRouter = Router();

incidentsRouter.get("/", async (req, res, next) => {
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
    let whereClause = "WHERE i.organization_id = $1";

    if (status) {
      params.push(status);
      whereClause += ` AND i.status = $${params.length}`;
    }

    const result = await query(
      `
        SELECT
          i.id,
          i.incident_number,
          i.title,
          i.severity,
          i.status,
          i.location,
          i.occurred_at,
          s.name AS site_name
        FROM incidents i
        LEFT JOIN sites s ON s.id = i.site_id
        ${whereClause}
        ORDER BY i.occurred_at DESC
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
