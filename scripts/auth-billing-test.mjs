// Clerk + Stripe checks against `wrangler dev` (default http://localhost:8787). No network to Clerk/Stripe needed.
// Setup: make an RSA key pair, put the PUBLIC key in .dev.vars as CLERK_JWT_KEY, plus:
//   CLERK_PUBLISHABLE_KEY=pk_test_...  STRIPE_SECRET_KEY=sk_test_dummy  STRIPE_PRICE_PREAUTH=price_x
//   STRIPE_PRICE_OTHER=price_y  STRIPE_WEBHOOK_SECRET=whsec_localtest  BILLING_REQUIRED=true
// Run: CLERK_TEST_PRIVATE_KEY=/path/priv.pem node scripts/auth-billing-test.mjs
import { createSign, createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

const base = process.env.BASE ?? "http://localhost:8787";
const priv = readFileSync(process.env.CLERK_TEST_PRIVATE_KEY, "utf8");
const whsec = process.env.STRIPE_WEBHOOK_SECRET ?? "whsec_localtest";
const ok = (n, c, d) => { console.log((c ? "PASS " : "FAIL ") + n + (c ? "" : "  -> " + JSON.stringify(d))); if (!c) process.exitCode = 1; };
const b64u = (b) => Buffer.from(b).toString("base64url");

const cfg = await (await fetch(base + "/api/config")).json();
ok("config exposes Clerk key", !!cfg.clerk_publishable_key && /^https:\/\//.test(cfg.clerk_frontend_api), cfg);
const iss = cfg.clerk_frontend_api;
function jwt(claims, { key = priv } = {}) {
  const h = b64u(JSON.stringify({ alg: "RS256", typ: "JWT", kid: "ins_test" }));
  const now = Math.floor(Date.now() / 1000);
  const p = b64u(JSON.stringify({ iss, sid: "sess_x", iat: now, nbf: now - 1, exp: now + 60, azp: base, ...claims }));
  const s = createSign("RSA-SHA256").update(`${h}.${p}`).sign(key);
  return `${h}.${p}.${b64u(s)}`;
}
const call = async (path, { method = "GET", body, token, headers = {}, raw } = {}) => {
  const h = { ...headers };
  if (token) h.authorization = `Bearer ${token}`;
  let b = raw;
  if (body !== undefined) { h["content-type"] = "application/json"; b = JSON.stringify(body); }
  const r = await fetch(base + path, { method, headers: h, body: b });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, j };
};
const sub = "user_" + randomUUID().replace(/-/g, "");
const tok = jwt({ sub });

let r = await call("/api/me", { token: jwt({ sub, exp: Math.floor(Date.now() / 1000) - 60 }) }); ok("expired Clerk token rejected", r.status === 401, r);
r = await call("/api/me", { token: jwt({ sub, iss: "https://evil.example" }) }); ok("wrong issuer rejected", r.status === 401, r);
r = await call("/api/me", { token: jwt({ sub, azp: "https://evil.example" }) }); ok("unknown azp rejected", r.status === 401, r);
r = await call("/api/me", { token: tok.slice(0, -4) + "AAAA" }); ok("bad signature rejected", r.status === 401, r);
r = await call("/api/me", { token: tok }); ok("valid token, no practice -> onboarding_required", r.status === 403 && r.j.error === "onboarding_required", r);
r = await call("/api/onboard", { method: "POST", token: tok, body: { practice_name: "Clerk Clinic", doctor_count: 2, name: "Dr Clerk", specialty: "pediatrics" } }); ok("onboard", r.status === 200, r);
r = await call("/api/me", { token: tok }); ok("me via Clerk, $2,500 tier", r.j.practice?.bonus_cents === 250000 && r.j.practice?.specialty === "pediatrics" && r.j.user?.clerk_user_id === sub, r.j);
r = await call("/api/me", { headers: { cookie: `__session=${tok}` } }); ok("__session cookie works", r.status === 200, r);
r = await call("/api/hipaa", { method: "POST", token: tok, body: { signer_name: "Dr Clerk", signer_title: "Owner", signature: "Dr Clerk", agree: true } }); ok("sign HIPAA", r.status === 200, r);

r = await call("/api/claims", { method: "POST", token: tok, body: { claim_id: "C1", carc: "197", denied_amount: 100 } }); ok("BILLING_REQUIRED blocks import before subscription", r.status === 402, r);
r = await call("/api/tokens", { method: "POST", token: tok, body: { name: "test" } }); const mcpTok = r.j.token; ok("MCP token issued", /^dop_/.test(mcpTok ?? ""), r);
const rpc = { jsonrpc: "2.0", id: 1, method: "tools/list" };
r = await call("/mcp", { method: "POST", token: mcpTok, body: rpc }); ok("MCP blocked before subscription", r.status === 402, r);
r = await call("/mcp", { method: "POST", body: rpc }); ok("MCP without auth -> 401", r.status === 401, r);
r = await call("/api/billing", { token: tok }); ok("billing status none", r.j.status === "none" && r.j.enabled && r.j.required, r.j);

// Signed webhook marks the subscription active (needs a billing_accounts row keyed by practice metadata).
const me = (await call("/api/me", { token: tok })).j;
const evt = (type, object) => ({ id: "evt_" + randomUUID().replace(/-/g, ""), type, data: { object } });
const sign = (payload, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${createHmac("sha256", whsec).update(`${t}.${payload}`).digest("hex")}`;
const subEvt = JSON.stringify(evt("customer.subscription.updated", { id: "sub_test", customer: "cus_test_" + sub, status: "active", metadata: { practice_id: me.practice.id }, items: { data: [{ current_period_end: Math.floor(Date.now() / 1000) + 86400 * 30 }] } }));
r = await call("/api/stripe/webhook", { method: "POST", raw: subEvt, headers: { "stripe-signature": sign(subEvt).replace(/.$/, (ch) => (ch === "0" ? "1" : "0")) } }); ok("webhook bad signature rejected", r.status === 400, r);
r = await call("/api/stripe/webhook", { method: "POST", raw: subEvt, headers: { "stripe-signature": sign(subEvt, Math.floor(Date.now() / 1000) - 3600) } }); ok("webhook stale timestamp rejected", r.status === 400, r);
r = await call("/api/stripe/webhook", { method: "POST", raw: subEvt, headers: { "stripe-signature": sign(subEvt) } }); ok("webhook accepted", r.status === 200 && r.j.ok, r);
r = await call("/api/stripe/webhook", { method: "POST", raw: subEvt, headers: { "stripe-signature": sign(subEvt) } }); ok("webhook replay is idempotent", r.j.duplicate === true, r);
r = await call("/api/billing", { token: tok }); ok("billing active", r.j.status === "active" && !!r.j.current_period_end, r.j);
r = await call("/mcp", { method: "POST", token: mcpTok, body: rpc }); ok("MCP works with API token after subscription", r.status === 200 && r.j.result?.tools?.length > 0, r);
r = await call("/mcp", { method: "POST", token: tok, body: rpc }); ok("MCP works with Clerk session token", r.status === 200 && r.j.result?.tools?.length > 0, r);
r = await call("/api/claims", { method: "POST", token: tok, body: { claim_id: "C1", carc: "197", denied_amount: 100 } }); ok("import allowed after subscription", r.status === 200, r);
r = await call("/api/claims", { method: "POST", token: tok, body: { claim_id: "C1", carc: "197", denied_amount: 100 } }); ok("re-import same claim", r.status === 200, r);
r = await call("/api/claims", { method: "POST", token: tok, body: { claim_id: "C2", carc: "50", denied_amount: 30 } });
r = await call("/api/billing", { token: tok }); ok("usage ledger: 2 events (dedup), $130 denied", r.j.unreported_usage.events === 2 && r.j.unreported_usage.denied_cents === 13000, r.j);
const cancel = JSON.stringify(evt("customer.subscription.deleted", { id: "sub_test", customer: "cus_test_" + sub, status: "canceled", metadata: { practice_id: me.practice.id } }));
r = await call("/api/stripe/webhook", { method: "POST", raw: cancel, headers: { "stripe-signature": sign(cancel) } });
r = await call("/mcp", { method: "POST", token: mcpTok, body: rpc }); ok("MCP blocked again after cancel", r.status === 402, r);
