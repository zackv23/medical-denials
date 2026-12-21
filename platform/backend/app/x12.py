"""ANSI X12 5010 837P / 837I parser.

Reads an interchange (ISA ... IEA), detects the delimiters from the ISA header, walks the
HL hierarchy (20 billing provider, 22 subscriber, 23 patient) and returns one ParsedClaim per
CLM segment with its service lines. Pure Python, no external calls.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date


class X12Error(ValueError):
    pass


@dataclass
class Address:
    line1: str = ""
    city: str = ""
    state: str = ""
    zip: str = ""


@dataclass
class Party:
    entity: str = ""  # 1 person, 2 organization
    last_or_org: str = ""
    first: str = ""
    id_qual: str = ""
    id: str = ""
    address: Address = field(default_factory=Address)
    taxonomy: str = ""
    dob: str = ""  # YYYY-MM-DD
    sex: str = ""

    @property
    def name(self) -> str:
        return " ".join(p for p in (self.first, self.last_or_org) if p).strip()


@dataclass
class ServiceLine:
    number: int
    code: str
    qualifier: str  # HC (CPT/HCPCS), NU (revenue only, 837I)
    modifiers: list[str]
    charge: float
    units: float
    unit_type: str
    place_of_service: str = ""
    dx_pointers: list[int] = field(default_factory=list)
    revenue_code: str = ""
    dos_from: str = ""
    dos_to: str = ""
    ndc: str = ""
    line_auth: str = ""


@dataclass
class ParsedClaim:
    form: str  # 837P or 837I
    claim_id: str
    total_charge: float
    facility_code: str
    frequency_code: str
    test_file: bool
    claim_filing_indicator: str = ""  # SBR09
    payer_responsibility: str = ""  # SBR01 P/S/T
    payer: Party = field(default_factory=Party)
    billing_provider: Party = field(default_factory=Party)
    rendering_provider: Party | None = None
    attending_provider: Party | None = None
    referring_provider: Party | None = None
    subscriber: Party = field(default_factory=Party)
    patient: Party = field(default_factory=Party)
    relationship: str = "18"
    diagnoses: list[str] = field(default_factory=list)
    principal_dx: str = ""
    admitting_dx: str = ""
    reason_for_visit_dx: list[str] = field(default_factory=list)
    prior_auth: str = ""
    referral_number: str = ""
    clia_number: str = ""
    payer_claim_control: str = ""
    attachments: list[dict] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)
    onset_date: str = ""
    accident_date: str = ""
    accident_code: str = ""
    statement_from: str = ""
    statement_to: str = ""
    admission_date: str = ""
    patient_status: str = ""
    submitter_date: str = ""
    lines: list[ServiceLine] = field(default_factory=list)
    segments: int = 0

    @property
    def type_of_bill(self) -> str:
        return f"0{self.facility_code}{self.frequency_code}" if self.form == "837I" else ""

    @property
    def first_dos(self) -> str:
        ds = sorted(d for d in (l.dos_from for l in self.lines) if d)
        return ds[0] if ds else self.statement_from


def _d8(v: str) -> str:
    v = v.strip()
    if len(v) >= 8 and v[:8].isdigit():
        try:
            return date(int(v[:4]), int(v[4:6]), int(v[6:8])).isoformat()
        except ValueError:
            return ""
    return ""


def _dates(fmt: str, v: str) -> tuple[str, str]:
    if fmt == "RD8" and "-" in v:
        a, b = v.split("-", 1)
        return _d8(a), _d8(b)
    d = _d8(v)
    return d, d


def _num(v: str) -> float:
    try:
        return float(v)
    except (TypeError, ValueError):
        return 0.0


def tokenize(text: str) -> tuple[list[list[str]], str, bool]:
    raw = text.lstrip("\ufeff").lstrip()
    if not raw.startswith("ISA") or len(raw) < 106:
        raise X12Error("Not an X12 interchange: the file must start with an ISA segment.")
    el = raw[3]
    seg_term = raw[105]
    comp = raw[104]
    isa = raw[:106].split(el)
    test = len(isa) > 15 and isa[15].strip().upper() == "T"
    segs = []
    for s in raw.split(seg_term):
        s = s.strip("\r\n \t")
        if s:
            segs.append(s.split(el))
    return segs, comp, test


def parse_837(text: str) -> tuple[list[ParsedClaim], dict]:
    segs, comp, test = tokenize(text)
    version = ""
    for s in segs:
        if s[0] == "GS" and len(s) > 8:
            version = s[8]
            break
    if not version.startswith("005010X22"):
        st = next((s for s in segs if s[0] == "ST"), None)
        if not st or st[1] != "837":
            raise X12Error("The interchange does not contain an 837 claim transaction (ST*837).")
        version = st[3] if len(st) > 3 else version
    form = "837I" if "X223" in version else "837P"

    claims: list[ParsedClaim] = []
    billing = Party()
    subscriber = Party()
    patient: Party | None = None
    payer = Party()
    sbr: list[str] = []
    relationship = "18"
    claim: ParsedClaim | None = None
    line: ServiceLine | None = None
    current: Party | None = None
    hl_level = ""
    bht_date = ""

    def g(s: list[str], i: int) -> str:
        return s[i].strip() if len(s) > i else ""

    def comps(v: str) -> list[str]:
        return v.split(comp)

    for s in segs:
        tag = s[0]
        if claim is not None:
            claim.segments += 1
        if tag == "BHT":
            bht_date = _d8(g(s, 4))
        elif tag == "ST":
            claim = None
            line = None
        elif tag == "HL":
            hl_level = g(s, 3)
            claim = None
            line = None
            if hl_level == "20":
                billing = Party()
                current = billing
            elif hl_level == "22":
                subscriber = Party()
                payer = Party()
                patient = None
                relationship = "18"
            elif hl_level == "23":
                patient = Party()
        elif tag == "SBR":
            sbr = s
            relationship = g(s, 2) or "18"
        elif tag == "PAT":
            relationship = g(s, 1) or relationship
        elif tag == "NM1":
            code = g(s, 1)
            p = Party(entity=g(s, 2), last_or_org=g(s, 3), first=g(s, 4), id_qual=g(s, 8), id=g(s, 9))
            if code == "85":
                billing.__dict__.update({k: v for k, v in p.__dict__.items() if k not in ("address", "taxonomy")})
                current = billing
            elif code == "IL":
                subscriber.__dict__.update({k: v for k, v in p.__dict__.items() if k != "address"})
                current = subscriber
            elif code == "PR":
                payer = p
                current = payer
            elif code == "QC":
                if patient is None:
                    patient = Party()
                patient.__dict__.update({k: v for k, v in p.__dict__.items() if k != "address"})
                current = patient
            elif claim is not None and code in ("82", "71", "DN", "DK", "77", "DQ", "72", "ZZ"):
                if line is None:
                    if code == "82":
                        claim.rendering_provider = p
                    elif code == "71":
                        claim.attending_provider = p
                    elif code in ("DN", "DK"):
                        claim.referring_provider = p
                current = p
            else:
                current = None
        elif tag == "N3" and current is not None:
            current.address.line1 = g(s, 1)
        elif tag == "N4" and current is not None:
            current.address.city, current.address.state, current.address.zip = g(s, 1), g(s, 2), g(s, 3)
        elif tag == "PRV" and current is not None:
            current.taxonomy = g(s, 3)
        elif tag == "DMG":
            target = patient if (hl_level == "23" and patient is not None) else subscriber
            target.dob = _d8(g(s, 2))
            target.sex = g(s, 3)
        elif tag == "CLM":
            pos = comps(g(s, 5))
            pt = patient if patient is not None else subscriber
            claim = ParsedClaim(
                form=form,
                claim_id=g(s, 1),
                total_charge=_num(g(s, 2)),
                facility_code=pos[0] if pos else "",
                frequency_code=pos[2] if len(pos) > 2 else "",
                test_file=test,
                claim_filing_indicator=g(sbr, 9) if sbr else "",
                payer_responsibility=g(sbr, 1) if sbr else "",
                payer=payer,
                billing_provider=billing,
                subscriber=subscriber,
                patient=pt,
                relationship=relationship if patient is not None else "18",
                submitter_date=bht_date,
            )
            acc = comps(g(s, 11))
            claim.accident_code = ",".join(a for a in acc if a)
            claims.append(claim)
            line = None
            current = None
        elif claim is None:
            continue
        elif tag == "DTP":
            q, d1, d2 = g(s, 1), *_dates(g(s, 2), g(s, 3))
            if line is not None and q == "472":
                line.dos_from, line.dos_to = d1, d2
            elif q == "472":
                for ln in claim.lines:
                    ln.dos_from = ln.dos_from or d1
            elif q == "431":
                claim.onset_date = d1
            elif q == "439":
                claim.accident_date = d1
            elif q == "434":
                claim.statement_from, claim.statement_to = d1, d2
            elif q == "435":
                claim.admission_date = d1
        elif tag == "CL1":
            claim.patient_status = g(s, 3)
        elif tag == "PWK":
            claim.attachments.append({"type": g(s, 1), "transmission": g(s, 2), "control": g(s, 6)})
        elif tag == "NTE":
            claim.notes.append(g(s, 2))
        elif tag == "REF":
            q, v = g(s, 1), g(s, 2)
            if line is not None:
                if q == "G1":
                    line.line_auth = v
                elif q == "X4":
                    claim.clia_number = claim.clia_number or v
                continue
            if q == "G1":
                claim.prior_auth = v
            elif q == "9F":
                claim.referral_number = v
            elif q == "X4":
                claim.clia_number = v
            elif q == "F8":
                claim.payer_claim_control = v
        elif tag == "HI":
            for el in s[1:]:
                c = comps(el.strip())
                if len(c) < 2 or not c[1]:
                    continue
                q, code = c[0], c[1].replace(".", "").upper()
                if q in ("ABK", "BK"):
                    claim.principal_dx = code
                    claim.diagnoses.append(code)
                elif q in ("ABF", "BF"):
                    claim.diagnoses.append(code)
                elif q in ("ABJ", "BJ"):
                    claim.admitting_dx = code
                elif q in ("APR", "PR"):
                    claim.reason_for_visit_dx.append(code)
        elif tag == "LX":
            line = None
            pending_lx = int(_num(g(s, 1))) or len(claim.lines) + 1
            claim.__dict__["_lx"] = pending_lx
        elif tag in ("SV1", "SV2"):
            n = claim.__dict__.pop("_lx", len(claim.lines) + 1)
            if tag == "SV1":
                proc = comps(g(s, 1))
                ptrs = [int(x) for x in comps(g(s, 7)) if x.strip().isdigit()]
                line = ServiceLine(
                    number=n, qualifier=proc[0] if proc else "", code=proc[1] if len(proc) > 1 else "",
                    modifiers=[m for m in proc[2:6] if m], charge=_num(g(s, 2)), unit_type=g(s, 3),
                    units=_num(g(s, 4)), place_of_service=g(s, 5), dx_pointers=ptrs,
                )
            else:
                proc = comps(g(s, 2))
                line = ServiceLine(
                    number=n, revenue_code=g(s, 1), qualifier=proc[0] if proc and proc[0] else "NU",
                    code=proc[1] if len(proc) > 1 else "", modifiers=[m for m in proc[2:6] if m],
                    charge=_num(g(s, 3)), unit_type=g(s, 4), units=_num(g(s, 5)),
                )
            claim.lines.append(line)
            current = None
        elif tag == "LIN" and line is not None:
            if g(s, 2) == "N4":
                line.ndc = g(s, 3)

    meta = {"form": form, "version": version, "test_file": test, "segments": len(segs), "claims": len(claims)}
    if not claims:
        raise X12Error("No CLM (claim) segments found in the 837 file.")
    return claims, meta
