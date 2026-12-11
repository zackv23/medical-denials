// Pre-submission claim check (urgent care / primary care office visits).
// Compares the billed codes with what the visit note supports, before the claim goes out:
//   1. E/M level: 2021+ office-visit rules (level = medical decision making, or total time if higher).
//   2. Missed add-ons: tests, injections, treatments and procedures documented in the note but not billed.
//   3. Modifier 25: E/M billed with a same-day procedure but without -25.
// Rules-based and explainable: every flag quotes the note text it relies on.
// Output is a suggestion for a certified coder or the clinician to confirm. It never changes a claim.
// No external calls and no storage: safe to run on de-identified or sample data.

export type Setting = "urgent_care" | "primary_care";
export type MdmLevel = "straightforward" | "low" | "moderate" | "high";

export interface Visit {
  visit_id: string;
  setting?: Setting;
  patient_type: "new" | "established";
  billed: string[]; // CPT/HCPCS codes as billed, modifiers allowed: "99213", "99214-25", "J1885"
  note: string; // the provider's visit note (free text or dictation output)
  minutes?: number; // total provider time on the date of service, if documented
  diagnoses?: string[]; // ICD-10-CM codes on the claim, if known ("J02.0" or "J020"); sharpens the problems element
}

export interface Flag {
  type: "under_coded" | "over_coded" | "missed_addon" | "missing_modifier";
  code: string;
  message: string;
  evidence: string[];
}

export interface VisitResult {
  visit_id: string;
  billed_em: string | null;
  supported_em: string | null;
  mdm: { problems: MdmLevel; data: MdmLevel; risk: MdmLevel; level: MdmLevel };
  time_supports: string | null;
  flags: Flag[];
}

const EM = {
  new: { straightforward: "99202", low: "99203", moderate: "99204", high: "99205" },
  established: { straightforward: "99212", low: "99213", moderate: "99214", high: "99215" },
} as const;
// Minimum total minutes for each level (CPT 2021+ office visit time thresholds).
const TIME = {
  new: [["99205", 60], ["99204", 45], ["99203", 30], ["99202", 15]],
  established: [["99215", 40], ["99214", 30], ["99213", 20], ["99212", 10]],
} as const;
const EM_CODES = new Set(["99202", "99203", "99204", "99205", "99211", "99212", "99213", "99214", "99215"]);
const RANK: Record<MdmLevel, number> = { straightforward: 0, low: 1, moderate: 2, high: 3 };
const LEVELS: MdmLevel[] = ["straightforward", "low", "moderate", "high"];
const emRank = (code: string) => Number(code.slice(-1)); // 99213 -> 3

