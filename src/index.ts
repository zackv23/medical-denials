import { Hono, type Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import {
  type Env, BONUS_DEADLINE, CLAIM_STATUSES, FORM_VERSION, HIPAA_FORM_TEXT, SPECIALTIES, SPECIALTY_LABELS, bonusForDoctors,
  PREAUTH_CARCS, decryptJson, encryptJson, feesAndCredit, hashPassword, randomHex, safeEqual, sha256Hex, uid,
} from "./lib";
import { carcInfo, draftAppeal, looksLike835, parse835, parseCsv, type Denial } from "./eras";
import { importDenials } from "./claims";
import { handleMcp } from "./mcp";
import { precheckBatch, type Visit } from "./precheck";
import { CLAIM_SCHEMA, ENGINE_VERSION, MAX_BATCH, checkRequest, rulesCatalog } from "./engine";
import { looksLike837, parse837 } from "./x12_837";
import { clerkUserProfile, frontendApiFromPublishableKey, verifyClerkToken, type ClerkClaims } from "./clerk";
import {
  billingAccount, billingRequired, createCheckout, createPortal, flushAllUsage, flushUsage, handleStripeEvent,
  hasActiveSubscription, stripeConfigured, verifyStripeSignature,
} from "./billing";

type Vars = { user: { id: string; email: string; name: string; practice_id: string; clerk_user_id: string | null }; practice: { id: string; name: string; doctor_count: number; bonus_cents: number; specialty: string }; clerk: ClerkClaims };
type C = Context<{ Bindings: Env; Variables: Vars }>;

const app = new Hono<{ Bindings: Env; Variables: Vars }>();
const SESSION_DAYS = 7;
const MAX_UPLOAD = 25 * 1024 * 1024;
const ip = (c: C) => c.req.header("cf-connecting-ip") ?? "unknown";
const isoPlus = (ms: number) => new Date(Date.now() + ms).toISOString();

async function audit(c: C, practiceId: string | null, userId: string | null, action: string, detail?: string) {
  await c.env.DB.prepare("INSERT INTO audit_log (practice_id,user_id,action,detail,ip) VALUES (?,?,?,?,?)")
    .bind(practiceId, userId, action, detail ?? null, ip(c)).run();
}

// Basic CSRF defence: state-changing requests must be same-origin.
app.use("/api/*", async (c, next) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
    const origin = c.req.header("origin");
    const path = new URL(c.req.url).pathname;
    const machine = path === "/api/ingest" || path.startsWith("/api/connect/") || (path.startsWith("/api/v1/") && (c.req.header("authorization") ?? "").startsWith("Bearer "));
    if (origin && new URL(origin).host !== new URL(c.req.url).host && !machine) return c.json({ error: "cross-origin request blocked" }, 403);
  }
  await next();
});

// ---------- health ----------
app.get("/api/health", async (c: C) => {
  const db = await c.env.DB.prepare("SELECT COUNT(*) n FROM d1_migrations").first<any>().catch(() => null);
  return c.json({ ok: !!db, service: "proclaim", database: db ? "ok" : "unreachable", migrations: db?.n ?? 0, file_storage: !!c.env.FILES, credential_encryption: !!c.env.ENCRYPTION_KEY, mcp_url: new URL("/mcp", c.req.url).toString() });
});

// ---------- auth ----------
async function startSession(c: C, userId: string) {
  const token = randomHex(32);
  await c.env.DB.prepare("INSERT INTO sessions (token_hash,user_id,expires_at) VALUES (?,?,?)")
    .bind(await sha256Hex(token), userId, isoPlus(SESSION_DAYS * 864e5)).run();
  setCookie(c, "session", token, { httpOnly: true, secure: new URL(c.req.url).protocol === "https:", sameSite: "Lax", path: "/", maxAge: SESSION_DAYS * 86400 });
}

const clerkEnabled = (env: Env) => !!(env.CLERK_PUBLISHABLE_KEY || env.CLERK_JWT_KEY);
const passwordAuthEnabled = (env: Env) => !clerkEnabled(env) || env.ALLOW_PASSWORD_AUTH === "true";
const USER_COLS = "u.id, u.email, u.name, u.practice_id, u.clerk_user_id, p.name pname, p.doctor_count, p.bonus_cents, p.specialty";

/** Clerk session token from `Authorization: Bearer <jwt>` or Clerk's `__session` cookie. */
async function clerkClaims(c: C) {
  if (!clerkEnabled(c.env)) return null;
  const auth = c.req.header("authorization") ?? "";
  const tok = auth.startsWith("Bearer ") ? auth.slice(7).trim() : getCookie(c, "__session");
  return tok ? verifyClerkToken(c.env, tok, new URL(c.req.url).origin) : null;
}

const requireAuth = async (c: C, next: () => Promise<void>) => {
  let row: any = null;
  const token = getCookie(c, "session"); // legacy email/password session
  if (token) row = await c.env.DB.prepare(
    `SELECT ${USER_COLS} FROM sessions s JOIN users u ON u.id=s.user_id JOIN practices p ON p.id=u.practice_id
     WHERE s.token_hash=? AND s.expires_at > ?`).bind(await sha256Hex(token), new Date().toISOString()).first<any>();
  if (!row) {
    const claims = await clerkClaims(c);
    if (!claims) return c.json({ error: "unauthenticated" }, 401);
    row = await c.env.DB.prepare(`SELECT ${USER_COLS} FROM users u JOIN practices p ON p.id=u.practice_id WHERE u.clerk_user_id=?`).bind(claims.sub).first<any>();
    if (!row) return c.json({ error: "onboarding_required" }, 403);
  }
  c.set("user", { id: row.id, email: row.email, name: row.name, practice_id: row.practice_id, clerk_user_id: row.clerk_user_id ?? null });
  c.set("practice", { id: row.practice_id, name: row.pname, doctor_count: row.doctor_count, bonus_cents: row.bonus_cents, specialty: row.specialty ?? "other" });
  await next();
};

