// HOLD-OUT. Labeled test set built from the top Medicare Part B denial reasons that Medicare Administrative Contractors (MACs) publish.
//   node eval/datasets/build-mac-top-denials-2026-12-30.mjs
// Written on 2026-12-30 from the MAC pages below, BEFORE either checker was run on it. Each reason becomes either
// claims that carry the error (when a claim can show it) or a "needs outside data" entry (eligibility, enrollment,
// claim history), which no claim checker can see. Every error claim has a clean twin with the error removed, so the
// same set measures false flags. Codes and charges: CMS 2024 national averages (synthetic/cms/). People and IDs are fake.
import { readFileSync, writeFileSync } from "node:fs";

export const SOURCES = {
  cgs_j15: { mac: "CGS Administrators, J15 Part B (KY, OH)", period: "monthly list, updated 2025-06-27", url: "https://cgsmedicare.com/partb/education/claim_denials.html", counts: true },
  noridian_jf: { mac: "Noridian JF Part B (AK, AZ, ID, MT, ND, OR, SD, UT, WA, WY)", period: "Q4 2025", url: "https://med.noridianmedicare.com/web/jfb/article-detail/-/view/10534/top-denials-and-solutions-q4-2025" },
  noridian_je: { mac: "Noridian JE Part B (CA, HI, NV, territories)", period: "Q4 2025", url: "https://med.noridianmedicare.com/web/jeb/article-detail/-/view/10525/top-denials-and-solutions-q4-2025" },
  fcso_jn: { mac: "First Coast (FCSO) JN Part B (FL, PR, USVI)", period: "Apr-Jun 2026", url: "https://medicare.fcso.com/claims/top-claim-errors" },
};

// Published reasons, merged across MACs. volume = CGS J15 KY+OH denials for the period shown on its page (null when only
// other MACs list it). claim: "yes" = the error can be on the claim itself; "partly" = some cases are on the claim and
// some need claim history; "no" = needs eligibility, enrollment or history that is not on the claim.
export const REASONS = [
  { id: "duplicate", label: "Duplicate claim or service", carcs: ["18", "97", "B20"], volume: 21385 + 79505, claim: "partly", seen_in: ["cgs_j15", "noridian_jf", "noridian_je", "fcso_jn"], note: "Same-claim duplicates (e.g. bilateral without 50/RT/LT) show on the claim; resubmissions of a claim already paid need history." },
  { id: "wrong_contractor", label: "Not covered by this contractor / wrong payer", carcs: ["109"], volume: 21188 + 65591, claim: "no", seen_in: ["cgs_j15"] },
  { id: "medical_necessity", label: "Diagnosis does not support the service (medical necessity)", carcs: ["50"], volume: 37039 + 25383, claim: "partly", seen_in: ["cgs_j15", "noridian_je"], note: "Diagnosis vs code is on the claim; frequency limits and missing documentation are not." },
  { id: "bundled", label: "Bundled / included in another service", carcs: ["97", "B15", "236"], volume: 9416 + 32168, claim: "partly", seen_in: ["cgs_j15", "fcso_jn", "noridian_je"], note: "Same-claim code pairs show on the claim; a code bundled into a service on another claim needs history." },
  { id: "reporting_only", label: "Code is for reporting only (Category II, quality G-codes)", carcs: ["N620", "96"], volume: 9241 + 29048, claim: "yes", seen_in: ["cgs_j15"] },
  { id: "provider_not_enrolled", label: "Provider not enrolled / credentials / CLIA invalid", carcs: ["B7"], volume: 3136 + 28790, claim: "partly", seen_in: ["cgs_j15", "noridian_jf", "noridian_je"], note: "A missing CLIA number shows on the claim; enrollment status and a wrong CLIA number need outside data." },
  { id: "noncovered_routine", label: "Statutorily excluded / routine or preventive service", carcs: ["96", "49", "204"], volume: 8214 + 24364, claim: "yes", seen_in: ["cgs_j15", "fcso_jn", "noridian_je"] },
  { id: "msp", label: "Medicare is the secondary payer", carcs: ["22"], volume: 6081 + 20885, claim: "no", seen_in: ["cgs_j15"] },
  { id: "coverage_dates", label: "Service before coverage began or after it ended", carcs: ["26", "27"], volume: 5265 + 14260, claim: "no", seen_in: ["cgs_j15"] },
  { id: "hospice", label: "Patient enrolled in hospice", carcs: ["B9"], volume: 2879 + 15350, claim: "no", seen_in: ["cgs_j15", "fcso_jn"] },
  { id: "mue", label: "Units over the Medically Unlikely Edit (MUE)", carcs: ["151"], volume: null, claim: "yes", seen_in: ["noridian_jf"] },
  { id: "medicare_advantage", label: "Patient in a Medicare Advantage plan", carcs: ["24"], volume: null, claim: "no", seen_in: ["noridian_jf", "fcso_jn"] },
  { id: "missing_info", label: "Missing / invalid required information (procedure code, rendering NPI, drug detail)", carcs: ["16"], volume: null, claim: "yes", seen_in: ["noridian_jf", "fcso_jn"] },
  { id: "invalid_modifier", label: "Invalid modifier or modifier combination", carcs: ["4"], volume: null, claim: "yes", seen_in: ["fcso_jn"] },
  { id: "global_period", label: "E/M included in a procedure's global period", carcs: ["97"], volume: null, claim: "partly", seen_in: ["fcso_jn"], note: "Same-day E/M with a minor procedure and no -25 shows on the claim; an E/M inside a post-op period after an earlier claim needs history." },
];

