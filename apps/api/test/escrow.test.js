import test from "node:test";
import assert from "node:assert/strict";
import { splitEscrow } from "../src/services/escrow.js";

test("escrow split credits 70 percent to the lender and records the remainder", () => {
  assert.deepEqual(splitEscrow("100.00"), {
    grossAmount: "100.00",
    lenderShare: "70.00",
    platformFee: "30.00"
  });
});

test("escrow split rounds down the lender share to cents and preserves the total", () => {
  const split = splitEscrow("100.01");
  assert.deepEqual(split, {
    grossAmount: "100.01",
    lenderShare: "70.00",
    platformFee: "30.01"
  });
  assert.equal(Number(split.lenderShare) + Number(split.platformFee), Number(split.grossAmount));
});
