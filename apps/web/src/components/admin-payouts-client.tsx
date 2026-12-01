"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { fetchAdminPayouts, settleAdminPayout, type PayoutRequest } from "@/lib/api";
import { AUTH_EXPIRED_EVENT, getToken, getUser } from "@/lib/auth-store";

function formatInr(value: number | string) {
  return `₹${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function AdminPayoutsClient() {
  const [token, setToken] = useState<string | null>(null);
  const [payouts, setPayouts] = useState<PayoutRequest[]>([]);
  const [status, setStatus] = useState("QUEUED");
  const [loading, setLoading] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [references, setReferences] = useState<Record<string, string>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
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
      const data = await fetchAdminPayouts(token, status);
      setPayouts(data.withdrawals);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load payout queue");
    } finally {
      setLoading(false);
    }
  }, [status, token]);

  useEffect(() => { load(); }, [load]);

  async function settle(payout: PayoutRequest, action: "mark-paid" | "reject") {
    const activeToken = token;
    if (!activeToken) {
      setError("Sign in as an admin before updating payouts.");
      return;
    }
    setSavingId(payout.id);
    setError(null);
    setNotice(null);
    try {
      if (action === "mark-paid") {
        const payoutReference = references[payout.id]?.trim();
        if (!payoutReference) throw new Error("Enter the bank/UPI payout reference before marking it paid.");
        await settleAdminPayout(activeToken, payout.id, {
          action,
          payoutReference
        });
        setNotice("Payout marked as paid.");
      } else {
        const failureReason = reasons[payout.id]?.trim();
        if (!failureReason || failureReason.length < 3) throw new Error("Enter a reason of at least 3 characters to reject.");
        await settleAdminPayout(activeToken, payout.id, { action, failureReason });
        setNotice("Payout rejected and returned to the lender wallet.");
      }
      await load();
    } catch (settleError) {
      setError(settleError instanceof Error ? settleError.message : "Could not update payout");
    } finally {
      setSavingId(null);
    }
  }

  if (!token) {
    return (
      <div className="tf-card space-y-3">
        <p className="text-slate-700">Sign in with an admin account to view and settle payouts.</p>
        <Link href="/login/admin" className="btn-primary inline-block py-2">Admin sign in</Link>
      </div>
    );
  }

  if (getUser()?.role !== "ADMIN") {
    return (
      <div role="alert" className="tf-card border-red-200 bg-red-50 text-red-800">
        This session is not an admin account. <Link href="/login/admin" className="font-semibold underline">Sign in as admin</Link>.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="tf-card flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm text-slate-500">Manual lender payouts</p>
          <h2 className="mt-1 font-display text-2xl text-accent">Payout queue</h2>
        </div>
        <label className="text-sm text-slate-600">
          Status
          <select
            value={status}
            onChange={(event) => setStatus(event.target.value)}
            className="ml-2 rounded-lg border border-slate-300 bg-white px-3 py-2"
          >
            {["QUEUED", "PROCESSING", "PAID", "FAILED"].map((item) => <option key={item}>{item}</option>)}
          </select>
        </label>
      </div>

      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</p>}
      {notice && <p className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</p>}

      <div className="space-y-4">
        {loading && <div className="tf-card animate-pulse text-slate-500">Loading payout requests…</div>}
        {!loading && payouts.length === 0 && (
          <div className="tf-card text-center text-slate-500">No {status.toLowerCase()} payout requests.</div>
        )}
        {!loading && payouts.map((payout) => (
          <article key={payout.id} className="tf-card space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-semibold text-slate-900">{payout.user?.email || "Lender"}</p>
                <p className="mt-1 text-sm text-slate-500">{payout.method} · {payout.destination}</p>
                <p className="mt-1 text-xs text-slate-400">{new Date(payout.createdAt).toLocaleString("en-IN")}</p>
              </div>
              <div className="text-right">
                <p className="font-display text-2xl font-bold text-accent">{formatInr(payout.amount)}</p>
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{payout.status}</p>
              </div>
            </div>

            {payout.payoutReference && <p className="text-sm text-slate-600">Reference: {payout.payoutReference}</p>}
            {payout.failureReason && <p className="text-sm text-red-700">Reason: {payout.failureReason}</p>}

            {payout.status === "QUEUED" && (
              <div className="grid gap-3 border-t border-slate-100 pt-4 md:grid-cols-2">
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-slate-600" htmlFor={`reference-${payout.id}`}>Payout reference</label>
                  <input
                    id={`reference-${payout.id}`}
                    value={references[payout.id] || ""}
                    onChange={(event) => setReferences((current) => ({ ...current, [payout.id]: event.target.value }))}
                    placeholder="Bank/UPI transaction ID"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                  <button
                    disabled={savingId === payout.id}
                    onClick={() => settle(payout, "mark-paid")}
                    className="btn-primary w-full py-2 text-sm disabled:opacity-60"
                  >
                    Mark manually paid
                  </button>
                </div>
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-slate-600" htmlFor={`reason-${payout.id}`}>Rejection reason</label>
                  <input
                    id={`reason-${payout.id}`}
                    value={reasons[payout.id] || ""}
                    onChange={(event) => setReasons((current) => ({ ...current, [payout.id]: event.target.value }))}
                    placeholder="Explain why this payout cannot be made"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                  <button
                    disabled={savingId === payout.id}
                    onClick={() => settle(payout, "reject")}
                    className="w-full rounded-xl border border-red-200 px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60"
                  >
                    Reject and refund wallet
                  </button>
                </div>
              </div>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}
