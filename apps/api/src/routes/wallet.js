import express from "express";
import { z } from "zod";
import { platformConfig } from "../config/pricing.js";
import { requireRole, requireUser } from "../lib/auth.js";
import {
  amountToPaise,
  createRazorpayOrder,
  creditCapturedPayment,
  fetchRazorpayPayment,
  getRazorpayTestCredentials,
  markPaymentFailed,
  verifyCheckoutSignature
} from "../services/payments.js";

export const walletRouter = express.Router();

function paymentDetails(payment, keyId) {
  return {
    paymentId: payment.id,
    providerOrderId: payment.providerOrderId,
    providerPaymentId: payment.providerPaymentId,
    amount: Number(payment.amount).toFixed(2),
    amountPaise: amountToPaise(payment.amount),
    currency: payment.currency,
    status: payment.status,
    keyId
  };
}

walletRouter.get("/balance", requireUser, async (req, res, next) => {
  try {
    const prisma = req.app.get("prisma");
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);
    const [wallet, deposits, monthlySpend] = await Promise.all([
      prisma.wallet.findUnique({ where: { userId: req.user.sub } }),
      prisma.transaction.aggregate({
        where: { userId: req.user.sub, type: "CREDIT_PURCHASE" },
        _sum: { amount: true }
      }),
      prisma.transaction.aggregate({
        where: {
          userId: req.user.sub,
          type: "JOB_PAYMENT",
          createdAt: { gte: monthStart }
        },
        _sum: { amount: true }
      })
    ]);
    res.json({
      ok: true,
      wallet: wallet || { balance: 0, escrowBalance: 0, totalEarned: 0, totalSpent: 0 },
      stats: {
        lifetimeDeposits: Number(deposits._sum.amount || 0),
        monthlySpend: Number(monthlySpend._sum.amount || 0)
      }
    });
  } catch (err) {
    next(err);
  }
});

walletRouter.get("/transactions", requireUser, async (req, res, next) => {
  try {
    const transactions = await req.app.get("prisma").transaction.findMany({
      where: { userId: req.user.sub },
      orderBy: { createdAt: "desc" },
      take: 50
    });
    res.json({ ok: true, transactions });
  } catch (err) {
    next(err);
  }
});

walletRouter.get("/payments", requireUser, requireRole("BORROWER"), async (req, res, next) => {
  try {
    const payments = await req.app.get("prisma").payment.findMany({
      where: { userId: req.user.sub },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        providerOrderId: true,
        providerPaymentId: true,
        amount: true,
        currency: true,
        status: true,
        failureReason: true,
        createdAt: true,
        paidAt: true
      }
    });
    res.json({ ok: true, payments });
  } catch (err) {
    next(err);
  }
});

walletRouter.get("/payments/:id", requireUser, requireRole("BORROWER"), async (req, res, next) => {
  try {
    const payment = await req.app.get("prisma").payment.findFirst({
      where: { id: req.params.id, userId: req.user.sub },
      select: {
        id: true,
        providerOrderId: true,
        providerPaymentId: true,
        amount: true,
        currency: true,
        status: true,
        failureReason: true,
        createdAt: true,
        paidAt: true
      }
    });
    if (!payment) {
      const err = new Error("Payment not found");
      err.statusCode = 404;
      err.code = "PAYMENT_NOT_FOUND";
      throw err;
    }
    res.json({ ok: true, payment });
  } catch (err) {
    next(err);
  }
});

const topupOrderSchema = z.object({
  amount: z.coerce.number().positive().max(100000),
  idempotencyKey: z.string().uuid()
});

