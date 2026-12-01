import express from "express";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { requireLenderApiKey, requireRole, requireUser } from "../lib/auth.js";
import { platformConfig } from "../config/pricing.js";

export const lendersRouter = express.Router();
const heartbeatMaxAgeMs = 90_000;

const marketplaceQuerySchema = z.object({
  gpu: z.string().optional(),
  vram_min: z.coerce.number().int().min(0).optional(),
  ram_min: z.coerce.number().int().min(0).optional(),
  os: z.string().optional(),
  status: z.enum(["ONLINE", "OFFLINE", "BUSY", "online", "offline", "busy"]).optional(),
  sort: z.enum(["rating", "speed", "jobs", "price"]).optional()
});

const registerSchema = z.object({
  gpuModel: z.string().min(2).max(120),
  vramGb: z.coerce.number().int().min(1).max(256),
  ramGb: z.coerce.number().int().min(1).max(2048).optional(),
  cpuModel: z.string().max(120).optional(),
  os: z.string().max(120).optional(),
  cudaVersion: z.string().max(40).default("unknown"),
  pricePerMinute: z.coerce.number().positive().max(10000)
});

function toPublicLender(lender) {
  return {
    id: lender.id,
    gpu: lender.gpuModel,
    gpuModel: lender.gpuModel,
    vram: lender.vramGb,
    vramGb: lender.vramGb,
    ram: lender.ramGb,
    ramGb: lender.ramGb,
    cpu: lender.cpuModel || "—",
    cpuModel: lender.cpuModel,
    os: lender.os || "—",
    cudaVersion: lender.cudaVersion,
    status: lender.status.toLowerCase(),
    rating: Number(lender.rating),
    jobsCompleted: lender.jobsCompleted,
    pricePerMinute: Number(lender.pricePerMinute),
    tier: lender.tier,
    lastHeartbeatAt: lender.lastHeartbeatAt
  };
}

async function findLenderAccount(prisma, userId) {
  const lender = await prisma.lender.findUnique({ where: { userId } });
  if (!lender) {
    const err = new Error("No lender profile is registered for this account");
    err.statusCode = 404;
    err.code = "LENDER_PROFILE_NOT_FOUND";
    throw err;
  }
  return lender;
}

lendersRouter.post("/register", requireUser, requireRole("LENDER"), async (req, res, next) => {
  try {
    const body = registerSchema.parse(req.body);
    const prisma = req.app.get("prisma");
    const existing = await prisma.lender.findUnique({ where: { userId: req.user.sub } });
    if (existing) {
      const err = new Error("This lender account is already registered");
      err.statusCode = 409;
      err.code = "LENDER_ALREADY_REGISTERED";
      throw err;
    }

    const apiKey = randomBytes(32).toString("hex");
    const lender = await prisma.$transaction(async (tx) => {
      const createdLender = await tx.lender.create({
        data: {
          userId: req.user.sub,
          apiKeyHash: createHash("sha256").update(apiKey).digest("hex"),
          gpuModel: body.gpuModel,
          vramGb: body.vramGb,
          ramGb: body.ramGb,
          cpuModel: body.cpuModel,
          os: body.os,
          cudaVersion: body.cudaVersion,
          pricePerMinute: body.pricePerMinute,
          status: "OFFLINE"
        }
      });
      await tx.wallet.upsert({
        where: { userId: req.user.sub },
        update: {},
        create: { userId: req.user.sub, balance: 0, escrowBalance: 0, totalEarned: 0, totalSpent: 0 }
      });
      return createdLender;
    });
    res.status(201).json({ ok: true, lender: toPublicLender(lender), apiKey });
  } catch (err) {
    next(err);
  }
});

lendersRouter.get("/jobs/pending", requireUser, requireRole("LENDER"), async (req, res, next) => {
  try {
    const prisma = req.app.get("prisma");
    const lender = await findLenderAccount(prisma, req.user.sub);
    const jobs = await prisma.job.findMany({
      where: { lenderId: lender.id, status: "ASSIGNED" },
      orderBy: { queuedAt: "asc" }
    });
    res.json({ ok: true, jobs });
  } catch (err) {
    next(err);
  }
});