// ---------- note parsing ----------
const sentences = (note: string) =>
  note.replace(/\r/g, "").split(/(?<=[.;!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);

// Words that mean the thing was NOT done (a test that came back negative still counts as done).
const NOT_DONE = /\b(not (done|performed|given|obtained|ordered)|declined|deferred|refused|unable to (obtain|perform)|cancel+ed|will consider|consider(ing)?|if (worse|no improvement|symptoms persist)|return (if|for)|recommend(ed)? (follow|f\/u))\b/i;

function find(sents: string[], re: RegExp, { allowNotDone = false } = {}) {
  return sents.filter((s) => re.test(s) && (allowNotDone || !NOT_DONE.test(s)));
}

// ---------- MDM: problems ----------
// AMA 2021 definitions. Fever, body aches or fatigue in a minor illness treated to ease symptoms is an
// acute uncomplicated illness (low), not an "acute illness with systemic symptoms" (moderate).
// Moderate needs a condition with high morbidity risk without treatment (pneumonia, pyelonephritis,
// dehydration, cellulitis with fever), a chronic illness that is flaring, 2+ chronic illnesses,
// an acute complicated injury (fracture), or an undiagnosed new problem with uncertain prognosis.
const NEG = /\b(no|not|denies|denied|without|negative for|absent|rule out|r\/o)\b[^.;]*$/i;
// Sentences where the keyword appears and is not negated just before it ("no fracture", "no respiratory distress").
function mentioned(sents: string[], re: RegExp) {
  return sents.filter((s) => {
    const m = re.exec(s);
    return m && !NEG.test(s.slice(Math.max(0, m.index - 40), m.index)) && !NOT_DONE.test(s);
  });
}
const dxNorm = (d: string) => d.toUpperCase().replace(/[^A-Z0-9]/g, "");
const DX = {
  threat: /^(I2[12]|I26|I46|I6[0-4]|R57|A4[01]|J96|R65)/,
  exacerbation: /^(J45\d[12]|J44[01]|E1[013]6[45]|I16)/, // asthma with exacerbation/status, COPD exacerbation, diabetes with hyper/hypoglycemia, hypertensive crisis
  systemic: /^(J1[2-8]|N10|E86|A0[89]|A4[01])/, // pneumonia, pyelonephritis, dehydration, infectious diarrhea
  feverMatters: /^(L0[23]|N39|N30)/, // cellulitis, abscess, UTI: moderate only with fever or chills
  fracture: /^S\d2/,
  chronic: /^(I1[0-5]|I25|I48|I50|E0[0-7]|E1[013]|E66|E78|J4[45]|J30|M1[5-9]|N18|F3[23]|F41|K21|G43|G47|E03|D50)/,
  minor: /^(J00|B07|H612|L22|W57)/, // self-limited or minor problems
};
function problemsLevel(note: string, sents: string[], dx: string[] = []) {
  const codes = dx.map(dxNorm);
  const assessment = (note.match(/(?:assessment(?:\s*\/\s*plan)?|impression|diagnos[ie]s|a\/p)\s*[:\-]\s*([\s\S]*?)(?=\n\s*plan\s*[:\-]|$)/i)?.[1] ?? "")
    .split(/\n|;|\d+[.)]\s/).map((s) => s.trim().replace(/\.$/, "")).filter((s) => s.length > 2);
  const problemCount = Math.max(assessment.length, codes.length, 1);

  const high = mentioned(sents, /\b(sepsis|threat to life|acute (mi|myocardial)|acute coronary|stemi|nstemi|stroke|pulmonary embol|severe exacerbation|respiratory distress|status asthmaticus)\b/i);
  if (high.length || codes.some((c) => DX.threat.test(c))) return { level: "high" as MdmLevel, ev: high.slice(0, 2) };

  const ev: string[] = [];
  const fever = mentioned(sents, /\b(fever|febrile|chills|rigors)\b/i);
  const systemic = mentioned(sents, /\b(pneumonia|pyelonephritis|dehydrat\w*|sepsis)\b/i);
  const skin = mentioned(sents, /\b(cellulitis|abscess|uti|urinary tract infection|cystitis)\b/i);
  const complicatedInjury = mentioned(sents, /\b(fracture|dislocation|tendon (laceration|rupture)|neurovascular compromise)\b/i);
  const chronicFlare = mentioned(sents, /\b(exacerbation|flare|uncontrolled|worsening (asthma|copd|diabetes|hypertension))\b/i);
  const chronicNote = find(sents, /\b(hypertension|diabetes|asthma|copd|hypothyroid\w*|hyperlipid\w*|ckd|depression|anxiety|gerd|migraine)\b/i).filter((s) => assessment.some((a) => s.includes(a) || a.includes(s)));
  const chronicDx = new Set(codes.filter((c) => DX.chronic.test(c)).map((c) => c.slice(0, 3)));
  const chronicCount = Math.max(chronicDx.size, new Set(assessment.filter((a) => /\b(hypertension|diabetes|asthma|copd|hypothyroid|hyperlipid|ckd|depression|anxiety|gerd|migraine)/i.test(a))).size, chronicNote.length ? 1 : 0);

  const sysDx = codes.some((c) => DX.systemic.test(c)) || systemic.length > 0;
  const skinFever = (codes.some((c) => DX.feverMatters.test(c)) || skin.length > 0) && fever.length > 0;
  const fracture = codes.some((c) => DX.fracture.test(c)) || complicatedInjury.length > 0;
  const flare = codes.some((c) => DX.exacerbation.test(c)) || chronicFlare.length > 0;
  if (sysDx) ev.push(...(systemic.length ? systemic : fever).slice(0, 1));
  if (skinFever) ev.push(fever[0]);
  if (fracture) ev.push(...complicatedInjury.slice(0, 1));
  if (flare) ev.push(...chronicFlare.slice(0, 1));
  if (sysDx || skinFever || fracture || flare || chronicCount >= 2 || problemCount >= 3)
    return { level: "moderate" as MdmLevel, ev: ev.filter(Boolean).length ? ev.filter(Boolean) : [`${Math.max(problemCount, chronicCount)} problems addressed`] };

  const allMinor = codes.length > 0 && codes.every((c) => DX.minor.test(c));
  const minorNote = !codes.length && find(sents, /\b(common cold|self[- ]limited|insect bite|minor)\b/i).length > 0;
  if (problemCount >= 2 || chronicCount === 1 || (codes.length && !allMinor) || (!codes.length && !minorNote && assessment.length > 0))
    return { level: "low" as MdmLevel, ev: assessment.slice(0, 2) };
  return { level: "straightforward" as MdmLevel, ev: assessment.slice(0, 1) };
}

// ---------- MDM: data ----------
// Each unique test ordered or reviewed counts once (AMA), so each send-out lab is its own item.
const TESTS: [string, RegExp][] = [
  ["strep test", /\b(rapid strep|strep (test|swab|screen))\b/i],
  ["flu test", /\b(rapid flu|influenza (test|swab|a\/b)|flu (test|swab))\b/i],
  ["COVID test", /\b(covid|sars-cov-2)\b.*\b(test|antigen|swab|pcr)\b|\b(test|antigen|swab|pcr)\b.*\b(covid|sars-cov-2)\b/i],
  ["urinalysis", /\b(urinalysis|ua dip|urine dip|dipstick|\bua\b)/i],
  ["glucose", /\b(fingerstick|point of care glucose|poc glucose|glucometer|accucheck|accu-chek)\b/i],
  ["EKG", /\b(ekg|ecg|electrocardiogram)\b/i],
  ["x-ray", /\b(x-?ray|radiograph|xr|cxr)\b/i],
  ["mono test", /\b(monospot|mono test)\b/i],
  ["CBC", /\bcbc\b/i],
  ["BMP", /\bbmp\b/i],
  ["CMP", /\bcmp\b/i],
  ["lipid panel", /\blipid panel\b/i],
  ["A1c", /\b(hb)?a1c\b/i],
  ["TSH", /\btsh\b/i],
  ["urine culture", /\burine\b.*\bculture\b|\bculture\b.*\burine\b/i],
  ["throat culture", /\bthroat culture\b/i],
  ["blood culture", /\bblood cultures?\b/i],
];

function dataLevel(sents: string[], billedBase: string[] = []) {
  const items: string[] = [];
  const ev: string[] = [];
  for (const [name, re] of TESTS) {
    const hit = find(sents, re);
    if (hit.length) { items.push(name); ev.push(hit[0]); }
  }
  const external = find(sents, /\b(reviewed (outside|prior|external|er|ed|hospital|specialist) (records|notes|labs)|records from)\b/i);
  if (external.length) { items.push("external records"); ev.push(external[0]); }
  const historian = find(sents, /\b(history (obtained|provided|given) (from|by)|per (mother|mom|father|dad|parent|caregiver|spouse|ems)|(mother|mom|father|dad|parent|caregiver) (reports|states))\b/i);
  if (historian.length) { items.push("independent historian"); ev.push(historian[0]); }
  // Independent interpretation counts only for a study this provider does not bill (AMA).
  // A study billed here, or documented as done here (a billable add-on), is not "independent".
  const billsStudy = billedBase.some((c) => /^7\d{4}$/.test(c) || ["93000", "93010"].includes(c))
    || ADDONS.some((a) => (/^7\d{4}$/.test(a.code) || a.code === "93000") && find(sents, a.re).length > 0);
  const interp = billsStudy ? [] : find(sents, /\b(my (own )?(read|interpretation)|i (personally )?(reviewed|interpreted) the (x-?ray|images|ekg|ecg|film)|independent(ly)? interpret)/i);
  const discuss = find(sents, /\b(discussed (with|case with) (dr|radiolog|cardiolog|orthoped|on-call|specialist))/i);
  if (interp.length) ev.push(interp[0]);
  if (discuss.length) ev.push(discuss[0]);
  // Moderate: 3 items from tests/records/historian, OR independent interpretation, OR discussion with an external physician.
  if (items.length >= 3 || interp.length || discuss.length) return { level: "moderate" as MdmLevel, items, ev };
  // Low: 2 items, or an independent historian.
  if (items.length >= 2 || items.includes("independent historian")) return { level: "low" as MdmLevel, items, ev };
  return { level: "straightforward" as MdmLevel, items, ev };
}

// ---------- MDM: risk ----------
const RX = /\b(prescrib\w*|prescription|rx\b|e-?prescribed|sent to pharmacy|refill(ed|s)?|start(ed)? (on )?(amoxicillin|augmentin|azithromycin|cephalexin|keflex|doxycycline|nitrofurantoin|macrobid|bactrim|prednisone|tamiflu|oseltamivir|albuterol|ondansetron|zofran|fluticasone|cefdinir|ciprofloxacin|metformin|lisinopril)|(amoxicillin|augmentin|azithromycin|cephalexin|keflex|doxycycline|nitrofurantoin|macrobid|bactrim|prednisone|tamiflu|oseltamivir|ondansetron|zofran|cefdinir|ciprofloxacin|metformin|lisinopril|atorvastatin|levothyroxine)\b.*\b(mg|mcg|bid|tid|daily|x ?\d+ ?days?))/i;
// A prescription drug given in clinic (IM/IV) is prescription drug management too.
const RX_GIVEN = /\b(toradol|ketorolac|rocephin|ceftriaxone|decadron|dexamethasone|solu-?medrol|methylprednisolone|kenalog|depo-?medrol|phenergan|promethazine)\b.*\b(im|iv|given|administered)\b/i;
function riskLevel(sents: string[]) {
  const high = find(sents, /\b(sent to (the )?(er|ed|emergency)|transfer(red)? to (the )?(er|ed|hospital)|admit|hospitaliz|decision (regarding|re) hospitalization|call(ed)? 911)\b/i);
  if (high.length) return { level: "high" as MdmLevel, ev: high.slice(0, 1) };
  const rx = [...find(sents, RX), ...find(sents, RX_GIVEN)];
  if (rx.length) return { level: "moderate" as MdmLevel, ev: rx.slice(0, 1) };
  const otc = find(sents, /\b(otc|over the counter|ibuprofen|acetaminophen|tylenol|motrin|advil|fluids|rest|supportive care|saline|hydrocortisone|antihistamine)\b/i);
  if (otc.length) return { level: "low" as MdmLevel, ev: otc.slice(0, 1) };
  return { level: "straightforward" as MdmLevel, ev: [] };
}

// Two of three elements: the level is the middle value of the three.
function mdmLevel(p: MdmLevel, d: MdmLevel, r: MdmLevel): MdmLevel {
  const sorted = [p, d, r].map((x) => RANK[x]).sort((a, b) => a - b);
  return LEVELS[sorted[1]];
}

// ---------- add-ons ----------
type AddOn = { code: string; label: string; re: RegExp; alt?: string[]; procedure?: boolean; choose?: (hit: string[], note: string) => string };
const T = (name: string) => TESTS.find(([n]) => n === name)![1];
// X-ray code by the number of views documented ("2 views" -> the 2-view code).
const views = (one: string, two: string, three: string) => (hit: string[]) => {
  const n = Number(hit.join(" ").match(/(\d)\+?\s*views?/i)?.[1] ?? (/\bpa and lateral\b/i.test(hit.join(" ")) ? 2 : NaN));
  return n >= 3 ? three : n === 2 ? two : n === 1 ? one : three;
};
// Simple repair code by total length repaired (scalp/neck/trunk/extremities 12001-12007).
function repairCode(hit: string[], note: string) {
  const cm = Number((hit.join(" ").match(/(\d+(?:\.\d+)?)\s*cm/) ?? note.match(/(\d+(?:\.\d+)?)\s*cm\b[^.\n]*lacerat|lacerat[^.\n]*?(\d+(?:\.\d+)?)\s*cm/))?.slice(1).find(Boolean) ?? NaN);
  if (!(cm > 0)) return "12001";
  return cm <= 2.5 ? "12001" : cm <= 7.5 ? "12002" : cm <= 12.5 ? "12004" : cm <= 20 ? "12005" : cm <= 30 ? "12006" : "12007";
}
const ADDONS: AddOn[] = [
  { code: "87880", label: "rapid strep test (add QW if CLIA-waived)", re: T("strep test") },
  { code: "87804", label: "rapid flu test (often x2: flu A and flu B)", re: T("flu test"), alt: ["87502"] },
  { code: "87811", label: "COVID antigen test", re: T("COVID test"), alt: ["87426", "87635"] },
  { code: "81002", label: "urinalysis dipstick", re: T("urinalysis"), alt: ["81003", "81000", "81001"] },
  { code: "82962", label: "fingerstick glucose", re: T("glucose"), alt: ["82947"] },
  { code: "93000", label: "EKG with interpretation", re: T("EKG"), alt: ["93005", "93010"] },
  { code: "86308", label: "mono test", re: T("mono test") },
  { code: "83036", label: "point-of-care hemoglobin A1c (add QW if CLIA-waived)", re: /\b(point of care|poc|in[- ]office|in clinic)\b[^.]*\b(hb)?a1c\b|\b(hb)?a1c\b[^.]*\b(today|in clinic|poc|point of care)\b/i },
  { code: "90715", label: "Tdap vaccine product", re: /\b(tdap|adacel|boostrix)\b[^.]*\b(given|administered|vaccine)\b/i },
  { code: "90471", label: "vaccine administration (first vaccine)", re: /\b(tdap|adacel|boostrix|td vaccine|tetanus vaccine|flu (shot|vaccine)|influenza vaccine)\b[^.]*\b(given|administered)\b/i, alt: ["90460", "G0008"] },
  { code: "96372", label: "IM/subcutaneous injection administration", re: /\b(im|intramuscular|subq|subcutaneous)\b.*\b(given|administered|injection|inj)\b|\b(injection|inj)\b.*\b(given|administered)\b|\b(toradol|ketorolac|rocephin|ceftriaxone|decadron|dexamethasone|solu-?medrol|kenalog|depo-?medrol)\b.*\b(im|given|administered)\b/i, procedure: true },
  { code: "J1885", label: "ketorolac (Toradol) drug supply, per 15 mg", re: /\b(toradol|ketorolac)\b.*\b(im|given|administered|mg)\b/i },
  { code: "J0696", label: "ceftriaxone (Rocephin) drug supply, per 250 mg", re: /\b(rocephin|ceftriaxone)\b.*\b(im|given|administered|mg)\b/i },
  { code: "J1100", label: "dexamethasone (Decadron) drug supply, per 1 mg", re: /\b(decadron|dexamethasone)\b.*\b(im|given|administered|mg)\b/i },
  { code: "94640", label: "nebulizer treatment", re: /\b(neb(ulizer)?|duoneb|albuterol neb)\b.*\b(treatment|given|administered|tx)\b|\bbreathing treatment\b/i, procedure: true },
  { code: "73610", label: "ankle x-ray (code picked from the views documented)", choose: views("73600", "73600", "73610"), re: /\bankle\b.*\b(x-?ray|xr|radiograph)|\b(x-?ray|xr|radiograph)\b.*\bankle\b/i, alt: ["73600"] },
  { code: "73110", label: "wrist x-ray (code picked from the views documented)", choose: views("73100", "73100", "73110"), re: /\bwrist\b.*\b(x-?ray|xr|radiograph)|\b(x-?ray|xr|radiograph)\b.*\bwrist\b/i, alt: ["73100"] },
  { code: "71046", label: "chest x-ray (code picked from the views documented)", choose: (h) => views("71045", "71046", "71047")(h).replace("71047", /\b[3-9]\s*views?\b/i.test(h.join(" ")) ? "71047" : "71046"), re: /\bchest\b.*\b(x-?ray|xr|radiograph|cxr)|\bcxr\b/i, alt: ["71045"] },
  { code: "29125", label: "short arm splint", re: /\b(short arm|forearm|wrist|volar)\b.*\bsplint/i, alt: ["29105", "29126"], procedure: true },
  { code: "29515", label: "short leg splint", re: /\b(short leg|ankle|posterior leg)\b.*\bsplint/i, alt: ["29505"], procedure: true },
  { code: "12001", label: "simple laceration repair (code picked from the documented length; confirm site)", choose: repairCode, re: /\b(laceration)\b.*\b(repair|sutur|closed|steri|dermabond|staple)|\b(sutured|sutures placed)\b/i, alt: ["12002", "12004", "12011", "12013", "12031", "12032", "12051"], procedure: true },
  { code: "10060", label: "abscess incision and drainage", re: /\b(i&d|i ?& ?d|incision and drainage)\b/i, procedure: true },
];

const base = (c: string) => c.toUpperCase().split(/[-\s]/)[0];
const hasMod = (c: string, m: string) => c.toUpperCase().split(/[-\s]/).slice(1).includes(m);

export function precheckVisit(v: Visit): VisitResult {
  const sents = sentences(v.note);
  const billedBase = v.billed.map(base);
  const flags: Flag[] = [];

  const p = problemsLevel(v.note, sents, v.diagnoses), d = dataLevel(sents, billedBase), r = riskLevel(sents);
  const level = mdmLevel(p.level, d.level, r.level);
  const mdmCode: string = EM[v.patient_type][level];

  let timeCode: string | null = null;
  if (v.minutes) for (const [code, min] of TIME[v.patient_type]) if (v.minutes >= min) { timeCode = code; break; }
  const supported = timeCode && emRank(timeCode) > emRank(mdmCode) ? timeCode : mdmCode;

  const billedEm = v.billed.find((c) => EM_CODES.has(base(c))) ?? null;
  if (billedEm) {
    const b = base(billedEm);
    const why = [
      `problems: ${p.level}`, `data: ${d.level}${d.items.length ? ` (${d.items.join(", ")})` : ""}`, `risk: ${r.level}`,
      ...(timeCode ? [`time: ${v.minutes} min supports ${timeCode}`] : []),
    ];
    const evidence = [...p.ev, ...d.ev, ...r.ev].slice(0, 4);
    if (emRank(b) < emRank(supported))
      flags.push({ type: "under_coded", code: supported, message: `Billed ${b}; the note supports ${supported} (${why.join("; ")}).`, evidence });
    else if (emRank(b) > emRank(supported))
      flags.push({ type: "over_coded", code: supported, message: `Billed ${b}; the note only supports ${supported} (${why.join("; ")}). Add the missing documentation or lower the level.`, evidence });
  }

  let procedureFound = false;
  for (const a of ADDONS) {
    const hit = find(sents, a.re);
    if (!hit.length) continue;
    const billedAlready = [a.code, ...(a.alt ?? [])].some((c) => billedBase.includes(c));
    if (a.procedure) procedureFound = true;
    const code = a.choose ? a.choose(hit, v.note) : a.code;
    if (!billedAlready) flags.push({ type: "missed_addon", code, message: `Documented but not billed: ${a.label}${code !== a.code ? ` (${code})` : ""}.`, evidence: hit.slice(0, 1) });
  }
  if (!procedureFound) procedureFound = billedBase.some((c) => ADDONS.some((a) => a.procedure && (a.code === c || a.alt?.includes(c))));

  if (billedEm && procedureFound && !hasMod(billedEm, "25"))
    flags.push({ type: "missing_modifier", code: `${base(billedEm)}-25`, message: "E/M billed with a same-day procedure: add modifier 25 if the visit was a separate, significant evaluation.", evidence: [] });

  return {
    visit_id: v.visit_id,
    billed_em: billedEm ? base(billedEm) : null,
    supported_em: supported,
    mdm: { problems: p.level, data: d.level, risk: r.level, level },
    time_supports: timeCode,
    flags,
  };
}

export function precheckBatch(visits: Visit[]) {
  const results = visits.map(precheckVisit);
  const count = (t: Flag["type"]) => results.reduce((n, r) => n + r.flags.filter((f) => f.type === t).length, 0);
  return {
    visits: results.length,
    visits_flagged: results.filter((r) => r.flags.length).length,
    under_coded: count("under_coded"),
    over_coded: count("over_coded"),
    missed_addons: count("missed_addon"),
    missing_modifiers: count("missing_modifier"),
    results,
    disclaimer: "Suggestions only. A certified coder or the treating clinician must confirm each change against the full record before a claim is changed.",
  };
}