/** 402 when BILLING_REQUIRED=true and the practice has no active subscription. */
const needsBilling = async (env: Env, practiceId: string) => billingRequired(env) && !(await hasActiveSubscription(env, practiceId));

const hipaaSigned = async (c: C) =>
  !!(await c.env.DB.prepare("SELECT 1 x FROM hipaa_forms WHERE practice_id=? AND form_version=?").bind(c.get("practice").id, FORM_VERSION).first());

// Public config for the browser: Clerk publishable key and whether billing is on.
app.get("/api/config", (c: C) => c.json({
  clerk_publishable_key: c.env.CLERK_PUBLISHABLE_KEY ?? null,
  clerk_frontend_api: frontendApiFromPublishableKey(c.env.CLERK_PUBLISHABLE_KEY),
  password_auth: passwordAuthEnabled(c.env),
  billing_enabled: stripeConfigured(c.env),
  billing_required: billingRequired(c.env),
}));

// First sign-in with Clerk: create the practice and link it to the Clerk user.
app.post("/api/onboard", async (c: C) => {
  const claims = await clerkClaims(c);
  if (!claims) return c.json({ error: "unauthenticated" }, 401);
  if (await c.env.DB.prepare("SELECT 1 x FROM users WHERE clerk_user_id=?").bind(claims.sub).first()) return c.json({ ok: true, existing: true });
  const b = await c.req.json<any>().catch(() => ({}));
  const practiceName = String(b.practice_name ?? "").trim().slice(0, 200);
  const doctors = Math.floor(Number(b.doctor_count));
  const specialty = (SPECIALTIES as readonly string[]).includes(String(b.specialty ?? "")) ? String(b.specialty) : "other";
  if (!practiceName) return c.json({ error: "Practice name is required." }, 400);
  if (!(doctors >= 1 && doctors <= 1000)) return c.json({ error: "Enter the number of doctors (1 or more)." }, 400);
  const profile = await clerkUserProfile(c.env, claims.sub).catch(() => null);
  const email = profile?.email || String(claims.email ?? "").toLowerCase() || `${claims.sub}@users.clerk`;
  const name = String(b.name ?? "").trim().slice(0, 200) || profile?.name || String(claims.name ?? "").trim() || email;
  if (await c.env.DB.prepare("SELECT 1 x FROM users WHERE email=?").bind(email).first())
    return c.json({ error: "An account with that email already exists. Log in with your password, or contact support to link it." }, 409);
  const practiceId = uid(), userId = uid();
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO practices (id,name,doctor_count,bonus_cents,specialty) VALUES (?,?,?,?,?)").bind(practiceId, practiceName, doctors, bonusForDoctors(doctors), specialty),
    c.env.DB.prepare("INSERT INTO users (id,practice_id,email,name,password_hash,password_salt,clerk_user_id) VALUES (?,?,?,?,'','',?)").bind(userId, practiceId, email, name, claims.sub),
  ]);
  await audit(c, practiceId, userId, "signup_clerk");
  return c.json({ ok: true });
});

app.post("/api/waitlist", async (c) => {
  const b = await c.req.json<any>().catch(() => ({}));
  const email = String(b.email ?? "").trim().toLowerCase();
  if (!email || !email.includes("@")) return c.json({ error: "Valid email required." }, 400);
  const practice_name = String(b.practice_name ?? "").trim().slice(0, 200) || null;
  const role = String(b.role ?? "").trim().slice(0, 50) || null;
  try {
    await c.env.DB.prepare(
      "INSERT INTO waitlist (email,practice_name,role,ip) VALUES (?,?,?,?)"
    ).bind(email, practice_name, role, c.req.header("cf-connecting-ip") ?? "unknown").run();
    return c.json({ ok: true });
  } catch (e: any) {
    if (e?.message?.includes("UNIQUE")) return c.json({ error: "Already on the list." }, 409);
    return c.json({ error: "Server error." }, 500);
  }
});

app.post("/api/auth/signup", async (c: C) => {
  if (!passwordAuthEnabled(c.env)) return c.json({ error: "Password sign-up is off. Use the sign-up page." }, 410);
  const b = await c.req.json<any>().catch(() => ({}));
  const email = String(b.email ?? "").trim().toLowerCase();
  const name = String(b.name ?? "").trim();
  const practiceName = String(b.practice_name ?? "").trim();
  const doctors = Math.floor(Number(b.doctor_count));
  const specialty = (SPECIALTIES as readonly string[]).includes(String(b.specialty ?? "")) ? String(b.specialty) : "other";
  const pw = String(b.password ?? "");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return c.json({ error: "Enter a valid email." }, 400);
  if (!name || !practiceName) return c.json({ error: "Your name and practice name are required." }, 400);
  if (!(doctors >= 1 && doctors <= 1000)) return c.json({ error: "Enter the number of doctors (1 or more)." }, 400);
  if (pw.length < 12) return c.json({ error: "Password must be at least 12 characters." }, 400);
  if (await c.env.DB.prepare("SELECT 1 x FROM users WHERE email=?").bind(email).first()) return c.json({ error: "An account with that email already exists." }, 409);
  const practiceId = uid(), userId = uid(), { hash, salt } = await hashPassword(pw);
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO practices (id,name,doctor_count,bonus_cents,specialty) VALUES (?,?,?,?,?)").bind(practiceId, practiceName, doctors, bonusForDoctors(doctors), specialty),
    c.env.DB.prepare("INSERT INTO users (id,practice_id,email,name,password_hash,password_salt) VALUES (?,?,?,?,?,?)").bind(userId, practiceId, email, name, hash, salt),
  ]);
  await startSession(c, userId);
  await audit(c, practiceId, userId, "signup");
  return c.json({ ok: true });
});

