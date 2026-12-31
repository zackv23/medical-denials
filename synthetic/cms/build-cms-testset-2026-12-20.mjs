// Builds a real-format claim test set from public CMS data (2026-12-20). No patient data of any kind.
//   node synthetic/cms/build-cms-testset-2026-12-20.mjs
// Real parts: the HCPCS/CPT codes urgent care and pediatric clinics bill, and their 2024 national average submitted
// charges from CMS's Medicare Physician & Other Practitioners by Geography and Service file (cms-puf-2024-*.json).
// The ICD-10-CM codes are real codes for each visit type. The errors seeded into copies of each visit are the ones
// CMS, NCCI and CPT publish (see SOURCES); the expected flag for each comes from that published rule, not from the checker.
// Made-up parts: people, IDs and NPIs (same fake-data rules as synthetic/README.md: member IDs start with TEST, NPIs
// start with 9, payers end in "(TEST)").
import { readFileSync, writeFileSync } from "node:fs";

const SOURCES = {
  charges: "CMS Medicare Physician & Other Practitioners - by Geography and Service, 2024, National (data.cms.gov dataset 6fea9d79-0129-4e4c-b1b8-23cd86a4f435)",
  code_pair: "CMS NCCI Policy Manual ch. 11 (93000 includes 93005/93010; 81002/81003 mutually exclusive); CMS MLN on 99211 with 96372",
  missing_qw: "CMS CLIA-waived test list (MLN MM12093 and quarterly updates): waived tests need modifier QW",
  mod25_non_em: "CPT modifier 25 definition (E/M services only)",
  dx_not_supported: "Medicare NCD 190.x / MAC lab and EKG LCDs: the diagnosis must support the test",
  icd10_missing_7th: "ICD-10-CM Official Guidelines I.C.19.a (7th character required for injury codes)",
  icd10_format: "X12 837P 5010 HI segment: ICD-10 codes without the decimal point",
  duplicate_line: "CMS Claims Processing Manual ch. 12 / payer duplicate-claim edits (CARC 18)",
  preventive_problem_no_25: "CPT Preventive Medicine Services guidelines: problem-oriented E/M same day reported with modifier 25",
  age_code_mismatch: "CPT descriptors 99381-99387 / 99391-99397 (age bands)",
  vaccine_admin_age: "CPT descriptors 90460/90461 (patients through 18 years with counseling)",
  medicare_noncovered_preventive: "Medicare Benefit Policy Manual ch. 16 sec. 90 (routine physical checkups excluded); MLN on G0402/G0438/G0439",
  timely_filing: "42 CFR 424.44 (Medicare: 12 months from the date of service)",
  pos_invalid: "CMS Place of Service code set (2 digits)",
};

const here = new URL("./", import.meta.url);
const puf = JSON.parse(readFileSync(new URL("cms-puf-2024-national-codes-2026-12-20.json", here), "utf8"));
const price = {};
for (const r of puf.rows) if (r.Place_Of_Srvc === "O" || !price[r.HCPCS_Cd]) price[r.HCPCS_Cd] = Math.round(Number(r.Avg_Sbmtd_Chrg) * 100) / 100;
// Codes with no Medicare national row (pediatric preventive visits and child vaccines): test charges, marked as such.
const PEDS_TEST_CHARGE = { 99382: 210, 99392: 195, 99393: 195, 99394: 215, 99395: 225, 99397: 260, 90461: 30, 90707: 95, 90651: 290 };
const charge = (cpt, units = 1) => Math.round((price[cpt] ?? PEDS_TEST_CHARGE[cpt]) * units * 100) / 100;

