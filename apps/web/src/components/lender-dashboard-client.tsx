"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  fetchLenderDashboard,
  fetchMarketplace,
  logoutUser,
  requestLenderPayout,
  type LenderDashboardJob,
  type LenderFinancialSummary,
  type PayoutRequest
} from "@/lib/api";
import { AUTH_EXPIRED_EVENT, clearToken, getToken, getUser } from "@/lib/auth-store";

function inr(value: number | string) {
  return `₹${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function date(value: string | null | undefined) {
  return value ? new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";
}

export function LenderDashboardClient() {
  const [token, setToken] = useState<string | null>(null);
  const [financials, setFinancials] = useState<LenderFinancialSummary | null>(null);
  const [jobs, setJobs] = useState<LenderDashboardJob[]>([]);
  const [withdrawals, setWithdrawals] = useState<PayoutRequest[]>([]);
  const [agentConnected, setAgentConnected] = useState<boolean | null>(null);
  const [onlineCount, setOnlineCount] = useState<number | null>(null);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<"UPI" | "BANK">("UPI");
  const [destination, setDestination] = useState("");
  const [loading, setLoading] = useState(false);
  const [payoutLoading, setPayoutLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setToken(getToken());
    const clearSession = () => setToken(null);
    window.addEventListener(AUTH_EXPIRED_EVENT, clearSession);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, clearSession);
  }, []);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const [dashboard, marketplace] = await Promise.all([
        fetchLenderDashboard(token),
        fetchMarketplace()
      ]);
      setFinancials(dashboard.financials);
      setJobs(dashboard.jobs);
      setWithdrawals(dashboard.withdrawals);
      setAgentConnected(dashboard.agent.connected);
      setOnlineCount(marketplace.lenders.filter((lender) => lender.status === "online").length);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load lender dashboard");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    if (token) {
      void load();
      return;
    }

    fetchMarketplace()
      .then((marketplace) => {
        setOnlineCount(marketplace.lenders.filter((lender) => lender.status === "online").length);
        setError(null);
      })
      .catch((loadError) => {
        setError(loadError instanceof Error ? loadError.message : "Could not load marketplace availability");
      });
  }, [load, token]);

  async function submitPayout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    setPayoutLoading(true);
    setError(null);
    setNotice(null);
    try {
      const result = await requestLenderPayout(token, {
        amount: Number(amount),
        method,
        destination: destination.trim()
      });
      setNotice(`${inr(result.withdrawal.amount)} payout request queued for manual processing.`);
      setAmount("");
      await load();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not submit payout request");
    } finally {
      setPayoutLoading(false);
    }
  }

  async function signOut() {
    clearToken();
    setToken(null);
    try {
      await logoutUser();
    } catch (logoutError) {
      setError(logoutError instanceof Error ? logoutError.message : "Sign out failed");
    }
  }

  if (!token) {
    return (
      <div className="space-y-5">
        <div className="tf-card flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-xl text-accent">Your lender finances</h2>
            <p className="mt-1 text-sm text-slate-600">Sign in with the lender account registered to this machine.</p>
          </div>
          <Link href="/login/lender" className="btn-primary py-2">Lender sign in</Link>
        </div>
        {error ? (
          <p role="alert" className="text-sm text-red-700">{error}</p>
        ) : (
          <p className="text-sm text-slate-600">
            <strong className="text-slate-900">{onlineCount ?? "—"}</strong>{" "}
            {onlineCount === 1 ? "GPU is" : "GPUs are"} online across the marketplace.
          </p>
        )}
      </div>
    );
  }

  if (getUser()?.role !== "LENDER") {
    return (
      <div role="alert" className="tf-card border-red-200 bg-red-50 text-red-800">
        This session is not a lender account. <Link href="/login/lender" className="font-semibold underline">Sign in as lender</Link>.
      </div>
    );
  }

  const cards = [
    { title: "Withdrawable balance", value: financials?.withdrawableBalance },
    { title: "Lifetime lender earnings", value: financials?.lifetimeEarnings },
    { title: "Expected from active jobs", value: financials?.expectedActiveEarnings },
    { title: "Paid out", value: financials?.totalPaidOut },
    { title: "Pending payout requests", value: financials?.pendingPayoutAmount },
    { title: "Online GPUs across network", value: onlineCount, money: false }
  ];

  return (
    <div className="space-y-6">
      <div className={`rounded-2xl border p-5 ${agentConnected ? "border-emerald-200 bg-emerald-50" : "border-amber-200 bg-amber-50"}`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className={`font-semibold ${agentConnected ? "text-emerald-900" : "text-amber-900"}`}>
              {agentConnected ? "Lender agent connected" : "Lender agent is not connected"}
            </p>
            <p className="mt-1 text-sm text-slate-600">
              Signed in as {getUser()?.email}. Run exactly one `taskforge start` agent for this lender.
            </p>
          </div>
          <div className="flex gap-2">
            <button onClick={load} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">Refresh</button>
            <button onClick={signOut} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">Sign out</button>
          </div>
        </div>
        {!agentConnected && (
          <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-900 p-3 text-sm text-cyan-300">taskforge start</pre>
        )}
      </div>

      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</p>}
      {notice && <p className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</p>}

      <section aria-label="Lender financial summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {cards.map((card) => (
          <div key={card.title} className="tf-card min-h-28 border-l-4 border-l-accent">
            <p className="text-sm font-medium leading-5 text-slate-500">{card.title}</p>
            <p className="mt-3 text-3xl font-bold text-slate-900">
              {loading ? "…" : card.money === false ? card.value ?? "—" : inr(card.value ?? 0)}
            </p>
          </div>
        ))}
      </section>

      <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
        <section className="tf-card space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-slate-500">Job activity</p>
              <h2 className="mt-1 text-xl font-bold text-slate-900">Your recent jobs</h2>
            </div>
            <Link href="/lender/pending-jobs" className="text-sm font-semibold text-accent underline underline-offset-4">Open work queue</Link>
          </div>
          {jobs.length === 0 && <p className="text-sm text-slate-500">No jobs assigned to this lender yet.</p>}
          <div className="space-y-3">
            {jobs.slice(0, 8).map((job) => (
              <JobFinancialRow key={job.id} job={job} />
            ))}
          </div>
        </section>

        <div className="space-y-6">
          <form onSubmit={submitPayout} className="tf-card space-y-4">
            <div>
              <h2 className="text-xl font-bold text-slate-900">Request a payout</h2>
              <p className="mt-1 text-sm text-slate-500">
                Minimum {inr(financials?.minimumWithdrawal ?? 500)}. Paid manually after admin review.
              </p>
            </div>
            <label className="block text-sm text-slate-600">
              Amount (₹)
              <input
                type="number"
                required
                min={financials?.minimumWithdrawal ?? 500}
                max={financials?.withdrawableBalance ?? 0}
                step="0.01"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </label>
            <label className="block text-sm text-slate-600">
              Payout method
              <select
                value={method}
                onChange={(event) => setMethod(event.target.value as "UPI" | "BANK")}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              >
                <option value="UPI">UPI</option>
                <option value="BANK">Bank transfer</option>
              </select>
            </label>
            <label className="block text-sm text-slate-600">
              {method === "UPI" ? "UPI ID" : "Bank account details"}
              <input
                required
                value={destination}
                onChange={(event) => setDestination(event.target.value)}
                minLength={3}
                maxLength={200}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </label>
            <button
              type="submit"
              disabled={payoutLoading || loading}
              className="btn-primary w-full py-3 disabled:opacity-60"
            >
              {payoutLoading ? "Submitting…" : "Submit payout request"}
            </button>
          </form>

          <section className="tf-card space-y-3">
            <h2 className="text-xl font-bold text-slate-900">Payout history</h2>
            {withdrawals.length === 0 && <p className="text-sm text-slate-500">No payout requests yet.</p>}
            {withdrawals.map((payout) => (
              <div key={payout.id} className="flex items-start justify-between gap-3 border-t border-slate-100 pt-3 text-sm">
                <div>
                  <p className="font-semibold text-slate-800">{payout.status}</p>
                  <p className="text-xs text-slate-500">{payout.method} · {date(payout.createdAt)}</p>
                  {payout.failureReason && <p className="mt-1 text-xs text-red-700">{payout.failureReason}</p>}
                </div>
                <p className="font-mono font-semibold text-slate-800">{inr(payout.amount)}</p>
              </div>
            ))}
          </section>
        </div>
      </div>
    </div>
  );
}

function JobFinancialRow({ job }: { job: LenderDashboardJob }) {
  return (
    <div className="rounded-xl border border-slate-200 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-semibold text-slate-900">{job.description}</p>
          <p className="mt-1 text-xs text-slate-500">{job.status} · {job.estimatedMinutes} min · {date(job.queuedAt)}</p>
        </div>
        <p className="font-semibold text-emerald-700">{inr(job.lenderShare)} lender share</p>
      </div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
        <span>Job total: {inr(job.grossAmount)}</span>
        <span>Platform fee: {inr(job.platformFee)}</span>
      </div>
      {job.errorReason && <p className="mt-2 text-xs text-red-700">{job.errorReason}</p>}
    </div>
  );
}
