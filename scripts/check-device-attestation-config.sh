#!/usr/bin/env bash
# Store builds must ship able to attest, so turning on enforcement never needs a
# new release. With --strict any gap fails the run; without it each gap is a CI
# warning. Values are never printed.
set -euo pipefail
cd "$(dirname "$0")/.."

strict=0
if [ "${1:-}" = "--strict" ]; then strict=1; fi

problems=()

number=$(grep -E '^PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER=' .env.mainnet | tail -n 1 | cut -d= -f2- | tr -d "\"' \r" || true)
if ! [[ "$number" =~ ^[0-9]+$ ]]; then
  problems+=("PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER is empty or not numeric in .env.mainnet: store Android builds would send the 'unsupported' marker instead of a Play Integrity token")
fi

if ! grep -q 'com.google.android.play:integrity:' android/app/build.gradle; then
  problems+=("android/app/build.gradle is missing the Play Integrity dependency")
fi

release_entitlements=ios/TuCop/TuCopRelease.entitlements
if ! grep -q 'com.apple.developer.devicecheck.appattest-environment' "$release_entitlements" ||
  ! grep -q '<string>production</string>' "$release_entitlements"; then
  problems+=("$release_entitlements must set com.apple.developer.devicecheck.appattest-environment to production")
fi

if ! grep -q 'CODE_SIGN_ENTITLEMENTS = TuCop/TuCopRelease.entitlements;' ios/TuCop.xcodeproj/project.pbxproj; then
  problems+=("the Release configuration of the TuCop target does not sign with $release_entitlements")
fi

if [ ${#problems[@]} -eq 0 ]; then
  echo "Device attestation config OK"
  exit 0
fi

level=warning
if [ $strict -eq 1 ]; then level=error; fi
for p in "${problems[@]}"; do
  echo "::$level title=Device attestation config::$p"
done

if [ $strict -eq 1 ]; then exit 1; fi
exit 0