walletRouter.post("/topup/orders", requireUser, requireRole("BORROWER"), async (req, res, next) => {
  try {
    const body = topupOrderSchema.parse(req.body);
    const credentials = getRazorpayTestCredentials();
    const amountPaise = amountToPaise(body.amount);
    const amount = (amountPaise / 100).toFixed(2);
    const prisma = req.app.get("prisma");
    let payment;
    try {
      payment = await prisma.payment.create({
        data: {
          userId: req.user.sub,
          idempotencyKey: body.idempotencyKey,
          amount,
          currency: "INR"
        }
      });
    } catch (err) {
      if (err.code !== "P2002") throw err;
      const existing = await prisma.payment.findUnique({
        where: {
          userId_idempotencyKey: {
            userId: req.user.sub,
            idempotencyKey: body.idempotencyKey
          }
        }
      });
      if (existing?.providerOrderId && existing.status === "PENDING") {
        res.json({ ok: true, ...paymentDetails(existing, credentials.keyId) });
        return;
      }
      if (existing?.status === "PAID") {
        res.json({ ok: true, ...paymentDetails(existing, credentials.keyId) });
        return;
      }
      const conflict = new Error("This top-up request is already being processed. Start a new attempt if it failed.");
      conflict.statusCode = 409;
      conflict.code = "PAYMENT_REQUEST_IN_PROGRESS";
      throw conflict;
    }

    try {
      const order = await createRazorpayOrder({
        ...credentials,
        amountPaise,
        receipt: payment.id,
        paymentId: payment.id
      });
      payment = await prisma.payment.update({
        where: { id: payment.id },
        data: { providerOrderId: order.id, status: "PENDING" }
      });
    } catch (providerError) {
      await prisma.payment.update({
        where: { id: payment.id },
        data: {
          status: "FAILED",
          failureReason: "Razorpay order creation failed"
        }
      });
      throw providerError;
    }

    res.status(201).json({ ok: true, ...paymentDetails(payment, credentials.keyId) });
  } catch (err) {
    next(err);
  }
});

const verifyTopupSchema = z.object({
  paymentId: z.string().min(1),
  providerOrderId: z.string().min(1),
  providerPaymentId: z.string().min(1),
  signature: z.string().min(1)
});

walletRouter.post("/topup/verify", requireUser, requireRole("BORROWER"), async (req, res, next) => {
  try {
    const body = verifyTopupSchema.parse(req.body);
    const prisma = req.app.get("prisma");
    const payment = await prisma.payment.findFirst({
      where: { id: body.paymentId, userId: req.user.sub }
    });
    if (!payment || payment.providerOrderId !== body.providerOrderId) {
      const err = new Error("Payment order does not belong to this account");
      err.statusCode = 404;
      err.code = "PAYMENT_NOT_FOUND";
      throw err;
    }
    if (payment.status === "PAID") {
      res.json({ ok: true, paymentId: payment.id, status: "PAID", credited: false });
      return;
    }

    const { keyId, keySecret } = getRazorpayTestCredentials();
    if (!verifyCheckoutSignature({
      orderId: body.providerOrderId,
      paymentId: body.providerPaymentId,
      signature: body.signature,
      secret: keySecret
    })) {
      const err = new Error("Razorpay payment signature is invalid");
      err.statusCode = 400;
      err.code = "PAYMENT_SIGNATURE_INVALID";
      throw err;
    }

    const providerPayment = await fetchRazorpayPayment({
      keyId,
      keySecret,
      paymentId: body.providerPaymentId
    });
    if (
      providerPayment.order_id !== payment.providerOrderId ||
      providerPayment.amount !== amountToPaise(payment.amount) ||
      providerPayment.currency !== payment.currency
    ) {
      const err = new Error("Razorpay payment does not match the stored order");
      err.statusCode = 409;
      err.code = "PAYMENT_DETAILS_MISMATCH";
      throw err;
    }

    if (providerPayment.status === "failed") {
      await prisma.$transaction((tx) =>
        markPaymentFailed(tx, payment, providerPayment.error_description || "Payment failed")
      );
      res.status(409).json({ ok: false, code: "PAYMENT_FAILED", message: "Payment failed; no credits were added." });
      return;
    }
    if (providerPayment.status !== "captured") {
      res.status(202).json({ ok: true, paymentId: payment.id, status: "PENDING", credited: false });
      return;
    }

    const result = await prisma.$transaction(async (tx) => {
      const current = await tx.payment.findUnique({ where: { id: payment.id } });
      if (!current) throw new Error("Payment record disappeared during verification");
      return creditCapturedPayment(tx, current, body.providerPaymentId);
    });
    res.json({
      ok: true,
      paymentId: result.payment.id,
      status: result.payment.status,
      credited: result.credited
    });
  } catch (err) {
    next(err);
  }
});

