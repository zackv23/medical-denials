// Claim-check engine for AI agents (2026-12-20).
// Wraps the claim scrubber (claimcheck.ts) and the note-vs-code pre-check (precheck.ts) in a stable,
// machine-readable contract: input validation with JSON paths, a verdict per claim, and for every finding
// the rule, severity, the CARC/RARC a payer would likely send back, the dollars at risk and the fix.
// Pure functions: no storage, no network. Safe to run in the Worker and under node --experimental-strip-types.
import { checkClaim, type Claim, type ClaimFlag, type ClaimLine, type CheckOptions, type Mue, type Ptp } from "./claimcheck.ts";

export const ENGINE_VERSION = "2026-12-20";
export const MAX_BATCH = 500;
export const DISCLAIMER = "Suggestions only. A certified coder or the treating clinician must confirm each change against the full record before a claim is changed.";

export type Severity = "critical" | "high" | "revenue" | "compliance";
export type Verdict = "ready" | "fix_before_submit" | "review";
/** Which part of the claim a payer denies: the whole claim, or one kind of line. */
type Scope = "claim" | "col2" | "mod25" | "qw" | "dup" | "mue" | "notsupported" | "ndc" | "em" | "problem_em" | "preventive" | "vaxadmin" | "codes" | "none";

export interface RuleInfo {
  id: string;
  kind: "claim_error" | "coding";
  title: string;
  severity: Severity;
  stage: "clearinghouse" | "payer" | "coding";
  predicted_carc: string | null;
  predicted_rarc: string | null;
  scope: Scope;
  fix: string;
  needs_tables?: "ncci_ptp" | "mue";
}

const r = (id: string, title: string, severity: Severity, stage: RuleInfo["stage"], carc: string | null, rarc: string | null, scope: Scope, fix: string, extra: Partial<RuleInfo> = {}): RuleInfo =>
  ({ id, kind: stage === "coding" ? "coding" : "claim_error", title, severity, stage, predicted_carc: carc, predicted_rarc: rarc, scope, fix, ...extra });

