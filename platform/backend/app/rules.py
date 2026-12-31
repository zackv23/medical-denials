"""Pre-submission denial-risk rules for 837P / 837I claims.

Tuned for primary care, pediatrics and urgent care. Each rule has a category (documentation,
coding, payer, data), a likely CARC, a denial probability used for the recovery estimate, and a
remediation note. Rules are deterministic and explainable; every finding names the field and
the line it is about.
"""
from __future__ import annotations

import re
from dataclasses import asdict, dataclass, field
from datetime import date

from .payers import filing_indicator, is_ahcccs, timely_filing_days
from .x12 import ParsedClaim, ServiceLine

# ---------- rule catalog ----------


@dataclass(frozen=True)
class Rule:
    id: str
    category: str  # documentation | coding | payer | data
    severity: str  # high | medium | low
    probability: float  # chance the payer denies/rejects the affected charges if not fixed
    carc: str  # most likely claim adjustment reason code
    title: str
    remediation: str


R = {r.id: r for r in [
    # data / front-end rejections
    Rule("missing_member_id", "data", "high", 0.95, "31", "Subscriber ID missing", "Copy the member ID exactly from the front of the insurance card (NM109 in loop 2010BA) and re-verify eligibility."),
    Rule("invalid_npi", "data", "high", 0.95, "16", "NPI fails check digit", "Look up the provider on NPPES (npiregistry.cms.hhs.gov) and correct the 10-digit NPI; a typo fails the Luhn check and the clearinghouse rejects it."),
    Rule("missing_npi", "data", "high", 0.9, "16", "Provider NPI missing", "Add the rendering (837P) or attending (837I) provider NPI in NM109 with qualifier XX."),
    Rule("missing_taxonomy", "data", "low", 0.15, "16", "Taxonomy code missing", "Add the provider taxonomy (PRV03), e.g. 208000000X pediatrics, 207Q00000X family medicine, 261QU0200X urgent care. Many payers match it to the contracted specialty."),
    Rule("missing_payer_id", "data", "high", 0.9, "16", "Payer ID missing", "Add the clearinghouse payer ID in NM109 of loop 2010BB so the claim can be routed."),
    Rule("missing_demographics", "data", "medium", 0.6, "16", "Patient or insured demographics incomplete", "Complete name, birth date, sex and street address from registration; payers match all of them to the member file."),
    Rule("zip_invalid", "data", "medium", 0.6, "16", "ZIP code format", "Billing provider ZIP must be ZIP+4 (9 digits); patient ZIP must be 5 or 9 digits."),
    Rule("dob_after_dos", "data", "high", 0.95, "16", "Birth date after service date", "Correct the patient birth date or the service date; one of them is keyed wrong."),
    Rule("dos_future", "data", "high", 0.95, "16", "Service date in the future", "Fix the service date; claims cannot be billed before the service happens."),
    Rule("icd10_format", "data", "high", 0.9, "16", "Diagnosis code format", "Send ICD-10-CM codes without the decimal point, 3-7 characters, starting with a letter."),
    Rule("dx_pointer_invalid", "data", "high", 0.9, "16", "Diagnosis pointer invalid", "Each service line needs 1-4 pointers (SV107) that point at diagnoses listed in the HI segment."),
    Rule("pos_invalid", "data", "medium", 0.7, "5", "Place of service invalid", "Use a valid 2-digit CMS place of service: 11 office, 20 urgent care, 02/10 telehealth, 22 outpatient hospital."),
    Rule("total_mismatch", "data", "high", 0.95, "16", "Claim total does not match lines", "Make CLM02 equal the sum of the line charges."),
    Rule("no_charges", "data", "high", 0.9, "16", "Zero-dollar charge", "Every billed line needs a charge greater than zero; use the practice fee schedule."),
    Rule("duplicate_line", "data", "medium", 0.8, "18", "Duplicate service line", "Combine the units on one line, or add the modifier that shows a distinct service (76, 77, 91, XS)."),
    Rule("corrected_claim_no_icn", "data", "high", 0.9, "16", "Corrected claim without original claim number", "Frequency 7 (replacement) and 8 (void) need the payer's original claim number in REF*F8."),
    # institutional
    Rule("invalid_tob", "data", "high", 0.9, "16", "Type of bill invalid", "Type of bill is facility code + classification + frequency, e.g. 0131 hospital outpatient original claim."),
    Rule("invalid_rev_code", "data", "high", 0.9, "16", "Revenue code invalid", "Revenue codes are 4 digits with a leading zero (0450 ER, 0456 urgent care, 0300 lab)."),
    Rule("missing_hcpcs", "coding", "high", 0.85, "16", "Outpatient revenue line without HCPCS", "Outpatient lab, radiology, ER and clinic revenue codes need a CPT/HCPCS code on SV202."),
    Rule("missing_patient_status", "data", "medium", 0.8, "16", "Patient status missing", "Add discharge status in CL103 (01 = discharged home)."),
    Rule("statement_dates", "data", "high", 0.9, "16", "Statement period does not cover services", "The statement from/through dates (DTP*434) must include every line's service date."),
    Rule("missing_reason_dx", "data", "medium", 0.7, "16", "Reason-for-visit diagnosis missing", "Unscheduled outpatient visits need the patient's reason for visit (HI*APR)."),
    # coding mismatches
    Rule("icd10_missing_7th", "coding", "high", 0.9, "16", "Injury code missing 7th character", "Injury codes (S/T) need the 7th character: A initial, D subsequent, S sequela (placeholder X where needed)."),
    Rule("dx_not_supported", "coding", "high", 0.75, "50", "Diagnosis does not support the service", "Point the line at a diagnosis that supports medical necessity (symptom or confirmed condition documented in the note)."),
    Rule("code_pair", "coding", "high", 0.85, "97", "Bundled code pair", "Remove the component code; it is included in the comprehensive code billed on the same date."),
    Rule("mod25_non_em", "coding", "medium", 0.6, "4", "Modifier 25 on a non-E/M code", "Modifier 25 belongs on the E/M line only; remove it from the procedure."),
    Rule("mod25_missing", "coding", "high", 0.8, "97", "E/M with same-day procedure needs modifier 25", "If the note documents a significant, separately identifiable E/M, add modifier 25 to the E/M line; otherwise remove the E/M."),
    Rule("preventive_age_band", "coding", "high", 0.9, "6", "Preventive visit code does not match age", "Pick the preventive code for the patient's age on the service date (99381/99391 <1y, 99382/99392 1-4, 99383/99393 5-11, 99384/99394 12-17, 99385/99395 18-39, 99386/99396 40-64, 99387/99397 65+)."),
    Rule("preventive_dx", "coding", "medium", 0.6, "11", "Preventive visit without routine-exam diagnosis", "List the routine exam code first: Z00.121/Z00.129 child, Z00.00/Z00.01 adult, Z00.110/Z00.111 newborn."),
    Rule("age_dx_conflict", "coding", "high", 0.85, "9", "Diagnosis conflicts with patient age", "Z00.12x is for patients under 18 and Z00.0x for 18 and older; correct the exam code or the birth date."),
    Rule("sex_dx_conflict", "coding", "high", 0.85, "10", "Diagnosis conflicts with patient sex", "The diagnosis is sex-specific; check the patient sex on file and the diagnosis."),
    Rule("vaccine_admin_mismatch", "coding", "high", 0.85, "16", "Vaccine administration and product do not match", "Bill each vaccine product code (90476-90759) with an administration code (90460/90461 under 19 with counseling, else 90471/90472)."),
    Rule("vaccine_counsel_age", "coding", "high", 0.9, "6", "90460/90461 billed for patient 19 or older", "90460/90461 are only for patients through age 18; use 90471/90472 for adults."),
    Rule("em_units", "coding", "high", 0.9, "152", "E/M billed with more than 1 unit", "Bill office E/M codes with 1 unit per date of service."),
    Rule("level5_single_dx", "documentation", "low", 0.15, "150", "Level-5 visit with a single diagnosis", "Make sure the note supports high-complexity MDM or 40/60+ minutes of total time; level-5 visits are a common audit target."),
    Rule("ncci_modifier_doc", "documentation", "low", 0.2, "B15", "Distinct-procedure modifier without documentation", "Modifiers 59/XS/XU/XE/XP often trigger record requests; keep the note showing the separate site or session ready, or send it as an attachment (PWK)."),
    # documentation
    Rule("prior_auth_missing", "documentation", "high", 0.8, "197", "Prior authorization number missing", "Get or confirm the authorization for advanced imaging/sleep/genetic services and send it in REF*G1."),
    Rule("referral_missing", "documentation", "medium", 0.5, "288", "HMO referral missing", "HMO plans need the PCP referral number (REF*9F) or referring provider (NM1*DN) on specialist and urgent care claims."),
    Rule("clia_missing", "documentation", "high", 0.85, "B7", "CLIA number missing for lab services", "Add the office lab's CLIA certificate number (REF*X4) on claims with lab codes."),
    Rule("accident_info_missing", "documentation", "low", 0.35, "22", "Injury claim without accident details", "Add onset/accident date (DTP*431 or 439) and the related-causes code (CLM11) so the payer does not pend for a subrogation questionnaire."),
    Rule("unlisted_no_attachment", "documentation", "high", 0.75, "16", "Unlisted code without documentation", "Unlisted codes need the procedure note attached (PWK) and a description in the line note (NTE)."),
    Rule("missing_ndc", "documentation", "high", 0.85, "16", "Drug line without NDC", "Report the 11-digit NDC (5-4-2) with unit and quantity in LIN/CTP for every J-code line."),
    Rule("ndc_recommended", "documentation", "low", 0.3, "16", "Drug line without NDC (commercial)", "Some commercial and Medicare Advantage plans want the 11-digit NDC on J-code lines; add it from the vial when you have it."),
    Rule("noc_drug_no_detail", "documentation", "high", 0.85, "16", "Unclassified drug code without drug detail", "J3490/J3590 and other not-otherwise-classified drug codes need the drug name, dose and NDC in the line note (NTE)."),
    # contractor top-denial rules (2026-12-31, from the MAC-published Part B top denial lists)
    Rule("reporting_only_code", "coding", "high", 0.98, "246", "Quality-reporting code billed for payment", "Category II (####F) and quality G-codes never pay; keep them at $0.01 only for MIPS reporting, otherwise remove the line."),
    Rule("addon_without_primary", "coding", "high", 0.9, "B15", "Add-on code without its primary code", "Bill the primary code the add-on depends on (e.g. 90460 before 90461, an initial IV push before 96375), or remove the add-on."),
    Rule("invalid_code", "coding", "high", 0.95, "16", "Deleted or invalid procedure code", "Replace the deleted code with the current one (consult codes 99241-99255 were deleted in 2023: bill the office or hospital visit code)."),
    Rule("routine_dx_problem_visit", "payer", "high", 0.85, "49", "Medicare problem visit with only a routine-exam diagnosis", "List the problem that was treated as the first diagnosis; Medicare denies a problem E/M whose only diagnosis is a routine exam (Z00.0x)."),
    Rule("ncci_mod_on_em", "coding", "high", 0.85, "4", "Modifier 59/X on an E/M code", "59 and XE/XS/XP/XU never go on E/M codes; use modifier 25 for a separate E/M."),
    Rule("missing_qw", "payer", "high", 0.85, "4", "CLIA-waived test without QW", "Medicare, Medicare Advantage and most Medicaid plans need modifier QW on CLIA-waived tests (rapid strep, flu, COVID, UA dipstick, A1c)."),
    # payer specific
    Rule("timely_filing_expired", "payer", "high", 0.98, "29", "Past the timely filing limit", "If you have proof of an earlier timely submission (clearinghouse acceptance report), send it with the claim; otherwise the charge is likely a write-off."),
    Rule("timely_filing_near", "payer", "medium", 0.25, "29", "Timely filing deadline close", "Submit this claim now and keep the clearinghouse acceptance report as proof of timely filing."),
    Rule("medicare_after_hours", "payer", "high", 0.95, "96", "After-hours code billed to Medicare", "Medicare does not pay 99050/99051/99058 (status B bundled); remove the line or bill the patient only with a signed ABN where allowed."),
    Rule("medicare_s_code", "payer", "high", 0.95, "96", "S-code billed to Medicare", "S codes (S9083, S9088) are not valid for Medicare; bill the E/M and services performed instead."),
    Rule("vfc_modifier", "payer", "low", 0.5, "4", "VFC vaccine without SL modifier", "Many Medicaid plans want modifier SL (state-supplied vaccine) on VFC vaccine products for patients under 19, billed at $0 or the admin fee only."),
    Rule("medicare_preventive_code", "payer", "high", 0.9, "96", "Commercial preventive code billed to Medicare", "Medicare does not cover 99381-99397; bill the Annual Wellness Visit (G0438/G0439) or Welcome to Medicare (G0402) instead."),
]}

