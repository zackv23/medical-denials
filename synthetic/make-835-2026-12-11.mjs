// Makes synthetic X12 835 remittances (005010X221A1, ISA15 = T) for the synthetic claims, as a payer would
// answer them: paid, partly paid or denied with real CARC/RARC codes for each seeded error, plus a few
// denials no front-end check can see (eligibility, prior auth, coordination of benefits).
// Then parses them with the repo's own 835 parser (src/eras.ts) and asks: did the claim checker flag,
// before submission, the claims the payer later denied?
// Usage: node --experimental-strip-types synthetic/make-835-2026-12-11.mjs
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { parse835 } from "../src/eras.ts";
import { checkClaim } from "../src/claimcheck.ts";
import { SERVICES, EM_FEES } from "./scenarios-2026-12-11.mjs";

const { claims } = JSON.parse(readFileSync(new URL("./data/claims-2026-12-11.json", import.meta.url), "utf8"));
const { ptp, mue } = JSON.parse(readFileSync(new URL("./rules/ncci-mue-test-table-2026-12-11.json", import.meta.url), "utf8"));
const OUT = new URL("./data/x12/", import.meta.url);
mkdirSync(OUT, { recursive: true });

let seed = 835;
const r = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const money = (n) => (Math.round(n * 100) / 100).toFixed(2);

// How a payer answers each seeded error: CARC (and RARC), and whether it hits one line or the whole claim.
const DENIAL = {
  missing_member_id: ["31", "", "claim"], dob_after_dos: ["16", "N329", "claim"], invalid_npi: ["16", "N290", "claim"], missing_npi: ["16", "N290", "claim"],
  icd10_format: ["16", "M76", "claim"], icd10_missing_7th: ["16", "M76", "claim"], dx_pointer_invalid: ["16", "M76", "claim"], pos_invalid: ["5", "M77", "claim"],
  total_mismatch: ["16", "MA130", "claim"], timely_filing: ["29", "", "claim"], code_pair: ["97", "M15", "col2"], ncci_ptp: ["236", "M80", "col2"],
  mod25_non_em: ["4", "", "mod25"], missing_qw: ["4", "MA120", "qw"], duplicate_line: ["18", "", "dup"], mue_exceeded: ["151", "N362", "mue"],
  dx_not_supported: ["50", "N386", "notsupported"], missing_ndc: ["16", "M119", "ndc"], missing_demographics: ["16", "MA27", "claim"], zip_invalid: ["16", "MA37", "claim"],
  missing_taxonomy: ["16", "N255", "claim"], no_charges: ["16", "M79", "claim"], missing_modifier: ["97", "M144", "em"],
  invalid_tob: ["16", "MA30", "claim"], invalid_rev_code: ["16", "M50", "claim"], missing_hcpcs: ["16", "M20", "claim"], missing_patient_status: ["16", "MA43", "claim"],
  statement_dates: ["16", "MA31", "claim"], missing_reason_dx: ["16", "M76", "claim"],
};
// Denials the claim checker cannot see from the claim alone.
const UNSEEN = [["27", "", "coverage ended before the date of service"], ["197", "N54", "no prior authorization"], ["22", "MA04", "another payer is primary"], ["96", "N130", "not a covered benefit"]];

