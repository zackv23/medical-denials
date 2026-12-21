"""Post-claim scanner: X12 5010 835 (ERA) parser and denial triage.

For each claim payment (CLP) it collects claim- and line-level adjustments (CAS), separates
contractual and patient-responsibility amounts from true denials, and gives each denial a
work path (correct and resubmit, appeal, or write off), a remediation note, an appeal
deadline, and an estimated recoverable amount.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import date, timedelta

from .payers import appeal_window_days, is_ahcccs
from .x12 import X12Error, _d8, _num, tokenize

# CARC -> (title, work path, recovery probability, remediation). Probabilities are planning estimates of how often
# a worked denial of this type is paid after correction or appeal at primary care / urgent care practices.
CARC: dict[str, tuple[str, str, float, str]] = {
    "4": ("Modifier inconsistent with procedure", "correct", 0.75, "Fix or add the modifier (25, 59/X{EPSU}, QW, SL) on the line and send a corrected claim (frequency 7)."),
    "5": ("Place of service / bill type inconsistent", "correct", 0.8, "Correct the place of service (11 office, 20 urgent care, 02/10 telehealth) and resubmit."),
    "6": ("Procedure inconsistent with patient age", "correct", 0.7, "Check the birth date on file and the age-specific code (preventive and vaccine counseling codes) and resubmit."),
    "9": ("Diagnosis inconsistent with patient age", "correct", 0.7, "Use the age-appropriate diagnosis (Z00.12x child, Z00.0x adult) or fix the birth date."),
    "10": ("Diagnosis inconsistent with patient sex", "correct", 0.7, "Verify patient sex on the member file and the sex-specific diagnosis, then resubmit."),
    "11": ("Diagnosis inconsistent with procedure", "correct", 0.6, "Point the line at the diagnosis that supports it, or appeal with the note showing medical necessity."),
    "15": ("Authorization number invalid or missing", "correct", 0.6, "Confirm the authorization number with the payer and resubmit with REF*G1."),
    "16": ("Claim lacks information or has billing errors", "correct", 0.8, "Read the RARC on the remit for the missing item, add it and resubmit a corrected claim."),
    "18": ("Duplicate claim or service", "review", 0.15, "Check whether the original was paid. If the service was distinct, appeal with modifier 76/77/59 and the note; otherwise close it."),
    "22": ("Another payer may be primary (COB)", "correct", 0.65, "Update coordination of benefits with the patient, bill the primary first, then send this payer the primary EOB."),
    "23": ("Impact of prior payer adjudication", "correct", 0.6, "Attach the primary payer EOB/835 and resubmit as secondary."),
    "26": ("Expenses incurred before coverage", "write_off", 0.1, "Re-verify eligibility; bill the correct plan or the patient."),
    "27": ("Expenses incurred after coverage ended", "correct", 0.35, "Re-verify eligibility for the service date; bill the active plan (check AHCCCS retro-eligibility) or the patient."),
    "29": ("Timely filing limit expired", "appeal", 0.25, "Appeal only with proof of timely filing (clearinghouse 999/277CA acceptance inside the limit); otherwise write off."),
    "31": ("Patient cannot be identified as insured", "correct", 0.75, "Correct the member ID, name and birth date from the card and resubmit."),
    "45": ("Charge exceeds fee schedule", "contractual", 0.0, "Contractual adjustment; no action unless the allowed amount is below contract."),
    "49": ("Routine/preventive service not covered", "review", 0.3, "Check whether the visit should be billed as problem-oriented, or bill the patient if covered by a signed waiver."),
    "50": ("Not medically necessary", "appeal", 0.45, "Appeal with the visit note, the supporting diagnosis and the payer's LCD/policy criteria."),
    "55": ("Experimental / investigational", "appeal", 0.2, "Appeal with published evidence, or bill the patient if a waiver was signed."),
    "96": ("Non-covered charge", "review", 0.2, "Check the benefit; bill the patient only with an ABN (Medicare) or signed waiver on file."),
    "97": ("Bundled into another service", "appeal", 0.4, "If the services were separate, correct with modifier 25/59/XS and the note; otherwise write off."),
    "107": ("Related or qualifying claim not paid", "correct", 0.6, "Get the qualifying service paid first, then resubmit."),
    "109": ("Not covered by this payer", "correct", 0.6, "Send the claim to the right payer (check AHCCCS health plan assignment or Medicare Advantage enrollment)."),
    "119": ("Benefit maximum reached", "write_off", 0.1, "Bill secondary coverage or the patient per plan limits."),
    "125": ("Submission/billing error", "correct", 0.8, "Fix the data error the RARC names and resubmit a corrected claim."),
    "146": ("Invalid diagnosis for date of service", "correct", 0.8, "Use a valid ICD-10-CM code with all required characters and resubmit."),
    "150": ("Payer deems level of service not supported", "appeal", 0.4, "Appeal with the note showing MDM or total time for the billed level, or accept the down-code."),
    "151": ("Units/frequency exceed what is supported", "appeal", 0.35, "Check MUE limits and documented units; appeal with records if medically necessary."),
    "167": ("Diagnosis not covered", "appeal", 0.35, "Add supporting diagnoses if documented, or appeal with the clinical note."),
    "170": ("Payment denied for this provider type", "correct", 0.5, "Check provider enrollment and credentialing with the payer (AHCCCS provider registration for Medicaid)."),
    "181": ("Procedure code invalid on date of service", "correct", 0.8, "Use a code valid on the date of service and resubmit."),
    "182": ("Modifier invalid on date of service", "correct", 0.8, "Correct the modifier and resubmit."),
    "185": ("Rendering provider not eligible", "correct", 0.5, "Check rendering provider enrollment/credentialing; bill under an enrolled provider if allowed."),
    "197": ("Precertification/authorization absent", "appeal", 0.35, "Request a retro-authorization (often a 14-30 day window) and resubmit with it, or appeal with urgency documentation."),
    "198": ("Precertification exceeded", "appeal", 0.4, "Request an authorization extension and resubmit with the updated number."),
    "204": ("Service not covered under benefit plan", "write_off", 0.1, "Bill the patient if allowed by plan and a waiver is on file."),
    "234": ("Procedure not separately payable", "write_off", 0.15, "Usually bundled by policy; write off unless a modifier applies."),
    "236": ("NCCI procedure pair", "appeal", 0.4, "Add 59/XE/XS/XP/XU only if the services were truly distinct; otherwise write off."),
    "242": ("Services not provided by network provider", "review", 0.3, "Check network status; appeal for emergency/urgent care network exception."),
    "243": ("Services not authorized by network provider", "appeal", 0.3, "Get the referral/authorization and resubmit, or appeal."),
    "252": ("Attachment/documentation required", "correct", 0.75, "Send the requested records (PWK) and resubmit."),
    "B7": ("Provider not certified for this procedure (CLIA)", "correct", 0.7, "Put the CLIA number (REF*X4) and QW modifier on lab lines and resubmit."),
    "B15": ("Qualifying service not paid", "correct", 0.6, "Get the qualifying service paid first, then resubmit."),
    "M86": ("Service denied because payment already made", "review", 0.1, "Check for a duplicate submission."),
    "P2": ("Not a work-related injury", "correct", 0.6, "Bill the health plan instead of workers' comp."),
}
CONTRACTUAL = {"45", "253", "59", "94", "131", "A2"}
PATIENT_RESP = {"1", "2", "3", "66", "142"}
PATH_LABEL = {"correct": "Correct and resubmit", "appeal": "Appeal", "review": "Review", "write_off": "Likely write-off", "contractual": "Contractual", "patient": "Patient responsibility"}
CLP_STATUS = {"1": "Paid (primary)", "2": "Paid (secondary)", "3": "Paid (tertiary)", "4": "Denied", "19": "Paid primary, forwarded", "20": "Paid secondary, forwarded", "21": "Paid tertiary, forwarded", "22": "Reversal of prior payment", "23": "Not our claim, forwarded", "25": "Predetermination only"}
RARC_HINT = {"N290": "Missing/invalid rendering provider ID", "N286": "Missing/invalid referring provider ID", "MA130": "Incomplete claim; resubmit as new claim, not an appeal",
             "N479": "Missing explanation of benefits (COB)", "M51": "Missing/invalid procedure code", "N56": "Procedure code billed is not correct for the service",
             "M76": "Missing/invalid diagnosis", "N54": "Claim information inconsistent with pre-certified information", "N362": "Units exceed the MUE",
             "M80": "Not covered when performed during the same session as another service", "N20": "Service not payable with other service on the same date",
             "MA04": "Secondary payment cannot be considered without the primary payer's information", "N30": "Patient ineligible for this service",
             "N4": "Missing/incomplete/invalid prior insurance carrier EOB", "M127": "Missing patient medical record for this service", "N657": "Should be billed with the appropriate code for these services"}


@dataclass
class Adjustment:
    group: str
    carc: str
    amount: float
    line: int | None
    code: str = ""


@dataclass
class EraLine:
    number: int
    code: str
    modifiers: list[str]
    billed: float
    paid: float
    units: float
    dos: str = ""
    adjustments: list[Adjustment] = field(default_factory=list)
    rarcs: list[str] = field(default_factory=list)


@dataclass
class EraClaim:
    claim_id: str
    status: str
    billed: float
    paid: float
    patient_resp: float
    filing_indicator: str
    payer_icn: str
    frequency: str
    patient_name: str = ""
    member_id: str = ""
    service_date: str = ""
    adjustments: list[Adjustment] = field(default_factory=list)
    rarcs: list[str] = field(default_factory=list)
    lines: list[EraLine] = field(default_factory=list)


def parse_835(text: str) -> tuple[list[EraClaim], dict]:
    segs, comp, test = tokenize(text)
    payer_name = payer_state = payee_name = check_no = check_date = ""
    total_paid = 0.0
    claims: list[EraClaim] = []
    cl: EraClaim | None = None
    ln: EraLine | None = None

    def g(s, i):
        return s[i].strip() if len(s) > i else ""

    for s in segs:
        t = s[0]
        if t == "ST" and g(s, 1) != "835":
            raise X12Error("This interchange is not an 835 remittance (ST*835).")
        if t == "BPR":
            total_paid = _num(g(s, 2))
            check_date = _d8(g(s, 16))
        elif t == "TRN":
            check_no = g(s, 2)
        elif t == "N1" and g(s, 1) == "PR":
            payer_name = g(s, 2)
        elif t == "N1" and g(s, 1) == "PE":
            payee_name = g(s, 2)
        elif t == "N4" and not claims and payer_name and not payer_state:
            payer_state = g(s, 2)
        elif t == "CLP":
            cl = EraClaim(claim_id=g(s, 1), status=g(s, 2), billed=_num(g(s, 3)), paid=_num(g(s, 4)), patient_resp=_num(g(s, 5)),
                          filing_indicator=g(s, 6), payer_icn=g(s, 7), frequency=g(s, 9))
            claims.append(cl)
            ln = None
        elif cl is None:
            continue
        elif t == "NM1" and g(s, 1) == "QC":
            cl.patient_name = " ".join(x for x in (g(s, 4), g(s, 3)) if x)
            cl.member_id = g(s, 9)
        elif t == "DTM" and g(s, 1) in ("232", "472"):
            d = _d8(g(s, 2))
            if ln is not None:
                ln.dos = d
            cl.service_date = cl.service_date or d
        elif t == "SVC":
            p = g(s, 1).split(comp)
            ln = EraLine(number=len(cl.lines) + 1, code=p[1] if len(p) > 1 else "", modifiers=[m for m in p[2:6] if m],
                         billed=_num(g(s, 2)), paid=_num(g(s, 3)), units=_num(g(s, 5)) or 1)
            cl.lines.append(ln)
        elif t == "CAS":
            grp = g(s, 1)
            for i in range(2, len(s) - 1, 3):
                carc, amt = g(s, i), _num(g(s, i + 1))
                if carc and amt:
                    a = Adjustment(grp, carc, amt, ln.number if ln else None, ln.code if ln else "")
                    (ln.adjustments if ln else cl.adjustments).append(a)
        elif t == "LQ" and g(s, 1) == "HE":
            (ln.rarcs if ln else cl.rarcs).append(g(s, 2))
        elif t == "MIA" or t == "MOA":
            for v in s[1:]:
                v = v.strip()
                if v and not v.replace(".", "").isdigit() and len(v) <= 6 and v[0].isalpha():
                    cl.rarcs.append(v)
    if not claims:
        raise X12Error("No CLP (claim payment) segments found in the 835 file.")
    meta = {"form": "835", "version": next((g(s, 8) for s in segs if s[0] == "GS"), ""), "test_file": test, "payer": payer_name,
            "payer_state": payer_state, "payee": payee_name, "check_number": check_no, "check_date": check_date, "total_paid": total_paid, "claims": len(claims)}
    return claims, meta


def triage(c: EraClaim, payer_name: str, check_date: str, today: date | None = None) -> dict:
    today = today or date.today()
    findings = []
    all_adj = c.adjustments + [a for l in c.lines for a in l.adjustments]
    rarcs = c.rarcs + [r for l in c.lines for r in l.rarcs]
    window = appeal_window_days(c.filing_indicator, payer_name)
    try:
        adjudicated = date.fromisoformat(check_date) if check_date else today
    except ValueError:
        adjudicated = today
    deadline = adjudicated + timedelta(days=window)
    denied = contractual = patient = recovery = 0.0
    for a in all_adj:
        if a.group == "PR" or a.carc in PATIENT_RESP:
            patient += a.amount
            continue
        if a.carc in CONTRACTUAL or a.amount < 0:
            contractual += a.amount
            continue
        title, path, prob, remediation = CARC.get(a.carc, (f"CARC {a.carc}", "review", 0.3, f"Look up CARC {a.carc} on x12.org and the payer's policy, then correct or appeal."))
        if a.group == "OA" and a.carc == "23":
            path, prob = "correct", 0.6
        if c.status == "22":
            path, prob = "review", 0.0
        exp = round(a.amount * prob, 2)
        denied += a.amount
        recovery += exp
        line_rarcs = [r for l in c.lines if l.number == a.line for r in l.rarcs] or c.rarcs
        hints = [f"{r}: {RARC_HINT[r]}" for r in line_rarcs if r in RARC_HINT]
        findings.append({
            "rule": f"carc_{a.carc}", "category": "denial", "path": path, "path_label": PATH_LABEL[path],
            "severity": "high" if a.amount >= 100 else "medium" if a.amount >= 25 else "low",
            "title": f"CARC {a.carc} ({a.group}): {title}",
            "message": f"{('Line ' + str(a.line) + ' ' + a.code + ': ') if a.line else 'Claim level: '}${a.amount:,.2f} adjusted under {a.group}-{a.carc}." + (f" RARC {', '.join(line_rarcs)}." if line_rarcs else ""),
            "remediation": remediation + (" " + "; ".join(hints) + "." if hints else "") + (f" Appeal/reconsideration deadline about {deadline.isoformat()} ({window} days from the {check_date or 'remit'} remit)." if path in ("appeal", "correct", "review") else ""),
            "field": "CAS", "carc": a.carc, "group": a.group, "rarcs": line_rarcs, "probability": prob,
            "lines": [a.line] if a.line else [], "charge_at_risk": round(a.amount, 2), "expected_loss": exp,
            "deadline": deadline.isoformat(), "days_left": (deadline - today).days,
        })
    level = "high" if denied >= 100 or c.status == "4" else "medium" if denied > 0 else "clean"
    return {
        "findings": findings, "denied": round(denied, 2), "contractual": round(contractual, 2), "patient_resp": round(patient, 2),
        "estimated_recovery": round(recovery, 2), "denial_risk": round(denied / c.billed, 4) if c.billed else 0.0, "risk_level": level,
        "status_label": CLP_STATUS.get(c.status, c.status), "deadline": deadline.isoformat(), "ahcccs": is_ahcccs(payer_name),
        "lines": [{"number": l.number, "code": l.code, "modifiers": l.modifiers, "billed": l.billed, "paid": l.paid, "units": l.units, "dos": l.dos,
                   "adjustments": [asdict(x) for x in l.adjustments], "rarcs": l.rarcs} for l in c.lines],
    }
