# App Store Connect listing: Proclaim

**Name:** Proclaim
**Subtitle (30):** Claim denial precheck
**Category:** Medical (secondary: Business)
**Age rating:** 4+ (no objectionable content). Medical/treatment information: None.
**Price:** Free (the service is billed to practices on the web; the app sells nothing)
**Privacy policy URL:** https://denialops.zvalos.workers.dev/privacy.html
**Support URL:** https://denialops.zvalos.workers.dev/support.html
**Copyright:** 2026 Proclaim

**Promotional text (170):**
Check 837 claim files before you submit. See every likely denial, the payer reason code, the fix, and the dollars you keep by fixing it first.

**Keywords (100):**
claim,denial,837,billing,coding,CPT,ICD-10,RCM,EDI,clearinghouse,urgent care,pediatrics,primary care

**Description:**
Proclaim catches claim denials before they happen. Built for primary care, pediatric and urgent care practices.

Choose an ANSI X12 837P or 837I claim file exported from your EHR, practice management system or clearinghouse. Proclaim parses every claim and checks it against payer and coding rules:

• Missing or invalid data payers reject on: member ID, NPI and taxonomy, diagnosis pointers, place of service, totals, statement dates
• CPT and ICD-10 mismatches: tests without a supporting diagnosis, codes that are not billed together, units over the limit, injury codes missing their 7th character
• Payer rules: CLIA-waived tests without QW, Medicaid drug lines without an NDC, Medicare timely filing and preventive-visit rules
• Pediatric and preventive rules: preventive codes that don't match the patient's age, vaccine counseling codes, problem visits on the same day as a well visit

For each claim you get a verdict (ready, fix before submit, or review), the reason code the payer would likely send back, a plain-language fix, and the dollars at risk: the value you recover by fixing it before submission.

Track denials too: upload 835 remittances, move each denied claim through review, appeal and payment, and draft an appeal letter to share.

Claim data is sent only after your practice signs a HIPAA release. Claim files you check are not stored. Findings are suggestions for a certified coder or clinician to confirm.

## App Privacy (nutrition label)
Data used to track you: None.
Data linked to you:
- Contact Info > Email Address, Name — App Functionality
- Health & Fitness > Health (claims contain diagnosis and procedure codes) — App Functionality
- Identifiers > User ID — App Functionality
Not collected: location, contacts, browsing, purchases, usage data, diagnostics, advertising data.

## Export compliance
Uses only standard HTTPS/TLS from the OS: ITSAppUsesNonExemptEncryption = NO (already in Info.plist).

## App Review notes
Proclaim is a business tool for medical billing staff at primary care, pediatric and urgent care practices. It has no in-app purchases; practices subscribe on the web.

Demo account (practice already set up, HIPAA release signed):
- Tap "Sign in", enter appreview+clerk_test@example.com, then enter the code 424242 (no email is sent; this test code always works for this account).

To try the precheck: Precheck tab > "Try a sample file". It checks 25 synthetic test claims (ANSI X12 837P, test indicator T). Tap any claim for its findings, fixes, likely payer reason codes and dollars at risk.
All data in the demo account is synthetic. No real patients.
Account deletion: Account tab > "Delete account and practice data".

## Screenshots needed
6.9" iPhone (1320 x 2868) and 13" iPad (2064 x 2752): Welcome, Precheck results, Claim detail, Dashboard, Denials.
