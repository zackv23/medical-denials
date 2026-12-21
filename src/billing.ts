// Stripe billing: usage-based subscription that mirrors feesAndCredit() in lib.ts.
//   - Meter "proclaim_preauth_denied_cents": denied cents on pre-auth denials (CARC 15/197/198),
//     priced at 0.03 cents per unit  => 3% of denied pre-auth claims.
//   - Meter "proclaim_other_denied_cents":   denied cents on all other denials,
//     priced at 0.333333333333 cents per unit => 1/3 of other denied claims.
//   - Sign-up bonus is applied once as a Stripe customer-balance credit, which Stripe draws
//     down against invoices (credit = fees, capped at the bonus tier).
// No Stripe SDK: plain fetch + Web Crypto for webhook signatures.
import type { Env } from "./lib";
import { PREAUTH_CARCS, hex } from "./lib";

export const METER_EVENT_PREAUTH = "proclaim_preauth_denied_cents";
export const METER_EVENT_OTHER = "proclaim_other_denied_cents";
const ACTIVE = new Set(["active", "trialing", "past_due"]);

export const stripeConfigured = (env: Env) => !!(env.STRIPE_SECRET_KEY && env.STRIPE_PRICE_PREAUTH && env.STRIPE_PRICE_OTHER);
export const billingRequired = (env: Env) => env.BILLING_REQUIRED === "true" && stripeConfigured(env);

/** application/x-www-form-urlencoded with Stripe's bracket syntax for nested objects/arrays. */
export function formEncode(obj: Record<string, unknown>, prefix = ""): string {
  const out: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) v.forEach((item, i) => out.push(typeof item === "object" ? formEncode(item as any, `${key}[${i}]`) : `${encodeURIComponent(`${key}[${i}]`)}=${encodeURIComponent(String(item))}`));
    else if (typeof v === "object") out.push(formEncode(v as any, key));
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
  }
  return out.filter(Boolean).join("&");
}

/** Stripe API host. STRIPE_API_BASE (a local stand-in for end-to-end tests) is honored only with a test-mode key. */
export const stripeBase = (env: Env) =>
  env.STRIPE_API_BASE && env.STRIPE_SECRET_KEY?.startsWith("sk_test_") ? env.STRIPE_API_BASE.replace(/\/$/, "") : "https://api.stripe.com";

export async function stripe<T = any>(env: Env, method: "GET" | "POST", path: string, params?: Record<string, unknown>, idempotencyKey?: string, fetcher: typeof fetch = fetch): Promise<T> {
  if (!env.STRIPE_SECRET_KEY) throw new Error("STRIPE_SECRET_KEY is not configured");
  const qs = method === "GET" && params ? `?${formEncode(params)}` : "";
  const headers: Record<string, string> = { authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, "stripe-version": "2025-03-31.basil" };
  if (method === "POST") headers["content-type"] = "application/x-www-form-urlencoded";
  if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
  const r = await fetcher(`${stripeBase(env)}${path}${qs}`, { method, headers, body: method === "POST" ? formEncode(params ?? {}) : undefined });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Stripe ${path}: ${j?.error?.message ?? r.status}`);
  return j as T;
}

/** Verify a Stripe-Signature header (v1 HMAC-SHA256 over "t.payload"), 5-minute tolerance. */
export async function verifyStripeSignature(payload: string, header: string, secret: string, nowSec = Math.floor(Date.now() / 1000), tolerance = 300) {
  const parts: Record<string, string[]> = {};
  for (const kv of header.split(",")) {
    const i = kv.indexOf("="); if (i < 0) continue;
    (parts[kv.slice(0, i).trim()] ??= []).push(kv.slice(i + 1).trim());
  }
  const t = Number(parts.t?.[0]);
  if (!Number.isFinite(t) || Math.abs(nowSec - t) > tolerance) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${payload}`)));
  return (parts.v1 ?? []).some((sig) => sig.length === expected.length && [...sig].reduce((r, ch, i) => r | (ch.charCodeAt(0) ^ expected.charCodeAt(i)), 0) === 0);
}

export async function billingAccount(env: Env, practiceId: string) {
  return env.DB.prepare("SELECT * FROM billing_accounts WHERE practice_id=?").bind(practiceId).first<any>();
}
export async function hasActiveSubscription(env: Env, practiceId: string) {
  const a = await billingAccount(env, practiceId);
  return !!a && ACTIVE.has(a.status);
}

/** Get or create the Stripe customer for a practice. */
export async function ensureCustomer(env: Env, practice: { id: string; name: string }, email: string) {
  const a = await billingAccount(env, practice.id);
  if (a?.stripe_customer_id) return a.stripe_customer_id as string;
  const cust = await stripe(env, "POST", "/v1/customers", { name: practice.name, email, metadata: { practice_id: practice.id } }, `cust-${practice.id}`);
  await env.DB.prepare(`INSERT INTO billing_accounts (practice_id, stripe_customer_id, status) VALUES (?,?,'none')
    ON CONFLICT(practice_id) DO UPDATE SET stripe_customer_id=excluded.stripe_customer_id, updated_at=datetime('now')`).bind(practice.id, cust.id).run();
  return cust.id as string;
}

export async function createCheckout(env: Env, practice: { id: string; name: string }, email: string, origin: string) {
  const customer = await ensureCustomer(env, practice, email);
  return stripe(env, "POST", "/v1/checkout/sessions", {
    mode: "subscription",
    customer,
    client_reference_id: practice.id,
    line_items: [{ price: env.STRIPE_PRICE_PREAUTH }, { price: env.STRIPE_PRICE_OTHER }],
    subscription_data: { metadata: { practice_id: practice.id } },
    success_url: `${origin}/billing.html?checkout=success`,
    cancel_url: `${origin}/billing.html?checkout=cancel`,
  });
}

