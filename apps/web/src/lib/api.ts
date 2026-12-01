import { clearToken, notifyAuthExpired } from "@/lib/auth-store";

const configuredApiBase = process.env.NEXT_PUBLIC_API_URL;
if (process.env.NODE_ENV === "production" && configuredApiBase) {
  throw new Error("Production TaskForge builds must use the same-origin API; clear NEXT_PUBLIC_API_URL.");
}
export const API_BASE = configuredApiBase ?? "";

async function authenticatedFetch(
  url: string,
  _token: string,
  init: RequestInit = {}
): Promise<Response> {
  const send = () => fetch(url, { ...init, credentials: "include" });
  let response = await send();
  if (response.status !== 401) return response;

  const refreshResponse = await fetch(`${API_BASE}/api/v1/auth/refresh`, {
    method: "POST",
    credentials: "include",
    cache: "no-store"
  });
  if (!refreshResponse.ok) {
    clearToken();
    notifyAuthExpired();
    throw new Error("Your session expired. Please sign in again.");
  }

  response = await send();
  if (response.status === 401) {
    clearToken();
    notifyAuthExpired();
    throw new Error("Your session is no longer valid. Please sign in again.");
  }
  return response;
}

// ─── Marketplace ────────────────────────────────────────────────────────────

export type MarketplaceLender = {
  id: string;
  gpu: string;
  gpuModel: string;
  vram: number;
  vramGb: number;
  ram: number | null;
  ramGb: number | null;
  cpu: string;
  os: string;
  cudaVersion: string;
  status: string;
  rating: number;
  jobsCompleted: number;
  pricePerMinute: number;
};

export type MarketplaceResponse = {
  ok: boolean;
  lenders: MarketplaceLender[];
  total: number;
};

export type LenderSummaryResponse = {
  ok: boolean;
  summary: {
    totalLenders: number;
    onlineLenders: number;
    totalJobsCompleted: number;
    avgRating: number;
  };
};

export async function fetchMarketplace(params: Record<string, string> = {}) {
  const qs = new URLSearchParams(params);
  const res = await fetch(`${API_BASE}/api/v1/lenders/marketplace?${qs}`, {
    cache: "no-store"
  });
  if (!res.ok) {
    throw new Error(`Marketplace request failed (${res.status})`);
  }
  return res.json() as Promise<MarketplaceResponse>;
}

export async function fetchLenderSummary() {
  const res = await fetch(`${API_BASE}/api/v1/lenders/summary`, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`Summary request failed (${res.status})`);
  }
  return res.json() as Promise<LenderSummaryResponse>;
}

// ─── Wallet ──────────────────────────────────────────────────────────────────

export type WalletData = {
  balance: number | string;
  escrowBalance: number | string;
  totalEarned: number | string;
  totalSpent: number | string;
};

export type WalletStats = {
  lifetimeDeposits: number;
  monthlySpend: number;
};

export type TopupPayment = {
  id: string;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  amount: number | string;
  currency: string;
  status: "CREATING" | "PENDING" | "PAID" | "FAILED";
  failureReason?: string | null;
  createdAt: string;
  paidAt?: string | null;
};

export type PayoutRequest = {
  id: string;
  amount: number | string;
  method: "UPI" | "BANK";
  destination: string;
  status: "QUEUED" | "PROCESSING" | "PAID" | "FAILED";
  payoutReference?: string | null;
  failureReason?: string | null;
  processedAt?: string | null;
  createdAt: string;
  user?: { email: string };
};

export type Transaction = {
  id: string;
  type: string;
  amount: string;
  balanceBefore: string;
  balanceAfter: string;
  jobId?: string | null;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
};

export async function fetchWalletBalance(token: string) {
  const res = await authenticatedFetch(`${API_BASE}/api/v1/wallet/balance`, token, {
    cache: "no-store"
  });
  if (!res.ok) throw new Error(`Wallet request failed (${res.status})`);
  return res.json() as Promise<{ ok: boolean; wallet: WalletData; stats: WalletStats }>;
}

export async function createTopupOrder(token: string, amount: number, idempotencyKey: string) {
  const res = await authenticatedFetch(`${API_BASE}/api/v1/wallet/topup/orders`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ amount, idempotencyKey })
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as { message?: string }).message || `Could not create payment order (${res.status})`);
  }
  return res.json() as Promise<{
    ok: boolean;
    paymentId: string;
    providerOrderId: string;
    amount: string;
    amountPaise: number;
    currency: string;
    status: TopupPayment["status"];
    keyId: string;
  }>;
}

