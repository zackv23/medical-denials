// Claim scrubber: front-end edits that make payers and clearinghouses reject or deny a claim,
// for CMS-1500 / 837P (professional) and UB-04 / 837I (institutional) claims, plus the
// note-vs-code pre-check (precheck.ts) for professional office visits.
// Rules-based and explainable. It never changes a claim and makes no external calls.
// Field rules follow the NUCC 1500 Reference Instruction Manual (v8, 2020-07), the X12 5010 837P/837I
// implementation guides as summarized in payer companion guides, and CMS Medicare billing rules.
import { precheckVisit, type Flag as PrecheckFlag, type Visit } from "./precheck.ts";

export interface ClaimLine {
  line?: number; dos_from: string; dos_to?: string; place_of_service?: string; revenue_code?: string;
  cpt: string; modifiers: string[]; units: number; dx_pointers?: string[]; charge: number; ndc?: string;
  note?: string; // line note (837 NTE / item 19 / 24 shaded): drug name and dose for unlisted drug codes
}
export interface Address { line1?: string; city?: string; state?: string; zip?: string }
export interface Provider { npi?: string; name?: string; first?: string; last?: string; taxonomy?: string; address?: Address }
export interface Claim {
  claim_id: string;
  test_claim?: boolean; // test file (837 ISA15 = T): the NPI first-digit rule is relaxed for made-up NPIs
  form: "CMS-1500" | "UB-04";
  submitted_date?: string;
  payer: { type?: string; payer_id?: string; name?: string };
  subscriber: { member_id?: string; first?: string; last?: string };
  patient: { dob?: string; first?: string; last?: string; sex?: string; address?: Address };
  billing_provider: Provider;
  rendering_provider?: Provider;
  attending_provider?: Provider;
  claim_info: {
    place_of_service?: string; diagnoses: string[]; total_charge: number;
    type_of_bill?: string; statement_from?: string; statement_to?: string; patient_status?: string; reason_for_visit_dx?: string;
    clia?: string; // CLIA number (837 REF*X4 / item 23). "" = known to be blank; undefined = not sent
  };
  lines: ClaimLine[];
  visit?: Visit; // the visit note, when the professional E/M pre-check should run
}
export type Rule =
  | "missing_member_id" | "dob_after_dos" | "invalid_npi" | "missing_npi" | "icd10_format" | "icd10_missing_7th"
  | "dx_pointer_invalid" | "pos_invalid" | "total_mismatch" | "timely_filing" | "code_pair" | "mod25_non_em"
  | "missing_qw" | "duplicate_line" | "invalid_tob" | "invalid_rev_code" | "missing_hcpcs" | "missing_patient_status"
  | "statement_dates" | "missing_reason_dx"
  // completeness edits taken from OpenEMR 7's claim builder (reimplemented, not copied)
  | "missing_demographics" | "zip_invalid" | "missing_taxonomy" | "missing_payer_id" | "no_charges" | "missing_ndc"
  // Medicare rule sources
  | "dx_not_supported" | "ncci_ptp" | "mue_exceeded"
  // pediatric and preventive rules (2026-12-20, from CPT code descriptors and CMS/AAP published guidance)
  | "preventive_problem_no_25" | "age_code_mismatch" | "vaccine_admin_age" | "medicare_noncovered_preventive"
  // contractor top-denial rules (2026-12-31, from the MAC-published Part B top denial lists: CGS J15, Noridian JF/JE, FCSO JN)
  | "reporting_only_code" | "addon_without_primary" | "invalid_code" | "routine_dx_problem_visit" | "em_units" | "medicare_after_hours"
  | "mod25_missing" | "ncci_mod_on_em" | "noc_drug_no_detail" | "clia_missing";
export interface ClaimError { type: "claim_error"; rule: Rule; field: string; message: string; codes?: string[] }
export type ClaimFlag = ClaimError | PrecheckFlag;

