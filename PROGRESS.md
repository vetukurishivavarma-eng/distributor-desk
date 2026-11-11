# Distributor Desk — progress

Offline-first Android app for a dairy (GCMMF) wholesale distributor: price list + retailers from Excel,
orders that reduce stock, per-retailer dues, payments, WhatsApp order/reminder/receipt text, invoice PDF.
Expo SDK 54 / RN 0.81 / expo-sqlite. No backend, no login. All data on the phone (backup = JSON via share sheet).

## RESUME HERE (2026-11-12)
- v1.0.0 (versionCode 1) code complete. `npm test` (logic checks) + `npx tsc --noEmit` green, `expo export` bundles.
- APK: `npx expo prebuild -p android --clean`, then RE-APPLY by hand (prebuild wipes android/):
  - `android/gradle.properties`: `reactNativeArchitectures=armeabi-v7a,arm64-v8a` + DESK_STORE_FILE / DESK_STORE_PASSWORD / DESK_KEY_ALIAS (from `~/distributor-desk-keystore/creds.txt`)
  - `android/app/build.gradle`: `signingConfigs.release` using those props; buildTypes.release -> signingConfigs.release
  - build with JDK 17: `JAVA_HOME=C:\Program Files\Eclipse Adoptium\jdk-17.0.19.10-hotspot`, `gradlew assembleRelease`
- Signing key: `~/distributor-desk-keystore/` (NOT in repo). Lose it = cannot ship updates over the installed app.
- NOT device-tested. Test on phone with `samples/*.xlsx` (full list, then changes-only to see the diff preview).

## Known limits / next
- Invoice PDF goes through the Android share sheet (pick WhatsApp -> retailer). Text messages (order, reminder,
  receipt) open the retailer's chat directly via wa.me. Direct-to-number PDF needs a native intent module.
- No GST tax lines on invoice (rates are treated as final). Add HSN/GST columns if the distributor bills GST.
- Single device. Multi-salesman sync would need a backend.
- Ideas: daily auto-backup reminder, route-wise collection list, returns/damages.