app.post("/api/auth/login", async (c: C) => {
  if (!passwordAuthEnabled(c.env)) return c.json({ error: "Password log-in is off. Use the log-in page." }, 410);
  const b = await c.req.json<any>().catch(() => ({}));
  const email = String(b.email ?? "").trim().toLowerCase();
  const u = await c.env.DB.prepare("SELECT * FROM users WHERE email=? AND password_hash != ''").bind(email).first<any>();
  // Hash even when user is missing to keep timing uniform.
  const { hash } = await hashPassword(String(b.password ?? ""), u?.password_salt);
  if (!u || !safeEqual(hash, u.password_hash)) { await audit(c, u?.practice_id ?? null, u?.id ?? null, "login_failed"); return c.json({ error: "Incorrect email or password." }, 401); }
  await startSession(c, u.id);
  await audit(c, u.practice_id, u.id, "login");
  return c.json({ ok: true });
});

app.post("/api/auth/logout", async (c: C) => {
  const token = getCookie(c, "session");
  if (token) await c.env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await sha256Hex(token)).run();
  deleteCookie(c, "session", { path: "/" });
  return c.json({ ok: true });
});

app.use("/api/me", requireAuth); app.use("/api/account", requireAuth); app.use("/api/hipaa", requireAuth);
app.use("/api/summary", requireAuth); app.use("/api/claims/*", requireAuth); app.use("/api/claims", requireAuth);
app.use("/api/uploads", requireAuth); app.use("/api/files/*", requireAuth); app.use("/api/files", requireAuth);
app.use("/api/tokens/*", requireAuth); app.use("/api/tokens", requireAuth);
app.use("/api/connections/*", requireAuth); app.use("/api/connections", requireAuth);
app.use("/api/precheck", requireAuth);
app.use("/api/billing", requireAuth); app.use("/api/billing/*", requireAuth);

app.get("/api/me", async (c: C) => c.json({ user: c.get("user"), practice: c.get("practice"), hipaa_signed: await hipaaSigned(c), bonus_deadline: BONUS_DEADLINE }));

app.delete("/api/account", async (c: C) => {
  const b = await c.req.json<any>().catch(() => ({}));
  const u = c.get("user"), p = c.get("practice");
  if (b.confirm !== "DELETE") return c.json({ error: 'Type DELETE to confirm.' }, 400);
  const row = await c.env.DB.prepare("SELECT password_hash, password_salt FROM users WHERE id=?").bind(u.id).first<any>();
  if (row.password_hash) { // Clerk users have no local password; their verified session is the proof.
    const { hash } = await hashPassword(String(b.password ?? ""), row.password_salt);
    if (!safeEqual(hash, row.password_hash)) return c.json({ error: "Incorrect password." }, 403);
  }
  // Remove stored files, then every row belonging to the practice (cascades).
  const bucket = c.env.FILES;
  let cursor: string | undefined;
  if (bucket) do {
    const l = await bucket.list({ prefix: `${p.id}/`, cursor });
    if (l.objects.length) await bucket.delete(l.objects.map((o) => o.key));
    cursor = l.truncated ? l.cursor : undefined;
  } while (cursor);
  await audit(c, null, null, "account_deleted", `practice ${p.id}`); // no PHI, no link to deleted rows
  await c.env.DB.prepare("DELETE FROM audit_log WHERE practice_id=?").bind(p.id).run();
  await c.env.DB.prepare("DELETE FROM practices WHERE id=?").bind(p.id).run();
  deleteCookie(c, "session", { path: "/" });
  return c.json({ ok: true });
});

// ---------- HIPAA form ----------
app.get("/api/hipaa", async (c: C) => {
  const signed = await c.env.DB.prepare("SELECT signer_name, signer_title, entity_name, signed_at, form_version FROM hipaa_forms WHERE practice_id=? ORDER BY signed_at DESC LIMIT 1").bind(c.get("practice").id).first();
  return c.json({ form_version: FORM_VERSION, text: HIPAA_FORM_TEXT, entity_name: c.get("practice").name, signed });
});
app.post("/api/hipaa", async (c: C) => {
  const b = await c.req.json<any>().catch(() => ({}));
  const f = (k: string) => String(b[k] ?? "").trim();
  if (!f("signer_name") || !f("signer_title") || !f("signature")) return c.json({ error: "Name, title and signature are required." }, 400);
  if (f("signature").toLowerCase() !== f("signer_name").toLowerCase()) return c.json({ error: "Signature must match the signer's full name." }, 400);
  if (b.agree !== true) return c.json({ error: "You must check the agreement box." }, 400);
  const p = c.get("practice");
  await c.env.DB.prepare("INSERT INTO hipaa_forms (id,practice_id,form_version,entity_name,signer_name,signer_title,npi,signature,ip,user_agent) VALUES (?,?,?,?,?,?,?,?,?,?)")
    .bind(uid(), p.id, FORM_VERSION, f("entity_name") || p.name, f("signer_name"), f("signer_title"), f("npi") || null, f("signature"), ip(c), c.req.header("user-agent") ?? null).run();
  await audit(c, p.id, c.get("user").id, "hipaa_signed", FORM_VERSION);
  return c.json({ ok: true });
});