// CARC/RARC pairs follow how payers answer each error in X12 835s (same table as synthetic/make-835-2026-12-11.mjs).
export const RULES: Record<string, RuleInfo> = Object.fromEntries([
  r("missing_member_id", "Insured's member ID is blank", "critical", "payer", "31", null, "claim", "Copy the member ID from the front of the insurance card into item 1a / FL60."),
  r("dob_after_dos", "Birth date is after the date of service", "critical", "payer", "16", "N329", "claim", "Correct the patient's birth date (or the service date) from the registration record."),
  r("invalid_npi", "NPI fails the format or check digit", "critical", "payer", "16", "N290", "claim", "Look the provider up in NPPES and enter the 10-digit NPI exactly."),
  r("missing_npi", "Rendering/attending NPI is blank", "critical", "payer", "16", "N290", "claim", "Add the rendering (24J) or attending (FL76) provider's NPI."),
  r("icd10_format", "Diagnosis code is not in claim format", "critical", "payer", "16", "M76", "claim", "Send ICD-10-CM codes without the decimal point: a letter, digits, 3-7 characters."),
  r("icd10_missing_7th", "Injury code is missing its 7th character", "critical", "payer", "16", "M76", "claim", "Add the 7th-character extension (A initial, D subsequent, S sequela), with X placeholders if needed."),
  r("dx_pointer_invalid", "Diagnosis pointer is missing or points nowhere", "critical", "payer", "16", "M76", "claim", "Point each line (24E) at 1-4 letters that match codes listed in item 21."),
  r("pos_invalid", "Place of service is not a valid CMS code", "critical", "payer", "5", "M77", "claim", "Use the 2-digit CMS place-of-service code (20 = urgent care, 11 = office)."),
  r("total_mismatch", "Total charge does not equal the line charges", "critical", "payer", "16", "MA130", "claim", "Recompute item 28 / FL47 total as the sum of the line charges."),
  r("timely_filing", "Past Medicare's 1-year filing limit", "critical", "payer", "29", null, "claim", "Medicare will not pay; check for a timely-filing exception (retroactive eligibility, administrative error) before sending."),
  r("code_pair", "Two codes that are not billed together", "high", "payer", "97", "M15", "col2", "Remove the bundled (column 2) code, or document a separate service and add the right modifier."),
  r("ncci_ptp", "NCCI procedure-to-procedure edit", "high", "payer", "236", "M80", "col2", "Remove the column 2 code, or add 59/XE/XS/XP/XU only if the record shows a separate service.", { needs_tables: "ncci_ptp" }),
  r("mod25_non_em", "Modifier 25 on a non-E/M code", "high", "payer", "4", null, "mod25", "Move modifier 25 to the E/M line; it does not belong on a procedure."),
  r("missing_qw", "CLIA-waived test without modifier QW", "high", "payer", "4", "MA120", "qw", "Add modifier QW to the CLIA-waived test for Medicare, Medicare Advantage and Medicaid."),
  r("duplicate_line", "Same code billed twice on one date", "high", "payer", "18", null, "dup", "Combine the lines into one with more units, or add the modifier that shows a separate service."),
  r("mue_exceeded", "Units over the MUE limit", "high", "payer", "151", "N362", "mue", "Bill no more units than the MUE allows, or split by modifier only if the record supports it.", { needs_tables: "mue" }),
  r("dx_not_supported", "No diagnosis supports the test (medical necessity)", "high", "payer", "50", "N386", "notsupported", "Add the documented sign, symptom or condition that justified the test; never add a diagnosis the note does not support."),
  r("missing_ndc", "Medicaid drug line without an 11-digit NDC", "high", "payer", "16", "M119", "ndc", "Add the 11-digit NDC (5-4-2) with unit and quantity from the vial used."),
  r("missing_demographics", "Patient or insured details are missing", "critical", "payer", "16", "MA27", "claim", "Fill in the missing patient/insured name, birth date, sex and address from registration."),
  r("zip_invalid", "ZIP code is not 5 or 9 digits", "critical", "payer", "16", "MA37", "claim", "Patient ZIP: 5 or 9 digits. Billing provider ZIP: all 9 digits (ZIP+4)."),
  r("missing_taxonomy", "Rendering provider taxonomy is blank", "critical", "payer", "16", "N255", "claim", "Add the rendering provider's taxonomy code from NPPES (shaded 24J)."),
  r("missing_payer_id", "Payer ID is blank", "critical", "clearinghouse", null, null, "claim", "Add the payer's electronic payer ID; without it the clearinghouse rejects the claim before any payer sees it."),
  r("no_charges", "Claim or line has no charge", "critical", "payer", "16", "M79", "claim", "Enter the practice's charge for every line from the fee schedule."),
  r("invalid_tob", "Type of bill is invalid", "critical", "payer", "16", "MA30", "claim", "Use a 4-character type of bill: 0 + facility type + care type + frequency (e.g. 0131)."),
  r("invalid_rev_code", "Revenue code is invalid", "critical", "payer", "16", "M50", "claim", "Use 4-digit revenue codes with a leading 0 (e.g. 0450, 0300)."),
  r("missing_hcpcs", "Outpatient revenue code without HCPCS/CPT", "critical", "payer", "16", "M20", "claim", "Add the HCPCS/CPT code that goes with the outpatient revenue line (FL44)."),
  r("missing_patient_status", "Patient discharge status is blank", "critical", "payer", "16", "MA43", "claim", "Add the patient status code in FL17 (01 = home)."),
  r("statement_dates", "Statement period does not cover the service dates", "critical", "payer", "16", "MA31", "claim", "Make FL6 from/through cover every line's service date, from before through."),
  r("missing_reason_dx", "Reason-for-visit diagnosis is blank", "critical", "payer", "16", "M76", "claim", "Add the patient's reason-for-visit diagnosis in FL70 for the unscheduled outpatient visit."),
  r("preventive_problem_no_25", "Problem visit billed with a preventive visit but no modifier 25", "high", "payer", "97", "M144", "problem_em", "Add modifier 25 to the problem E/M if the note documents a separate, significant problem; otherwise remove it."),
  r("age_code_mismatch", "Preventive visit code does not match the patient's age", "high", "payer", "6", null, "preventive", "Use the preventive code for the patient's age on the date of service (99381-99387 new, 99391-99397 established)."),
  r("vaccine_admin_age", "Pediatric vaccine counseling code on an adult", "high", "payer", "6", null, "vaxadmin", "Use 90471/90472 (or 90473/90474 for oral/nasal) for patients 19 and older."),
  r("medicare_noncovered_preventive", "Routine preventive visit billed to Medicare", "high", "payer", "96", "N130", "preventive", "Bill G0402, G0438 or G0439 when they apply; otherwise get a signed ABN before the visit and add modifier GA (or GY)."),
  r("reporting_only_code", "Quality-reporting code billed for payment", "high", "payer", "246", "N620", "codes", "Category II and quality G-codes never pay. Keep them at $0.01 only for MIPS reporting, otherwise remove the line."),
  r("addon_without_primary", "Add-on code without its primary code", "high", "payer", "B15", "M80", "codes", "Add the primary code the add-on depends on, or remove the add-on."),
  r("invalid_code", "Deleted or invalid procedure code", "critical", "payer", "16", "M51", "codes", "Replace the deleted code with the current code (consults: bill the office or hospital visit code)."),
  r("routine_dx_problem_visit", "Problem visit with only a routine-exam diagnosis (Medicare)", "high", "payer", "49", null, "codes", "List the problem that was treated as the first diagnosis; routine-exam codes alone make Medicare deny the visit."),
  r("em_units", "E/M visit billed with more than 1 unit", "high", "payer", "151", null, "codes", "Bill the E/M with 1 unit."),
  r("medicare_after_hours", "After-hours code billed to Medicare", "high", "payer", "96", "N130", "codes", "Remove 99050-99060 from Medicare claims; Medicare bundles them."),
  r("mod25_missing", "E/M with a same-day minor procedure but no modifier 25", "high", "payer", "97", "M144", "codes", "Add modifier 25 to the E/M only if the note shows a separate, significant evaluation; otherwise remove the E/M."),
  r("ncci_mod_on_em", "Modifier 59/X on an E/M code", "high", "payer", "4", null, "codes", "Use modifier 25 on the E/M; 59 and XE/XS/XP/XU never go on E/M codes."),
  r("noc_drug_no_detail", "Unclassified drug code without drug detail", "high", "payer", "16", "M123", "codes", "Add the drug name, dose and 11-digit NDC in the line note (item 19 / NTE)."),
  r("clia_missing", "Lab test without a CLIA number", "high", "payer", "B7", "MA120", "codes", "Add the lab's CLIA number in item 23 / REF*X4 (waived labs use the certificate of waiver number)."),
  r("under_coded", "Visit level lower than the note supports", "revenue", "coding", null, null, "none", "Raise the E/M level to the one the note supports, after the clinician or a certified coder confirms."),
  r("over_coded", "Visit level higher than the note supports", "compliance", "coding", null, null, "none", "Add the missing documentation if it happened, or lower the E/M level; over-coding is an audit risk."),
  r("missed_addon", "Documented service not billed", "revenue", "coding", null, null, "none", "Add the documented test or procedure to the claim, after confirming it was done."),
  r("missing_modifier", "E/M with a same-day procedure but no modifier 25", "high", "coding", "97", "M144", "em", "Add modifier 25 to the E/M only if the visit was a separate, significant evaluation."),
].map((x) => [x.id, x]));

