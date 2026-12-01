import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  amountToPaise,
  verifyCheckoutSignature,
  verifyWebhookSignature
} from "../src/services/payments.js";

test("amountToPaise accepts INR values with at most two decimal places", () => {
  assert.equal(amountToPaise(1), 100);
  assert.equal(amountToPaise("12.34"), 1234);
  assert.throws(() => amountToPaise(0));
  assert.throws(() => amountToPaise(1.001));
});

test("checkout signatures match the Razorpay order/payment pair", () => {
  const secret = "test-secret";
  const signature = createHmac("sha256", secret)
    .update("order_test|pay_test")
    .digest("hex");
  assert.equal(verifyCheckoutSignature({
    orderId: "order_test",
    paymentId: "pay_test",
    signature,
    secret
  }), true);
  assert.equal(verifyCheckoutSignature({
    orderId: "different_order",
    paymentId: "pay_test",
    signature,
    secret
  }), false);
});

test("webhook signatures are verified against the exact raw body", () => {
  const secret = "webhook-secret";
  const rawBody = Buffer.from('{"event":"payment.captured"}');
  const signature = createHmac("sha256", secret).update(rawBody).digest("hex");
  assert.equal(verifyWebhookSignature({ rawBody, signature, secret }), true);
  assert.equal(verifyWebhookSignature({ rawBody: Buffer.from("{}"), signature, secret }), false);
});
