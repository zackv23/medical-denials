// Tests the agent-facing claim-check engine (src/engine.ts) on the synthetic claims and, when present,
// on the real-format CMS test set (synthetic/data/cms-*.json).
// Run: node --experimental-strip-types --no-warnings scripts/engine-test-2026-12-20.mjs
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { checkRequest, runCheck, validateClaim, normalizeClaim, RULES, rulesCatalog, CLAIM_SCHEMA } from "../src/engine.ts";

const root = new URL("../synthetic/", import.meta.url);
const load = (p) => JSON.parse(readFileSync(new URL(p, root), "utf8"));
const { ptp, mue } = load("rules/ncci-mue-test-table-2026-12-11.json");
let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.log("FAIL " + name + (detail !== undefined ? "  -> " + JSON.stringify(detail).slice(0, 600) : "")); } };
const key = (f) => (f.kind === "claim_error" ? `claim_error:${f.rule}` : `${f.rule}:${f.suggested_code}`);

for (const file of ["claims-2026-12-11.json", "holdout-seed777-2026-12-11.json"]) {
  const { claims } = load(`data/${file}`);
  const parts = [0, 500].map((s) => checkRequest({ claims: claims.slice(s, s + 500), options: { ncci_ptp: ptp, mue } }));
  ok(`${file}: batches run`, parts.every((p) => p.ok), parts.find((p) => !p.ok));
  if (!parts.every((p) => p.ok)) continue;
  const results = parts.flatMap((p) => p.result.results);
  const R = { results, ready: results.filter((x) => x.verdict === "ready").length, fix_before_submit: results.filter((x) => x.verdict === "fix_before_submit").length,
    review: results.filter((x) => x.verdict === "review").length, dollars_at_risk: Math.round(results.reduce((n, x) => n + x.dollars_at_risk, 0) * 100) / 100 };
  let exact = 0, verdictOk = 0, carcOk = 0, carcTotal = 0, riskOk = 0;
  const truth = file.startsWith("claims") ? load("results/835-compare-2026-12-11.json").truth : null;
  R.results.forEach((res, i) => {
    const c = claims[i];
    const want = new Set(c.expected.flags), got = new Set(res.findings.map(key));
    if (want.size === got.size && [...want].every((k) => got.has(k))) exact++;
    const critOrHigh = c.expected.flags.some((f) => { const id = f.startsWith("claim_error:") ? f.slice(12) : f.split(":")[0]; return ["critical", "high"].includes(RULES[id]?.severity); });
    const wantVerdict = !want.size ? "ready" : critOrHigh ? "fix_before_submit" : "review";
    if (res.verdict === wantVerdict) verdictOk++;
    if (res.dollars_at_risk >= 0 && res.dollars_at_risk <= res.billed + 0.005 && (res.verdict !== "ready" || res.dollars_at_risk === 0)) riskOk++;
    // The synthetic 835s answer every seeded error with a CARC; the engine's predicted CARCs must cover them.
    const t = truth?.[c.claim_id];
    if (t && t.denied && !t.unseen) { carcTotal++; if (t.carcs.every((x) => res.predicted_carcs.includes(x))) carcOk++; }
  });
  const n = claims.length;
  console.log(`${file}: ${n} claims, exact ${exact}/${n}, verdict ${verdictOk}/${n}, ready ${R.ready}, fix ${R.fix_before_submit}, review ${R.review}, at risk $${R.dollars_at_risk}` + (truth ? `, 835 CARCs predicted ${carcOk}/${carcTotal}` : ""));
  ok(`${file}: findings match answer key on every claim`, exact === n, { exact, n });
  ok(`${file}: verdict right on every claim`, verdictOk === n, { verdictOk, n });
  ok(`${file}: dollars at risk within billed`, riskOk === n, { riskOk, n });
  if (truth) ok(`${file}: predicted CARCs cover the 835 denials`, carcOk === carcTotal, { carcOk, carcTotal });
}