// ---------- dashboard ----------
app.get("/api/summary", async (c: C) => {
  const p = c.get("practice");
  const by = await c.env.DB.prepare("SELECT status, COUNT(*) n, COALESCE(SUM(denied_cents),0) cents FROM claims WHERE practice_id=? GROUP BY status").bind(p.id).all<any>();
  const conn = await c.env.DB.prepare("SELECT COUNT(*) n FROM connections WHERE practice_id=?").bind(p.id).first<any>();
  const files = await c.env.DB.prepare("SELECT COUNT(*) n FROM files WHERE practice_id=?").bind(p.id).first<any>();
  const toks = await c.env.DB.prepare("SELECT COUNT(*) n FROM api_tokens WHERE practice_id=?").bind(p.id).first<any>();
  const signed = await hipaaSigned(c);
  const split = await c.env.DB.prepare(`SELECT COALESCE(SUM(CASE WHEN carc IN (${PREAUTH_CARCS.map(() => "?").join(",")}) THEN denied_cents END),0) pre, COALESCE(SUM(CASE WHEN carc NOT IN (${PREAUTH_CARCS.map(() => "?").join(",")}) THEN denied_cents END),0) other FROM claims WHERE practice_id=?`).bind(...PREAUTH_CARCS, ...PREAUTH_CARCS, p.id).first<any>();
  return c.json({
    billing: { preauth_denied_cents: split!.pre, other_denied_cents: split!.other, ...feesAndCredit(split!.pre, split!.other, p.bonus_cents) },
    by_status: by.results,
    total_denied_cents: by.results.reduce((s, r) => s + r.cents, 0),
    recovered_cents: by.results.filter((r) => r.status === "paid").reduce((s, r) => s + r.cents, 0),
    specialty: p.specialty, specialty_label: SPECIALTY_LABELS[p.specialty] ?? "General / Other",
    bonus_cents: p.bonus_cents, bonus_deadline: BONUS_DEADLINE,
    steps: [
      { key: "account", label: "Create your account", done: true, href: null },
      { key: "hipaa", label: "Sign the HIPAA release form", done: signed, href: "/hipaa.html" },
      { key: "connect", label: "Connect your EHR / practice management / billing system", done: conn!.n > 0, href: "/integrations.html" },
      { key: "upload", label: "Upload your first denials", done: files!.n > 0, href: "/upload.html" },
      { key: "ai", label: "Connect an AI assistant (MCP)", done: toks!.n > 0, href: "/integrations.html#mcp" },
    ],
  });
});

app.get("/api/claims", async (c: C) => {
  const s = c.req.query("status");
  const p = c.get("practice").id;
  const q = s && (CLAIM_STATUSES as readonly string[]).includes(s)
    ? c.env.DB.prepare("SELECT * FROM claims WHERE practice_id=? AND status=? ORDER BY created_at DESC LIMIT 500").bind(p, s)
    : c.env.DB.prepare("SELECT * FROM claims WHERE practice_id=? ORDER BY created_at DESC LIMIT 500").bind(p);
  return c.json({ claims: (await q.all()).results });
});
app.post("/api/claims", async (c: C) => {
  const b = await c.req.json<any>().catch(() => ({}));
  if (!(await hipaaSigned(c))) return c.json({ error: "hipaa_required" }, 409);
  if (await needsBilling(c.env, c.get("practice").id)) return c.json({ error: "billing_required" }, 402);
  const claimId = String(b.claim_id ?? "").trim(), carc = String(b.carc ?? "").trim(), amt = Math.round(Number(b.denied_amount) * 100);
  if (!claimId || !carc || !(amt > 0)) return c.json({ error: "claim_id, carc and a positive denied_amount are required." }, 400);
  const i = carcInfo(carc);
  await importDenials(c.env, c.get("practice").id, [{ claim_id: claimId, payer_icn: String(b.payer_icn ?? ""), billed_cents: 0, paid_cents: 0, denied_cents: amt, carc, group: "CO", category: i.category, recommended_action: i.action }], "manual", null, b.payer, b.notes);
  c.executionCtx.waitUntil(flushUsage(c.env, c.get("practice").id).catch((e) => console.error("flushUsage", e)));
  return c.json({ ok: true });
});
app.patch("/api/claims/:id", async (c: C) => {
  const b = await c.req.json<any>().catch(() => ({}));
  if (b.status && !(CLAIM_STATUSES as readonly string[]).includes(b.status)) return c.json({ error: "invalid status" }, 400);
  const r = await c.env.DB.prepare("UPDATE claims SET status=COALESCE(?,status), notes=COALESCE(?,notes), updated_at=datetime('now') WHERE id=? AND practice_id=?")
    .bind(b.status ?? null, b.notes ?? null, c.req.param("id"), c.get("practice").id).run();
  return r.meta.changes ? c.json({ ok: true }) : c.json({ error: "not found" }, 404);
});
app.get("/api/claims/:id/appeal", async (c: C) => {
  const cl = await c.env.DB.prepare("SELECT * FROM claims WHERE id=? AND practice_id=?").bind(c.req.param("id"), c.get("practice").id).first<any>();
  return cl ? c.json({ letter: draftAppeal(cl, c.get("practice").name, c.get("practice").specialty) }) : c.json({ error: "not found" }, 404);
});