walletRouter.post("/topup", requireUser, requireRole("BORROWER"), async (req, res, next) => {
  try {
    if (process.env.NODE_ENV === "production") {
      const err = new Error("Not found");
      err.statusCode = 404;
      err.code = "NOT_FOUND";
      throw err;
    }
    const amount = Number(z.coerce.number().positive().max(100000).parse(req.body.amount)).toFixed(2);
    const prisma = req.app.get("prisma");
    const result = await prisma.$transaction(async (tx) => {
      const wallet = await tx.wallet.upsert({
        where: { userId: req.user.sub },
        update: { balance: { increment: amount }, version: { increment: 1 } },
        create: {
          userId: req.user.sub,
          balance: amount,
          escrowBalance: 0,
          totalEarned: 0,
          totalSpent: 0
        }
      });
      await tx.transaction.create({
        data: {
          userId: req.user.sub,
          type: "CREDIT_PURCHASE",
          amount,
          balanceBefore: (Number(wallet.balance) - Number(amount)).toFixed(2),
          balanceAfter: Number(wallet.balance).toFixed(2),
          metadata: { source: "dev_topup" }
        }
      });
      return wallet;
    });
    res.json({ ok: true, wallet: result, credited: Number(amount) });
  } catch (err) {
    next(err);
  }
});

const withdrawSchema = z.object({
  amount: z.coerce.number().positive(),
  method: z.enum(["UPI", "BANK"]).default("UPI"),
  destination: z.string().trim().min(3).max(200)
});

walletRouter.get("/withdrawals", requireUser, requireRole("LENDER"), async (req, res, next) => {
  try {
    const withdrawals = await req.app.get("prisma").withdrawal.findMany({
      where: { userId: req.user.sub },
      orderBy: { createdAt: "desc" },
      take: 50
    });
    res.json({ ok: true, withdrawals });
  } catch (err) {
    next(err);
  }
});

walletRouter.post("/withdraw", requireUser, requireRole("LENDER"), async (req, res, next) => {
  try {
    const body = withdrawSchema.parse(req.body);
    const amount = Number(body.amount).toFixed(2);
    if (Number(amount) < platformConfig.minWithdrawalInr) {
      const err = new Error(`Minimum payout request is ₹${platformConfig.minWithdrawalInr}`);
      err.statusCode = 400;
      err.code = "WITHDRAWAL_BELOW_MINIMUM";
      throw err;
    }

    const prisma = req.app.get("prisma");
    const result = await prisma.$transaction(async (tx) => {
      const reserved = await tx.wallet.updateMany({
        where: { userId: req.user.sub, balance: { gte: amount } },
        data: { balance: { decrement: amount }, version: { increment: 1 } }
      });
      if (reserved.count !== 1) {
        const err = new Error("Insufficient withdrawable earnings");
        err.statusCode = 400;
        err.code = "INSUFFICIENT_BALANCE";
        throw err;
      }
      const wallet = await tx.wallet.findUnique({ where: { userId: req.user.sub } });
      const withdrawal = await tx.withdrawal.create({
        data: {
          userId: req.user.sub,
          amount,
          method: body.method,
          destination: body.destination
        }
      });
      await tx.transaction.create({
        data: {
          userId: req.user.sub,
          type: "WITHDRAWAL_REQUEST",
          amount,
          balanceBefore: (Number(wallet.balance) + Number(amount)).toFixed(2),
          balanceAfter: Number(wallet.balance).toFixed(2),
          metadata: { withdrawalId: withdrawal.id }
        }
      });
      return { wallet, withdrawal };
    });
    res.status(201).json({ ok: true, ...result });
  } catch (err) {
    next(err);
  }
});