export interface Finding {
  rule: string; kind: RuleInfo["kind"]; severity: Severity; title: string; field?: string; message: string; fix: string;
  predicted_carc: string | null; predicted_rarc: string | null; dollars_at_risk: number; lines: number[];
  suggested_code?: string; evidence?: string[];
}
export interface CheckResult {
  claim_id: string; form: Claim["form"]; verdict: Verdict; denial_risk: "high" | "medium" | "low" | "none";
  summary: string; billed: number; dollars_at_risk: number; predicted_carcs: string[]; findings: Finding[];
  precheck: null | { billed_em: string | null; supported_em: string | null; mdm: unknown; time_supports: string | null };
}
export interface ValidationError { path: string; problem: string }

const EM = /^(99(20[2-5]|21[1-5]|2[2-4]\d|28[1-5]|3\d\d|4[0-4]\d)|G0463)$/;
const QW_CODES = new Set(["87880", "87804", "87811", "87426", "87502", "86308", "83036", "81003", "87807", "87634"]);
const money = (n: number) => Math.round(n * 100) / 100;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);

/** Structural checks only: what the engine needs to run. Blank or wrong claim data is a finding, not an error. */
export function validateClaim(input: unknown, at = "claim"): ValidationError[] {
  const e: ValidationError[] = [];
  const need = (cond: boolean, path: string, problem: string) => { if (!cond) e.push({ path: `${at}.${path}`, problem }); };
  if (!isObj(input)) return [{ path: at, problem: "must be an object" }];
  const c = input;
  need(typeof c.claim_id === "string" && c.claim_id.trim().length > 0 && c.claim_id.length <= 64, "claim_id", "required string, 1-64 characters");
  need(c.form === "CMS-1500" || c.form === "UB-04", "form", 'must be "CMS-1500" (837P) or "UB-04" (837I)');
  for (const k of ["payer", "subscriber", "patient", "billing_provider", "claim_info"]) need(isObj(c[k]), k, "required object");
  for (const k of ["rendering_provider", "attending_provider", "visit"]) if (c[k] !== undefined) need(isObj(c[k]), k, "must be an object when present");
  if (isObj(c.claim_info)) {
    need(Array.isArray(c.claim_info.diagnoses) && c.claim_info.diagnoses.every((d: unknown) => typeof d === "string") && c.claim_info.diagnoses.length <= 25, "claim_info.diagnoses", "required array of ICD-10-CM strings (max 25)");
    need(typeof c.claim_info.total_charge === "number" && Number.isFinite(c.claim_info.total_charge), "claim_info.total_charge", "required number (dollars)");
  }
  if (!Array.isArray(c.lines) || !c.lines.length || c.lines.length > 99) e.push({ path: `${at}.lines`, problem: "required array of 1-99 service lines" });
  else c.lines.forEach((l: any, i: number) => {
    const p = `lines[${i}]`;
    if (!isObj(l)) return need(false, p, "must be an object");
    need(typeof l.dos_from === "string" && /^\d{4}-\d{2}-\d{2}$/.test(l.dos_from), `${p}.dos_from`, "required date YYYY-MM-DD");
    need(typeof l.cpt === "string", `${p}.cpt`, 'required string (CPT/HCPCS; "" allowed only on UB-04 revenue lines)');
    need(Array.isArray(l.modifiers) && l.modifiers.every((m: unknown) => typeof m === "string"), `${p}.modifiers`, "required array of strings ([] when none)");
    need(typeof l.units === "number" && l.units >= 0, `${p}.units`, "required number >= 0");
    need(typeof l.charge === "number" && Number.isFinite(l.charge), `${p}.charge`, "required number (dollars)");
    if (l.dx_pointers !== undefined) need(Array.isArray(l.dx_pointers) && l.dx_pointers.every((x: unknown) => typeof x === "string"), `${p}.dx_pointers`, "array of letters A-L");
  });
  if (isObj(c.visit)) {
    const v = c.visit;
    need(typeof v.note === "string", "visit.note", "required string when visit is sent");
    need(Array.isArray(v.billed), "visit.billed", "required array of billed codes when visit is sent");
    need(v.patient_type === "new" || v.patient_type === "established", "visit.patient_type", 'must be "new" or "established"');
  }
  return e;
}

