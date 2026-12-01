import { createHmac, timingSafeEqual } from "node:crypto";

function paymentError(message, statusCode, code) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

export function amountToPaise(amount) {
  const numericAmount = Number(amount);
  const paise = Math.round(numericAmount * 100);
  if (
    !Number.isFinite(numericAmount) ||
    numericAmount <= 0 ||
    !Number.isSafeInteger(paise) ||
    Math.abs(numericAmount * 100 - paise) > 1e-7
  ) {
    throw paymentError("Amount must be positive and have at most two decimal places", 400, "AMOUNT_INVALID");
  }
  return paise;
}

export function getRazorpayTestCredentials() {
  const keyId = process.env.RAZORPAY_KEY_ID || "";
  const keySecret = process.env.RAZORPAY_KEY_SECRET || "";
  if (!keyId || !keySecret) {
    throw paymentError("Razorpay test credentials are not configured", 503, "PAYMENTS_NOT_CONFIGURED");
  }
  if (!keyId.startsWith("rzp_test_")) {
    throw paymentError("Only Razorpay test-mode keys are accepted", 503, "TEST_MODE_REQUIRED");
  }
  return { keyId, keySecret };
}

function validHexSignature(signature) {
  return typeof signature === "string" && /^[a-f0-9]{64}$/i.test(signature);
}

export function verifyCheckoutSignature({ orderId, paymentId, signature, secret }) {
  if (!orderId || !paymentId || !secret || !validHexSignature(signature)) return false;
  const expected = createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest();
  const received = Buffer.from(signature, "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export function verifyWebhookSignature({ rawBody, signature, secret }) {
  if (!Buffer.isBuffer(rawBody) || !secret || !validHexSignature(signature)) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  const received = Buffer.from(signature, "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

async function razorpayRequest({ keyId, keySecret, method, path, body }) {
  let response;
  try {
    response = await fetch(`https://api.razorpay.com/v1${path}`, {
      method,
      headers: {
        Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`,
        ...(body ? { "Content-Type": "application/json" } : {})
      },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
  } catch {
    throw paymentError("Could not reach the Razorpay payment service", 502, "PAYMENT_PROVIDER_UNAVAILABLE");
  }
  if (!response.ok) {
    throw paymentError("Razorpay rejected the payment request", 502, "PAYMENT_PROVIDER_ERROR");
  }
  return response.json();
}

export async function createRazorpayOrder({ keyId, keySecret, amountPaise, receipt, paymentId }) {
  const order = await razorpayRequest({
    keyId,
    keySecret,
    method: "POST",
    path: "/orders",
    body: {
      amount: amountPaise,
      currency: "INR",
      receipt,
      notes: { taskforgePaymentId: paymentId }
    }
  });
  if (
    typeof order.id !== "string" ||
    order.status !== "created" ||
    order.amount !== amountPaise ||
    order.currency !== "INR"
  ) {
    throw paymentError("Razorpay returned an invalid order", 502, "PAYMENT_PROVIDER_RESPONSE_INVALID");
  }
  return order;
}

export function fetchRazorpayPayment({ keyId, keySecret, paymentId }) {
  return razorpayRequest({
    keyId,
    keySecret,
    method: "GET",
    path: `/payments/${encodeURIComponent(paymentId)}`
  });
}

export async function creditCapturedPayment(tx, payment, providerPaymentId) {
  const update = await tx.payment.updateMany({
    where: { id: payment.id, status: { in: ["CREATING", "PENDING", "FAILED"] } },
    data: {
      status: "PAID",
      providerPaymentId,
      paidAt: new Date(),
      failureReason: null
    }
  });
  if (update.count !== 1) {
    const current = await tx.payment.findUnique({ where: { id: payment.id } });
    if (current?.status === "PAID" && current.providerPaymentId === providerPaymentId) {
      return { payment: current, credited: false };
    }
    throw paymentError("Payment is not in a state that can be credited", 409, "PAYMENT_STATE_CONFLICT");
  }

  const amount = Number(payment.amount).toFixed(2);
  const wallet = await tx.wallet.upsert({
    where: { userId: payment.userId },
    update: { balance: { increment: amount }, version: { increment: 1 } },
    create: {
      userId: payment.userId,
      balance: amount,
      escrowBalance: 0,
      totalEarned: 0,
      totalSpent: 0
    }
  });
  await tx.transaction.create({
    data: {
      userId: payment.userId,
      type: "CREDIT_PURCHASE",
      amount,
      balanceBefore: (Number(wallet.balance) - Number(amount)).toFixed(2),
      balanceAfter: Number(wallet.balance).toFixed(2),
      razorpayOrderId: payment.providerOrderId,
      razorpayPaymentId: providerPaymentId,
      metadata: { source: "razorpay", paymentId: payment.id }
    }
  });
  const updatedPayment = await tx.payment.findUnique({ where: { id: payment.id } });
  return { payment: updatedPayment, credited: true };
}

export async function markPaymentFailed(tx, payment, reason) {
  const result = await tx.payment.updateMany({
    where: { id: payment.id, status: { in: ["CREATING", "PENDING"] } },
    data: { status: "FAILED", failureReason: String(reason || "Payment failed").slice(0, 500) }
  });
  return result.count === 1;
}
