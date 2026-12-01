export const gpuPricingPerMinuteInr = {
  RTX_3060: 1.5,
  RTX_4060: 2.5,
  RTX_4070: 4.0,
  RTX_4090: 8.0
};

export const platformConfig = {
  platformFeePercent: 30,
  lenderPayoutPercent: 70,
  minWithdrawalInr: 500,
  payoutBatchHourIst: 10
};

export const borrowerPlans = {
  FREE: { uploadLimitMb: 500, priority: 10 },
  PRO: { monthlyInr: 499, uploadLimitMb: 2048, priority: 1 }
};
