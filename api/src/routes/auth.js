import { Router } from "express";
import rateLimit from "express-rate-limit";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";

import { config } from "../config.js";
import { query } from "../db/pool.js";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128)
});

const loginLimiter = rateLimit({
  windowMs: config.apiRateLimitWindowMs,
  max: config.authRateLimitMax,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: "Too Many Requests",
    message: "Too many login attempts. Please try again later."
  }
});

const markFailedAttempt = async (userId) => {
  await query(
    `
      UPDATE user_credentials
      SET
        failed_login_attempts = failed_login_attempts + 1,
        locked_until = CASE
          WHEN failed_login_attempts + 1 >= $2 THEN NOW() + ($3 * INTERVAL '1 minute')
          ELSE locked_until
        END,
        updated_at = NOW()
      WHERE user_id = $1
    `,
    [userId, config.maxFailedLoginAttempts, config.loginLockMinutes]
  );
};

const clearFailedAttempt = async (userId) => {
  await query(
    `
      UPDATE user_credentials
      SET
        failed_login_attempts = 0,
        locked_until = NULL,
        last_login_at = NOW(),
        updated_at = NOW()
      WHERE user_id = $1
    `,
    [userId]
  );
};

export const authRouter = Router();

authRouter.post("/login", loginLimiter, async (req, res, next) => {
  try {
    const parsedBody = loginSchema.safeParse(req.body);
    if (!parsedBody.success) {
      return res.status(400).json({
        error: "Validation Error",
        message: "Email and password are required.",
        requestId: req.requestId
      });
    }

    const { email, password } = parsedBody.data;

    const result = await query(
      `
        SELECT
          u.id,
          u.organization_id,
          u.email,
          u.first_name,
          u.last_name,
          COALESCE(ap.admin_level, 'staff') AS role,
          uc.password_hash,
          uc.locked_until,
          uc.failed_login_attempts
        FROM users u
        INNER JOIN user_credentials uc ON uc.user_id = u.id
        LEFT JOIN admin_profiles ap ON ap.user_id = u.id
        WHERE LOWER(u.email) = LOWER($1)
          AND u.is_active = TRUE
        LIMIT 1
      `,
      [email]
    );

    if (result.rowCount === 0) {
      return res.status(401).json({
        error: "Unauthorized",
        message: "Invalid login credentials.",
        requestId: req.requestId
      });
    }

    const user = result.rows[0];

    if (user.locked_until && new Date(user.locked_until) > new Date()) {
      return res.status(423).json({
        error: "Locked",
        message: "Account is temporarily locked due to too many failed attempts.",
        requestId: req.requestId
      });
    }

    const matches = await bcrypt.compare(password, user.password_hash);
    if (!matches) {
      await markFailedAttempt(user.id);
      return res.status(401).json({
        error: "Unauthorized",
        message: "Invalid login credentials.",
        requestId: req.requestId
      });
    }

    await clearFailedAttempt(user.id);

    const token = jwt.sign(
      {
        sub: String(user.id),
        orgId: String(user.organization_id),
        role: user.role,
        email: user.email
      },
      config.jwtSecret,
      {
        expiresIn: config.jwtExpiresIn,
        issuer: "safety-guardian-pro-api"
      }
    );

    return res.json({
      token,
      tokenType: "Bearer",
      expiresIn: config.jwtExpiresIn,
      user: {
        id: user.id,
        organizationId: user.organization_id,
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
        role: user.role
      },
      requestId: req.requestId
    });
  } catch (error) {
    return next(error);
  }
});