// ---- contract checks ----
const { claims } = load("data/claims-2026-12-11.json");
const clean = claims.find((c) => !c.expected.flags.length && c.form === "CMS-1500");
ok("every claimcheck rule has a catalog entry", ["missing_member_id", "ncci_ptp", "mue_exceeded", "missing_qw", "code_pair", "missing_payer_id", "missed_addon", "under_coded", "over_coded", "missing_modifier"].every((r) => RULES[r]));
ok("catalog lists all rules", rulesCatalog().rules.length === Object.keys(RULES).length);
ok("schema requires lines", CLAIM_SCHEMA.required.includes("lines"));
ok("every synthetic claim passes validation", claims.every((c) => validateClaim(normalizeClaim(c)).length === 0));
let o = checkRequest(clean); ok("bare claim accepted", o.ok && o.result.results[0].verdict === "ready" && o.result.results[0].summary.startsWith("No issues"), o);
o = checkRequest({ claim: clean }); ok("{ claim } accepted", o.ok && o.result.claims === 1);
o = checkRequest([clean, clean]); ok("array accepted", o.ok && o.result.claims === 2);
o = checkRequest({}); ok("empty body -> 400", !o.ok && o.status === 400);
o = checkRequest({ claims: Array(501).fill(clean) }); ok("over 500 -> 400", !o.ok && o.status === 400);
o = checkRequest({ claim: { ...clean, form: "1500", lines: [{ cpt: 99213 }] } });
ok("bad shape -> 422 with JSON paths", !o.ok && o.status === 422 && o.errors.some((e) => e.path === "claim.form") && o.errors.some((e) => e.path === "claim.lines[0].dos_from"), o);
o = checkRequest({ claims: [clean], options: { ncci_ptp: "nope" } }); ok("bad options -> 422", !o.ok && o.status === 422);
// agent-friendly input: modifiers as a string, charges as strings
const loose = structuredClone(clean); loose.lines[0].modifiers = "25"; loose.lines[0].charge = String(loose.lines[0].charge);
o = checkRequest(loose); ok("string modifiers/charges normalized", o.ok, o);
// seeded critical error: whole claim at risk, CARC 31
const noMember = structuredClone(clean); noMember.subscriber.member_id = "";
let res = runCheck(noMember);
ok("missing member id: critical, CARC 31, whole claim at risk", res.verdict === "fix_before_submit" && res.denial_risk === "high" && res.predicted_carcs.includes("31") && res.dollars_at_risk === res.billed, res);
// line-level denial: only the QW line is at risk
const qw = claims.find((c) => c.expected.flags.includes("claim_error:missing_qw"));
if (qw) { res = runCheck(qw); const f = res.findings.find((x) => x.rule === "missing_qw"); ok("missing QW: high, one line, CARC 4", f && f.severity === "high" && f.lines.length === 1 && f.predicted_carc === "4" && f.dollars_at_risk > 0, f); }
// coding-only finding: review, claim pays
const under = claims.find((c) => c.expected.flags.length && c.expected.flags.every((f) => f.startsWith("under_coded") || f.startsWith("missed_addon")));
if (under) { res = runCheck(under); ok("under-coded only: review, $0 at risk", res.verdict === "review" && res.dollars_at_risk === 0 && res.denial_risk === "none", res); }

// ---- real-format CMS test sets (built by synthetic/cms/build-cms-testset-2026-12-20.mjs) ----
for (const f of existsSync(new URL("data/", root)) ? readdirSync(new URL("data/", root)).filter((x) => /^cms-.*\.json$/.test(x)) : []) {
  const set = load(`data/${f}`);
  const out = checkRequest({ claims: set.claims });
  ok(`${f}: batch runs`, out.ok, out.ok ? undefined : out);
  if (!out.ok) continue;
  let exact = 0;
  const misses = [];
  out.result.results.forEach((res, i) => {
    const want = new Set(set.claims[i].expected.flags), got = new Set(res.findings.map(key));
    if (want.size === got.size && [...want].every((k) => got.has(k))) exact++; else misses.push({ id: res.claim_id, want: [...want], got: [...got] });
  });
  console.log(`${f}: ${set.claims.length} claims, exact ${exact}/${set.claims.length}, ready ${out.result.ready}, fix ${out.result.fix_before_submit}, review ${out.result.review}`);
  ok(`${f}: findings match the expected flags`, exact === set.claims.length, misses.slice(0, 5));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
