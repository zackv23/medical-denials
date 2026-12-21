import os
from datetime import date
from pathlib import Path

os.environ["DATABASE_URL"] = "sqlite:///./test-proclaim.db"
os.environ["APP_ACCESS_TOKEN"] = "test-token"
os.environ["CLERK_PUBLISHABLE_KEY"] = ""
Path("test-proclaim.db").unlink(missing_ok=True)

from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402
from app.rules import check_claim, valid_npi  # noqa: E402
from app.x12 import parse_837  # noqa: E402

X12 = Path(__file__).resolve().parents[3] / "synthetic" / "data" / "x12"
H = {"Authorization": "Bearer test-token"}

ISA = "ISA*00*          *00*          *ZZ*SUB            *ZZ*RCV            *261220*1200*^*00501*000000001*0*T*:~"


def mk837(body: str) -> str:
    return ISA + "GS*HC*SUB*RCV*20261220*1200*1*X*005010X222A1~ST*837*0001*005010X222A1~BHT*0019*00*1*20261220*1200*CH~" + body + "SE*1*0001~GE*1*1~IEA*1*000000001~"


def claim_body(fid="MC", payer="MERCY CARE", dob="20200101", sex="F", clm="TST1*150.00***20:B:1", lines="LX*1~SV1*HC:87880*50.00*UN*1***1~DTP*472*D8*20261201~LX*2~SV1*HC:99213*100.00*UN*1***1~DTP*472*D8*20261201~", hi="HI*ABK:J029~", extra=""):
    return ("HL*1**20*1~PRV*BI*PXC*208000000X~NM1*85*2*AZ PEDS*****XX*1234567893~N3*1 MAIN~N4*PHOENIX*AZ*850041234~"
            f"HL*2*1*22*0~SBR*P*18*******{fid}~NM1*IL*1*DOE*JANE****MI*A12345~N3*2 ELM~N4*PHOENIX*AZ*85004~DMG*D8*{dob}*{sex}~"
            f"NM1*PR*2*{payer}*****PI*12345~CLM*{clm}*Y*A*Y*Y~{extra}{hi}NM1*82*1*SMITH*ANN****XX*1234567893~PRV*PE*PXC*208000000X~{lines}")


def test_npi():
    assert valid_npi("1234567893") and not valid_npi("1234567890")


def test_ahcccs_pediatric_rules():
    claims, meta = parse_837(mk837(claim_body()))
    assert meta["form"] == "837P" and claims[0].patient.dob == "2020-01-01"
    r = check_claim(claims[0], today=date(2026, 12, 21))
    rules = {f["rule"] for f in r["findings"]}
    assert {"missing_qw", "clia_missing"} <= rules
    assert r["payer_type"].startswith("AHCCCS")
    assert 0 < r["estimated_recovery"] <= 150


def test_clean_claim():
    claims, _ = parse_837(mk837(claim_body(fid="CI", payer="ACME HEALTH", lines="LX*1~SV1*HC:99213*150.00*UN*1***1~DTP*472*D8*20261201~")))
    r = check_claim(claims[0], today=date(2026, 12, 21))
    assert r["findings"] == [] and r["risk_level"] == "clean" and r["estimated_recovery"] == 0


def test_preventive_age_and_mod25():
    lines = "LX*1~SV1*HC:99385*200.00*UN*1***1~DTP*472*D8*20261201~LX*2~SV1*HC:10060*100.00*UN*1***1~DTP*472*D8*20261201~"
    claims, _ = parse_837(mk837(claim_body(fid="CI", payer="ACME", clm="TST2*300.00***11:B:1", lines=lines, hi="HI*ABK:Z00129~")))
    rules = {f["rule"] for f in check_claim(claims[0], today=date(2026, 12, 21))["findings"]}
    assert {"preventive_age_band", "mod25_missing"} <= rules


def test_timely_filing_ahcccs():
    claims, _ = parse_837(mk837(claim_body(lines="LX*1~SV1*HC:99213*150.00*UN*1***1~DTP*472*D8*20260101~", clm="TST3*150.00***11:B:1")))
    rules = {f["rule"] for f in check_claim(claims[0], today=date(2026, 12, 21))["findings"]}
    assert "timely_filing_expired" in rules


def test_api_flow_837_and_835():
    with TestClient(app) as c:
        assert c.get("/api/health").json()["status"] == "ok"
        assert c.get("/api/stats").status_code == 401
        r = c.post("/api/claims/upload", headers=H, files={"file": ("p.837", (X12 / "837p-test-2026-12-11.txt").read_bytes())})
        assert r.status_code == 200, r.text
        b = r.json()["batch"]
        assert b["kind"] == "pre" and b["claim_count"] == 858 and b["estimated_recovery"] > 0
        r = c.post("/api/claims/upload", headers=H, files={"file": ("m.835", (X12 / "835-test-TSTMCD-2026-12-11.txt").read_bytes())})
        assert r.status_code == 200, r.text
        assert r.json()["batch"]["kind"] == "post" and r.json()["batch"]["denied_total"] > 0
        s = c.get("/api/stats", headers=H).json()
        assert s["pre"]["claims"] == 858 and s["post"]["claims"] == 164
        d = c.get(f"/api/batches/{b['id']}", headers=H).json()
        top = d["claims"][0]
        cd = c.get(f"/api/claims/{top['id']}", headers=H).json()
        assert cd["findings"] and cd["findings"][0]["remediation"]
        assert c.patch(f"/api/claims/{top['id']}", headers=H, json={"status": "fixed"}).json()["status"] == "fixed"
        assert c.post("/api/claims/upload", headers=H, files={"file": ("x.txt", b"hello")}).status_code == 422
        assert c.get(f"/api/claims/{top['id']}", headers={"Authorization": "Bearer nope"}).status_code == 401
