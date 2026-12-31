# Proclaim accuracy evaluation (2026-12-30)

Scores both checkers on labeled claims and prints catch rate, false-flag rate, precision, CARC match and dollars caught, with 95% intervals.
- **web**: Cloudflare Worker engine (`src/engine.ts`, `/api/v1/check`, MCP `check_claim`), default config (no licensed NCCI/MUE tables). A flag = a critical or high finding.
- **platform**: Railway platform rules (`platform/backend/app/rules.py`), run on each claim written as an X12 837 file. A flag = a high or medium finding.

Run: `npm run eval:accuracy` (needs python3). Output: `eval/results/accuracy-2026-12-30.json`.

## Labeled sets
| Set | Claims | Where the labels come from | Independent of the rules? |
|---|---|---|---|
| `mac_top_denials` | 192 (96 errors + 96 clean twins) | Top Part B denial reasons published by CGS J15 (with counts), Noridian JF and JE, First Coast JN. Built in `eval/datasets/` before scoring. | Yes, for both checkers |
| `cms_realformat` | 180 | Real codes + CMS 2024 charges, one published CMS/NCCI/CPT rule broken per error claim | No for web (written with its rules); yes for platform |
| `synthetic_835` | 1,000 | Simulated payer 835s, incl. 36 denials no claim can show | No for web (tuned on it) |
| `synthetic_holdout` | 1,000 | Generator answer key, different seed | Partly |

### 2026-12-31 hold-outs
- `mac-holdout-2026-12-31.json` (120): new codes and situations, written before the accuracy fixes (but visible while writing them).
- `mac-holdout2-2026-12-31.json` (150): written after the fixes and scored once; no rule changed after scoring. This is the honest number.
- `EVAL_OUT=<name>.json` sets the results file name (never overwrite earlier results).

## Real files (the test that counts)
`npm run eval:clinic -- --837 sent.837 --835 remit.835` scores both checkers against the payer's own answers (835 CLP01 = 837 CLM01).
Run it locally on a pilot clinic's files: they hold PHI and nothing leaves the machine. Demo on the synthetic X12 files in `synthetic/data/x12/`.

## Not used, and why
- CMS NCCI PTP and MUE files: served only after accepting the AMA/ADA/AHA license (needs Zack's yes). Without them MUE/NCCI checks run only on a few built-in pairs.
- CMS DE-SynPUF: synthetic, ICD-9 era (2008-2010), and downloads.cms.gov is blocked from the build sandbox.
- No public data set has real claims with real payer decisions (that is PHI), so real accuracy needs a pilot clinic's 837 + 835 files.
