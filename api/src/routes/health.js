import { Router } from "express";

import { query } from "../db/pool.js";

export const healthRouter = Router();

healthRouter.get("/live", (req, res) => {
  return res.json({
    status: "ok",
    service: "safety-guardian-pro-api",
    requestId: req.requestId
  });
});

healthRouter.get("/ready", async (req, res, next) => {
  try {
    await query("SELECT 1");
    return res.json({
      status: "ready",
      database: "ok",
      requestId: req.requestId
    });
  } catch (error) {
    return next(error);
  }
});