export async function verifyTopupPayment(
  token: string,
  payment: {
    paymentId: string;
    providerOrderId: string;
    providerPaymentId: string;
    signature: string;
  }
) {
  const res = await authenticatedFetch(`${API_BASE}/api/v1/wallet/topup/verify`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payment)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { message?: string }).message || `Payment verification failed (${res.status})`);
  }
  return data as { ok: boolean; paymentId: string; status: "PENDING" | "PAID"; credited: boolean };
}

export async function fetchWalletPayments(token: string) {
  const res = await authenticatedFetch(`${API_BASE}/api/v1/wallet/payments`, token, {
    cache: "no-store"
  });
  if (!res.ok) throw new Error(`Payments request failed (${res.status})`);
  return res.json() as Promise<{ ok: boolean; payments: TopupPayment[] }>;
}

export async function fetchTopupPayment(token: string, paymentId: string) {
  const res = await authenticatedFetch(`${API_BASE}/api/v1/wallet/payments/${paymentId}`, token, {
    cache: "no-store"
  });
  if (!res.ok) throw new Error(`Payment status request failed (${res.status})`);
  return res.json() as Promise<{ ok: boolean; payment: TopupPayment }>;
}

export async function fetchLenderPayouts(token: string) {
  const res = await authenticatedFetch(`${API_BASE}/api/v1/wallet/withdrawals`, token, {
    cache: "no-store"
  });
  if (!res.ok) throw new Error(`Payout history request failed (${res.status})`);
  return res.json() as Promise<{ ok: boolean; withdrawals: PayoutRequest[] }>;
}

export async function requestLenderPayout(
  token: string,
  payout: { amount: number; method: "UPI" | "BANK"; destination: string }
) {
  const res = await authenticatedFetch(`${API_BASE}/api/v1/wallet/withdraw`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payout)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { message?: string }).message || `Payout request failed (${res.status})`);
  }
  return data as { ok: boolean; wallet: WalletData; withdrawal: PayoutRequest };
}

export async function fetchAdminPayouts(token: string, status = "QUEUED") {
  const params = new URLSearchParams({ status });
  const res = await authenticatedFetch(`${API_BASE}/api/v1/wallet/admin/withdrawals?${params}`, token, {
    cache: "no-store"
  });
  if (!res.ok) throw new Error(`Admin payout queue request failed (${res.status})`);
  return res.json() as Promise<{ ok: boolean; withdrawals: PayoutRequest[] }>;
}

export async function settleAdminPayout(
  token: string,
  withdrawalId: string,
  action: { action: "mark-paid"; payoutReference: string } | { action: "reject"; failureReason: string }
) {
  const res = await authenticatedFetch(`${API_BASE}/api/v1/wallet/admin/withdrawals/${withdrawalId}`, token, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(action)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { message?: string }).message || `Could not update payout (${res.status})`);
  }
  return data as { ok: boolean; withdrawal: PayoutRequest };
}

export async function fetchTransactions(token: string) {
  const res = await authenticatedFetch(`${API_BASE}/api/v1/wallet/transactions`, token, {
    cache: "no-store"
  });
  if (!res.ok) throw new Error(`Transactions request failed (${res.status})`);
  return res.json() as Promise<{ ok: boolean; transactions: Transaction[] }>;
}

export async function topupWallet(token: string, amount: number) {
  const res = await authenticatedFetch(`${API_BASE}/api/v1/wallet/topup`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ amount })
  });
  if (!res.ok) throw new Error(`Top-up failed (${res.status})`);
  return res.json() as Promise<{ ok: boolean; wallet: WalletData; credited: number }>;
}

// ─── Jobs ─────────────────────────────────────────────────────────────────────

export type Job = {
  id: string;
  description: string;
  status: string;
  estimatedMinutes: number;
  pricePerMinute: string;
  totalCredits: string;
  escrowStatus: string;
  lenderId?: string | null;
  lender?: { gpuModel: string } | null;
  queuedAt: string;
  startedAt?: string | null;
  completedAt?: string | null;
  failedAt?: string | null;
  errorReason?: string | null;
};

export type LenderAgentStatus = {
  connected: boolean;
  status: string;
  lastHeartbeatAt: string | null;
};

export type LenderDashboardJob = Pick<
  Job,
  | "id"
  | "description"
  | "status"
  | "estimatedMinutes"
  | "totalCredits"
  | "queuedAt"
  | "startedAt"
  | "completedAt"
  | "errorReason"
> & {
  grossAmount: number;
  lenderShare: number;
  platformFee: number;
};

