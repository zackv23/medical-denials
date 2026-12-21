// Renders CMS-1500 (02/12) and UB-04 forms as HTML from the synthetic claim JSON, plus 837P/837I test files.
// Usage: node synthetic/render-forms-2026-12-11.mjs [claimId ...]
// Output: synthetic/templates/*.html and synthetic/data/x12/*.txt (ISA15 = T, test only).
// Layout follows the NUCC 1500 Reference Instruction Manual (v8, July 2020) item numbers and the UB-04 form locators.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const data = JSON.parse(readFileSync(new URL("./data/claims-2026-12-11.json", import.meta.url), "utf8"));
const TPL = new URL("./templates/", import.meta.url);
const X12 = new URL("./data/x12/", import.meta.url);
mkdirSync(TPL, { recursive: true });
mkdirSync(X12, { recursive: true });

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const mdy = (iso, four = false) => (iso ? `${iso.slice(5, 7)} ${iso.slice(8, 10)} ${four ? iso.slice(0, 4) : iso.slice(2, 4)}` : "");
const money = (n) => (n == null ? "" : `${Math.floor(n)} ${String(Math.round((n % 1) * 100)).padStart(2, "0")}`);
const X = (b) => (b ? "X" : "&nbsp;");
const nm = (l, f, mi) => [l, f, mi].filter(Boolean).join(", ").toUpperCase();
const addr = (a) => (a ? `${a.line1}<br>${a.city} ${a.state} ${a.zip}` : "");

const CSS = `
body{margin:0;background:#fff;font-family:Arial,Helvetica,sans-serif}
.form{position:relative;width:1100px;margin:10px auto;border:2px solid #c2185b;color:#c2185b;font-size:9px}
.row{display:flex;border-top:1px solid #c2185b}
.b{border-left:1px solid #c2185b;padding:2px 4px;min-height:30px;box-sizing:border-box;flex:1}
.b:first-child{border-left:none}
.lab{font-size:8px;text-transform:uppercase;line-height:1.1}
.v{font-family:"Courier New",monospace;color:#111;font-size:12px;font-weight:bold;margin-top:2px;line-height:1.2}
.hdr{padding:6px 8px;font-size:14px;font-weight:bold;display:flex;justify-content:space-between}
table.lines{border-collapse:collapse;width:100%}
table.lines td,table.lines th{border:1px solid #c2185b;padding:2px 3px;font-size:8px;text-align:left}
table.lines td.v{font-size:11px}
tr.shade td{background:#fde4ec;height:12px}
.wm{position:absolute;top:40%;left:5%;transform:rotate(-24deg);font-size:46px;color:rgba(200,0,0,.16);font-weight:bold;pointer-events:none;white-space:nowrap}
.ub .b,.ub{border-color:#b45309;color:#b45309}.ub .row{border-color:#b45309}.ub table.lines td,.ub table.lines th{border-color:#b45309}
`;

