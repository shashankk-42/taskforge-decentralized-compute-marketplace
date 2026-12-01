"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  acceptLenderJob,
  fetchLenderDashboard,
  type LenderAgentStatus,
  type LenderDashboardJob
} from "@/lib/api";
import { AUTH_EXPIRED_EVENT, getToken, getUser } from "@/lib/auth-store";

function formatTime(value: string) {
  return new Date(value).toLocaleString();
}

function formatHeartbeat(value: string | null) {
  if (!value) return "No heartbeat received yet";
  const elapsedSeconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (elapsedSeconds < 60) return `${elapsedSeconds}s ago`;
  return `${Math.floor(elapsedSeconds / 60)}m ago`;
}

function statusLabel(status: string) {
  const labels: Record<string, string> = {
    QUEUED: "Queued",
    ASSIGNED: "Pending acceptance",
    RUNNING: "Active",
    COMPLETED: "Completed",
    FAILED: "Failed",
    REFUNDED: "Refunded"
  };
  return labels[status] || status.replace(/_/g, " ");
}

function statusStyle(status: string) {
  const styles: Record<string, string> = {
    QUEUED: "bg-slate-100 text-slate-700",
    ASSIGNED: "bg-amber-100 text-amber-800",
    RUNNING: "bg-teal-100 text-teal-800",
    COMPLETED: "bg-emerald-100 text-emerald-800",
    FAILED: "bg-rose-100 text-rose-800",
    REFUNDED: "bg-slate-200 text-slate-700"
  };
  return styles[status] || "bg-slate-100 text-slate-700";
}

