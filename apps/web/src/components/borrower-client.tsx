"use client";


import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { API_BASE, fetchMarketplace, fetchJobs, submitJob, downloadJobResults, loginAsDemoBorrower, logoutUser, type MarketplaceLender, type Job } from "@/lib/api";
import { AUTH_EXPIRED_EVENT, getToken, getUser, setToken, clearToken } from "@/lib/auth-store";

const STATUS_COLORS: Record<string, string> = {
  QUEUED: "bg-yellow-100 text-yellow-800 border-yellow-200",
  ASSIGNED: "bg-blue-100 text-blue-800 border-blue-200",
  RUNNING: "bg-teal-100 text-teal-800 border-teal-200",
  COMPLETED: "bg-emerald-100 text-emerald-800 border-emerald-200",
  FAILED: "bg-red-100 text-red-800 border-red-200",
  CANCELLED: "bg-slate-100 text-slate-600 border-slate-200",
  REFUNDED: "bg-slate-100 text-slate-700 border-slate-200"
};

function StatusBadge({ status }: { status: string }) {
  const cls = STATUS_COLORS[status] || "bg-slate-100 text-slate-600 border-slate-200";
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${cls}`}>
      {status}
    </span>
  );
}

function fmt(v: string | number | null | undefined) {
  return v ? `₹${Number(v).toFixed(2)}` : "—";
}

function fmtDate(v: string | null | undefined) {
  if (!v) return "—";
  return new Date(v).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" });
}

// ─── Quick Dev Login Banner ────────────────────────────────────────────────────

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
          Click the button to instantly sign in as the demo borrower (₹5 000 pre-loaded).
        </p>
        {sessionError && <p role="alert" className="mt-1 text-sm text-red-600">{sessionError}</p>}
        {err && <p className="mt-1 text-sm text-red-600">{err}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Link
          href="/login/borrower"
          className="rounded-lg border border-amber-300 px-4 py-2 text-sm font-semibold text-amber-900"
        >
          Borrower login
        </Link>
        <button
          id="dev-login-btn"
          onClick={handleDevLogin}
          disabled={loading}
          className="btn-primary whitespace-nowrap py-2 text-sm disabled:opacity-60"
        >
          {loading ? "Signing in…" : "Demo login"}
        </button>
      </div>
    </div>
  );
}

// ─── New Job Form ──────────────────────────────────────────────────────────────

function NewJobForm({
  token,
  onSubmitted
}: {
  token: string;
  onSubmitted: () => void;
}) {
  const [lenders, setLenders] = useState<MarketplaceLender[]>([]);
  const [loadingLenders, setLoadingLenders] = useState(true);
  const [registeredLenderCount, setRegisteredLenderCount] = useState(0);
  const [offlineLenderCount, setOfflineLenderCount] = useState(0);
  const [lenderLoadError, setLenderLoadError] = useState<string | null>(null);
  const [selectedLender, setSelectedLender] = useState("");
  const [description, setDescription] = useState("");
  const [estimatedMinutes, setEstimatedMinutes] = useState(30);
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [preferredLenderId, setPreferredLenderId] = useState("");

  const refreshLenders = useCallback(async (showLoading = true) => {
    if (showLoading) setLoadingLenders(true);
    try {
      const data = await fetchMarketplace();
      const onlineLenders = data.lenders.filter((item) => item.status.toUpperCase() === "ONLINE");
      const requestedLender = new URLSearchParams(window.location.search).get("lenderId") || "";
      const preferred = onlineLenders.find((item) => item.id === requestedLender)
        || onlineLenders.find((item) => /asus|rog strix|4060/i.test(`${item.gpuModel} ${item.cpu}`))
        || onlineLenders[0];

      setRegisteredLenderCount(data.lenders.length);
      setOfflineLenderCount(data.lenders.length - onlineLenders.length);
      setLenders(onlineLenders);
      setLenderLoadError(null);
      setPreferredLenderId(preferred?.id || "");
      setSelectedLender((current) =>
        onlineLenders.some((item) => item.id === current) ? current : preferred?.id || ""
      );
    } catch (loadError) {
      setLenders([]);
      setSelectedLender("");
      setPreferredLenderId("");
      setLenderLoadError(loadError instanceof Error ? loadError.message : "Could not load GPU listings");
    } finally {
      setLoadingLenders(false);
    }
  }, []);

  useEffect(() => {
    void refreshLenders();
    const timer = setInterval(() => void refreshLenders(false), 5000);
    return () => clearInterval(timer);
  }, [refreshLenders]);

  const lender = lenders.find((l) => l.id === selectedLender);
  const estimatedCost = lender ? (Number(lender.pricePerMinute) * estimatedMinutes).toFixed(2) : null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!file) { setError("Please select a train.zip file"); return; }
    if (!description.trim() || description.trim().length < 10) {
      setError("Description must be at least 10 characters");
      return;
    }
    if (!selectedLender) {
      setError("Select an online GPU before submitting");
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append("trainFile", file);
      fd.append("description", description);
      fd.append("estimatedMinutes", String(estimatedMinutes));
      if (selectedLender) fd.append("lenderId", selectedLender);
      await submitJob(token, fd);
      setSuccess(true);
      setDescription("");
      setFile(null);
      setSelectedLender("");
      setEstimatedMinutes(30);
      if (fileRef.current) fileRef.current.value = "";
      setTimeout(() => { setSuccess(false); onSubmitted(); }, 1800);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Submit failed");
    } finally {
      setSubmitting(false);
    }
  }

  if (success) {
    return (
      <div className="tf-card flex flex-col items-center gap-3 py-10 text-center">
        <span className="text-5xl">✅</span>
        <p className="text-xl font-bold text-emerald-700">Job submitted!</p>
        <p className="text-slate-500">Refreshing your job list…</p>
      </div>
    );
  }

  return (
    <form id="new-job-form" onSubmit={handleSubmit} className="tf-card min-w-0 space-y-5">
      <div className="border-b border-slate-200 pb-4">
        <p className="text-xs font-bold uppercase tracking-[0.14em] text-accent">Configure compute</p>
        <h2 className="mt-2 text-xl font-bold text-slate-900">New training job</h2>
        <p className="mt-1 text-sm leading-6 text-slate-500">
          Choose an online GPU, upload your training archive, and review the estimate before submitting.
        </p>
      </div>

      {/* GPU picker */}
      <label className="block text-sm">
        <span className="font-medium text-slate-700">GPU Instance</span>
        {loadingLenders ? (
          <div className="mt-2 h-10 animate-pulse rounded-lg bg-slate-200" />
        ) : lenders.length === 0 ? (
          <div
            role={lenderLoadError ? "alert" : "status"}
            className={`mt-2 space-y-2 rounded-lg px-3 py-3 text-xs ${
              lenderLoadError ? "border border-red-200 bg-red-50 text-red-700" : "border border-amber-200 bg-amber-50 text-amber-900"
            }`}
          >
            {lenderLoadError ? (
              <>
                <p>Could not reach the GPU marketplace API at <code>{API_BASE}</code>.</p>
                <p>Check that the API is running, the phone can reach this address, and port 4000 is allowed on the private network.</p>
                <a className="inline-block font-semibold underline" href={`${API_BASE}/health`} target="_blank" rel="noreferrer">
                  Check API health
                </a>
              </>
            ) : registeredLenderCount === 0 ? (
              <>
                <p>No GPU lenders are registered yet.</p>
                <p>Register the lender PC with <code>taskforge register</code>, then start its agent with <code>taskforge start</code>.</p>
              </>
            ) : (
              <>
                <p>
                  {registeredLenderCount} GPU listing{registeredLenderCount === 1 ? "" : "s"} found, but none are online
                  {offlineLenderCount > 0 ? ` (${offlineLenderCount} offline)` : ""}.
                </p>
                <p>Run <code>taskforge start</code> on the lender PC and keep it running. Listings refresh automatically every 5 seconds.</p>
              </>
            )}
            <button
              type="button"
              onClick={() => void refreshLenders()}
              className="font-semibold underline"
            >
              Check again
            </button>
          </div>
        ) : (
          <select
            id="gpu-select"
            className="mt-1 block w-full min-w-0 max-w-full rounded-lg border border-slate-300 bg-white px-3 py-2 focus:outline-none focus:ring-2 focus:ring-accent"
            value={selectedLender}
            onChange={(e) => setSelectedLender(e.target.value)}
          >
            {lenders.map((l) => (
              <option key={l.id} value={l.id}>
                {l.gpuModel} · {l.vramGb} GB VRAM · ₹{Number(l.pricePerMinute).toFixed(2)}/min · ⭐ {Number(l.rating).toFixed(1)}
              </option>
            ))}
          </select>
        )}
      </label>
      {preferredLenderId && selectedLender === preferredLenderId && (
        <p className="-mt-4 text-xs text-emerald-700">
          Selected by default: {lender?.gpuModel}
        </p>
      )}
      {/* Cost estimate */}
      {lender && (
        <div className="flex items-center gap-3 rounded-xl border border-teal-100 bg-teal-50 px-4 py-3 text-sm">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Estimated cost</p>
            <p className="mt-1 font-semibold text-slate-800">
              <span className="text-accent">₹{estimatedCost}</span>
            </p>
            <p className="text-slate-500">
              {estimatedMinutes} min × ₹{Number(lender.pricePerMinute).toFixed(2)}/min
            </p>
          </div>
        </div>
      )}

      {/* Description */}
      <label className="block text-sm">
        <span className="font-medium text-slate-700">
          Job description <span className="text-slate-400 font-normal">(min 10 chars)</span>
        </span>
        <textarea
          id="job-description"
          required
          minLength={10}
          maxLength={2000}
          rows={3}
          placeholder="Fine-tune BERT on custom dataset, ~30 min…"
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 focus:outline-none focus:ring-2 focus:ring-accent"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>

      {/* Estimated minutes */}
      <label className="block text-sm">
        <span className="font-medium text-slate-700">
          Estimated duration: <strong>{estimatedMinutes} min</strong>
        </span>
        <input
          id="estimated-minutes"
          type="range"
          min={1}
          max={720}
          step={5}
          className="mt-2 w-full accent-cyan-500"
          value={estimatedMinutes}
          onChange={(e) => setEstimatedMinutes(Number(e.target.value))}
        />
        <div className="mt-1 flex justify-between text-xs text-slate-400">
          <span>1 min</span>
          <span>12 hrs</span>
        </div>
      </label>

      {/* File upload */}
      <div className="block text-sm">
        <label htmlFor="train-file" className="font-medium text-slate-700">Training archive (train.zip)</label>
        <input
          ref={fileRef}
          id="train-file"
          type="file"
          accept=".zip"
          aria-hidden="true"
          tabIndex={-1}
          className="hidden"
          onChange={(e) => setFile(e.target.files?.[0] || null)}
        />
        <button
          type="button"
          aria-controls="train-file"
          onClick={() => fileRef.current?.click()}
          className="dashboard-upload mt-2 flex w-full flex-col items-center justify-center gap-2 rounded-xl px-4 py-6 text-center transition"
        >
          {file ? (
            <>
              <span className="font-semibold text-slate-800">{file.name}</span>
              <span className="text-xs text-slate-500">{(file.size / 1024 / 1024).toFixed(1)} MB · Click to replace</span>
            </>
          ) : (
            <>
              <span className="font-semibold text-slate-700">Choose training archive</span>
              <span className="text-xs text-slate-500">ZIP file · Maximum 500 MB</span>
            </>
          )}
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      <button
        id="submit-job-btn"
        type="submit"
        disabled={submitting || loadingLenders || !selectedLender}
        className="btn-primary w-full py-3 text-base disabled:cursor-not-allowed disabled:opacity-60"
      >
        {submitting ? "Submitting…" : !selectedLender ? "Waiting for an online GPU" : "Submit job"}
      </button>
    </form>
  );
}

// ─── Job History ───────────────────────────────────────────────────────────────

function JobHistory({ token, refresh }: { token: string; refresh: number }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloadingJobId, setDownloadingJobId] = useState<string | null>(null);
  const [completionNotice, setCompletionNotice] = useState<string | null>(null);
  const previousStatuses = useRef(new Map<string, string>());

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const data = await fetchJobs(token);
      const completedJob = data.jobs.find((job) => {
        if (job.status !== "COMPLETED") return false;
        const previousStatus = previousStatuses.current.get(job.id);
        const completedRecently =
          previousStatus === undefined &&
          job.completedAt &&
          Date.now() - new Date(job.completedAt).getTime() < 5 * 60 * 1000;
        return (previousStatus !== undefined && previousStatus !== "COMPLETED") || completedRecently;
      });
      if (completedJob) setCompletionNotice(completedJob.description);
      previousStatuses.current.clear();
      for (const job of data.jobs) previousStatuses.current.set(job.id, job.status);
      setJobs(data.jobs);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load jobs");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { load(); }, [load, refresh]);

  useEffect(() => {
    if (!jobs.some((job) => ["QUEUED", "ASSIGNED", "RUNNING"].includes(job.status))) return;
    const timer = setInterval(() => load(true), 2000);
    return () => clearInterval(timer);
  }, [jobs, load]);

  async function downloadResults(jobId: string) {
    setDownloadingJobId(jobId);
    setError(null);
    try {
      await downloadJobResults(token, jobId);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not download results");
    } finally {
      setDownloadingJobId(null);
    }
  }

  return (
    <div className="tf-card space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-slate-500">Activity</p>
          <h2 className="mt-1 text-xl font-bold text-slate-900">Your jobs</h2>
        </div>
        <button
          id="refresh-jobs-btn"
          onClick={() => load()}
          className="rounded-lg border border-slate-300 px-3 py-1 text-sm text-slate-600 transition hover:bg-slate-100"
        >
          ↻ Refresh
        </button>
      </div>

      {completionNotice && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800"
        >
          <p>
            <strong>Training complete.</strong> Results for “{completionNotice}” are ready to download below.
          </p>
          <button
            type="button"
            onClick={() => setCompletionNotice(null)}
            className="font-semibold underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {loading && (
        <div className="space-y-3">
          {[1, 2].map((i) => (
            <div key={i} className="h-20 animate-pulse rounded-xl bg-slate-100" />
          ))}
        </div>
      )}

      {error && !loading && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      {!loading && !error && jobs.length === 0 && (
        <div className="rounded-xl bg-slate-50 px-4 py-10 text-center text-slate-500">
          <p className="text-3xl">📋</p>
          <p className="mt-2">No jobs yet. Submit your first training job!</p>
        </div>
      )}

      {!loading && jobs.length > 0 && (
        <div className="space-y-3">
          {jobs.map((job) => (
            <div
              key={job.id}
              className="rounded-xl border border-slate-200 bg-white p-4 transition hover:border-accent hover:shadow-md"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex-1 min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-800">{job.description}</p>
                  <p className="mt-0.5 text-xs text-slate-400">
                    ID: <code>{job.id.slice(0, 12)}…</code> · Queued {fmtDate(job.queuedAt)}
                  </p>
                </div>
                <StatusBadge status={job.status} />
              </div>
              <div className="mt-3 flex flex-wrap gap-4 text-xs text-slate-600">
                <span>⏱ {job.estimatedMinutes} min est.</span>
                <span>
                  💰 {fmt(job.totalCredits)} {job.escrowStatus === "LOCKED" ? "locked" : job.escrowStatus === "RELEASED" ? "paid" : "refunded"}
                </span>
                <span>📁 {job.escrowStatus}</span>
                {job.lender?.gpuModel && <span>🖥 GPU: {job.lender.gpuModel}</span>}
                {job.lenderId && !job.lender?.gpuModel && <span>🖥 Assigned GPU: {job.lenderId.slice(0, 12)}…</span>}
                {job.completedAt && <span>✅ Done {fmtDate(job.completedAt)}</span>}
                {job.failedAt && <span>❌ Failed {fmtDate(job.failedAt)}</span>}
                {job.errorReason && (
                  <span className="text-red-500">⚠ {job.errorReason}</span>
                )}
              </div>
              {job.status === "COMPLETED" && (
                <button
                  type="button"
                  disabled={downloadingJobId === job.id}
                  onClick={() => downloadResults(job.id)}
                  className="mt-3 rounded-lg border border-slate-300 px-3 py-1 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                >
                  {downloadingJobId === job.id ? "Downloading…" : "Download results"}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Main Export ───────────────────────────────────────────────────────────────

export function BorrowerClient() {
  const [token, setTokenState] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [logoutError, setLogoutError] = useState<string | null>(null);

  useEffect(() => {
    const onAuthExpired = () => setTokenState(null);
    window.addEventListener(AUTH_EXPIRED_EVENT, onAuthExpired);
    setTokenState(getToken());
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, onAuthExpired);
  }, []);

  function handleLogin() {
    setLogoutError(null);
    setTokenState(getToken());
  }

  async function handleLogout() {
    clearToken();
    setTokenState(null);
    setLogoutError(null);
    try {
      await logoutUser();
    } catch (logoutFailure) {
      setLogoutError(logoutFailure instanceof Error ? logoutFailure.message : "Sign out failed");
    }
  }

  if (!token) {
    return <DevLoginBanner onLogin={handleLogin} sessionError={logoutError} />;
  }

  return (
    <div className="space-y-6">
      {/* Signed-in pill */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-teal-200 bg-teal-50 px-5 py-3">
        <p className="text-sm text-teal-900">
          Signed in as <strong>{getUser()?.email}</strong>
        </p>
        <button
          id="signout-btn"
          onClick={handleLogout}
          className="text-xs font-semibold text-teal-800 underline hover:text-teal-950"
        >
          Sign out
        </button>
      </div>

      <a href="/wallet" className="inline-flex w-full items-center justify-center rounded-xl border border-teal-700 px-5 py-3 text-sm font-semibold text-teal-800 transition hover:bg-teal-50 sm:w-auto">
        Wallet &amp; credits <span aria-hidden="true" className="ml-2">→</span>
      </a>

      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
        <NewJobForm
          token={token}
          onSubmitted={() => setRefreshKey((k) => k + 1)}
        />
        <JobHistory token={token} refresh={refreshKey} />
      </div>
    </div>
  );
}
