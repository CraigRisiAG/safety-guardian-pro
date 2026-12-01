import jwt from "jsonwebtoken";

import { config } from "../config.js";

export const requireAuth = (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({
      error: "Unauthorized",
      message: "Bearer token is required.",
      requestId: req.requestId
    });
  }

  const token = authHeader.slice("Bearer ".length).trim();

  try {
    const payload = jwt.verify(token, config.jwtSecret);
    req.auth = payload;
    return next();
  } catch {
    return res.status(401).json({
      error: "Unauthorized",
      message: "Token is invalid or expired.",
      requestId: req.requestId
    });
  }
};
