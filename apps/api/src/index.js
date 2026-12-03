import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import express from "express";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import rateLimit from "express-rate-limit";
import { createServer } from "http";
import { Server as SocketIOServer } from "socket.io";
import { PrismaClient } from "@prisma/client";
import { Queue } from "bullmq";
import Redis from "ioredis";

if (!process.env.DATABASE_URL && process.env.DB_HOST && process.env.DB_USER && process.env.DB_PASSWORD) {
  const ssl = process.env.DB_SSL === "true" ? "&sslmode=require" : "";
  process.env.DATABASE_URL = `postgresql://${encodeURIComponent(process.env.DB_USER)}:${encodeURIComponent(process.env.DB_PASSWORD)}@${process.env.DB_HOST}:${process.env.DB_PORT || 5432}/${process.env.DB_NAME || "taskforge"}?schema=public${ssl}`;
}
if (!process.env.REDIS_URL && process.env.REDIS_HOST && process.env.REDIS_PASSWORD) {
  process.env.REDIS_URL = `rediss://:${encodeURIComponent(process.env.REDIS_PASSWORD)}@${process.env.REDIS_HOST}:${process.env.REDIS_PORT || 6379}`;
}

// These routes import object-storage.js, which creates the S3 client from env
// at module load. Import them only after the root .env has been loaded above.
const [{ authRouter }, { jobsRouter }, { walletRouter }, { webhookRouter }, { lendersRouter }] = await Promise.all([
  import("./routes/auth.js"),
  import("./routes/jobs.js"),
  import("./routes/wallet.js"),
  import("./routes/webhooks.js"),
  import("./routes/lenders.js")
]);

const prisma = new PrismaClient();
const appOrigin = process.env.PUBLIC_APP_ORIGIN || (process.env.NODE_ENV === "production" ? null : "http://localhost:3000");
if (process.env.NODE_ENV === "production") {
  for (const name of ["JWT_ACCESS_SECRET", "JWT_REFRESH_SECRET", "DATABASE_URL", "REDIS_URL", "S3_BUCKET", "PUBLIC_APP_ORIGIN"]) {
    if (!process.env[name]) throw new Error(`${name} is required in production`);
  }
  if (process.env.JWT_ACCESS_SECRET === "dev-secret" || process.env.JWT_REFRESH_SECRET === "dev-refresh") {
    throw new Error("Development JWT secrets cannot be used in production");
  }
}
const redis = new Redis(process.env.REDIS_URL || "redis://localhost:6379", {
  maxRetriesPerRequest: null
});
const dispatchQueue = new Queue("jobs-dispatch", { connection: redis });
const app = express();
app.set("trust proxy", 1);
const httpServer = createServer(app);
const io = new SocketIOServer(httpServer, {
  cors: { origin: appOrigin || false, credentials: true }
});

app.set("prisma", prisma);
app.set("io", io);
app.set("dispatchQueue", dispatchQueue);

app.use(helmet());
app.use(cors({
  credentials: true,
  origin(origin, callback) {
    if (!origin || origin === appOrigin) return callback(null, true);
    return callback(null, false);
  }
}));
app.use(cookieParser());

app.use((req, res, next) => {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method) || req.path.startsWith("/api/v1/webhooks/")) return next();
  const origin = req.get("origin");
  if (origin && origin !== appOrigin) {
    return res.status(403).json({ ok: false, code: "CSRF_ORIGIN_DENIED", message: "Request origin is not allowed" });
  }
  if (!origin && req.get("x-taskforge-client") !== "lender-cli") {
    return res.status(403).json({ ok: false, code: "CSRF_ORIGIN_REQUIRED", message: "Request origin is required" });
  }
  return next();
});

app.use(
  rateLimit({
    windowMs: 60 * 1000,
    limit: 300,
    standardHeaders: true
  })
);

app.use("/api/v1/webhooks", webhookRouter);
app.use(express.json({ limit: "2mb" }));

app.get("/health", (_req, res) => {
  res.json({ ok: true, service: "taskforge-api", timestamp: new Date().toISOString() });
});

app.use("/api/v1/auth", authRouter);
app.use("/api/v1/lenders", lendersRouter);
app.use("/api/v1/jobs", jobsRouter);
app.use("/api/v1/wallet", walletRouter);

app.use((err, _req, res, _next) => {
  const status =
    err.statusCode ||
    (err.name === "ZodError" ? 400 : err.code === "LIMIT_FILE_SIZE" ? 413 : 500);
  const code =
    err.name === "ZodError"
      ? "VALIDATION_ERROR"
      : err.code === "LIMIT_FILE_SIZE"
        ? "UPLOAD_TOO_LARGE"
        : err.code || "INTERNAL_ERROR";
  res.status(status).json({
    ok: false,
    code,
    message: err.message || "Unexpected error"
  });
});

const port = process.env.PORT || 4000;
httpServer.listen(port, () => {
  console.log(`TaskForge API running on ${port}`);
  prisma.job.findMany({ where: { status: "QUEUED", trainUploadedAt: { not: null } }, select: { id: true } })
    .then((jobs) => Promise.all(jobs.map((job) =>
      dispatchQueue.add("dispatch-job", { jobId: job.id }, { jobId: `dispatch-${job.id}`, attempts: 5, backoff: { type: "exponential", delay: 2_000 } })
    )))
    .catch((err) => console.error("Failed to recover queued jobs", err));
});
