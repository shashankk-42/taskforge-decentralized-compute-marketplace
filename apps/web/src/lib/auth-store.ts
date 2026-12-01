"use client";

/** Stores display identity only; session credentials stay in HttpOnly cookies. */

const KEY = "tf_cookie_session";
const LEGACY_KEY = "tf_access_token";
const USER_KEY = "tf_user";
export const AUTH_EXPIRED_EVENT = "taskforge:auth-expired";

export type StoredUser = { id: string; email: string; role: string };

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(KEY) === "1" ? "cookie-session" : null;
}

export function setToken(user: StoredUser) {
  localStorage.removeItem(LEGACY_KEY);
  localStorage.setItem(KEY, "1");
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearToken() {
  localStorage.removeItem(LEGACY_KEY);
  localStorage.removeItem(KEY);
  localStorage.removeItem(USER_KEY);
}

export function notifyAuthExpired() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
}

export function getUser(): StoredUser | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as StoredUser) : null;
  } catch {
    return null;
  }
}
