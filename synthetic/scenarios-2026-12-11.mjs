// Visit scenarios for synthetic test claims (urgent care / primary care office visits).
// Every scenario returns the clinical facts of one visit plus the "true" coding of it,
// worked out here from the AMA 2021 office E/M rules (not from the checker), so the
// checker can be scored against an answer key it did not write.
// All content is made up. Codes are real CPT/HCPCS/ICD-10-CM codes used as examples.

// ---------- billable in-office services ----------
// qw: CLIA-waived test that needs modifier QW for Medicare/Medicaid.
// proc: a procedure that makes a same-day E/M need modifier 25.
export const SERVICES = {
  strep: { code: "87880", qw: true, charge: 35, label: "rapid strep" },
  flu: { code: "87804", qw: true, units: 2, charge: 40, label: "rapid flu A/B" },
  covid: { code: "87811", qw: true, charge: 45, label: "COVID antigen" },
  ua: { code: "81002", charge: 15, label: "urine dipstick" },
  glucose: { code: "82962", charge: 12, label: "fingerstick glucose" },
  a1c: { code: "83036", qw: true, charge: 38, label: "POC A1c" },
  ekg: { code: "93000", charge: 65, label: "EKG" },
  mono: { code: "86308", qw: true, charge: 30, label: "monospot" },
  inj: { code: "96372", proc: true, charge: 40, label: "IM injection" },
  toradol: { code: "J1885", charge: 6, label: "ketorolac per 15 mg" },
  rocephin: { code: "J0696", charge: 12, label: "ceftriaxone per 250 mg" },
  decadron: { code: "J1100", charge: 2, label: "dexamethasone per 1 mg" },
  neb: { code: "94640", proc: true, charge: 55, label: "nebulizer treatment" },
  xrAnkle3: { code: "73610", charge: 120, label: "ankle x-ray 3 views" },
  xrAnkle2: { code: "73600", charge: 95, label: "ankle x-ray 2 views" },
  xrWrist3: { code: "73110", charge: 110, label: "wrist x-ray 3 views" },
  xrChest2: { code: "71046", charge: 110, label: "chest x-ray 2 views" },
  splintArm: { code: "29125", proc: true, charge: 95, label: "short arm splint" },
  splintLeg: { code: "29515", proc: true, charge: 105, label: "short leg splint" },
  lac1: { code: "12001", proc: true, charge: 210, label: "simple repair 2.5 cm or less" },
  lac2: { code: "12002", proc: true, charge: 260, label: "simple repair 2.6-7.5 cm" },
  id: { code: "10060", proc: true, charge: 240, label: "I&D abscess" },
  tdap: { code: "90715", charge: 70, label: "Tdap vaccine" },
  vaxAdmin: { code: "90471", charge: 30, label: "vaccine administration" },
};

export const EM_FEES = { "99202": 110, "99203": 175, "99204": 265, "99205": 340, "99211": 45, "99212": 95, "99213": 145, "99214": 210, "99215": 290 };

const pick = (r, a) => a[Math.floor(r() * a.length)];
const chance = (r, p) => r() < p;
const days = (r) => 1 + Math.floor(r() * 6);
const side = (r) => (chance(r, 0.5) ? "right" : "left");

