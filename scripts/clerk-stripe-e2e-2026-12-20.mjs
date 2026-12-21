// End-to-end: Clerk sign-in -> practice -> HIPAA -> Stripe checkout -> webhook -> claim checks -> usage metering -> cancel.
// Self-contained: makes a Clerk-style RSA key pair, starts a local Stripe stand-in (records every call), writes a
// throwaway .dev.vars, applies migrations to a temp D1 and runs `wrangler dev`. No network to Clerk or Stripe.
// Test mode only: the Worker honors STRIPE_API_BASE only when STRIPE_SECRET_KEY starts with sk_test_.
// Run: node scripts/clerk-stripe-e2e-2026-12-20.mjs   (CI runs it too)
import { generateKeyPairSync, createSign, createHmac, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { spawn, execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, renameSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const PORT = 8799, STRIPE_PORT = 12111, base = `http://127.0.0.1:${PORT}`;
const whsec = "whsec_e2e_local";
let pass = 0, fail = 0;
const ok = (n, c, d) => { console.log((c ? "PASS " : "FAIL ") + n + (c ? "" : "  -> " + JSON.stringify(d).slice(0, 500))); c ? pass++ : fail++; };

// ---- Clerk-style key pair: public key goes to the Worker as CLERK_JWT_KEY (networkless verification) ----
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pubPem = publicKey.export({ type: "spki", format: "pem" }).toString();
const b64u = (b) => Buffer.from(b).toString("base64url");
const PK = "pk_test_ZGFybGluZy1jYXQtMzI2OS5jbGVyay5hY2NvdW50cy5kZXYk"; // Clerk dev instance "Proclaim (Medical Care Protocol)" (public)
const iss = "https://darling-cat-3269.clerk.accounts.dev";
function jwt(claims) {
  const h = b64u(JSON.stringify({ alg: "RS256", typ: "JWT", kid: "ins_e2e" }));
  const now = Math.floor(Date.now() / 1000);
  const p = b64u(JSON.stringify({ iss, sid: "sess_e2e", iat: now, nbf: now - 1, exp: now + 600, azp: base, ...claims }));
  return `${h}.${p}.${b64u(createSign("RSA-SHA256").update(`${h}.${p}`).sign(privateKey))}`;
}

// ---- local Stripe stand-in ----
const calls = [];
const stripeSrv = createServer((req, res) => {
  let body = ""; req.on("data", (d) => (body += d)); req.on("end", () => {
    const u = new URL(req.url, "http://x"), form = Object.fromEntries(new URLSearchParams(body));
    calls.push({ method: req.method, path: u.pathname, form, auth: req.headers.authorization, idem: req.headers["idempotency-key"] });
    const send = (code, j) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(j)); };
    if (req.headers.authorization !== "Bearer sk_test_e2e") return send(401, { error: { message: "bad key" } });
    if (req.method === "POST" && u.pathname === "/v1/customers") return send(200, { id: "cus_e2e_1", object: "customer" });
    if (req.method === "POST" && u.pathname === "/v1/checkout/sessions") return send(200, { id: "cs_test_e2e", url: "https://checkout.stripe.com/c/pay/cs_test_e2e" });
    if (req.method === "POST" && u.pathname === "/v1/billing_portal/sessions") return send(200, { url: "https://billing.stripe.com/p/session/test_e2e" });
    if (req.method === "GET" && u.pathname === "/v1/subscriptions/sub_e2e") return send(200, { id: "sub_e2e", customer: "cus_e2e_1", status: "active", metadata: {}, items: { data: [{ current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400 }] } });
    if (req.method === "POST" && /^\/v1\/customers\/cus_e2e_1\/balance_transactions$/.test(u.pathname)) return send(200, { id: "cbtxn_e2e", amount: Number(form.amount) });
    if (req.method === "POST" && u.pathname === "/v1/billing/meter_events") return send(200, { object: "billing.meter_event", identifier: form.identifier });
    send(404, { error: { message: `no stand-in for ${req.method} ${u.pathname}` } });
  });
});
await new Promise((r) => stripeSrv.listen(STRIPE_PORT, "127.0.0.1", r));

