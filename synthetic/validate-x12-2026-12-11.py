# Validates each synthetic 837 claim with pyx12 (BSD license; pip install pyx12) and records the X12 errors per claim.
# Usage: node synthetic/render-forms-2026-12-11.mjs --per-claim /tmp/x12claims
#        python3 synthetic/validate-x12-2026-12-11.py /tmp/x12claims
import sys, json, logging, pathlib, io
import pyx12.x12n_document, pyx12.params

src = pathlib.Path(sys.argv[1])
here = pathlib.Path(__file__).resolve().parent
claims = {c["claim_id"]: c for c in json.load(open(here / "data" / "claims-2026-12-11.json"))["claims"]}
out = {}
log = logging.getLogger("pyx12")
log.setLevel(logging.ERROR)
for f in sorted(src.glob("*.txt")):
    buf = io.StringIO()
    h = logging.StreamHandler(buf); h.setLevel(logging.ERROR); log.addHandler(h)
    params = pyx12.params.params()
    try:
        ok = pyx12.x12n_document.x12n_document(param=params, src_file=str(f), fd_997=None, fd_html=None, fd_xmldoc=None)
    except Exception as e:
        ok, buf = False, io.StringIO(f"exception {e}")
    log.removeHandler(h)
    errs = sorted({l.split(" ", 1)[1].strip() if " " in l else l for l in buf.getvalue().splitlines() if l.strip()})
    out[f.stem] = {"valid": bool(ok), "errors": errs}

clean = [k for k, v in out.items() if not claims[k]["expected"]["flags"]]
seeded = [k for k, v in out.items() if claims[k]["expected"]["flags"]]
summary = {
    "claims": len(out),
    "clean_claims_valid": sum(out[k]["valid"] for k in clean), "clean_claims": len(clean),
    "seeded_claims_rejected": sum(not out[k]["valid"] for k in seeded), "seeded_claims": len(seeded),
}
by_rule = {}
for k in seeded:
    for e in claims[k]["expected"]["flags"]:
        r = by_rule.setdefault(e.split(":")[0] if not e.startswith("claim_error") else e, [0, 0])
        r[1] += 1; r[0] += (not out[k]["valid"])
summary["rejected_by_seeded_error"] = {k: f"{v[0]}/{v[1]}" for k, v in sorted(by_rule.items())}
(here / "results").mkdir(exist_ok=True)
json.dump({"summary": summary, "claims": out}, open(here / "results" / "pyx12-2026-12-11.json", "w"), indent=1)
print(json.dumps(summary, indent=1))
