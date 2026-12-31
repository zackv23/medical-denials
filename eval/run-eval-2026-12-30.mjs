// Proclaim accuracy evaluation (2026-12-30).
// Scores both checkers on every labeled set in the repo:
//   web  = the Cloudflare Worker engine (src/engine.ts: /api/v1/check, MCP check_claim), default config (no licensed NCCI/MUE tables)
//   platform = the Railway platform's pre-claim rules (platform/backend/app/rules.py), run on each claim written as an X12 837 file
// Run: node --experimental-strip-types --no-warnings eval/run-eval-2026-12-30.mjs   (needs python3; writes eval/results/)
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCheck, RULES } from "../src/engine.ts";
import { to837 } from "./lib/to837.mjs";
import { wilson } from "./lib/stats.mjs";

const root = new URL("../", import.meta.url).pathname;
const read = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));
const OUT = join(root, "eval/results");
mkdirSync(OUT, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), "proclaim-eval-"));
const r2 = (x) => Math.round(x * 100) / 100;

// ---------- checkers ----------
const WEB_DENIAL = new Set(["critical", "high"]);
function web(claims) {
  const out = {};
  for (const c of claims) {
    const x = structuredClone(c);
    // A claim labeled "CLIA number missing" sends it blank, the way the 837 parser reports a lab claim with no REF*X4.
    if (c._no_clia && x.lines.some((l) => /^8\d{4}$/.test(l.cpt))) x.claim_info.clia = "";
    delete x._no_clia;
    const r = runCheck(x);
    const denial = r.findings.filter((f) => WEB_DENIAL.has(f.severity));
    out[c.claim_id] = { flagged: denial.length > 0, any: r.findings.length > 0, rules: denial.map((f) => f.rule), carcs: [...new Set(denial.map((f) => f.predicted_carc).filter(Boolean))], at_risk: r.dollars_at_risk };
  }
  return out;
}
const PLAT_DENIAL = new Set(["high", "medium"]);
function platform(claims, name) {
  // Every claim carries its account number = claim_id in CLM01. Labs get a CLIA number unless the label says it is missing.
  const prepped = claims.map((c) => {
    const x = structuredClone(c);
    x.patient = { ...x.patient, account_number: c.claim_id };
    if (x.claim_info.clia === undefined && !c._no_clia && x.lines.some((l) => /^8\d{4}$/.test(l.cpt))) x.claim_info.clia = "99D9999999";
    return x;
  });
  const files = to837(prepped);
  const out = {};
  for (const [kind, text] of Object.entries(files)) {
    const f = join(tmp, `${name}-${kind}.txt`);
    writeFileSync(f, text);
    const res = JSON.parse(execFileSync("python3", [join(root, "eval/run-platform.py"), f], { maxBuffer: 1 << 28 }).toString());
    for (const [id, r] of Object.entries(res)) {
      const denial = r.findings.filter((x) => PLAT_DENIAL.has(x.severity));
      out[id] = { flagged: denial.length > 0, any: r.findings.length > 0, rules: denial.map((x) => x.rule), carcs: [...new Set(denial.map((x) => x.carc).filter(Boolean))], at_risk: r2(denial.reduce((s, x) => s + (x.charge_at_risk || 0), 0)) };
    }
  }
  return out;
}

// ---------- scoring ----------
// items: [{ id, denial: bool, group: reason or rule, carcs: [...], dollars: denied $ (or null), claim: "yes"|"partly"|"no" }]
function score(items, res) {
  const pos = items.filter((i) => i.denial), neg = items.filter((i) => !i.denial);
  const hit = (i) => res[i.id]?.flagged;
  const tp = pos.filter(hit).length, fp = neg.filter(hit).length;
  const carcOk = pos.filter((i) => hit(i) && (i.carcs ?? []).some((c) => res[i.id].carcs.includes(c))).length;
  const dollars = pos.reduce((s, i) => s + (i.dollars ?? 0), 0), dCaught = pos.filter(hit).reduce((s, i) => s + (i.dollars ?? 0), 0);
  const groups = {};
  for (const i of pos) { const g = (groups[i.group] ??= { n: 0, caught: 0, carc_ok: 0, dollars: 0, dollars_caught: 0 }); g.n++; g.dollars += i.dollars ?? 0; if (hit(i)) { g.caught++; g.dollars_caught += i.dollars ?? 0; if ((i.carcs ?? []).some((c) => res[i.id].carcs.includes(c))) g.carc_ok++; } }
  for (const g of Object.values(groups)) { g.catch = wilson(g.caught, g.n); g.dollars = r2(g.dollars); g.dollars_caught = r2(g.dollars_caught); }
  const fpRules = {};
  for (const i of neg.filter(hit)) for (const r of res[i.id].rules) fpRules[r] = (fpRules[r] ?? 0) + 1;
  return {
    claims: items.length, with_denial: pos.length, clean: neg.length,
    catch_rate: wilson(tp, pos.length), false_flag_rate: wilson(fp, neg.length), precision: wilson(tp, tp + fp),
    carc_match_of_caught: wilson(carcOk, tp),
    dollars_denied: r2(dollars), dollars_caught: r2(dCaught), dollars_missed: r2(dollars - dCaught), dollars_caught_pct: dollars ? Math.round((1000 * dCaught) / dollars) / 10 : null,
    by_group: groups, false_flags_by_rule: Object.fromEntries(Object.entries(fpRules).sort((a, b) => b[1] - a[1])),
  };
}

