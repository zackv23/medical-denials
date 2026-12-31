// ANSI X12 5010 837 parser: 837P (005010X222A1, professional / CMS-1500) and 837I (005010X223A2, institutional / UB-04).
// Turns each CLM loop into the engine's Claim JSON so uploaded claim files run through the same pre-submission checks.
// Reads the delimiters from the ISA header, so any element / component / segment separator works, with or without
// line breaks between segments. Pure function: no storage, no network.
import type { Address, Claim, ClaimLine, Provider } from "./claimcheck.ts";

export interface Parsed837 {
  claims: Claim[];
  transaction: "837P" | "837I" | "mixed";
  test_file: boolean;
  interchange_control: string | null;
  warnings: string[];
}

export const looksLike837 = (t: string) => /^\s*ISA/.test(t) && /ST.837./.test(t.slice(0, 2000).replace(/\s+/g, ""));

const iso = (d8?: string) => (d8 && /^\d{8}$/.test(d8) ? `${d8.slice(0, 4)}-${d8.slice(4, 6)}-${d8.slice(6, 8)}` : undefined);
const num = (s?: string) => (s && s.trim() !== "" && !Number.isNaN(Number(s)) ? Number(s) : 0);
const PAYER_TYPE: Record<string, string> = { MA: "medicare", MB: "medicare", "16": "medicare_advantage", MC: "medicaid", CI: "commercial", BL: "commercial", HM: "commercial", "12": "commercial", "13": "commercial", "14": "commercial", "15": "commercial", CH: "tricare", VA: "va", WC: "workers_comp", AM: "auto", ZZ: "other" };

type Party = { first?: string; last?: string; member_id?: string; dob?: string; sex?: string; address?: Address };

/** Split an interchange into segments of elements, using the delimiters the sender declared in ISA. */
export function segments(raw: string): { segs: string[][]; comp: string } {
  const text = raw.replace(/^\uFEFF/, "").trimStart();
  if (!text.startsWith("ISA") || text.length < 106) throw new Error("Not an X12 file: it must start with an ISA header.");
  const el = text[3], comp = text[104], term = text[105];
  const segs = text.split(term).map((s) => s.replace(/^[\r\n]+|[\r\n]+$/g, "").trim()).filter(Boolean).map((s) => s.split(el));
  return { segs, comp };
}