function JobCard({
  job,
  accepting,
  agentConnected,
  onAccept
}: {
  job: LenderDashboardJob;
  accepting: boolean;
  agentConnected: boolean;
  onAccept: (job: LenderDashboardJob) => void;
}) {
  const status = job.status.toUpperCase();
  const detail = status === "QUEUED"
    ? "Waiting for the dispatcher to assign this job."
    : status === "ASSIGNED"
      ? "Review and accept this job to let the lender agent start it."
      : status === "RUNNING"
        ? agentConnected
          ? "Accepted; the connected lender agent will run it in Docker."
          : "Accepted; waiting for a lender agent heartbeat."
        : status === "COMPLETED"
          ? "Training finished and results were uploaded."
          : job.errorReason || (status === "REFUNDED" ? "Escrow was refunded." : "");
  const earnedShare = status === "COMPLETED" ? job.lenderShare : 0;
  const estimatedShare = ["ASSIGNED", "RUNNING"].includes(status) ? job.lenderShare : 0;

  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="break-words text-base font-semibold text-slate-900">{job.description}</h3>
          <p className="mt-1 text-xs text-slate-500">
            Submitted {formatTime(job.queuedAt)} · Job <code>{job.id.slice(0, 12)}…</code>
          </p>
        </div>
        <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${statusStyle(status)}`}>
          {statusLabel(status)}
        </span>
      </div>

      <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm text-slate-600">
        <span>Estimate: {job.estimatedMinutes} min</span>
        <span>Escrow: ₹{Number(job.totalCredits).toFixed(2)}</span>
        <span>
          {status === "COMPLETED"
            ? `Lender earnings: ₹${earnedShare.toFixed(2)}`
            : estimatedShare > 0
              ? `Est. lender share: ₹${estimatedShare.toFixed(2)}`
              : status === "FAILED" || status === "REFUNDED"
                ? "No lender earnings (refunded)"
                : "Lender share: —"}
        </span>
        {["ASSIGNED", "RUNNING", "COMPLETED"].includes(status) && (
          <span>Platform fee: ₹{job.platformFee.toFixed(2)}</span>
        )}
        {job.startedAt && <span>Started: {formatTime(job.startedAt)}</span>}
        {job.completedAt && <span>Finished: {formatTime(job.completedAt)}</span>}
      </div>

      {detail && (
        <p className={`mt-3 text-sm ${status === "FAILED" ? "break-words text-rose-700" : "text-slate-600"}`}>
          {detail}
        </p>
      )}

      {status === "ASSIGNED" && (
        <button
          type="button"
          onClick={() => onAccept(job)}
          disabled={accepting}
          className="mt-4 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {accepting ? "Accepting…" : "Accept job"}
        </button>
      )}
    </article>
  );
}

export function PendingJobsClient() {
  const router = useRouter();
  const [token, setTokenState] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [jobs, setJobs] = useState<LenderDashboardJob[]>([]);
  const [agent, setAgent] = useState<LenderAgentStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [acceptingJobId, setAcceptingJobId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const loadDashboard = useCallback(async (silent = false) => {
    if (!token) return;
    if (!silent) setLoading(true);
    try {
      const result = await fetchLenderDashboard(token);
      setJobs(result.jobs);
      setAgent(result.agent);
      setLastUpdated(new Date());
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load lender dashboard");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    const storedToken = getToken();
    const user = getUser();
    if (!storedToken || user?.role !== "LENDER") {
      router.replace("/login/lender");
      return;
    }
    setEmail(user.email);
    setTokenState(storedToken);
  }, [router]);

  useEffect(() => {
    const onAuthExpired = () => {
      setTokenState(null);
      setJobs([]);
      setAgent(null);
      router.replace("/login/lender");
    };
    window.addEventListener(AUTH_EXPIRED_EVENT, onAuthExpired);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, onAuthExpired);
  }, [router]);

  useEffect(() => {
    if (!token) return;
    void loadDashboard();
    const timer = setInterval(() => void loadDashboard(true), 5000);
    return () => clearInterval(timer);
  }, [loadDashboard, token]);

  async function acceptJob(job: LenderDashboardJob) {
    if (!token) return;
    setAcceptingJobId(job.id);
    setError(null);
    setNotice(null);
    try {
      await acceptLenderJob(token, job.id);
      setNotice(`Accepted "${job.description}". The lender agent will start its Docker container in the background.`);
      await loadDashboard(true);
    } catch (acceptError) {
      setError(acceptError instanceof Error ? acceptError.message : "Could not accept this job");
      await loadDashboard(true);
    } finally {
      setAcceptingJobId(null);
    }
  }

  const groupedJobs = useMemo(() => {
    const pending = jobs.filter((job) => ["QUEUED", "ASSIGNED"].includes(job.status.toUpperCase()));
    const active = jobs.filter((job) => job.status.toUpperCase() === "RUNNING");
    const history = jobs.filter((job) => !["QUEUED", "ASSIGNED", "RUNNING"].includes(job.status.toUpperCase()));
    return { pending, active, history };
  }, [jobs]);
  const agentConnected = agent?.connected ?? false;
  const agentChecking = loading && agent === null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">Lender workspace</p>
          <p className="mt-1 text-sm text-slate-700">
            Signed in as <strong className="text-slate-950">{email || "lender"}</strong>
          </p>
        </div>
        <div className="flex items-center gap-4">
          <span className="text-xs text-slate-500">
            {lastUpdated ? `Updated ${lastUpdated.toLocaleTimeString()}` : "Refreshing every 5 seconds"}
          </span>
          <button
            type="button"
            onClick={() => void loadDashboard()}
            disabled={loading}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 transition hover:border-teal-600 hover:text-teal-800 disabled:opacity-50"
          >
            Refresh
          </button>
          <Link href="/lender" className="text-sm font-semibold text-teal-800 underline underline-offset-4">
            Finances
          </Link>
        </div>
      </div>

      <section
        aria-live="polite"
        className={`flex flex-col gap-3 rounded-2xl border p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between ${
          agentConnected
            ? "border-emerald-200 bg-emerald-50"
            : agentChecking
              ? "border-slate-200 bg-slate-50"
              : "border-amber-200 bg-amber-50"
        }`}
      >
        <div className="flex items-start gap-3">
          <span
            className={`mt-1 h-3 w-3 shrink-0 rounded-full ${
              agentConnected ? "animate-pulse bg-emerald-500" : agentChecking ? "bg-slate-400" : "bg-amber-500"
            }`}
            aria-hidden="true"
          />
          <div>
            <h2 className={`font-semibold ${
              agentConnected ? "text-emerald-900" : agentChecking ? "text-slate-800" : "text-amber-900"
            }`}>
              {agentChecking
                ? "Checking for TaskForge agent…"
                : agentConnected
                  ? "TaskForge agent detected"
                  : "No active TaskForge heartbeat"}
            </h2>
            <p className={`mt-1 text-sm ${
              agentConnected ? "text-emerald-800" : agentChecking ? "text-slate-600" : "text-amber-800"
            }`}>
              {agentChecking
                ? "Checking for a recent CLI heartbeat."
                : agentConnected
                  ? `At least one lender agent checked in ${formatHeartbeat(agent?.lastHeartbeatAt ?? null)}${agent?.status === "BUSY" ? " and is processing work" : " and is ready for jobs"}.`
                  : "Run taskforge start on the lender PC. The dashboard checks for a heartbeat every 5 seconds."}
            </p>
            <p className="mt-1 text-xs text-slate-600">
              Agent presence is based on a recent CLI heartbeat (valid for up to 90 seconds), not direct process inspection.
            </p>
          </div>
        </div>
        <span className={`self-start rounded-full px-3 py-1 text-xs font-bold sm:self-center ${
          agentConnected ? "bg-emerald-100 text-emerald-800" : agentChecking ? "bg-slate-200 text-slate-700" : "bg-amber-100 text-amber-800"
        }`}>
          {agentChecking ? "CHECKING" : agentConnected ? "CONNECTED" : "OFFLINE"}
        </span>
      </section>

      {notice && (
        <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </p>
      )}

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: "Total jobs", value: jobs.length, tone: "text-slate-900" },
          { label: "Pending", value: groupedJobs.pending.length, tone: "text-amber-700" },
          { label: "Active", value: groupedJobs.active.length, tone: "text-teal-800" },
          { label: "Completed", value: jobs.filter((job) => job.status.toUpperCase() === "COMPLETED").length, tone: "text-emerald-700" }
        ].map((stat) => (
          <div key={stat.label} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-sm font-medium text-slate-500">{stat.label}</p>
            <p className={`mt-2 text-3xl font-bold ${stat.tone}`}>{stat.value}</p>
          </div>
        ))}
      </section>

      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white py-12 text-center text-slate-500">
          Loading lender dashboard…
        </div>
      ) : (
        <div className="space-y-6">
          {[
            {
              title: "Pending jobs",
              subtitle: "Queued jobs and jobs awaiting your acceptance.",
              entries: groupedJobs.pending,
              empty: "No pending jobs. New assignments will appear here."
            },
            {
              title: "Active jobs",
              subtitle: "Accepted jobs currently marked active; check the agent heartbeat above for executor presence.",
              entries: groupedJobs.active,
              empty: "No active jobs right now."
            },
            {
              title: "Job history",
              subtitle: "Completed and past jobs assigned to this lender.",
              entries: groupedJobs.history,
              empty: "Completed or failed jobs will appear here."
            }
          ].map((section) => (
            <section key={section.title} className="space-y-3">
              <div className="flex items-end justify-between gap-3">
                <div>
                  <h2 className="text-xl font-bold text-slate-900">{section.title}</h2>
                  <p className="mt-1 text-sm text-slate-500">{section.subtitle}</p>
                </div>
                <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">
                  {section.entries.length}
                </span>
              </div>
              {section.entries.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-5 py-8 text-center text-sm text-slate-500">
                  {section.empty}
                </div>
              ) : (
                <div className="space-y-3">
                  {section.entries.map((job) => (
                    <JobCard
                      key={job.id}
                      job={job}
                      accepting={acceptingJobId === job.id}
                      agentConnected={agent?.connected ?? false}
                      onAccept={(selectedJob) => void acceptJob(selectedJob)}
                    />
                  ))}
                </div>
              )}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
