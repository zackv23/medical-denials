// Clerk session-token verification for Cloudflare Workers (no SDK; Web Crypto only).
// Clerk session tokens are RS256 JWTs. We verify them against the instance JWKS, which
// is served by the instance's Frontend API (derived from the publishable key), or against
// CLERK_JWT_KEY (the PEM "JWT public key" from the Clerk dashboard) for networkless checks.
import type { Env } from "./lib";

export type ClerkClaims = { sub: string; sid?: string; iss: string; exp: number; nbf?: number; iat?: number; azp?: string; [k: string]: unknown };

const b64urlToBytes = (s: string) => {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(b, (ch) => ch.charCodeAt(0));
};
const decodePart = (s: string) => JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));

/** "pk_test_<base64(frontend-api-host$)>" -> "https://<frontend-api-host>" */
export function frontendApiFromPublishableKey(pk: string | undefined): string | null {
  const m = /^pk_(test|live)_(.+)$/.exec(pk ?? "");
  if (!m) return null;
  try {
    const host = atob(m[2]).replace(/\$$/, "");
    return /^[a-z0-9.-]+$/i.test(host) ? `https://${host}` : null;
  } catch { return null; }
}

const ALG = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } as const;
let jwksCache: { url: string; at: number; keys: Map<string, CryptoKey> } | null = null;

async function keyFromPem(pem: string) {
  const der = b64urlToBytes(pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""));
  return crypto.subtle.importKey("spki", der, ALG, false, ["verify"]);
}

async function jwksKey(url: string, kid: string, fetcher: typeof fetch): Promise<CryptoKey | null> {
  const fresh = jwksCache && jwksCache.url === url && Date.now() - jwksCache.at < 3600_000;
  if (!fresh || !jwksCache!.keys.has(kid)) {
    const r = await fetcher(url);
    if (!r.ok) throw new Error(`JWKS fetch failed: ${r.status}`);
    const { keys } = (await r.json()) as { keys: (JsonWebKey & { kid: string })[] };
    const map = new Map<string, CryptoKey>();
    for (const k of keys ?? []) if (k.kty === "RSA") map.set(k.kid, await crypto.subtle.importKey("jwk", k, ALG, false, ["verify"]));
    jwksCache = { url, at: Date.now(), keys: map };
  }
  return jwksCache!.keys.get(kid) ?? null;
}

/** Allowed `azp` values: CLERK_AUTHORIZED_PARTIES (comma-separated origins) plus the request's own origin. */
function authorizedParties(env: Env, requestOrigin: string) {
  return new Set([requestOrigin, ...(env.CLERK_AUTHORIZED_PARTIES ?? "").split(",").map((s) => s.trim()).filter(Boolean)]);
}

/**
 * Verify a Clerk session token. Returns its claims, or null if Clerk is not configured or the
 * token is invalid/expired. Never throws for a bad token.
 */
export async function verifyClerkToken(env: Env, token: string, requestOrigin: string, fetcher: typeof fetch = fetch): Promise<ClerkClaims | null> {
  const fapi = frontendApiFromPublishableKey(env.CLERK_PUBLISHABLE_KEY);
  if (!fapi && !env.CLERK_JWT_KEY) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const header = decodePart(parts[0]);
    if (header.alg !== "RS256") return null;
    const key = env.CLERK_JWT_KEY ? await keyFromPem(env.CLERK_JWT_KEY) : await jwksKey(`${fapi}/.well-known/jwks.json`, String(header.kid), fetcher);
    if (!key) return null;
    const ok = await crypto.subtle.verify(ALG, key, b64urlToBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
    if (!ok) return null;
    const c = decodePart(parts[1]) as ClerkClaims;
    const now = Math.floor(Date.now() / 1000), skew = 5;
    if (typeof c.sub !== "string" || !c.sub) return null;
    if (typeof c.exp !== "number" || c.exp < now - skew) return null;
    if (typeof c.nbf === "number" && c.nbf > now + skew) return null;
    if (fapi && c.iss !== fapi) return null;
    if (c.azp && !authorizedParties(env, requestOrigin).has(c.azp)) return null;
    return c;
  } catch (e) {
    console.error("clerk verify", e);
    return null;
  }
}

/** Fetch a Clerk user's primary email and name from the Backend API (needs CLERK_SECRET_KEY). */
export async function clerkUserProfile(env: Env, userId: string, fetcher: typeof fetch = fetch) {
  if (!env.CLERK_SECRET_KEY) return null;
  const r = await fetcher(`https://api.clerk.com/v1/users/${encodeURIComponent(userId)}`, { headers: { authorization: `Bearer ${env.CLERK_SECRET_KEY}` } });
  if (!r.ok) return null;
  const u = (await r.json()) as any;
  const primary = (u.email_addresses ?? []).find((e: any) => e.id === u.primary_email_address_id) ?? u.email_addresses?.[0];
  return { email: String(primary?.email_address ?? "").toLowerCase(), name: [u.first_name, u.last_name].filter(Boolean).join(" ") };
}