let seed = 20261220;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (a) => a[Math.floor(rnd() * a.length)];
function npi9() { // 10 digits, starts with 9, valid NPI check digit
  const body = "9" + String(Math.floor(rnd() * 1e8)).padStart(8, "0");
  const d = ("80840" + body).split("").map(Number);
  let s = 0;
  for (let i = d.length - 1, dbl = true; i >= 0; i--, dbl = !dbl) { let x = d[i]; if (dbl) { x *= 2; if (x > 9) x -= 9; } s += x; }
  return body + String((10 - (s % 10)) % 10);
}
const CLINIC = { name: "Sample Urgent Care (TEST)", npi: npi9(), taxonomy: "261QU0200X", address: { line1: "100 Test Plaza", city: "Phoenix", state: "AZ", zip: "850310001" } };
const PEDS = { name: "Sample Pediatrics (TEST)", npi: npi9(), taxonomy: "208000000X", address: { line1: "200 Test Plaza", city: "Phoenix", state: "AZ", zip: "850310002" } };
const PAYERS = {
  commercial: { type: "commercial", payer_id: "TSTCOM", name: "Commercial Health Plan (TEST)" },
  medicaid: { type: "medicaid", payer_id: "TSTMCD", name: "State Medicaid (TEST)" },
  medicare: { type: "medicare", payer_id: "TSTMCR", name: "Medicare Part B (TEST)" },
  medicare_advantage: { type: "medicare_advantage", payer_id: "TSTMA", name: "Medicare Advantage (TEST)" },
};
const GOV = new Set(["medicare", "medicare_advantage", "medicaid"]);
const QW = new Set(["87880", "87804", "87811", "81003", "83036", "86308"]);
const FIRST = ["Avery", "Jordan", "Riley", "Casey", "Quinn", "Rowan", "Sage", "Emery", "Parker", "Hayden"];
const LAST = ["Testwell", "Sampleton", "Exampler", "Mockford", "Fakely", "Demoson"];

// ---- visit types: real codes, real ICD-10-CM codes (no decimal point), clinic and allowed payers ----
const VISITS = [
  { key: "strep", dx: ["J020"], lines: [["99213"], ["87880"]], payers: ["commercial", "medicaid", "medicare", "medicare_advantage"], age: [8, 70] },
  { key: "influenza", dx: ["J111"], lines: [["99214"], ["87804"]], payers: ["commercial", "medicaid", "medicare"], age: [10, 80] },
  { key: "covid", dx: ["U071"], lines: [["99213"], ["87811"]], payers: ["commercial", "medicare", "medicare_advantage"], age: [20, 80] },
  { key: "uti", dx: ["N390", "R300"], lines: [["99213"], ["81003"]], payers: ["commercial", "medicaid", "medicare"], age: [18, 85] },
  { key: "ankle_sprain", dx: ["S93401A"], lines: [["99213"], ["73610"]], payers: ["commercial", "medicaid", "medicare"], age: [12, 70] },
  { key: "wrist_injury", dx: ["S6990XA"], lines: [["99213"], ["73110"]], payers: ["commercial", "medicare"], age: [12, 80] },
  { key: "laceration", dx: ["S0181XA"], lines: [["99213", ["25"]], ["12001"]], payers: ["commercial", "medicaid", "medicare"], age: [5, 75] },
  { key: "abscess", dx: ["L0291"], lines: [["99213", ["25"]], ["10060"]], payers: ["commercial", "medicare"], age: [18, 75] },
  { key: "asthma_neb", dx: ["J4521"], lines: [["99214", ["25"]], ["94640"]], payers: ["commercial", "medicaid"], age: [6, 40] },
  { key: "back_pain_toradol", dx: ["M5450"], lines: [["99213", ["25"]], ["96372"], ["J1885", [], 4]], payers: ["commercial", "medicaid", "medicare"], age: [25, 70] },
  { key: "chest_pain_ekg", dx: ["R079"], lines: [["99214"], ["93000"]], payers: ["commercial", "medicare", "medicare_advantage"], age: [35, 85] },
  { key: "pneumonia_cxr", dx: ["J189"], lines: [["99214"], ["71046"]], payers: ["commercial", "medicare"], age: [40, 85] },
  { key: "hyperglycemia", dx: ["E1165"], lines: [["99214"], ["82962"], ["83036"]], payers: ["commercial", "medicare"], age: [40, 80] },
  // pediatrics
  { key: "well_child_3y", peds: true, dx: ["Z00129"], lines: [["99392"], ["90460"], ["90707"]], payers: ["commercial", "medicaid"], age: [3, 3] },
  { key: "well_child_plus_sick", peds: true, dx: ["Z00129", "H6691"], lines: [["99393"], ["99213", ["25"]]], payers: ["commercial", "medicaid"], age: [6, 10] },
  { key: "adolescent_well_hpv", peds: true, dx: ["Z00129"], lines: [["99394"], ["90460"], ["90651"]], payers: ["commercial", "medicaid"], age: [12, 16] },
  { key: "adult_flu_shot", dx: ["Z23"], lines: [["90471"], ["90686"]], payers: ["commercial", "medicare"], age: [25, 80] },
  { key: "medicare_awv", dx: ["Z0000"], lines: [["G0439"]], payers: ["medicare"], age: [66, 85] },
];

