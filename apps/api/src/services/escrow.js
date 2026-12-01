import { platformConfig } from "../config/pricing.js";

function toMoney(paise) {
  return (paise / 100).toFixed(2);
}

export function splitEscrow(amount) {
  const grossPaise = Math.round(Number(amount) * 100);
  const lenderPercent = Number(platformConfig.lenderPayoutPercent);
  const platformPercent = Number(platformConfig.platformFeePercent);
  if (
    !Number.isSafeInteger(grossPaise) ||
    grossPaise <= 0 ||
    lenderPercent + platformPercent !== 100
  ) {
    throw new Error("Invalid escrow amount or payout configuration");
  }
  const lenderPaise = Math.floor((grossPaise * lenderPercent) / 100);
  const platformPaise = grossPaise - lenderPaise;
  return {
    grossAmount: toMoney(grossPaise),
    lenderShare: toMoney(lenderPaise),
    platformFee: toMoney(platformPaise)
  };
}

export async function lockEscrow({ tx, borrowerId, amount }) {
  const { grossAmount } = splitEscrow(amount);
  const reserved = await tx.wallet.updateMany({
    where: { userId: borrowerId, balance: { gte: grossAmount } },
    data: {
      balance: { decrement: grossAmount },
      escrowBalance: { increment: grossAmount },
      version: { increment: 1 }
    }
  });
  if (reserved.count !== 1) {
    const err = new Error("Insufficient credits");
    err.statusCode = 400;
    err.code = "INSUFFICIENT_CREDITS";
    throw err;
  }
  const wallet = await tx.wallet.findUnique({ where: { userId: borrowerId } });
  return {
    balanceBefore: (Number(wallet.balance) + Number(grossAmount)).toFixed(2),
    balanceAfter: Number(wallet.balance).toFixed(2)
  };
}

export async function releaseEscrow({ tx, borrowerId, lenderUserId, jobId, amount }) {
  const split = splitEscrow(amount);
  const borrowerWallet = await tx.wallet.findUnique({ where: { userId: borrowerId } });
  if (!borrowerWallet) throw new Error(`Borrower wallet missing for job ${jobId}`);
  const released = await tx.wallet.updateMany({
    where: { userId: borrowerId, escrowBalance: { gte: split.grossAmount } },
    data: {
      escrowBalance: { decrement: split.grossAmount },
      totalSpent: { increment: split.grossAmount },
      version: { increment: 1 }
    }
  });
  if (released.count !== 1) throw new Error(`Escrow invariant failed for job ${jobId}`);

  const lenderWallet = await tx.wallet.update({
    where: { userId: lenderUserId },
    data: {
      balance: { increment: split.lenderShare },
      totalEarned: { increment: split.lenderShare },
      version: { increment: 1 }
    }
  });
  await tx.platformLedgerEntry.create({
    data: {
      jobId,
      grossAmount: split.grossAmount,
      lenderShare: split.lenderShare,
      platformFee: split.platformFee
    }
  });
  await tx.transaction.createMany({
    data: [
      {
        userId: borrowerId,
        type: "JOB_PAYMENT",
        amount: split.grossAmount,
        balanceBefore: Number(borrowerWallet.balance).toFixed(2),
        balanceAfter: Number(borrowerWallet.balance).toFixed(2),
        jobId,
        metadata: { reason: "Training job completed" }
      },
      {
        userId: lenderUserId,
        type: "ESCROW_RELEASE",
        amount: split.lenderShare,
        balanceBefore: (Number(lenderWallet.balance) - Number(split.lenderShare)).toFixed(2),
        balanceAfter: Number(lenderWallet.balance).toFixed(2),
        jobId,
        metadata: {
          reason: "Lender payment",
          grossAmount: split.grossAmount,
          platformFee: split.platformFee
        }
      }
    ]
  });
  return split;
}

export async function refundEscrow({ tx, borrowerId, jobId, amount, reason }) {
  const { grossAmount } = splitEscrow(amount);
  const walletBefore = await tx.wallet.findUnique({ where: { userId: borrowerId } });
  if (!walletBefore) throw new Error(`Borrower wallet missing for job ${jobId}`);
  const refunded = await tx.wallet.updateMany({
    where: { userId: borrowerId, escrowBalance: { gte: grossAmount } },
    data: {
      balance: { increment: grossAmount },
      escrowBalance: { decrement: grossAmount },
      version: { increment: 1 }
    }
  });
  if (refunded.count !== 1) throw new Error(`Escrow invariant failed for job ${jobId}`);
  const walletAfter = await tx.wallet.findUnique({ where: { userId: borrowerId } });
  await tx.transaction.create({
    data: {
      userId: borrowerId,
      type: "REFUND",
      amount: grossAmount,
      balanceBefore: Number(walletBefore.balance).toFixed(2),
      balanceAfter: Number(walletAfter.balance).toFixed(2),
      jobId,
      metadata: { reason: reason || "Lender reported job failure" }
    }
  });
}
