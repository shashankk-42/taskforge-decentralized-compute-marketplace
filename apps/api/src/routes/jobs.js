import express from "express";
import { z } from "zod";
import { requireLenderApiKey, requireRole, requireUser } from "../lib/auth.js";
import { lockEscrow, refundEscrow, releaseEscrow } from "../services/escrow.js";
import { randomUUID } from "node:crypto";
import {
  createDownloadUrl,
  createUploadUrl,
  deleteObject,
  promoteUpload,
  verifyZipObject
} from "../services/object-storage.js";

export const jobsRouter = express.Router();

/** @deprecated Use GET /api/v1/lenders/marketplace */
jobsRouter.get("/marketplace", (req, res) => {
  const qs = new URLSearchParams(req.query).toString();
  res.redirect(307, `/api/v1/lenders/marketplace${qs ? `?${qs}` : ""}`);
});

const heartbeatMaxAgeMs = 90_000;
const maximumUploadBytes = 500 * 1024 * 1024;

jobsRouter.post("/", requireUser, requireRole("BORROWER", "ADMIN"), async (req, res, next) => {
  try {
    const body = z.object({
      description: z.string().min(10).max(2000),
      lenderId: z.string().min(1),
      estimatedMinutes: z.coerce.number().int().min(1).max(720),
      fileName: z.string().min(1).max(255).regex(/\.zip$/i),
      fileSize: z.coerce.number().int().min(4).max(maximumUploadBytes)
    }).parse(req.body);
    if (!body.fileName.toLowerCase().endsWith(".zip")) {
      const err = new Error("Only valid ZIP files are accepted");
      err.statusCode = 400;
      err.code = "UPLOAD_INVALID";
      throw err;
    }

    const prisma = req.app.get("prisma");
    let lender = null;
    if (body.lenderId) {
      lender = await prisma.lender.findUnique({ where: { id: body.lenderId } });
      if (
        !lender ||
        lender.status !== "ONLINE" ||
        !lender.lastHeartbeatAt ||
        Date.now() - lender.lastHeartbeatAt.getTime() > heartbeatMaxAgeMs
      ) {
        const err = new Error("Selected GPU is not online");
        err.statusCode = 409;
        err.code = "LENDER_OFFLINE";
        throw err;
      }
    }

    const pricePerMinute = Number(lender.pricePerMinute);
    const totalCredits = (pricePerMinute * body.estimatedMinutes).toFixed(2);
    const jobObjectId = randomUUID();
    const inputKey = `jobs/${jobObjectId}/input/${randomUUID()}.zip`;
    const stagingKey = `staging/jobs/${jobObjectId}/input.zip`;
    const job = await prisma.$transaction(async (tx) => {
      const createdJob = await tx.job.create({
        data: {
          borrowerId: req.user.sub,
          lenderId: body.lenderId || null,
          description: body.description,
          status: "QUEUED",
          estimatedMinutes: body.estimatedMinutes,
          pricePerMinute: String(pricePerMinute),
          totalCredits,
          trainObjectKey: inputKey,
          trainUploadObjectKey: stagingKey,
          escrowStatus: "LOCKED"
        }
      });
      const balances = await lockEscrow({
        tx,
        borrowerId: req.user.sub,
        amount: totalCredits
      });
      await tx.transaction.create({
        data: {
          userId: req.user.sub,
          type: "ESCROW_LOCK",
          amount: totalCredits,
          balanceBefore: balances.balanceBefore,
          balanceAfter: balances.balanceAfter,
          jobId: createdJob.id,
          metadata: { reason: "Training job submitted" }
        }
      });
      return createdJob;
    });
    const uploadUrl = await createUploadUrl(stagingKey);
    res.status(201).json({ ok: true, job, uploadUrl, expiresIn: 900 });
  } catch (err) {
    next(err);
  }
});