function cms1500(c) {
  const blank = !c;
  c = c ?? { claim_info: { diagnoses: [] }, lines: [], payer: {}, patient: {}, subscriber: {}, billing_provider: {}, rendering_provider: {} };
  const ci = c.claim_info, p = c.patient, s = c.subscriber, bp = c.billing_provider, rp = c.rendering_provider;
  const dx = [...ci.diagnoses, ...Array(12).fill("")].slice(0, 12);
  const lines = [...c.lines, ...Array(6).fill(null)].slice(0, 6);
  const types = ["Medicare", "Medicaid", "TRICARE", "CHAMPVA", "Group Health Plan", "FECA Blk Lung", "Other"];
  const box = (n, label, v, flex = 1) => `<div class="b" style="flex:${flex}"><div class="lab">${n ? `<b>${n}.</b> ` : ""}${label}</div><div class="v">${v ?? ""}</div></div>`;
  return `<div class="form"><div class="wm">TEST CLAIM · SYNTHETIC DATA · DO NOT SUBMIT</div>
  <div class="hdr"><span>HEALTH INSURANCE CLAIM FORM<br><span style="font-size:9px;font-weight:normal">APPROVED BY NATIONAL UNIFORM CLAIM COMMITTEE (NUCC) 02/12</span></span>
  <span class="v" style="text-align:right">${esc(c.payer.name)}<br>PAYER ID ${esc(c.payer.payer_id)}</span></div>
  <div class="row">${box(1, "Insurance type: " + types.map((t) => `${t} [${X(c.payer.insurance_type === t)}]`).join(" "), "", 3)}${box("1a", "Insured's ID number", esc(s.member_id), 1.4)}</div>
  <div class="row">${box(2, "Patient's name (last, first, MI)", esc(nm(p.last, p.first, p.middle_initial)))}${box(3, "Patient's birth date / sex", `${mdy(p.dob, true)} &nbsp; M[${X(p.sex === "M")}] F[${X(p.sex === "F")}]`, 0.8)}${box(4, "Insured's name", esc(nm(s.last, s.first)))}</div>
  <div class="row">${box(5, "Patient's address", addr(p.address))}${box(6, "Patient relationship to insured", ["self", "spouse", "child", "other"].map((x) => `${x}[${X(s.relationship === x)}]`).join(" "), 0.8)}${box(7, "Insured's address", s.relationship === "self" ? addr(p.address) : addr(p.address))}</div>
  <div class="row">${box(9, "Other insured's name", "")}${box(10, "Is patient's condition related to: a. employment b. auto accident c. other accident", blank ? "" : "a NO &nbsp; b NO &nbsp; c NO", 0.8)}${box(11, "Insured's policy group or FECA number", esc(s.group_number || (blank ? "" : "NONE")))}</div>
  <div class="row">${box("9a/9d", "Other insured's policy / plan", "")}${box("10d", "Claim codes", "", 0.8)}${box("11a-d", "Insured DOB/sex · other claim ID · plan name · another plan?", blank ? "" : `${mdy(s.dob, true)} ${s.sex} · ${esc(c.payer.plan_name)} · NO`)}</div>
  <div class="row">${box(12, "Patient's or authorized person's signature", blank ? "" : "SIGNATURE ON FILE")}${box(13, "Insured's or authorized person's signature", blank ? "" : "SIGNATURE ON FILE")}</div>
  <div class="row">${box(14, "Date of current illness (qual 431)", blank ? "" : `${mdy(ci.onset_date)} &nbsp; QUAL 431`)}${box(15, "Other date", "")}${box(16, "Dates unable to work", "")}${box(17, "Referring provider", "")}${box("17a/b", "Other ID / NPI", "")}${box(18, "Hospitalization dates", "")}</div>
  <div class="row">${box(19, "Additional claim information", blank ? "" : "TEST CLAIM - SYNTHETIC", 2)}${box(20, "Outside lab? $ charges", blank ? "" : "NO")}</div>
  <div class="row">${box(21, `Diagnosis (ICD Ind. ${esc(ci.icd_indicator ?? "")})`, dx.map((d, i) => `${"ABCDEFGHIJKL"[i]}. ${esc(d) || "______"}`).join(" &nbsp; "), 3)}${box(22, "Resubmission code / original ref", "")}${box(23, "Prior authorization number", "")}</div>
  <table class="lines"><tr><th>24A. Date(s) of service From–To</th><th>B. POS</th><th>C. EMG</th><th>D. CPT/HCPCS · Modifier</th><th>E. Dx pointer</th><th>F. $ Charges</th><th>G. Days/Units</th><th>H. EPSDT</th><th>I. ID Qual</th><th>J. Rendering provider ID #</th></tr>
  ${lines.map((l, i) => `<tr class="shade"><td colspan="8"></td><td class="v">${l ? "ZZ" : ""}</td><td class="v">${l ? esc(rp.taxonomy) : ""}</td></tr>
  <tr><td class="v">${i + 1}&nbsp; ${l ? `${mdy(l.dos_from)} – ${mdy(l.dos_to)}` : ""}</td><td class="v">${l ? esc(l.place_of_service) : ""}</td><td></td><td class="v">${l ? `${esc(l.cpt)} ${l.modifiers.map(esc).join(" ")}` : ""}</td><td class="v">${l ? esc(l.dx_pointers.join("")) : ""}</td><td class="v">${l ? money(l.charge) : ""}</td><td class="v">${l ? l.units : ""}</td><td></td><td class="v">${l ? "NPI" : ""}</td><td class="v">${l ? esc(rp.npi) : ""}</td></tr>`).join("")}
  </table>
  <div class="row">${box(25, "Federal tax ID number [SSN] [EIN]", blank ? "" : `${esc(bp.tax_id)} &nbsp; EIN[X]`)}${box(26, "Patient's account no.", esc(p.account_number))}${box(27, "Accept assignment?", blank ? "" : "YES[X]", 0.6)}${box(28, "Total charge", blank ? "" : money(ci.total_charge), 0.7)}${box(29, "Amount paid", blank ? "" : "0 00", 0.6)}${box(30, "Rsvd for NUCC use", "", 0.5)}</div>
  <div class="row">${box(31, "Signature of physician or supplier incl. degrees", blank ? "" : `${esc(`${rp.first} ${rp.last} ${rp.credential}`).toUpperCase()}<br>SIGNATURE ON FILE`)}${box(32, "Service facility location · 32a NPI", blank ? "" : `${esc(bp.name).toUpperCase()}<br>${addr(bp.address)}`)}${box(33, "Billing provider info & ph # · 33a NPI · 33b", blank ? "" : `${esc(bp.name).toUpperCase()} (${bp.phone})<br>${addr(bp.address)}<br>33a ${esc(bp.npi)} &nbsp; 33b ZZ${esc(bp.taxonomy)}`)}</div>
  </div>`;
}

