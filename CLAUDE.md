# Proclaim (medical-denials) — notes for Claude sessions

## Accuracy fixes (2026-12-31, branch accuracy-fixes-2026-12-31, stacked on accuracy-eval-2026-12-30)
- 10 new rules in both checkers (src/claimcheck.ts + src/engine.ts RULES; platform/backend/app/rules.py): reporting_only_code, addon_without_primary, invalid_code (format + deleted CPT list), routine_dx_problem_visit (Medicare CO-49), em_units, medicare_after_hours, mod25_missing (claim-level, only without a visit note), ncci_mod_on_em, noc_drug_no_detail, clia_missing; 4 PAIRS (skipped when NCCI PTP tables are loaded); 6 lab NCD coverage entries.
- ClaimError.codes (lines a finding is about) drives engine dollars_at_risk. ClaimLine.note (837 NTE), claim_info.clia (837 REF*X4; "" = known blank, undefined = not sent; parse837 sets "" on 837P lab claims with no X4).
- Platform: missing_npi when org billing has no NM1*82; referral_missing skipped for POS 20/23; missing_ndc only Medicaid (ndc_recommended low elsewhere); accident_info_missing and vfc_modifier low; Z00 removed from 93000 coverage.
- Labels corrected: E/M + 94640 needs -25 (CMS builder asthma_neb, MAC builder nebulizer twin); CMS CMSRF-00129 also expects routine_dx_problem_visit. x12 837 test ignores clia_missing (synthetic 837s have no CLIA) and maps note-only missing_modifier to mod25_missing.
- Second hold-out eval/datasets/build-mac-holdout2-2026-12-31.mjs (150 claims, written after fixes, scored once, rules frozen): either 92% caught, 2.7% false flags. Results eval/results/accuracy-after-fixes-2026-12-31_v2.json; report /mnt/project-files/proclaim/proclaim-accuracy-fixes-2026-12-31.md; workflow image/clip proclaim-workflow-2026-12-31.png/.mp4 (renderer not in repo).
- Still missed: MUE units and QW on non-waived tests (need AMA-licensed CMS tables), platform 4-digit code typo, eligibility/history denials (33% of CGS volume).

## Accuracy eval (2026-12-30, branch accuracy-eval-2026-12-30)
- eval/: run-eval-2026-12-30.mjs scores web engine (src/engine.ts, default config) and platform rules.py (via eval/run-platform.py on X12 837 from eval/lib/to837.mjs) on 4 labeled sets; results in eval/results/accuracy-2026-12-30.json. npm run eval:accuracy.
- eval/datasets/build-mac-top-denials-2026-12-30.mjs: 192 claims from MAC-published top Part B denials (CGS J15 with counts, Noridian JF/JE, FCSO JN).
- eval/score-clinic-files-2026-12-30.mjs (npm run eval:clinic -- --837 ... --835 ...): scores both checkers against a clinic's real 835 answers, locally.
- Headline: MAC set catch web 44%, platform 67%, either 73%; false flags 0/3%. 33% of CGS top-10 denial volume needs eligibility/enrollment data. Report: /mnt/project-files/proclaim/proclaim-accuracy-report-2026-12-30.md.
- Gaps: reporting-only codes, add-on without primary, CPT code validity, lab necessity beyond 15 tests, CARC 49 routine dx; MUE/NCCI need the AMA-licensed CMS tables.

## Claim precheck platform on Railway (2026-12-21) — `platform/`
- FastAPI backend (`platform/backend/app`): x12.py (837P/837I parser), rules.py (49 pre-claim rules, remediation, recovery value),
  era.py (835 post-claim triage: CARC/RARC work paths, appeal deadlines), payers.py (AHCCCS plan detection, AZ windows),
  db.py (SQLAlchemy: batches, claims, audit_events; kind = pre|post), auth.py (Clerk JWT via JWKS; APP_ACCESS_TOKEN fallback), main.py (API + static).
- API: POST /api/claims/upload (auto-detects 837 vs 835), GET /api/stats, /api/batches, /api/batches/{id}, DELETE /api/batches/{id},
  GET/PATCH /api/claims/{id}, GET /api/claims, /api/rules, /api/config, /api/health, /api/docs.