// ---------- uploads ----------
app.post("/api/uploads", async (c: C) => {
  if (!(await hipaaSigned(c))) return c.json({ error: "hipaa_required" }, 409);
  const p = c.get("practice");
  if (await needsBilling(c.env, p.id)) return c.json({ error: "billing_required" }, 402);
  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  if (!form || !(file instanceof File)) return c.json({ error: "Choose a file to upload." }, 400);
  if (file.size > MAX_UPLOAD) return c.json({ error: "File is larger than 25 MB." }, 413);
  const fileId = uid();
  const safeName = file.name.replace(/[^\w.\- ]/g, "_").slice(0, 120) || "upload";
  const key = `${p.id}/${fileId}/${safeName}`;
  const buf = await file.arrayBuffer();
  await c.env.FILES?.put(key, buf, { httpMetadata: { contentType: file.type || "application/octet-stream" } });
  let kind = "document", imported = 0, denials: Denial[] = [];
  const looksText = /\.(edi|835|txt|csv|x12)$/i.test(safeName) || file.type.startsWith("text/");
  if (looksText) {
    const t = new TextDecoder().decode(buf);
    try {
      if (looksLike835(t)) { kind = "835"; denials = parse835(t); }
      else if (/\.csv$/i.test(safeName)) { kind = "csv"; denials = parseCsv(t); }
    } catch (e: any) { await c.env.FILES?.delete(key); return c.json({ error: e.message }, 400); }
  }
  await c.env.DB.prepare("INSERT INTO files (id,practice_id,r2_key,filename,content_type,size,kind) VALUES (?,?,?,?,?,?,?)")
    .bind(fileId, p.id, key, safeName, file.type || null, file.size, kind).run();
  if (denials.length) {
    imported = await importDenials(c.env, p.id, denials, "upload", fileId);
    await c.env.DB.prepare("UPDATE files SET claims_imported=? WHERE id=?").bind(imported, fileId).run();
    c.executionCtx.waitUntil(flushUsage(c.env, p.id).catch((e) => console.error("flushUsage", e)));
  }
  await audit(c, p.id, c.get("user").id, "file_uploaded", `${kind} ${fileId}`);
  return c.json({ ok: true, file_id: fileId, kind, claims_imported: imported, denied_cents: denials.reduce((s, d) => s + d.denied_cents, 0) });
});
app.get("/api/files", async (c: C) =>
  c.json({ files: (await c.env.DB.prepare("SELECT id,filename,kind,size,claims_imported,created_at FROM files WHERE practice_id=? ORDER BY created_at DESC LIMIT 200").bind(c.get("practice").id).all()).results }));
app.get("/api/files/:id/download", async (c: C) => {
  const f = await c.env.DB.prepare("SELECT r2_key, filename, content_type FROM files WHERE id=? AND practice_id=?").bind(c.req.param("id"), c.get("practice").id).first<any>();
  if (!f) return c.json({ error: "not found" }, 404);
  if (!c.env.FILES) return c.json({ error: "Original file storage is not enabled on this deployment; the claims it contained were imported." }, 404);
  const o = await c.env.FILES.get(f.r2_key);
  if (!o) return c.json({ error: "not found" }, 404);
  await audit(c, c.get("practice").id, c.get("user").id, "file_downloaded", c.req.param("id"));
  return new Response(o.body, { headers: { "content-type": f.content_type || "application/octet-stream", "content-disposition": `attachment; filename="${f.filename}"`, "x-content-type-options": "nosniff" } });
});

// ---------- MCP API tokens ----------
app.get("/api/tokens", async (c: C) =>
  c.json({ tokens: (await c.env.DB.prepare("SELECT id,name,token_prefix,created_at,last_used_at FROM api_tokens WHERE practice_id=?").bind(c.get("practice").id).all()).results }));
app.post("/api/tokens", async (c: C) => {
  const b = await c.req.json<any>().catch(() => ({}));
  const token = "dop_" + randomHex(24);
  await c.env.DB.prepare("INSERT INTO api_tokens (id,practice_id,name,token_hash,token_prefix) VALUES (?,?,?,?,?)")
    .bind(uid(), c.get("practice").id, String(b.name || "AI assistant").slice(0, 60), await sha256Hex(token), token.slice(0, 8)).run();
  await audit(c, c.get("practice").id, c.get("user").id, "mcp_token_created");
  return c.json({ token, mcp_url: new URL("/mcp", c.req.url).toString() }); // shown once
});
app.delete("/api/tokens/:id", async (c: C) => {
  await c.env.DB.prepare("DELETE FROM api_tokens WHERE id=? AND practice_id=?").bind(c.req.param("id"), c.get("practice").id).run();
  return c.json({ ok: true });
});

/** Machine auth for AI agents: `Authorization: Bearer dop_…` (practice API key) or a Clerk session token. */
async function bearerPractice(c: C) {
  const auth = c.req.header("authorization") ?? "";
  const tok = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  let row: any = null;
  if (tok.startsWith("dop_")) {
    row = await c.env.DB.prepare("SELECT t.id, p.id pid, p.name pname, p.specialty FROM api_tokens t JOIN practices p ON p.id=t.practice_id WHERE t.token_hash=?").bind(await sha256Hex(tok)).first<any>();
  } else if (tok && clerkEnabled(c.env)) {
    // A signed-in Clerk user's session token also works (e.g. a first-party MCP client).
    const claims = await verifyClerkToken(c.env, tok, new URL(c.req.url).origin);
    if (claims) row = await c.env.DB.prepare("SELECT NULL id, p.id pid, p.name pname, p.specialty FROM users u JOIN practices p ON p.id=u.practice_id WHERE u.clerk_user_id=?").bind(claims.sub).first<any>();
  }
  if (row?.id) c.executionCtx.waitUntil(c.env.DB.prepare("UPDATE api_tokens SET last_used_at=datetime('now') WHERE id=?").bind(row.id).run());
  return row as null | { id: string | null; pid: string; pname: string; specialty: string | null };
}
const hipaaSignedFor = async (env: Env, practiceId: string) =>
  !!(await env.DB.prepare("SELECT 1 x FROM hipaa_forms WHERE practice_id=? AND form_version=?").bind(practiceId, FORM_VERSION).first());