// ---- published errors: each makes one change and names the flag the published rule predicts ----
const ERRORS = [
  { flag: "claim_error:code_pair", when: (v) => v.key === "chest_pain_ekg", apply: (c) => addLine(c, "93010") },
  { flag: "claim_error:code_pair", when: (v) => v.key === "uti", apply: (c) => addLine(c, "81002") },
  { flag: "claim_error:code_pair", when: (v, p) => v.key === "back_pain_toradol" && p === "medicare", apply: (c) => { c.lines[0].cpt = "99211"; c.lines[0].modifiers = []; c.lines[0].charge = charge("99211"); } },
  { flag: "claim_error:missing_qw", when: (v, p) => GOV.has(p) && v.lines.some(([x]) => QW.has(x)), apply: (c) => c.lines.forEach((l) => (l.modifiers = l.modifiers.filter((m) => m !== "QW"))) },
  { flag: "claim_error:mod25_non_em", when: (v) => ["laceration", "abscess"].includes(v.key), apply: (c) => { c.lines[0].modifiers = []; c.lines[1].modifiers.push("25"); } },
  { flag: "claim_error:dx_not_supported", when: (v) => v.key === "strep", apply: (c) => { c.claim_info.diagnoses = ["S93401A"]; } },
  { flag: "claim_error:dx_not_supported", when: (v) => v.key === "chest_pain_ekg", apply: (c) => { c.claim_info.diagnoses = ["Z0000"]; } },
  { flag: "claim_error:icd10_missing_7th", when: (v) => v.key === "ankle_sprain", apply: (c) => { c.claim_info.diagnoses = ["S93401"]; } },
  { flag: "claim_error:icd10_format", when: (v) => v.key === "influenza", apply: (c) => { c.claim_info.diagnoses = ["J11.1"]; } },
  { flag: "claim_error:duplicate_line", when: (v) => v.key === "covid", apply: (c) => { c.lines.push({ ...structuredClone(c.lines[1]), line: c.lines.length + 1 }); } },
  { flag: "claim_error:preventive_problem_no_25", when: (v) => v.key === "well_child_plus_sick", apply: (c) => { c.lines[1].modifiers = []; } },
  { flag: "claim_error:age_code_mismatch", when: (v) => v.key === "well_child_3y", apply: (c) => { c.patient.dob = c.subscriber.dob = shiftYears(c.lines[0].dos_from, -7); } },
  { flag: "claim_error:vaccine_admin_age", when: (v, p) => v.key === "adult_flu_shot" && p === "commercial", apply: (c) => { c.lines[0].cpt = "90460"; c.lines[0].charge = charge("90460"); } },
  { flag: "claim_error:medicare_noncovered_preventive", when: (v) => v.key === "medicare_awv", apply: (c) => { c.lines[0].cpt = "99397"; c.lines[0].charge = charge("99397"); } },
  { flag: "claim_error:timely_filing", when: (v, p) => p === "medicare" && ["strep", "ankle_sprain"].includes(v.key), apply: (c) => { c.submitted_date = shiftDays(c.lines[0].dos_from, 400); } },
  { flag: "claim_error:pos_invalid", when: (v) => v.key === "asthma_neb", apply: (c) => { c.claim_info.place_of_service = "2"; } },
];

function shiftDays(d, n) { return new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10); }
function shiftYears(d, n) { return `${Number(d.slice(0, 4)) + n}${d.slice(4)}`; }
function addLine(c, cpt) { c.lines.push({ line: c.lines.length + 1, dos_from: c.lines[0].dos_from, place_of_service: c.claim_info.place_of_service, cpt, modifiers: [], units: 1, dx_pointers: ["A"], charge: charge(cpt) }); }
const retotal = (c) => (c.claim_info.total_charge = Math.round(c.lines.reduce((n, l) => n + l.charge, 0) * 100) / 100);