const byPayer = {};
const truth = {}; // claim_id -> { denied: bool, carcs: [], reason, unseen }
for (const c of claims) {
  const seeded = c.expected.seeded_errors;
  if (seeded.includes("missing_payer_id")) { truth[c.claim_id] = { denied: false, rejected_before_payer: true, carcs: [] }; continue; }
  const allowRate = 0.45 + r() * 0.3;
  const lines = c.lines.map((l) => ({ ...l, paid: 0, cas: [], lq: [] }));
  const claimLevel = [];
  for (const e of seeded) {
    const d = DENIAL[e];
    if (!d) continue; // under/over-coded and missed add-ons pay as billed: the payer never sees them
    const [carc, rarc, scope] = d;
    const pickLine = {
      col2: () => lines.find((l) => [...ptp.map((p) => p[1]), "93010", "81003"].includes(l.cpt) && lines.some((x) => x !== l && (ptp.some((p) => p[1] === l.cpt && p[0] === x.cpt) || (l.cpt === "93010" && x.cpt === "93000") || (l.cpt === "81003" && x.cpt === "81002")))),
      mod25: () => lines.find((l, i) => i > 0 && l.modifiers.includes("25")),
      qw: () => lines.find((l) => ["87880", "87804", "87811", "86308", "83036", "81003"].includes(l.cpt) && !l.modifiers.includes("QW")),
      dup: () => lines.filter((l, i) => lines.findIndex((x) => x.cpt === l.cpt && x.modifiers.join() === l.modifiers.join()) !== i)[0],
      mue: () => lines.find((l) => mue[l.cpt] !== undefined && lines.filter((x) => x.cpt === l.cpt).reduce((n, x) => n + x.units, 0) > mue[l.cpt]),
      notsupported: () => lines[lines.length - 1],
      ndc: () => lines.find((l) => /^J/.test(l.cpt)),
      em: () => lines[0],
    }[scope];
    const target = scope === "claim" ? null : pickLine?.();
    if (scope === "claim" || !target) claimLevel.push([carc, rarc]);
    else target.cas.push(["CO", carc]), rarc && target.lq.push(rarc);
  }
  const unseen = !claimLevel.length && !lines.some((l) => l.cas.length) && r() < 0.06 ? UNSEEN[Math.floor(r() * UNSEEN.length)] : null;
  if (unseen) claimLevel.push([unseen[0], unseen[1]]);
  for (const l of lines) {
    if (claimLevel.length) { l.cas = [["CO", claimLevel[0][0], l.charge]]; if (claimLevel[0][1]) l.lq = [claimLevel[0][1]]; continue; }
    if (l.cas.length) { l.cas = [[l.cas[0][0], l.cas[0][1], l.charge]]; continue; }
    const allowed = Math.round(l.charge * allowRate * 100) / 100;
    const pr = Math.round(allowed * 0.2 * 100) / 100;
    l.paid = Math.round((allowed - pr) * 100) / 100;
    l.cas = [["CO", "45", Math.round((l.charge - allowed) * 100) / 100], ["PR", "2", pr]];
    l.allowed = allowed;
  }
  const paid = lines.reduce((n, l) => n + l.paid, 0);
  const billed = lines.reduce((n, l) => n + l.charge, 0);
  const deniedLines = lines.filter((l) => l.paid === 0);
  const status = deniedLines.length === lines.length ? "4" : "1";
  const pr = lines.reduce((n, l) => n + l.cas.filter((x) => x[0] === "PR").reduce((m, x) => m + x[2], 0), 0);
  (byPayer[c.payer.payer_id || "NONE"] ??= []).push({ c, lines, paid, billed, status, pr });
  truth[c.claim_id] = { denied: deniedLines.length > 0, fully_denied: status === "4", unseen: unseen?.[2] ?? null, carcs: [...new Set(lines.flatMap((l) => l.cas.filter((x) => x[0] === "CO" && x[1] !== "45").map((x) => x[1])))], denied_dollars: Math.round(lines.filter((l) => l.paid === 0).reduce((n, l) => n + l.charge, 0) * 100) / 100 };
}

const d8 = (iso) => iso.replaceAll("-", "");
const files = [];
let ctl = 1;
for (const [payerId, items] of Object.entries(byPayer)) {
  const seg = [];
  const add = (...e) => seg.push(e.join("*"));
  const total = items.reduce((n, x) => n + x.paid, 0);
  add("ST", "835", String(ctl).padStart(4, "0"));
  add("BPR", "I", money(total), "C", "NON", "", "", "", "", "", "", "", "", "", "", "", "20261211");
  add("TRN", "1", `TESTEFT${payerId}`, `1${String(ctl).padStart(9, "0")}`);
  add("DTM", "405", "20261211");
  add("N1", "PR", items[0].c.payer.name.toUpperCase());
  add("N3", "100 TEST PAYER WAY"); add("N4", "PHOENIX", "AZ", "85004");
  add("PER", "BL", "TEST PAYER", "TE", "4805550100");
  add("N1", "PE", "SYNTHETIC TEST PAYEE", "XX", items[0].c.billing_provider.npi);
  add("REF", "TJ", items[0].c.billing_provider.tax_id);
  add("LX", "1");
  for (const { c, lines, paid, billed, status, pr } of items) {
    const filing = { medicare: "MB", medicare_advantage: "16", medicaid: "MC", commercial: "12" }[c.payer.type] ?? "12"; // 835 CLP06 has no CI; 12 = PPO
    const fac = c.form === "UB-04" ? (c.claim_info.type_of_bill ?? "0131").slice(1, 3) || "13" : (c.claim_info.place_of_service ?? "11");
    add("CLP", c.patient.account_number, status, money(billed), money(paid), money(pr), filing, `TESTICN${c.claim_id.slice(-6)}`, /^\d{2}$/.test(fac) ? fac : "11", "1");
    add("NM1", "QC", "1", (c.patient.last || "UNKNOWN").toUpperCase(), (c.patient.first || "UNKNOWN").toUpperCase(), "", "", "", "MI", c.subscriber.member_id || "UNKNOWN");
    add("REF", "EA", c.claim_id); // EA = medical record number; carries the synthetic claim id
    add("DTM", "232", d8(c.lines[0].dos_from));
    for (const l of lines) {
      if (!l.cpt) { add("SVC", `NU:${l.revenue_code ?? "0001"}`, money(l.charge), money(l.paid), "", String(l.units)); }
      else add("SVC", ["HC", l.cpt, ...l.modifiers].join(":"), money(l.charge), money(l.paid), c.form === "UB-04" ? l.revenue_code ?? "" : "", String(l.units));
      add("DTM", "472", d8(l.dos_from));
      for (const grp of ["CO", "PR", "OA"]) {
        const xs = l.cas.filter((x) => x[0] === grp && x[2] > 0);
        if (xs.length) add("CAS", grp, ...xs.flatMap((x) => [x[1], money(x[2])]));
      }
      if (l.allowed) add("AMT", "B6", money(l.allowed));
      for (const q of l.lq) add("LQ", "HE", q);
    }
  }
  add("SE", String(seg.length + 1), String(ctl).padStart(4, "0"));
  const isa = ["ISA", "00", "          ", "00", "          ", "ZZ", "TESTRCV01      ", "ZZ", "TESTSUB01      ", "261211", "1200", "^", "00501", String(ctl).padStart(9, "0"), "0", "T", ":"].join("*");
  const gs = ["GS", "HP", "TESTRCV01", "TESTSUB01", "20261211", "1200", String(ctl), "X", "005010X221A1"].join("*");
  const text = [isa, gs, ...seg, ["GE", "1", String(ctl)].join("*"), ["IEA", "1", String(ctl).padStart(9, "0")].join("*")].join("~\n") + "~\n";
  const name = `835-test-${payerId}-2026-12-11.txt`;
  writeFileSync(new URL(name, OUT), text);
  files.push(name);
  ctl++;
}