const puf = JSON.parse(readFileSync(new URL("../../synthetic/cms/cms-puf-2024-national-codes-2026-12-20.json", import.meta.url), "utf8"));
const price = {};
for (const r of puf.rows) if (r.Place_Of_Srvc === "O" || !price[r.HCPCS_Cd]) price[r.HCPCS_Cd] = Math.round(Number(r.Avg_Sbmtd_Chrg) * 100) / 100;
const TEST_CHARGE = { "1036F": 0.01, 99050: 40, 99387: 280, 99241: 150, J3590: 30, 96375: 60, 84443: 35, 80061: 30, 87086: 30, 11200: 150,  99201: 95, 3074: 0.01, "3074F": 0.01, G8427: 0.01, 94664: 32, 96374: 120, 90472: 30, 90461: 30, 99417: 110, 87086: 42, J3490: 25, 73630: 95, 99051: 45, 90686: 38, 90707: 95, 99397: 260, "4004F": 0.01, 99354: 120, 9921: 95, 17003: 25, 17000: 110 };
const charge = (cpt, units = 1) => Math.round((price[cpt] ?? TEST_CHARGE[cpt] ?? 60) * units * 100) / 100;

let seed = 20261232;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
function npi9() {
  const body = "9" + String(Math.floor(rnd() * 1e8)).padStart(8, "0");
  const d = ("80840" + body).split("").map(Number);
  let s = 0;
  for (let i = d.length - 1, dbl = true; i >= 0; i--, dbl = !dbl) { let x = d[i]; if (dbl) { x *= 2; if (x > 9) x -= 9; } s += x; }
  return body + String((10 - (s % 10)) % 10);
}
const ORG = { name: "Eval Urgent Care (TEST)", npi: npi9(), taxonomy: "261QU0200X", tax_id: "009999999", address: { line1: "300 Test Way", city: "Phoenix", state: "AZ", zip: "850310003" } };
const PAYERS = {
  medicare: { type: "medicare", payer_id: "TSTMCR", name: "Medicare Part B (TEST)" },
  commercial: { type: "commercial", payer_id: "TSTCOM", name: "Commercial Plan (TEST)" },
  medicaid: { type: "medicaid", payer_id: "TSTMCD", name: "State Medicaid (TEST)" },
};
const LAB = /^8\d{4}$/;
let n = 0;
/** A clean claim: lines = [[cpt, mods, units], ...]; dx = ICD-10-CM codes; payer key; age in years. */
function claim({ lines, dx, payer = "medicare", age = 70, pos = "20" }) {
  n++;
  const dos = `2026-${String(1 + Math.floor(rnd() * 11)).padStart(2, "0")}-${String(1 + Math.floor(rnd() * 27)).padStart(2, "0")}`;
  const dob = `${Number(dos.slice(0, 4)) - age - 1}-${dos.slice(5, 7)}-${String(Math.min(28, Number(dos.slice(8)) + 1)).padStart(2, "0")}`;
  const id = `MACH2-${String(n).padStart(4, "0")}`;
  const gov = payer !== "commercial";
  const c = {
    claim_id: id, test_claim: true, form: "CMS-1500", submitted_date: new Date(Date.parse(dos) + 4 * 864e5).toISOString().slice(0, 10),
    payer: PAYERS[payer],
    subscriber: { relationship: "self", member_id: `TEST${String(Math.floor(rnd() * 1e8)).padStart(8, "0")}`, first: "Eval", last: "Testperson" },
    patient: { account_number: id, first: "Eval", last: "Testperson", dob, sex: rnd() < 0.5 ? "F" : "M", address: { line1: `${n} Example Rd`, city: "Phoenix", state: "AZ", zip: "85031" } },
    billing_provider: ORG,
    rendering_provider: { first: "Test", last: "Clinician", npi: npi9(), taxonomy: "363LF0000X" },
    claim_info: { place_of_service: pos, diagnoses: dx, total_charge: 0, onset_date: dos },
    lines: lines.map(([cpt, mods = [], units = 1], i) => ({
      line: i + 1, dos_from: dos, place_of_service: pos, cpt, modifiers: [...mods, ...(gov && ["87880", "87804", "87811", "81003", "83036"].includes(cpt) ? ["QW"] : [])],
      units, dx_pointers: dx.map((_, j) => "ABCDEFGHIJKL"[j]).slice(0, 4), charge: charge(cpt, units),
      ...(payer === "medicaid" && /^J\d{4}$/.test(cpt) ? { ndc: "99999012301" } : {}),
    })),
  };
  if (c.lines.some((l) => LAB.test(l.cpt))) c.claim_info.clia = "99D9999999";
  c.claim_info.total_charge = Math.round(c.lines.reduce((s, l) => s + l.charge, 0) * 100) / 100;
  return c;
}
const total = (c) => { c.claim_info.total_charge = Math.round(c.lines.reduce((s, l) => s + l.charge, 0) * 100) / 100; return c; };

