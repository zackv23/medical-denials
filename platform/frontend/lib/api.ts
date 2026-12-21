export type Config = { clerk_publishable_key: string; clerk_frontend_api: string; auth: "clerk" | "token" | "none"; max_upload_mb: number };

let tokenGetter: (() => Promise<string | null>) | null = null;
export function setTokenGetter(fn: (() => Promise<string | null>) | null) {
  tokenGetter = fn;
}
export const TOKEN_KEY = "proclaim_access_token";

export async function getConfig(): Promise<Config> {
  const r = await fetch("/api/config", { cache: "no-store" });
  if (!r.ok) throw new Error("API unavailable");
  return r.json();
}

export async function api<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const t = tokenGetter ? await tokenGetter() : typeof window !== "undefined" ? localStorage.getItem(TOKEN_KEY) : null;
  if (t) headers.set("Authorization", `Bearer ${t}`);
  const r = await fetch(path, { ...init, headers, cache: "no-store" });
  if (r.status === 401 && typeof window !== "undefined") {
    const next = encodeURIComponent(location.pathname + location.search);
    location.href = `/login?next=${next}`;
    throw new Error("Sign in to continue.");
  }
  const body = r.headers.get("content-type")?.includes("json") ? await r.json() : await r.text();
  if (!r.ok) throw new Error(typeof body === "object" && body && "detail" in body ? String((body as { detail: unknown }).detail) : `Request failed (${r.status})`);
  return body as T;
}

export const usd = (n: number) => (n ?? 0).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
export const usd2 = (n: number) => (n ?? 0).toLocaleString("en-US", { style: "currency", currency: "USD" });
export const pct = (n: number) => `${Math.round((n ?? 0) * 100)}%`;
