# Proclaim — Medical Care Protocol (Cloudflare Workers)

One Worker serves the static site (`public/`), the JSON API, and a remote MCP server. Storage: **D1** (data), **R2** (uploaded files).

## Pages
| Page | Purpose |
|---|---|
| `/` | Hero + year-end sign-up bonus ($1,000 / 1 doctor · $2,500 / 2 doctors · $5,000 / 3+ doctors, through 2026-12-31) |
| `/signup.html`, `/login.html` | Create account / log in (PBKDF2 passwords, HttpOnly session cookie) |
| `/account.html` | Log out, create a new account, **delete account** (password + typed DELETE; wipes DB rows and R2 files) |
| `/hipaa.html` | HIPAA release + BAA acknowledgment with e-signature (required before uploads/ingest/MCP) |
| `/dashboard.html` | Onboarding checklist + claims tracking (status workflow, appeal drafts) |
| `/upload.html` | Upload X12 835 / CSV / remittance documents; add single claims |
| `/integrations.html` | **EZ Quick Connect** (7-day link + ingest credentials) and **MCP tokens** |
| `/connect/<token>` | Public, token-gated page where the practice's EHR/billing admin submits integration credentials (AES-GCM encrypted) |

## Billing & bonus
Fees = 3% of denied pre-auth claims (CARC 15/197/198) + ⅓ of all other denied claims. The sign-up bonus matches fees dollar for dollar as billing credit, capped at the tier ($1,000 / $2,500 / $5,000). Computed in `feesAndCredit()` (`src/lib.ts`); shown on the dashboard. Currently based on denied amounts, not recovered amounts.

## Sign-in (Clerk)
When `CLERK_PUBLISHABLE_KEY` is set, `/login.html` and `/signup.html` mount Clerk's sign-in/sign-up components (clerk-js loaded from the instance's Frontend API). After the first Clerk sign-up the user enters practice details once (`POST /api/onboard`), which creates the practice and links it to the Clerk user (`users.clerk_user_id`). The Worker verifies Clerk session tokens itself (RS256 against the instance JWKS, or `CLERK_JWT_KEY`), from `Authorization: Bearer` or the `__session` cookie, checking `exp`/`nbf`, `iss` and `azp`. Legacy email/password routes return 410 unless `ALLOW_PASSWORD_AUTH=true`; existing password sessions keep working. Without any Clerk config the app behaves exactly as before.

Clerk dev app: **Proclaim (Medical Care Protocol)** (`app_3NP4DKksrNN5DNaQjRCwrSo9vBK`). Production needs a Clerk production instance on the real domain.

## Billing (Stripe)
Usage-based subscription that mirrors `feesAndCredit()`:
- Meter `proclaim_preauth_denied_cents` × 0.03¢/unit = **3%** of denied pre-auth claims (CARC 15/197/198)
- Meter `proclaim_other_denied_cents` × 0.333333333333¢/unit = **⅓** of all other denied claims
- The sign-up bonus is added once as a Stripe customer-balance credit when Checkout completes, so Stripe draws it down against invoices.

Every imported denial writes one `usage_ledger` row per (practice, claim, CARC) on first import only, then `flushUsage()` sends unreported rows as meter events (stable `identifier`, idempotency key) once the practice has an active subscription. An optional cron (`scheduled()`) retries. Routes: `GET /api/billing`, `POST /api/billing/checkout`, `POST /api/billing/portal`, `POST /api/stripe/webhook` (signature-verified, idempotent on event id). Page: `/billing.html`. With `BILLING_REQUIRED=true`, uploads, ingest and MCP return 402 until the subscription is active.

Setup (test mode): `STRIPE_SECRET_KEY=sk_test_… npm run stripe:setup -- --webhook-url https://<worker>/api/stripe/webhook`, then `npx wrangler secret put` each of `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PREAUTH`, `STRIPE_PRICE_OTHER`, `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`. Enable the customer portal in the Stripe dashboard (test mode) for "Manage billing".