export type LenderFinancialSummary = {
  withdrawableBalance: number;
  lifetimeEarnings: number;
  expectedActiveEarnings: number;
  totalPaidOut: number;
  pendingPayoutAmount: number;
  pendingPayoutCount: number;
  minimumWithdrawal: number;
};

export async function fetchJobs(token: string) {
  const res = await authenticatedFetch(`${API_BASE}/api/v1/jobs`, token, {
    cache: "no-store"
  });
  if (!res.ok) throw new Error(`Jobs request failed (${res.status})`);
  return res.json() as Promise<{ ok: boolean; jobs: Job[] }>;
}

export async function fetchLenderDashboard(token: string) {
  const res = await authenticatedFetch(`${API_BASE}/api/v1/lenders/dashboard`, token, {
    cache: "no-store"
  });
  if (!res.ok) throw new Error(`Lender dashboard request failed (${res.status})`);
  return res.json() as Promise<{
    ok: boolean;
    agent: LenderAgentStatus;
    jobs: LenderDashboardJob[];
    financials: LenderFinancialSummary;
    withdrawals: PayoutRequest[];
  }>;
}

export async function fetchLenderPendingJobs(token: string) {
  const res = await authenticatedFetch(`${API_BASE}/api/v1/lenders/jobs/pending`, token, {
    cache: "no-store"
  });
  if (!res.ok) throw new Error(`Pending jobs request failed (${res.status})`);
  return res.json() as Promise<{ ok: boolean; jobs: Job[] }>;
}

export async function acceptLenderJob(token: string, jobId: string) {
  const res = await authenticatedFetch(
    `${API_BASE}/api/v1/lenders/jobs/${jobId}/accept`,
    token,
    { method: "POST" }
  );
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as { message?: string }).message || `Accept job failed (${res.status})`);
  }
  return res.json() as Promise<{ ok: boolean; job: Job; alreadyAccepted: boolean }>;
}

export async function submitJob(token: string, formData: FormData) {
  const file = formData.get("trainFile");
  if (!(file instanceof File)) throw new Error("Select a ZIP file to upload");
  const res = await authenticatedFetch(`${API_BASE}/api/v1/jobs`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      description: formData.get("description"),
      lenderId: formData.get("lenderId"),
      estimatedMinutes: formData.get("estimatedMinutes"),
      fileName: file.name,
      fileSize: file.size
    })
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as { message?: string }).message || `Submit failed (${res.status})`);
  }
  const created = await res.json() as { ok: boolean; job: Job; uploadUrl: string };
  const upload = await fetch(created.uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": "application/zip" },
    body: file
  });
  if (!upload.ok) throw new Error(`Training ZIP upload failed (${upload.status})`);
  const complete = await authenticatedFetch(`${API_BASE}/api/v1/jobs/${created.job.id}/upload-complete`, token, {
    method: "POST"
  });
  if (!complete.ok) {
    const data = await complete.json().catch(() => ({}));
    throw new Error((data as { message?: string }).message || `Could not confirm upload (${complete.status})`);
  }
  return complete.json() as Promise<{ ok: boolean; job: Job }>;
}

export async function downloadJobResults(token: string, jobId: string) {
  const res = await authenticatedFetch(
    `${API_BASE}/api/v1/jobs/${jobId}/result/download`,
    token
  );
  if (!res.ok) throw new Error(`Result download failed (${res.status})`);
  const { downloadUrl } = await res.json() as { downloadUrl: string };
  const link = document.createElement("a");
  link.href = downloadUrl;
  link.download = "results.zip";
  link.click();
}

// ─── Auth ─────────────────────────────────────────────────────────────────────

export type AuthUser = { id: string; email: string; role: string };

export async function loginUser(
  email: string,
  password: string,
  role?: "BORROWER" | "LENDER" | "ADMIN"
) {
  const res = await fetch(`${API_BASE}/api/v1/auth/login`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, role })
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as { message?: string }).message || `Login failed (${res.status})`);
  }
  return res.json() as Promise<{ ok: boolean; user: AuthUser }>;
}

export async function loginAsDemoBorrower() {
  if (process.env.NODE_ENV === "production") throw new Error("Demo login is unavailable in production");
  const res = await fetch(`${API_BASE}/api/v1/auth/dev-login`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "borrower@taskforge.local" })
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as { message?: string }).message || `Demo login failed (${res.status})`);
  }
  return res.json() as Promise<{ ok: boolean; user: AuthUser }>;
}

export async function logoutUser() {
  const res = await fetch(`${API_BASE}/api/v1/auth/logout`, {
    method: "POST",
    credentials: "include"
  });
  if (!res.ok) throw new Error(`Sign out failed (${res.status})`);
}
