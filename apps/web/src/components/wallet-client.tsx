"use client";

import { useCallback, useEffect, useState } from "react";
import {
  createTopupOrder,
  fetchTopupPayment,
  fetchWalletBalance,
  fetchWalletPayments,
  fetchTransactions,
  loginAsDemoBorrower,
  logoutUser,
  verifyTopupPayment,
  type WalletData,
  type WalletStats,
  type TopupPayment,
  type Transaction
} from "@/lib/api";
import { AUTH_EXPIRED_EVENT, getToken, getUser, setToken, clearToken } from "@/lib/auth-store";
import Link from "next/link";

type CheckoutResponse = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};

type CheckoutOptions = {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  prefill?: { email?: string };
  theme?: { color: string };
  handler: (response: CheckoutResponse) => void | Promise<void>;
  modal?: { ondismiss?: () => void };
};

type CheckoutInstance = {
  open: () => void;
  on: (event: "payment.failed", callback: (response: { error?: { description?: string } }) => void) => void;
};

declare global {
  interface Window {
    Razorpay?: new (options: CheckoutOptions) => CheckoutInstance;
  }
}

const TX_LABELS: Record<string, { label: string; icon: string; color: string }> = {
  CREDIT_PURCHASE: { label: "Top-up", icon: "💳", color: "text-emerald-700" },
  ESCROW_LOCK: { label: "Escrow Lock", icon: "🔒", color: "text-amber-700" },
  ESCROW_RELEASE: { label: "Escrow Release", icon: "🔓", color: "text-blue-700" },
  JOB_PAYMENT: { label: "Job Payment", icon: "💼", color: "text-slate-700" },
  PLATFORM_FEE: { label: "Platform Fee", icon: "🏛", color: "text-slate-500" },
  WITHDRAWAL_REQUEST: { label: "Withdrawal", icon: "🏦", color: "text-purple-700" },
  WITHDRAWAL_PAID: { label: "Paid Out", icon: "✅", color: "text-emerald-700" },
  REFUND: { label: "Refund", icon: "↩", color: "text-blue-700" }
};

function fmt(v: string | number | null | undefined) {
  return v != null ? `₹${Number(v).toFixed(2)}` : "₹0.00";
}

function fmtDate(v: string | null | undefined) {
  if (!v) return "—";
  return new Date(v).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

function createIdempotencyKey() {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// ─── Dev Login Banner ─────────────────────────────────────────────────────────

function DevLoginBanner({
  onLogin,
  sessionError
}: {
  onLogin: () => void;
  sessionError?: string | null;
}) {
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (process.env.NODE_ENV === "production") return null;

  async function handleDevLogin() {
    setLoading(true);
    setErr(null);
    try {
      const data = await loginAsDemoBorrower();
      setToken(data.user);
      onLogin();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Login failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mb-6 flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-5 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <p className="font-semibold text-amber-900">🔐 Not signed in</p>
        <p className="text-sm text-amber-700">
          Sign in as the demo borrower to view your wallet (₹5 000 pre-loaded).
        </p>
        {sessionError && <p role="alert" className="mt-1 text-sm text-red-600">{sessionError}</p>}
        {err && <p className="mt-1 text-sm text-red-600">{err}</p>}
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Link href="/login/borrower" className="btn-primary whitespace-nowrap py-2 text-center text-sm">
          Borrower sign in
        </Link>
        <button
          id="wallet-dev-login-btn"
          onClick={handleDevLogin}
          disabled={loading}
          className="btn-secondary whitespace-nowrap py-2 text-sm disabled:opacity-60"
        >
          {loading ? "Signing in…" : "Demo login"}
        </button>
      </div>
    </div>
  );
}

// ─── Balance Cards ─────────────────────────────────────────────────────────────

function BalanceCards({
  wallet,
  stats,
  loading
}: {
  wallet: WalletData | null;
  stats: WalletStats | null;
  loading: boolean;
}) {
  if (loading) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[1, 2, 3, 4, 5, 6].map((i) => (
          <div key={i} className="tf-card h-24 animate-pulse bg-slate-100" />
        ))}
      </div>
    );
  }
  const cards = [
    { label: "Available Balance", value: wallet?.balance, icon: "💰", accent: true },
    { label: "Locked in Escrow", value: wallet?.escrowBalance, icon: "🔒", accent: false },
    { label: "Total Earned", value: wallet?.totalEarned, icon: "📈", accent: false },
    { label: "Total Spent", value: wallet?.totalSpent, icon: "📉", accent: false },
    { label: "Lifetime Deposits", value: stats?.lifetimeDeposits, icon: "💳", accent: false },
    { label: "Spent This Month", value: stats?.monthlySpend, icon: "📅", accent: false }
  ];
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {cards.map((c) => (
        <div key={c.label} className="tf-card">
          <p className="text-sm text-slate-500">{c.label}</p>
          <p className={`mt-2 font-display text-3xl font-bold ${c.accent ? "text-accent" : "text-accent-secondary"}`}>
            {fmt(c.value)}
          </p>
          <span className="mt-1 block text-2xl">{c.icon}</span>
        </div>
      ))}
    </div>
  );
}