app.all("/mcp", async (c: C) => {
  if (c.req.method === "GET") return c.json({ error: "Use POST with a JSON-RPC body." }, 405);
  if (c.req.method !== "POST") return c.json({ error: "method not allowed" }, 405);
  const row = await bearerPractice(c);
  if (!row) return c.json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Unauthorized: send 'Authorization: Bearer <token>'" } }, 401);
  if (!(await hipaaSignedFor(c.env, row.pid))) return c.json({ jsonrpc: "2.0", id: null, error: { code: -32002, message: "HIPAA release form not signed" } }, 403);
  if (await needsBilling(c.env, row.pid)) return c.json({ jsonrpc: "2.0", id: null, error: { code: -32003, message: "Billing required: start a subscription at /billing.html" } }, 402);
  const body = await c.req.json<any>().catch(() => null);
  if (!body) return c.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
  const out = await handleMcp(c.env, row.pid, row.pname, body, row.specialty ?? "other");
  c.executionCtx.waitUntil(flushUsage(c.env, row.pid).catch((e) => console.error("flushUsage", e)));
  return out === null || (Array.isArray(out) && !out.length) ? new Response(null, { status: 202 }) : c.json(out);
});

// ---------- claim-check API for AI agents (v1) ----------
// Discovery, rules and schema are public. POST /api/v1/check needs a Bearer API key (or Clerk token, or a signed-in
// browser session), a signed HIPAA release, and (when BILLING_REQUIRED=true) an active subscription. Nothing is stored.
app.get("/api/v1", (c: C) => c.json({
  service: "proclaim", engine_version: ENGINE_VERSION,
  about: "Pre-submission claim checks for AI agents: send a CMS-1500/837P or UB-04/837I claim as JSON or a raw X12 837 file, get a verdict, findings, likely CARC/RARC codes, dollars at risk and fixes.",
  auth: "Authorization: Bearer dop_... (create a key at /integrations.html#mcp) or a Clerk session token",
  endpoints: {
    check: { method: "POST", path: "/api/v1/check", body: "claim | claim[] | { claim } | { claims: [...], options?: { ncci_ptp?, mue? } } | raw ANSI X12 5010 837P/837I text", max_claims: MAX_BATCH },
    rules: { method: "GET", path: "/api/v1/rules" }, schema: { method: "GET", path: "/api/v1/schema" },
    mcp: { method: "POST", path: "/mcp", tools: ["check_claim", "check_claims", "list_check_rules", "get_claim_schema"] },
  },
}));
app.get("/api/v1/rules", (c: C) => c.json(rulesCatalog()));
app.get("/api/v1/schema", (c: C) => c.json(CLAIM_SCHEMA));
app.post("/api/v1/check", async (c: C) => {
  let pid: string | null = null, userId: string | null = null;
  const bearer = (c.req.header("authorization") ?? "").startsWith("Bearer ");
  if (bearer) pid = (await bearerPractice(c))?.pid ?? null;
  else {
    const res = await requireAuth(c, async () => {});
    if (res) return res; // 401/403 from the session check
    pid = c.get("practice").id; userId = c.get("user").id;
  }
  if (!pid) return c.json({ error: "unauthenticated", hint: "send Authorization: Bearer dop_..." }, 401);
  if (!(await hipaaSignedFor(c.env, pid))) return c.json({ error: "hipaa_required", hint: "sign the HIPAA release at /hipaa.html" }, 403);
  if (await needsBilling(c.env, pid)) return c.json({ error: "billing_required", hint: "start a subscription at /billing.html" }, 402);
  const text = await c.req.text().catch(() => "");
  if (text.length > MAX_UPLOAD) return c.json({ error: "Body is larger than 25 MB." }, 413);
  // Raw ANSI X12 837P/837I (an uploaded claim file) or the JSON claim contract.
  let body: any, source: null | { format: "x12"; transaction: string; test_file: boolean; interchange_control: string | null; warnings: string[] } = null;
  if (looksLike837(text)) {
    let parsed;
    try { parsed = parse837(text); } catch (e: any) { return c.json({ error: e.message }, 400); }
    if (!parsed.claims.length) return c.json({ error: "No claims (CLM segments) found in the 837 file.", warnings: parsed.warnings }, 422);
    if (parsed.claims.length > MAX_BATCH) return c.json({ error: `The file has ${parsed.claims.length} claims; send at most ${MAX_BATCH} per request.` }, 413);
    const { claims, ...meta } = parsed;
    body = { claims }; source = { format: "x12", ...meta };
  } else {
    try { body = JSON.parse(text); } catch { return c.json({ error: "Body must be JSON or an ANSI X12 837 file." }, 400); }
  }
  const out = checkRequest(body);
  if (!out.ok) return c.json({ error: out.error, errors: out.errors }, out.status);
  await audit(c, pid, userId, "claim_check", `${source ? "837 " : ""}${out.result.claims} claims, ${out.result.fix_before_submit} to fix`);
  return c.json(source ? { ...out.result, source } : out.result);
});

// ---------- EZ quick connect ----------
const SYSTEMS = ["Epic", "athenahealth", "eClinicalWorks", "NextGen", "Tebra (Kareo)", "AdvancedMD", "Practice Fusion", "ModMed", "Greenway", "CareCloud", "DrChrono", "Waystar", "Availity", "Change Healthcare", "Office Ally", "Other"];
const CATEGORIES = ["EHR", "EMR", "Practice management", "Third-party billing", "Clearinghouse"];
app.get("/api/connection-options", (c) => c.json({ systems: SYSTEMS, categories: CATEGORIES }));