// ---- Worker with a throwaway config and database ----
const devVars = join(root, ".dev.vars"), backup = devVars + ".e2e-backup";
if (existsSync(devVars)) renameSync(devVars, backup);
writeFileSync(devVars, [
  "ENCRYPTION_KEY=e2e-test-key-not-a-secret", `CLERK_PUBLISHABLE_KEY=${PK}`, `CLERK_JWT_KEY="${pubPem.trim().replace(/\n/g, "\\n")}"`,
  "STRIPE_SECRET_KEY=sk_test_e2e", `STRIPE_WEBHOOK_SECRET=${whsec}`, "STRIPE_PRICE_PREAUTH=price_e2e_preauth", "STRIPE_PRICE_OTHER=price_e2e_other",
  "BILLING_REQUIRED=true", `STRIPE_API_BASE=http://127.0.0.1:${STRIPE_PORT}`,
].join("\n") + "\n");
const persist = mkdtempSync(join(tmpdir(), "proclaim-e2e-"));
const env = { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" };
execFileSync("npx", ["wrangler", "d1", "migrations", "apply", "denialops", "--local", "--persist-to", persist], { cwd: root, env, stdio: "ignore" });
const wr = spawn("npx", ["wrangler", "dev", "--port", String(PORT), "--ip", "127.0.0.1", "--persist-to", persist], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
let log = ""; wr.stdout.on("data", (d) => (log += d)); wr.stderr.on("data", (d) => (log += d));
const cleanup = () => { wr.kill("SIGTERM"); stripeSrv.close(); rmSync(devVars, { force: true }); if (existsSync(backup)) renameSync(backup, devVars); rmSync(persist, { recursive: true, force: true }); };
process.on("exit", cleanup);
for (let i = 0; i < 90; i++) { try { if ((await fetch(base + "/api/health")).ok) break; } catch {} await new Promise((r) => setTimeout(r, 1000)); }

const call = async (path, { method = "GET", body, token, headers = {}, raw } = {}) => {
  const h = { ...headers }; if (token) h.authorization = `Bearer ${token}`;
  let b = raw; if (body !== undefined) { h["content-type"] = "application/json"; b = JSON.stringify(body); }
  const r = await fetch(base + path, { method, headers: h, body: b });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, j };
};
const sign = (payload) => { const t = Math.floor(Date.now() / 1000); return `t=${t},v1=${createHmac("sha256", whsec).update(`${t}.${payload}`).digest("hex")}`; };
const hook = (type, object) => { const raw = JSON.stringify({ id: "evt_" + randomUUID().replace(/-/g, ""), type, data: { object } }); return call("/api/stripe/webhook", { method: "POST", raw, headers: { "stripe-signature": sign(raw) } }); };
const settle = () => new Promise((r) => setTimeout(r, 1500)); // waitUntil work (meter events) finishes after the response
const cms = JSON.parse(readFileSync(join(root, "synthetic/data/cms-realformat-2026-12-20.json"), "utf8")).claims;
const cleanClaim = cms.find((c) => !c.expected.flags.length), badClaim = cms.find((c) => c.expected.seeded === "missing_qw");

try {
  let r = await call("/api/config");
  ok("config: Clerk dev key, billing on and required", r.j.clerk_publishable_key === PK && r.j.billing_enabled && r.j.billing_required && !r.j.password_auth, r.j);
  r = await call("/api/v1"); ok("agent discovery is public", r.status === 200 && r.j.endpoints?.check?.path === "/api/v1/check", r);
  r = await call("/api/v1/rules"); ok("rules catalog is public", r.j.rules?.some((x) => x.id === "preventive_problem_no_25"), r.j.rules?.length);

  const sub = "user_" + randomUUID().replace(/-/g, ""), tok = jwt({ sub });
  r = await call("/api/v1/check", { method: "POST", body: { claim: cleanClaim } }); ok("check without auth -> 401", r.status === 401, r);
  r = await call("/api/onboard", { method: "POST", token: tok, body: { practice_name: "E2E Urgent Care", doctor_count: 1, name: "Dr E2E", specialty: "acute_care" } }); ok("Clerk user onboards a practice", r.status === 200, r);
  r = await call("/api/me", { token: tok }); ok("Clerk session -> practice, $1,000 bonus tier", r.j.user?.clerk_user_id === sub && r.j.practice?.bonus_cents === 100000, r.j);
  const pid = r.j.practice.id;
  r = await call("/api/v1/check", { method: "POST", token: tok, body: { claim: cleanClaim } }); ok("check before HIPAA -> 403", r.status === 403 && r.j.error === "hipaa_required", r);
  r = await call("/api/hipaa", { method: "POST", token: tok, body: { signer_name: "Dr E2E", signer_title: "Owner", signature: "Dr E2E", agree: true } }); ok("sign HIPAA", r.status === 200, r);
  r = await call("/api/v1/check", { method: "POST", token: tok, body: { claim: cleanClaim } }); ok("check before subscription -> 402", r.status === 402 && r.j.error === "billing_required", r);

  r = await call("/api/billing/checkout", { method: "POST", token: tok, headers: { origin: base } });
  ok("checkout returns a Stripe Checkout URL", /^https:\/\/checkout\.stripe\.com\//.test(r.j.url ?? ""), r);
  const cs = calls.find((x) => x.path === "/v1/checkout/sessions");
  ok("checkout: subscription mode, both metered prices, practice reference", cs && cs.form.mode === "subscription" && cs.form["line_items[0][price]"] === "price_e2e_preauth" && cs.form["line_items[1][price]"] === "price_e2e_other" && cs.form.client_reference_id === pid, cs);
  ok("customer created once with idempotency key", calls.filter((x) => x.path === "/v1/customers").length === 1 && calls.find((x) => x.path === "/v1/customers").idem === `cust-${pid}`);

  r = await hook("checkout.session.completed", { mode: "subscription", subscription: "sub_e2e", customer: "cus_e2e_1", client_reference_id: pid }); ok("webhook: checkout completed", r.status === 200 && r.j.ok, r);
  const bonus = calls.find((x) => x.path.endsWith("/balance_transactions"));
  ok("sign-up bonus applied once as a $1,000 Stripe credit", bonus && bonus.form.amount === "-100000" && bonus.idem === `bonus-${pid}`, bonus);
  r = await call("/api/billing", { token: tok }); ok("subscription active", r.j.status === "active", r.j);

  r = await call("/api/v1/check", { method: "POST", token: tok, body: { claim: cleanClaim } });
  ok("check with Clerk token: real-format clean claim is ready", r.status === 200 && r.j.results?.[0]?.verdict === "ready", r);
  r = await call("/api/v1/check", { method: "POST", token: tok, body: { claims: [cleanClaim, badClaim] } });
  ok("batch: missing QW flagged with CARC 4 and dollars at risk", r.j.fix_before_submit === 1 && r.j.results[1].findings[0].rule === "missing_qw" && r.j.results[1].predicted_carcs.includes("4") && r.j.results[1].dollars_at_risk > 0, r.j);
  r = await call("/api/v1/check", { method: "POST", token: tok, body: { claim: { claim_id: "X" } } }); ok("bad shape -> 422 with paths", r.status === 422 && r.j.errors?.some((e) => e.path === "claim.lines"), r);
  // Raw ANSI X12 837 upload (what the iOS app and the web upload send): the first 40 claims of the synthetic 837P file.
  const x12 = readFileSync(join(root, "synthetic/data/x12/837p-test-2026-12-11.txt"), "utf8").split(/~\n(?=ST\*837)/);
  const file837 = [x12[0], ...x12.slice(1, 41)].join("~\n").replace(/~\n?$/, "") + "~\nGE*40*1~\nIEA*1*000000001~\n";
  r = await call("/api/v1/check", { method: "POST", token: tok, headers: { "content-type": "application/edi-x12" }, raw: file837 });
  ok("raw 837P file: 40 claims parsed and checked", r.status === 200 && r.j.claims === 40 && r.j.source?.transaction === "837P" && r.j.source?.test_file === true && r.j.fix_before_submit > 0, r);
  r = await call("/api/v1/check", { method: "POST", token: tok, headers: { "content-type": "text/plain" }, raw: "ISA*not a real file" }); ok("garbage body -> 400", r.status === 400, r);

  r = await call("/api/tokens", { method: "POST", token: tok, body: { name: "agent" } }); const key = r.j.token; ok("API key issued", /^dop_/.test(key ?? ""), r);
  r = await call("/api/v1/check", { method: "POST", token: key, headers: { origin: "https://agent.example" }, body: cleanClaim }); ok("check with API key from another origin (agent)", r.status === 200 && r.j.claims === 1, r);
  const mcp = (m) => call("/mcp", { method: "POST", token: key, body: { jsonrpc: "2.0", id: 1, ...m } });
  r = await mcp({ method: "tools/list" }); ok("MCP lists claim-check tools", ["check_claim", "check_claims", "list_check_rules", "get_claim_schema"].every((n) => r.j.result?.tools?.some((t) => t.name === n)), r.j);
  r = await mcp({ method: "tools/call", params: { name: "check_claim", arguments: { claim: badClaim } } });
  const mres = r.j.result && JSON.parse(r.j.result.content[0].text); ok("MCP check_claim returns verdict and fix", mres?.verdict === "fix_before_submit" && !!mres.findings[0].fix, r.j);
  r = await mcp({ method: "tools/call", params: { name: "list_check_rules", arguments: { rule: "vaccine_admin_age" } } }); ok("MCP explains one rule", JSON.parse(r.j.result.content[0].text).predicted_carc === "6", r.j);

  r = await call("/api/claims", { method: "POST", token: tok, body: { claim_id: "DEN-1", carc: "197", denied_amount: 100 } });
  r = await call("/api/claims", { method: "POST", token: tok, body: { claim_id: "DEN-2", carc: "50", denied_amount: 30 } });
  await settle();
  const meters = calls.filter((x) => x.path === "/v1/billing/meter_events");
  ok("usage metered to Stripe: pre-auth $100 and other $30 (in cents)",
    meters.length === 2 && meters.some((m) => m.form.event_name === "proclaim_preauth_denied_cents" && m.form["payload[value]"] === "10000") && meters.some((m) => m.form.event_name === "proclaim_other_denied_cents" && m.form["payload[value]"] === "3000") && meters.every((m) => m.form["payload[stripe_customer_id]"] === "cus_e2e_1" && m.idem?.startsWith("meter-")), meters.map((m) => m.form));
  r = await call("/api/billing", { token: tok }); ok("no unreported usage left", r.j.unreported_usage?.events === 0, r.j);
  r = await call("/api/billing/portal", { method: "POST", token: tok, headers: { origin: base } }); ok("billing portal URL", /^https:\/\/billing\.stripe\.com\//.test(r.j.url ?? ""), r);

  r = await hook("customer.subscription.deleted", { id: "sub_e2e", customer: "cus_e2e_1", status: "canceled", metadata: { practice_id: pid } });
  r = await call("/api/v1/check", { method: "POST", token: key, body: cleanClaim }); ok("after cancel, checks blocked again (402)", r.status === 402, r);
  ok("every Stripe call used the test key", calls.every((x) => x.auth === "Bearer sk_test_e2e"));
} catch (e) {
  ok("e2e run", false, String(e?.stack ?? e)); console.log(log.slice(-3000));
}
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) { console.log(log.slice(-2000)); process.exitCode = 1; }
cleanup();
process.exit();
