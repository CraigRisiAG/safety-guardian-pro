import cors from "cors";
import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";

import { config } from "./config.js";
import { requireAuth } from "./middleware/auth.js";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.js";
import { withRequestContext } from "./middleware/request-context.js";
import { adminRouter } from "./routes/admin.js";
import { authRouter } from "./routes/auth.js";
import { checkinsRouter } from "./routes/checkins.js";
import { drillsRouter } from "./routes/drills.js";
import { healthRouter } from "./routes/health.js";
import { incidentsRouter } from "./routes/incidents.js";

const app = express();

app.set("trust proxy", config.trustProxy);

const corsOptions = {
  origin(origin, callback) {
    if (!origin || config.corsOrigins.length === 0 || config.corsOrigins.includes(origin)) {
      return callback(null, true);
    }

    return callback(new Error(`CORS blocked origin: ${origin}`));
  },
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Authorization", "Content-Type", "x-request-id"],
  credentials: true
};

const apiLimiter = rateLimit({
  windowMs: config.apiRateLimitWindowMs,
  max: config.apiRateLimitMax,
  standardHeaders: true,
  legacyHeaders: false
});

app.use(withRequestContext);
app.use(helmet());
app.use(cors(corsOptions));
app.use(express.json({ limit: "1mb" }));
app.use(apiLimiter);

app.use("/health", healthRouter);
app.use("/api/v1/auth", authRouter);
app.use("/api/v1/incidents", requireAuth, incidentsRouter);
app.use("/api/v1/drills", requireAuth, drillsRouter);
app.use("/api/v1/checkins", requireAuth, checkinsRouter);
app.use("/api/v1/admin", requireAuth, adminRouter);

app.use(notFoundHandler);
app.use(errorHandler);

export { app };