const results = { generated: new Date().toISOString(), checkers: { web: "src/engine.ts default config (no NCCI/MUE tables)", platform: "platform/backend/app/rules.py on X12 837 (high or medium findings count as a flag)" }, sets: {} };

// ---------- set 1: MAC-published top denial reasons (independent of how the rules were written) ----------
function macSet(file, key, labelNote) {
  const d = read(file);
  const claims = d.claims.map((c) => ({ ...c, _no_clia: c.label.denial && c.label.reason === "provider_not_enrolled" }));
  const items = d.claims.map((c) => ({ id: c.claim_id, denial: c.label.denial, group: c.label.reason ?? c.label.scenario, carcs: c.label.carcs, dollars: c.label.denied_dollars ?? 0 }));
  const scenarioItems = d.claims.map((c) => ({ ...items.find((i) => i.id === c.claim_id), group: c.label.denial ? `${c.label.reason}: ${c.label.scenario}` : c.label.scenario }));
  const set = { label_source: labelNote, sources: d.sources, engines: {} };
  for (const [name, res] of [["web", web(claims)], ["platform", platform(claims, key)]]) {
    const s = score(items, res);
    s.by_scenario = score(scenarioItems, res).by_group;
    // Volume-weighted view with CGS J15 counts: what share of real top-10 denial volume each checker can reach.
    const vol = d.reasons.filter((r) => r.volume);
    const total = vol.reduce((a, r) => a + r.volume, 0);
    const outside = vol.filter((r) => r.claim === "no").reduce((a, r) => a + r.volume, 0);
    const reach = vol.map((r) => ({ id: r.id, volume: r.volume, claim: r.claim, tested: !!s.by_group[r.id], detection: s.by_group[r.id] ? s.by_group[r.id].caught / s.by_group[r.id].n : 0 }));
    s.cgs_volume = {
      total_top10_denials: total, needs_outside_data: outside, needs_outside_data_pct: Math.round((1000 * outside) / total) / 10,
      // Upper bound: every denial in a claim-visible ("yes" or "partly") category counted as on the claim.
      weighted_catch_upper_pct: Math.round((1000 * reach.reduce((a, r) => a + r.volume * r.detection, 0)) / total) / 10,
      // Lower bound: only categories where every case is on the claim ("yes").
      weighted_catch_lower_pct: Math.round((1000 * reach.filter((r) => r.claim === "yes").reduce((a, r) => a + r.volume * r.detection, 0)) / total) / 10,
      by_reason: reach,
    };
    set.engines[name] = s;
  }
  // Either checker (the two run side by side in Proclaim's products).
  const w = set.engines.web, p = set.engines.platform;
  const webRes = web(claims), platRes = platform(claims, key + "-u");
  const union = Object.fromEntries(Object.keys(webRes).map((id) => [id, { flagged: webRes[id].flagged || platRes[id]?.flagged, rules: [...webRes[id].rules, ...(platRes[id]?.rules ?? [])], carcs: [...webRes[id].carcs, ...(platRes[id]?.carcs ?? [])] }]));
  set.engines.either = score(items, union);
  void w; void p;
  results.sets[key] = set;
}
macSet("eval/datasets/mac-top-denials-2026-12-30.json", "mac_top_denials", "Top Part B denial reasons published by 4 Medicare contractors (CGS J15, Noridian JF and JE, First Coast JN); one claim per scenario per payer, each with a clean twin");
macSet("eval/datasets/mac-holdout-2026-12-31.json", "mac_holdout", "HOLD-OUT: same published reasons, new codes and situations, written 2026-12-31 before the accuracy fixes");
macSet("eval/datasets/mac-holdout2-2026-12-31.json", "mac_holdout2", "SECOND HOLD-OUT: new codes and situations, written 2026-12-31 after the fixes and before scoring them; no rule changed after scoring");