jobsRouter.post("/:id/upload-complete", requireUser, requireRole("BORROWER", "ADMIN"), async (req, res, next) => {
  try {
    const prisma = req.app.get("prisma");
    const job = await prisma.job.findFirst({
      where: { id: req.params.id, borrowerId: req.user.sub }
    });
    if (!job) {
      const err = new Error("Job not found");
      err.statusCode = 404;
      err.code = "JOB_NOT_FOUND";
      throw err;
    }
    if (job.trainUploadedAt) {
      res.json({ ok: true, job, alreadyUploaded: true });
      return;
    }
    if (job.status !== "QUEUED") {
      const err = new Error("Job is no longer waiting for its input upload");
      err.statusCode = 409;
      err.code = "JOB_UPLOAD_CLOSED";
      throw err;
    }
    const stagingKey = job.trainUploadObjectKey;
    if (!stagingKey) {
      const err = new Error("Job input upload is no longer available");
      err.statusCode = 409;
      err.code = "JOB_UPLOAD_CLOSED";
      throw err;
    }
    await verifyZipObject(stagingKey, maximumUploadBytes);
    await promoteUpload(stagingKey, job.trainObjectKey);
    const updated = await prisma.job.updateMany({
      where: {
        id: job.id,
        borrowerId: req.user.sub,
        status: "QUEUED",
        trainUploadedAt: null,
        trainUploadObjectKey: stagingKey
      },
      data: { trainUploadedAt: new Date(), trainUploadObjectKey: null }
    });
    const currentJob = await prisma.job.findUnique({ where: { id: job.id } });
    if (updated.count === 1) {
      try {
        await req.app.get("dispatchQueue").add(
          "dispatch-job",
          { jobId: job.id },
          { jobId: `dispatch-${job.id}`, attempts: 5, backoff: { type: "exponential", delay: 2_000 } }
        );
      } catch (queueError) {
        console.error(`Dispatch queue unavailable for job ${job.id}; worker recovery will retry`, queueError);
      }
      req.app.get("io").emit("job:status", { jobId: job.id, status: "QUEUED" });
      await deleteObject(stagingKey).catch((err) => console.error(`Could not remove staging object for job ${job.id}`, err));
    }
    if (!currentJob?.trainUploadedAt) {
      const err = new Error("Job upload could not be confirmed");
      err.statusCode = 409;
      err.code = "JOB_UPLOAD_NOT_CONFIRMED";
      throw err;
    }
    res.json({ ok: true, job: currentJob, alreadyUploaded: updated.count === 0 });
  } catch (err) {
    next(err);
  }
});

jobsRouter.get("/", requireUser, async (req, res, next) => {
  try {
    const prisma = req.app.get("prisma");
    const where = {};
    if (req.query.status) where.status = req.query.status;
    if (req.user.role === "BORROWER") where.borrowerId = req.user.sub;
    if (req.user.role === "LENDER") {
      const lender = await prisma.lender.findUnique({ where: { userId: req.user.sub } });
      where.lenderId = lender ? lender.id : "__no_lender__";
    }
    const jobs = await prisma.job.findMany({
      where,
      include: { lender: { select: { gpuModel: true } } },
      orderBy: { queuedAt: "desc" }
    });
    res.json({ ok: true, jobs });
  } catch (err) {
    next(err);
  }
});

jobsRouter.get("/pending", requireLenderApiKey, async (req, res, next) => {
  try {
    const jobs = await req.app.get("prisma").job.findMany({
      where: {
        lenderId: req.lender.id,
        status: "RUNNING",
        acceptedAt: { not: null },
        trainUploadedAt: { not: null }
      },
      orderBy: { queuedAt: "asc" }
    });
    res.json({ ok: true, jobs });
  } catch (err) {
    next(err);
  }
});