app.get("/api/connections", async (c: C) =>
  c.json({ connections: (await c.env.DB.prepare("SELECT id,system_name,category,contact_email,status,link_expires_at,ingest_key_prefix,created_at FROM connections WHERE practice_id=? ORDER BY created_at DESC").bind(c.get("practice").id).all()).results }));

async function issueLink(c: C, connId: string) {
  const link = randomHex(24), ingest = "dopi_" + randomHex(24);
  await c.env.DB.prepare("UPDATE connections SET link_hash=?, link_expires_at=?, ingest_key_hash=?, ingest_key_prefix=?, updated_at=datetime('now') WHERE id=?")
    .bind(await sha256Hex(link), isoPlus(7 * 864e5), await sha256Hex(ingest), ingest.slice(0, 9), connId).run();
  const origin = new URL(c.req.url).origin;
  return { connect_url: `${origin}/connect/${link}`, ingest_url: `${origin}/api/ingest`, ingest_key: ingest, expires_in_days: 7 };
}
app.post("/api/connections", async (c: C) => {
  const b = await c.req.json<any>().catch(() => ({}));
  const sys = String(b.system_name ?? "").trim().slice(0, 80), cat = String(b.category ?? "");
  if (!sys || !CATEGORIES.includes(cat)) return c.json({ error: "Choose a system and category." }, 400);
  const id = uid();
  await c.env.DB.prepare("INSERT INTO connections (id,practice_id,system_name,category,contact_email) VALUES (?,?,?,?,?)").bind(id, c.get("practice").id, sys, cat, b.contact_email ? String(b.contact_email).slice(0, 120) : null).run();
  await audit(c, c.get("practice").id, c.get("user").id, "connection_created", sys);
  return c.json({ id, ...(await issueLink(c, id)) });
});
app.post("/api/connections/:id/link", async (c: C) => {
  const own = await c.env.DB.prepare("SELECT 1 x FROM connections WHERE id=? AND practice_id=?").bind(c.req.param("id"), c.get("practice").id).first();
  if (!own) return c.json({ error: "not found" }, 404);
  return c.json(await issueLink(c, c.req.param("id") ?? ""));
});
app.delete("/api/connections/:id", async (c: C) => {
  await c.env.DB.prepare("DELETE FROM connections WHERE id=? AND practice_id=?").bind(c.req.param("id"), c.get("practice").id).run();
  return c.json({ ok: true });
});

// Public, token-gated page + API used by the practice's EHR admin / biller.
const connByLink = async (c: C, token: string) =>
  c.env.DB.prepare("SELECT c.id, c.system_name, c.category, c.status, p.name practice FROM connections c JOIN practices p ON p.id=c.practice_id WHERE c.link_hash=? AND c.link_expires_at > ?")
    .bind(await sha256Hex(token), new Date().toISOString()).first<any>();
app.get("/connect/:token", async (c: C) => c.env.ASSETS.fetch(new Request(new URL("/connect-link.html", c.req.url))));
app.get("/api/connect/:token", async (c: C) => {
  const r = await connByLink(c, c.req.param("token") ?? "");
  return r ? c.json({ practice: r.practice, system_name: r.system_name, category: r.category, status: r.status }) : c.json({ error: "This link is invalid or has expired." }, 404);
});
app.post("/api/connect/:token", async (c: C) => {
  const r = await connByLink(c, c.req.param("token") ?? "");
  if (!r) return c.json({ error: "This link is invalid or has expired." }, 404);
  const b = await c.req.json<any>().catch(() => ({}));
  const creds = { method: String(b.method ?? "").slice(0, 40), host: String(b.host ?? "").slice(0, 200), username: String(b.username ?? "").slice(0, 200), password: String(b.password ?? "").slice(0, 500), client_id: String(b.client_id ?? "").slice(0, 200), client_secret: String(b.client_secret ?? "").slice(0, 500), notes: String(b.notes ?? "").slice(0, 1000) };
  if (!creds.method) return c.json({ error: "Choose a connection method." }, 400);
  try {
    await c.env.DB.prepare("UPDATE connections SET enc_credentials=?, status='credentials_received', updated_at=datetime('now') WHERE id=?").bind(await encryptJson(c.env, creds), r.id).run();
  } catch { return c.json({ error: "Server is not configured to store credentials securely yet." }, 500); }
  await audit(c, null, null, "connection_credentials_received", r.id);
  return c.json({ ok: true });
});