/** Light clean-up agents often need: "25, QW" modifiers, numeric strings, a missing visit_id. */
export function normalizeClaim(input: any): Claim {
  const c = structuredClone(input);
  for (const l of c.lines ?? []) {
    if (typeof l.modifiers === "string") l.modifiers = l.modifiers.split(/[\s,]+/).filter(Boolean);
    l.modifiers = (l.modifiers ?? []).map((m: string) => m.trim().toUpperCase());
    if (typeof l.charge === "string" && l.charge.trim() !== "" && !Number.isNaN(Number(l.charge))) l.charge = Number(l.charge);
    if (typeof l.units === "string" && l.units.trim() !== "" && !Number.isNaN(Number(l.units))) l.units = Number(l.units);
    if (typeof l.cpt === "string") l.cpt = l.cpt.trim().toUpperCase();
  }
  if (c.claim_info && typeof c.claim_info.total_charge === "string" && !Number.isNaN(Number(c.claim_info.total_charge))) c.claim_info.total_charge = Number(c.claim_info.total_charge);
  if (c.visit && !c.visit.visit_id) c.visit.visit_id = c.claim_id;
  return c;
}

/** The lines a payer would deny for a finding, by the rule's scope. Empty = whole claim or no denial. */
function linesFor(scope: Scope, c: Claim, opts: CheckOptions, codes?: string[]): ClaimLine[] {
  const L = c.lines;
  if (codes?.length) { const hit = L.filter((l) => codes.includes(l.cpt)); return scope === "col2" ? hit.slice(-1) : hit.slice(0, 1); }
  switch (scope) {
    case "claim": return L;
    case "mod25": return L.filter((l) => l.modifiers.includes("25") && l.cpt && !EM.test(l.cpt)).slice(0, 1);
    case "qw": return L.filter((l) => QW_CODES.has(l.cpt) && !l.modifiers.includes("QW")).slice(0, 1);
    case "em": return L.filter((l) => EM.test(l.cpt)).slice(0, 1);
    case "problem_em": return L.filter((l) => /^992(0[2-5]|1[1-5])$/.test(l.cpt) && !l.modifiers.includes("25")).slice(0, 1);
    case "preventive": return L.filter((l) => /^993(8[1-7]|9[1-7])$/.test(l.cpt)).slice(0, 1);
    case "vaxadmin": return L.filter((l) => /^9046[01]$/.test(l.cpt));
    case "ndc": return L.filter((l) => /^J\d{4}$/.test(l.cpt) && !/^\d{11}$/.test((l.ndc ?? "").replace(/-/g, ""))).slice(0, 1);
    case "dup": {
      const seen = new Set<string>();
      for (const l of L) { const k = [l.cpt, [...l.modifiers].sort().join(","), l.dos_from, l.revenue_code ?? ""].join("|"); if (l.cpt && seen.has(k)) return [l]; seen.add(k); }
      return [];
    }
    case "col2": {
      const pairs: [string, string][] = [["93000", "93010"], ["93000", "93005"], ["81002", "81003"], ["81000", "81002"], ["81001", "81003"], ["99211", "96372"], ...(opts.ptp ?? []).map(([a, b]) => [a, b] as [string, string])];
      for (const [a, b] of pairs) { const lb = L.find((l) => l.cpt === b); if (lb && L.some((l) => l.cpt === a && l.dos_from === lb.dos_from)) return [lb]; }
      return [];
    }
    case "mue": return L.filter((l) => opts.mue?.[l.cpt] !== undefined && L.filter((x) => x.cpt === l.cpt && x.dos_from === l.dos_from).reduce((n, x) => n + x.units, 0) > opts.mue[l.cpt]!);
    case "notsupported": return L.filter((l) => (opts.coverage ?? {})[l.cpt] !== undefined || ["87880", "86308", "87804", "87811", "81002", "81003", "82962", "83036", "93000", "71045", "71046", "73600", "73610", "73100", "73110"].includes(l.cpt)).slice(0, 1);
    default: return [];
  }
}

