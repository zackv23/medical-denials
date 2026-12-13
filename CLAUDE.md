# DenialOps (medical-denials) — notes for Claude sessions

## Active build state (2026-12-11)
- Default branch `wzv81/eager-hamilton-pecgbc` (no `main`; deploy workflow runs only on `main`). No PR CI checks.
- PR #3 `precheck-first-check-2026-11-27`: first pre-check (src/precheck.ts). Waits on Zack's review.
- Branch `synthetic-claims-2026-12-11` (stacked on PR #3): src/claimcheck.ts, precheck.ts refinements, eras.ts CARC map, synthetic/.
- PR #1 (specialty support) also edits src/index.ts imports.

## Clerk + Stripe (branch clerk-stripe-billing-2026-12-13, 2026-12-13)
- src/clerk.ts (JWT verify via JWKS/CLERK_JWT_KEY), src/billing.ts (Stripe fetch client, webhook verify, meters, flushUsage), migrations/0002_clerk_stripe.sql (users.clerk_user_id, billing_accounts, usage_ledger, stripe_events).
- public/billing.html; login/signup mount Clerk when /api/config returns a publishable key; app.js sends Clerk Bearer token.
- Clerk dev app app_3NP4DKksrNN5DNaQjRCwrSo9vBK (pk_test_ZGFybGluZy1jYXQtMzI2OS5jbGVyay5hY2NvdW50cy5kZXYk).
- Stripe products/prices are created by scripts/stripe-setup.mjs (no Stripe test account was connected).
- Tests: npm test (legacy, needs BILLING_REQUIRED!=true), CLERK_TEST_PRIVATE_KEY=… npm run test:auth-billing.

## Key paths
- src/precheck.ts — note vs code E/M, add-ons, modifier 25. Visit.diagnoses (ICD-10) is optional input.
- src/claimcheck.ts — checkClaim(claim, { ptp, mue, coverage }) / checkClaimBatch. Not wired to an API route yet.
- src/eras.ts — 835 parser, CARC_MAP, appeal drafts.
- synthetic/ — generator, answer key, forms, screenshots, X12 test files, scores (see synthetic/README.md).

## Rules
- Synthetic data only in this repo: SSN area 666, TEST member IDs, NPIs starting with 9, ISA15 = T.
- CMS NCCI/MUE/LCD files require accepting the AMA/ADA/AHA license; keep them out of this public repo and load at runtime.
- OpenEMR is GPL-3.0: reimplement ideas, do not copy its code.
- tsconfig has allowImportingTsExtensions (claimcheck.ts imports ./precheck.ts so node --experimental-strip-types can run it).

## Env keys
- ENCRYPTION_KEY (wrangler secret), CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID (GitHub Actions secrets).
- Worker secrets: CLERK_PUBLISHABLE_KEY, CLERK_SECRET_KEY, CLERK_JWT_KEY (opt), CLERK_AUTHORIZED_PARTIES (opt), ALLOW_PASSWORD_AUTH, STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_PRICE_PREAUTH, STRIPE_PRICE_OTHER, BILLING_REQUIRED.
