// JSON claim -> X12 837P/837I text (test indicator T), so both checkers can be scored through their real file path.
// Same layout as synthetic/render-forms-2026-12-11.mjs, plus CLIA (REF*X4), prior auth (REF*G1) and onset date when the claim has them.
const pad4 = (n) => String(n).padStart(4, "0");
const d8 = (iso) => String(iso ?? "").replaceAll("-", "");
const up = (s) => String(s ?? "").toUpperCase();

function txn(c, ctrl) {
  const inst = c.form === "UB-04";
  const ci = c.claim_info, s = c.subscriber, p = c.patient, bp = c.billing_provider, prov = inst ? c.attending_provider : c.rendering_provider;
  const seg = [];
  const add = (...e) => seg.push(e.join("*"));
  const acct = c.patient.account_number ?? c.claim_id;
  add("ST", "837", pad4(ctrl), inst ? "005010X223A2" : "005010X222A1");
  add("BHT", "0019", "00", c.claim_id, d8(c.submitted_date ?? "2026-12-30"), "1200", "CH");
  add("NM1", "41", "2", "PROCLAIM EVAL SUBMITTER", "", "", "", "", "46", "TESTSUB01");
  add("PER", "IC", "TEST CONTACT", "TE", "4805550100");
  add("NM1", "40", "2", "TEST RECEIVER", "", "", "", "", "46", "TESTRCV01");
  add("HL", "1", "", "20", "1");
  if (bp.taxonomy) add("PRV", "BI", "PXC", bp.taxonomy);
  add("NM1", "85", "2", up(bp.name), "", "", "", "", "XX", bp.npi ?? "");
  add("N3", up(bp.address?.line1)); add("N4", up(bp.address?.city), bp.address?.state ?? "", bp.address?.zip ?? "");
  add("REF", "EI", bp.tax_id ?? "009999999");
  const self = (s.relationship ?? "self") === "self";
  add("HL", "2", "1", "22", self ? "0" : "1");
  const fin = { medicare: "MB", medicare_advantage: "16", medicaid: "MC", commercial: "CI" }[c.payer.type] ?? "CI";
  add("SBR", "P", self ? "18" : "", s.group_number ?? "", "", "", "", "", "", fin);
  add("NM1", "IL", "1", up(s.last), up(s.first), "", "", "", "MI", s.member_id ?? "");
  if (self) { add("N3", up(p.address?.line1)); add("N4", up(p.address?.city), p.address?.state ?? "", p.address?.zip ?? ""); add("DMG", "D8", d8(p.dob), p.sex ?? ""); }
  add("NM1", "PR", "2", up(c.payer.name), "", "", "", "", "PI", c.payer.payer_id ?? "");
  if (!self) {
    add("HL", "3", "2", "23", "0"); add("PAT", "19");
    add("NM1", "QC", "1", up(p.last), up(p.first));
    add("N3", up(p.address?.line1)); add("N4", up(p.address?.city), p.address?.state ?? "", p.address?.zip ?? ""); add("DMG", "D8", d8(p.dob), p.sex ?? "");
  }
  const fac = inst ? `${ci.type_of_bill.slice(1, 3)}:A:${ci.type_of_bill.slice(3)}` : `${ci.place_of_service}:B:1`;
  add("CLM", acct, Number(ci.total_charge).toFixed(2), "", "", fac, ...(inst ? ["", "A", "Y", "Y"] : ["Y", "A", "Y", "Y"]));
  if (inst) { add("DTP", "434", "RD8", `${d8(ci.statement_from)}-${d8(ci.statement_to)}`); add("CL1", "", "", ci.patient_status ?? ""); }
  else if (ci.onset_date) add("DTP", "431", "D8", d8(ci.onset_date));
  if (ci.prior_auth) add("REF", "G1", ci.prior_auth);
  if (ci.clia) add("REF", "X4", ci.clia);
  add("REF", "D9", c.claim_id);
  const dxs = ci.diagnoses.map((d) => d.replace(".", ""));
  if (inst) { add("HI", `ABK:${dxs[0]}`); if (ci.reason_for_visit_dx) add("HI", `APR:${ci.reason_for_visit_dx}`); if (dxs.length > 1) add("HI", ...dxs.slice(1).map((d) => `ABF:${d}`)); }
  else add("HI", `ABK:${dxs[0]}`, ...dxs.slice(1).map((d) => `ABF:${d}`));
  if (prov?.npi) { add("NM1", inst ? "71" : "82", "1", up(prov.last), up(prov.first), "", "", "", "XX", prov.npi); if (prov.taxonomy) add("PRV", inst ? "AT" : "PE", "PXC", prov.taxonomy); }
  c.lines.forEach((l, i) => {
    add("LX", String(i + 1));
    const proc = ["HC", l.cpt, ...l.modifiers].join(":");
    if (inst) add("SV2", l.revenue_code, l.cpt ? proc : "", Number(l.charge).toFixed(2), "UN", String(l.units));
    else add("SV1", proc, Number(l.charge).toFixed(2), "UN", String(l.units), "", "", (l.dx_pointers ?? []).map((x) => "ABCDEFGHIJKL".indexOf(x) + 1).filter((n) => n > 0).join(":"));
    add("DTP", "472", "D8", d8(l.dos_from));
    if (l.note) add("NTE", "ADD", l.note);
    if (l.ndc) { add("LIN", "", "N4", l.ndc.replace(/-/g, "")); add("CTP", "", "", "", String(l.units), "UN"); }
  });
  add("SE", String(seg.length + 1), pad4(ctrl));
  return seg;
}

/** One interchange per form type. Returns { "837P": text, "837I": text } for the claims given. */
export function to837(claims) {
  const out = {};
  for (const kind of ["837P", "837I"]) {
    const set = claims.filter((c) => (c.form === "UB-04" ? "837I" : "837P") === kind);
    if (!set.length) continue;
    const isa = ["ISA", "00", "          ", "00", "          ", "ZZ", "TESTSUB01      ", "ZZ", "TESTRCV01      ", "261230", "1200", "^", "00501", "000000001", "0", "T", ":"].join("*");
    const gs = ["GS", "HC", "TESTSUB01", "TESTRCV01", "20261230", "1200", "1", "X", kind === "837I" ? "005010X223A2" : "005010X222A1"].join("*");
    out[kind] = [isa, gs, ...set.map((c, i) => txn(c, i + 1).join("~\n")), ["GE", String(set.length), "1"].join("*"), ["IEA", "1", "000000001"].join("*")].join("~\n") + "~\n";
  }
  return out;
}