// ─── Top-up Panel ──────────────────────────────────────────────────────────────

const QUICK_AMOUNTS = [100, 500, 1000, 2000, 5000];

function TopupPanel({ token, onSuccess }: { token: string; onSuccess: () => void }) {
  const [amount, setAmount] = useState(500);
  const [custom, setCustom] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const effective = custom ? Number(custom) : amount;

  async function handleTopup() {
    if (!Number.isFinite(effective) || effective <= 0) {
      setError("Enter a valid amount");
      return;
    }
    setLoading(true);
    setError(null);
    setSuccess(null);
    try {
      const order = await createTopupOrder(token, effective, createIdempotencyKey());
      if (!window.Razorpay) {
        await new Promise<void>((resolve, reject) => {
          const script = document.createElement("script");
          script.src = "https://checkout.razorpay.com/v1/checkout.js";
          script.onload = () => resolve();
          script.onerror = () => reject(new Error("Could not load Razorpay Checkout"));
          document.body.appendChild(script);
        });
      }
      if (!window.Razorpay) throw new Error("Razorpay Checkout is unavailable");

      const checkout = new window.Razorpay({
        key: order.keyId,
        amount: order.amountPaise,
        currency: order.currency,
        name: "TaskForge",
        description: "Wallet credit top-up",
        order_id: order.providerOrderId,
        prefill: { email: getUser()?.email },
        theme: { color: "#0f766e" },
        handler: async (response) => {
          try {
            const verified = await verifyTopupPayment(token, {
              paymentId: order.paymentId,
              providerOrderId: response.razorpay_order_id,
              providerPaymentId: response.razorpay_payment_id,
              signature: response.razorpay_signature
            });
            let paid = verified.status === "PAID";
            for (let attempt = 0; !paid && attempt < 10; attempt += 1) {
              await new Promise((resolve) => setTimeout(resolve, 1500));
              const status = await fetchTopupPayment(token, order.paymentId);
              paid = status.payment.status === "PAID";
              if (status.payment.status === "FAILED") {
                throw new Error(status.payment.failureReason || "Payment was not captured");
              }
            }
            setSuccess(
              paid
                ? `₹${Number(order.amount).toFixed(2)} added to your wallet.`
                : "Payment received; wallet credit is still being confirmed. Refresh shortly."
            );
            setCustom("");
            setLoading(false);
            onSuccess();
          } catch (verificationError) {
            setError(verificationError instanceof Error ? verificationError.message : "Payment verification failed");
            setLoading(false);
            onSuccess();
          }
        },
        modal: {
          ondismiss: () => {
            setLoading(false);
            onSuccess();
          }
        }
      });
      checkout.on("payment.failed", (response) => {
        setError(response.error?.description || "Payment failed. Your wallet has not been credited.");
        setLoading(false);
        onSuccess();
      });
      checkout.open();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Top-up failed");
      setLoading(false);
    }
  }

  return (
    <div className="tf-card space-y-4">
      <h3 className="font-display text-xl text-accent">Top Up Wallet</h3>
      <p className="text-sm text-slate-500">1 credit = ₹1. Wallet credit is added only after Razorpay confirms payment.</p>

      <div className="flex flex-wrap gap-2">
        {QUICK_AMOUNTS.map((a) => (
          <button
            key={a}
            id={`topup-${a}`}
            onClick={() => { setAmount(a); setCustom(""); }}
            className={`rounded-xl border px-4 py-2 text-sm font-semibold transition ${
              amount === a && !custom
                ? "border-accent bg-accent text-slate-900 shadow"
                : "border-slate-300 bg-white text-slate-700 hover:border-accent"
            }`}
          >
            ₹{a.toLocaleString("en-IN")}
          </button>
        ))}
      </div>

      <label className="block text-sm">
        <span className="text-slate-600">Custom amount (₹)</span>
        <input
          id="custom-topup-amount"
          type="number"
          min={1}
          max={100000}
          placeholder="Enter amount"
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 focus:outline-none focus:ring-2 focus:ring-accent"
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
        />
      </label>

      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">{error}</div>
      )}
      {success !== null && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-800">
          ✅ {success}
        </div>
      )}

      <button
        id="topup-submit-btn"
        onClick={handleTopup}
        disabled={loading || !effective}
        className="btn-primary w-full py-3 text-base disabled:cursor-not-allowed disabled:opacity-60"
      >
        {loading ? "Opening secure checkout…" : `💳 Add ₹${effective?.toLocaleString("en-IN") || "—"} Credits`}
      </button>
    </div>
  );
}

