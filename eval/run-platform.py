"""Run the Railway platform's pre-claim rules (platform/backend/app/rules.py) on an 837 file and print JSON findings per claim.

Usage: python3 eval/run-platform.py FILE.837 [--today YYYY-MM-DD]
Output: {"<CLM01>": {"claim_id": ..., "findings": [{rule, severity, carc, probability, charge_at_risk}], "denial_risk": ...}}
"""
import json, sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "platform" / "backend"))
from app.x12 import parse_837  # noqa: E402
from app.rules import check_claim  # noqa: E402

path = sys.argv[1]
today = date.fromisoformat(sys.argv[sys.argv.index("--today") + 1]) if "--today" in sys.argv else None
claims, _meta = parse_837(Path(path).read_text())
out = {}
for c in claims:
    # Score as of the day the claim was built (BHT04), the way the clinic would run it before sending.
    as_of = today or (date.fromisoformat(c.submitter_date) if c.submitter_date else None)
    r = check_claim(c, today=as_of)
    out[c.claim_id] = {
        "findings": [{k: f[k] for k in ("rule", "severity", "carc", "probability", "charge_at_risk", "category")} for f in r["findings"]],
        "denial_risk": r["denial_risk"], "total": c.total_charge,
    }
print(json.dumps(out))