function toFinding(f: ClaimFlag, c: Claim, opts: CheckOptions): Finding {
  const id = f.type === "claim_error" ? f.rule : f.type;
  const info = RULES[id] ?? r(id, id, "high", "payer", null, null, "none", "Review this finding.");
  const hit = linesFor(info.scope, c, opts, f.type === "claim_error" ? f.codes : undefined);
  return {
    rule: id, kind: info.kind, severity: info.severity, title: info.title,
    ...(f.type === "claim_error" ? { field: f.field } : {}),
    message: f.message, fix: info.fix, predicted_carc: info.predicted_carc, predicted_rarc: info.predicted_rarc,
    dollars_at_risk: info.severity === "critical" || info.severity === "high" ? money(hit.reduce((n, l) => n + (Number(l.charge) || 0), 0)) : 0,
    lines: info.scope === "claim" ? [] : hit.map((l) => l.line ?? c.lines.indexOf(l) + 1),
    ...(f.type !== "claim_error" ? { suggested_code: f.code, evidence: f.evidence } : {}),
  };
}

const ORDER: Severity[] = ["critical", "high", "compliance", "revenue"];

export function runCheck(claim: Claim, opts: CheckOptions = {}): CheckResult {
  const out = checkClaim(claim, opts);
  const findings = out.flags.map((f) => toFinding(f, claim, opts)).sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity));
  const billed = money(claim.claim_info.total_charge);
  const critical = findings.some((f) => f.severity === "critical"), high = findings.some((f) => f.severity === "high");
  // A whole-claim denial puts every line at risk; otherwise add up the distinct denied lines.
  const atRisk = critical ? money(claim.lines.reduce((n, l) => n + (Number(l.charge) || 0), 0))
    : money([...new Set(findings.flatMap((f) => (f.dollars_at_risk ? f.lines : [])))].reduce((n, ln) => n + (Number(claim.lines.find((l, i) => (l.line ?? i + 1) === ln)?.charge) || 0), 0));
  const verdict: Verdict = critical || high ? "fix_before_submit" : findings.length ? "review" : "ready";
  const denial_risk = critical ? "high" : high ? "medium" : findings.some((f) => f.severity === "compliance") ? "low" : "none";
  const n = findings.length;
  const summary = verdict === "ready" ? "No issues found; ready to submit."
    : verdict === "fix_before_submit" ? `${n} issue${n > 1 ? "s" : ""}; fix before submitting. ${critical ? "The payer would deny or reject the whole claim" : "The payer would deny part of the claim"} ($${atRisk.toFixed(2)} at risk).`
    : `${n} coding item${n > 1 ? "s" : ""} to review; the claim would pay as billed.`;
  return {
    claim_id: claim.claim_id, form: claim.form, verdict, denial_risk, summary, billed, dollars_at_risk: atRisk,
    predicted_carcs: [...new Set(findings.map((f) => f.predicted_carc).filter((x): x is string => !!x))],
    findings,
    precheck: out.precheck ? { billed_em: out.precheck.billed_em, supported_em: out.precheck.supported_em, mdm: out.precheck.mdm, time_supports: out.precheck.time_supports } : null,
  };
}