CATEGORY_LABEL = {"documentation": "Missing documentation", "coding": "CPT/ICD-10 coding mismatch", "payer": "Payer-specific risk", "data": "Claim data / front-end rejection"}

# ---------- reference sets ----------
EM_OFFICE = re.compile(r"^992(0[2-5]|1[1-5])$")
EM_ANY = re.compile(r"^(992(0[2-5]|1[1-5]|[2-4]\d)|99(28[1-5]|3[0-4]\d)|9938[1-7]|9939[1-7]|G04(02|38|39|63))$")
PREVENTIVE = re.compile(r"^993(8[1-7]|9[1-7])$")
QW_REQUIRED = {"87880", "87804", "87811", "87426", "87502", "86308", "83036", "81003", "87807", "87634", "82274", "85018"}
GOV = {"MB", "MA", "MC", "16"}
PAIRS = [
    ("93000", "93010", "93010 (interpretation only) is part of 93000"), ("93000", "93005", "93005 (tracing only) is part of 93000"),
    ("81002", "81003", "non-automated and automated urinalysis are mutually exclusive"), ("81000", "81002", "81002 is part of 81000"),
    ("81001", "81003", "81003 is part of 81001"), ("94640", "94664", "inhaler instruction 94664 is bundled with nebulizer treatment 94640 on the same day"),
    ("96372", "96374", "IM injection 96372 is bundled with IV push 96374 for the same encounter"), ("12001", "12002", "repairs at one anatomic grouping are summed into one code"),
    ("29125", "29105", "only one splint per extremity per session"),
]
# Procedures with a 0- or 10-day global period commonly done at primary care / urgent care visits (E/M same day needs -25).
MINOR_PROC = re.compile(r"^(1(0060|0061|0120|0140|0160|1055|1056|1200|1300|1305|7000|7003|7110|7250)|120(0[1-9]|1[1-8])|1203[1-7]|2955[06]|29(105|125|126|130|131|505|515|540)|20(550|551|552|553|600|604|605|606|610|611)|69(200|209|210)|65(205|210|220|222)|46(083|320)|30(300|901)|5?4(050|056)|36(415|416)|94640|96372|9637[3-5]|J\w{4})$")
NO_25_NEEDED = {"36415", "36416", "94640"}  # bundled supply/minor services that do not drive -25 at most payers
VACCINE_PRODUCT = re.compile(r"^90(4(7[6-9]|[89]\d)|[5-6]\d\d|7[0-5]\d)$")
VACCINE_ADMIN = {"90460", "90461", "90471", "90472", "90473", "90474", "90480", "G0008", "G0009", "G0010"}
LAB = re.compile(r"^8\d{4}$")
UNLISTED = {"99499", "99429", "17999", "20999", "29799", "64999", "69399", "96999", "97139", "99199", "21499", "11899", "36299", "45999", "93799", "94799"}
PA_CODES = re.compile(r"^(7(0336|0450|0460|0470|0480|0486|0490|0496|0540|0551|0552|0553|1250|1260|1270|2125|2128|2131|2141|2146|2148|2158|3200|3218|3221|3700|3718|3721|4150|4160|4170|4176|4177|4178|4181|4183)|781\d\d|784\d\d|78[89]\d\d|95810|95811|0\d{3}U)$")
NCCI_DOC_MODS = {"59", "XS", "XU", "XE", "XP"}
ADDON = {
    "90461": ["90460"], "90472": ["90460", "90471", "90473"], "90474": ["90460", "90471", "90473"],
    "99417": ["99205", "99215"], "96375": ["96365", "96374", "96409", "96413"], "96376": ["96374", "96375"],
    "96366": ["96365"], "96368": ["96365"], "96367": ["96365", "96374", "96409", "96413"],
    "11045": ["11042"], "11046": ["11043"], "11047": ["11044"], "17003": ["17000"], "11201": ["11200"], "99292": ["99291"],
    "G2211": ["99202", "99203", "99204", "99205", "99211", "99212", "99213", "99214", "99215"],
}
DELETED = [
    (re.compile(r"^99201$"), "2021-01-01"),
    (re.compile(r"^(9924[1-5]|9925[1-5]|9921[7-9]|99220|9922[4-6]|99318|9932[4-8]|9933[4-7]|99339|99340|99343)$"), "2023-01-01"),
    (re.compile(r"^9935[4-7]$"), "2024-01-01"),
]
NOC_DRUG = {"J3490", "J3590", "J7999", "J8499", "J8999", "J9999", "C9399"}
REPORTING_ONLY = re.compile(r"^(\d{4}F|G[89]\d{3})$")
AFTER_HOURS = {"99050", "99051", "99053", "99056", "99058", "99060"}
COVERAGE: dict[str, tuple[str, list[str]]] = {
    "87880": ("rapid strep", ["J02", "J03", "J06", "J36", "B27", "R070", "R50", "R59", "Z20818"]),
    "86308": ("mono test", ["B27", "J02", "J03", "R59", "R53", "R50", "R16"]),
    "87804": ("rapid flu", ["J09", "J10", "J11", "J06", "J20", "J18", "J12", "R05", "R50", "R6883", "M791", "Z20828"]),
    "87811": ("COVID antigen", ["U071", "J06", "J09", "J10", "J11", "J12", "J18", "J20", "R05", "R06", "R50", "R43", "Z20822"]),
    "87426": ("COVID antigen", ["U071", "J06", "J09", "J10", "J11", "J12", "J18", "J20", "R05", "R06", "R50", "R43", "Z20822"]),
    "81002": ("urinalysis", ["N10", "N11", "N30", "N34", "N39", "N20", "N28", "R30", "R31", "R32", "R33", "R35", "R39", "R10", "R82", "O", "E10", "E11", "Z34", "Z00"]),
    "81003": ("urinalysis", ["N10", "N11", "N30", "N34", "N39", "N20", "N28", "R30", "R31", "R32", "R33", "R35", "R39", "R10", "R82", "O", "E10", "E11", "Z34", "Z00"]),
    "82962": ("fingerstick glucose", ["E08", "E09", "E10", "E11", "E13", "E16", "R73", "E86", "R11", "K52", "R53", "R55", "R40", "O24"]),
    "83036": ("hemoglobin A1c (NCD 190.21)", ["E08", "E09", "E10", "E11", "E13", "R73", "O24", "Z794", "Z7984", "Z131", "E66", "Z68"]),
    "93000": ("EKG", ["R07", "R00", "R01", "R060", "R55", "R42", "R9431", "I", "Z0181", "T46", "E87"]),
    "71045": ("chest x-ray", ["J", "R05", "R06", "R07", "R09", "R50", "I50", "C34", "S22", "S27"]),
    "71046": ("chest x-ray", ["J", "R05", "R06", "R07", "R09", "R50", "I50", "C34", "S22", "S27"]),
    "73600": ("ankle x-ray", ["S82", "S89", "S90", "S93", "S99", "M2557", "M7967", "M1907", "M775"]),
    "73610": ("ankle x-ray", ["S82", "S89", "S90", "S93", "S99", "M2557", "M7967", "M1907", "M775"]),
    "73100": ("wrist x-ray", ["S52", "S59", "S60", "S62", "S63", "S69", "M2553", "M7964", "G56", "M1903"]),
    "73110": ("wrist x-ray", ["S52", "S59", "S60", "S62", "S63", "S69", "M2553", "M7964", "G56", "M1903"]),
    # 2026-12-31: Medicare lab NCDs 190.15 (blood counts), 190.23 (lipids), 190.22 (thyroid), 190.12 (urine culture), 190.17 (PT); self-written prefixes
    "85025": ("blood count (NCD 190.15)", ["D5", "D6", "D7", "D8", "C", "R50", "R53", "R58", "R23", "R16", "R10", "R19", "K92", "N92", "O", "A", "B", "J18", "J15", "N39", "L03", "R65", "E86", "K35", "K57"]),
    "85027": ("blood count (NCD 190.15)", ["D5", "D6", "D7", "D8", "C", "R50", "R53", "R58", "R23", "R16", "R10", "R19", "K92", "N92", "O", "A", "B", "J18", "J15", "N39", "L03", "R65", "E86", "K35", "K57"]),
    "80061": ("lipid panel (NCD 190.23)", ["E78", "E10", "E11", "E13", "I10", "I11", "I12", "I13", "I2", "I6", "I7", "E03", "E66", "N18", "Z79899"]),
    "84443": ("TSH (NCD 190.22)", ["E0", "R63", "R53", "R00", "R61", "L65", "F3", "F41", "I48", "E78", "R946", "N91", "N92", "O", "Z79899"]),
    "87086": ("urine culture (NCD 190.12)", ["N10", "N11", "N12", "N13", "N15", "N30", "N34", "N39", "R30", "R31", "R32", "R33", "R35", "R39", "R82", "R50", "R101", "R103", "O", "Z8744"]),
    "85610": ("prothrombin time (NCD 190.17)", ["Z7901", "Z7902", "D6", "I48", "I26", "I80", "I82", "K70", "K72", "K74", "R58", "R23", "R04", "K92"]),
    "96110": ("developmental screening", ["Z00121", "Z00129", "Z1340", "Z1341", "Z1342", "Z1349", "F8", "R62"]),
}
MALE_ONLY = re.compile(r"^(N4[0-9]|N5[0-3]|C6[0-3]|D29|D40|Z125|Z8042|Z8546)")
FEMALE_ONLY = re.compile(r"^(O|Z3[2-9]|N7[0-9]|N8[0-9]|N9[0-8]|C5[1-8]|D2[5-8]|D39|Z124|Z014|Z3A)")
# Timely filing days from date of service by claim filing indicator (SBR09). Commercial uses the common 90/180-day contract terms.
TIMELY = {"MB": 365, "MA": 365, "16": 180, "MC": 365, "BL": 180, "CI": 180, "HM": 90, "12": 90, "13": 90, "14": 90, "15": 180, "CH": 365, "VA": 365, "WC": 365, "AM": 365}
PAYER_LABEL = {"MB": "Medicare Part B", "MA": "Medicare Part A", "16": "Medicare Advantage HMO", "MC": "Medicaid", "BL": "Blue Cross Blue Shield", "CI": "Commercial", "HM": "HMO", "12": "PPO", "13": "POS", "14": "EPO", "15": "Indemnity", "CH": "TRICARE", "VA": "Veterans Affairs", "WC": "Workers' comp", "AM": "Auto medical", "ZZ": "Unknown", "11": "Other non-federal", "OF": "Other federal"}


