import { Router } from "express";
import rateLimit from "express-rate-limit";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";

import { config } from "../config.js";
import { pool, query } from "../db/pool.js";

const ADMIN_ROLES = new Set(["site-admin", "org-admin", "super-admin"]);

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128)
});

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
  name: z.string().min(2).max(120)
});

const toAuthRole = (role) => {
  return ADMIN_ROLES.has(role) ? "admin" : "user";
};

const buildAuthResponse = (user, token, requestId) => {
  return {
    token,
    tokenType: "Bearer",
    expiresIn: config.jwtExpiresIn,
    user: {
      id: user.id,
      organizationId: user.organization_id,
      email: user.email,
      firstName: user.first_name,
      lastName: user.last_name,
      role: user.role,
      authRole: toAuthRole(user.role)
    },
    requestId
  };
};

const createToken = (user) => {
  return jwt.sign(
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
};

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

    const token = createToken(user);
    return res.json(buildAuthResponse(user, token, req.requestId));
  } catch (error) {
    return next(error);
  }
});

authRouter.post("/register", async (req, res, next) => {
  try {
    const parsedBody = registerSchema.safeParse(req.body);
    if (!parsedBody.success) {
      return res.status(400).json({
        error: "Validation Error",
        message: "Email, password, and name are required.",
        requestId: req.requestId
      });
    }

    const { email, password, name } = parsedBody.data;
    const normalizedEmail = email.trim().toLowerCase();
    const normalizedName = name.trim();

    const existing = await query(
      `
        SELECT id
        FROM users
        WHERE LOWER(email) = LOWER($1)
        LIMIT 1
      `,
      [normalizedEmail]
    );

    if (existing.rowCount > 0) {
      return res.status(409).json({
        error: "Conflict",
        message: "An account with this email already exists.",
        requestId: req.requestId
      });
    }

    const organizationResult = await query(
      `
        SELECT id
        FROM organizations
        WHERE is_active = TRUE
        ORDER BY id ASC
        LIMIT 1
      `
    );

    if (organizationResult.rowCount === 0) {
      return res.status(500).json({
        error: "Configuration Error",
        message: "No active organization exists for registration.",
        requestId: req.requestId
      });
    }

    const organizationId = organizationResult.rows[0].id;
    const [firstName, ...rest] = normalizedName.split(/\s+/);
    const lastName = rest.length > 0 ? rest.join(" ") : "User";

    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      const userInsert = await client.query(
        `
          INSERT INTO users (
            organization_id,
            email,
            first_name,
            last_name,
            is_active
          )
          VALUES ($1, $2, $3, $4, TRUE)
          RETURNING id, organization_id, email, first_name, last_name
        `,
        [organizationId, normalizedEmail, firstName, lastName]
      );

      const createdUser = userInsert.rows[0];
      const passwordHash = await bcrypt.hash(password, 12);

      await client.query(
        `
          INSERT INTO user_credentials (
            user_id,
            password_hash
          )
          VALUES ($1, $2)
        `,
        [createdUser.id, passwordHash]
      );

      await client.query(
        `
          INSERT INTO user_settings (
            user_id,
            staff_code,
            notification_preferences_json
          )
          VALUES ($1, $2, '{}'::jsonb)
        `,
        [createdUser.id, `SG-${String(createdUser.id).padStart(6, "0")}`]
      );

      await client.query("COMMIT");

      const authUser = {
        ...createdUser,
        role: "staff"
      };

      const token = createToken(authUser);
      return res.status(201).json(buildAuthResponse(authUser, token, req.requestId));
    } catch (transactionError) {
      await client.query("ROLLBACK");
      throw transactionError;
    } finally {
      client.release();
    }
  } catch (error) {
    return next(error);
  }
});
