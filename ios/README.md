# Proclaim for iOS

SwiftUI app (iOS 17+, iPhone and iPad) for the Proclaim claim-denial precheck API.

- **Precheck:** pick an ANSI X12 837P/837I file in Files; the app sends it to `POST /api/v1/check`, which parses it and returns, per claim, a verdict, each finding with its fix, the CARC/RARC a payer would likely send, and dollars at risk (the recoverable value if fixed before submission).
- **Dashboard:** denied, recovered and open dollars from `/api/summary`.
- **Denials:** upload 835 remittances or denial CSVs (`/api/uploads`), filter by status, move a claim through the workflow, draft and share an appeal letter.
- **Account:** practice details, Clerk profile and security, privacy and support links, in-app account deletion (App Store guideline 5.1.1(v)).
- Sign-in with Clerk (`ClerkKit` + `ClerkKitUI` 1.8.x). First sign-in creates the practice (`/api/onboard`); the HIPAA release must be signed before any claim data is sent.

## Build

```sh
brew install xcodegen          # once
cd ios
./scripts/sync-env.sh          # writes Config/Local.xcconfig from ../.env.master
xcodegen generate
open Proclaim.xcodeproj
```

Settings live in `Config/Proclaim.xcconfig` (public values only) and `Config/Local.xcconfig` (gitignored, generated). Keys read from `.env.master`:

| Key | Use |
| --- | --- |
| `APPLE_TEAM_ID` | Signing team (Apple Developer > Membership) |
| `IOS_BUNDLE_ID` | Defaults to `com.proclaimhealth.app` |
| `CLERK_PUBLISHABLE_KEY` | Defaults to the Proclaim dev instance key |
| `CLERK_FRONTEND_API` | Associated domain for passkeys/AutoFill, e.g. `clerk.proclaim.example` |
| `PROCLAIM_API_BASE_URL` | Defaults to `https://denialops.zvalos.workers.dev` |

## TestFlight

```sh
ios/scripts/testflight.sh               # archive, sign, upload
ios/scripts/testflight.sh --no-upload   # archive and export an .ipa only
```

Signing uses the Apple account in Xcode, or an App Store Connect API key (`ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_PATH`). The build number is a UTC timestamp so every upload is unique.

One-time setup by the account holder:
1. Apple Developer Program membership; note the Team ID.
2. App Store Connect > Apps > New App: bundle ID `com.proclaimhealth.app`, name "Proclaim", primary language English (U.S.).
3. Clerk Dashboard > Native applications: enable the Native API and add the iOS app (App ID Prefix = Team ID, bundle ID above).
4. For App Review, create a demo user and a practice with the HIPAA release signed, and put the login in App Store Connect > App Review Information.

Store listing text, privacy answers and review notes: `AppStore/metadata.md`.
