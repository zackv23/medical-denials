#!/usr/bin/env bash
# Rebuilds the synthetic claims, forms, screenshots, X12 files and scores. Run from the repo root.
# Needs: node 22+, python3 with pyx12 (pip install pyx12) and weasyprint or playwright for screenshots.
set -euo pipefail
S=synthetic
node $S/generate-claims-2026-12-11.mjs 1000 20261211
node $S/generate-claims-2026-12-11.mjs 1000 777 holdout-seed777-2026-12-11.json
X12DIR=$(mktemp -d)
node $S/render-forms-2026-12-11.mjs --per-claim "$X12DIR"
python3 $S/screenshot-forms-2026-12-11.py
python3 $S/validate-x12-2026-12-11.py "$X12DIR"
git show origin/precheck-first-check-2026-11-27:src/precheck.ts > "$X12DIR/precheck-before.ts"
N="node --experimental-strip-types --no-warnings"
$N $S/score-2026-12-11.mjs before-2026-12-11 --precheck-only --precheck-file="$X12DIR/precheck-before.ts"
$N $S/score-2026-12-11.mjs holdout-before-2026-12-11 --precheck-only --precheck-file="$X12DIR/precheck-before.ts" --data=holdout-seed777-2026-12-11.json
$N $S/score-2026-12-11.mjs after-2026-12-11
$N $S/score-2026-12-11.mjs holdout-after-2026-12-11 --data=holdout-seed777-2026-12-11.json
$N $S/make-835-2026-12-11.mjs > /dev/null
for f in $S/data/x12/835-test-*.txt; do x12valid "$f" 2>/dev/null | tail -1; done
rm -rf "$X12DIR"