export interface BatchInput { claims: unknown[]; options?: { ncci_ptp?: Ptp; mue?: Mue } }
export type BatchOutcome =
  | { ok: false; status: 400 | 422; error: string; errors?: ValidationError[] }
  | { ok: true; result: ReturnType<typeof summarize> };

function summarize(results: CheckResult[], tables: string[]) {
  const byRule: Record<string, number> = {};
  for (const x of results) for (const f of x.findings) byRule[f.rule] = (byRule[f.rule] ?? 0) + 1;
  return {
    engine_version: ENGINE_VERSION,
    claims: results.length,
    ready: results.filter((x) => x.verdict === "ready").length,
    fix_before_submit: results.filter((x) => x.verdict === "fix_before_submit").length,
    review: results.filter((x) => x.verdict === "review").length,
    dollars_at_risk: money(results.reduce((n, x) => n + x.dollars_at_risk, 0)),
    by_rule: byRule,
    tables_loaded: tables,
    results,
    disclaimer: DISCLAIMER,
  };
}

/** Accepts a claim, an array of claims, { claim }, or { claims, options }. Validates everything before running anything. */
export function checkRequest(body: unknown): BatchOutcome {
  const b: any = body;
  const claims: unknown[] = Array.isArray(b) ? b : isObj(b) && Array.isArray(b.claims) ? b.claims : isObj(b) && isObj(b.claim) ? [b.claim] : isObj(b) && "claim_id" in b ? [b] : [];
  if (!claims.length) return { ok: false, status: 400, error: "Send a claim, an array of claims, { claim } or { claims: [...] }. GET /api/v1/schema for the shape." };
  if (claims.length > MAX_BATCH) return { ok: false, status: 400, error: `At most ${MAX_BATCH} claims per request.` };
  const errors = claims.flatMap((c, i) => validateClaim(isObj(c) ? normalizeClaim(c) : c, claims.length > 1 || Array.isArray(b?.claims) ? `claims[${i}]` : "claim"));
  if (errors.length) return { ok: false, status: 422, error: "Some claims are not in the expected shape; nothing was checked.", errors: errors.slice(0, 200) };
  const o = isObj(b) ? b.options : undefined;
  const opts: CheckOptions = {};
  const tables: string[] = [];
  if (o?.ncci_ptp !== undefined) {
    if (!Array.isArray(o.ncci_ptp) || o.ncci_ptp.length > 5000 || !o.ncci_ptp.every((p: any) => Array.isArray(p) && p.length === 3 && p.every((x: any) => typeof x === "string")))
      return { ok: false, status: 422, error: "options.ncci_ptp must be up to 5,000 [column1, column2, modifier_indicator] string triples." };
    opts.ptp = o.ncci_ptp; tables.push("ncci_ptp");
  }
  if (o?.mue !== undefined) {
    if (!isObj(o.mue) || Object.keys(o.mue).length > 20000 || !Object.values(o.mue).every((n) => typeof n === "number" && n >= 0))
      return { ok: false, status: 422, error: "options.mue must be an object of code -> unit limit (numbers), up to 20,000 codes." };
    opts.mue = o.mue as Mue; tables.push("mue");
  }
  return { ok: true, result: summarize(claims.map((c) => runCheck(normalizeClaim(c), opts)), tables) };
}