jobsRouter.post("/:id/accept", requireLenderApiKey, async (req, res, next) => {
  try {
    const prisma = req.app.get("prisma");
    const assignedJob = await prisma.job.findFirst({
      where: { id: req.params.id, lenderId: req.lender.id }
    });
    if (!assignedJob) {
      const err = new Error("Job is not assigned to this lender");
      err.statusCode = 409;
      err.code = "JOB_NOT_ASSIGNED";
      throw err;
    }
    if (assignedJob.status === "RUNNING") {
      res.json({ ok: true, job: assignedJob, alreadyAccepted: true });
      return;
    }
    const accepted = await prisma.job.updateMany({
      where: { id: req.params.id, lenderId: req.lender.id, status: "ASSIGNED" },
      data: { status: "RUNNING", acceptedAt: new Date(), startedAt: new Date() }
    });
    if (accepted.count !== 1) {
      const currentJob = await prisma.job.findFirst({
        where: { id: req.params.id, lenderId: req.lender.id }
      });
      if (currentJob?.status === "RUNNING") {
        res.json({ ok: true, job: currentJob, alreadyAccepted: true });
        return;
      }
      const err = new Error("Job is not waiting for acceptance");
      err.statusCode = 409;
      err.code = "JOB_NOT_ASSIGNED";
      throw err;
    }
    const job = await prisma.job.findUnique({ where: { id: req.params.id } });
    req.app.get("io").emit("job:status", { jobId: job.id, status: job.status });
    res.json({ ok: true, job });
  } catch (err) {
    next(err);
  }
});

jobsRouter.get("/:id/download", requireLenderApiKey, async (req, res, next) => {
  try {
    const job = await req.app.get("prisma").job.findFirst({
      where: {
        id: req.params.id,
        lenderId: req.lender.id,
        status: "RUNNING",
        trainUploadedAt: { not: null }
      }
    });
    if (!job) {
      const err = new Error("Running job not found for this lender");
      err.statusCode = 404;
      err.code = "JOB_NOT_FOUND";
      throw err;
    }
    const downloadUrl = await createDownloadUrl(job.trainObjectKey, "train.zip");
    res.json({ ok: true, downloadUrl, expiresIn: 900 });
  } catch (err) {
    next(err);
  }
});

jobsRouter.put("/:id/status", requireLenderApiKey, async (req, res, next) => {
  try {
    const { errorReason } = z.object({ errorReason: z.string().max(2000).optional() }).parse(req.body);
    const prisma = req.app.get("prisma");
    const job = await prisma.$transaction(async (tx) => {
      const runningJob = await tx.job.findFirst({
        where: { id: req.params.id, lenderId: req.lender.id, status: "RUNNING" }
      });
      if (!runningJob) {
        const err = new Error("Running job not found for this lender");
        err.statusCode = 404;
        err.code = "JOB_NOT_FOUND";
        throw err;
      }
      await refundEscrow({
        tx,
        borrowerId: runningJob.borrowerId,
        jobId: runningJob.id,
        amount: runningJob.totalCredits,
        reason: errorReason
      });
      await tx.lender.update({
        where: { id: req.lender.id },
        data: { status: "ONLINE" }
      });
      return tx.job.update({
        where: { id: runningJob.id },
        data: { status: "FAILED", failedAt: new Date(), errorReason, escrowStatus: "REFUNDED" }
      });
    });
    req.app.get("io").emit("job:status", { jobId: job.id, status: job.status });
    res.json({ ok: true, job });
  } catch (err) {
    next(err);
  }
});

jobsRouter.post("/:id/result/upload-url", requireLenderApiKey, async (req, res, next) => {
  try {
    const prisma = req.app.get("prisma");
    const job = await prisma.job.findFirst({
      where: { id: req.params.id, lenderId: req.lender.id, status: "RUNNING" }
    });
    if (!job) {
      const err = new Error("Running job not found for this lender");
      err.statusCode = 404;
      err.code = "JOB_NOT_FOUND";
      throw err;
    }
    const resultObjectKey = job.resultObjectKey || `jobs/${job.id}/result/${randomUUID()}.zip`;
    const resultUploadObjectKey = job.resultUploadObjectKey || `staging/jobs/${job.id}/result.zip`;
    if (!job.resultObjectKey || !job.resultUploadObjectKey) {
      await prisma.job.updateMany({
        where: {
          id: job.id,
          lenderId: req.lender.id,
          status: "RUNNING",
          resultObjectKey: null,
          resultUploadObjectKey: null
        },
        data: { resultObjectKey, resultUploadObjectKey }
      });
    }
    const currentJob = await prisma.job.findFirst({
      where: { id: job.id, lenderId: req.lender.id, status: "RUNNING" }
    });
    if (!currentJob?.resultObjectKey || !currentJob.resultUploadObjectKey) {
      const err = new Error("Result upload could not be initialized");
      err.statusCode = 409;
      err.code = "JOB_NOT_RUNNING";
      throw err;
    }
    if (currentJob.resultUploadObjectKey !== resultUploadObjectKey) {
      const err = new Error("A result upload is already in progress for this job");
      err.statusCode = 409;
      err.code = "RESULT_UPLOAD_IN_PROGRESS";
      throw err;
    }
    const uploadUrl = await createUploadUrl(currentJob.resultUploadObjectKey);
    res.json({ ok: true, uploadUrl, expiresIn: 900 });
  } catch (err) {
    next(err);
  }
});