// Prescription and OTC phrasing pools.
const RX = {
  amox: ["amoxicillin 500 mg BID x 10 days prescribed", "Rx amoxicillin 875 mg BID x 10 days sent to pharmacy", "e-prescribed amoxicillin 500 mg TID x 10 days"],
  amoxPeds: ["amoxicillin 400 mg/5 mL, 90 mg/kg/day divided BID x 10 days prescribed", "Rx amoxicillin suspension BID x 10 days sent to pharmacy"],
  pcn: ["penicillin VK 500 mg BID x 10 days prescribed", "Rx penicillin VK sent to pharmacy"],
  tamiflu: ["Tamiflu 75 mg BID x 5 days prescribed", "oseltamivir 75 mg BID x 5 days e-prescribed"],
  paxlovid: ["Paxlovid prescribed per renal dosing", "nirmatrelvir/ritonavir course e-prescribed"],
  nitro: ["nitrofurantoin 100 mg BID x 5 days prescribed", "Macrobid 100 mg BID x 5 days sent to pharmacy"],
  cipro: ["ciprofloxacin 500 mg BID x 7 days prescribed", "Rx ciprofloxacin 500 mg BID x 7 days sent to pharmacy"],
  pred: ["prednisone 40 mg daily x 5 days prescribed", "Rx prednisone 40 mg daily x 5 days sent to pharmacy"],
  bactrim: ["Bactrim DS 1 tab BID x 7 days prescribed", "Rx sulfamethoxazole-trimethoprim DS BID x 7 days sent to pharmacy"],
  keflex: ["cephalexin 500 mg QID x 7 days prescribed", "Rx Keflex 500 mg QID x 7 days sent to pharmacy"],
  flexeril: ["cyclobenzaprine 5 mg at bedtime x 7 days prescribed", "Rx cyclobenzaprine 10 mg QHS sent to pharmacy"],
  zofran: ["ondansetron 4 mg ODT q8h PRN prescribed", "Rx Zofran ODT 4 mg sent to pharmacy"],
  azithro: ["azithromycin 500 mg day 1 then 250 mg daily x 4 days prescribed", "Rx azithromycin Z-pak sent to pharmacy"],
  augmentin: ["Augmentin 875 mg BID x 7 days prescribed", "Rx amoxicillin-clavulanate 875 mg BID x 7 days sent to pharmacy"],
  benzo: ["benzonatate 100 mg TID PRN cough prescribed", "Rx benzonatate 200 mg TID sent to pharmacy"],
  drops: ["polymyxin B-trimethoprim eye drops prescribed", "Rx moxifloxacin eye drops sent to pharmacy"],
  refillsDm: ["metformin 1000 mg BID refilled x 90 days", "lisinopril 20 mg daily and metformin 500 mg BID refilled, prescriptions sent"],
  refillsLipid: ["atorvastatin 40 mg daily refilled", "levothyroxine 75 mcg daily refilled, prescription sent to pharmacy"],
};
const OTC = [
  "ibuprofen 600 mg q6h PRN and acetaminophen as needed",
  "Tylenol and Motrin alternating as needed for pain",
  "OTC acetaminophen PRN, fluids, rest",
  "supportive care with fluids, rest and OTC analgesics",
  "saline gargles and over the counter lozenges",
];
const HISTORIAN = ["History obtained from mother.", "History provided by father, patient is a poor historian due to age.", "Per mom, symptoms started at daycare.", "Caregiver reports the history, child is nonverbal about symptoms."];