export function rulesCatalog() {
  return {
    engine_version: ENGINE_VERSION,
    severities: {
      critical: "The payer (or clearinghouse) denies or rejects the whole claim.",
      high: "The payer denies one or more lines.",
      compliance: "The claim pays, but the coding is higher than the note supports (audit risk).",
      revenue: "The claim pays, but the note supports more than was billed.",
    },
    verdicts: { ready: "No findings.", fix_before_submit: "At least one critical or high finding.", review: "Only coding findings; the claim would pay as billed." },
    rules: Object.values(RULES),
  };
}

const str = { type: "string" } as const, num = { type: "number" } as const;
const address = { type: "object", properties: { line1: str, city: str, state: str, zip: { type: "string", description: "5 or 9 digits, no dash" } } };
const provider = { type: "object", properties: { npi: { type: "string", description: "10 digits" }, name: str, first: str, last: str, taxonomy: str, address } };
/** JSON Schema for one claim (used by the MCP tools and GET /api/v1/schema). */
export const CLAIM_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "Proclaim claim",
  type: "object",
  required: ["claim_id", "form", "payer", "subscriber", "patient", "billing_provider", "claim_info", "lines"],
  properties: {
    claim_id: { type: "string", maxLength: 64 },
    form: { type: "string", enum: ["CMS-1500", "UB-04"], description: "CMS-1500 = 837P professional, UB-04 = 837I institutional" },
    test_claim: { type: "boolean", description: "true for test data (allows NPIs starting with 9)" },
    submitted_date: { type: "string", description: "YYYY-MM-DD; used for timely filing" },
    payer: { type: "object", properties: { type: { type: "string", enum: ["medicare", "medicare_advantage", "medicaid", "commercial", "tricare", "self_pay"] }, payer_id: str, name: str } },
    subscriber: { type: "object", properties: { member_id: str, first: str, last: str } },
    patient: { type: "object", properties: { dob: { type: "string", description: "YYYY-MM-DD" }, first: str, last: str, sex: { type: "string", enum: ["M", "F", "U"] }, address } },
    billing_provider: provider, rendering_provider: provider, attending_provider: provider,
    claim_info: {
      type: "object", required: ["diagnoses", "total_charge"],
      properties: {
        place_of_service: { type: "string", description: "2-digit CMS code, e.g. 20 urgent care, 11 office" },
        diagnoses: { type: "array", items: { type: "string", description: "ICD-10-CM without the decimal point, e.g. J0190" }, maxItems: 25 },
        total_charge: { ...num, description: "dollars" },
        type_of_bill: str, statement_from: str, statement_to: str, patient_status: str, reason_for_visit_dx: str,
      },
    },
    lines: {
      type: "array", minItems: 1, maxItems: 99,
      items: {
        type: "object", required: ["dos_from", "cpt", "modifiers", "units", "charge"],
        properties: {
          line: num, dos_from: { type: "string", description: "YYYY-MM-DD" }, dos_to: str, place_of_service: str, revenue_code: str,
          cpt: { type: "string", description: "CPT/HCPCS" }, modifiers: { type: "array", items: str }, units: num,
          dx_pointers: { type: "array", items: { type: "string", description: "A-L, pointing into claim_info.diagnoses" } }, charge: { ...num, description: "dollars" }, ndc: str,
        },
      },
    },
    visit: {
      type: "object", description: "Optional visit note: turns on the E/M level, missed add-on and modifier 25 checks",
      required: ["patient_type", "billed", "note"],
      properties: { visit_id: str, setting: { type: "string", enum: ["urgent_care", "primary_care"] }, patient_type: { type: "string", enum: ["new", "established"] }, billed: { type: "array", items: str }, note: str, minutes: num },
    },
  },
} as const;
