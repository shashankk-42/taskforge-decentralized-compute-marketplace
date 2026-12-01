import express from "express";
import { randomUUID } from "node:crypto";
import { amountToPaise, creditCapturedPayment, markPaymentFailed, verifyWebhookSignature } from "../services/payments.js";

export const webhookRouter = express.Router();

webhookRouter.post(
  "/razorpay",
  express.raw({ type: "application/json", limit: "1mb" }),
  async (req, res, next) => {
    try {
      const signature = req.get("x-razorpay-signature");
      const providerEventId = req.get("x-razorpay-event-id");
      const secret = process.env.RAZORPAY_WEBHOOK_SECRET || "";
      if (!secret) {
        const err = new Error("Razorpay webhook secret is not configured");
        err.statusCode = 503;
        err.code = "WEBHOOK_NOT_CONFIGURED";
        throw err;
      }
      if (!verifyWebhookSignature({ rawBody: req.body, signature, secret })) {
        const err = new Error("Invalid webhook signature");
        err.statusCode = 401;
        err.code = "WEBHOOK_SIGNATURE_INVALID";
        throw err;
      }
      if (!providerEventId) {
        const err = new Error("Razorpay event ID is required");
        err.statusCode = 400;
        err.code = "WEBHOOK_EVENT_ID_REQUIRED";
        throw err;
      }

      let payload;
      try {
        payload = JSON.parse(req.body.toString("utf8"));
      } catch {
        const err = new Error("Invalid webhook JSON");
        err.statusCode = 400;
        err.code = "WEBHOOK_BODY_INVALID";
        throw err;
      }

      const eventType = payload.event;
      const paymentEntity = payload.payload?.payment?.entity;
      const orderEntity = payload.payload?.order?.entity;
      const providerOrderId = paymentEntity?.order_id || orderEntity?.id || null;
      const providerPaymentId = paymentEntity?.id || null;
      const prisma = req.app.get("prisma");

      const outcome = await prisma.$transaction(async (tx) => {
        const inserted = await tx.paymentWebhookEvent.createMany({
          data: [{
            id: randomUUID(),
            providerEventId,
            eventType: typeof eventType === "string" ? eventType : "unknown",
            providerOrderId,
            providerPaymentId
          }],
          skipDuplicates: true
        });
        if (inserted.count === 0) return { duplicate: true, status: "DUPLICATE" };

        const eventRecord = await tx.paymentWebhookEvent.findUnique({ where: { providerEventId } });
        const payment = providerOrderId
          ? await tx.payment.findUnique({ where: { providerOrderId } })
          : null;
        let status = "IGNORED";
        let note = null;

        if (!payment && providerOrderId) {
          status = "UNMATCHED";
          note = "No TaskForge payment matches this Razorpay order";
        } else if (payment && ["payment.captured", "order.paid"].includes(eventType)) {
          const isCaptured =
            paymentEntity?.status === "captured" ||
            (eventType === "order.paid" && orderEntity?.status === "paid");
          if (!providerPaymentId || !isCaptured) {
            status = "UNMATCHED";
            note = "Captured payment details were missing from the event";
          } else if (
            paymentEntity?.amount != null &&
            paymentEntity.amount !== amountToPaise(payment.amount)
          ) {
            status = "UNMATCHED";
            note = "Razorpay event amount did not match the stored order";
          } else if (
            paymentEntity?.currency != null &&
            paymentEntity.currency !== payment.currency
          ) {
            status = "UNMATCHED";
            note = "Razorpay event currency did not match the stored order";
          } else {
            await creditCapturedPayment(tx, payment, providerPaymentId);
            status = "PROCESSED";
          }
        } else if (payment && eventType === "payment.failed" && providerPaymentId) {
          const failed = await markPaymentFailed(
            tx,
            payment,
            paymentEntity?.error_description || paymentEntity?.error_reason || "Payment failed"
          );
          status = failed ? "PROCESSED" : payment.status === "PAID" ? "IGNORED" : "UNMATCHED";
          if (status === "UNMATCHED") note = "Payment is not in a state that can be marked failed";
        }

        await tx.paymentWebhookEvent.update({
          where: { id: eventRecord.id },
          data: { status, processedAt: new Date(), processingNote: note }
        });
        return { duplicate: false, status };
      });

      res.json({ ok: true, ...outcome });
    } catch (err) {
      next(err);
    }
  }
);