// Each scenario: (r, ctx) => visit facts. ctx: { age, sex, peds }
// Returned: dx[], problem, noteParts, services[{key,units}], data{tests[], sendOuts[], external, historian, interp, discuss}, risk
export const SCENARIOS = [
  {
    id: "strep", weight: 8, settings: ["urgent_care", "primary_care"],
    build(r, c) {
      const fever = chance(r, 0.6);
      return {
        dx: ["J020"], problem: "low", // AMA: strep pharyngitis = acute uncomplicated illness, fever included
        cc: pick(r, [`sore throat x${days(r)} days`, `throat pain for ${days(r)} days`, `painful swallowing since ${pick(r, ["Monday", "yesterday", "the weekend"])}`]),
        hpi: [fever ? pick(r, ["Fever to 101.6 at home.", "Subjective fevers and chills.", "Tmax 102.1 last night."]) : "No fever at home.", pick(r, ["No cough.", "Denies cough or congestion.", "Sick contact at school."])],
        exam: pick(r, ["Exam: tonsillar exudate, tender anterior cervical nodes.", "Exam: erythematous posterior pharynx with exudate, uvula midline.", "Exam: 2+ tonsils with exudate, no trismus."]),
        services: [{ key: "strep", say: pick(r, ["Rapid strep positive.", "Rapid strep test POSITIVE.", "Strep swab done in clinic: positive."]) }],
        assess: pick(r, ["Strep pharyngitis", "Streptococcal pharyngitis", "Group A strep pharyngitis"]),
        risk: "moderate", plan: [c.peds ? pick(r, RX.amoxPeds) : pick(r, [...RX.amox, ...RX.pcn]), pick(r, OTC)],
      };
    },
  },
  {
    id: "viral_pharyngitis", weight: 4, settings: ["urgent_care", "primary_care"],
    build(r) {
      return {
        dx: ["J029"], problem: "low",
        cc: pick(r, ["sore throat", "scratchy throat and runny nose", "throat pain x2 days"]),
        hpi: [pick(r, ["Mild cough and congestion.", "Low grade temp at home.", "Roommate with similar symptoms."])],
        exam: pick(r, ["Exam: mild pharyngeal erythema, no exudate.", "Exam: posterior pharynx red, no tonsillar swelling."]),
        services: [{ key: "strep", say: pick(r, ["Rapid strep negative.", "Rapid strep test negative in clinic."]) }],
        assess: pick(r, ["Viral pharyngitis", "Acute pharyngitis, likely viral"]),
        risk: "low", plan: [pick(r, OTC)],
      };
    },
  },
  {
    id: "flu", weight: 6, settings: ["urgent_care", "primary_care"],
    build(r, c) {
      const rx = chance(r, 0.7);
      return {
        dx: [pick(r, ["J101", "J111"])], problem: "low", // fever/body aches in a minor illness = low per AMA
        cc: pick(r, ["fever, cough, body aches", "flu-like symptoms x2 days", "chills and myalgias since yesterday"]),
        hpi: [pick(r, ["Fever 102.3, body aches, dry cough.", "Abrupt onset fever and myalgia.", "Febrile to 101.9 with headache and cough."])],
        exam: pick(r, ["Exam: lungs clear, mild pharyngeal erythema.", "Exam: no respiratory distress, lungs clear bilaterally."]),
        services: [{ key: "flu", units: 2, say: pick(r, ["Rapid flu swab positive for influenza A.", "Influenza A/B test positive for flu A.", "Rapid flu test positive, influenza B."]) }],
        assess: pick(r, ["Influenza", "Influenza A", "Influenza with respiratory symptoms"]),
        risk: rx ? "moderate" : "low", plan: [rx ? pick(r, RX.tamiflu) : pick(r, OTC), "Fluids and rest."],
      };
    },
  },
  {
    id: "covid", weight: 4, settings: ["urgent_care", "primary_care"],
    build(r, c) {
      const rx = c.age >= 60 && chance(r, 0.7);
      return {
        dx: ["U071"], problem: "low",
        cc: pick(r, ["cough and congestion x3 days", "loss of taste, cough", "sore throat and fatigue"]),
        hpi: [pick(r, ["Household contact tested positive.", "Mild cough, no shortness of breath.", "Fatigue and congestion since Sunday."])],
        exam: pick(r, ["Exam: lungs clear, SpO2 98% RA.", "Exam: no distress, clear lungs, SpO2 97%."]),
        services: [{ key: "covid", say: pick(r, ["COVID antigen test positive.", "SARS-CoV-2 antigen swab positive in clinic."]) }],
        assess: pick(r, ["COVID-19", "COVID-19 infection, mild"]),
        risk: rx ? "moderate" : "low", plan: [rx ? pick(r, RX.paxlovid) : pick(r, OTC)],
      };
    },
  },
  {
    id: "cystitis", weight: 5, settings: ["urgent_care", "primary_care"], sex: "F",
    build(r) {
      const culture = chance(r, 0.4);
      return {
        dx: ["N3000"], problem: "low",
        cc: pick(r, ["burning with urination", "urinary frequency and urgency x2 days", "dysuria since yesterday"]),
        hpi: [pick(r, ["No fever, no flank pain.", "Denies fever or back pain.", "No vaginal discharge."])],
        exam: pick(r, ["Exam: mild suprapubic tenderness, no CVA tenderness.", "Exam: abdomen soft, no CVA tenderness."]),
        services: [{ key: "ua", say: pick(r, ["Urine dipstick: positive leukocytes and nitrites.", "UA dip positive for LE and nitrite.", "Dipstick urinalysis shows leukocytes, nitrite positive."]) }],
        sendOuts: culture ? ["urine culture"] : [],
        sayExtra: culture ? [pick(r, ["Urine culture sent.", "Urine sent for culture."])] : [],
        assess: pick(r, ["Acute cystitis", "Uncomplicated UTI"]),
        risk: "moderate", plan: [pick(r, RX.nitro)],
      };
    },
  },
  {
    id: "pyelo", weight: 2, settings: ["urgent_care", "primary_care"], sex: "F",
    build(r) {
      return {
        dx: ["N10"], problem: "moderate", // acute illness with systemic symptoms
        cc: pick(r, ["fever and back pain", "flank pain with dysuria"]),
        hpi: [pick(r, ["Fever 102.4 with chills and right flank pain.", "Febrile with nausea and left flank pain."])],
        exam: "Exam: CVA tenderness, ill appearing but nontoxic.",
        services: [
          { key: "ua", say: "Urine dipstick positive for leukocytes, nitrite and blood." },
          { key: "inj", say: "Ceftriaxone 1 g IM given in clinic." },
          { key: "rocephin", units: 4 },
        ],
        sendOuts: ["urine culture", "CBC"], sayExtra: ["Urine culture and CBC sent to lab."],
        assess: "Acute pyelonephritis",
        risk: "moderate", plan: [pick(r, RX.cipro), "Strict return precautions given."],
      };
    },
  },
  {
    id: "ankle_sprain", weight: 6, settings: ["urgent_care"],
    build(r) {
      const s = side(r), three = chance(r, 0.7), splint = chance(r, 0.6);
      return {
        dx: [s === "right" ? "S93401A" : "S93402A"], problem: "low",
        cc: pick(r, [`${s} ankle injury`, `rolled ${s} ankle`, `${s} ankle pain after a fall`]),
        hpi: [pick(r, ["Inversion injury playing basketball.", "Twisted ankle stepping off a curb.", "Injured while hiking yesterday."])],
        exam: pick(r, ["Exam: lateral ankle swelling, tender ATFL, neurovascularly intact distally.", "Exam: swelling over lateral malleolus, able to bear weight with pain."]),
        services: [
          { key: three ? "xrAnkle3" : "xrAnkle2", say: three ? `${cap(s)} ankle x-ray 3 views obtained: no fracture.` : `${cap(s)} ankle x-ray 2 views: no acute fracture.` },
          ...(splint ? [{ key: "splintLeg", say: pick(r, ["Posterior short leg splint applied.", "Ankle splint applied by provider, short leg posterior splint."]) }] : []),
        ],
        assess: `${cap(s)} ankle sprain`,
        risk: "low", plan: [pick(r, OTC.slice(0, 2)), "RICE, crutches."],
      };
    },
  },
  {
    id: "ankle_fracture", weight: 2, settings: ["urgent_care"],
    build(r) {
      const s = side(r);
      return {
        dx: [s === "right" ? "S8261XA" : "S8262XA"], problem: "moderate", // acute complicated injury
        cc: `${s} ankle injury, unable to bear weight`,
        hpi: ["Fell down stairs this morning."],
        exam: "Exam: swelling and ecchymosis lateral malleolus, point tender, distal pulses intact.",
        services: [
          { key: "xrAnkle3", say: `${cap(s)} ankle x-ray 3 views: displaced lateral malleolus fracture.` },
          { key: "splintLeg", say: "Posterior short leg splint applied." },
        ],
        discuss: chance(r, 0.6), sayExtra: [],
        assess: `${cap(s)} lateral malleolus fracture, displaced`,
        risk: "moderate", plan: [pick(r, ["Hydrocodone-acetaminophen 5-325 mg q6h PRN x 3 days prescribed.", "Rx tramadol 50 mg q6h PRN pain x 3 days sent to pharmacy."]), "Ortho follow up within 3 days, non weight bearing."],
      };
    },
  },
  {
    id: "wrist", weight: 4, settings: ["urgent_care"],
    build(r) {
      const s = side(r), splint = chance(r, 0.7);
      return {
        dx: [s === "right" ? "S63501A" : "S63502A"], problem: "low",
        cc: `${s} wrist pain after a fall`,
        hpi: [pick(r, ["FOOSH injury skateboarding.", "Fell on outstretched hand at work."])],
        exam: "Exam: dorsal wrist tenderness, no snuffbox tenderness, NVI.",
        services: [
          { key: "xrWrist3", say: `${cap(s)} wrist x-ray 3 views: no fracture.` },
          ...(splint ? [{ key: "splintArm", say: pick(r, ["Volar short arm splint applied.", "Wrist splint applied, short arm volar."]) }] : []),
        ],
        assess: `${cap(s)} wrist sprain`,
        risk: "low", plan: [pick(r, OTC.slice(0, 2)), "Ice and elevation."],
      };
    },
  },
  {
    id: "asthma", weight: 4, settings: ["urgent_care", "primary_care"],
    build(r) {
      const dex = chance(r, 0.4);
      return {
        dx: [pick(r, ["J4541", "J4531", "J4551"])], problem: "moderate", // chronic illness with exacerbation
        cc: pick(r, ["wheezing x1 day", "shortness of breath and wheezing", "asthma flare"]),
        hpi: [pick(r, ["History of asthma, using albuterol every 3 hours.", "Known asthmatic, worse after a cold."])],
        exam: "Exam: diffuse expiratory wheezes, mild accessory muscle use, SpO2 94%.",
        services: [
          { key: "neb", say: pick(r, ["DuoNeb nebulizer treatment given in clinic with improvement.", "Albuterol neb treatment administered x1, wheezing improved."]) },
          ...(dex ? [{ key: "inj", say: "Dexamethasone 10 mg IM given." }, { key: "decadron", units: 10 }] : []),
        ],
        assess: pick(r, ["Asthma exacerbation", "Moderate persistent asthma with acute exacerbation"]),
        risk: "moderate", plan: [pick(r, RX.pred)],
      };
    },
  },
  {
    id: "laceration", weight: 5, settings: ["urgent_care"],
    build(r, c) {
      const s = side(r), len = pick(r, [1.2, 1.8, 2.0, 2.5, 3.0, 3.5, 4.2, 5.0]), tdap = chance(r, 0.4) && !c.peds;
      return {
        dx: [s === "right" ? "S61411A" : "S61412A"], problem: "low",
        cc: `laceration ${s} hand`,
        hpi: [pick(r, ["Cut hand on a kitchen knife.", "Cut on broken glass while cleaning.", "Sliced palm opening a package."])],
        exam: `Exam: ${len} cm linear laceration ${s} hand, no tendon involvement, NVI.`,
        services: [
          { key: len <= 2.5 ? "lac1" : "lac2", say: pick(r, [`Laceration repaired with ${pick(r, ["4", "5"])} simple interrupted sutures, ${len} cm.`, `Simple laceration repair, ${len} cm, sutured with 5-0 nylon.`]) },
          ...(tdap ? [{ key: "tdap", say: "Tdap vaccine given, last tetanus over 10 years ago." }, { key: "vaxAdmin" }] : []),
        ],
        assess: `Laceration of ${s} hand`,
        risk: "low", plan: ["Wound care instructions, suture removal in 10 days.", pick(r, OTC.slice(0, 2))],
      };
    },
  },
  {
    id: "abscess", weight: 3, settings: ["urgent_care", "primary_care"],
    build(r) {
      return {
        dx: [pick(r, ["L02411", "L02412"])], problem: "low",
        cc: "painful lump under arm",
        hpi: ["Growing for 4 days, no fever."],
        exam: "Exam: 3 cm fluctuant abscess with surrounding erythema.",
        services: [{ key: "id", say: pick(r, ["Incision and drainage performed, purulent material expressed, packed.", "I&D performed under local anesthesia."]) }],
        assess: "Cutaneous abscess of axilla",
        risk: "moderate", plan: [pick(r, RX.bactrim), "Warm compresses."],
      };
    },
  },
  {
    id: "back_strain", weight: 4, settings: ["urgent_care", "primary_care"],
    build(r) {
      const toradol = chance(r, 0.6), mg = pick(r, [30, 60]);
      return {
        dx: ["S39012A"], problem: "low",
        cc: "low back pain after lifting",
        hpi: [pick(r, ["Lifted boxes at work yesterday.", "Pain started moving furniture."]), "No numbness, no bowel or bladder changes."],
        exam: "Exam: paraspinal muscle spasm, negative straight leg raise.",
        services: toradol ? [{ key: "inj", say: `Toradol ${mg} mg IM given in clinic.` }, { key: "toradol", units: mg / 15 }] : [],
        assess: "Lumbar strain",
        risk: "moderate", plan: [pick(r, RX.flexeril), "Heat, gentle stretching."],
      };
    },
  },
  {
    id: "gastro_dehydration", weight: 3, settings: ["urgent_care", "primary_care"],
    build(r, c) {
      return {
        dx: ["K529", "E860"], problem: "moderate",
        cc: "vomiting and diarrhea x2 days",
        hpi: [pick(r, ["Unable to keep fluids down since last night.", "Multiple episodes of emesis, decreased urine output."])],
        exam: "Exam: dry mucous membranes, tachycardic to 112, abdomen soft and nontender.",
        services: [{ key: "glucose", say: "Fingerstick glucose 92." }],
        historian: c.peds, assess: "Viral gastroenteritis with dehydration",
        risk: "moderate", plan: [pick(r, RX.zofran), "Oral rehydration trial tolerated in clinic."],
      };
    },
  },
  {
    id: "cellulitis", weight: 3, settings: ["urgent_care", "primary_care"],
    build(r) {
      const fever = chance(r, 0.5), im = chance(r, 0.6);
      return {
        dx: [pick(r, ["L03115", "L03116"])], problem: fever ? "moderate" : "low",
        cc: "red swollen lower leg",
        hpi: [fever ? "Fever 101.4 and chills since yesterday." : "No fever or chills."],
        exam: "Exam: 10 cm area of warm erythema lower leg, no fluctuance.",
        services: im ? [{ key: "inj", say: "Rocephin 1 g IM administered." }, { key: "rocephin", units: 4 }] : [],
        assess: "Cellulitis of lower leg",
        risk: "moderate", plan: [pick(r, RX.keflex), "Margins marked, recheck in 48 hours."],
      };
    },
  },
  {
    id: "chest_pain", weight: 2, settings: ["urgent_care", "primary_care"], minAge: 40,
    build(r) {
      return {
        dx: ["R079"], problem: "high",
        cc: "chest pressure for 1 hour",
        hpi: ["Substernal pressure radiating to left arm, diaphoretic."],
        exam: "Exam: anxious, diaphoretic, regular rhythm.",
        services: [{ key: "ekg", say: pick(r, ["EKG performed: ST depression in lateral leads.", "12-lead ECG obtained, nonspecific ST changes."]) }],
        assess: "Chest pain, concerning for acute coronary syndrome",
        risk: "high", plan: [pick(r, ["Aspirin 324 mg chewed. Transferred to ED by ambulance.", "Sent to the ER via EMS for further evaluation. Called 911."])],
      };
    },
  },
  {
    id: "dm_htn", weight: 5, settings: ["primary_care"], minAge: 35,
    build(r) {
      const uncontrolled = chance(r, 0.35), poc = chance(r, 0.6);
      return {
        dx: [uncontrolled ? "E1165" : "E119", "I10"], problem: "moderate", // 2 stable chronic, or uncontrolled chronic
        cc: "diabetes and blood pressure follow up",
        hpi: [uncontrolled ? "Home sugars 250s, missing doses." : "Home sugars 110-140, taking meds daily.", "BP log averaging 128/78."],
        exam: "Exam: BP 130/80, monofilament intact, no edema.",
        services: poc ? [{ key: "a1c", say: `Point of care A1c ${uncontrolled ? "9.4" : "6.9"} today.` }] : [],
        sendOuts: ["BMP", "lipid panel"], sayExtra: [pick(r, ["BMP and lipid panel ordered.", "Ordered BMP, lipid panel."])],
        assess: uncontrolled ? "Type 2 diabetes, uncontrolled with hyperglycemia; Hypertension, controlled" : "Type 2 diabetes, stable; Hypertension, controlled",
        risk: "moderate", plan: [pick(r, RX.refillsDm)],
      };
    },
  },
  {
    id: "lipid_thyroid", weight: 3, settings: ["primary_care"], minAge: 35,
    build(r) {
      return {
        dx: ["E785", "E039"], problem: "moderate",
        cc: "medication follow up",
        hpi: ["Doing well, tolerating medications."],
        exam: "Exam: no thyromegaly, regular rate and rhythm.",
        services: [],
        sendOuts: ["lipid panel", "TSH"], sayExtra: [pick(r, ["Lipid panel and TSH ordered.", "Ordered TSH and lipid panel."])],
        external: chance(r, 0.4), assess: "Hyperlipidemia, stable; Hypothyroidism, stable",
        risk: "moderate", plan: [pick(r, RX.refillsLipid)],
      };
    },
  },
  {
    id: "bronchitis", weight: 4, settings: ["urgent_care", "primary_care"],
    build(r) {
      const cxr = chance(r, 0.4);
      return {
        dx: ["J209"], problem: "low",
        cc: "cough x1 week",
        hpi: ["Productive cough after a cold, no fever now."],
        exam: "Exam: scattered rhonchi, no crackles.",
        services: cxr ? [{ key: "xrChest2", say: "Chest x-ray 2 views: no infiltrate." }] : [],
        assess: "Acute bronchitis",
        risk: "moderate", plan: [pick(r, RX.benzo)],
      };
    },
  },
  {
    id: "pneumonia", weight: 3, settings: ["urgent_care", "primary_care"],
    build(r) {
      return {
        dx: ["J189"], problem: "moderate",
        cc: "cough and fever",
        hpi: ["Fever 102, productive cough, pleuritic chest pain."],
        exam: "Exam: crackles right base, SpO2 95%.",
        services: [{ key: "xrChest2", say: "Chest x-ray PA and lateral: right lower lobe infiltrate." }],
        sendOuts: ["CBC"], sayExtra: ["CBC sent."],
        assess: "Community acquired pneumonia",
        risk: "moderate", plan: [pick(r, [...RX.azithro, ...RX.augmentin])],
      };
    },
  },
  {
    id: "otitis", weight: 4, settings: ["urgent_care", "primary_care"], peds: true,
    build(r, c) {
      const s = side(r);
      return {
        dx: [s === "right" ? "H6691" : "H6692"], problem: "low",
        cc: `${s} ear pain`,
        hpi: ["Pulling at ear, fussy at night."],
        exam: `Exam: ${s} TM bulging and erythematous.`,
        services: [], historian: c.peds,
        assess: `Acute otitis media, ${s} ear`,
        risk: "moderate", plan: [pick(r, RX.amoxPeds)],
      };
    },
  },
  {
    id: "sinusitis", weight: 3, settings: ["urgent_care", "primary_care"],
    build(r) {
      return {
        dx: ["J0190"], problem: "low",
        cc: "sinus pressure x12 days",
        hpi: ["Facial pain and purulent nasal discharge, worsening after initial improvement."],
        exam: "Exam: maxillary sinus tenderness.",
        services: [],
        assess: "Acute bacterial sinusitis",
        risk: "moderate", plan: [pick(r, RX.augmentin)],
      };
    },
  },
  {
    id: "conjunctivitis", weight: 2, settings: ["urgent_care", "primary_care"],
    build(r, c) {
      return {
        dx: ["H1033"], problem: "low",
        cc: "red eyes with discharge",
        hpi: ["Crusting in the morning, no vision change."],
        exam: "Exam: bilateral conjunctival injection, purulent discharge.",
        services: [], historian: c.peds,
        assess: "Acute bacterial conjunctivitis, bilateral",
        risk: "moderate", plan: [pick(r, RX.drops)],
      };
    },
  },
  {
    id: "mono", weight: 2, settings: ["urgent_care", "primary_care"], minAge: 13, maxAge: 30,
    build(r) {
      return {
        dx: ["B2790"], problem: "low",
        cc: "sore throat and fatigue x1 week",
        hpi: ["Exhausted, swollen glands."],
        exam: "Exam: posterior cervical adenopathy, tonsillar enlargement.",
        services: [
          { key: "strep", say: "Rapid strep negative." },
          { key: "mono", say: "Monospot positive." },
        ],
        assess: "Infectious mononucleosis",
        risk: "low", plan: ["No contact sports for 4 weeks.", pick(r, OTC)],
      };
    },
  },
  {
    id: "dermatitis", weight: 3, settings: ["urgent_care", "primary_care"],
    build(r) {
      return {
        dx: ["L259"], problem: "low",
        cc: "itchy rash on forearms",
        hpi: ["Started after gardening."],
        exam: "Exam: erythematous papules and linear vesicles on forearms.",
        services: [],
        assess: "Contact dermatitis",
        risk: "low", plan: ["OTC hydrocortisone 1% cream BID, antihistamine at night."],
      };
    },
  },
  {
    id: "cold", weight: 3, settings: ["urgent_care", "primary_care"],
    build(r) {
      return {
        dx: ["J00"], problem: "straightforward", // self-limited or minor problem
        cc: "runny nose x2 days",
        hpi: ["Mild congestion, no fever."],
        exam: "Exam: clear rhinorrhea, lungs clear.",
        services: [],
        assess: "Common cold",
        risk: "low", plan: ["Saline spray and over the counter decongestant."],
      };
    },
  },
];

function cap(s) { return s[0].toUpperCase() + s.slice(1); }
export { pick, chance, HISTORIAN };