// ─── Transaction History ───────────────────────────────────────────────────────

function TransactionHistory({ token, refresh }: { token: string; refresh: number }) {
  const [txns, setTxns] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchTransactions(token);
      setTxns(data.transactions);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load transactions");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { load(); }, [load, refresh]);

  return (
    <div className="tf-card space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="font-display text-xl text-accent-secondary">Transaction History</h3>
        <button
          id="refresh-txns-btn"
          onClick={load}
          className="rounded-lg border border-slate-300 px-3 py-1 text-sm text-slate-600 transition hover:bg-slate-100"
        >
          ↻ Refresh
        </button>
      </div>

      {loading && (
        <div className="space-y-2">
          {[1, 2, 3].map((i) => <div key={i} className="h-14 animate-pulse rounded-xl bg-slate-100" />)}
        </div>
      )}

      {error && !loading && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>
      )}

      {!loading && !error && txns.length === 0 && (
        <div className="rounded-xl bg-slate-50 px-4 py-10 text-center text-slate-500">
          <p className="text-3xl">📃</p>
          <p className="mt-2">No transactions yet. Top up your wallet to get started.</p>
        </div>
      )}

      {!loading && txns.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[480px] text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3 text-right">Balance After</th>
                <th className="px-4 py-3 text-right">Date</th>
              </tr>
            </thead>
            <tbody>
              {txns.map((tx) => {
                const meta = TX_LABELS[tx.type] || { label: tx.type, icon: "•", color: "text-slate-600" };
                return (
                  <tr key={tx.id} className="border-t border-slate-100 bg-white hover:bg-slate-50 transition">
                    <td className="px-4 py-3">
                      <span className="mr-2">{meta.icon}</span>
                      <span className={`font-medium ${meta.color}`}>{meta.label}</span>
                    </td>
                    <td className={`px-4 py-3 text-right font-mono font-semibold ${meta.color}`}>
                      {tx.type === "CREDIT_PURCHASE" || tx.type === "REFUND" || tx.type === "ESCROW_RELEASE" || tx.type === "WITHDRAWAL_PAID"
                        ? `+${fmt(tx.amount)}`
                        : `-${fmt(tx.amount)}`}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-700">{fmt(tx.balanceAfter)}</td>
                    <td className="px-4 py-3 text-right text-slate-400">{fmtDate(tx.createdAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function PaymentHistory({ token, refresh }: { token: string; refresh: number }) {
  const [payments, setPayments] = useState<TopupPayment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchWalletPayments(token);
      setPayments(data.payments);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load payment history");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { load(); }, [load, refresh]);

  return (
    <section className="tf-card space-y-4">
      <h3 className="font-display text-xl text-accent">Top-up payment history</h3>
      {loading && <p className="text-sm text-slate-500">Loading payments…</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {!loading && !error && payments.length === 0 && (
        <p className="text-sm text-slate-500">No Razorpay top-ups yet.</p>
      )}
      {!loading && payments.map((payment) => (
        <div key={payment.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
          <div>
            <p className="font-semibold text-slate-800">{fmt(payment.amount)}</p>
            <p className="text-xs text-slate-500">{fmtDate(payment.createdAt)}</p>
            {payment.failureReason && <p className="mt-1 text-xs text-red-700">{payment.failureReason}</p>}
          </div>
          <span className={`rounded-full px-3 py-1 text-xs font-bold ${
            payment.status === "PAID" ? "bg-emerald-100 text-emerald-800"
              : payment.status === "FAILED" ? "bg-red-100 text-red-800"
                : "bg-amber-100 text-amber-800"
          }`}>
            {payment.status}
          </span>
        </div>
      ))}
    </section>
  );
}

// ─── Main Export ───────────────────────────────────────────────────────────────

export function WalletClient() {
  const [token, setTokenState] = useState<string | null>(null);
  const [wallet, setWallet] = useState<WalletData | null>(null);
  const [stats, setStats] = useState<WalletStats | null>(null);
  const [walletLoading, setWalletLoading] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [walletError, setWalletError] = useState<string | null>(null);

  useEffect(() => {
    const onAuthExpired = () => {
      setTokenState(null);
      setWallet(null);
      setStats(null);
    };
    window.addEventListener(AUTH_EXPIRED_EVENT, onAuthExpired);
    const t = getToken();
    setTokenState(t);
    if (t) loadWallet(t);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, onAuthExpired);
  }, []);

  async function loadWallet(t: string) {
    setWalletLoading(true);
    setWalletError(null);
    try {
      const data = await fetchWalletBalance(t);
      setWallet(data.wallet);
      setStats(data.stats);
    } catch (error) {
      setWalletError(error instanceof Error ? error.message : "Could not load wallet");
    } finally {
      setWalletLoading(false);
    }
  }

  function handleLogin() {
    setLogoutError(null);
    const t = getToken();
    setTokenState(t);
    if (t) loadWallet(t);
  }

  async function handleLogout() {
    clearToken();
    setTokenState(null);
    setWallet(null);
    setStats(null);
    setLogoutError(null);
    try {
      await logoutUser();
    } catch (logoutFailure) {
      setLogoutError(logoutFailure instanceof Error ? logoutFailure.message : "Sign out failed");
    }
  }

  function handleTopupSuccess() {
    setRefreshKey((k) => k + 1);
    if (token) loadWallet(token);
  }

  if (!token) {
    return <DevLoginBanner onLogin={handleLogin} sessionError={logoutError} />;
  }

  const isBorrower = getUser()?.role === "BORROWER";

  return (
    <div className="space-y-6">
      {/* Signed-in pill */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-cyan-200 bg-cyan-50 px-5 py-3">
        <p className="text-sm text-cyan-800">
          ✅ Signed in as <strong>{getUser()?.email}</strong>
        </p>
        <button
          id="wallet-signout-btn"
          onClick={handleLogout}
          className="text-xs text-cyan-600 underline hover:text-cyan-800"
        >
          Sign out
        </button>
      </div>

      {walletError && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{walletError}</p>}
      <BalanceCards wallet={wallet} stats={stats} loading={walletLoading} />

      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        {isBorrower ? (
          <TopupPanel token={token} onSuccess={handleTopupSuccess} />
        ) : (
          <div className="tf-card space-y-3">
            <h3 className="font-display text-xl text-accent">Lender wallet</h3>
            <p className="text-sm text-slate-600">
              Wallet credits are for borrower job submissions. Lenders can request payouts from their{" "}
              <Link href="/lender" className="font-semibold text-accent underline">earnings dashboard</Link>.
            </p>
          </div>
        )}
        <TransactionHistory token={token} refresh={refreshKey} />
      </div>
      {isBorrower && <PaymentHistory token={token} refresh={refreshKey} />}
      <p className="text-sm text-slate-500">
        Payments use Razorpay test mode when configured. Need an account?{" "}
        <Link href="/login/borrower" className="font-semibold text-accent underline">Sign in as borrower</Link>.
      </p>
    </div>
  );
}
