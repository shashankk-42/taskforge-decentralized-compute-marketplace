"use client";

import Link from "next/link";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { loginAsDemoBorrower, loginUser } from "@/lib/api";
import { setToken, getToken, getUser } from "@/lib/auth-store";

type LoginRole = "BORROWER" | "LENDER" | "ADMIN";

export function LoginClient({ role, lenderId }: { role: LoginRole; lenderId?: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isLender = role === "LENDER";
  const isAdmin = role === "ADMIN";
  const isBorrower = role === "BORROWER";
  const borrowerDestination = (lenderId
    ? `/borrower?lenderId=${encodeURIComponent(lenderId)}`
    : "/borrower") as Route;
  const destination = isLender ? "/lender/pending-jobs" : isAdmin ? "/admin" : borrowerDestination;

  useEffect(() => {
    if (getToken() && getUser()?.role === role) router.replace(destination);
  }, [destination, role, router]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const result = await loginUser(email, password, role);
      setToken(result.user);
      router.replace(destination);
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : "Sign-in failed");
    } finally {
      setLoading(false);
    }
  }

  async function useDemoBorrower() {
    setLoading(true);
    setError(null);
    try {
      const result = await loginAsDemoBorrower();
      setToken(result.user);
      router.replace(borrowerDestination);
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : "Demo sign-in failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto max-w-lg space-y-5">
      <form onSubmit={submit} className="tf-card space-y-5">
        <div>
          <h2 className="font-display text-2xl text-accent">
            {isLender ? "Lender sign in" : isAdmin ? "Admin sign in" : "Borrower sign in"}
          </h2>
          <p className="mt-2 text-sm text-slate-600">
            {isLender
              ? "Use the same email and password you used with taskforge register on this laptop."
              : isAdmin
                ? "Admin accounts must be provisioned by a trusted operator."
                : "Sign in to submit and track your training jobs."}
          </p>
        </div>

        <label className="block text-sm">
          <span className="font-medium text-slate-700">Email</span>
          <input
            required
            type="email"
            autoComplete="username"
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </label>

        <label className="block text-sm">
          <span className="font-medium text-slate-700">Password</span>
          <input
            required
            type="password"
            autoComplete="current-password"
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>

        {error && (
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={loading}
          className="btn-primary w-full py-3 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? "Signing in…" : isLender ? "Sign in as lender" : isAdmin ? "Sign in as admin" : "Sign in as borrower"}
        </button>
      </form>

        {isBorrower && process.env.NODE_ENV !== "production" && (
        <div className="tf-card space-y-3">
          <p className="text-sm text-slate-600">
            For local testing, the seeded demo borrower has ₹5,000 in credits.
          </p>
          <button
            type="button"
            onClick={useDemoBorrower}
            disabled={loading}
            className="btn-secondary w-full py-2 disabled:opacity-60"
          >
            {loading ? "Signing in…" : "Use demo borrower"}
          </button>
        </div>
      )}

      <p className="text-center text-sm text-slate-600">
        {isLender ? "Need to register this laptop? " : isAdmin ? "TaskForge operator console. " : "Want to lend a GPU? "}
        <Link
          href={isLender ? "/lender" : isAdmin ? "/" : "/login/lender"}
          className="font-semibold text-accent underline"
        >
          {isLender ? "See lender setup" : isAdmin ? "Home" : "Lender sign in"}
        </Link>
      </p>
    </div>
  );
}
