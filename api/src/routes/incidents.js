import { Router } from "express";
import { z } from "zod";

import { logAdminAction } from "../db/admin-audit.js";
import { query } from "../db/pool.js";
import { isAdminRole, requireRoles } from "../middleware/authorize.js";

const listSchema = z.object({
  limit: z.coerce.number().int().positive().max(100).default(25),
  status: z.string().optional()
});

const createSchema = z.object({
  siteId: z.coerce.number().int().positive().optional(),
  title: z.string().min(3).max(200),
  description: z.string().max(4_000).optional(),
  severity: z.enum(["low", "medium", "high", "critical"]),
  location: z.string().max(200).optional(),
  occurredAt: z.string().datetime().optional()
});

const updateSchema = z.object({
  title: z.string().min(3).max(200).optional(),
  description: z.string().max(4_000).optional(),
  severity: z.enum(["low", "medium", "high", "critical"]).optional(),
  status: z.enum(["open", "investigating", "resolved", "closed"]).optional(),
  location: z.string().max(200).optional(),
  occurredAt: z.string().datetime().optional()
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
          i.site_id,
          i.incident_number,
          i.title,
          i.description,
          i.severity,
          i.status,
          i.location,
          i.occurred_at,
          i.reported_by_user_id,
          u.first_name AS reporter_first_name,
          u.last_name AS reporter_last_name,
          s.name AS site_name
        FROM incidents i
        LEFT JOIN sites s ON s.id = i.site_id
        LEFT JOIN users u ON u.id = i.reported_by_user_id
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

incidentsRouter.post("/", async (req, res, next) => {
  try {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "Validation Error",
        message: "Invalid incident payload.",
        requestId: req.requestId
      });
    }

    const orgId = req.auth.orgId;
    const reporterId = Number(req.auth.sub);
    const { siteId, title, description, severity, location, occurredAt } = parsed.data;

    const sequenceResult = await query(
      `
        SELECT COALESCE(COUNT(1), 0) + 1 AS next_number
        FROM incidents
        WHERE organization_id = $1
      `,
      [orgId]
    );

    const incidentNumber = `INC-${new Date().getUTCFullYear()}-${String(sequenceResult.rows[0].next_number).padStart(4, "0")}`;

    const insertResult = await query(
      `
        INSERT INTO incidents (
          organization_id,
          site_id,
          incident_number,
          title,
          description,
          severity,
          status,
          location,
          reported_by_user_id,
          occurred_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, 'open', $7, $8, COALESCE($9::timestamptz, NOW()))
        RETURNING id, site_id, incident_number, title, description, severity, status, location, occurred_at, reported_by_user_id
      `,
      [orgId, siteId ?? null, incidentNumber, title, description ?? null, severity, location ?? null, reporterId, occurredAt ?? null]
    );

    if (isAdminRole(req.auth.role)) {
      await logAdminAction({
        userId: reporterId,
        action: "CREATE_INCIDENT",
        entityType: "incidents",
        entityId: insertResult.rows[0].id,
        changes: {
          incidentNumber,
          severity,
          title
        }
      });
    }

    return res.status(201).json({
      data: insertResult.rows[0],
      requestId: req.requestId
    });
  } catch (error) {
    return next(error);
  }
});

incidentsRouter.patch("/:incidentId", requireRoles(["site-admin", "org-admin", "super-admin"]), async (req, res, next) => {
  try {
    const parsed = updateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "Validation Error",
        message: "Invalid incident update payload.",
        requestId: req.requestId
      });
    }

    const incidentId = Number(req.params.incidentId);
    if (!Number.isFinite(incidentId)) {
      return res.status(400).json({
        error: "Validation Error",
        message: "incidentId must be numeric.",
        requestId: req.requestId
      });
    }

    const orgId = req.auth.orgId;
    const actorUserId = Number(req.auth.sub);

    const fields = [];
    const values = [];

    if (parsed.data.title !== undefined) {
      values.push(parsed.data.title);
      fields.push(`title = $${values.length}`);
    }

    if (parsed.data.description !== undefined) {
      values.push(parsed.data.description);
      fields.push(`description = $${values.length}`);
    }

    if (parsed.data.severity !== undefined) {
      values.push(parsed.data.severity);
      fields.push(`severity = $${values.length}`);
    }

    if (parsed.data.status !== undefined) {
      values.push(parsed.data.status);
      fields.push(`status = $${values.length}`);
    }

    if (parsed.data.location !== undefined) {
      values.push(parsed.data.location);
      fields.push(`location = $${values.length}`);
    }

    if (parsed.data.occurredAt !== undefined) {
      values.push(parsed.data.occurredAt);
      fields.push(`occurred_at = $${values.length}::timestamptz`);
    }

    if (fields.length === 0) {
      return res.status(400).json({
        error: "Validation Error",
        message: "At least one field must be provided for update.",
        requestId: req.requestId
      });
    }

    values.push(orgId, incidentId);

    const result = await query(
      `
        UPDATE incidents
        SET
          ${fields.join(",\n          ")},
          updated_at = NOW()
        WHERE organization_id = $${values.length - 1}
          AND id = $${values.length}
        RETURNING id, site_id, incident_number, title, description, severity, status, location, occurred_at, reported_by_user_id
      `,
      values
    );

    if (result.rowCount === 0) {
      return res.status(404).json({
        error: "Not Found",
        message: "Incident not found.",
        requestId: req.requestId
      });
    }

    await logAdminAction({
      userId: actorUserId,
      action: "UPDATE_INCIDENT",
      entityType: "incidents",
      entityId: incidentId,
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

incidentsRouter.delete("/:incidentId", requireRoles(["org-admin", "super-admin"]), async (req, res, next) => {
  try {
    const incidentId = Number(req.params.incidentId);
    if (!Number.isFinite(incidentId)) {
      return res.status(400).json({
        error: "Validation Error",
        message: "incidentId must be numeric.",
        requestId: req.requestId
      });
    }

    const orgId = req.auth.orgId;
    const actorUserId = Number(req.auth.sub);

    const result = await query(
      `
        DELETE FROM incidents
        WHERE organization_id = $1
          AND id = $2
        RETURNING id
      `,
      [orgId, incidentId]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({
        error: "Not Found",
        message: "Incident not found.",
        requestId: req.requestId
      });
    }

    await logAdminAction({
      userId: actorUserId,
      action: "DELETE_INCIDENT",
      entityType: "incidents",
      entityId: incidentId,
      changes: null
    });

    return res.status(204).send();
  } catch (error) {
    return next(error);
  }
});