// SECOND HOLD-OUT, written 2026-12-31 AFTER the accuracy fixes and BEFORE scoring them; no rule was changed after this set was scored.
const S = [
  { reason: "duplicate", name: "EKG entered twice", base: { lines: [["99214"], ["93000"]], dx: ["R079"] }, err: (c) => { c.lines.push({ ...structuredClone(c.lines[1]), line: 3 }); }, denied: "last" },
  { reason: "duplicate", name: "A1c entered twice", base: { lines: [["99213"], ["83036"]], dx: ["E119"] }, err: (c) => { c.lines.push({ ...structuredClone(c.lines[1]), line: 3 }); }, denied: "last" },
  { reason: "medical_necessity", name: "A1c with ankle sprain only (NCD 190.21)", base: { lines: [["99213"], ["83036"]], dx: ["E119"] }, err: (c) => { c.claim_info.diagnoses = ["S93401A"]; }, denied: [2] },
  { reason: "medical_necessity", name: "chest x-ray with low back pain only", base: { lines: [["99214"], ["71046"]], dx: ["J189"] }, err: (c) => { c.claim_info.diagnoses = ["M5450"]; }, denied: [2] },
  { reason: "medical_necessity", name: "fingerstick glucose with ear infection only", base: { lines: [["99213"], ["82962"]], dx: ["E119"] }, err: (c) => { c.claim_info.diagnoses = ["H6690"]; }, denied: [2] },
  { reason: "medical_necessity", name: "mono test with bladder infection only", base: { lines: [["99213"], ["86308"]], dx: ["J029"] }, err: (c) => { c.claim_info.diagnoses = ["N390"]; }, denied: [2] },
  { reason: "bundled", name: "99211 with an injection (Medicare)", base: { lines: [["99212", ["25"]], ["96372"], ["J1885", [], 4]], dx: ["M5450"], payer: "medicare" }, err: (c) => { c.lines[0].cpt = "99211"; c.lines[0].modifiers = []; c.lines[0].charge = charge("99211"); }, denied: [2] },
  { reason: "bundled", name: "add-on 17003 without 17000", base: { lines: [["99213", ["25"]], ["17000"]], dx: ["L570"] }, err: (c) => { c.lines[1].cpt = "17003"; c.lines[1].charge = charge("17003"); }, denied: [2] },
  { reason: "bundled", name: "add-on 90472 without a first vaccine admin", base: { lines: [["99213", ["25"]], ["90471"], ["90715"]], dx: ["Z23"], payer: "commercial", age: 30 }, err: (c) => { c.lines[1].cpt = "90472"; c.lines[1].charge = charge("90472"); }, denied: [2] },
  { reason: "bundled", name: "prolonged-visit add-on 99417 with a level-4 visit", base: { lines: [["99215"], ["99417"]], dx: ["I10", "E119"], payer: "commercial", age: 55 }, err: (c) => { c.lines[0].cpt = "99214"; c.lines[0].charge = charge("99214"); }, denied: [2] },
  { reason: "reporting_only", name: "Category II code 4004F billed with a charge", base: { lines: [["99213"]], dx: ["F17210"] }, err: (c) => { c.lines.push({ ...structuredClone(c.lines[0]), line: 2, cpt: "4004F", charge: 0.01 }); }, denied: "last" },
  { reason: "provider_not_enrolled", name: "urinalysis without a CLIA number", base: { lines: [["99213"], ["81003"]], dx: ["N390"] }, err: (c) => { delete c.claim_info.clia; }, denied: [2] },
  { reason: "noncovered_routine", name: "99397 established preventive to Medicare", base: { lines: [["G0439"]], dx: ["Z0000"], age: 72 }, err: (c) => { c.lines[0].cpt = "99397"; c.lines[0].charge = charge("99397"); }, denied: [1] },
  { reason: "noncovered_routine", name: "99051 evening-hours code to Medicare", base: { lines: [["99213"]], dx: ["J029"] }, err: (c) => { c.lines.push({ ...structuredClone(c.lines[0]), line: 2, cpt: "99051", charge: charge("99051") }); }, denied: "last" },
  { reason: "noncovered_routine", name: "problem visit with only a routine-exam diagnosis (Medicare)", base: { lines: [["99213"]], dx: ["I10"] }, err: (c) => { c.claim_info.diagnoses = ["Z0001"]; }, denied: [1] },
  { reason: "mue", name: "99213 billed with 3 units", base: { lines: [["99213"]], dx: ["J029"] }, err: (c) => { c.lines[0].units = 3; c.lines[0].charge = charge("99213", 3); }, denied: [1] },
  { reason: "mue", name: "urinalysis billed with 4 units", base: { lines: [["99213"], ["81003"]], dx: ["N390"] }, err: (c) => { c.lines[1].units = 4; c.lines[1].charge = charge("81003", 4); }, denied: [2] },
  { reason: "missing_info", name: "deleted prolonged-service code 99354", base: { lines: [["99215"]], dx: ["J189", "I10"] }, err: (c) => { c.lines.push({ ...structuredClone(c.lines[0]), line: 2, cpt: "99354", charge: charge("99354") }); }, denied: "last" },
  { reason: "missing_info", name: "unclassified drug J3490 with no drug detail", base: { lines: [["99213", ["25"]], ["96372"], ["J1885", [], 4]], dx: ["M5450"] }, err: (c) => { c.lines[2].cpt = "J3490"; c.lines[2].units = 1; c.lines[2].charge = charge("J3490"); }, denied: [3] },
  { reason: "missing_info", name: "procedure code keyed with 4 digits", base: { lines: [["99213"]], dx: ["J029"] }, err: (c) => { c.lines[0].cpt = "9921"; }, denied: [1] },
  { reason: "invalid_modifier", name: "modifier 59 on an E/M with a joint injection", base: { lines: [["99214", ["25"]], ["20610"]], dx: ["M1711"] }, err: (c) => { c.lines[0].modifiers = ["59"]; }, denied: [1] },
  { reason: "invalid_modifier", name: "QW on a test that is not CLIA-waived (CBC)", base: { lines: [["99213"], ["85025"]], dx: ["D649"] }, err: (c) => { c.lines[1].modifiers.push("QW"); }, denied: [2] },
  { reason: "global_period", name: "E/M same day as abscess drainage, no -25", base: { lines: [["99213", ["25"]], ["10060"]], dx: ["L0231"] }, err: (c) => { c.lines[0].modifiers = []; }, denied: [1] },
  { reason: "global_period", name: "E/M same day as knee injection, no -25", base: { lines: [["99214", ["25"]], ["20610"]], dx: ["M1711"] }, err: (c) => { c.lines[0].modifiers = []; }, denied: [1] },
  { reason: "global_period", name: "E/M same day as ear wax removal, no -25", base: { lines: [["99213", ["25"]], ["69210"]], dx: ["H6121"] }, err: (c) => { c.lines[0].modifiers = []; }, denied: [1] },
];