export function parse837(raw: string): Parsed837 {
  const { segs, comp } = segments(raw);
  const warnings: string[] = [];
  const isa = segs[0];
  const test_file = (isa[15] ?? "").trim() === "T";
  const claims: Claim[] = [];
  const kinds = new Set<"837P" | "837I">();

  let inst = false, submitted: string | undefined;
  let billing: Provider = {}, subscriber: Party = {}, patient: Party = {}, payer: Claim["payer"] = {}, payerType: string | undefined;
  let selfPatient = true;
  // which entity the next N3/N4/DMG/PRV/REF belongs to
  let ctx: "billing" | "subscriber" | "patient" | "payer" | "rendering" | "attending" | "line_rendering" | "other" = "other";
  let claim: Claim | null = null, line: ClaimLine | null = null;
  let rendering: Provider | undefined, attending: Provider | undefined;

  const finishClaim = () => {
    if (!claim) return;
    claim.subscriber = { member_id: subscriber.member_id, first: subscriber.first, last: subscriber.last };
    const pt = selfPatient ? subscriber : patient;
    claim.patient = { dob: pt.dob, first: pt.first, last: pt.last, sex: pt.sex, address: pt.address };
    claim.payer = { ...payer, type: payerType };
    claim.billing_provider = billing;
    if (inst) claim.attending_provider = attending;
    else claim.rendering_provider = rendering ?? (billing.npi ? { ...billing } : undefined); // NM1*82 is omitted when the billing provider rendered the service
    const ci = claim.claim_info;
    if (!inst) for (const l of claim.lines) l.place_of_service ??= ci.place_of_service;
    // 837P: a lab line with no REF*X4 means the CLIA number is known to be blank.
    if (!inst && ci.clia === undefined && claim.lines.some((l) => /^8\d{4}$/.test(l.cpt))) ci.clia = "";
    if (!claim.lines.length) warnings.push(`Claim ${claim.claim_id} has no service lines.`);
    claims.push(claim);
    claim = null; line = null; rendering = undefined; attending = undefined;
  };
  const addr = (): Address => {
    if (ctx === "billing") return (billing.address ??= {});
    if (ctx === "subscriber") return (subscriber.address ??= {});
    if (ctx === "patient") return (patient.address ??= {});
    return {};
  };
  const party = (): Party | null => (ctx === "subscriber" ? subscriber : ctx === "patient" ? patient : null);

  for (const s of segs) {
    const id = s[0];
    const e = (i: number) => (s[i] ?? "").trim();
    switch (id) {
      case "ST":
        finishClaim();
        inst = e(3).includes("X223");
        kinds.add(inst ? "837I" : "837P");
        break;
      case "BHT": submitted = iso(e(4)); break;
      case "HL": {
        const level = e(3);
        if (level === "20") { finishClaim(); billing = {}; ctx = "billing"; }
        else if (level === "22") { finishClaim(); subscriber = {}; patient = {}; payer = {}; payerType = undefined; selfPatient = true; ctx = "subscriber"; }
        else if (level === "23") { finishClaim(); patient = {}; selfPatient = false; ctx = "patient"; }
        break;
      }
      case "SBR":
        payerType = PAYER_TYPE[e(9)] ?? (e(9) ? "commercial" : undefined);
        selfPatient = e(2) === "18";
        break;
      case "PAT": selfPatient = false; break;
      case "NM1": {
        const q = e(1);
        const nm = { last: e(3) || undefined, first: e(4) || undefined, idq: e(8), id: e(9) || undefined };
        if (q === "85") { ctx = "billing"; billing.name = e(3) || undefined; if (e(2) === "1") { billing.last = nm.last; billing.first = nm.first; } if (nm.idq === "XX") billing.npi = nm.id; }
        else if (q === "IL") { ctx = "subscriber"; subscriber.last = nm.last; subscriber.first = nm.first; subscriber.member_id = nm.id; }
        else if (q === "QC") { ctx = "patient"; patient.last = nm.last; patient.first = nm.first; }
        else if (q === "PR") { ctx = "payer"; payer.name = e(3) || undefined; payer.payer_id = nm.id; }
        else if (q === "82") {
          const p: Provider = { last: nm.last, first: nm.first, name: e(2) === "2" ? e(3) : undefined, npi: nm.idq === "XX" ? nm.id : undefined };
          if (line) ctx = "line_rendering"; else { rendering = p; ctx = "rendering"; }
        }
        else if (q === "71") { attending = { last: nm.last, first: nm.first, npi: nm.idq === "XX" ? nm.id : undefined }; ctx = "attending"; }
        else ctx = "other";
        break;
      }
      case "N3": if (["billing", "subscriber", "patient"].includes(ctx)) addr().line1 = [e(1), e(2)].filter(Boolean).join(" ") || undefined; break;
      case "N4": if (["billing", "subscriber", "patient"].includes(ctx)) Object.assign(addr(), { city: e(1) || undefined, state: e(2) || undefined, zip: e(3) || undefined }); break;
      case "DMG": { const p = party(); if (p && e(1) === "D8") { p.dob = iso(e(2)); p.sex = e(3) || undefined; } break; }
      case "PRV":
        if (e(1) === "BI" || e(1) === "PT") billing.taxonomy = e(3) || undefined;
        else if (e(1) === "PE" && ctx === "rendering" && rendering) rendering.taxonomy = e(3) || undefined;
        else if (e(1) === "AT" && attending) attending.taxonomy = e(3) || undefined;
        break;
      case "CLM": {
        finishClaim();
        const fac = e(5).split(comp);
        claim = {
          claim_id: e(1) || `claim-${claims.length + 1}`,
          test_claim: test_file || undefined,
          form: inst ? "UB-04" : "CMS-1500",
          submitted_date: submitted,
          payer: {}, subscriber: {}, patient: {}, billing_provider: {},
          claim_info: {
            diagnoses: [], total_charge: num(e(2)),
            ...(inst ? { type_of_bill: fac[0] ? `0${fac[0]}${fac[2] ?? ""}` : undefined } : { place_of_service: fac[0] || undefined }),
          },
          lines: [],
        };
        line = null;
        break;
      }
      case "DTP":
        if (!claim) break;
        if (e(1) === "472") {
          if (line) { const [a, b] = e(3).split("-"); line.dos_from = iso(a) ?? ""; line.dos_to = iso(b ?? a); }
        } else if (e(1) === "434" && !line) {
          const [a, b] = e(3).split("-"); claim.claim_info.statement_from = iso(a); claim.claim_info.statement_to = iso(b ?? a);
        }
        break;
      case "CL1": if (claim) claim.claim_info.patient_status = e(3) || undefined; break;
      case "HI":
        if (!claim) break;
        for (const c of s.slice(1)) {
          const [q, code] = c.trim().split(comp);
          if (!code) continue;
          if (["ABK", "BK", "ABF", "BF"].includes(q)) claim.claim_info.diagnoses.push(code);
          else if (["APR", "PR"].includes(q)) claim.claim_info.reason_for_visit_dx = code;
        }
        break;
      case "LX":
        if (!claim) break;
        line = { line: num(e(1)) || claim.lines.length + 1, dos_from: "", cpt: "", modifiers: [], units: 0, charge: 0 };
        claim.lines.push(line);
        ctx = "other";
        break;
      case "SV1": {
        if (!line) break;
        const [, code, ...mods] = e(1).split(comp);
        line.cpt = (code ?? "").toUpperCase(); line.modifiers = mods.filter(Boolean).map((m) => m.toUpperCase());
        line.charge = num(e(2)); line.units = num(e(4));
        if (e(5)) line.place_of_service = e(5);
        line.dx_pointers = e(7).split(comp).filter(Boolean).map((n) => "ABCDEFGHIJKL"[Number(n) - 1] ?? `?${n}`);
        break;
      }
      case "SV2": {
        if (!line) break;
        line.revenue_code = e(1) || undefined;
        const [, code, ...mods] = e(2).split(comp);
        line.cpt = (code ?? "").toUpperCase(); line.modifiers = mods.filter(Boolean).map((m) => m.toUpperCase());
        line.charge = num(e(3)); line.units = num(e(5));
        break;
      }
      case "LIN": if (line && e(2) === "N4") line.ndc = e(3) || undefined; break;
      case "REF": if (claim && !line && e(1) === "X4") claim.claim_info.clia = e(2); break;
      case "NTE": if (line) line.note = [line.note, e(2)].filter(Boolean).join(" ") || undefined; break;
      case "SE": finishClaim(); ctx = "other"; break;
    }
  }
  finishClaim();
  for (const c of claims) for (const l of c.lines) if (!l.dos_from) warnings.push(`Claim ${c.claim_id} line ${l.line}: no service date (DTP*472).`);
  if (!claims.length) warnings.push("No CLM segments found.");
  return { claims, transaction: kinds.size > 1 ? "mixed" : kinds.has("837I") ? "837I" : "837P", test_file, interchange_control: (isa[13] ?? "").trim() || null, warnings };
}