// Push ingestion for connected systems (X-Ingest-Key). Accepts raw 835 text or JSON {claims:[...]}.
app.post("/api/ingest", async (c: C) => {
  const key = c.req.header("x-ingest-key") ?? "";
  const conn = key ? await c.env.DB.prepare("SELECT id, practice_id FROM connections WHERE ingest_key_hash=?").bind(await sha256Hex(key)).first<any>() : null;
  if (!conn) return c.json({ error: "invalid ingest key" }, 401);
  if (!(await c.env.DB.prepare("SELECT 1 x FROM hipaa_forms WHERE practice_id=? AND form_version=?").bind(conn.practice_id, FORM_VERSION).first())) return c.json({ error: "hipaa_required" }, 403);
  if (await needsBilling(c.env, conn.practice_id)) return c.json({ error: "billing_required" }, 402);
  const raw = await c.req.text();
  let denials: Denial[] = [];
  try {
    if (looksLike835(raw)) denials = parse835(raw);
    else {
      const j = JSON.parse(raw);
      denials = (j.claims ?? []).map((x: any) => { const i = carcInfo(String(x.carc)); return { claim_id: String(x.claim_id), payer_icn: String(x.payer_icn ?? ""), billed_cents: Math.round(Number(x.billed ?? 0) * 100), paid_cents: Math.round(Number(x.paid ?? 0) * 100), denied_cents: Math.round(Number(x.denied) * 100), carc: String(x.carc), group: "CO", category: i.category, recommended_action: i.action }; });
    }
  } catch { return c.json({ error: "Body must be X12 835 text or JSON {claims:[{claim_id,carc,denied}]}" }, 400); }
  const n = await importDenials(c.env, conn.practice_id, denials, "ingest", null);
  c.executionCtx.waitUntil(flushUsage(c.env, conn.practice_id).catch((e) => console.error("flushUsage", e)));
  await c.env.DB.prepare("UPDATE connections SET status='connected', updated_at=datetime('now') WHERE id=?").bind(conn.id).run();
  return c.json({ ok: true, claims_imported: n });
});

// ---------- pre-submission check (visit level vs note, missed add-ons, modifier 25) ----------
// Visit notes are PHI, so the HIPAA release must be signed first. Nothing is stored; suggestions only.
app.post("/api/precheck", async (c: C) => {
  if (!(await hipaaSigned(c))) return c.json({ error: "sign the HIPAA release first" }, 409);
  const body = await c.req.json<{ visits?: Visit[] } | Visit[]>().catch(() => null);
  const visits: Visit[] = Array.isArray(body) ? body : body?.visits ?? [];
  if (!Array.isArray(visits) || !visits.length) return c.json({ error: "send { visits: [...] }" }, 400);
  if (visits.length > 500) return c.json({ error: "max 500 visits per request" }, 400);
  const bad = visits.find((v) => !v || typeof v.visit_id !== "string" || typeof v.note !== "string" || !Array.isArray(v.billed) || !["new", "established"].includes(v.patient_type));
  if (bad) return c.json({ error: "each visit needs visit_id, patient_type (new|established), billed [codes] and note" }, 400);
  const out = precheckBatch(visits);
  await audit(c, c.get("practice").id, c.get("user").id, "precheck", `${out.visits} visits, ${out.visits_flagged} flagged`);
  return c.json(out);
});

// ---------- billing (Stripe) ----------
app.get("/api/billing", async (c: C) => {
  const p = c.get("practice");
  const a = await billingAccount(c.env, p.id);
  const pending = await c.env.DB.prepare("SELECT COUNT(*) n, COALESCE(SUM(denied_cents),0) cents FROM usage_ledger WHERE practice_id=? AND reported_at IS NULL").bind(p.id).first<any>();
  return c.json({
    enabled: stripeConfigured(c.env), required: billingRequired(c.env),
    status: a?.status ?? "none", current_period_end: a?.current_period_end ?? null, has_customer: !!a?.stripe_customer_id,
    bonus_cents: p.bonus_cents, bonus_credit_applied_cents: a?.bonus_credit_applied_cents ?? 0,
    unreported_usage: { events: pending.n, denied_cents: pending.cents },
    pricing: { preauth_rate: 0.03, other_rate: 1 / 3 },
  });
});
app.post("/api/billing/checkout", async (c: C) => {
  if (!stripeConfigured(c.env)) return c.json({ error: "Billing is not configured yet." }, 503);
  if (await hasActiveSubscription(c.env, c.get("practice").id)) return c.json({ error: "You already have an active subscription." }, 409);
  const s = await createCheckout(c.env, c.get("practice"), c.get("user").email, new URL(c.req.url).origin);
  await audit(c, c.get("practice").id, c.get("user").id, "billing_checkout_started");
  return c.json({ url: s.url });
});
app.post("/api/billing/portal", async (c: C) => {
  if (!stripeConfigured(c.env)) return c.json({ error: "Billing is not configured yet." }, 503);
  const s = await createPortal(c.env, c.get("practice").id, new URL(c.req.url).origin);
  return s ? c.json({ url: s.url }) : c.json({ error: "No billing account yet. Start a subscription first." }, 404);
});
app.post("/api/stripe/webhook", async (c: C) => {
  if (!c.env.STRIPE_WEBHOOK_SECRET) return c.json({ error: "webhook not configured" }, 503);
  const payload = await c.req.text();
  if (!(await verifyStripeSignature(payload, c.req.header("stripe-signature") ?? "", c.env.STRIPE_WEBHOOK_SECRET))) return c.json({ error: "bad signature" }, 400);
  const event = JSON.parse(payload);
  try { return c.json(await handleStripeEvent(c.env, event)); }
  catch (e) {
    console.error("stripe webhook", event.type, e);
    await c.env.DB.prepare("DELETE FROM stripe_events WHERE id=?").bind(event.id).run(); // let Stripe retry
    return c.json({ error: "handler failed" }, 500);
  }
});

app.notFound((c) => (c.req.path.startsWith("/api/") ? c.json({ error: "not found" }, 404) : c.env.ASSETS.fetch(c.req.raw)));
app.onError((e, c) => { console.error(e); return c.json({ error: "Internal error" }, 500); });
export default {
  fetch: app.fetch,
  // Optional cron (add "triggers": { "crons": ["*/15 * * * *"] } to wrangler.jsonc): retries usage reports.
  async scheduled(_e: ScheduledController, env: Env, ctx: ExecutionContext) { ctx.waitUntil(flushAllUsage(env)); },
} satisfies ExportedHandler<Env>;
