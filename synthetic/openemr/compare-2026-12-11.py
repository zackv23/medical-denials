# Compares OpenEMR 7.0.3's own claim build (its "***" checks, plus pyx12 on the 837P it wrote)
# with the claim checker and the answer key, for the claims loaded by load-and-generate-2026-12-11.php.
# Usage: node --experimental-strip-types synthetic/openemr/checker-flags-2026-12-11.mjs > /tmp/checker.json
#        python3 synthetic/openemr/compare-2026-12-11.py /tmp/checker.json
import json, sys, pathlib, tempfile, logging, io, collections
import pyx12.x12n_document, pyx12.params

here = pathlib.Path(__file__).resolve().parent.parent
oe = json.load(open(here / "results" / "openemr-output-2026-12-11.json"))
checker = json.load(open(sys.argv[1]))
claims = {c["claim_id"]: c for c in json.load(open(here / "data" / "claims-2026-12-11.json"))["claims"]}
log = logging.getLogger("pyx12"); log.setLevel(logging.ERROR)

def pyx12_ok(text):
    with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False) as f:
        f.write(text)
    buf = io.StringIO(); h = logging.StreamHandler(buf); log.addHandler(h)
    try: ok = pyx12.x12n_document.x12n_document(param=pyx12.params.params(), src_file=f.name, fd_997=None, fd_html=None, fd_xmldoc=None)
    except Exception: ok = False
    log.removeHandler(h)
    return bool(ok), sorted({l.split(" ")[-1] for l in buf.getvalue().splitlines() if l.strip()})[:6]

rows, by_rule = [], collections.defaultdict(lambda: {"seeded": 0, "openemr": 0, "openemr_or_pyx12": 0, "checker": 0})
for cid, o in oe.items():
    want = [f for f in claims[cid]["expected"]["flags"] if f.startswith("claim_error:")]
    ok, xerr = pyx12_ok(o["x12"]) if o["x12"] else (False, ["no 837 produced"])
    got = set(checker[cid])
    oe_caught = bool(o["openemr_errors"])
    for f in want:
        r = by_rule[f.split(":")[1]]
        r["seeded"] += 1; r["openemr"] += oe_caught; r["openemr_or_pyx12"] += oe_caught or not ok; r["checker"] += f in got
    rows.append({"claim_id": cid, "seeded": want, "openemr_errors": o["openemr_errors"], "pyx12_valid_on_openemr_837": ok, "pyx12_errors": xerr, "checker": sorted(f for f in got if f.startswith("claim_error:"))})
clean = [r for r in rows if not r["seeded"]]
summary = {
    "claims_loaded": len(rows), "clean": len(clean),
    "clean_with_no_openemr_error": sum(not r["openemr_errors"] for r in clean),
    "clean_openemr_837_valid_in_pyx12": sum(r["pyx12_valid_on_openemr_837"] for r in clean),
    "by_seeded_rule": dict(sorted(by_rule.items())),
}
json.dump({"summary": summary, "claims": rows}, open(here / "results" / "openemr-compare-2026-12-11.json", "w"), indent=1)
print(json.dumps(summary, indent=1))