def valid_npi(npi: str, allow_test: bool = False) -> bool:
    if not re.fullmatch(r"\d{10}", npi):
        return False
    if npi[0] not in "12" and not (allow_test and npi[0] == "9"):
        return False
    digits = [int(c) for c in "80840" + npi[:9]]
    total = 0
    for i, d in enumerate(reversed(digits)):
        if i % 2 == 0:
            d *= 2
            if d > 9:
                d -= 9
        total += d
    return (10 - total % 10) % 10 == int(npi[9])


def age_on(dob: str, on: str) -> int | None:
    try:
        b, d = date.fromisoformat(dob), date.fromisoformat(on)
    except (TypeError, ValueError):
        return None
    return d.year - b.year - ((d.month, d.day) < (b.month, b.day))


def _preventive_band(code: str, age: int) -> bool:
    last = int(code[-1])
    bands = {1: (0, 0), 2: (1, 4), 3: (5, 11), 4: (12, 17), 5: (18, 39), 6: (40, 64), 7: (65, 200)}
    lo, hi = bands[last]
    return lo <= age <= hi


@dataclass
class Finding:
    rule: str
    category: str
    severity: str
    title: str
    message: str
    remediation: str
    field: str
    carc: str
    probability: float
    lines: list[int] = field(default_factory=list)  # empty = whole claim
    charge_at_risk: float = 0.0
    expected_loss: float = 0.0


