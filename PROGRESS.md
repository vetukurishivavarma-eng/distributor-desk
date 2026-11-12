# Distributor Desk — progress

Offline-first Android app for a dairy (GCMMF) wholesale distributor: price list + retailers from Excel,
orders that reduce stock, per-retailer dues, payments, WhatsApp order/reminder/receipt text, invoice PDF.
Expo SDK 54 / RN 0.81 / expo-sqlite. No backend, no login. All data on the phone (backup = JSON via share sheet).

## 2026-11-13: admin PIN + delete products/retailers
- More -> Admin card. First run: no PIN exists, whoever opens it sets a 4-8 digit PIN (do this on install). Stored in
  `settings` as `admin_pin` = sha256(salt + pin) and `admin_salt` (SQLite randomblob), pure-JS sha256 in logic.ts (no new deps).
  Unlock with the PIN; admin mode lasts until "Lock" or the app is closed. Change PIN only while unlocked.
  The PIN travels inside JSON backups (settings table); restoring an old backup restores that backup's PIN (or none).
  Forgot PIN = no reset in-app (clear app data, then restore a backup).
- Delete button (product edit sheet, retailer edit sheet) shows only in admin mode, confirms by name, and only
  hard-deletes items with NO history: product never on an order; retailer with no orders, no payments, opening due 0.
  Otherwise it says why and does nothing (financial history is never removed). No archive/hide yet.
- `npm test` (+ delete-guard + sha256 checks) and `tsc` green, `expo export` bundles. NOT built into an APK, NOT device-tested.

## RESUME HERE (2026-11-12)
- v1.0.0 (versionCode 1) code complete. `npm test` (logic checks) + `npx tsc --noEmit` green, `expo export` bundles.
- APK: `npx expo prebuild -p android --clean`, then RE-APPLY by hand (prebuild wipes android/):
  - `android/gradle.properties` (low-RAM, laptop has ~8 GB; a default build was killed for memory): `org.gradle.jvmargs=-Xmx1536m`, `org.gradle.parallel=false`, `org.gradle.workers.max=2`, `kotlin.compiler.execution.strategy=in-process`, `reactNativeArchitectures=arm64-v8a` (arm64 only; add armeabi-v7a for very old 32-bit phones) + DESK_STORE_FILE / DESK_STORE_PASSWORD / DESK_KEY_ALIAS (from `~/distributor-desk-keystore/creds.txt`)
  - `android/app/build.gradle`: `signingConfigs.release` using those props; buildTypes.release -> signingConfigs.release
  - build with JDK 17: `JAVA_HOME=C:\Program Files\Eclipse Adoptium\jdk-17.0.19.10-hotspot`, `gradlew assembleRelease`
- Signing key: `~/distributor-desk-keystore/` (NOT in repo). Lose it = cannot ship updates over the installed app.
- Built 2026-11-12: `Downloads\distributor-desk-1.0.0.apk` (30 MB, arm64, release-signed, cert SHA-256 80124d39...). Sent to user's WhatsApp self chat.
- NOT device-tested. Test on phone with `samples/*.xlsx` (full list, then changes-only to see the diff preview).

## Known limits / next
- Invoice PDF goes through the Android share sheet (pick WhatsApp -> retailer). Text messages (order, reminder,
  receipt) open the retailer's chat directly via wa.me. Direct-to-number PDF needs a native intent module.
- No GST tax lines on invoice (rates are treated as final). Add HSN/GST columns if the distributor bills GST.
- Single device. Multi-salesman sync would need a backend.
- Ideas: daily auto-backup reminder, route-wise collection list, returns/damages.
