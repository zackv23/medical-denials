# Synthetic test claims (2026-12-11)

1,000 made-up claims (858 CMS-1500 / 837P, 142 UB-04 / 837I) with an answer key, used to test and tune the claim checker
(`src/precheck.ts` + new `src/claimcheck.ts`). A second 1,000 (seed 777) is a held-out set.

**Everything is fake.** SSNs use area 666 (never issued). Member and group IDs start with `TEST`. Payers are fictional and end in `(TEST)`.
NPIs pass the check digit but start with 9 (real NPIs start with 1 or 2). EINs start with 00, phones are 555-01xx, NDCs use labeler 99999.
Every claim has `test_claim: true`, every X12 file has ISA15 = `T`, and every form carries a "TEST CLAIM · DO NOT SUBMIT" watermark.
Never send any of it to a payer, clearinghouse or portal.

## Results

| Set | Checker | Exact match | Precision | Recall |
|---|---|---|---|---|
| Main 1,000 | before (PR #3 pre-check only) | 36.8% | 59.0% | 28.6% |
| Main 1,000 | after (pre-check + claim scrubber) | 100% | 100% | 100% |
| Held-out 1,000 (seed 777) | before | 38.1% | 60.4% | 27.5% |
| Held-out 1,000 (seed 777) | after | 100% | 100% | 100% |

Before: E/M under-code flags were right 38.7% of the time (146 false flags), over-code 69.9%. Claim-level errors were not checked at all.
Per-check numbers: `results/score-*.json`.

Caveat: the visit notes and the rules were both written here, so 100% means the rules match AMA/CMS logic on these phrasings.
Real dictated notes will still need a pilot with a certified coder.

### Second checks
- **pyx12 4.1.0 (BSD):** all 279 clean 837s pass X12 5010 validation; pyx12 alone rejects 178 of the 721 claims with seeded errors
  (it checks format, not coding or payer rules). All six synthetic 835s pass. `results/pyx12-2026-12-11.json`.
- **OpenEMR 7.0.3 (GPL-3.0, local Docker test install):** 75 claims loaded into OpenEMR and built by its own 837P generator.
  All 25 clean claims built with no OpenEMR error and pass pyx12. Of 55 seeded errors, OpenEMR's checks caught 15 and the claim checker 55.
  `openemr/`, `results/openemr-compare-2026-12-11.json`.
- **835 remittances:** `make-835-2026-12-11.mjs` makes payer answers with real CARC/RARC codes and parses them with the repo's
  `src/eras.ts`. 553 claims denied; the checker flagged 517 of them before submission (all with a claim error behind them).
  The other 36 are denials no claim check can see (coverage ended, no prior auth, another payer primary, non-covered benefit).
  17 more never reach the payer (no payer ID). Under-coding and missed add-ons never show in an 835: 116 under-coded claims
  ($7,080 in test charges) and $5,326 of unbilled add-ons only show up on the front end. `results/835-compare-2026-12-11.json`.

## What changed in the checker
- **E/M (precheck.ts):** AMA 2021 definitions. Fever or body aches in a minor illness (strep, flu) is low, not moderate.
  Moderate needs a systemic illness (pneumonia, pyelonephritis, dehydration, febrile cellulitis/UTI), a flare, 2+ chronic
  conditions, a fracture, or 3+ problems. Uses ICD-10 codes when given. Assessment no longer swallows the plan text.
  Negation fixed ("no respiratory distress"). Each send-out lab counts as its own test. Interpretation of an x-ray or EKG
  billed here no longer counts as independent. Refills and in-clinic IM drugs count as prescription drug management.
- **Add-ons:** POC A1c 83036, Tdap 90715 + admin 90471, laceration repair code from the documented length,
  x-ray code from the documented views.
- **Claim scrubber (claimcheck.ts):** NPI check digit, member ID, DOB vs DOS, ICD-10 format and 7th character, diagnosis
  pointers, place of service, total vs lines, Medicare timely filing, code pairs, modifier 25 on a non-E/M code, QW on
  CLIA-waived tests, duplicate lines; UB-04 bill type, revenue codes, HCPCS on outpatient revenue codes, patient status,
  statement dates, reason-for-visit diagnosis.
- **Taken from OpenEMR (ideas reimplemented, no GPL code copied):** missing demographics, ZIP 5/9 (billing provider 9),
  rendering taxonomy, payer ID, zero charges, NDC on Medicaid drug lines.
- **Medicare rule sources:** medical necessity for 15 in-office tests (`COVERAGE`, self-written from NCD/LCD logic);
  NCCI procedure-to-procedure and MUE engines that read the CMS quarterly files (`loadNcciPtp`, `loadMue`).
  CMS serves those files, and the LCD code lists, only after accepting the AMA/ADA/AHA license, so the scores here use a
  placeholder table (`rules/ncci-mue-test-table-2026-12-11.json`, not CMS values). CPT-bearing CMS tables should not go
  in this public repo.
- **835 parser (eras.ts):** CARC 4, 5, 22, 27, 31, 146, 151, 181, 236 and B7 now map to a category and next step
  instead of "Other denial".

## Sources (public, no login)
- NUCC 1500 Claim Form Reference Instruction Manual v8 (2020-07): https://www.nucc.org/images/stories/PDF/1500_claim_form_instruction_manual_2020_07-v8.pdf
- CMS MLN006976, Medicare billing CMS-1500 and 837P: https://cms.gov/files/document/mln006976-medicare-billing-cms-1500-837p.pdf
- Cigna 5010 837P companion guide: https://www.cigna.com/sites/default/files/docs/a9/5010-837P-companion-guide.pdf
- Montana Medicaid CMS-1500 and UB-04 sample instructions: https://securemedicaidprovider.mt.gov/docs/forms/CMS-1500SamplePaperClaimInstructions2025.pdf ,
  https://securemedicaidprovider.mt.gov/docs/forms/ub04bwsample06082015.pdf
- CMS NCCI PTP edits page: https://www.cms.gov/medicare-medicaid-coordination/national-correct-coding-initiative-ncci/ncci-medicare/medicare-ncci-procedure-procedure-ptp-edits
- No payer or vendor publishes filled-in real claims, even de-identified, so the templates follow the field rules above.

## Files
- `scenarios-2026-12-11.mjs`: 26 visit types (ICD-10 / CPT / HCPCS) and the AMA E/M answer key.
- `generate-claims-2026-12-11.mjs`: builds the claims and seeds errors. `data/claims-2026-12-11.json`, `data/holdout-seed777-2026-12-11.json`.
- `render-forms-2026-12-11.mjs`: CMS-1500 and UB-04 HTML (`templates/`), 837P/837I files (`data/x12/`).
- `screenshot-forms-2026-12-11.py`: PNGs in `screenshots/`.
- `validate-x12-2026-12-11.py`: pyx12 per claim. `score-2026-12-11.mjs`: scoring. `make-835-2026-12-11.mjs`: 835s and denial comparison.
- `openemr/`: loader for a local OpenEMR test install and the comparison.
- `run-all-2026-12-11.sh`: rebuild everything except OpenEMR.
