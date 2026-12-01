import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, Queue, QueueEvents } from "bullmq";
import Redis from "ioredis";
import { PrismaClient } from "@prisma/client";
import { deleteJobObject } from "./object-storage.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });
if (!process.env.DATABASE_URL && process.env.DB_HOST && process.env.DB_USER && process.env.DB_PASSWORD) {
  const ssl = process.env.DB_SSL === "true" ? "&sslmode=require" : "";
  process.env.DATABASE_URL = `postgresql://${encodeURIComponent(process.env.DB_USER)}:${encodeURIComponent(process.env.DB_PASSWORD)}@${process.env.DB_HOST}:${process.env.DB_PORT || 5432}/${process.env.DB_NAME || "taskforge"}?schema=public${ssl}`;
}
if (!process.env.REDIS_URL && process.env.REDIS_HOST && process.env.REDIS_PASSWORD) {
  process.env.REDIS_URL = `rediss://:${encodeURIComponent(process.env.REDIS_PASSWORD)}@${process.env.REDIS_HOST}:${process.env.REDIS_PORT || 6379}`;
}
const redis = new Redis(process.env.REDIS_URL || "redis://localhost:6379", {
  maxRetriesPerRequest: null
});
const prisma = new PrismaClient();
const dispatchQueue = new Queue("jobs-dispatch", { connection: redis });
let cleanupRunning = false;

const queueEvents = new QueueEvents("jobs-dispatch", { connection: redis });
queueEvents.on("failed", ({ jobId, failedReason }) => {
  console.error("Dispatch failed", jobId, failedReason);
});

const worker = new Worker(
  "jobs-dispatch",
  async (job) => {
    if (job.name === "refund-failed-job") {
      await prisma.$transaction(async (tx) => {
        const failedJob = await tx.job.findFirst({
          where: {
            id: job.data.jobId,
            status: { in: ["QUEUED", "ASSIGNED", "RUNNING"] },
            escrowStatus: "LOCKED"
          }
        });
        if (!failedJob) return;
        const wallet = await tx.wallet.findUnique({
          where: { userId: failedJob.borrowerId }
        });
        const amount = Number(failedJob.totalCredits);
        if (!wallet || Number(wallet.escrowBalance) < amount) {
          throw new Error(`Escrow invariant failed for job ${failedJob.id}`);
        }
        await tx.wallet.update({
          where: { userId: failedJob.borrowerId },
          data: {
            balance: { increment: amount },
            escrowBalance: { decrement: amount },
            version: { increment: 1 }
          }
        });
        await tx.transaction.create({
          data: {
            userId: failedJob.borrowerId,
            type: "REFUND",
            amount: String(amount),
            balanceBefore: String(wallet.balance),
            balanceAfter: String(Number(wallet.balance) + amount),
            jobId: failedJob.id,
            metadata: { reason: "Worker refunded failed job" }
          }
        });
        await tx.job.update({
          where: { id: failedJob.id },
          data: { status: "REFUNDED", failedAt: new Date(), escrowStatus: "REFUNDED" }
        });
      });
      return;
    }
    if (job.name !== "dispatch-job") return;

    const queuedJob = await prisma.job.findUnique({ where: { id: job.data.jobId } });
    if (!queuedJob || queuedJob.status !== "QUEUED" || !queuedJob.trainUploadedAt) return;

    const heartbeatCutoff = new Date(Date.now() - 90_000);
    const lender = queuedJob.lenderId
      ? await prisma.lender.findFirst({
          where: {
            id: queuedJob.lenderId,
            status: "ONLINE",
            lastHeartbeatAt: { gte: heartbeatCutoff }
          }
        })
      : await prisma.lender.findFirst({
          where: {
            status: "ONLINE",
            lastHeartbeatAt: { gte: heartbeatCutoff }
          },
          orderBy: { lastHeartbeatAt: "desc" }
        });

    if (!lender) {
      await dispatchQueue.add(
        "dispatch-job",
        { jobId: queuedJob.id },
        { delay: 15_000, jobId: `${queuedJob.id}-retry-${Date.now()}` }
      );
      return;
    }

    const assigned = await prisma.$transaction(async (tx) => {
      const reserved = await tx.lender.updateMany({
        where: { id: lender.id, status: "ONLINE", lastHeartbeatAt: { gte: heartbeatCutoff } },
        data: { status: "BUSY" }
      });
      if (reserved.count !== 1) return false;
      const changed = await tx.job.updateMany({
        where: {
          id: queuedJob.id,
          status: "QUEUED",
          lenderId: queuedJob.lenderId
        },
        data: { lenderId: lender.id, status: "ASSIGNED" }
      });
      if (changed.count !== 1) {
        await tx.lender.update({
          where: { id: lender.id },
          data: { status: "ONLINE" }
        });
        return false;
      }
      return true;
    });
    if (!assigned) {
      await dispatchQueue.add(
        "dispatch-job",
        { jobId: queuedJob.id },
        { delay: 2_000, jobId: `${queuedJob.id}-retry-${Date.now()}` }
      );
    }
  },
  { connection: redis }
);