lendersRouter.get("/dashboard", requireUser, requireRole("LENDER"), async (req, res, next) => {
  try {
    const prisma = req.app.get("prisma");
    const lender = await findLenderAccount(prisma, req.user.sub);
    const jobs = await prisma.job.findMany({
      where: { lenderId: lender.id },
      orderBy: { queuedAt: "desc" },
      select: {
        id: true,
        description: true,
        status: true,
        estimatedMinutes: true,
        totalCredits: true,
        queuedAt: true,
        startedAt: true,
        completedAt: true,
        errorReason: true
      }
    });
    const [wallet, paidOut, pendingPayouts, withdrawals] = await Promise.all([
      prisma.wallet.findUnique({ where: { userId: req.user.sub } }),
      prisma.withdrawal.aggregate({
        where: { userId: req.user.sub, status: "PAID" },
        _sum: { amount: true }
      }),
      prisma.withdrawal.aggregate({
        where: { userId: req.user.sub, status: { in: ["QUEUED", "PROCESSING"] } },
        _sum: { amount: true },
        _count: { _all: true }
      }),
      prisma.withdrawal.findMany({
        where: { userId: req.user.sub },
        orderBy: { createdAt: "desc" },
        take: 10,
        select: {
          id: true,
          amount: true,
          method: true,
          destination: true,
          status: true,
          payoutReference: true,
          failureReason: true,
          processedAt: true,
          createdAt: true
        }
      })
    ]);
    const connected = Boolean(
      lender.lastHeartbeatAt &&
      Date.now() - lender.lastHeartbeatAt.getTime() <= heartbeatMaxAgeMs
    );
    const activeJobs = jobs.filter((job) => ["ASSIGNED", "RUNNING"].includes(job.status));

    res.json({
      ok: true,
      agent: {
        connected,
        status: connected ? lender.status : "OFFLINE",
        lastHeartbeatAt: lender.lastHeartbeatAt
      },
      jobs: jobs.map((job) => {
        const grossAmount = Number(job.totalCredits);
        const lenderShare = Math.round(grossAmount * 70) / 100;
        return { ...job, grossAmount, lenderShare, platformFee: grossAmount - lenderShare };
      }),
      financials: {
        withdrawableBalance: Number(wallet?.balance || 0),
        lifetimeEarnings: Number(wallet?.totalEarned || 0),
        expectedActiveEarnings: activeJobs.reduce(
          (total, job) => total + Math.round(Number(job.totalCredits) * 70) / 100,
          0
        ),
        totalPaidOut: Number(paidOut._sum.amount || 0),
        pendingPayoutAmount: Number(pendingPayouts._sum.amount || 0),
        pendingPayoutCount: pendingPayouts._count._all,
        minimumWithdrawal: platformConfig.minWithdrawalInr
      },
      withdrawals
    });
  } catch (err) {
    next(err);
  }
});

lendersRouter.post(
  "/jobs/:id/accept",
  requireUser,
  requireRole("LENDER"),
  async (req, res, next) => {
    try {
      const prisma = req.app.get("prisma");
      const lender = await findLenderAccount(prisma, req.user.sub);
      const accepted = await prisma.job.updateMany({
        where: { id: req.params.id, lenderId: lender.id, status: "ASSIGNED" },
        data: { status: "RUNNING", acceptedAt: new Date(), startedAt: new Date() }
      });
      const job = await prisma.job.findFirst({
        where: { id: req.params.id, lenderId: lender.id }
      });
      if (!job || (accepted.count !== 1 && job.status !== "RUNNING")) {
        const err = new Error("Job is not waiting for acceptance by this lender");
        err.statusCode = 409;
        err.code = "JOB_NOT_ASSIGNED";
        throw err;
      }
      if (accepted.count === 1) {
        req.app.get("io").emit("job:status", { jobId: job.id, status: job.status });
      }
      res.json({ ok: true, job, alreadyAccepted: accepted.count === 0 });
    } catch (err) {
      next(err);
    }
  }
);

lendersRouter.post("/heartbeat", requireLenderApiKey, async (req, res, next) => {
  try {
    const prisma = req.app.get("prisma");
    const lender = await prisma.lender.update({
      where: { id: req.lender.id },
      data: {
        status:
          req.lender.status === "BUSY" &&
          req.lender.lastHeartbeatAt &&
          Date.now() - req.lender.lastHeartbeatAt.getTime() <= 90_000
            ? "BUSY"
            : "ONLINE",
        lastHeartbeatAt: new Date()
      }
    });

    res.json({ ok: true, lender: toPublicLender(lender) });
  } catch (err) {
    next(err);
  }
});