// ---------- set 2: CMS real-format claims (labels from published CMS/NCCI/CPT rules) ----------
{
  const d = read("synthetic/data/cms-realformat-2026-12-20.json");
  const items = d.claims.map((c) => { const rule = c.expected.seeded; return { id: c.claim_id, denial: !!rule, group: rule ?? "clean", carcs: rule ? [RULES[rule]?.predicted_carc].filter(Boolean) : [], dollars: rule ? c.claim_info.total_charge : 0 }; });
  const set = { label_source: "Real codes and CMS 2024 national charges; one published CMS/NCCI/CPT rule broken per error claim (written 2026-12-20 alongside the web engine's rules, so not independent for the web engine). Dollars = whole claim charge.", engines: {} };
  for (const [name, res] of [["web", web(d.claims)], ["platform", platform(d.claims, "cms")]]) set.engines[name] = score(items, res);
  results.sets.cms_realformat = set;
}

// ---------- set 3: synthetic 1,000 with simulated payer answers (835) ----------
{
  const d = read("synthetic/data/claims-2026-12-11.json");
  const truth = read("synthetic/results/835-compare-2026-12-11.json").truth;
  const items = d.claims.map((c) => {
    const t = truth[c.claim_id] ?? {};
    const rejected = t.rejected_before_payer;
    return { id: c.claim_id, denial: !!(t.denied || rejected), group: rejected ? "rejected_before_payer (no payer ID)" : t.unseen ? `not on the claim: ${t.unseen}` : t.denied ? `CARC ${(t.carcs ?? []).join("/")}` : "paid", carcs: t.carcs ?? [], dollars: rejected ? c.claim_info.total_charge : t.denied_dollars ?? 0 };
  });
  const set = { label_source: "1,000 synthetic claims; payer outcome from the simulated 835 remittances (synthetic/make-835-2026-12-11.mjs), including 36 denials no claim check can see. The web engine's rules were tuned on this set (in-sample).", engines: {} };
  for (const [name, res] of [["web", web(d.claims)], ["platform", platform(d.claims, "syn")]]) set.engines[name] = score(items, res);
  results.sets.synthetic_835 = set;
}

// ---------- set 4: synthetic hold-out 1,000 (seed 777) ----------
{
  const d = read("synthetic/data/holdout-seed777-2026-12-11.json");
  const denialRule = (f) => f.startsWith("claim_error:") || f.startsWith("missing_modifier");
  const items = d.claims.map((c) => { const fl = c.expected.flags.filter(denialRule); return { id: c.claim_id, denial: fl.length > 0, group: fl[0]?.replace("claim_error:", "").replace(/:.*/, "") ?? "clean", carcs: fl.map((f) => RULES[f.replace("claim_error:", "").replace(/:.*/, "")]?.predicted_carc).filter(Boolean), dollars: fl.length ? c.claim_info.total_charge : 0 }; });
  const set = { label_source: "1,000 synthetic claims from a different seed, answer key from the generator. Dollars = whole claim charge.", engines: {} };
  for (const [name, res] of [["web", web(d.claims)], ["platform", platform(d.claims, "hold")]]) set.engines[name] = score(items, res);
  results.sets.synthetic_holdout = set;
}

writeFileSync(join(OUT, process.env.EVAL_OUT ?? "accuracy-2026-12-30.json"), JSON.stringify(results, null, 1));
const line = (s) => `catch ${s.catch_rate.p}% [${s.catch_rate.lo}-${s.catch_rate.hi}] (${s.catch_rate.k}/${s.catch_rate.n}) | false flags ${s.false_flag_rate.p}% (${s.false_flag_rate.k}/${s.false_flag_rate.n}) | precision ${s.precision.p}% | $ caught ${s.dollars_caught_pct}%`;
for (const [k, set] of Object.entries(results.sets)) for (const [e, s] of Object.entries(set.engines)) console.log(`${k.padEnd(18)} ${e.padEnd(9)} ${line(s)}`);
for (const e of ["web", "platform"]) { const v = results.sets.mac_top_denials.engines[e].cgs_volume; console.log(`CGS volume ${e}: ${v.needs_outside_data_pct}% of top-10 denial volume needs outside data; weighted catch ${v.weighted_catch_lower_pct}%-${v.weighted_catch_upper_pct}%`); }