worker.on("ready", () => {
  console.log("TaskForge worker ready");
  prisma.job.findMany({
    where: { status: "QUEUED", trainUploadedAt: { not: null } },
    select: { id: true }
  }).then((jobs) => Promise.all(jobs.map((job) => dispatchQueue.add(
    "dispatch-job",
    { jobId: job.id },
    { jobId: `dispatch-${job.id}`, attempts: 5, backoff: { type: "exponential", delay: 2_000 } }
  )))).catch((err) => console.error("Failed to recover dispatch jobs", err));
});

async function refundExpiredJob(job, reason) {
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.job.updateMany({
      where: { id: job.id, status: { in: ["QUEUED", "ASSIGNED", "RUNNING"] }, escrowStatus: "LOCKED" },
      data: { status: "REFUNDED", escrowStatus: "REFUNDED", failedAt: new Date(), errorReason: reason }
    });
    if (claimed.count !== 1) return false;
    const wallet = await tx.wallet.findUnique({ where: { userId: job.borrowerId } });
    const amount = Number(job.totalCredits);
    if (!wallet || Number(wallet.escrowBalance) < amount) {
      throw new Error(`Escrow invariant failed for expired job ${job.id}`);
    }
    const updatedWallet = await tx.wallet.update({
      where: { userId: job.borrowerId },
      data: {
        balance: { increment: amount },
        escrowBalance: { decrement: amount },
        version: { increment: 1 }
      }
    });
    await tx.transaction.create({
      data: {
        userId: job.borrowerId,
        type: "REFUND",
        amount: String(amount),
        balanceBefore: String(wallet.balance),
        balanceAfter: String(updatedWallet.balance),
        jobId: job.id,
        metadata: { reason }
      }
    });
    if (job.lenderId) {
      const otherActive = await tx.job.count({
        where: { lenderId: job.lenderId, id: { not: job.id }, status: "RUNNING" }
      });
      if (!otherActive) {
        await tx.lender.updateMany({
          where: { id: job.lenderId, status: "BUSY" },
          data: { status: "ONLINE" }
        });
      }
    }
    return true;
  });
}

async function cleanupExpiredJobs() {
  if (cleanupRunning) return;
  cleanupRunning = true;
  try {
    const now = Date.now();
    const uploadCutoff = new Date(now - 15 * 60_000);
    const staleCutoff = new Date(now - 6 * 24 * 60 * 60_000);
    const runningCutoff = new Date(now - 13 * 60 * 60_000);
    const candidates = await prisma.job.findMany({
      where: {
        escrowStatus: "LOCKED",
        OR: [
          { status: "QUEUED", trainUploadedAt: null, queuedAt: { lt: uploadCutoff } },
          { status: "QUEUED", trainUploadedAt: { not: null }, queuedAt: { lt: staleCutoff } },
          { status: "ASSIGNED", queuedAt: { lt: staleCutoff } },
          { status: "RUNNING", startedAt: { lt: runningCutoff } }
        ]
      }
    });
    for (const job of candidates) {
      if (job.status === "RUNNING" && job.startedAt) {
        const maxRunMs = (job.estimatedMinutes + 30) * 60_000;
        if (now - job.startedAt.getTime() < maxRunMs) continue;
      }
      const reason = job.trainUploadedAt
        ? "Job expired before completion"
        : "Job input upload was not completed within 15 minutes";
      try {
        await refundExpiredJob(job, reason);
      } catch (err) {
        console.error(`Could not expire job ${job.id}`, err);
      }
    }

    const retentionCutoff = new Date(now - 7 * 24 * 60 * 60_000);
    const expiredObjects = await prisma.job.findMany({
      where: {
        objectsDeletedAt: null,
        OR: [
          { status: "COMPLETED", completedAt: { lt: retentionCutoff } },
          { status: { in: ["FAILED", "REFUNDED", "CANCELLED"] }, failedAt: { lt: retentionCutoff } }
        ]
      },
      select: {
        id: true,
        trainObjectKey: true,
        trainUploadObjectKey: true,
        resultObjectKey: true,
        resultUploadObjectKey: true
      }
    });
    for (const job of expiredObjects) {
      try {
        await Promise.all([deleteJobObject(job.trainObjectKey), deleteJobObject(job.resultObjectKey), deleteJobObject(job.trainUploadObjectKey), deleteJobObject(job.resultUploadObjectKey)]);
        await prisma.job.updateMany({ where: { id: job.id, objectsDeletedAt: null }, data: { objectsDeletedAt: new Date() } });
      } catch (err) {
        console.error(`Could not delete expired objects for job ${job.id}`, err);
      }
    }
  } finally {
    cleanupRunning = false;
  }
}

const cleanupTimer = setInterval(() => {
  cleanupExpiredJobs().catch((err) => console.error("Job cleanup failed", err));
}, 60_000);
cleanupTimer.unref();
cleanupExpiredJobs().catch((err) => console.error("Initial job cleanup failed", err));