const PAYER_ROTATION = ["medicare", "commercial", "medicaid"];
const claims = [];
for (const s of S) {
  for (let k = 0; k < 3; k++) {
    const payer = s.base.payer ?? (s.reason === "noncovered_routine" || s.reason === "invalid_modifier" && s.name.includes("QW") ? "medicare" : PAYER_ROTATION[k]);
    const base = { ...s.base, payer };
    const clean = claim(base);
    claims.push({ ...clean, label: { denial: false, reason: null, scenario: s.name, twin_of: null } });
    const bad = claim(base);
    s.err(bad); total(bad);
    const deniedLines = s.denied === "all" ? bad.lines : s.denied === "last" ? [bad.lines.at(-1)] : bad.lines.filter((l) => s.denied.includes(l.line));
    const r = REASONS.find((x) => x.id === s.reason);
    claims.push({ ...bad, label: { denial: true, reason: s.reason, carcs: r.carcs, scenario: s.name, denied_dollars: Math.round(deniedLines.reduce((x, l) => x + l.charge, 0) * 100) / 100 } });
  }
}
const out = { _note: "SECOND HOLD-OUT: same MAC-published reasons, new codes and situations; written 2026-12-31 after the fixes, before scoring; rules frozen. Fake people/IDs; real codes; CMS 2024 national charges. TEST CLAIMS.", sources: SOURCES, reasons: REASONS, scenarios: S.map((s) => ({ reason: s.reason, name: s.name })), claims };
writeFileSync(new URL("./mac-holdout2-2026-12-31.json", import.meta.url), JSON.stringify(out, null, 1));
console.log(`${claims.length} claims: ${claims.filter((c) => c.label.denial).length} with a published denial reason, ${claims.filter((c) => !c.label.denial).length} clean twins; ${S.length} scenarios over ${new Set(S.map((s) => s.reason)).size} reasons`);
