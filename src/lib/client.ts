"use client";

export class ApiError extends Error {
  constructor(public code: string, message: string, public status: number) {
    super(message);
  }
}

const SESS = "ss-admin-session:";
export const getAdminSession = (token: string): string | null => {
  try { return localStorage.getItem(SESS + token); } catch { return null; }
};
export const setAdminSession = (token: string, session: string) => {
  try { localStorage.setItem(SESS + token, session); } catch {}
};

export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  let res: Response;
  const m = /^\/api\/admin\/([^/?]+)/.exec(path);
  const sess = m ? getAdminSession(m[1]) : null;
  try {
    res = await fetch(path, {
      method: init?.method ?? (init?.body !== undefined ? "POST" : "GET"),
      headers: {
        ...(init?.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(sess ? { "x-admin-session": sess } : {}),
      },
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
    });
  } catch {
    throw new ApiError("network", "Can't reach the server. Check your connection and try again.", 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? "error", data.message ?? "Something went wrong.", res.status);
  return data as T;
}

export const inr = (n: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);

export function formatDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso + "T00:00:00");
  return d.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

// ---- links remembered on this device (replaces "retrieve my groups" without accounts) ----

export interface SavedLink {
  kind: "admin" | "me";
  token: string;
  groupName: string;
  personName?: string;
  savedAt: number;
}

const KEY = "giftdraw:links";

export function savedLinks(): SavedLink[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]");
  } catch {
    return [];
  }
}

export function saveLink(link: Omit<SavedLink, "savedAt">) {
  const all = savedLinks().filter((l) => l.token !== link.token);
  all.unshift({ ...link, savedAt: Date.now() });
  localStorage.setItem(KEY, JSON.stringify(all.slice(0, 50)));
}

export function forgetLink(token: string) {
  localStorage.setItem(KEY, JSON.stringify(savedLinks().filter((l) => l.token !== token)));
}

export const absoluteUrl = (path: string) => (typeof window === "undefined" ? path : window.location.origin + path);
export const whatsappUrl = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;