- Next.js 16 static export (`platform/frontend`): / homepage, /login, /signup (Clerk @clerk/react), /dashboard, /batch?id=.
- `platform/Dockerfile` builds both. Config from `.env.master` (git-ignored; `.env.master.example`), env vars win.
- Env keys: DATABASE_URL, CLERK_PUBLISHABLE_KEY, CLERK_JWT_KEY, CLERK_AUTHORIZED_PARTIES, APP_ACCESS_TOKEN, MAX_UPLOAD_MB, CORS_ORIGINS, STATIC_DIR, PORT.
- Railway: project `proclaim` (efb743d9-bd9d-4763-a461-32138bf854d5), service proclaim-web, volume /data, rootDirectory /platform,
  RAILWAY_RUN_UID=0. URL https://proclaim-web-production.up.railway.app. Source branch claim-precheck-platform-2026-12-21 (PR #26).
- Tests: `cd platform/backend && python -m pytest -q tests` (6 pass). CI job `platform` in ci.yml.

## Marketing launch (2026-12-21, branch marketing-launch-2026-12-21, PR #25 stacked on #24)
- public/audit.html: free denial audit page (urgent care + pediatrics). Form POSTs /api/waitlist with role audit_<type>[:<src>]; ?type=urgent_care|pediatrics|primary_care&src=email1 preselects type and tags the source.
- index.html: Free audit nav + CTAs, tier labels now 1 / 2 / 3+ providers (matches bonusForDoctors), #features anchor, meta/OG. public/robots.txt, public/sitemap.xml.
- 2026-12-21 redesign: index.html, login.html, signup.html rebuilt on public/brand.css + public/auth.css (Public Sans, CMS-1500 red #c8202f, navy #12284a), favicon.svg brand mark, CLERK_LOOK appearance in app.js. Pricing copy now matches code (3% prior-auth denials, ⅓ other denied).
- Outreach: 5 Gmail drafts (zvalos@gmail.com) to prospects from Drive sheet proclaim-beta-prospects-npi-2026-12-19_v3; not sent.

## Build state (2026-12-20, branch claim-check-api-2026-12-20)
- PR #5 (rebrand), #7 (deploy-full-app) and #8 (clerk-stripe-billing) were already merged on 2026-12-13. Open: dependabot #21-#23.
- MERGING TO THE DEFAULT BRANCH DEPLOYS TO PRODUCTION (Cloudflare Workers Builds). Only merge with Zack's yes.
- src/engine.ts: agent contract over claimcheck.ts + precheck.ts. RULES catalog (severity critical|high|revenue|compliance, predicted CARC/RARC,
  scope, fix), validateClaim (422 with JSON paths), normalizeClaim, runCheck, checkRequest (claim | claim[] | {claim} | {claims, options}), CLAIM_SCHEMA.
- Routes: GET /api/v1, /api/v1/rules, /api/v1/schema (public); POST /api/v1/check (bearerPractice(): dop_ key or Clerk token; or session).
  CSRF middleware lets /api/v1/* through cross-origin only with a Bearer header. MCP tools added: check_claim, check_claims, list_check_rules, get_claim_schema (server 0.3.0).
- claimcheck.ts new rules: preventive_problem_no_25, age_code_mismatch, vaccine_admin_age, medicare_noncovered_preventive (ageOn()).
- billing.ts: stripeBase(env) honors STRIPE_API_BASE only with sk_test_ keys (local Stripe stand-in for tests).
- Tests: npm run test:engine (2,000 synthetic + 180 CMS real-format, all exact), npm run test:e2e (28 checks: Clerk JWT -> onboard -> HIPAA -> 402 ->
  checkout -> webhook -> $ bonus credit -> /api/v1/check + MCP -> meter events -> portal -> cancel -> 402), npm test (31). CI runs all three.
- synthetic/cms/: CMS 2024 national charges (cms-puf-2024-national-codes-2026-12-20.json), builder, README; data/cms-realformat-2026-12-20.json.
- Network from Claude's cloud sandbox: downloads.cms.gov, www.cms.gov, api.stripe.com and *.clerk.accounts.dev are blocked; data.cms.gov works through Firecrawl.
- Not done / waiting on Zack: a Stripe test account for Proclaim (only the two live Big Bank Bonus accounts are connected; Proclaim must stay separate);
  CLERK_SECRET_KEY + Stripe test keys as Worker secrets; CMS NCCI/MUE files need the AMA license accepted; ICD-10 billable/deleted-code check needs the code table.

## Deployment state (2026-12-13)
- Product name on all pages: Proclaim (Medical Care Protocol). Worker name stays `denialops`.
- Cloudflare account 942e50de2b259c5d0290bb04b5821ebe, workers.dev subdomain `zvalos` -> https://denialops.zvalos.workers.dev
- D1 `denialops` id 7e8ef4aa-75ac-4321-b903-ace2d1e07016 (ENAM); 0001_init.sql applied and recorded in d1_migrations.
- R2 is NOT enabled on the account, so the FILES binding is removed from wrangler.jsonc and `Env.FILES` is optional.
  Uploads are parsed/imported; original files are not stored; /api/files/:id/download returns 404 with a message.
- GET /api/health reports database, migrations, file_storage, credential_encryption.
- public/protocol.html documents the MCP endpoint and tools; every landing-page link points at a real page.
- login.html honors ?next= (same-origin path only); app.js me() sends 401s to /login.html?next=<path>.
- Branch deploy-full-app-2026-12-13. Smoke test (npm test against wrangler dev): 31/31 pass.

## Active build state (2026-12-11)
- Default branch `wzv81/eager-hamilton-pecgbc` (no `main`). Production deploy: Cloudflare Workers Builds trigger "Deploy default branch" (repo connection to zackv23/medical-denials) runs `npm run typecheck`, then D1 migrations --remote and `wrangler deploy` on every push to this branch. deploy.yml is manual (workflow_dispatch) only; it needs GitHub secrets that are not set. No PR CI checks.
- PR #3 `precheck-first-check-2026-11-27`: first pre-check (src/precheck.ts). Waits on Zack's review.
- Branch `synthetic-claims-2026-12-11` (stacked on PR #3): src/claimcheck.ts, precheck.ts refinements, eras.ts CARC map, synthetic/.
- PR #1 (specialty support) also edits src/index.ts imports.

## Clerk + Stripe (branch clerk-stripe-billing-2026-12-13, 2026-12-13)
- src/clerk.ts (JWT verify via JWKS/CLERK_JWT_KEY), src/billing.ts (Stripe fetch client, webhook verify, meters, flushUsage), migrations/0003_clerk_stripe.sql (users.clerk_user_id, billing_accounts, usage_ledger, stripe_events).
- public/billing.html; login/signup mount Clerk when /api/config returns a publishable key; app.js sends Clerk Bearer token.
- Clerk dev app app_3NP4DKksrNN5DNaQjRCwrSo9vBK (pk_test_ZGFybGluZy1jYXQtMzI2OS5jbGVyay5hY2NvdW50cy5kZXYk).
- Stripe products/prices are created by scripts/stripe-setup.mjs (no Stripe test account was connected).
- Tests: npm test (legacy, needs BILLING_REQUIRED!=true), CLERK_TEST_PRIVATE_KEY=… npm run test:auth-billing.

## Key paths
- src/precheck.ts — note vs code E/M, add-ons, modifier 25. Visit.diagnoses (ICD-10) is optional input.
- src/claimcheck.ts — checkClaim(claim, { ptp, mue, coverage }) / checkClaimBatch. Served through src/engine.ts (/api/v1/check, MCP check_claim).
- src/eras.ts — 835 parser, CARC_MAP, appeal drafts.
- synthetic/ — generator, answer key, forms, screenshots, X12 test files, scores (see synthetic/README.md).
- .github/workflows/ci.yml (2026-12-13) — runs on every PR and on push to the default branch: typecheck, test:precheck, test:synthetic (gate: score-after must stay 100% exact/precision/recall), npm audit --audit-level=high --omit=dev, local D1 migrations + npm test against wrangler dev. No secrets used.
- .github/dependabot.yml — weekly npm + Actions updates, targeting the default branch.

## Rules
- Synthetic data only in this repo: SSN area 666, TEST member IDs, NPIs starting with 9, ISA15 = T.
- CMS NCCI/MUE/LCD files require accepting the AMA/ADA/AHA license; keep them out of this public repo and load at runtime.
- OpenEMR is GPL-3.0: reimplement ideas, do not copy its code.
- tsconfig has allowImportingTsExtensions (claimcheck.ts imports ./precheck.ts so node --experimental-strip-types can run it).

## Env keys
- ENCRYPTION_KEY (wrangler secret), CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID (GitHub Actions secrets).
- Worker secrets: CLERK_PUBLISHABLE_KEY, CLERK_SECRET_KEY, CLERK_JWT_KEY (opt), CLERK_AUTHORIZED_PARTIES (opt), ALLOW_PASSWORD_AUTH, STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_PRICE_PREAUTH, STRIPE_PRICE_OTHER, BILLING_REQUIRED.
- Test-only: STRIPE_API_BASE (ignored unless STRIPE_SECRET_KEY is sk_test_…).
