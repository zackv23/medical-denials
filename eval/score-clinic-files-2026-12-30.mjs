// Score Proclaim on a clinic's own files: the 837 claims it sent and the 835 remittances that came back.
// This is the real-world test: the payer's answer is the label. Run it locally (the files hold PHI; nothing is uploaded).
//   node --experimental-strip-types --no-warnings eval/score-clinic-files-2026-12-30.mjs --837 sent.837 [more.837] --835 remit.835 [more.835] [--out report.json]
// Matching: 835 CLP01 (patient control number) = 837 CLM01. Claims missing from the 835s are left out (no answer yet).
// A claim counts as denied when the 835 has a CO/OA/PI adjustment other than contractual (CARC 45 etc.) on it.
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { parse837 } from "../src/x12_837.ts";
import { parse835 } from "../src/eras.ts";
import { runCheck } from "../src/engine.ts";
import { wilson } from "./lib/stats.mjs";

const args = process.argv.slice(2);
const list = (flag) => { const i = args.indexOf(flag); if (i < 0) return []; const out = []; for (let j = i + 1; j < args.length && !args[j].startsWith("--"); j++) out.push(args[j]); return out; };
const f837 = list("--837"), f835 = list("--835"), outFile = list("--out")[0];
if (!f837.length || !f835.length) { console.error("usage: --837 file... --835 file... [--out report.json]"); process.exit(2); }
const root = new URL("../", import.meta.url).pathname;

// payer answers
const answered = new Set(), denied = {};
for (const f of f835) {
  const raw = readFileSync(f, "utf8");
  const segSep = raw.startsWith("ISA") && raw.length >= 106 ? raw[105] : "~", elSep = raw.startsWith("ISA") ? raw[3] : "*";
  for (const seg of raw.replace(/\r?\n/g, "").split(segSep)) { const el = seg.trim().split(elSep); if (el[0] === "CLP" && el[1]) answered.add(el[1]); }
  for (const d of parse835(raw)) { const x = (denied[d.claim_id] ??= { cents: 0, carcs: new Set() }); x.cents += d.denied_cents; x.carcs.add(d.carc); }
}

// both checkers on the same 837 files
const web = {}, plat = {};
for (const f of f837) {
  for (const c of parse837(readFileSync(f, "utf8")).claims) {
    const r = runCheck(c);
    const hit = r.findings.filter((x) => x.severity === "critical" || x.severity === "high");
    web[c.claim_id] = { flagged: hit.length > 0, carcs: hit.map((x) => x.predicted_carc).filter(Boolean), rules: hit.map((x) => x.rule) };
  }
  const res = JSON.parse(execFileSync("python3", [join(root, "eval/run-platform.py"), f], { maxBuffer: 1 << 28 }).toString());
  for (const [id, r] of Object.entries(res)) { const hit = r.findings.filter((x) => x.severity === "high" || x.severity === "medium"); plat[id] = { flagged: hit.length > 0, carcs: hit.map((x) => x.carc), rules: hit.map((x) => x.rule) }; }
}

const ids = Object.keys(web).filter((id) => answered.has(id));
function score(res) {
  const pos = ids.filter((id) => denied[id]), neg = ids.filter((id) => !denied[id]);
  const tp = pos.filter((id) => res[id]?.flagged), fp = neg.filter((id) => res[id]?.flagged);
  const dollars = pos.reduce((s, id) => s + denied[id].cents, 0) / 100, caught = tp.reduce((s, id) => s + denied[id].cents, 0) / 100;
  const byCarc = {};
  for (const id of pos) for (const c of denied[id].carcs) { const g = (byCarc[c] ??= { n: 0, caught: 0 }); g.n++; if (res[id]?.flagged) g.caught++; }
  return {
    claims_answered: ids.length, denied: pos.length, paid: neg.length,
    catch_rate: wilson(tp.length, pos.length), false_flag_rate: wilson(fp.length, neg.length), precision: wilson(tp.length, tp.length + fp.length),
    carc_match_of_caught: wilson(tp.filter((id) => [...denied[id].carcs].some((c) => res[id].carcs.includes(c))).length, tp.length),
    denied_dollars: Math.round(dollars * 100) / 100, denied_dollars_caught: Math.round(caught * 100) / 100,
    by_carc: Object.fromEntries(Object.entries(byCarc).sort((a, b) => b[1].n - a[1].n)),
  };
}
const report = { files: { "837": f837, "835": f835 }, claims_in_837: Object.keys(web).length, no_835_answer: Object.keys(web).length - ids.length, web: score(web), platform: score(plat) };
for (const e of ["web", "platform"]) { const s = report[e]; console.log(`${e.padEnd(9)} catch ${s.catch_rate.p}% (${s.catch_rate.k}/${s.catch_rate.n}) | false flags ${s.false_flag_rate.p}% (${s.false_flag_rate.k}/${s.false_flag_rate.n}) | denied $ caught ${s.denied_dollars_caught}/${s.denied_dollars}`); }
if (outFile) writeFileSync(outFile, JSON.stringify(report, null, 1));