lendersRouter.get("/marketplace", async (req, res, next) => {
  try {
    const query = marketplaceQuerySchema.parse(req.query);
    const prisma = req.app.get("prisma");

    let lenders = await prisma.lender.findMany({
      orderBy: { jobsCompleted: "desc" }
    });
    const heartbeatCutoff = Date.now() - 90_000;
    lenders = lenders.map((lender) => {
      if (
        lender.status !== "OFFLINE" &&
        (!lender.lastHeartbeatAt || lender.lastHeartbeatAt.getTime() < heartbeatCutoff)
      ) {
        return { ...lender, status: "OFFLINE" };
      }
      return lender;
    });

    if (query.gpu) {
      const term = query.gpu.toLowerCase();
      lenders = lenders.filter((l) => l.gpuModel.toLowerCase().includes(term));
    }
    if (query.vram_min != null) {
      lenders = lenders.filter((l) => l.vramGb >= query.vram_min);
    }
    if (query.ram_min != null) {
      lenders = lenders.filter((l) => (l.ramGb ?? 0) >= query.ram_min);
    }
    if (query.os) {
      const term = query.os.toLowerCase();
      lenders = lenders.filter((l) => (l.os || "").toLowerCase().includes(term));
    }
    if (query.status) {
      const status = query.status.toUpperCase();
      lenders = lenders.filter((l) => l.status === status);
    }

    if (query.sort === "rating") {
      lenders.sort((a, b) => Number(b.rating) - Number(a.rating));
    } else if (query.sort === "speed") {
      lenders.sort((a, b) => b.vramGb - a.vramGb);
    } else if (query.sort === "jobs") {
      lenders.sort((a, b) => b.jobsCompleted - a.jobsCompleted);
    } else if (query.sort === "price") {
      lenders.sort((a, b) => Number(a.pricePerMinute) - Number(b.pricePerMinute));
    }

    res.json({
      ok: true,
      lenders: lenders.map(toPublicLender),
      total: lenders.length
    });
  } catch (err) {
    next(err);
  }
});

lendersRouter.get("/summary", async (req, res, next) => {
  try {
    const prisma = req.app.get("prisma");
    const lenders = await prisma.lender.findMany();
    const online = lenders.filter(
      (l) =>
        l.status === "ONLINE" &&
        l.lastHeartbeatAt &&
        Date.now() - l.lastHeartbeatAt.getTime() <= 90_000
    ).length;
    const totalJobs = lenders.reduce((sum, l) => sum + l.jobsCompleted, 0);
    const avgRating =
      lenders.length === 0
        ? 0
        : lenders.reduce((sum, l) => sum + Number(l.rating), 0) / lenders.length;

    res.json({
      ok: true,
      summary: {
        totalLenders: lenders.length,
        onlineLenders: online,
        totalJobsCompleted: totalJobs,
        avgRating: Math.round(avgRating * 10) / 10
      }
    });
  } catch (err) {
    next(err);
  }
});

lendersRouter.get("/earnings", requireLenderApiKey, async (req, res, next) => {
  try {
    const wallet = await req.app.get("prisma").wallet.findUnique({
      where: { userId: req.lender.userId }
    });
    res.json({
      ok: true,
      wallet: wallet || { balance: 0, escrowBalance: 0, totalEarned: 0, totalSpent: 0 }
    });
  } catch (err) {
    next(err);
  }
});

lendersRouter.get("/:id", async (req, res, next) => {
  try {
    const prisma = req.app.get("prisma");
    const lender = await prisma.lender.findUnique({ where: { id: req.params.id } });
    if (!lender) {
      const err = new Error("Lender not found");
      err.statusCode = 404;
      err.code = "NOT_FOUND";
      throw err;
    }
    const activeLender =
      lender.status !== "OFFLINE" &&
      (!lender.lastHeartbeatAt || Date.now() - lender.lastHeartbeatAt.getTime() > 90_000)
        ? { ...lender, status: "OFFLINE" }
        : lender;
    res.json({ ok: true, lender: toPublicLender(activeLender) });
  } catch (err) {
    next(err);
  }
});