const REV_DESC = { "0456": "URGENT CARE", "0300": "LAB GENERAL", "0320": "DX X-RAY", "0730": "EKG/ECG", "0761": "TREATMENT ROOM", "0636": "DRUGS/DETAIL CODE", "0410": "RESPIRATORY SVC", "0771": "VACCINE ADMIN" };
function ub04(c) {
  const blank = !c;
  c = c ?? { claim_info: { diagnoses: [] }, lines: [], payer: {}, patient: {}, subscriber: {}, billing_provider: {}, attending_provider: {} };
  const ci = c.claim_info, p = c.patient, s = c.subscriber, bp = c.billing_provider, ap = c.attending_provider;
  const lines = [...c.lines, ...Array(8).fill(null)].slice(0, 8);
  const box = (n, label, v, flex = 1) => `<div class="b" style="flex:${flex}"><div class="lab"><b>${n}</b> ${label}</div><div class="v">${v ?? ""}</div></div>`;
  return `<div class="form ub"><div class="wm">TEST CLAIM · SYNTHETIC DATA · DO NOT SUBMIT</div>
  <div class="hdr"><span>UB-04 (CMS-1450) UNIFORM BILL<br><span style="font-size:9px;font-weight:normal">NUBC National Uniform Billing Committee</span></span><span class="v">${esc(c.claim_id ?? "")}</span></div>
  <div class="row">${box(1, "Billing provider name, address, phone", blank ? "" : `${esc(bp.name).toUpperCase()}<br>${addr(bp.address)}<br>${bp.phone}`, 2)}${box(2, "Pay-to name/address", "", 1.2)}${box("3a", "Pat. cntl #", esc(p.account_number))}${box(4, "Type of bill", esc(ci.type_of_bill), 0.5)}</div>
  <div class="row">${box(5, "Fed. tax no.", esc(bp.tax_id))}${box(6, "Statement covers period From / Through", blank ? "" : `${mdy(ci.statement_from)} – ${mdy(ci.statement_to)}`)}${box(8, "Patient name", esc(nm(p.last, p.first, p.middle_initial)), 1.5)}${box(9, "Patient address", blank ? "" : addr(p.address), 1.5)}</div>
  <div class="row">${box(10, "Birthdate", mdy(p.dob, true))}${box(11, "Sex", esc(p.sex), 0.4)}${box("12-16", "Admission date/hr/type/src · dhr", "", 1.6)}${box(17, "Stat", esc(ci.patient_status), 0.4)}${box("18-28", "Condition codes", "", 2)}${box(29, "Acdt state", "", 0.5)}</div>
  <div class="row">${box("31-36", "Occurrence codes / dates · span", blank ? "" : `CODE 11 · ${mdy(ci.onset_date)}`, 2)}${box("39-41", "Value codes / amounts", "", 2)}</div>
  <table class="lines"><tr><th>42 Rev. cd.</th><th>43 Description</th><th>44 HCPCS / rate / HIPPS code</th><th>45 Serv. date</th><th>46 Serv. units</th><th>47 Total charges</th><th>48 Non-covered</th><th>49</th></tr>
  ${lines.map((l) => `<tr><td class="v">${l ? esc(l.revenue_code) : ""}</td><td class="v">${l ? REV_DESC[l.revenue_code] ?? "" : ""}</td><td class="v">${l ? `${esc(l.cpt)} ${l.modifiers.map(esc).join(" ")}` : ""}</td><td class="v">${l ? mdy(l.dos_from) : ""}</td><td class="v">${l ? l.units : ""}</td><td class="v">${l ? money(l.charge) : ""}</td><td></td><td></td></tr>`).join("")}
  <tr><td class="v">0001</td><td class="v">TOTAL</td><td></td><td></td><td></td><td class="v">${blank ? "" : money(ci.total_charge)}</td><td></td><td></td></tr></table>
  <div class="row">${box(50, "Payer name", esc(c.payer.name), 2)}${box(51, "Health plan ID", esc(c.payer.payer_id))}${box(52, "Rel. info", blank ? "" : "Y", 0.4)}${box(53, "Asg. ben.", blank ? "" : "Y", 0.4)}${box(54, "Prior payments", "")}${box(56, "NPI", esc(bp.npi))}</div>
  <div class="row">${box(58, "Insured's name", esc(nm(s.last, s.first)), 1.5)}${box(59, "P. rel", blank ? "" : s.relationship === "self" ? "18" : "19", 0.4)}${box(60, "Insured's unique ID", esc(s.member_id), 1.4)}${box(61, "Group name", "")}${box(62, "Insurance group no.", esc(s.group_number))}${box(63, "Treatment auth. codes", "")}</div>
  <div class="row">${box(66, "Dx ver.", blank ? "" : "0", 0.3)}${box(67, "Principal dx · 67A-Q other dx", esc(ci.diagnoses.join("  ")), 2)}${box(69, "Admit dx", "", 0.6)}${box(70, "Patient reason dx", esc(ci.reason_for_visit_dx), 0.8)}${box(72, "ECI", "", 0.5)}${box(74, "Principal procedure", "", 0.8)}</div>
  <div class="row">${box(76, "Attending NPI · QUAL · last · first", blank ? "" : `${esc(ap.npi)} · ZZ ${esc(ap.taxonomy)} · ${esc(ap.last).toUpperCase()} · ${esc(ap.first).toUpperCase()}`, 2)}${box("77-79", "Operating / other", "")}${box(80, "Remarks", blank ? "" : "TEST CLAIM - SYNTHETIC")}${box(81, "CC a B3", esc(bp.taxonomy))}</div>
  </div>`;
}

