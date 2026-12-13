// One-time Stripe setup for Proclaim usage-based billing (test mode by default).
// Creates two billing meters, two products and two metered monthly prices that mirror
// feesAndCredit() in src/lib.ts, and optionally the webhook endpoint.
//
//   STRIPE_SECRET_KEY=sk_test_... node scripts/stripe-setup.mjs [--webhook-url https://<worker>/api/stripe/webhook] [--live]
//
// Prints the values to store as Worker secrets. Safe to re-run: existing meters/products
// (matched by event_name / lookup_key) are reused.
const key = process.env.STRIPE_SECRET_KEY;
const args = process.argv.slice(2);
const live = args.includes("--live");
const webhookUrl = args[args.indexOf("--webhook-url") + 1] && args.includes("--webhook-url") ? args[args.indexOf("--webhook-url") + 1] : null;
if (!key) { console.error("Set STRIPE_SECRET_KEY"); process.exit(1); }
if (/^(sk|rk)_live_/.test(key) && !live) { console.error("Refusing a live key without --live"); process.exit(1); }

const enc = (o, p = "") => Object.entries(o).flatMap(([k, v]) => {
  const kk = p ? `${p}[${k}]` : k;
  if (v == null) return [];
  if (Array.isArray(v)) return v.flatMap((x, i) => typeof x === "object" ? enc(x, `${kk}[${i}]`) : [`${encodeURIComponent(`${kk}[${i}]`)}=${encodeURIComponent(x)}`]);
  if (typeof v === "object") return enc(v, kk);
  return [`${encodeURIComponent(kk)}=${encodeURIComponent(v)}`];
});
async function api(method, path, params) {
  const qs = method === "GET" && params ? "?" + enc(params).join("&") : "";
  const r = await fetch("https://api.stripe.com" + path + qs, {
    method, headers: { authorization: `Bearer ${key}`, "content-type": "application/x-www-form-urlencoded", "stripe-version": "2025-03-31.basil" },
    body: method === "POST" ? enc(params ?? {}).join("&") : undefined,
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`${path}: ${j.error?.message}`);
  return j;
}

const PLANS = [
  { event: "proclaim_preauth_denied_cents", meterName: "Proclaim pre-auth denied (cents)", product: "Proclaim — pre-authorization denial recovery", lookup: "proclaim_preauth_3pct", unit: "0.03", desc: "3% of denied pre-authorization claims (CARC 15/197/198)", env: "STRIPE_PRICE_PREAUTH" },
  { event: "proclaim_other_denied_cents", meterName: "Proclaim other denied (cents)", product: "Proclaim — denial recovery (all other denials)", lookup: "proclaim_other_third", unit: "0.333333333333", desc: "1/3 of all other denied claims", env: "STRIPE_PRICE_OTHER" },
];

const meters = (await api("GET", "/v1/billing/meters", { limit: 100, status: "active" })).data;
const out = {};
for (const p of PLANS) {
  const meter = meters.find((m) => m.event_name === p.event) ?? await api("POST", "/v1/billing/meters", {
    display_name: p.meterName, event_name: p.event,
    default_aggregation: { formula: "sum" },
    customer_mapping: { type: "by_id", event_payload_key: "stripe_customer_id" },
    value_settings: { event_payload_key: "value" },
  });
  const existing = (await api("GET", "/v1/prices", { lookup_keys: [p.lookup], active: true })).data[0];
  const price = existing ?? await api("POST", "/v1/prices", {
    currency: "usd", unit_amount_decimal: p.unit, lookup_key: p.lookup,
    recurring: { interval: "month", usage_type: "metered", meter: meter.id },
    product_data: { name: p.product, metadata: { app: "proclaim" } },
    nickname: p.desc, metadata: { app: "proclaim" },
  });
  console.log(`${p.desc}\n  meter ${meter.id} (${p.event})\n  price ${price.id}`);
  out[p.env] = price.id;
}

if (webhookUrl) {
  const hook = await api("POST", "/v1/webhook_endpoints", {
    url: webhookUrl, description: "Proclaim billing",
    enabled_events: ["checkout.session.completed", "customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted", "invoice.payment_failed"],
  });
  console.log(`webhook ${hook.id} -> ${webhookUrl}`);
  out.STRIPE_WEBHOOK_SECRET = hook.secret;
}

console.log("\nStore these as Worker secrets (npx wrangler secret put NAME):");
for (const [k, v] of Object.entries(out)) console.log(`  ${k}=${v}`);