// NPI check digit: Luhn over "80840" + the first nine digits.
export function validNpi(npi: string, allowTestPrefix = false) {
  if (!/^\d{10}$/.test(npi)) return false;
  if (!/^[12]/.test(npi) && !(allowTestPrefix && npi[0] === "9")) return false;
  const digits = ("80840" + npi.slice(0, 9)).split("").map(Number);
  let sum = 0;
  for (let i = digits.length - 1, dbl = true; i >= 0; i--, dbl = !dbl) {
    let d = digits[i];
    if (dbl) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return (10 - (sum % 10)) % 10 === Number(npi[9]);
}

const EM = /^(99(20[2-5]|21[1-5]|2[2-4]\d|28[1-5]|3\d\d|4[0-4]\d)|G0463)$/;
// CLIA-waived tests that Medicare (and Medicaid / Medicare Advantage) pay only with modifier QW.
const QW_REQUIRED = new Set(["87880", "87804", "87811", "87426", "87502", "86308", "83036", "81003", "87807", "87634"]);
const GOV = new Set(["medicare", "medicare_advantage", "medicaid"]);
// NCCI-style pairs that should not be billed together on the same date (column 1 / column 2 or mutually exclusive).
const PAIRS: [string, string, string][] = [
  ["93000", "93010", "93010 (interpretation only) is part of 93000"], ["93000", "93005", "93005 (tracing only) is part of 93000"],
  ["81002", "81003", "non-automated and automated urinalysis are mutually exclusive"], ["81000", "81002", "81002 is part of 81000"],
  ["81001", "81003", "81003 is part of 81001"], ["99211", "96372", "Medicare does not pay 99211 with 96372"],
  ["94640", "94664", "inhaler teaching (94664) is part of a nebulizer treatment (94640) the same day"],
  ["96374", "96372", "an injection (96372) is part of an IV push (96374) the same day"],
  ["12002", "12001", "simple repairs at one site are added together into one code"],
  ["29125", "29105", "two splints on the same arm the same day: bill one"],
];
// Add-on codes and the primary codes they need on the same claim (CPT "+" codes; CARC B15).
const ADDON: Record<string, string[]> = {
  "90461": ["90460"], "90472": ["90460", "90471", "90473"], "90474": ["90460", "90471", "90473"],
  "99417": ["99205", "99215"], "96375": ["96365", "96374", "96409", "96413"], "96376": ["96374", "96375"],
  "96366": ["96365"], "96368": ["96365"], "96367": ["96365", "96374", "96409", "96413"],
  "11045": ["11042"], "11046": ["11043"], "11047": ["11044"], "17003": ["17000"], "11201": ["11200"], "99292": ["99291"],
  "G2211": ["99202", "99203", "99204", "99205", "99211", "99212", "99213", "99214", "99215"],
};
// CPT codes deleted from the code set, and the date they stopped being valid (CARC 16 / RARC M51).
const DELETED: [RegExp, string][] = [
  [/^99201$/, "2021-01-01"],
  [/^(9924[1-5]|9925[1-5]|9921[7-9]|99220|9922[4-6]|99318|9932[4-8]|9933[4-7]|99339|99340|99343)$/, "2023-01-01"],
  [/^9935[4-7]$/, "2024-01-01"],
];
// Unlisted / not-otherwise-classified drug codes that need the drug name and dose in the line note.
const NOC_DRUG = new Set(["J3490", "J3590", "J7999", "J8499", "J8999", "J9999", "C9399"]);
// Minor procedures with a 0- or 10-day global period often done the same day as an urgent care E/M (E/M needs -25).
const MINOR_PROC = /^(1(0060|0061|0120|0140|0160|1055|1056|1057|1200|1720|1721|1740|7110|7250|2001|2002|2004|2011|2013)|20550|20551|20600|20604|20605|20610|29105|29125|29126|29130|29505|29515|29540|29580|69200|69210|30300|65205|65210|65220|65222|46083|46320|51701|51702|96372|94640)$/;
const OFFICE_EM = /^992(0[2-5]|1[2-5])$/;
// Outpatient revenue codes that need a HCPCS/CPT code on the line.
const NEEDS_HCPCS = /^(030\d|031\d|032\d|035\d|040\d|041\d|045\d|048\d|061\d|0636|073\d|0761|0771)$/;
// ---- medical necessity: diagnoses that support each in-office test (ICD-10-CM prefixes) ----
// Self-written from Medicare NCD/LCD logic: NCD 190.21 (glycated hemoglobin), 190.12 (urine culture) and the
// MAC lab, EKG and imaging policies. Not a copy of the CMS code lists; load those with loadCoverage() for production.
export type Coverage = Record<string, { name: string; dx: string[] }>;
export const COVERAGE: Coverage = {
  "87880": { name: "rapid strep", dx: ["J02", "J03", "J06", "J36", "B27", "R07.0", "R50", "R59", "Z20.818"] },
  "86308": { name: "mono test", dx: ["B27", "J02", "J03", "R59", "R53", "R50", "R16"] },
  "87804": { name: "rapid flu", dx: ["J09", "J10", "J11", "J06", "J20", "J18", "J12", "R05", "R50", "R68.83", "M79.1", "Z20.828"] },
  "87811": { name: "COVID antigen", dx: ["U07.1", "J06", "J09", "J10", "J11", "J12", "J18", "J20", "R05", "R06", "R50", "R43", "Z20.822"] },
  "81002": { name: "urinalysis", dx: ["N10", "N11", "N30", "N34", "N39", "N20", "N28", "R30", "R31", "R32", "R33", "R35", "R39", "R10", "R82", "O", "E10", "E11", "Z34"] },
  "81003": { name: "urinalysis", dx: ["N10", "N11", "N30", "N34", "N39", "N20", "N28", "R30", "R31", "R32", "R33", "R35", "R39", "R10", "R82", "O", "E10", "E11", "Z34"] },
  "82962": { name: "fingerstick glucose", dx: ["E08", "E09", "E10", "E11", "E13", "E16", "R73", "E86", "R11", "K52", "R53", "R55", "R40", "O24"] },
  "83036": { name: "hemoglobin A1c (NCD 190.21)", dx: ["E08", "E09", "E10", "E11", "E13", "R73", "O24", "Z79.4", "Z79.84"] },
  "93000": { name: "EKG", dx: ["R07", "R00", "R01", "R06.0", "R55", "R42", "R94.31", "I", "Z01.81", "T46", "E87"] },
  "71045": { name: "chest x-ray", dx: ["J", "R05", "R06", "R07", "R09", "R50", "I50", "C34", "S22", "S27"] },
  "71046": { name: "chest x-ray", dx: ["J", "R05", "R06", "R07", "R09", "R50", "I50", "C34", "S22", "S27"] },
  "73600": { name: "ankle x-ray", dx: ["S82", "S89", "S90", "S93", "S99", "M25.57", "M79.67", "M19.07", "M77.5"] },
  "73610": { name: "ankle x-ray", dx: ["S82", "S89", "S90", "S93", "S99", "M25.57", "M79.67", "M19.07", "M77.5"] },
  "73100": { name: "wrist x-ray", dx: ["S52", "S59", "S60", "S62", "S63", "S69", "M25.53", "M79.64", "G56", "M19.03"] },
  "73110": { name: "wrist x-ray", dx: ["S52", "S59", "S60", "S62", "S63", "S69", "M25.53", "M79.64", "G56", "M19.03"] },
  // 2026-12-31: more Medicare lab NCDs (190.15 blood counts, 190.23 lipids, 190.22 thyroid, 190.12 urine culture,
  // 190.17 prothrombin time), self-written prefixes, not the CMS code lists.
  "85025": { name: "blood count (NCD 190.15)", dx: ["D5", "D6", "D7", "D8", "C", "R50", "R53", "R58", "R23", "R16", "R10", "R19", "K92", "N92", "O", "A", "B", "J18", "J15", "N39", "L03", "R65", "E86", "K35", "K57"] },
  "85027": { name: "blood count (NCD 190.15)", dx: ["D5", "D6", "D7", "D8", "C", "R50", "R53", "R58", "R23", "R16", "R10", "R19", "K92", "N92", "O", "A", "B", "J18", "J15", "N39", "L03", "R65", "E86", "K35", "K57"] },
  "80061": { name: "lipid panel (NCD 190.23)", dx: ["E78", "E10", "E11", "E13", "I10", "I11", "I12", "I13", "I2", "I6", "I7", "E03", "E66", "N18", "Z79.899"] },
  "84443": { name: "TSH (NCD 190.22)", dx: ["E0", "R63", "R53", "R00", "R61", "L65", "F3", "F41", "I48", "E78", "R94.6", "N91", "N92", "O", "Z79.899"] },
  "87086": { name: "urine culture (NCD 190.12)", dx: ["N10", "N11", "N12", "N13", "N15", "N30", "N34", "N39", "R30", "R31", "R32", "R33", "R35", "R39", "R82", "R50", "R10.1", "R10.3", "O", "Z87.44"] },
  "85610": { name: "prothrombin time (NCD 190.17)", dx: ["Z79.01", "Z79.02", "D6", "I48", "I26", "I80", "I82", "K70", "K72", "K74", "R58", "R23", "R04", "K92"] },
};
// NCCI procedure-to-procedure edits: [column 1, column 2, modifier indicator] (0 = never together, 1 = allowed with an NCCI modifier).
export type Ptp = [string, string, string][];
export type Mue = Record<string, number>;
const NCCI_MODS = new Set(["59", "XE", "XS", "XP", "XU", "25", "91", "LT", "RT", "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "FA", "TA", "T1", "T2", "T3", "T4", "T5", "T6", "T7", "T8", "T9", "E1", "E2", "E3", "E4"]);
// Parsers for the CMS quarterly files (tab-separated text exported from the CMS zip files).
export function loadNcciPtp(text: string): Ptp {
  return text.split(/\r?\n/).map((l) => l.split("\t")).filter((c) => /^[0-9A-Z]{5}$/.test(c[0] ?? "") && /^[0-9A-Z]{5}$/.test(c[1] ?? ""))
    .filter((c) => !c[4] || c[4] === "*" || Number(c[4]) > Number(new Date().toISOString().slice(0, 10).replaceAll("-", "")))
    .map((c) => [c[0], c[1], (c[5] ?? "0").trim()]);
}
export function loadMue(text: string): Mue {
  const out: Mue = {};
  for (const c of text.split(/\r?\n/).map((l) => l.split("\t"))) if (/^[0-9A-Z]{5}$/.test(c[0] ?? "") && /^\d+$/.test((c[1] ?? "").trim())) out[c[0]] = Number(c[1]);
  return out;
}
export interface CheckOptions { ptp?: Ptp; mue?: Mue; coverage?: Coverage }

const days = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86400000;
/** Whole years between a birth date and a service date (both YYYY-MM-DD). */
export function ageOn(dob: string, dos: string) {
  const [by, bm, bd] = dob.split("-").map(Number), [y, m, d] = dos.split("-").map(Number);
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}
// Preventive medicine E/M age bands from the CPT descriptors: 99381/99391 under 1, 99382/99392 1-4, 99383/99393 5-11,
// 99384/99394 12-17, 99385/99395 18-39, 99386/99396 40-64, 99387/99397 65 and over.
const PREVENTIVE_BANDS: [number, number][] = [[0, 0], [1, 4], [5, 11], [12, 17], [18, 39], [40, 64], [65, 200]];
const PREVENTIVE = /^993(8[1-7]|9[1-7])$/;
const PROBLEM_EM = /^992(0[2-5]|1[1-5])$/;

export function checkClaim(c: Claim, opts: CheckOptions = {}) {
  const errs: ClaimError[] = [];
  const add = (rule: Rule, field: string, message: string, codes?: string[]) => { if (!errs.some((e) => e.rule === rule)) errs.push({ type: "claim_error", rule, field, message, ...(codes ? { codes } : {}) }); };
  const ci = c.claim_info;
  const inst = c.form === "UB-04";
  const firstDos = c.lines.map((l) => l.dos_from).filter(Boolean).sort()[0] ?? ci.statement_from;

  // ---- people and IDs ----
  if (!c.subscriber.member_id?.trim()) add("missing_member_id", inst ? "FL60" : "1a", "Insured's ID number is blank; the payer cannot find the member.");
  if (c.patient.dob && firstDos && c.patient.dob > firstDos) add("dob_after_dos", inst ? "FL10" : "3", `Patient birth date ${c.patient.dob} is after the date of service ${firstDos}.`);
  const prov = inst ? c.attending_provider : c.rendering_provider;
  const provField = inst ? "FL76" : "24J";
  if (!prov?.npi?.trim()) add("missing_npi", provField, `${inst ? "Attending" : "Rendering"} provider NPI is blank.`);
  for (const [field, p] of [[inst ? "FL56" : "33a", c.billing_provider], [provField, prov]] as [string, Provider | undefined][])
    if (p?.npi?.trim() && !validNpi(p.npi.trim(), !!c.test_claim)) add("invalid_npi", field, `NPI ${p.npi} fails the NPI format or check-digit rule.`);

  // ---- diagnoses ----
  const dx = ci.diagnoses ?? [];
  for (const d of dx) {
    if (!/^[A-Z][0-9][0-9A-Z]{1,5}$/.test(d)) { add("icd10_format", inst ? "FL67" : "21", `Diagnosis "${d}" is not in claim format (letter, digits, no decimal point, 3-7 characters).`); continue; }
    if (/^[ST]/.test(d) && d.length < 7) add("icd10_missing_7th", inst ? "FL67" : "21", `Injury code ${d} needs all 7 characters, including the 7th-character extension (A, D or S).`);
  }
  if (!inst) {
    const letters = "ABCDEFGHIJKL".slice(0, dx.length);
    for (const l of c.lines) {
      const ptr = l.dx_pointers ?? [];
      if (!ptr.length || ptr.length > 4 || ptr.some((p) => !letters.includes(p))) { add("dx_pointer_invalid", "24E", `Line ${l.line ?? ""} ${l.cpt}: diagnosis pointer "${ptr.join("")}" must be 1-4 letters that point to a code in item 21.`); break; }
    }
    const posList = [ci.place_of_service, ...c.lines.map((l) => l.place_of_service)].filter((p) => p !== undefined) as string[];
    if (posList.some((p) => !/^\d{2}$/.test(p) || p === "00")) add("pos_invalid", "24B", `Place of service "${posList.find((p) => !/^\d{2}$/.test(p) || p === "00")}" is not a valid 2-digit CMS code.`);
  }

  // ---- money and dates ----
  const sum = c.lines.reduce((n, l) => n + (Number(l.charge) || 0), 0);
  if (Math.abs(sum - ci.total_charge) > 0.005) add("total_mismatch", inst ? "FL47 line 23" : "28", `Total charge ${ci.total_charge.toFixed(2)} does not equal the line charges ${sum.toFixed(2)}.`);
  if (c.payer.type === "medicare" && c.submitted_date && firstDos && days(firstDos, c.submitted_date) > 365)
    add("timely_filing", inst ? "FL6" : "24A", `Medicare requires filing within 1 calendar year of service; this claim is ${Math.round(days(firstDos, c.submitted_date))} days after ${firstDos}.`);

  // ---- codes and modifiers ----
  const codes = c.lines.map((l) => l.cpt);
  for (const [a, b, why] of PAIRS) if (codes.includes(a) && codes.includes(b) && !opts.ptp?.some(([x, y]) => x === a && y === b)) add("code_pair", "24D", `${a} and ${b} on the same claim: ${why}.`, [b]);
  const mod25 = c.lines.find((l) => l.modifiers.includes("25") && l.cpt && !EM.test(l.cpt));
  if (mod25) add("mod25_non_em", "24D", `Modifier 25 is only for E/M codes; it is on ${mod25.cpt}.`);
  if (!inst && GOV.has(c.payer.type ?? "")) {
    const noQw = c.lines.find((l) => QW_REQUIRED.has(l.cpt) && !l.modifiers.includes("QW"));
    if (noQw) add("missing_qw", "24D", `${noQw.cpt} is a CLIA-waived test: ${c.payer.type === "medicaid" ? "Medicaid" : "Medicare"} needs modifier QW.`);
  }
  const seen = new Set<string>();
  for (const l of c.lines) {
    const k = [l.cpt, [...l.modifiers].sort().join(","), l.dos_from, l.revenue_code ?? ""].join("|");
    if (l.cpt && seen.has(k)) { add("duplicate_line", "24", `${l.cpt} is billed twice on ${l.dos_from} with the same modifiers; combine units or add the right modifier.`); break; }
    seen.add(k);
  }

  // ---- contractor top-denial rules (2026-12-31) ----
  // Category II (####F) and quality G-codes are for reporting only: Medicare answers them CO-246/N620 at $0.
  const rep = c.lines.find((l) => /^\d{4}F$/.test(l.cpt) || /^G(8\d{3}|9\d{3})$/.test(l.cpt));
  if (rep) add("reporting_only_code", "24D", `${rep.cpt} is a quality-reporting code: it is never paid and comes back as a $0 denial line. Keep it at $0.01 only if the practice reports it for MIPS.`, [rep.cpt]);
  const addon = c.lines.find((l) => ADDON[l.cpt] && !codes.some((x) => ADDON[l.cpt].includes(x)));
  if (addon) add("addon_without_primary", "24D", `Add-on code ${addon.cpt} needs its primary code (${ADDON[addon.cpt].join(", ")}) on the same claim.`, [addon.cpt]);
  const badCode = c.lines.find((l) => l.cpt && !/^([0-9]{4}[0-9A-Z]|[A-V][0-9]{4})$/.test(l.cpt));
  const dos = firstDos ?? "9999-12-31";
  const deleted = c.lines.find((l) => DELETED.some(([re, from]) => re.test(l.cpt) && (l.dos_from || dos) >= from));
  if (badCode) add("invalid_code", "24D", `"${badCode.cpt}" is not a valid CPT/HCPCS code format.`, [badCode.cpt]);
  else if (deleted) add("invalid_code", "24D", `${deleted.cpt} was deleted from CPT before ${deleted.dos_from}; payers reject it as an invalid code (consult codes 99241-99255: bill the office/hospital visit code instead).`, [deleted.cpt]);
  const emUnits = c.lines.find((l) => /^(992(0[2-5]|1[1-5]|2[1-3]|3[1-9]|8[1-5])|993(8[1-7]|9[1-7]))$/.test(l.cpt) && Number(l.units) > 1);
  if (emUnits) add("em_units", "24G", `${emUnits.cpt} is billed with ${emUnits.units} units; an E/M visit is 1 unit per day.`, [emUnits.cpt]);
  if (!inst && c.payer.type === "medicare") {
    const ah = c.lines.find((l) => /^990(5[0-9]|60)$/.test(l.cpt));
    if (ah) add("medicare_after_hours", "24D", `Medicare does not pay after-hours/special service code ${ah.cpt} (status B, bundled); remove it from the Medicare claim.`, [ah.cpt]);
    const prob = c.lines.find((l) => PROBLEM_EM.test(l.cpt));
    if (prob && dx.length && dx.every((d) => /^Z00(0|1)/.test(d))) add("routine_dx_problem_visit", "21", `${prob.cpt} is a problem visit, but the only diagnosis is a routine exam code (${dx.join(", ")}); Medicare denies routine exams (CO-49). List the problem that was treated.`, [prob.cpt]);
  }
  const ncciEm = c.lines.find((l) => EM.test(l.cpt) && l.modifiers.some((m) => ["59", "XE", "XS", "XP", "XU"].includes(m)));
  if (ncciEm) add("ncci_mod_on_em", "24D", `Modifier ${ncciEm.modifiers.find((m) => ["59", "XE", "XS", "XP", "XU"].includes(m))} is not valid on an E/M code (${ncciEm.cpt}); use modifier 25 for a separate E/M.`, [ncciEm.cpt]);
  if (!inst && !c.visit && !mod25) {
    const em = c.lines.find((l) => OFFICE_EM.test(l.cpt) && !l.modifiers.includes("25") && !l.modifiers.some((m) => ["59", "XE", "XS", "XP", "XU", "57"].includes(m)));
    const proc = em && c.lines.find((l) => MINOR_PROC.test(l.cpt) && l.dos_from === em.dos_from);
    if (em && proc) add("mod25_missing", "24D", `${em.cpt} is billed the same day as procedure ${proc.cpt} without modifier 25; payers bundle the visit into the procedure.`, [em.cpt]);
  }
  const noc = c.lines.find((l) => NOC_DRUG.has(l.cpt) && !(l.note ?? "").trim());
  if (noc) add("noc_drug_no_detail", inst ? "FL43" : "24 shaded", `${noc.cpt} is an unclassified drug code: the claim needs the drug name, dose and NDC in the line note.`, [noc.cpt]);
  if (!inst && ci.clia !== undefined && !ci.clia.trim()) {
    const lab = c.lines.find((l) => /^8\d{4}$/.test(l.cpt));
    if (lab) add("clia_missing", "23", `Lab test ${lab.cpt} needs the lab's CLIA number (item 23 / REF*X4); Medicare and most payers deny lab lines without it.`, [lab.cpt]);
  }

  // ---- completeness (ideas from OpenEMR 7 src/Billing/X125010837P.php "***" checks, written fresh) ----
  const p = c.patient;
  const missing = [["patient first name", p.first], ["patient last name", p.last], ["patient birth date", p.dob], ["patient sex", p.sex],
    ["patient street", p.address?.line1], ["patient city", p.address?.city], ["patient state", p.address?.state],
    ["insured first name", c.subscriber.first], ["insured last name", c.subscriber.last]].filter(([, v]) => !String(v ?? "").trim()).map(([k]) => k);
  if (missing.length) add("missing_demographics", inst ? "FL8-FL11" : "2-7", `Missing ${missing.join(", ")}.`);
  if (p.address?.zip !== undefined && !/^(\d{5}|\d{9})$/.test(p.address.zip)) add("zip_invalid", inst ? "FL9" : "5", `Patient ZIP "${p.address.zip}" must be 5 or 9 digits.`);
  else if (c.billing_provider.address?.zip !== undefined && !/^\d{9}$/.test(c.billing_provider.address.zip)) add("zip_invalid", inst ? "FL1" : "33", `Billing provider ZIP "${c.billing_provider.address.zip}" must be 9 digits.`);
  if (!inst && prov && !prov.taxonomy?.trim()) add("missing_taxonomy", "24J shaded", "Rendering provider taxonomy code is blank.");
  if (!c.payer.payer_id?.trim()) add("missing_payer_id", inst ? "FL50" : "header", "Payer ID is blank; the clearinghouse cannot route the claim.");
  if (!(ci.total_charge > 0) || c.lines.some((l) => !(Number(l.charge) > 0))) add("no_charges", inst ? "FL47" : "24F", "A claim or line has no charge.");
  if (c.payer.type === "medicaid") {
    const drug = c.lines.find((l) => /^J\d{4}$/.test(l.cpt) && !/^\d{11}$/.test((l.ndc ?? "").replace(/-/g, "")));
    if (drug) add("missing_ndc", inst ? "FL43" : "24 shaded", `Medicaid needs an 11-digit NDC (5-4-2) on drug line ${drug.cpt}.`);
  }

  // ---- medical necessity (does a diagnosis on the line support the test?) ----
  const coverage = opts.coverage ?? COVERAGE;
  const norm = (d: string) => d.toUpperCase().replace(/[^A-Z0-9]/g, "");
  for (const l of c.lines) {
    const rule = coverage[l.cpt];
    if (!rule) continue;
    const ptr = (l.dx_pointers ?? []).map((x) => dx["ABCDEFGHIJKL".indexOf(x)]).filter(Boolean);
    const lineDx = inst || !ptr.length ? dx : ptr;
    if (!lineDx.some((d) => rule.dx.some((pre) => norm(d).startsWith(norm(pre))))) {
      add("dx_not_supported", inst ? "FL67" : "24E", `No diagnosis on the claim supports ${l.cpt} (${rule.name}); Medicare and most payers deny this as not medically necessary.`, [l.cpt]);
      break;
    }
  }

  // ---- NCCI procedure-to-procedure and MUE unit limits (CMS tables, when loaded) ----
  if (opts.ptp) {
    for (const [a, b, ind] of opts.ptp) {
      const la = c.lines.find((l) => l.cpt === a), lb = c.lines.find((l) => l.cpt === b);
      if (!la || !lb || la.dos_from !== lb.dos_from) continue;
      const bypass = ind === "1" && lb.modifiers.some((m) => NCCI_MODS.has(m) && m !== "25");
      if (ind !== "9" && !bypass) { add("ncci_ptp", "24D", `NCCI edit: ${b} is not paid with ${a} on the same date${ind === "1" ? " unless an NCCI modifier (59/XS...) shows a separate service" : ""}.`); break; }
    }
  }
  if (opts.mue) {
    const units: Record<string, number> = {};
    for (const l of c.lines) units[`${l.cpt}|${l.dos_from}`] = (units[`${l.cpt}|${l.dos_from}`] ?? 0) + Number(l.units || 0);
    const over = Object.entries(units).find(([k, u]) => opts.mue![k.split("|")[0]] !== undefined && u > opts.mue![k.split("|")[0]]);
    if (over) add("mue_exceeded", "24G", `${over[0].split("|")[0]}: ${over[1]} units on one date is over the MUE limit of ${opts.mue[over[0].split("|")[0]]}.`);
  }

  // ---- preventive visits and vaccines (professional claims) ----
  if (!inst) {
    const age = c.patient.dob && firstDos && /^\d{4}-\d{2}-\d{2}$/.test(c.patient.dob) ? ageOn(c.patient.dob, firstDos) : null;
    const prev = c.lines.find((l) => PREVENTIVE.test(l.cpt));
    // CPT: a problem-oriented E/M on the same day as a preventive visit is reported with modifier 25.
    const problem = prev && c.lines.find((l) => PROBLEM_EM.test(l.cpt) && l.dos_from === prev.dos_from && !l.modifiers.includes("25"));
    if (problem) add("preventive_problem_no_25", "24D", `${problem.cpt} is billed with preventive visit ${prev!.cpt} on the same day without modifier 25; payers bundle the problem visit into the preventive visit.`);
    if (age !== null) {
      const wrong = c.lines.find((l) => { if (!PREVENTIVE.test(l.cpt)) return false; const [lo, hi] = PREVENTIVE_BANDS[Number(l.cpt[4]) - 1]; return age < lo || age > hi; });
      if (wrong) add("age_code_mismatch", "24D", `${wrong.cpt} is for ages ${PREVENTIVE_BANDS[Number(wrong.cpt[4]) - 1].join("-").replace("-200", " and over").replace("0-0", "under 1")}; the patient is ${age} on the date of service.`);
      // CPT: 90460/90461 (counseling by a physician or QHP) are for patients through age 18; adults use 90471-90474.
      const adm = c.lines.find((l) => /^9046[01]$/.test(l.cpt));
      if (adm && age >= 19) add("vaccine_admin_age", "24D", `${adm.cpt} is only for patients through age 18; the patient is ${age}. Use 90471/90472 for adults.`);
    }
    // Medicare does not pay routine preventive medicine codes; it pays the Welcome to Medicare visit (G0402) and annual wellness visits (G0438/G0439).
    if (c.payer.type === "medicare" && prev) add("medicare_noncovered_preventive", "24D", `Medicare does not cover routine preventive visit ${prev.cpt}; bill G0402, G0438 or G0439 when they apply, or get a signed ABN and add modifier GA/GY.`);
  }

  // ---- institutional (UB-04 / 837I) ----
  if (inst) {
    const tob = ci.type_of_bill ?? "";
    if (!/^0[1-8][1-9][0-9A-Z]$/.test(tob)) add("invalid_tob", "FL4", `Type of bill "${tob}" must be 4 characters: leading 0, facility type, care type, frequency.`);
    const badRev = c.lines.find((l) => !/^0\d{3}$/.test(l.revenue_code ?? ""));
    if (badRev) add("invalid_rev_code", "FL42", `Revenue code "${badRev.revenue_code ?? ""}" must be 4 digits with a leading 0.`);
    // Outpatient edits apply unless the bill type is a valid inpatient one (011x, 012x, 018x, 021x, 041x, 065x, 066x, 086x).
    if (!/^0(11|12|18|21|41|65|66|86)[0-9A-Z]$/.test(tob)) {
      const noHcpcs = c.lines.find((l) => NEEDS_HCPCS.test((l.revenue_code ?? "").padStart(4, "0")) && !l.cpt);
      if (noHcpcs) add("missing_hcpcs", "FL44", `Outpatient revenue code ${noHcpcs.revenue_code} needs a HCPCS/CPT code.`);
      if (!ci.reason_for_visit_dx) add("missing_reason_dx", "FL70", "Patient reason-for-visit diagnosis is required for an unscheduled outpatient visit.");
    }
    if (!ci.patient_status) add("missing_patient_status", "FL17", "Patient discharge status is blank.");
    if (ci.statement_from && ci.statement_to && (ci.statement_from > ci.statement_to || c.lines.some((l) => l.dos_from < ci.statement_from! || l.dos_from > ci.statement_to!)))
      add("statement_dates", "FL6", `Statement period ${ci.statement_from} to ${ci.statement_to} is reversed or does not cover the service dates.`);
  }

  // ---- note vs codes (professional office visits) ----
  const pre = !inst && c.visit ? precheckVisit({ ...c.visit, diagnoses: c.visit.diagnoses ?? dx }) : null;
  const flags: ClaimFlag[] = [...errs, ...(pre?.flags ?? [])];
  return { claim_id: c.claim_id, form: c.form, flags, precheck: pre };
}

export function checkClaimBatch(claims: Claim[], opts: CheckOptions = {}) {
  const results = claims.map((c) => checkClaim(c, opts));
  const byRule: Record<string, number> = {};
  for (const r of results) for (const f of r.flags) { const k = f.type === "claim_error" ? f.rule : f.type; byRule[k] = (byRule[k] ?? 0) + 1; }
  return {
    claims: results.length,
    claims_flagged: results.filter((r) => r.flags.length).length,
    by_rule: byRule,
    results,
    disclaimer: "Suggestions only. A certified coder or the treating clinician must confirm each change against the full record before a claim is changed.",
  };
}
