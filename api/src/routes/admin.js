import { Router } from "express";

import { query } from "../db/pool.js";

export const adminRouter = Router();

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