let n = 0;
function makeClaim(v, payerKey) {
  n++;
  const dos = `2026-${String(1 + Math.floor(rnd() * 11)).padStart(2, "0")}-${String(1 + Math.floor(rnd() * 27)).padStart(2, "0")}`;
  const age = v.age[0] + Math.floor(rnd() * (v.age[1] - v.age[0] + 1));
  const dob = `${Number(dos.slice(0, 4)) - age - 1}-${String(1 + Math.floor(rnd() * 12)).padStart(2, "0")}-${String(1 + Math.floor(rnd() * 27)).padStart(2, "0")}`;
  const realAge = Number(dos.slice(0, 4)) - Number(dob.slice(0, 4)) - (dos.slice(5) < dob.slice(5) ? 1 : 0);
  const fixedDob = realAge === age ? dob : `${Number(dob.slice(0, 4)) + (realAge - age)}${dob.slice(4)}`;
  const first = pick(FIRST), last = pick(LAST);
  const org = v.peds ? PEDS : CLINIC;
  const pos = v.peds ? "11" : "20";
  const gov = GOV.has(payerKey);
  const c = {
    claim_id: `CMSRF-${String(n).padStart(5, "0")}`, test_claim: true, form: "CMS-1500", submitted_date: shiftDays(dos, 5),
    payer: PAYERS[payerKey],
    subscriber: { member_id: `TEST${String(Math.floor(rnd() * 1e8)).padStart(8, "0")}`, first, last, dob: fixedDob },
    patient: { first, last, dob: fixedDob, sex: pick(["F", "M"]), address: { line1: `${100 + n} Example St`, city: "Phoenix", state: "AZ", zip: "85031" } },
    billing_provider: { name: org.name, npi: org.npi, taxonomy: org.taxonomy, address: org.address },
    rendering_provider: { first: "Test", last: v.peds ? "Pediatrician" : "Clinician", npi: npi9(), taxonomy: v.peds ? "208000000X" : "363LF0000X" },
    claim_info: { place_of_service: pos, diagnoses: [...v.dx], total_charge: 0 },
    lines: v.lines.map(([cpt, mods = [], units = 1], i) => ({
      line: i + 1, dos_from: dos, place_of_service: pos, cpt,
      modifiers: [...mods, ...(gov && QW.has(cpt) ? ["QW"] : [])], units,
      dx_pointers: v.dx.map((_, j) => "ABCDEFGHIJKL"[j]).slice(0, 4), charge: charge(cpt, units),
      ...(payerKey === "medicaid" && /^J\d{4}$/.test(cpt) ? { ndc: "99999012301" } : {}),
    })),
    real_sources: { charges: Object.fromEntries(v.lines.map(([cpt]) => [cpt, price[cpt] !== undefined ? "cms_puf_2024_national" : "test_charge_no_medicare_row"])) },
  };
  retotal(c);
  return c;
}

const claims = [];
for (const v of VISITS) for (const p of v.payers) {
  for (let k = 0; k < 3; k++) claims.push({ ...makeClaim(v, p), expected: { flags: [], scenario: v.key, seeded: null } });
  for (const e of ERRORS) if (e.when(v, p)) {
    const c = makeClaim(v, p);
    e.apply(c); retotal(c);
    // 2026-12-31: a Medicare problem visit whose only diagnosis is a routine exam also draws CO-49 (routine exam not covered).
    const also = c.payer.type === "medicare" && c.lines.some((l) => /^992(0[2-5]|1[1-5])$/.test(l.cpt)) && c.claim_info.diagnoses.every((d) => /^Z00(0|1)/.test(d)) ? ["claim_error:routine_dx_problem_visit"] : [];
    claims.push({ ...c, expected: { flags: [e.flag, ...also], scenario: v.key, seeded: e.flag.replace("claim_error:", ""), source: SOURCES[e.flag.replace("claim_error:", "")] } });
  }
}
const out = {
  _note: "Real-format test claims built from public CMS data. Codes and charges are real (2024 national averages); people, IDs and NPIs are fake. TEST CLAIMS: never submit.",
  generated: "2026-12-20", seed: 20261220, count: claims.length, sources: SOURCES, claims,
};
writeFileSync(new URL("../data/cms-realformat-2026-12-20.json", here), JSON.stringify(out, null, 1));
console.log(`${claims.length} claims (${claims.filter((c) => !c.expected.flags.length).length} clean, ${claims.filter((c) => c.expected.flags.length).length} with one published error)`);
