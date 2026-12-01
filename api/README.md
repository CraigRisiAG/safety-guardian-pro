# Safety Guardian Pro API

Express + PostgreSQL API for cloud-ready deployment with security defaults.

## Security defaults

- Helmet security headers
- CORS allowlist via `CORS_ORIGINS`
- Global and auth-specific rate limiting
- JWT auth for protected routes
- Password hashes stored with bcrypt (`pgcrypto` in SQL seed)
- Account lockout after repeated failed login attempts
- Parameterized SQL queries
- Request ID propagation (`x-request-id`)

## Endpoints

- `GET /health/live`
- `GET /health/ready`
- `POST /api/v1/auth/login`
- `POST /api/v1/auth/register`
- `GET /api/v1/incidents` (auth required)
- `POST /api/v1/incidents` (auth required)
- `GET /api/v1/drills` (auth required)
- `POST /api/v1/drills` (admin role required)
- `GET /api/v1/checkins` (auth required)
- `POST /api/v1/checkins` (auth required)
- `GET /api/v1/admin/settings` (auth required)
- `PUT /api/v1/admin/settings/:settingKey` (admin role required)

## Local run

```bash
cd api
npm install
npm run start
```

## Environment variables

- `DATABASE_URL` (required)
- `JWT_SECRET` (required, at least 32 chars)
- `JWT_EXPIRES_IN` (default: `15m`)
- `API_PORT` (default: `4000`)
- `CORS_ORIGINS` (comma-separated)
- `API_RATE_LIMIT_WINDOW_MS` (default: `60000`)
- `API_RATE_LIMIT_MAX` (default: `120`)
- `AUTH_RATE_LIMIT_MAX` (default: `10`)
- `MAX_FAILED_LOGIN_ATTEMPTS` (default: `5`)
- `LOGIN_LOCK_MINUTES` (default: `15`)
- `PG_POOL_MAX` (default: `20`)