const page = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>${body}</body></html>`;

// ---------- X12 837 (test indicator T) ----------
const d8 = (iso) => iso.replaceAll("-", "");
function x12(c, ctrl) {
  const inst = c.transaction === "837I";
  const ci = c.claim_info, s = c.subscriber, p = c.patient, bp = c.billing_provider, prov = inst ? c.attending_provider : c.rendering_provider;
  const seg = [];
  const add = (...e) => seg.push(e.join("*"));
  add("ST", "837", pad4(ctrl), inst ? "005010X223A2" : "005010X222A1");
  add("BHT", "0019", "00", c.claim_id, d8(c.submitted_date), "1200", "CH");
  add("NM1", "41", "2", "SYNTHETIC TEST SUBMITTER", "", "", "", "", "46", "TESTSUB01");
  add("PER", "IC", "TEST CONTACT", "TE", "4805550100");
  add("NM1", "40", "2", "TEST RECEIVER", "", "", "", "", "46", "TESTRCV01");
  add("HL", "1", "", "20", "1");
  add("PRV", "BI", "PXC", bp.taxonomy);
  add("NM1", "85", "2", bp.name.toUpperCase(), "", "", "", "", "XX", bp.npi);
  add("N3", bp.address.line1.toUpperCase()); add("N4", bp.address.city.toUpperCase(), bp.address.state, bp.address.zip);
  add("REF", "EI", bp.tax_id);
  const self = s.relationship === "self";
  add("HL", "2", "1", "22", self ? "0" : "1");
  const fin = { medicare: "MB", medicare_advantage: "16", medicaid: "MC", commercial: "CI" }[c.payer.type] ?? "CI";
  add("SBR", "P", self ? "18" : "", s.group_number, "", "", "", "", "", fin);
  add("NM1", "IL", "1", s.last.toUpperCase(), s.first.toUpperCase(), "", "", "", "MI", s.member_id);
  if (self) { add("N3", p.address.line1.toUpperCase()); add("N4", p.address.city.toUpperCase(), p.address.state, p.address.zip); add("DMG", "D8", d8(p.dob), p.sex); }
  add("NM1", "PR", "2", c.payer.name.toUpperCase(), "", "", "", "", "PI", c.payer.payer_id);
  if (!self) {
    add("HL", "3", "2", "23", "0"); add("PAT", "19");
    add("NM1", "QC", "1", p.last.toUpperCase(), p.first.toUpperCase());
    add("N3", p.address.line1.toUpperCase()); add("N4", p.address.city.toUpperCase(), p.address.state, p.address.zip); add("DMG", "D8", d8(p.dob), p.sex);
  }
  const fac = inst ? `${ci.type_of_bill.slice(1, 3)}:A:${ci.type_of_bill.slice(3)}` : `${ci.place_of_service}:B:1`;
  add("CLM", p.account_number, ci.total_charge.toFixed(2), "", "", fac, ...(inst ? ["", "A", "Y", "Y"] : ["Y", "A", "Y", "Y"]));
  if (inst) { add("DTP", "434", "RD8", `${d8(ci.statement_from)}-${d8(ci.statement_to)}`); add("CL1", "", "", ci.patient_status); }
  else add("DTP", "431", "D8", d8(ci.onset_date));
  add("REF", "D9", c.claim_id);
  add("NTE", "ADD", "TEST CLAIM SYNTHETIC DATA DO NOT ADJUDICATE");
  const dxs = ci.diagnoses.map((d) => d.replace(".", ""));
  if (inst) { add("HI", `ABK:${dxs[0]}`); if (ci.reason_for_visit_dx) add("HI", `APR:${ci.reason_for_visit_dx}`); if (dxs.length > 1) add("HI", ...dxs.slice(1).map((d) => `ABF:${d}`)); }
  else add("HI", `ABK:${dxs[0]}`, ...dxs.slice(1).map((d) => `ABF:${d}`));
  add("NM1", inst ? "71" : "82", "1", prov.last.toUpperCase(), prov.first.toUpperCase(), "", "", "", "XX", prov.npi);
  add("PRV", inst ? "AT" : "PE", "PXC", prov.taxonomy);
  c.lines.forEach((l, i) => {
    add("LX", String(i + 1));
    const proc = ["HC", l.cpt, ...l.modifiers].join(":");
    if (inst) add("SV2", l.revenue_code, l.cpt ? proc : "", l.charge.toFixed(2), "UN", String(l.units));
    else add("SV1", proc, l.charge.toFixed(2), "UN", String(l.units), "", "", l.dx_pointers.map((x) => "ABCDEFGHIJKL".indexOf(x) + 1).filter((n) => n > 0).join(":"));
    add("DTP", "472", "D8", d8(l.dos_from));
    if (l.ndc) { add("LIN", "", "N4", l.ndc.replace(/-/g, "")); add("CTP", "", "", "", String(l.units), "UN"); } // 2410 drug identification
  });
  add("SE", String(seg.length + 1), pad4(ctrl));
  return seg;
}
const pad4 = (n) => String(n).padStart(4, "0");
function envelope(claims, kind) {
  const isa = ["ISA", "00", "          ", "00", "          ", "ZZ", "TESTSUB01      ", "ZZ", "TESTRCV01      ", "261211", "1200", "^", "00501", "000000001", "0", "T", ":"].join("*");
  const gs = ["GS", "HC", "TESTSUB01", "TESTRCV01", "20261211", "1200", "1", "X", kind === "837I" ? "005010X223A2" : "005010X222A1"].join("*");
  const sets = claims.map((c, i) => x12(c, i + 1).join("~\n"));
  return [isa, gs, ...sets, ["GE", String(claims.length), "1"].join("*"), ["IEA", "1", "000000001"].join("*")].join("~\n") + "~\n";
}

// ---------- write ----------
const pickIds = process.argv.slice(2).filter((a, i, all) => !a.startsWith("--") && all[i - 1] !== "--per-claim");
const byId = Object.fromEntries(data.claims.map((c) => [c.claim_id, c]));
const proSample = byId[pickIds[0]] ?? data.claims.find((c) => c.form === "CMS-1500" && c.lines.length >= 4 && !c.expected.seeded_errors.length);
const instSample = byId[pickIds[1]] ?? data.claims.find((c) => c.form === "UB-04" && c.lines.length >= 3 && !c.expected.seeded_errors.length);
writeFileSync(new URL("cms1500-template-2026-12-11.html", TPL), page("CMS-1500 template", cms1500(null)));
writeFileSync(new URL("ub04-template-2026-12-11.html", TPL), page("UB-04 template", ub04(null)));
writeFileSync(new URL(`cms1500-sample-${proSample.claim_id}.html`, TPL), page(proSample.claim_id, cms1500(proSample)));
writeFileSync(new URL(`ub04-sample-${instSample.claim_id}.html`, TPL), page(instSample.claim_id, ub04(instSample)));
const pro = data.claims.filter((c) => c.transaction === "837P"), inst = data.claims.filter((c) => c.transaction === "837I");
writeFileSync(new URL("837p-test-2026-12-11.txt", X12), envelope(pro, "837P"));
writeFileSync(new URL("837i-test-2026-12-11.txt", X12), envelope(inst, "837I"));
writeFileSync(new URL("837p-sample-2026-12-11.html", TPL), page("837P sample", `<div class="wm" style="position:fixed">TEST FILE · ISA15 = T</div><pre style="font-size:13px;margin:20px">${esc(envelope([proSample], "837P"))}</pre>`));
// --per-claim DIR: also write one interchange per claim (for validating claim by claim).
const per = process.argv.indexOf("--per-claim");
if (per > 0) {
  const dir = process.argv[per + 1];
  mkdirSync(dir, { recursive: true });
  for (const c of data.claims) writeFileSync(`${dir}/${c.claim_id}.txt`, envelope([c], c.transaction));
}
console.log(`templates: CMS-1500 + UB-04 blank, samples ${proSample.claim_id} and ${instSample.claim_id}; 837P claims ${pro.length}, 837I claims ${inst.length}`);