// ---- parse with the repo's 835 parser and compare to the front-end checker ----
const byAcct = Object.fromEntries(claims.map((c) => [c.patient.account_number, c]));
const denials = files.flatMap((f) => parse835(readFileSync(new URL(f, OUT), "utf8")));
const deniedClaims = new Map();
for (const d of denials) { const c = byAcct[d.claim_id]; if (c) (deniedClaims.get(c.claim_id) ?? deniedClaims.set(c.claim_id, []).get(c.claim_id)).push(d); }
const stats = { claims: claims.length, remits_files: files.length, rejected_before_payer: 0, denied: 0, denied_flagged_first: 0, denied_unseen_by_design: 0, denied_dollars: 0, denied_dollars_flagged_first: 0, paid_clean_flagged: 0, by_carc: {}, parser_unmapped_carcs: {} };
const missed = [];
for (const c of claims) {
  const t = truth[c.claim_id];
  const flags = checkClaim(c, { ptp, mue }).flags;
  const flagged = flags.some((f) => f.type === "claim_error" || f.type === "missing_modifier");
  if (t.rejected_before_payer) { stats.rejected_before_payer++; continue; }
  const parsed = deniedClaims.get(c.claim_id) ?? [];
  if (!parsed.length) { if (flagged && !c.expected.flags.length) stats.paid_clean_flagged++; continue; }
  stats.denied++;
  const dollars = parsed.reduce((n, d) => n + d.denied_cents, 0) / 100;
  stats.denied_dollars += dollars;
  for (const d of parsed) {
    (stats.by_carc[d.carc] ??= { denials: 0, flagged_first: 0, category: d.category }).denials++;
    if (flagged) stats.by_carc[d.carc].flagged_first++;
    if (d.category === "Other denial") stats.parser_unmapped_carcs[d.carc] = (stats.parser_unmapped_carcs[d.carc] ?? 0) + 1;
  }
  if (flagged) { stats.denied_flagged_first++; stats.denied_dollars_flagged_first += dollars; }
  else if (t.unseen) stats.denied_unseen_by_design++;
  else missed.push(c.claim_id);
}
// Revenue the payer never shows: under-coded visits and add-ons never billed (practice charge master in the test data).
const fees = { ...EM_FEES, ...Object.fromEntries(Object.values(SERVICES).map((s) => [s.code, s.charge])) };
let underCharge = 0, addonCharge = 0;
for (const c of claims) for (const f of c.expected.flags) {
  const [type, code] = f.split(":");
  if (type === "under_coded") underCharge += (fees[code] ?? 0) - (fees[c.visit.billed[0].split("-")[0]] ?? 0);
  if (type === "missed_addon") addonCharge += fees[code] ?? 0;
}
stats.denied_dollars = Math.round(stats.denied_dollars * 100) / 100;
stats.denied_dollars_flagged_first = Math.round(stats.denied_dollars_flagged_first * 100) / 100;
stats.invisible_in_835 = { under_coded_claims: claims.filter((c) => c.expected.flags.some((f) => f.startsWith("under_coded"))).length, under_coded_charge: underCharge, missed_addon_charge: addonCharge };
stats.denied_not_flagged_and_not_by_design = missed;
writeFileSync(new URL("./results/835-compare-2026-12-11.json", import.meta.url), JSON.stringify({ files, stats, truth }, null, 1));
console.log(JSON.stringify(stats, null, 1));