## MCP
`POST /mcp` (Streamable HTTP, JSON-RPC, `Authorization: Bearer dop_…` per-practice API key, or a signed-in user's Clerk session token). Tools: `get_summary`, `list_claims`, `get_claim`, `update_claim_status`, `add_denial`, `parse_835`, `draft_appeal`, `list_connections`.
```bash
claude mcp add --transport http proclaim https://<your-worker>/mcp --header "Authorization: Bearer <token>"
```

## Ingest API (for connected systems)
`POST /api/ingest` with `X-Ingest-Key: dopi_…` and body = raw 835 text or `{"claims":[{"claim_id","carc","denied"}]}`.

## Run locally
```bash
npm install
cp .dev.vars.example .dev.vars   # set ENCRYPTION_KEY (openssl rand -base64 32)
npm run db:migrate:local
npm run dev                      # http://localhost:8787
npm test                         # end-to-end smoke test against the dev server
```

## Deploy
```bash
npx wrangler d1 create denialops          # paste database_id into wrangler.jsonc
npx wrangler r2 bucket create denialops-files
npx wrangler secret put ENCRYPTION_KEY
npm run db:migrate:remote && npm run deploy
```

## Before real PHI — required
This is a working scaffold, **not** a HIPAA-compliant production system yet:
- Execute a **BAA with Cloudflare** (and confirm which products are covered) before storing PHI.
- Have a healthcare attorney review `HIPAA_FORM_TEXT` in `src/lib.ts` (it is a template) and the bonus terms.
- Add login rate limiting (Cloudflare WAF/Turnstile), email verification, password reset, MFA, and a data-retention policy (HIPAA records are generally kept 6 years; account deletion here hard-deletes everything).
- EHR/billing "quick connect" stores encrypted credentials and exposes an ingest endpoint; vendor-specific connectors (Epic FHIR, athenahealth, Waystar, …) are not built yet.

## CI/CD (GitHub Actions → Cloudflare)
`.github/workflows/deploy.yml` runs on every push to `main` (or manually): typecheck, apply D1 migrations, `wrangler deploy`.
One-time setup:
1. Create the D1 database and R2 bucket (see Deploy) and put the real `database_id` in `wrangler.jsonc`.
2. `npx wrangler secret put ENCRYPTION_KEY`
3. In GitHub → Settings → Secrets and variables → Actions, add `CLOUDFLARE_API_TOKEN` (template "Edit Cloudflare Workers" + D1 Edit + R2 Edit) and `CLOUDFLARE_ACCOUNT_ID`.

## Pre-submission check (first check, 2026-11-27)
Catches the gap between the visit note and the claim before it goes out. Rules-based; every flag quotes the note text it relies on. Suggestions only: a certified coder or the clinician confirms each change.
- **Visit level:** E/M level from medical decision making (problems, data, risk; 2 of 3) or total time, whichever is higher, vs the billed 99202-99215. Flags under- and over-coding.
- **Missed add-ons:** documented but not billed: rapid strep/flu/COVID/mono, urinalysis, glucose, EKG, IM injections + J-codes (ketorolac, ceftriaxone, dexamethasone), nebulizer, ankle/wrist/chest x-ray, splints, simple laceration repair, I&D.
- **Modifier 25:** E/M billed with a same-day procedure but without -25.
- Negation-aware: "rapid strep not performed, patient declined" and "no fever" are not counted.

`POST /api/precheck` (logged in, HIPAA release signed) with `{ "visits": [{ "visit_id", "patient_type": "new"|"established", "billed": ["99213"], "note": "...", "minutes"?: 32 }] }`. Nothing is stored.

Try it on made-up visits: `npm run test:precheck` (samples in `samples/precheck-visits-2026-11-27.json`).

## Claim scrubber and synthetic test claims (2026-12-11)
`src/claimcheck.ts` adds claim-level edits (CMS-1500/837P and UB-04/837I), Medicare medical-necessity rules and NCCI/MUE engines on top of the pre-check.
`synthetic/` holds 1,000 made-up test claims with an answer key, rendered forms, screenshots, 837/835 test files and scores. See `synthetic/README.md`.
`npm run test:synthetic` scores the checker against the answer key.

## Claim-check API for AI agents (2026-12-20)
`src/engine.ts` wraps the scrubber and pre-check in a stable contract for agents. Nothing is stored.
- `POST /api/v1/check` (Bearer `dop_…` key, Clerk token or browser session; HIPAA release signed; 402 when `BILLING_REQUIRED=true` and no subscription). Body: a claim, an array, `{ claim }` or `{ claims: [...], options?: { ncci_ptp, mue } }`, up to 500.
- Each claim gets `verdict` (`ready` | `fix_before_submit` | `review`), `denial_risk`, `dollars_at_risk`, `predicted_carcs`, and findings with rule, severity, field, likely CARC/RARC, affected lines, dollars at risk and the fix. Bad input returns 422 with JSON paths.
- Public: `GET /api/v1` (discovery), `/api/v1/rules` (rules catalog), `/api/v1/schema` (claim JSON Schema).
- MCP tools: `check_claim`, `check_claims`, `list_check_rules`, `get_claim_schema`.
- New rules: preventive + problem visit without modifier 25, preventive code vs age band, 90460/90461 on patients 19+, routine preventive visit billed to Medicare.

Tests: `npm run test:engine` (2,000 synthetic claims + 180 real-format CMS claims), `npm run test:e2e` (Clerk sign-in → Stripe test-mode checkout → webhook → checks → metering → cancel, against local stand-ins).

## Real-format test claims from CMS data (2026-12-20)
`synthetic/cms/`: codes and 2024 national average submitted charges from CMS's public "Medicare Physician & Other Practitioners by Geography and Service" file (`cms-puf-2024-national-codes-2026-12-20.json`), with real ICD-10-CM codes per visit type and errors from published CMS/NCCI/CPT rules. People, IDs and NPIs are fake. Rebuild with `npm run build:cms-testset`.