export async function createPortal(env: Env, practiceId: string, origin: string) {
  const a = await billingAccount(env, practiceId);
  if (!a?.stripe_customer_id) return null;
  return stripe(env, "POST", "/v1/billing_portal/sessions", { customer: a.stripe_customer_id, return_url: `${origin}/billing.html` });
}

/** Apply the sign-up bonus once as a customer-balance credit (negative amount = credit). */
async function applyBonusCredit(env: Env, practiceId: string, customer: string) {
  const row = await env.DB.prepare("SELECT p.bonus_cents, b.bonus_credit_applied_cents FROM practices p LEFT JOIN billing_accounts b ON b.practice_id=p.id WHERE p.id=?").bind(practiceId).first<any>();
  if (!row || row.bonus_credit_applied_cents > 0 || !(row.bonus_cents > 0)) return;
  await stripe(env, "POST", `/v1/customers/${customer}/balance_transactions`, { amount: -row.bonus_cents, currency: "usd", description: "Proclaim sign-up bonus: billing credit matching fees" }, `bonus-${practiceId}`);
  await env.DB.prepare("UPDATE billing_accounts SET bonus_credit_applied_cents=?, updated_at=datetime('now') WHERE practice_id=?").bind(row.bonus_cents, practiceId).run();
}

async function syncSubscription(env: Env, sub: any) {
  const practiceId = sub.metadata?.practice_id ?? (await env.DB.prepare("SELECT practice_id FROM billing_accounts WHERE stripe_customer_id=?").bind(sub.customer).first<any>())?.practice_id;
  if (!practiceId) return null;
  const periodEnd = sub.items?.data?.[0]?.current_period_end ?? sub.current_period_end ?? null;
  await env.DB.prepare(`INSERT INTO billing_accounts (practice_id, stripe_customer_id, stripe_subscription_id, status, current_period_end) VALUES (?,?,?,?,?)
    ON CONFLICT(practice_id) DO UPDATE SET stripe_customer_id=excluded.stripe_customer_id, stripe_subscription_id=excluded.stripe_subscription_id,
      status=excluded.status, current_period_end=excluded.current_period_end, updated_at=datetime('now')`)
    .bind(practiceId, sub.customer, sub.id, sub.status, periodEnd ? new Date(periodEnd * 1000).toISOString() : null).run();
  return practiceId as string;
}

/** Handle a verified webhook event. Idempotent on event id. */
export async function handleStripeEvent(env: Env, event: any) {
  const seen = await env.DB.prepare("INSERT OR IGNORE INTO stripe_events (id, type) VALUES (?,?)").bind(event.id, event.type).run();
  if (!seen.meta.changes) return { duplicate: true };
  const o = event.data?.object ?? {};
  switch (event.type) {
    case "checkout.session.completed": {
      if (o.mode !== "subscription" || !o.subscription) break;
      const sub = await stripe(env, "GET", `/v1/subscriptions/${o.subscription}`);
      sub.metadata = { practice_id: o.client_reference_id, ...sub.metadata };
      const pid = await syncSubscription(env, sub);
      if (pid) { await applyBonusCredit(env, pid, o.customer); await flushUsage(env, pid); }
      break;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      await syncSubscription(env, o);
      break;
    case "invoice.payment_failed":
      await env.DB.prepare("UPDATE billing_accounts SET status='past_due', updated_at=datetime('now') WHERE stripe_customer_id=?").bind(o.customer).run();
      break;
  }
  return { ok: true };
}

/** Category of a denial for metering. */
export const meterFor = (carc: string) => (PREAUTH_CARCS.includes(String(carc)) ? METER_EVENT_PREAUTH : METER_EVENT_OTHER);

/**
 * Send unreported usage for a practice to Stripe meter events. Each ledger row has a stable
 * identifier, so a retry never double-bills. Does nothing until the practice has a subscription.
 */
export async function flushUsage(env: Env, practiceId: string, fetcher: typeof fetch = fetch) {
  if (!stripeConfigured(env)) return 0;
  const a = await billingAccount(env, practiceId);
  if (!a?.stripe_customer_id || !ACTIVE.has(a.status)) return 0;
  const rows = (await env.DB.prepare("SELECT id, meter, denied_cents FROM usage_ledger WHERE practice_id=? AND reported_at IS NULL ORDER BY created_at LIMIT 500").bind(practiceId).all<any>()).results;
  let sent = 0;
  for (const r of rows) {
    if (r.denied_cents > 0) {
      await stripe(env, "POST", "/v1/billing/meter_events", {
        event_name: r.meter, identifier: r.id, timestamp: Math.floor(Date.now() / 1000),
        payload: { stripe_customer_id: a.stripe_customer_id, value: r.denied_cents },
      }, `meter-${r.id}`, fetcher);
    }
    await env.DB.prepare("UPDATE usage_ledger SET reported_at=datetime('now') WHERE id=?").bind(r.id).run();
    sent++;
  }
  return sent;
}

/** Flush usage for every subscribed practice (cron). */
export async function flushAllUsage(env: Env) {
  const ps = (await env.DB.prepare("SELECT DISTINCT u.practice_id FROM usage_ledger u JOIN billing_accounts b ON b.practice_id=u.practice_id WHERE u.reported_at IS NULL AND b.status IN ('active','trialing','past_due')").all<any>()).results;
  for (const p of ps) await flushUsage(env, p.practice_id).catch((e) => console.error("flushUsage", p.practice_id, e));
}