walletRouter.get("/admin/withdrawals", requireUser, requireRole("ADMIN"), async (req, res, next) => {
  try {
    const status = req.query.status
      ? z.enum(["QUEUED", "PROCESSING", "PAID", "FAILED"]).parse(req.query.status)
      : undefined;
    const withdrawals = await req.app.get("prisma").withdrawal.findMany({
      where: status ? { status } : {},
      include: { user: { select: { email: true } } },
      orderBy: { createdAt: "asc" },
      take: 100
    });
    res.json({ ok: true, withdrawals });
  } catch (err) {
    next(err);
  }
});

const payoutActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("mark-paid"),
    payoutReference: z.string().trim().min(1).max(120)
  }),
  z.object({
    action: z.literal("reject"),
    failureReason: z.string().trim().min(3).max(500)
  })
]);

walletRouter.patch("/admin/withdrawals/:id", requireUser, requireRole("ADMIN"), async (req, res, next) => {
  try {
    const body = payoutActionSchema.parse(req.body);
    const prisma = req.app.get("prisma");
    const withdrawal = await prisma.$transaction(async (tx) => {
      const current = await tx.withdrawal.findUnique({ where: { id: req.params.id } });
      if (!current) {
        const err = new Error("Payout request not found");
        err.statusCode = 404;
        err.code = "WITHDRAWAL_NOT_FOUND";
        throw err;
      }
      if (current.status !== "QUEUED") {
        const err = new Error("Payout request has already been processed");
        err.statusCode = 409;
        err.code = "WITHDRAWAL_ALREADY_PROCESSED";
        throw err;
      }
      const nextStatus = body.action === "mark-paid" ? "PAID" : "FAILED";
      const update = await tx.withdrawal.updateMany({
        where: { id: current.id, status: "QUEUED" },
        data: {
          status: nextStatus,
          processedAt: new Date(),
          payoutReference: body.action === "mark-paid" ? body.payoutReference : null,
          failureReason: body.action === "reject" ? body.failureReason : null
        }
      });
      if (update.count !== 1) {
        const err = new Error("Payout request was processed by another admin");
        err.statusCode = 409;
        err.code = "WITHDRAWAL_ALREADY_PROCESSED";
        throw err;
      }

      const wallet = await tx.wallet.findUnique({ where: { userId: current.userId } });
      if (!wallet) throw new Error(`Lender wallet missing for payout ${current.id}`);
      if (body.action === "reject") {
        const refundedWallet = await tx.wallet.update({
          where: { userId: current.userId },
          data: { balance: { increment: current.amount }, version: { increment: 1 } }
        });
        await tx.transaction.create({
          data: {
            userId: current.userId,
            type: "WITHDRAWAL_REFUND",
            amount: current.amount,
            balanceBefore: Number(wallet.balance).toFixed(2),
            balanceAfter: Number(refundedWallet.balance).toFixed(2),
            metadata: { withdrawalId: current.id, reason: body.failureReason }
          }
        });
      } else {
        await tx.transaction.create({
          data: {
            userId: current.userId,
            type: "WITHDRAWAL_PAID",
            amount: current.amount,
            balanceBefore: Number(wallet.balance).toFixed(2),
            balanceAfter: Number(wallet.balance).toFixed(2),
            metadata: { withdrawalId: current.id, payoutReference: body.payoutReference }
          }
        });
      }
      return tx.withdrawal.findUnique({
        where: { id: current.id },
        include: { user: { select: { email: true } } }
      });
    });
    res.json({ ok: true, withdrawal });
  } catch (err) {
    next(err);
  }
});
