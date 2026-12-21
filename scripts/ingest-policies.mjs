#!/usr/bin/env node
// Ingest public payer medical policies (CMS MCD NCDs or built-in public Medicare summaries)
// into DenialOps via POST /api/policies.
//
// Usage:
//   node scripts/ingest-policies.mjs --seed --dry-run
//   node scripts/ingest-policies.mjs --seed --url http://localhost:8787 --cookie "session=..."
//   node scripts/ingest-policies.mjs --cms-ncd --limit 10 --dry-run

const SEED_POLICIES = [
  {
    payer_name: "Medicare",
    payer_id: "CMS",
    policy_type: "NCD",
    policy_number: "190.21",
    title: "Glycated Hemoglobin / Glycated Protein (HbA1c)",
    effective_date: "2002-11-25",
    source_url: "https://www.cms.gov/medicare-coverage-database/view/ncd.aspx?ncdid=100",
    cpt_codes: ["83036", "83037"],
    icd10_codes: ["E08", "E09", "E10", "E11", "E13", "O24", "R73"],
    criteria: [
      "Documented diagnosis of diabetes mellitus or gestational diabetes",
      "Frequency generally every 3 months for stable patients; more frequent if therapy changed or uncontrolled",
      "Not covered for routine screening in asymptomatic patients without diabetes diagnosis",
    ],
    full_text: `# Indications and Limitations of Coverage
Glycated hemoglobin (HbA1c, CPT 83036/83037) is covered for the management of patients with established diabetes mellitus to assess long-term glycemic control.

# Frequency Guidelines
Testing every 3 months is generally reasonable for patients whose therapy has changed or who are not meeting glycemic goals. Testing every 6 months is typical for stable patients. More frequent testing requires chart documentation of clinical necessity (e.g., pregnancy, insulin adjustment, severe hypoglycemia).

# Non-Covered Indications
Routine screening of asymptomatic individuals without a covered diabetes or hyperglycemia diagnosis is not covered under NCD 190.21.`,
  },
  {
    payer_name: "Medicare",
    payer_id: "CMS",
    policy_type: "NCD",
    policy_number: "190.12",
    title: "Urine Culture, Bacterial",
    effective_date: "2002-11-25",
    source_url: "https://www.cms.gov/medicare-coverage-database/view/ncd.aspx?ncdid=47",
    cpt_codes: ["87086", "87088", "81002", "81003"],
    icd10_codes: ["N30", "N39.0", "N10", "R30", "R31", "R35"],
    criteria: [
      "Clinical signs or symptoms of urinary tract infection (dysuria, frequency, urgency, suprapubic pain, fever)",
      "Abnormal urinalysis findings (pyuria, bacteriuria, positive leukocyte esterase or nitrites)",
      "Follow-up after complicated UTI or screening in pregnancy",
    ],
    full_text: `# Indications and Limitations of Coverage
Bacterial urine culture and urinalysis are covered when the patient presents with signs or symptoms of urinary tract infection, abnormal urinalysis, unexplained fever, or pregnancy screening.

# Documentation Requirements
Clinical notes must document specific urinary symptoms, abnormal dipstick/microscopy results, or high-risk status (e.g., indwelling catheter, pregnancy, urologic procedure).`,
  },
  {
    payer_name: "Medicare",
    payer_id: "CMS",
    policy_type: "LCD",
    policy_number: "L33627",
    title: "Electrocardiogram (EKG / ECG) Medical Necessity",
    effective_date: "2020-01-01",
    source_url: "https://www.cms.gov/medicare-coverage-database/",
    cpt_codes: ["93000", "93005", "93010"],
    icd10_codes: ["R07", "R00", "R06.0", "R55", "R42", "I10", "I25", "I48", "I50"],
    criteria: [
      "Cardiac or cardiopulmonary symptoms (chest pain, palpitations, dyspnea, syncope, dizziness)",
      "Known cardiovascular disease, arrhythmia monitoring, or electrolyte abnormality",
      "Separate interpretation and report must be documented in the medical record for 93000/93010",
    ],
    full_text: `# Indications and Limitations of Coverage
A 12-lead electrocardiogram (CPT 93000) is medically necessary for evaluating chest pain, palpitations, syncope, dyspnea, known coronary artery disease, heart failure, or medication effects affecting cardiac conduction.

# Documentation Requirements
The medical record must contain a complete, dated, and signed written interpretation and report—not merely a brief mention like 'EKG normal' inside the HPI.`,
  },
];

async function fetchCmsNcds(limit) {
  const res = await fetch("https://api.coverage.cms.gov/v1/reports/national-coverage-ncd");
  if (!res.ok) throw new Error(`CMS API error: ${res.status}`);
  const json = await res.json();
  const rows = Array.isArray(json?.data) ? json.data : [];
  return rows.slice(0, limit).map((r) => ({
    payer_name: "Medicare",
    payer_id: "CMS",
    policy_type: "NCD",
    policy_number: String(r.document_display_id ?? r.document_id ?? "UNKNOWN"),
    title: String(r.title ?? "Untitled NCD"),
    effective_date: r.effective_date ? String(r.effective_date).slice(0, 10) : undefined,
    source_url: r.document_id ? `https://www.cms.gov/medicare-coverage-database/view/ncd.aspx?ncdid=${r.document_id}` : undefined,
    cpt_codes: [],
    icd10_codes: [],
    criteria: [],
    full_text: `# ${r.title ?? "CMS NCD"}\nPolicy Number: ${r.document_display_id ?? r.document_id}\nEffective Date: ${r.effective_date ?? "N/A"}\nChapter/Section: ${r.chapter_section ?? "N/A"}`,
  }));
}

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const policies = [];
if (flag("--seed") || (!flag("--cms-ncd"))) policies.push(...SEED_POLICIES);
if (flag("--cms-ncd")) {
  const limit = Number(opt("--limit", "10"));
  policies.push(...(await fetchCmsNcds(limit)));
}

if (flag("--dry-run")) {
  console.log(JSON.stringify({ count: policies.length, policies }, null, 2));
  process.exit(0);
}

const baseUrl = opt("--url", "http://localhost:8787").replace(/\/$/, "");
const cookie = opt("--cookie", process.env.PROCLAIM_COOKIE ?? "");
if (!cookie) {
  console.error("Provide --cookie 'session=...' or set PROCLAIM_COOKIE (or pass --dry-run).");
  process.exit(1);
}

const res = await fetch(`${baseUrl}/api/policies`, {
  method: "POST",
  headers: { "content-type": "application/json", cookie },
  body: JSON.stringify({ policies }),
});
const out = await res.json();
if (!res.ok) {
  console.error("Failed:", res.status, out);
  process.exit(1);
}
console.log("Ingested policies:", JSON.stringify(out, null, 2));