def check_claim(c: ParsedClaim, today: date | None = None) -> dict:
    today = today or date.today()
    found: list[Finding] = []
    inst = c.form == "837I"
    ahcccs = is_ahcccs(c.payer.last_or_org)
    fid = filing_indicator(c.claim_filing_indicator, c.payer.last_or_org)
    gov = fid in GOV
    medicare = fid in ("MB", "MA")
    medicaid = fid == "MC"
    first_dos = c.first_dos
    age = age_on(c.patient.dob, first_dos) if first_dos else None
    dx = c.diagnoses
    codes = [l.code for l in c.lines]

    def add(rule_id: str, fld: str, msg: str, lines: list[ServiceLine] | None = None):
        if any(f.rule == rule_id for f in found):
            return
        r = R[rule_id]
        found.append(Finding(rule_id, r.category, r.severity, r.title, msg, r.remediation, fld, r.carc, r.probability, [l.number for l in (lines or [])]))

    # ----- data integrity -----
    if not c.subscriber.id.strip():
        add("missing_member_id", "2010BA NM109", "Subscriber member ID is blank; the payer cannot find the member.")
    prov = c.attending_provider if inst else (c.rendering_provider or c.billing_provider)
    if not inst and c.rendering_provider is None and c.billing_provider.entity == "2":
        add("missing_npi", "2310B NM109", "The billing provider is an organization and no rendering provider (NM1*82) is on the claim; payers need the individual clinician's NPI.")
    if prov is None or not prov.id.strip():
        add("missing_npi", "2310A/2310B NM109", f"{'Attending' if inst else 'Rendering'} provider NPI is blank.")
    for label, p in (("billing", c.billing_provider), ("rendering", c.rendering_provider), ("attending", c.attending_provider), ("referring", c.referring_provider)):
        if p is not None and p.id.strip() and p.id_qual == "XX" and not valid_npi(p.id.strip(), c.test_file):
            add("invalid_npi", f"{label} NPI", f"The {label} provider NPI {p.id} fails the NPI format or check-digit rule.")
    if not c.billing_provider.id.strip():
        add("missing_npi", "2010AA NM109", "Billing provider NPI is blank.")
    if not inst and not (c.billing_provider.taxonomy or (c.rendering_provider and c.rendering_provider.taxonomy)):
        add("missing_taxonomy", "PRV03", "No billing or rendering provider taxonomy code on the claim.")
    if not c.payer.id.strip():
        add("missing_payer_id", "2010BB NM109", "Payer ID is blank.")
    p = c.patient
    missing = [k for k, v in (("patient first name", p.first), ("patient last name", p.last_or_org), ("patient birth date", p.dob), ("patient sex", p.sex),
                              ("patient street", p.address.line1 or c.subscriber.address.line1), ("insured last name", c.subscriber.last_or_org)) if not v.strip()]
    if missing:
        add("missing_demographics", "2010BA/2010CA", "Missing " + ", ".join(missing) + ".")
    pz = p.address.zip or c.subscriber.address.zip
    if pz and not re.fullmatch(r"\d{5}|\d{9}", pz):
        add("zip_invalid", "N403", f"Patient ZIP \"{pz}\" must be 5 or 9 digits.")
    elif c.billing_provider.address.zip and not re.fullmatch(r"\d{9}", c.billing_provider.address.zip):
        add("zip_invalid", "2010AA N403", f"Billing provider ZIP \"{c.billing_provider.address.zip}\" must be 9 digits (ZIP+4).")
    if p.dob and first_dos and p.dob > first_dos:
        add("dob_after_dos", "DMG02", f"Patient birth date {p.dob} is after the service date {first_dos}.")
    future = [l for l in c.lines if l.dos_from and l.dos_from > today.isoformat()]
    if future:
        add("dos_future", "DTP*472", f"Service date {future[0].dos_from} is after today ({today.isoformat()}).", future)
    for d in dx:
        if not re.fullmatch(r"[A-Z][0-9][0-9A-Z]{1,5}", d):
            add("icd10_format", "HI", f"Diagnosis \"{d}\" is not a valid ICD-10-CM claim format.")
        elif d[0] in "ST" and len(d) < 7:
            add("icd10_missing_7th", "HI", f"Injury code {d} is missing its 7th character (A/D/S).")
    if not inst:
        for l in c.lines:
            if not l.dx_pointers or len(l.dx_pointers) > 4 or any(x < 1 or x > len(dx) for x in l.dx_pointers):
                add("dx_pointer_invalid", "SV107", f"Line {l.number} {l.code}: diagnosis pointer {l.dx_pointers or 'blank'} does not point at a listed diagnosis.", [l])
        pos_values = [c.facility_code] + [l.place_of_service for l in c.lines if l.place_of_service]
        bad = next((x for x in pos_values if not re.fullmatch(r"\d{2}", x or "") or x == "00"), None)
        if bad is not None:
            add("pos_invalid", "CLM05-1", f"Place of service \"{bad}\" is not a valid 2-digit CMS code.")
    total = round(sum(l.charge for l in c.lines), 2)
    if abs(total - c.total_charge) > 0.005:
        add("total_mismatch", "CLM02", f"Claim total {c.total_charge:.2f} does not equal the line charges {total:.2f}.")
    zero = [l for l in c.lines if l.charge <= 0]
    if c.total_charge <= 0 or zero:
        add("no_charges", "SV102/SV203", "A claim or service line has no charge.", zero)
    seen: dict[str, ServiceLine] = {}
    for l in c.lines:
        k = "|".join([l.code, ",".join(sorted(l.modifiers)), l.dos_from, l.revenue_code])
        if l.code and k in seen:
            add("duplicate_line", "SV1", f"{l.code} is billed twice on {l.dos_from or 'the same date'} with the same modifiers.", [l])
        seen[k] = l
    if c.frequency_code in ("7", "8") and not c.payer_claim_control:
        add("corrected_claim_no_icn", "REF*F8", f"Claim frequency {c.frequency_code} (corrected/void) has no original payer claim number.")

    # ----- institutional -----
    if inst:
        tob = c.type_of_bill
        if not re.fullmatch(r"0[1-8][1-9][0-9A-Z]", tob):
            add("invalid_tob", "CLM05", f"Type of bill \"{tob}\" is not valid.")
        bad_rev = [l for l in c.lines if not re.fullmatch(r"0\d{3}", l.revenue_code)]
        if bad_rev:
            add("invalid_rev_code", "SV201", f"Revenue code \"{bad_rev[0].revenue_code}\" must be 4 digits with a leading 0.", bad_rev[:1])
        if not re.fullmatch(r"0(11|12|18|21|41|65|66|86)[0-9A-Z]", tob):
            needs = re.compile(r"^(030\d|031\d|032\d|035\d|040\d|041\d|045\d|048\d|051\d|052\d|061\d|0636|073\d|0761|0771)$")
            nh = [l for l in c.lines if needs.match(l.revenue_code) and not l.code]
            if nh:
                add("missing_hcpcs", "SV202", f"Outpatient revenue code {nh[0].revenue_code} has no HCPCS/CPT code.", nh)
            if not c.reason_for_visit_dx and tob.startswith("013"):
                add("missing_reason_dx", "HI*APR", "No patient reason-for-visit diagnosis on an outpatient claim.")
        if not c.patient_status:
            add("missing_patient_status", "CL103", "Patient discharge status is blank.")
        if c.statement_from and c.statement_to:
            out = [l for l in c.lines if l.dos_from and not (c.statement_from <= l.dos_from <= c.statement_to)]
            if c.statement_from > c.statement_to or out:
                add("statement_dates", "DTP*434", f"Statement period {c.statement_from} to {c.statement_to} does not cover all service dates.", out)

    # ----- coding -----
    for a, b, why in PAIRS:
        if a in codes and b in codes:
            add("code_pair", "SV101", f"{a} and {b} on the same claim: {why}.", [l for l in c.lines if l.code == b])
    m25 = [l for l in c.lines if "25" in l.modifiers and l.code and not EM_ANY.match(l.code)]
    if m25:
        add("mod25_non_em", "SV101-3", f"Modifier 25 is on {m25[0].code}, which is not an E/M code.", m25)
    em_lines = [l for l in c.lines if EM_ANY.match(l.code)]
    procs = [l for l in c.lines if MINOR_PROC.match(l.code) and l.code not in NO_25_NEEDED]
    for em in em_lines:
        if not inst and procs and "25" not in em.modifiers and any(pl.dos_from == em.dos_from for pl in procs):
            add("mod25_missing", "SV101-3", f"E/M {em.code} is billed with same-day procedure {procs[0].code} but has no modifier 25; the E/M will be bundled.", [em])
        if EM_OFFICE.match(em.code) and em.units > 1:
            add("em_units", "SV104", f"{em.code} is billed with {em.units:g} units.", [em])
    if age is not None:
        prev = [l for l in c.lines if PREVENTIVE.match(l.code)]
        bad_band = [l for l in prev if not _preventive_band(l.code, age)]
        if bad_band:
            add("preventive_age_band", "SV101", f"{bad_band[0].code} does not match the patient's age ({age}) on the service date.", bad_band)
        if prev and not any(d.startswith(("Z00", "Z01", "Z02", "Z38")) for d in dx):
            add("preventive_dx", "HI", f"Preventive visit {prev[0].code} has no routine-exam (Z00/Z01) diagnosis.", prev)
        if any(d.startswith("Z0012") for d in dx) and age >= 18:
            add("age_dx_conflict", "HI", f"Child routine exam code Z00.12x on a patient aged {age}.")
        if any(d.startswith(("Z0000", "Z0001")) for d in dx) and age < 18:
            add("age_dx_conflict", "HI", f"Adult routine exam code Z00.0x on a patient aged {age}.")
        counsel = [l for l in c.lines if l.code in ("90460", "90461")]
        if counsel and age >= 19:
            add("vaccine_counsel_age", "SV101", f"90460/90461 billed for a patient aged {age}.", counsel)
    sex = c.patient.sex.upper()
    if sex == "M" and any(FEMALE_ONLY.match(d) for d in dx):
        add("sex_dx_conflict", "HI/DMG03", f"Female-only diagnosis {next(d for d in dx if FEMALE_ONLY.match(d))} on a male patient.")
    if sex == "F" and any(MALE_ONLY.match(d) for d in dx):
        add("sex_dx_conflict", "HI/DMG03", f"Male-only diagnosis {next(d for d in dx if MALE_ONLY.match(d))} on a female patient.")
    products = [l for l in c.lines if VACCINE_PRODUCT.match(l.code)]
    admins = [l for l in c.lines if l.code in VACCINE_ADMIN]
    if (products and not admins) or (admins and not products):
        add("vaccine_admin_mismatch", "SV101", "Vaccine product billed without an administration code." if products else "Vaccine administration billed without a vaccine product code.", products or admins)
    for l in c.lines:
        rule = COVERAGE.get(l.code)
        if not rule:
            continue
        ptr_dx = [dx[i - 1] for i in l.dx_pointers if 0 < i <= len(dx)] if not inst else dx
        line_dx = ptr_dx or dx
        if line_dx and not any(d.startswith(pre) for d in line_dx for pre in rule[1]):
            add("dx_not_supported", "SV107/HI", f"Line {l.number} {l.code} ({rule[0]}): no pointed diagnosis supports medical necessity ({', '.join(line_dx)}).", [l])
    lvl5 = [l for l in em_lines if l.code in ("99205", "99215")]
    if lvl5 and len(dx) == 1:
        add("level5_single_dx", "SV101/HI", f"{lvl5[0].code} billed with a single diagnosis ({dx[0]}).", lvl5)
    mod_doc = [l for l in c.lines if NCCI_DOC_MODS & set(l.modifiers)]
    if mod_doc and not c.attachments:
        add("ncci_modifier_doc", "SV101-3/PWK", f"{mod_doc[0].code}-{'/'.join(sorted(NCCI_DOC_MODS & set(mod_doc[0].modifiers)))} has no supporting attachment.", mod_doc)

    # ----- contractor top-denial rules (2026-12-31) -----
    rep = [l for l in c.lines if REPORTING_ONLY.match(l.code)]
    if rep:
        add("reporting_only_code", "SV101", f"{rep[0].code} is a quality-reporting code; it never pays and comes back as a $0 denial line.", rep)
    addon = [l for l in c.lines if l.code in ADDON and not any(x in codes for x in ADDON[l.code])]
    if addon:
        add("addon_without_primary", "SV101", f"Add-on {addon[0].code} needs its primary code ({', '.join(ADDON[addon[0].code])}) on the same claim.", addon)
    deleted = [l for l in c.lines if any(rx.match(l.code) and (l.dos_from or first_dos or "9999") >= since for rx, since in DELETED)]
    if deleted:
        add("invalid_code", "SV101", f"{deleted[0].code} was deleted from CPT before {deleted[0].dos_from}; payers reject it as an invalid code.", deleted)
    if medicare and not inst:
        prob = [l for l in c.lines if EM_OFFICE.match(l.code)]
        if prob and dx and all(d.startswith(("Z0000", "Z0001")) for d in dx):
            add("routine_dx_problem_visit", "HI", f"{prob[0].code} is a problem visit but the only diagnosis is a routine exam ({', '.join(dx)}).", prob)
    em_x = [l for l in em_lines if NCCI_DOC_MODS & set(l.modifiers)]
    if em_x:
        add("ncci_mod_on_em", "SV101-3", f"Modifier {'/'.join(sorted(NCCI_DOC_MODS & set(em_x[0].modifiers)))} is on E/M {em_x[0].code}; use modifier 25.", em_x)

    # ----- documentation -----
    pa = [l for l in c.lines if PA_CODES.match(l.code) and not l.line_auth]
    if pa and not c.prior_auth and not medicare:
        add("prior_auth_missing", "REF*G1", f"{pa[0].code} usually needs prior authorization for {PAYER_LABEL.get(fid, 'this payer')}; no authorization number on the claim.", pa)
    # Urgent care (POS 20) and walk-in (POS 23) visits are "urgently needed services" that HMO and MA plans pay without a referral (42 CFR 422.113).
    urgent = c.facility_code in ("20", "23") or any(l.place_of_service in ("20", "23") for l in c.lines)
    if fid in ("HM", "16") and not c.referral_number and c.referring_provider is None and not urgent:
        add("referral_missing", "REF*9F / NM1*DN", f"{PAYER_LABEL.get(fid)} claim with no referral number or referring provider.")
    labs = [l for l in c.lines if LAB.match(l.code) and l.code not in ("36415",)]
    if labs and not inst and not c.clia_number:
        add("clia_missing", "REF*X4", f"Lab code {labs[0].code} billed without a CLIA number.", labs)
    if any(d[0] in "ST" for d in dx) and not (c.onset_date or c.accident_date or c.accident_code):
        add("accident_info_missing", "DTP*431/439, CLM11", "Injury diagnosis with no onset or accident date and no related-causes code.")
    unl = [l for l in c.lines if l.code in UNLISTED]
    if unl and not c.attachments:
        add("unlisted_no_attachment", "PWK/NTE", f"Unlisted code {unl[0].code} has no attachment.", unl)
    jcodes = [l for l in c.lines if re.fullmatch(r"J\d{4}", l.code) and not re.fullmatch(r"\d{11}", l.ndc.replace("-", ""))]
    if jcodes and medicaid:
        add("missing_ndc", "LIN03", f"Drug line {jcodes[0].code} has no 11-digit NDC.", jcodes)
    elif jcodes and fid in ("16", "HM", "BL", "CI"):
        add("ndc_recommended", "LIN03", f"Drug line {jcodes[0].code} has no 11-digit NDC.", jcodes)
    noc = [l for l in c.lines if l.code in NOC_DRUG]
    if noc and not c.notes:
        add("noc_drug_no_detail", "NTE", f"{noc[0].code} is an unclassified drug code with no drug name or dose in a note.", noc)

    # ----- payer-specific -----
    if not inst and (gov or fid in ("16",)):
        noqw = [l for l in c.lines if l.code in QW_REQUIRED and "QW" not in l.modifiers]
        if noqw:
            add("missing_qw", "SV101-3", f"{noqw[0].code} is a CLIA-waived test; {PAYER_LABEL.get(fid, 'this payer')} needs modifier QW.", noqw)
    if medicare:
        ah = [l for l in c.lines if l.code in AFTER_HOURS]
        if ah:
            add("medicare_after_hours", "SV101", f"{ah[0].code} billed to Medicare.", ah)
        sc = [l for l in c.lines if l.code.startswith("S")]
        if sc:
            add("medicare_s_code", "SV101", f"{sc[0].code} billed to Medicare.", sc)
        pv = [l for l in c.lines if PREVENTIVE.match(l.code)]
        if pv:
            add("medicare_preventive_code", "SV101", f"{pv[0].code} billed to traditional Medicare.", pv)
    if medicaid and age is not None and age < 19:
        vfc = [l for l in products if "SL" not in l.modifiers]
        if vfc:
            add("vfc_modifier", "SV101-3", f"Vaccine {vfc[0].code} for a {age}-year-old Medicaid patient has no SL modifier.", vfc)
    limit = timely_filing_days(fid, c.payer.last_or_org, TIMELY)
    if limit and first_dos:
        elapsed = (today - date.fromisoformat(first_dos)).days
        if elapsed > limit:
            add("timely_filing_expired", "DTP*472", f"{elapsed} days since the service date {first_dos}; the usual {("AHCCCS (Arizona Medicaid)" if ahcccs else PAYER_LABEL.get(fid, fid))} limit is {limit} days.")
        elif elapsed > limit - 30:
            add("timely_filing_near", "DTP*472", f"{limit - elapsed} days left to file ({("AHCCCS (Arizona Medicaid)" if ahcccs else PAYER_LABEL.get(fid, fid))} limit {limit} days from {first_dos}).")

    # ----- money: charge at risk and expected recovery -----
    by_line: dict[int, float] = {l.number: 1.0 for l in c.lines}
    for f in found:
        targets = f.lines or list(by_line)
        f.charge_at_risk = round(sum(l.charge for l in c.lines if l.number in targets), 2)
        f.expected_loss = round(f.charge_at_risk * f.probability, 2)
        for n in targets:
            by_line[n] *= 1 - f.probability
    recovery = round(sum(l.charge * (1 - by_line[l.number]) for l in c.lines), 2)
    risk = round(recovery / c.total_charge, 4) if c.total_charge > 0 else (1.0 if found else 0.0)
    level = "high" if any(f.severity == "high" for f in found) else "medium" if any(f.severity == "medium" for f in found) else "low" if found else "clean"
    return {
        "findings": [asdict(f) for f in found],
        "denial_risk": risk,
        "risk_level": level,
        "estimated_recovery": recovery,
        "age": age,
        "payer_type": "AHCCCS (AZ Medicaid)" if ahcccs else PAYER_LABEL.get(fid, fid or "Unknown"),
    }
