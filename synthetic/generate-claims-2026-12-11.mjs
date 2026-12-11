// Generates 1,000 made-up test claims (CMS-1500/837P and UB-04/837I shapes) with an answer key.
// Usage: node synthetic/generate-claims-2026-12-11.mjs [count] [seed]
// Every identity is fake on purpose:
//   - SSNs use area 666, which the SSA never issues.
//   - Member and group IDs start with TEST; payers are fictional and end in "(TEST)".
//   - NPIs pass the NPI check-digit rule but start with 9 (real NPIs start with 1 or 2).
//   - EINs start with 00 (not an IRS prefix); phone numbers are 555-01xx.
//   - Every claim carries test_claim: true (837 ISA15 = T). Never send these to a payer.
import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { SCENARIOS, SERVICES, EM_FEES, pick, chance, HISTORIAN } from "./scenarios-2026-12-11.mjs";

const COUNT = Number(process.argv[2] ?? 1000);
const SEED = Number(process.argv[3] ?? 20261211);
const OUT = new URL("./data/", import.meta.url);
const FILE = process.argv[4] ?? "claims-2026-12-11.json";

function mulberry32(a) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const r = mulberry32(SEED);
const int = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
const pad = (n, w) => String(n).padStart(w, "0");

// ---------- fake identifiers ----------
export function npiCheckDigit(nine) {
  const digits = ("80840" + nine).split("").map(Number);
  let sum = 0;
  for (let i = digits.length - 1, dbl = true; i >= 0; i--, dbl = !dbl) {
    let d = digits[i];
    if (dbl) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return String((10 - (sum % 10)) % 10);
}
const fakeNpi = () => { const nine = "9" + pad(int(0, 99999999), 8); return nine + npiCheckDigit(nine); };
const fakeSsn = () => `666-${pad(int(1, 99), 2)}-${pad(int(1, 9999), 4)}`;
const fakeEin = () => `00${pad(int(0, 9999999), 7)}`;
const fakePhone = () => `${["480", "602", "623", "815"][int(0, 3)]}55501${pad(int(0, 99), 2)}`; // 555-0100..0199 is reserved for fiction
const memberId = () => "TEST" + Array.from({ length: 8 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789"[int(0, 33)]).join("");

const FIRST_F = ["Avery", "Maria", "Jordan", "Priya", "Elena", "Grace", "Hannah", "Isabel", "Jada", "Keira", "Lena", "Mia", "Nora", "Olivia", "Paige", "Quinn", "Rosa", "Sofia", "Tessa", "Uma", "Vera", "Wren", "Ximena", "Yara", "Zoe", "Amara", "Bianca", "Carmen", "Dana", "Esme"];
const FIRST_M = ["Aaron", "Ben", "Carlos", "Dev", "Eli", "Felix", "Gabe", "Hector", "Ian", "Jamal", "Kai", "Luis", "Marco", "Nate", "Omar", "Pete", "Raj", "Sam", "Theo", "Victor", "Wes", "Xavier", "Yusuf", "Zane", "Andre", "Bryce", "Cole", "Dario", "Emil", "Finn"];
const LAST = ["Testerson", "Samplewood", "Mockley", "Fakhoury", "Demopoulos", "Placeholder", "Exampleton", "Dummond", "Fictor", "Trialsworth", "Synthwell", "Pseudova", "Notreal", "Madeupski", "Instancia", "Specimen", "Prototov", "Mockwell", "Templeton", "Draftman", "Rehearsa", "Simulato", "Proxima", "Standish", "Modelo", "Facsimile", "Replicant", "Varianza", "Cloneby", "Fixturez"];
const STREETS = ["Test Ave", "Sample Rd", "Example Way", "Mock Ln", "Fixture Ct", "Synthetic Blvd", "Demo Dr", "Placeholder Pl"];
const CITIES = [["Phoenix", "AZ", "85004"], ["Mesa", "AZ", "85201"], ["Tempe", "AZ", "85281"], ["Rockford", "IL", "61101"], ["Peoria", "IL", "61602"], ["Tucson", "AZ", "85701"]];
const address = () => { const [city, state, zip] = pick(r, CITIES); return { line1: `${int(100, 9899)} ${pick(r, STREETS)}`, city, state, zip }; };
// Billing providers need a 9-digit ZIP (NUCC item 33, 837 loop 2010AA).
const providerAddress = () => { const a = address(); return { ...a, zip: a.zip + pad(int(1, 9999), 4) }; };

const PAYERS = [
  { name: "TEST Medicare Part B (sample MAC)", payer_id: "TSTMCR", type: "medicare", box1: "Medicare", plan: "MEDICARE PART B TEST" },
  { name: "Mesa Medicare Advantage HMO (TEST)", payer_id: "TSTMMA", type: "medicare_advantage", box1: "Group Health Plan", plan: "MESA MA HMO TEST" },
  { name: "TEST State Medicaid Program", payer_id: "TSTMCD", type: "medicaid", box1: "Medicaid", plan: "STATE MEDICAID TEST" },
  { name: "Saguaro Health Plan PPO (TEST)", payer_id: "TSTSAG", type: "commercial", box1: "Group Health Plan", plan: "SAGUARO PPO TEST" },
  { name: "Prairie Mutual Health (TEST)", payer_id: "TSTPMH", type: "commercial", box1: "Group Health Plan", plan: "PRAIRIE MUTUAL TEST" },
  { name: "Lakeshore Employer Plan (TEST)", payer_id: "TSTLEP", type: "commercial", box1: "Group Health Plan", plan: "LAKESHORE EMP TEST" },
];
const GOV = new Set(["medicare", "medicare_advantage", "medicaid"]);

const PRACTICES = [
  ["Desert Sample Urgent Care LLC", "urgent_care", "261QU0200X"], ["Canyon Test Urgent Care", "urgent_care", "261QU0200X"],
  ["Riverbend Mock Urgent Care", "urgent_care", "261QU0200X"], ["Northside Demo Walk-In Clinic", "urgent_care", "261QU0200X"],
  ["Sonoran Example Family Medicine", "primary_care", "207Q00000X"], ["Prairie Placeholder Primary Care", "primary_care", "207Q00000X"],
  ["Lakeview Fixture Internal Medicine", "primary_care", "207R00000X"], ["Sunrise Sample Pediatrics", "primary_care", "208000000X"],
].map(([name, setting, taxonomy], i) => ({ id: `PRAC${i + 1}`, name, setting, taxonomy, npi: fakeNpi(), tax_id: fakeEin(), address: providerAddress(), phone: fakePhone() }));
const FACILITIES = ["Desert Test Regional Hospital", "Rockford Sample Medical Center", "Tucson Mock Community Hospital"]
  .map((name, i) => ({ id: `FAC${i + 1}`, name: `${name} Outpatient Urgent Care`, taxonomy: "282N00000X", npi: fakeNpi(), tax_id: fakeEin(), address: providerAddress(), phone: fakePhone() }));
const CREDS = { urgent_care: [["MD", "207P00000X", "Emergency Medicine"], ["DO", "207Q00000X", "Family Medicine"], ["PA-C", "363A00000X", "Physician Assistant"], ["FNP-C", "363LF0000X", "Nurse Practitioner, Family"]],
  primary_care: [["MD", "207Q00000X", "Family Medicine"], ["MD", "207R00000X", "Internal Medicine"], ["DO", "207Q00000X", "Family Medicine"], ["MD", "208000000X", "Pediatrics"], ["FNP-C", "363LF0000X", "Nurse Practitioner, Family"]] };
const DOCTORS = [];
for (const p of PRACTICES) for (let i = 0; i < 7; i++) {
  const [cred, taxonomy, specialty] = p.taxonomy === "208000000X" ? ["MD", "208000000X", "Pediatrics"] : pick(r, CREDS[p.setting]);
  DOCTORS.push({ practice: p.id, first: pick(r, [...FIRST_F, ...FIRST_M]), last: `${pick(r, LAST)}-Dr${DOCTORS.length + 1}`, cred, taxonomy, specialty, npi: fakeNpi() });
}
for (const f of FACILITIES) for (let i = 0; i < 4; i++)
  DOCTORS.push({ practice: f.id, first: pick(r, [...FIRST_F, ...FIRST_M]), last: `${pick(r, LAST)}-Dr${DOCTORS.length + 1}`, cred: "MD", taxonomy: "207P00000X", specialty: "Emergency Medicine", npi: fakeNpi() });

// ---------- AMA 2021 office E/M (answer key) ----------
const RANK = { straightforward: 0, low: 1, moderate: 2, high: 3 };
const LEVELS = ["straightforward", "low", "moderate", "high"];
const EM = { new: ["99202", "99203", "99204", "99205"], established: ["99212", "99213", "99214", "99215"] };
const TIME = { new: [["99205", 60], ["99204", 45], ["99203", 30], ["99202", 15]], established: [["99215", 40], ["99214", 30], ["99213", 20], ["99212", 10]] };
const TEST_KEYS = new Set(["strep", "flu", "covid", "ua", "glucose", "a1c", "ekg", "mono", "xrAnkle3", "xrAnkle2", "xrWrist3", "xrChest2"]);
function dataLevel(d) {
  // Category 1 items: each unique test ordered/reviewed, each unique external source; historian counts toward 3.
  const cat1 = d.tests + d.external;
  if (cat1 + (d.historian ? 1 : 0) >= 3 || d.interpUnbilled || d.discuss) return "moderate";
  if (cat1 >= 2 || d.historian) return "low";
  return "straightforward";
}
const middle = (...lv) => LEVELS[lv.map((x) => RANK[x]).sort((a, b) => a - b)[1]];

// ---------- dates ----------
const day = (s) => new Date(s + "T00:00:00Z");
const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (d, n) => new Date(d.getTime() + n * 86400000);
const SUBMIT_MAX = day("2026-12-11");

function weightedScenario(filter) {
  const list = SCENARIOS.filter(filter);
  const total = list.reduce((n, s) => n + s.weight, 0);
  let x = r() * total;
  for (const s of list) { x -= s.weight; if (x <= 0) return s; }
  return list[list.length - 1];
}

// ---------- errors to seed ----------
const PRO_ERRORS = { missing_demographics: 2, zip_invalid: 2, missing_taxonomy: 2, missing_payer_id: 1, no_charges: 1, missing_ndc: 3, dx_not_supported: 5, ncci_ptp: 4, mue_exceeded: 4, under_coded: 10, over_coded: 8, missed_addon: 10, missing_modifier: 6, missing_member_id: 2, dob_after_dos: 2, invalid_npi: 3, missing_npi: 2, icd10_missing_7th: 3, icd10_format: 2, dx_pointer_invalid: 3, pos_invalid: 2, total_mismatch: 3, timely_filing: 2, code_pair: 3, mod25_non_em: 2, missing_qw: 4, duplicate_line: 2 };
const INST_ERRORS = { missing_demographics: 1, zip_invalid: 1, missing_payer_id: 1, dx_not_supported: 2, mue_exceeded: 2, invalid_tob: 3, invalid_rev_code: 3, missing_hcpcs: 3, missing_patient_status: 2, statement_dates: 2, missing_reason_dx: 2, invalid_npi: 2, missing_member_id: 2, dob_after_dos: 1, total_mismatch: 2, icd10_missing_7th: 2, icd10_format: 1, timely_filing: 1 };
function pickErrors(weights, applicable, n) {
  const chosen = [];
  for (let k = 0; k < n; k++) {
    const opts = Object.entries(weights).filter(([e]) => applicable(e) && !chosen.includes(e) && !(e === "over_coded" && chosen.includes("under_coded")) && !(e === "under_coded" && chosen.includes("over_coded")) && !(e === "invalid_npi" && chosen.includes("missing_npi")) && !(e === "missing_npi" && chosen.includes("invalid_npi")));
    const total = opts.reduce((s, [, w]) => s + w, 0);
    if (!total) break;
    let x = r() * total;
    for (const [e, w] of opts) { x -= w; if (x <= 0) { chosen.push(e); break; } }
  }
  return chosen;
}

const REV = { strep: "0300", flu: "0300", covid: "0300", ua: "0300", glucose: "0300", a1c: "0300", mono: "0300", ekg: "0730", xrAnkle3: "0320", xrAnkle2: "0320", xrWrist3: "0320", xrChest2: "0320", inj: "0761", toradol: "0636", rocephin: "0636", decadron: "0636", neb: "0410", splintArm: "0761", splintLeg: "0761", lac1: "0761", lac2: "0761", id: "0761", tdap: "0636", vaxAdmin: "0771" };

// Tests that can be added to a claim whose diagnoses do not support them (answer key: dx_not_supported).
// ok = ICD-10 prefixes (no decimal) that would support the test, so the seed skips claims where it would be supported.
const UNSUPPORTED = [
  { cpt: "93000", family: ["93000", "93010", "93005"], ok: ["R07", "R00", "R01", "R060", "R55", "R42", "R9431", "I", "Z0181", "T46", "E87"], rev: "0730", charge: 65 },
  { cpt: "83036", family: ["83036"], ok: ["E08", "E09", "E10", "E11", "E13", "R73", "O24", "Z794"], rev: "0300", charge: 38, qw: true },
  { cpt: "71046", family: ["71045", "71046"], ok: ["J", "R05", "R06", "R07", "R09", "R50", "I50", "C34", "S22", "S27"], rev: "0320", charge: 110 },
  { cpt: "73610", family: ["73600", "73610"], ok: ["S82", "S89", "S90", "S93", "S99", "M2557", "M7967", "M1907", "M775"], rev: "0320", charge: 120 },
];
// Column-1 codes in the test NCCI table and the column-2 code to add (modifier indicator 0 or 1, added without a modifier).
const PTP_SEEDS = [["12002", "12001"], ["10060", "12001"], ["73610", "73600"], ["73110", "73100"], ["71046", "71045"], ["29515", "29125"]];
const MUE_TEST = JSON.parse(readFileSync(new URL("./rules/ncci-mue-test-table-2026-12-11.json", import.meta.url), "utf8")).mue;

// ---------- build ----------
const claims = [];
for (let i = 1; i <= COUNT; i++) {
  const institutional = i % 7 === 0; // ~14% UB-04 / 837I hospital outpatient urgent care
  const practice = institutional ? pick(r, FACILITIES) : pick(r, PRACTICES);
  const setting = institutional ? "urgent_care" : practice.setting;
  const pedsPractice = practice.taxonomy === "208000000X";

  // patient
  const ageBand = pedsPractice ? "child" : pick(r, ["child", "adult", "adult", "adult", "senior", "senior"]);
  const age = ageBand === "child" ? int(1, 17) : ageBand === "adult" ? int(18, 64) : int(65, 92);
  const payer = age >= 65 ? pick(r, [PAYERS[0], PAYERS[0], PAYERS[1]]) : age < 18 ? pick(r, [PAYERS[2], PAYERS[2], PAYERS[3], PAYERS[4], PAYERS[5]]) : pick(r, [PAYERS[2], PAYERS[3], PAYERS[4], PAYERS[5], PAYERS[3]]);
  let sex = r() < 0.52 ? "F" : "M";
  const scenario = weightedScenario((s) => s.settings.includes(setting) && (s.minAge ?? 0) <= age && (s.maxAge ?? 200) >= age && (!s.sex || s.sex === sex));
  const peds = age < 13;
  const ctx = { age, sex, peds };
  const v = scenario.build(r, ctx);

  const dos = addDays(day("2026-01-05"), int(0, 333));
  const submitted = new Date(Math.min(addDays(dos, int(1, 10)).getTime(), SUBMIT_MAX.getTime()));
  const dob = addDays(dos, -(age * 365 + int(10, 350)));
  const first = sex === "F" ? pick(r, FIRST_F) : pick(r, FIRST_M);
  const last = pick(r, LAST);
  const patientType = chance(r, 0.25) ? "new" : "established";
  const doctor = pick(r, DOCTORS.filter((d) => d.practice === practice.id));

  // ---- data, risk, E/M (answer key) ----
  const services = v.services.map((s) => ({ ...s, units: s.units ?? SERVICES[s.key].units ?? 1 }));
  const historian = !!v.historian || (peds && chance(r, 0.7));
  const external = !!v.external;
  const discuss = !!v.discuss;
  const sendOuts = v.sendOuts ?? [];
  const testsCount = new Set(services.filter((s) => TEST_KEYS.has(s.key)).map((s) => s.key)).size + new Set(sendOuts).size;
  const dl = dataLevel({ tests: testsCount, external: external ? 1 : 0, historian, interpUnbilled: false, discuss });
  const mdm = middle(v.problem, dl, v.risk);
  let emCode = EM[patientType][RANK[mdm]];
  let minutes;
  if (!institutional && chance(r, 0.25)) {
    minutes = int(12, 55);
    for (const [code, min] of TIME[patientType]) if (minutes >= min) { if (Number(code.slice(-1)) > Number(emCode.slice(-1))) emCode = code; break; }
  }
  const hasProc = services.some((s) => SERVICES[s.key].proc);
  const gov = GOV.has(payer.type);

  // ---- note ----
  const xrayRead = services.some((s) => s.key.startsWith("xr")) && chance(r, 0.5);
  const assessHead = pick(r, ["Assessment:", "Impression:", "A/P:", "Assessment/Plan:"]);
  const assessList = v.assess.split("; ");
  const noteLines = [
    `${age} y/o ${sex === "F" ? "female" : "male"}, ${patientType === "new" ? "new patient" : "established patient"}.`,
    `CC: ${v.cc}.`,
    ...v.hpi,
    ...(historian ? [pick(r, HISTORIAN)] : []),
    `Vitals: BP ${int(104, 148)}/${int(62, 92)}, RR ${int(12, 22)}, Wt ${peds ? int(10, 45) : int(48, 125)} kg.`,
    v.exam,
    ...services.filter((s) => s.say).map((s) => s.say),
    ...(xrayRead ? [pick(r, ["My read of the films agrees: no acute bony abnormality.", "I personally reviewed the x-ray images."])] : []),
    ...(v.sayExtra ?? []),
    ...(external ? [pick(r, ["Reviewed outside records from prior hospital visit.", "Reviewed records from cardiology office."])] : []),
    ...(discuss ? [pick(r, ["Discussed with Dr. Ortho on-call by phone, agrees with splint and follow up.", "Discussed case with on-call orthopedics, will see in clinic."])] : []),
    `${assessHead} ${assessList.length > 1 ? assessList.map((a, k) => `${k + 1}) ${a}`).join(" ") : assessList[0]}.`,
    `Plan: ${v.plan.map((p) => p.replace(/\.$/, "")).join(". ")}.`,
    ...(minutes ? [pick(r, [`Total time on date of service ${minutes} minutes.`, `I spent ${minutes} minutes total on this visit today including documentation.`])] : []),
  ];
  const note = noteLines.join("\n");

  // ---- correct lines ----
  const dxCodes = [...v.dx];
  const lines = [];
  const pos = institutional ? "22" : setting === "urgent_care" ? "20" : "11";
  const emLine = { cpt: institutional ? (payer.type === "medicare" ? "G0463" : emCode) : emCode, modifiers: !institutional && hasProc ? ["25"] : [], units: 1, dx_pointers: dxCodes.map((_, k) => "ABCD"[k]).slice(0, 4) };
  emLine.charge = EM_FEES[emCode] ?? 150;
  if (institutional) { emLine.revenue_code = "0456"; emLine.charge = Math.round(emLine.charge * 1.8); }
  lines.push(emLine);
  for (const s of services) {
    const svc = SERVICES[s.key];
    const l = { cpt: svc.code, modifiers: svc.qw && gov && !institutional ? ["QW"] : [], units: s.units, dx_pointers: ["A"], charge: svc.charge * s.units, key: s.key };
    if (institutional) { l.revenue_code = REV[s.key]; l.charge = Math.round(l.charge * 1.8); }
    if (payer.type === "medicaid" && /^J/.test(svc.code)) l.ndc = `99999-${pad(int(100, 9999), 4)}-${pad(int(1, 99), 2)}`; // made-up NDC (labeler 99999)
    lines.push(l);
  }
  const correctBilled = lines.map((l) => [l.cpt, ...l.modifiers].join("-"));

  // ---- seed errors ----
  const nErr = chance(r, 0.3) ? 0 : chance(r, 0.72) ? 1 : 2;
  const emRank = Number(emCode.slice(-1));
  const nonEm = lines.slice(1);
  const applicable = (e) => {
    const nonEm = lines.slice(1);
    if (e === "under_coded") return emRank > 2;
    if (e === "over_coded") return emRank < 5;
    if (e === "missed_addon") return nonEm.length > 0 && !(nonEm.length === 1 && hasProc && lines[0].modifiers.length === 0);
    if (e === "missing_modifier") return hasProc;
    if (e === "icd10_missing_7th") return /^[ST]/.test(dxCodes[0]);
    if (e === "timely_filing") return payer.type === "medicare";
    if (e === "code_pair") return nonEm.some((l) => l.cpt === "93000" || l.cpt === "81002");
    if (e === "mod25_non_em" || e === "duplicate_line") return nonEm.some((l) => !l.cpt.startsWith("J"));
    if (e === "missing_qw") return nonEm.some((l) => l.modifiers.includes("QW"));
    if (e === "missing_ndc") return nonEm.some((l) => l.ndc);
    if (e === "dx_not_supported") return UNSUPPORTED.some((t) => !lines.some((l) => l.cpt === t.cpt || t.family.includes(l.cpt)) && !t.ok.some((pre) => dxCodes.some((d) => d.startsWith(pre))));
    if (e === "ncci_ptp") return PTP_SEEDS.some(([a]) => lines.some((l) => l.cpt === a));
    if (e === "mue_exceeded") return nonEm.some((l) => MUE_TEST[l.cpt] !== undefined);
    if (e === "missing_hcpcs") return nonEm.some((l) => /^03|^0636|^0730/.test(l.revenue_code ?? ""));
    return true;
  };
  const picked = pickErrors(institutional ? INST_ERRORS : PRO_ERRORS, applicable, nErr);
  const errors = [];
  const expected = [];
  let memberIdVal = memberId(), dobVal = iso(dob), posVal = pos, dosVal = iso(dos), submittedVal = iso(submitted);
  let renderNpi = doctor.npi, tob = "0131", patientStatus = "01", stmtFrom = dosVal, stmtTo = dosVal, reasonDx = dxCodes[0];
  let totalOverride = null;
  // Seeds that add or remove lines go first, so the answer key matches the final claim.
  const ORDER = ["missed_addon", "under_coded", "over_coded", "missing_modifier"];
  picked.sort((a, b) => (ORDER.includes(b) ? 1 : 0) - (ORDER.includes(a) ? 1 : 0));
  for (const e of picked) {
    if (!applicable(e)) continue; // an earlier seed removed what this one needs
    errors.push(e);
    if (e === "under_coded" || e === "over_coded") {
      const shift = e === "under_coded" ? -1 : 1;
      const codes = EM[patientType];
      const billed = codes[codes.indexOf(emCode) + shift] ?? emCode;
      lines[0].cpt = institutional && payer.type === "medicare" ? "G0463" : billed;
      lines[0].charge = EM_FEES[billed];
      expected.push(`${e}:${emCode}`);
    } else if (e === "missed_addon") {
      const idx = 1 + Math.floor(r() * nonEm.length);
      const [gone] = lines.splice(idx, 1);
      expected.push(`missed_addon:${gone.cpt}`);
    } else if (e === "missing_modifier") {
      lines[0].modifiers = lines[0].modifiers.filter((m) => m !== "25");
      expected.push("missing_modifier:"); // code filled in below, after any E/M level seed
    } else {
      expected.push(`claim_error:${e}`);
      if (e === "missing_member_id") memberIdVal = "";
      if (e === "dob_after_dos") dobVal = iso(addDays(dos, int(1, 400)));
      if (e === "invalid_npi") { if (institutional) renderNpi = renderNpi.slice(0, 9) + ((Number(renderNpi[9]) + int(1, 8)) % 10); else renderNpi = renderNpi.slice(0, 9) + ((Number(renderNpi[9]) + int(1, 8)) % 10); }
      if (e === "missing_npi") renderNpi = "";
      if (e === "icd10_missing_7th") dxCodes[0] = dxCodes[0].slice(0, -1);
      if (e === "icd10_format") dxCodes[0] = dxCodes[0].slice(0, 3) + "." + dxCodes[0].slice(3);
      if (e === "dx_pointer_invalid") { const l = lines[Math.floor(r() * lines.length)]; l.dx_pointers = chance(r, 0.5) ? [] : ["E"]; }
      if (e === "pos_invalid") posVal = pick(r, ["00", "1", "2O"]);
      if (e === "total_mismatch") totalOverride = int(1, 3);
      if (e === "timely_filing") { dosVal = iso(addDays(day("2025-05-01"), int(0, 180))); stmtFrom = stmtTo = dosVal; submittedVal = iso(addDays(SUBMIT_MAX, -int(0, 20))); }
      if (e === "code_pair") { const l = lines.find((x) => x.cpt === "93000" || x.cpt === "81002"); lines.push({ ...l, cpt: l.cpt === "93000" ? "93010" : "81003", key: undefined, modifiers: l.cpt === "81002" && gov && !institutional ? ["QW"] : [] }); }
      if (e === "mod25_non_em") { const l = pick(r, lines.slice(1).filter((x) => !x.cpt.startsWith("J"))); l.modifiers = [...l.modifiers, "25"]; }
      if (e === "missing_qw") for (const l of lines) l.modifiers = l.modifiers.filter((m) => m !== "QW");
      if (e === "duplicate_line") { const l = pick(r, lines.slice(1).filter((x) => !x.cpt.startsWith("J"))); lines.push({ ...l, modifiers: [...l.modifiers] }); }
      if (e === "invalid_tob") tob = pick(r, ["131", "0B31", "01311"]);
      if (e === "invalid_rev_code") { const l = pick(r, lines); l.revenue_code = l.revenue_code.slice(1); }
      if (e === "missing_hcpcs") { const l = lines.find((x) => /^03|^0636|^0730/.test(x.revenue_code ?? "")); l.cpt = ""; l.modifiers = []; }
      if (e === "missing_patient_status") patientStatus = "";
      if (e === "no_charges") lines[lines.length - 1].charge = 0;
      if (e === "missing_ndc") for (const l of lines) delete l.ndc;
      if (e === "dx_not_supported") {
        const t = pick(r, UNSUPPORTED.filter((t) => !lines.some((l) => l.cpt === t.cpt || t.family.includes(l.cpt)) && !t.ok.some((pre) => dxCodes.some((d) => d.startsWith(pre)))));
        lines.push({ cpt: t.cpt, modifiers: t.qw && gov && !institutional ? ["QW"] : [], units: 1, dx_pointers: ["A"], charge: institutional ? Math.round(t.charge * 1.8) : t.charge, ...(institutional ? { revenue_code: t.rev } : {}) });
      }
      if (e === "ncci_ptp") { const [a, b] = pick(r, PTP_SEEDS.filter(([a]) => lines.some((l) => l.cpt === a))); const la = lines.find((l) => l.cpt === a); lines.push({ ...la, cpt: b, modifiers: [], units: 1, charge: Math.round(la.charge * 0.8) }); }
      if (e === "mue_exceeded") { const l = pick(r, lines.slice(1).filter((x) => MUE_TEST[x.cpt] !== undefined)); const per = l.charge / l.units; l.units = MUE_TEST[l.cpt] + int(1, 3); l.charge = Math.round(per * l.units * 100) / 100; }
      if (e === "statement_dates") { stmtFrom = iso(addDays(dos, 2)); stmtTo = iso(dos); }
      if (e === "missing_reason_dx") reasonDx = "";
    }
  }
  // A duplicated line can also push a code over its unit limit; the answer key records that too.
  const unitSum = {};
  for (const l of lines) unitSum[l.cpt] = (unitSum[l.cpt] ?? 0) + l.units;
  if (!expected.includes("claim_error:mue_exceeded") && Object.entries(unitSum).some(([c, u]) => MUE_TEST[c] !== undefined && u > MUE_TEST[c])) expected.push("claim_error:mue_exceeded");
  const mm = expected.indexOf("missing_modifier:");
  if (mm >= 0) expected[mm] = `missing_modifier:${lines[0].cpt}-25`;
  // An under-coded or over-coded seed on a facility claim is not a facility error: no E/M check runs there.
  const lineTotal = lines.reduce((n, l) => n + l.charge, 0);
  const total = lineTotal + (totalOverride ?? 0);

  const later = new Set(errors);
  const subscriberIsPatient = !(age < 18) || payer.type === "medicaid";
  const patient = { last, first, middle_initial: "ABCDEFGHJKLMNPRSTW"[int(0, 17)], dob: dobVal, sex, ssn_fake: fakeSsn(), address: address(), phone: fakePhone(), account_number: `SYN${pad(i, 7)}` };
  const subscriber = subscriberIsPatient
    ? { relationship: "self", last, first, member_id: memberIdVal, group_number: payer.type === "commercial" ? `TESTGRP${pad(int(1000, 9999), 4)}` : "", dob: dobVal, sex }
    : { relationship: "child", last, first: sex === "F" ? pick(r, FIRST_M) : pick(r, FIRST_F), member_id: memberIdVal, group_number: `TESTGRP${pad(int(1000, 9999), 4)}`, dob: iso(addDays(dob, -int(22, 40) * 365)), sex: sex === "F" ? "M" : "F" };

  if (later.has("missing_demographics")) { const k = pick(r, ["first", "dob", "sex", "address"]); if (k === "address") patient.address.city = ""; else patient[k] = ""; if (k === "dob" && subscriber.relationship === "self") subscriber.dob = ""; }
  if (later.has("zip_invalid")) patient.address.zip = pick(r, ["8500", "850041", "8500A"]);
  const claim = {
    claim_id: `SYN-2026-${pad(i, 6)}`,
    test_claim: true,
    form: institutional ? "UB-04" : "CMS-1500",
    transaction: institutional ? "837I" : "837P",
    submitted_date: submittedVal,
    payer: { name: payer.name, payer_id: later.has("missing_payer_id") ? "" : payer.payer_id, type: payer.type, insurance_type: payer.box1, plan_name: payer.plan },
    subscriber, patient,
    billing_provider: { name: practice.name, npi: practice.npi, tax_id: practice.tax_id, taxonomy: practice.taxonomy, address: practice.address, phone: practice.phone },
    [institutional ? "attending_provider" : "rendering_provider"]: { last: doctor.last, first: doctor.first, credential: doctor.cred, specialty: doctor.specialty, taxonomy: later.has("missing_taxonomy") ? "" : doctor.taxonomy, npi: renderNpi },
    claim_info: {
      frequency_code: "1", place_of_service: posVal, accept_assignment: true, signature_on_file: true,
      onset_date: iso(addDays(day(dosVal), -int(0, 6))), icd_indicator: "0", diagnoses: dxCodes, total_charge: Number(total.toFixed(2)),
      ...(institutional ? { type_of_bill: tob, statement_from: stmtFrom, statement_to: stmtTo, patient_status: patientStatus, reason_for_visit_dx: reasonDx, principal_dx: dxCodes[0] } : {}),
    },
    lines: lines.map((l, k) => ({ line: k + 1, dos_from: dosVal, dos_to: dosVal, place_of_service: institutional ? undefined : posVal, revenue_code: l.revenue_code, cpt: l.cpt, modifiers: l.modifiers, units: l.units, dx_pointers: l.dx_pointers, charge: l.charge, ...(l.ndc ? { ndc: l.ndc } : {}) })),
    visit: {
      visit_id: `SYN-2026-${pad(i, 6)}`, setting, patient_type: patientType,
      billed: lines.map((l) => [l.cpt, ...l.modifiers].filter(Boolean).join("-")).filter(Boolean),
      diagnoses: dxCodes, note, ...(minutes ? { minutes } : {}),
    },
    expected: {
      flags: institutional ? expected.filter((f) => f.startsWith("claim_error:")) : expected,
      seeded_errors: errors, scenario: scenario.id, correct_em: emCode, mdm: { problems: v.problem, data: dl, risk: v.risk, level: mdm },
      correct_billed: correctBilled,
    },
  };
  // A facility claim cannot be under/over-coded by the professional E/M rules: re-pick happens above, but drop any such flag.
  claims.push(claim);
}

mkdirSync(OUT, { recursive: true });
const meta = {
  _note: "Made-up test claims. No real patients, providers, payers or practices. SSNs use area 666 (never issued); IDs start with TEST; NPIs start with 9. test_claim=true. Never submit to a payer or clearinghouse.",
  generated: "2026-12-11", seed: SEED, count: claims.length,
  providers: { practices: PRACTICES.length, facilities: FACILITIES.length, doctors: DOCTORS.length },
};
writeFileSync(new URL(FILE, OUT), JSON.stringify({ ...meta, claims }, null, 1));
const byErr = {};
for (const c of claims) for (const e of c.expected.seeded_errors.length ? c.expected.seeded_errors : ["clean"]) byErr[e] = (byErr[e] ?? 0) + 1;
console.log(`${claims.length} claims (${claims.filter((c) => c.form === "CMS-1500").length} CMS-1500, ${claims.filter((c) => c.form === "UB-04").length} UB-04)`);
console.log("seeded:", JSON.stringify(byErr));
console.log("scenarios:", JSON.stringify(claims.reduce((m, c) => ((m[c.expected.scenario] = (m[c.expected.scenario] ?? 0) + 1), m), {})));
