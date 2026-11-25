#!/bin/sh
# Upload a built APK to the update server; every phone is offered it on next open (or within 10 min).
# Version + code are read FROM THE APK, so the server can never be told a wrong version.
# Needs: PUBLISH_KEY in the environment (the same value as PUBLISH_KEY on Render; never commit it), Android build-tools.
# Usage: PUBLISH_KEY=... scripts/publish.sh [apk]   (default: the release APK from the last build)
set -e
APK="${1:-$(dirname "$0")/../android/app/build/outputs/apk/release/app-release.apk}"
SERVER="${SERVER:-https://distributor-desk-cloud.onrender.com}"
BT=$(ls -d "${ANDROID_HOME:-/root/android-sdk}"/build-tools/* | sort -V | tail -1)
AS="$BT/apksigner"; [ -f "$AS.bat" ] && AS="$AS.bat" # Windows (Git Bash)
[ -n "$PUBLISH_KEY" ] || { echo "PUBLISH_KEY is not set"; exit 1; }
"$AS" verify "$APK" >/dev/null 2>&1 || { echo "APK signature does not verify"; exit 1; }
LINE=$("$BT/aapt2" dump badging "$APK" | head -1)
CODE=$(echo "$LINE" | sed -n "s/.*versionCode='\([0-9]*\)'.*/\1/p")
VER=$(echo "$LINE" | sed -n "s/.*versionName='\([^']*\)'.*/\1/p")
echo "Publishing $VER (code $CODE), signer $("$AS" verify --print-certs "$APK" 2>/dev/null | sed -n 's/.*SHA-256 digest: //p' | cut -c1-16)..."
for i in 1 2 3 4 5; do  # the free server may be asleep: first call can take ~50 s
  OUT=$(curl -sS -m 300 -w '\n%{http_code}' -X POST "$SERVER/admin/app" -H "x-publish-key: $PUBLISH_KEY" -H "x-version: $VER" -H "x-version-code: $CODE" \
    -H 'content-type: application/vnd.android.package-archive' --data-binary "@$APK") && break
  sleep 20
done
STATUS=$(echo "$OUT" | tail -1); echo "$OUT" | head -1
[ "$STATUS" = 200 ] || exit 1
