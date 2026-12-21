#!/usr/bin/env bash
# Builds a signed Release archive and uploads it to App Store Connect (TestFlight).
# Needs: Xcode 26+ signed in to the Apple Developer account (Xcode > Settings > Accounts), or an App Store Connect API key:
#   ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH (path to AuthKey_XXXX.p8).
# The app record (bundle ID) must already exist in App Store Connect.
# Usage: ios/scripts/testflight.sh            # archive + upload
#        ios/scripts/testflight.sh --no-upload # archive + export an .ipa into ios/build/export
set -euo pipefail
cd "$(dirname "$0")/.."
upload=1; [ "${1:-}" = "--no-upload" ] && upload=0

command -v xcodegen >/dev/null || { echo "Installing XcodeGen"; brew install xcodegen; }
IOS_BUILD_NUMBER="${IOS_BUILD_NUMBER:-$(date -u +%Y%m%d%H%M)}" ./scripts/sync-env.sh
grep -q DEVELOPMENT_TEAM Config/Local.xcconfig || { echo "Set APPLE_TEAM_ID in .env.master (Apple Developer > Membership > Team ID)."; exit 1; }
xcodegen generate

auth=()
if [ -n "${ASC_KEY_ID:-}" ]; then
  auth=(-authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID" -authenticationKeyPath "$ASC_KEY_PATH")
fi

rm -rf build/Proclaim.xcarchive build/export
xcodebuild -project Proclaim.xcodeproj -scheme Proclaim -configuration Release \
  -destination 'generic/platform=iOS' -archivePath build/Proclaim.xcarchive \
  -allowProvisioningUpdates ${auth[@]+"${auth[@]}"} archive | tail -25

dest=export; [ $upload = 1 ] && dest=upload
/usr/libexec/PlistBuddy -c "Set :destination $dest" Config/ExportOptions.plist
xcodebuild -exportArchive -archivePath build/Proclaim.xcarchive -exportPath build/export \
  -exportOptionsPlist Config/ExportOptions.plist -allowProvisioningUpdates ${auth[@]+"${auth[@]}"} | tail -25
/usr/libexec/PlistBuddy -c "Set :destination upload" Config/ExportOptions.plist
[ $upload = 1 ] && echo "Uploaded. The build shows in App Store Connect > TestFlight after processing (about 10-30 minutes)." || echo "Exported to ios/build/export"
