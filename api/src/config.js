import dotenv from "dotenv";

dotenv.config();

const parsePositiveInt = (value, fallback) => {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const parseBool = (value, fallback = false) => {
  if (typeof value !== "string") {
    return fallback;
  }

  const normalized = value.trim().toLowerCase();
  if (normalized === "true") {
    return true;
  }
  if (normalized === "false") {
    return false;
  }

  return fallback;
};

const parseCsv = (value) => {
  if (!value) {
    return [];
  }

  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
};

const port = parsePositiveInt(process.env.API_PORT, 4000);
const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("DATABASE_URL is required for API startup.");
}

const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret || jwtSecret.length < 32) {
  throw new Error("JWT_SECRET is required and must be at least 32 characters.");
}

export const config = {
  env: process.env.NODE_ENV ?? "development",
  port,
  databaseUrl,
  jwtSecret,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? "15m",
  trustProxy: parseBool(process.env.TRUST_PROXY, false),
  corsOrigins: parseCsv(process.env.CORS_ORIGINS),
  apiRateLimitWindowMs: parsePositiveInt(process.env.API_RATE_LIMIT_WINDOW_MS, 60_000),
  apiRateLimitMax: parsePositiveInt(process.env.API_RATE_LIMIT_MAX, 120),
  authRateLimitMax: parsePositiveInt(process.env.AUTH_RATE_LIMIT_MAX, 10),
  maxFailedLoginAttempts: parsePositiveInt(process.env.MAX_FAILED_LOGIN_ATTEMPTS, 5),
  loginLockMinutes: parsePositiveInt(process.env.LOGIN_LOCK_MINUTES, 15),
  pgPoolMax: parsePositiveInt(process.env.PG_POOL_MAX, 20)
};