jobsRouter.post("/:id/result/complete", requireLenderApiKey, async (req, res, next) => {
  try {
    const prisma = req.app.get("prisma");
    const job = await prisma.job.findFirst({
      where: { id: req.params.id, lenderId: req.lender.id }
    });
    if (job?.status === "COMPLETED" && job.resultObjectKey) {
      res.json({ ok: true, jobId: job.id, status: "COMPLETED", alreadyCompleted: true });
      return;
    }
    if (!job || job.status !== "RUNNING" || !job.resultObjectKey) {
      const err = new Error("Running job or result upload not found for this lender");
      err.statusCode = 409;
      err.code = "JOB_NOT_RUNNING";
      throw err;
    }
    if (!job.resultUploadObjectKey) {
      const err = new Error("Result upload has already been completed");
      err.statusCode = 409;
      err.code = "RESULT_ALREADY_COMPLETED";
      throw err;
    }
    await verifyZipObject(job.resultUploadObjectKey, maximumUploadBytes);
    await promoteUpload(job.resultUploadObjectKey, job.resultObjectKey);
    const completed = await prisma.$transaction(async (tx) => {
      const claimed = await tx.job.updateMany({
        where: {
          id: job.id,
          lenderId: req.lender.id,
          status: "RUNNING",
          escrowStatus: "LOCKED",
          resultObjectKey: job.resultObjectKey,
          resultUploadObjectKey: job.resultUploadObjectKey
        },
        data: {
          status: "COMPLETED",
          completedAt: new Date(),
          escrowStatus: "RELEASED",
          resultUploadObjectKey: null
        }
      });
      if (claimed.count !== 1) return false;
      await releaseEscrow({
        tx,
        borrowerId: job.borrowerId,
        lenderUserId: req.lender.userId,
        jobId: job.id,
        amount: job.totalCredits
      });
      await tx.lender.update({
        where: { id: req.lender.id },
        data: { status: "ONLINE", jobsCompleted: { increment: 1 } }
      });
      return true;
    });
    if (completed) {
      await deleteObject(job.resultUploadObjectKey).catch((err) => console.error(`Could not remove result staging object for job ${job.id}`, err));
    }
    const finalJob = await prisma.job.findUnique({ where: { id: job.id } });
    if (finalJob?.status !== "COMPLETED") {
      const err = new Error("Job completion could not be confirmed");
      err.statusCode = 409;
      err.code = "JOB_NOT_RUNNING";
      throw err;
    }
    if (completed) req.app.get("io").emit("job:status", { jobId: job.id, status: "COMPLETED" });
    res.json({ ok: true, jobId: job.id, status: "COMPLETED", alreadyCompleted: !completed });
  } catch (err) {
    next(err);
  }
});

jobsRouter.get("/:id/result/download", requireUser, async (req, res, next) => {
  try {
    const job = await req.app.get("prisma").job.findFirst({
      where: { id: req.params.id, borrowerId: req.user.sub, status: "COMPLETED" }
    });
    if (!job || !job.resultObjectKey) {
      const err = new Error("Completed job result not found");
      err.statusCode = 404;
      err.code = "RESULT_NOT_FOUND";
      throw err;
    }
    const downloadUrl = await createDownloadUrl(job.resultObjectKey, "results.zip");
    res.json({ ok: true, downloadUrl, expiresIn: 900 });
  } catch (err) {
    next(err);
  }
});
