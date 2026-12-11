// Scores the claim checker against the answer key in the synthetic claims.
// Usage: node --experimental-strip-types synthetic/score-2026-12-11.mjs [label] [--precheck-only] [--range=1-700]
//   --precheck-only : run only src/precheck.ts on CMS-1500 claims (the checker as it was before this work)
//   --range=a-b     : score only claims a..b (for a tuning set vs a held-out set)
//   --precheck-file=p : with --precheck-only, score the pre-check at path p instead of src/precheck.ts
//   --data=file     : claims file in synthetic/data/ (default claims-2026-12-11.json)
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const args = process.argv.slice(2);
const label = args.find((a) => !a.startsWith("--")) ?? "run";
const precheckOnly = args.includes("--precheck-only");
const range = args.find((a) => a.startsWith("--range="))?.slice(8).split("-").map(Number);
const file = args.find((a) => a.startsWith("--data="))?.slice(7) ?? "claims-2026-12-11.json";
const { claims: all } = JSON.parse(readFileSync(new URL(`./data/${file}`, import.meta.url), "utf8"));
const claims = range ? all.slice(range[0] - 1, range[1]) : all;

let check;
if (precheckOnly) {
  // --precheck-file=path scores another version, e.g. the one before this work:
  //   git show origin/precheck-first-check-2026-11-27:src/precheck.ts > /tmp/precheck-before.ts
  const file = args.find((a) => a.startsWith("--precheck-file="))?.slice(16);
  const { precheckVisit } = await import(file ? new URL(`file://${file}`).href : "../src/precheck.ts");
  check = (c) => (c.form === "CMS-1500" ? precheckVisit({ ...c.visit, diagnoses: undefined }).flags.map((f) => `${f.type}:${f.code}`) : []);
} else {
  const { checkClaim } = await import("../src/claimcheck.ts");
  // Test-only NCCI/MUE table (placeholders, see the file); real CMS tables load the same way.
  const { ptp, mue } = JSON.parse(readFileSync(new URL("./rules/ncci-mue-test-table-2026-12-11.json", import.meta.url), "utf8"));
  check = (c) => checkClaim(c, { ptp, mue }).flags.map((f) => (f.type === "claim_error" ? `claim_error:${f.rule}` : `${f.type}:${f.code}`));
}

const kind = (k) => (k.startsWith("claim_error:") ? k : k.split(":")[0]);
const stats = {};
const bump = (k, f) => ((stats[k] ??= { tp: 0, fp: 0, fn: 0 })[f]++);
const misses = [];
let exact = 0, cleanOk = 0, cleanTotal = 0, errCaught = 0, errTotal = 0;
for (const c of claims) {
  const want = new Set(c.expected.flags);
  const got = new Set(check(c));
  for (const k of got) bump(kind(k), want.has(k) ? "tp" : "fp");
  for (const k of want) if (!got.has(k)) bump(kind(k), "fn");
  const same = want.size === got.size && [...want].every((k) => got.has(k));
  if (same) exact++;
  else misses.push({ claim_id: c.claim_id, scenario: c.expected.scenario, want: [...want], got: [...got] });
  if (!want.size) { cleanTotal++; if (!got.size) cleanOk++; } else { errTotal++; if ([...want].some((k) => got.has(k))) errCaught++; }
}
const pct = (a, b) => (b ? Math.round((1000 * a) / b) / 10 : null);
const rows = Object.entries(stats).sort().map(([k, s]) => ({ check: k, ...s, precision: pct(s.tp, s.tp + s.fp), recall: pct(s.tp, s.tp + s.fn) }));
const tot = rows.reduce((a, r) => ({ tp: a.tp + r.tp, fp: a.fp + r.fp, fn: a.fn + r.fn }), { tp: 0, fp: 0, fn: 0 });
const summary = {
  label, mode: precheckOnly ? "precheck-only" : "claimcheck", claims: claims.length,
  exact_match: exact, exact_match_pct: pct(exact, claims.length),
  clean_claims_passed: `${cleanOk}/${cleanTotal}`, error_claims_caught: `${errCaught}/${errTotal}`,
  overall: { ...tot, precision: pct(tot.tp, tot.tp + tot.fp), recall: pct(tot.tp, tot.tp + tot.fn) },
  by_check: rows,
};
const OUT = new URL("./results/", import.meta.url);
mkdirSync(OUT, { recursive: true });
writeFileSync(new URL(`score-${label}.json`, OUT), JSON.stringify({ ...summary, misses }, null, 1));
console.log(`${label}: ${claims.length} claims, exact ${summary.exact_match_pct}%, precision ${summary.overall.precision}%, recall ${summary.overall.recall}%, clean passed ${summary.clean_claims_passed}, error claims caught ${summary.error_claims_caught}`);
for (const r of rows) console.log(`  ${r.check.padEnd(34)} tp ${String(r.tp).padStart(4)} fp ${String(r.fp).padStart(4)} fn ${String(r.fn).padStart(4)}  P ${r.precision ?? "-"}  R ${r.recall ?? "-"}`);
