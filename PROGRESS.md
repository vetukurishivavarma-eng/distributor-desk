# Distributor Desk — progress

Offline-first Android app for a dairy (GCMMF) wholesale distributor: price list + retailers from Excel,
orders that reduce stock, per-retailer dues, payments, WhatsApp order/reminder/receipt text, invoice PDF.
Expo SDK 54 / RN 0.81 / expo-sqlite. No backend, no login. All data on the phone (backup = JSON via share sheet).

## 2026-11-13: 10 daily-distributor features (still v1.1.0, no new dependencies, no native changes)
Commits b91c083, 48d93b2, bb8a304, 4e5ad6b, c49a348. `npm test` (all logic checks), `tsc`, `expo export` green. NOT device-tested, NOT built.
1. **Routes/beats**: retailer edit form -> Route / beat, Stop no., delivery days (S M T W T F S). Home -> "Today's route":
   pick a route, shops due today in stop order, with due, crates held, usual order; ticks shops already ordered today.
2. **Standing orders**: Retailer -> "Standing order" (same screen as New order) saves daily quantities. Today's route ->
   "Make standing orders": edit qty / switch shops off, then saves all orders in one go. New order also has
   "Standing order" and "Repeat last order" fill buttons.
3. **Crates**: crates given / back on New order (footer) or Retailer -> Crates. Balance on retailer, order, route,
   Reports -> Crates. Deleting a crate entry is admin-only.
4. **Credit limit**: retailer form (admin-only field, 0 = none). New order / route orders over the limit: staff blocked
   (route: shop skipped), admin can override.
5. **Dues ageing**: Reports -> Dues ageing, 0-7 / 8-15 / 16-30 / 30+ days (FIFO; unpaid opening balance = 30+), riskiest
   first, WhatsApp reminder button per shop.
6. **UPI payment link**: reminders (Retailer -> Remind, Dues ageing) add the UPI ID + `upi://pay?...` link with the due;
   invoice PDF prints UPI ID + link. No QR image (would need a QR lib). WhatsApp may not make `upi://` clickable on
   every phone; the UPI ID line is there for that case.
7. **Day book**: Reports -> Day book, any day: sales, collections Cash / UPI / Cheque-Bank, expected cash in hand,
   returns, godown damage, crates; "Share day book" (text via share sheet).
8. **Returns & damages**: Retailer -> "Return / damage": product, packets, rate (defaults to the rate last billed to
   that shop), reason. Credited to the shop's due; "Returned good" goes back into stock. In ledger, day book, sales
   (net of returns). Delete = admin-only (long-press in ledger).
9. **Stock by day + low-stock threshold**: product sheet has "Low stock at" (default 5), "+ Received", "- Damaged
   (godown)"; "Stock now" correction is admin-only (as is "set stock from sheet" on price import). Reports -> Stock:
   opening + in - out - damaged = closing per product for any day.
10. **Sales reports**: Reports -> Sales, Today / 7 days / This month / Last month, product-wise + retailer-wise, top 10
   or all, "Export to Excel" (.xlsx via the existing xlsx lib -> share sheet).
- Reports open from Home ("Reports") or More -> Reports & backup -> "Open reports".
- **Owner must set**: More -> Business details -> **UPI ID** (e.g. 9876543210@ybl) for payment links. Per shop (as needed):
  route, stop no., days, standing order, credit limit (admin unlocked). Per product: low-stock level.
- Schema (auto-migrates old installs via `addCol` in db.ts, nothing dropped): new columns `products.low_at`,
  `retailers.credit_limit / route / route_days / route_seq`; new tables `returns`, `stock_moves`, `crates`, `standing`
  (all in JSON backup/restore; old backups still restore). Due = opening + orders - payments - returns.
- Stock history starts on install of this version: days before it show opening = closing (no moves logged then).
- Not done (next ideas): auto-backup reminder, UPI QR image, returns linked to a specific order.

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
- Ideas: daily auto-backup reminder, UPI QR on invoice.

## 2026-11-24: cloud backup (Neon Postgres) + bill upload with AI summary — v1.2.0 / vc3
- `server/` (Node, only dep `pg`): `PUT/GET /backup` stores full JSON snapshots in `desk_snapshots` (keeps last 60, so a
  wiped phone can never erase the good copy; the phone also refuses to upload an empty DB). `POST /bills` takes a PDF,
  Gemini 2.5 Flash (free tier, `GEMINI_API_KEY`) reads it into supplier / bill no / date / items / tax / total /
  summary / warnings; server re-checks the arithmetic and adds warnings. PDF + summary stored in `desk_bills`.
  Auth = `x-key` header = `APP_KEY`. DB password + AI key live only on the server, never in the APK.
- `server/.env` (gitignored) has DATABASE_URL + APP_KEY for local runs; `cd server && node --env-file=.env check.mjs`.
- Deploy: `render.yaml` (rootDir server). Set DATABASE_URL, APP_KEY, GEMINI_API_KEY in Render.
- Phone: More -> "Cloud backup & bills": server address + access key -> auto backup 15 s after every change;
  "Restore from cloud". Home / More -> Bills: pick PDF, see summary; admin long-press deletes.
- Free Gemini tier: Google may use free-tier inputs to improve its models.
- SAME DAY, round 2 (user sent the real bill = `Downloads\DocScanner 24 Nov 2026 8-46 am.pdf`, scanned, 2 pages = 2 separate
  GCMMF invoices to the distributor: milk no-GST 1166103563 = 91066, curd 5% GST 1167154079 = 28059):
  - AI now returns `invoices[]` (one per Bill No) with code (STDCP01...), units/case, qty (CRT/CAR/EA), case rate, amount, GST.
    Server re-checks qty x rate and items + GST = net (+-2 rupee rounding). Hand-read fixture `server/bill-sample.json` passes.
  - "Orders from bills" = interpreted as **purchase -> stock in**: Bills -> per invoice "Add to stock": lines auto-match products
    by material code, else pack size + name words (`matchLine` in logic.ts, tested); user fixes/skips unmatched; packets =
    cases x units/case; `purchases` table (bill_no UNIQUE -> a bill can't be stocked twice), 'recv' stock moves. NOT: making
    retailer orders from bills (ask user if that was meant).
  - **Auto update**: `src/update.ts` (trading-assistant pattern) checks `GET /app/latest` on open (every 6 h), downloads
    `/app/apk` with the access key, opens the installer. APK lives in Postgres `desk_app` (one row). Publish:
    `cd server && node --env-file=.env publish-apk.mjs <apk> <versionCode> <version>`. 1.1.0 phones must get 1.2.0 by file once.
- 2026-11-24 Gemini LIVE-tested on the real bill (key in server/.env, AQ. type works via x-goog-api-key): 72 s, both totals + all 15 lines qty/rate/amount/GST exact, 0 warnings; ~7 material codes misread on the blurry scan (FCLCP01 for FGLCP01) -> code match is best-effort, review sheet catches it. gemini-2.5-flash is closed to new keys -> default `gemini-flash-latest,gemini-3.5-flash` with 503 retry.
- NOT live-tested: Render deploy (no GitHub remote yet), APK on a device.
- 2026-11-24 round 3 (v1.3.0/vc4): **free-model bake-off on the real bill** (upright pages; 15 lines): dots-studio/dots-3-note-preview
  15/15 lines + 15/15 codes (twice), inclusionai/ling-3.2-flash 15/15 + 15/15, openrouter/free 15/15 + 9/15, Gemini flash-latest
  15/15 + 9/15, nemotron-3.5-super-vl 12/15 + 15/15; gemma-4 x2 + particle-1 always 429; nemotron-nano returned nothing.
  SIDEWAYS pages: dots fell to 4/15 -> server `pages.mjs` renders pages (unpdf + @napi-rs/canvas) and picks rotation by Tesseract
  confidence (from Order Desk ocr.ts), 33 s, 134 MB. Fixture codes corrected (FCLCP22/01/02, I had misread FGL...).
  - Server: engine chain (AI_ENGINES env overrides) dots -> ling -> gemini (raw PDF) -> nemotron -> openrouter/free; first answer
    whose sums check out wins. Bills read in the BACKGROUND (status reading/done/failed, POST /bills/:id/retry, queue of 1,
    resumes 'reading' rows on boot). Local e2e: upload 0.7 s, done in 123 s via dots, 15/15, 0 warnings.
  - App: Bills polls every 8 s while reading; Retry on failure. "Add to stock": unmatched lines default to NEW product
    (`productFromLine`: name/code/pack size/category from HSN/MRP, price = cost per packet -> owner sets selling price) so they
    can go straight into a sale cart (New order). Env on Render now also needs OPENROUTER_API_KEY.
- 2026-11-24 DEPLOYED: GitHub private `vetukurishivavarma-eng/distributor-desk` (main; local branch is master -> `git push origin master:main`).
  Render "Appilication Dev" workspace, free, Singapore: **https://distributor-desk-cloud.onrender.com** (srv-dc2jbd67bikc738rulg0),
  build `cd server && npm ci`, start `cd server && node index.mjs`, env DATABASE_URL/APP_KEY/OPENROUTER_API_KEY/GEMINI_API_KEY/NODE_VERSION=22.
  Live test with real bill: upload 1.5 s, done in 284 s, 15/15 lines 0 warnings via nemotron (dots answered with warnings, ling 429,
  gemini 503). Update store holds 1.3.0/vc4. Phone setup: More -> Cloud backup & bills -> that URL + APP_KEY (in server/.env).
- 2026-11-24 round 4 **code before AI** (user: "do through code what code can do"): `server/parse.mjs` = GCMMF bill parser
  (no AI) + code-written summary. Order: PDF text layer -> OCR (Tesseract, grid lines erased by `cleanGrid` in pages.mjs, AI_SCALE
  render smoothed x1.6) -> AI chain only if the parser cannot PROVE the bill. Proof = every line qty x rate = amount (2-of-3
  clue vote with printed amount / line total), GST halves = 2.5% each, lines + GST = printed Net Invoice (+-2), and crates/packs
  = printed "No.of Cases / Packs". AI prompt no longer asks for summary/warnings. Results on the real phone scan: OpenCV-prepped
  OCR text parses 15/15 lines (fixture `server/ocr-sample.txt`, in check.mjs); the JS pipeline reads it 12/15 -> not proved -> AI
  (dots 15/15). So: digital PDFs and clean scans = zero AI; poor phone scans still use AI. Misread qty (55 vs 5) is rejected (test).
- 2026-11-24 round 5 **speed** (user: 5 min per bill unacceptable, free models only): live had taken 299 s (OCR ~3 min on
  Render's free CPU + sequential models). Now: OCR off by default (USE_OCR=1 to enable); AI answers compact pipe rows
  (`parseRows`, read from the right) instead of JSON = 6-14 s per model; RACE: phase A Gemini Flash-Lite on raw PDF + pages
  turned 0/270/90 at once (orientation not guessed; stripe heuristic tried and failed), first answer that proves wins; phase B
  (nemotron, dots, Gemini Flash, ling) on the best-looking turn. New proof rule `costOk`: rate/units must be 50-100% of MRP
  (caught dots swapping two rows, totals still matched). Local e2e: 17 s, proved, 15/15 lines.
- Live after speed work: 29 s server-side (37 s seen by client poll), proved 15/15 (Flash-Lite all failed checks, nemotron won phase B in 9 s). App 1.3.1/vc5 (text ~30 s, poll 4 s) PUBLISHED to update store; client has 1.3.0 -> should be offered 1.3.1 in-app (first real auto-update test).
- 1.3.1 not offered on user's phone: updater checked at most every 6 h (timer set even when server asleep), only after cloud settings saved. 1.3.2/vc6 PUBLISHED: 10 min recheck, timer only after a server answer, check after saving cloud settings, More -> Check for updates (shows version). /app/apk download verified byte-identical. User must fully close + reopen 1.3.0 once.

## 2026-11-24 round 6: LOGINS (v1.4.0 / vc7) — stage 1 of 4 toward shared live data
User decisions: roles admin / ops / delivery; server address hardcoded, access key removed; first person to open the app becomes admin;
data to be SHARED live via the server (not per phone). Plan: (1) logins [DONE, below] (2) role gating of screens (delivery = route,
collections, returns, crates only) (3) shared data: per-table id/updated_at/deleted columns, push+pull sync, last write wins, phone stays
offline-first on SQLite (4) migrate the owner's phone data up as the starting data set, drop the snapshot backup for normal use.
- Server `auth.mjs`: `desk_users`, `desk_sessions` (token = 32 random bytes, only sha256 stored, 90 days), scrypt passwords, login throttle
  (8 wrong / 15 min per user+IP). `POST /auth/setup` works ONLY while no user exists (first = admin) -> **create the admin right after deploy**.
  Admin adds users via `/users` (never leaves 0 active admins; deactivate / password reset ends that user's sessions).
  Role gates: /users admin; /backup admin; /bills admin+ops; /app/* all. Old `x-key` (env APP_KEY, now optional) opens ONLY /app/latest and
  /app/apk so 1.3.x phones can fetch this build; delete APP_KEY on Render once everyone has updated.
- App: `SERVER_URL` hardcoded in cloud.ts; Login screen gates the app; More shows who is logged in, Users (admin), Log out; auto-backup runs
  only on an admin login (until shared sync). Old url/key rows are deleted from the `cloud` table.
- Tests: `cd server && DATABASE_URL=postgres://... node check-auth.mjs` (needs a throwaway Postgres; passes locally on PG16). `npm test`, `tsc`, `expo export` green.
- NOT done / NOT tested: deploy of this server, APK build (user's laptop has the signing key), device test, role gating in screens.
- 2026-11-24 stage 2 DONE (still 1.4.0/vc7, not yet built): **roles in the app**. `db.ts` holds the role (set by cloud.ts from the login);
  `isAdmin()` = admin login (the local admin PIN and its More card are GONE), `isOps()` = admin or ops, `need('ops'|'admin')` throws in the
  data layer. Matrix: **delivery** = Home (collected + total to collect + Today's route), Retailers (view), Retailer screen (Payment, Remind,
  Call, Return/damage, Crates), More (log out, update). No Products tab, no New order / standing orders / retailer edit / Reports / Bills /
  Import. **ops** = all of that plus orders, cancel order, delete payment, products + retailers add/edit, imports, stock in/damaged, bills,
  reports, dues CSV. **admin** = ops plus users, delete products/retailers/returns/crates, credit limit + override, "stock now" correction,
  business details, file backup / restore, cloud backup / restore. To change who can do what, edit the `need(...)` calls in db.ts and the
  `db.isOps()` / `db.isAdmin()` checks in the screens. tsc, npm test, expo export green; NOT device-tested.
- 2026-11-24 stage 3 DONE (still 1.4.0/vc7, unreleased): **shared live data**. Fresh start: new local file `desk2.db` (old `desk.db` stays on the phone, unused).
  - Design: nearly everything is an append-only fact (orders, items, payments, returns, crates, stock_moves, purchases); dues are derived by SQL and
    `products.stock` is DERIVED (moves - delivered + shop returns restocked - godown damage) and never synced -> recomputed after each pull
    (`RECOMPUTE_STOCK_SQL`); the app still keeps a running cache locally and a test proves both give the same number. Mutable rows (products, retailers,
    standing, settings) are last-write-wins by timestamp.
  - Phone (`src/schema.ts`, `src/syncengine.ts`, `src/sync.ts`): SQLite TRIGGERS note every insert/update/delete in `outbox` (table + key + ms); push reads the
    current row (gone = delete) and sends it, then pulls rows with seq > cursor and applies them (FKs off during apply, flag stops the triggers, rows with
    unsent local edits are skipped so a local edit is never overwritten). Sync runs after login, on app foreground, every 60 s, 3 s after any local change;
    More -> "Sync now" + status. IDs = device_no * 1e9 + counter (device number from `POST /sync/device` at login; `newId()` in db.ts) so phones never clash.
    All deletes in db.ts are explicit child-first so each is recorded (cancel order = crates, items, order).
  - Server (`sync.mjs`): `desk_rows(t,k,d,ts,deleted,seq)`, push under an advisory lock (seq order == commit order, a puller never skips a row), pull paged 500.
    Role rules ON THE SERVER: delivery may write payments/returns/crates only and delete nothing; ops write everything except settings and may delete orders,
    items, crates, payments, standing; admin all. Ops edits to a shop never change its credit limit (server keeps the old). A refused change is rolled
    back on the phone (server sends the current row back). A phone with a wrong clock is clamped to now+60 s.
  - Removed: whole-snapshot cloud backup/restore + file restore (a restore would fork the shared data). `Save a file copy` (share sheet) stays.
  - Tests (all pass on local PG16): `scripts/db-check.sh` runs `sync-check.mts` (2 admin/ops phones + delivery + brand-new phone: concurrent sales on two phones, same-row
    conflict, dirty-row protection, cancel, composite-key delete, role rejects, credit-limit guard, 1200-row paging) and `db-check.mts` (the REAL db.ts with
    expo-sqlite swapped for node:sqlite: orders/returns/bills/standing/cancel/delete, then a second phone ends with identical rows AND identical stock).
    Needs tsx outside the repo (`npm i tsx` in /tmp). `server/check.mjs`, `check-auth.mjs`, `npm test`, tsc, expo export green.
  - Known limits: every role pulls ALL data (delivery sees prices/orders too; hide in UI only); free Render sleeps (first sync after idle ~50 s);
    two phones editing the same row offline: latest timestamp wins (no merge); NOT device-tested, no APK built yet.
- 2026-11-24 LIVE: branch merged to main (fast-forward 88d2547), Render deployed, `/auth/status` answered. APK 1.4.0/vc7 built IN THE CLOUD SESSION
  (Android SDK + JDK 21 there) and signed with a **NEW key** (`desk-release.keystore`, alias `deskkey`, passwords in creds.txt, all sent to the user,
  NOT in the repo; cert SHA-256 f1a9c014...). New key => 1.3.x phones must uninstall then install by file once ("App not installed" otherwise).
  User installed it and created the admin. NOT yet published to the update store (needs DATABASE_URL from the laptop's server/.env).
  Build notes: `npx expo prebuild -p android --clean`, then gradle.properties: arm64-v8a only, parallel=false, workers.max=2, DESK_* signing props;
  app/build.gradle signingConfigs.release; Maven Central throttles (429) the cloud proxy -> retry loop.
- 2026-11-24 **admin web page** `https://distributor-desk-cloud.onrender.com/admin` (server/public/admin.html + admin.js, server/admin.mjs; no APK change):
  admin login only. (1) **Backups**: `desk_backups` = gzipped copy of all `desk_rows`; a DAILY one is taken the first time the server is used each day
  (checked on every request, throttled 10 min; the free server sleeps so no timer) + "Back up now"; newest 30 kept. **Restore** first saves a
  "before restore" copy (undo), then rewrites every backed-up row with a fresh timestamp + new seq and tombstones rows added since -> every phone
  converges at its next sync and an older unsent phone edit cannot undo it. (2) **Publish app**: upload APK + version + code from the browser
  (`POST /admin/app`, raw body, admin only, must contain AndroidManifest.xml, version code must go UP). Strict CSP, values shown via textContent.
  Tests: `server/check-admin.mjs` (throwaway PG) + driven in Chromium at 390 px. All other tests still green.
- 2026-11-24 **1.4.1/vc8**: admin "Delete bill" button (server: bill delete admin-only); tab bar + bottom sheets use the bottom safe-area inset
  (edge-to-edge put them under Android's 3-button bar). Same key as 1.4.0 -> in-app update.
- **RELEASE PROCESS (user said: always merge server changes to main and publish built APKs without asking; still report what went out)**:
  1. bump `app.json` version/versionCode (and android/app/build.gradle if not re-running prebuild), run tests.
  2. build: `/tmp/claude-0/build.sh`-style loop (`cd android && ./gradlew assembleRelease`, retry on Maven 429).
  3. `PUBLISH_KEY=... scripts/publish.sh` (reads version from the APK, uploads to /admin/app). PUBLISH_KEY is an env var on Render
     (only allows APK upload, no data). It is NOT stored anywhere durable: a new session sets a fresh one with the Render MCP tool
     (`update_environment_variables`, service srv-dc2jbd67bikc738rulg0, workspace tea-d7veehugvqtc73cjtc40) and uses it.
  4. The signing keystore (`desk-release.keystore` + creds.txt) lives with the USER; a new session needs it uploaded to build an
     update that installs over 1.4.x. Android SDK must be re-installed in a fresh container (cmdline-tools, platforms;android-36,
     build-tools;36.0.0, ndk;27.1.12297006), then `npx expo prebuild -p android --clean` + re-apply signing/gradle.properties (see above).

## (superseded, see the LAST "RESUME HERE") RESUME HERE (2026-11-24, end of cloud session) — current: 1.4.2 / versionCode 9, LIVE + published
- `main` = everything (server deployed on Render from main; laptop: `git fetch origin && git checkout master && git reset --hard origin/main`
  only if master has nothing of its own, else merge). Push from laptop with `git push origin master:main` (Render auto-deploys main).
- App: logins (admin/ops/delivery), shared live data (sync), roles, bills delete (admin), auto update (1.4.2+: background download -> Android installer).
- Server: https://distributor-desk-cloud.onrender.com ; admin page /admin (backups + restore + manual APK upload). Admin account exists (user's).
- **SIGNING KEY CHANGED**: releases are signed with `desk-release.keystore` (alias `deskkey`, cert SHA-256 f1a9c01460c368da02a60ad075e2c086b4bcf43e3c9dc9c192f026868f95d7ec).
  The OLD `~/distributor-desk-keystore` (1.0-1.3.x) must NOT be used any more: an APK signed with it will not install over 1.4.x.
- Laptop build: `npx expo prebuild -p android --clean`, then in android/gradle.properties: `org.gradle.jvmargs=-Xmx1536m`, `org.gradle.parallel=false`,
  `org.gradle.workers.max=2`, `kotlin.compiler.execution.strategy=in-process`, `reactNativeArchitectures=arm64-v8a`, DESK_STORE_FILE=<path to desk-release.keystore>,
  DESK_STORE_PASSWORD, DESK_KEY_ALIAS=deskkey, DESK_KEY_PASSWORD; android/app/build.gradle: add `signingConfigs.release` from those props and use it in
  buildTypes.release (see the cloud session's diff in this file above). JDK 17, `gradlew assembleRelease`.
- Publish: bump app.json version + versionCode, build, then `PUBLISH_KEY=<key> scripts/publish.sh` (bash; on Windows use Git Bash, needs Android build-tools
  on PATH via ANDROID_HOME) — or upload at /admin. PUBLISH_KEY lives on Render (env) + with the user; rotate any time on Render.
- User's standing instruction: merge server changes to main and publish tested APKs WITHOUT asking each time; report what went out.
- Tests: `npm test`, `npx tsc --noEmit`; server tests need a THROWAWAY Postgres: `server/check-auth.mjs`, `check-admin.mjs`, `check.mjs`,
  `scripts/db-check.sh` (needs tsx). Never point them at the real DATABASE_URL (they TRUNCATE tables).
- Ideas not done: role-filtered pull (delivery downloads all data), change own password, wipe local data on logout, UPI QR, GST lines on invoice,
  returns linked to an order, retailer orders from bills, delivery taking orders, remove APP_KEY from Render.

## 2026-11-24 (laptop) 1.5.0 / vc10 — returns linked to orders + dispatch to delivery logins
- **Returns linked to an order line**: `returns.order_id` / `item_id`. Order screen: per line sent / back / kept, Ordered − Returned = Net,
  "Return from this order" (Leaked / Spoiled / Returned good). Credit = THAT order's rate, qty capped at what is left on the line.
  Invoice PDF bills kept qty only. A delivered order (or one with returns) can no longer be cancelled.
  Old-style Retailer → Return / damage (not linked) still works.
- **Dispatch** (ops/admin, Home): delivery logins from `GET /users/delivery` (admin+ops; cached for offline). Assign one order or all open
  orders of a route (`orders.assigned_to` / `assigned_name`, ops only; delivered orders keep their rider). Per rider: out / kept / back.
  "Left in godown" = products.stock (derived: moves − delivered + unsold restocked).
- **My deliveries** (delivery login, Home): only my orders (assigned_to = my server user id), my load, steppers per line ("kept 9 of 10")
  -> `db.markDelivered`: shortfall = `Unsold` return linked to the line (restock, order rate) + a `deliveries` row (new synced table).
- **Server enforces** (sync.mjs `checkLinked`): delivery may write `deliveries` only for orders assigned to it (user_id forced to the login);
  any linked return: line must belong to the order, total returned <= line qty, price/product/name forced from the order line.
- **Compat**: pull takes `v` (SCHEMA_VERSION=2 in schema.ts); without it the server never sends `deliveries` rows (a 1.4.x phone's sync would
  throw on the unknown table). On first start of 1.5.0 `migrate()` ALTERs the 4 new columns and resets the pull cursor to 0 (one full
  re-pull) so nothing held back is missed. Known: a 1.4.x phone editing an order row would push it without assigned_* (orders are almost
  never edited; everyone auto-updates).
- Tests (throwaway PG only): sync-check.mts block 11 (assign, refuse unassigned "delivered", forced rate + user, over-return and wrong-line
  refused + rolled back, old phone never gets deliveries), db-check.mts (real db.ts: kept 8/10 -> stock +2, due −2×27, no double delivery,
  no cancel, capped later return; phone B identical incl. returns/deliveries/assignments), upgrade-from-1.4.2 migration (ad hoc, passed),
  scripts/check.ts loads(). Fixed a flaky pre-existing sync-check case (#4 relied on two edits landing in the same millisecond).
  `scripts/db-check.sh` now works in Git Bash on Windows (cygpath). Laptop throwaway PG: initdb in scratch, port 55432, user test (trust).
- NOT device-tested.

## 2026-11-24 (laptop) 1.6.0 / vc11 — live GPS of delivery logins (user chose "Live GPS on duty")
- 1.5.0/vc10 PUBLISHED first (new key f1a9c014..., `scripts/publish.sh` now works in Git Bash: uses apksigner.bat).
- **On duty** = a delivery login with undelivered orders (today, or older still assigned). `src/track.ts`: expo-location background updates
  (Balanced, every ~2 min / 50 m) with Android foreground notification "Sharing location for deliveries"; started/stopped by
  `startDutyWatch()` (App.tsx) on data change / foreground / login-logout; stops when all shops are done or on log out. Points queue in
  SQLite `track_queue` (offline) -> `POST /track` (delivery role only). Needs "Allow all the time": My deliveries shows a "Turn on location
  sharing" card (opens Settings if refused).
- Server `track.mjs`: `desk_track` (user_id, at, lat, lng, acc), 7 days kept, junk points dropped; `GET /track/latest` (ops/admin) = last point
  per rider + points today. Kept OUT of the shared sync on purpose.
- Ops/admin: Dispatch rider rows show "Last seen N min ago · Open map" (Google Maps link, no API key; red if > 15 min with shops pending).
- **Proof of delivery**: "Delivered" stores lat/lng on the `deliveries` row (new columns, migrated); Order screen "Where delivered ›".
- app.json: expo-location plugin (background + foreground service, permission text). New native modules -> clean prebuild + re-apply signing.
- Tests: sync-check (track: only delivery posts, only ops/admin reads, junk dropped), all suites green on throwaway PG; upgrade tests from
  1.4.2 (4 cols) and 1.5.0 (2 cols) pass (ad hoc). NOT device-tested: background location on real Android (battery savers may stop it).

## (superseded, see the LAST "RESUME HERE") RESUME HERE (2026-11-24 night, laptop) — current: 1.6.0 / versionCode 11, LIVE + PUBLISHED
- origin/main = everything; server on Render deployed from main (1.5.0 dispatch/returns + 1.6.0 tracking are live).
- 1.5.0 (vc10) and 1.6.0 (vc11) both published to the update store, signed with desk-release.keystore (f1a9c014...). Phones on 1.4.x/1.5.0
  get 1.6.0 in-app. APK copy: Downloads\distributor-desk-1.6.0.apk.
- Laptop build recipe that worked: `npx expo prebuild -p android --clean`, then scratchpad s9sign.py equivalent = gradle.properties
  (jvmargs -Xmx1536m, parallel=false, workers.max=2, kotlin in-process, arm64-v8a, DESK_STORE_FILE/PASSWORD/KEY_ALIAS/KEY_PASSWORD from
  ~/distributor-desk-keystore-v2) + app/build.gradle signingConfigs.release used by buildTypes.release; JDK 17; `gradlew assembleRelease`
  (~10 min). Publish: `ANDROID_HOME=$(cygpath -u "$ANDROID_HOME") PUBLISH_KEY=<from HANDOFF-laptop.md> sh scripts/publish.sh`.
- Tests on the laptop: throwaway Postgres = `initdb -U test -A trust` in a temp dir + `pg_ctl -o "-p 55432"` (PostgreSQL 17 is installed);
  DATABASE_URL=postgres://test@127.0.0.1:55432/desk_test; tsx installed OUTSIDE the repo. NEVER the real server/.env URL.
- NOT device-tested: 1.5.0 dispatch/delivered/unsold flow, 1.6.0 background GPS (check on a real rider phone: "Allow all the time",
  battery saver / OEM killers may stop the service; the notification must show while on duty).
- Next ideas: role-filtered pull (delivery downloads everything), rider route trail on a map, cash collected per rider in Dispatch,
  change own password, UPI QR, GST lines on invoice, retailer orders from bills, delivery taking orders, remove APP_KEY from Render.
- 2026-11-24 late: user asked "where is tracking" -> Dispatch (admin/ops) "Last seen / Open map"; saw "Location: not shared yet".
  Read-only check of the live DB: only the admin has ever logged in (desk_sessions user 1, desk_devices user 1); delivery login #2 and ops #3
  have NEVER signed in on any phone; 1 open order assigned to #2; desk_track empty. => expected: next step is installing 1.6.0 on the
  rider's own phone, logging in as the delivery user, My deliveries -> Turn on location sharing -> "Allow all the time". If still nothing
  after that with the notification showing, query desk_track again (read-only script pattern: BEGIN READ ONLY on server/.env URL).
## 2026-11-25: client call (Telugu, "Call_Mavayyaa") -> requirements; landing price + profit (shipped as 1.7.0)
- Call summary (Whisper large-v3 translation, rough): GCMMF indent at night via GCMMF software, bill next morning differs (pushed packets,
  rate changes) -> reconcile vs GCMMF account; pricing landing price X -> rate to shops Y (our choice) -> shop sells at MRP; 3 routes/vans
  (Ajay, Murthy, Dinesh) load at stock point, deliver, bring back leftovers -> reconcile; collections on delivery or later by Prasad (ops head);
  walk-in counter sales at the point; evening stock + morning arrival, plus/minus; ~300 crates, Rs 150 deposit each with GCMMF, returned next
  night and set against the bill; DAILY TALLY: system = cash in hand + current account + GCMMF balance + dues + crates -> daily and monthly profit;
  collections fund next morning's bill. They have an existing "daily tracker" sheet (asked the user for it).
- GAPS agreed order: (1) landing price + profit [DONE 1.5.0] (2) van load/return reconciliation per route (3) daily closing tally;
  then GCMMF indent-vs-bill + GCMMF ledger, full crate accounting (GCMMF side, deposit, packets per crate), walk-in sales, physical stock
  count with variance, who collected each payment + cash handover. Open questions: daily tracker sheet; do van drivers use the app;
  same rate for all shops?; is typing the night indent total enough.
- 1.5.0: products.cost (landing price), order_items.cost + returns.cost (captured at the time: history never changes). Bill "Add to stock"
  sets cost = (amount + GST) / packets (`landingCost`). Reports -> Profit (Today/7d/month/last month; by product / by shop; Excel):
  profit = costed sales - landing cost - returns (restocked: lost margin; thrown: price credited) - godown damage (cost). Lines without a
  landing price are EXCLUDED and flagged (not counted at 0). Home: "Profit today" (ops/admin), order count moved into the Sales label.
  Products: landing price field + "Profit Rs x" per product. Schema: `ADDED_COLS` ALTERs existing desk2.db; triggers are now DROP+CREATE on
  every start so changed column lists apply. Tests: npm test (profit maths), db-check (bill sets cost, profit, cost syncs), migration from
  the 1.4.2 schema checked ad hoc.
- 2026-11-25 (cloud session) MERGED with the laptop's 1.5.0 (dispatch, order-linked returns) + 1.6.0 (GPS): landing price + profit ship as
  **1.7.0 / versionCode 12**. Cost columns go through the laptop's `ADDED_COLUMNS`/`migrate` (adding them resets the pull cursor once);
  TRIGGERS_SQL is now DROP+CREATE each start (products' update-column list gained `cost`). Order-linked returns take `cost` from the order
  line (phone `insertLinkedReturn` + server `sync.mjs` override). Tests: npm test, tsc, db-check.sh (sync + db incl. profit), check-auth,
  check-admin, check.mjs, migration 1.6.0 -> 1.7.0 all green. LESSON: two sessions published in parallel; always `git fetch` and check
  /app/latest before building/publishing.
- 2026-11-26 **1.8.0 / vc13: importer for the client's own sheets** (Uttamam Infra "Retailers list" + "Product list (curd, buttermilk & paneer)").
  First client files were Microsoft Intune-encrypted ("\0MSMAMARPCRYPT" header) -> unreadable; app now says so (`sheetFileProblem`).
  Readable re-sends (WhatsApp DOC-20261126-WA0095/96) parse: 57 retailers on 3 routes (Ajay Van, Murthy Auto, Ganesh Auto), pending Rs 41,694;
  10 non-milk products. Importer fixes: exact header names tried first (a data cell "Nooka Raju Shop" had been taken for the header row),
  "Retailer" = name, Route -> retailers.route + route_seq (sheet order), "Pending" -> opening due (new shops only), TOTAL rows skipped,
  "Not sure" route -> none; products: "Our sale price" = price (NOT "GCMMF basic rate per crate"), "Cost per unit" = cost,
  "Units per crate" -> new products.per_crate (synced column), pack + category from the name when no column ('=' alias = whole header only).
  "Usual order" text -> standing order (`usualToStanding`: curd=dahi, whole words, size must match, pouch beats bucket, 500 ml default,
  "small X" = smallest, "old" loses, "(crt)" x per_crate); unmatched names reported after import (milk list not received yet:
  Taaza, Gold, Shakti, Gold Spl, Small milk ... stay unmatched until milk products exist; re-import the retailer file then).
  Open: client to confirm "Not sure" rows (Skykane = Sky Park?, Svs = Venkateswara?, Kanaka = ?) - imported as separate shops with dues as-is.

## (superseded, see the LAST "RESUME HERE") RESUME HERE (2026-11-26, cloud session) — current: 1.8.0 / versionCode 13, LIVE + PUBLISHED
**Before anything: `git fetch origin` and compare with origin/main; ask the server what is published (`/app/latest`, or publish.sh refuses a lower code).
Two sessions (laptop + cloud) shipped in parallel on 24-25 Nov; the cloud session merged rather than overwrote.**
- History: 1.4.x logins + shared sync -> 1.5.0 (laptop: order-linked returns, dispatch to delivery logins) -> 1.6.0 (laptop: live GPS on duty)
  -> 1.7.0 (cloud: landing price + profit, merged with 1.5/1.6; Intune-locked file message) -> 1.8.0 (cloud: client sheet importer).
- Live: server https://distributor-desk-cloud.onrender.com (Render, deploys from `main`), admin page `/admin` (backups, restore, manual APK upload).
- Signing: `desk-release.keystore`, alias `deskkey`, cert SHA-256 f1a9c014...d7ec (passwords: user's HANDOFF-laptop.md). Old keystore = never.
- Publishing: `PUBLISH_KEY=... scripts/publish.sh` (value in HANDOFF-laptop.md and on Render). Standing rule from the user: test, build,
  push to main, publish WITHOUT asking; then report what went out. Phones (1.4.2+) download in the background and show Android's Install screen.
- Schema changes: add new columns to `ADDED_COLUMNS` in src/schema.ts (+ SPECS cols, + TABLES_SQL); `migrate` ALTERs old phones and resets
  the pull cursor; TRIGGERS_SQL is DROP+CREATE each start. Server-side checks live in server/sync.mjs (roles, returns capped to the order line).
- Tests (all green at 38b4615): `npm test`; `npx tsc --noEmit`; with a THROWAWAY Postgres: `scripts/db-check.sh` (TSX=path to tsx),
  `server/check-auth.mjs`, `server/check-admin.mjs`, `server/check.mjs`. NEVER point them at the real DATABASE_URL (they TRUNCATE).
- Client data (Uttamam Infra, WhatsApp DOC-20261126-WA0095 retailers / WA0096 non-milk products): user is importing them in 1.8.0
  (products FIRST, then retailers). Not in the repo (client data).

### Waiting on the user / client
1. **Milk product list** (Taaza, Gold, Gold 1L, Shakti, Gold Spl, Small milk, Taaza 1L, Gold Spl 1L, Taaza 6L crate): then import it and
   re-import the retailer file -> milk standing orders fill in (no duplicate shops/dues). Check `matchUsual` on the real names first.
2. "Not sure" rows: Skykane Rs 4,043 (= Sky Park?), Svs Rs 917 (= Venkateswara?), Kanaka Rs 300 (Kanaka Kirana or Kanaka Maha Lakshmi?).
3. The client's existing "daily tracker" sheet (to copy its columns for the daily tally).
4. Do van drivers use the app themselves (delivery logins + GPS) or does ops enter loads/returns? Same rate for all shops?

### Next to build (agreed order from the client call)
1. Van load / return reconciliation per route (laptop's Dispatch covers per-login loads; extend to route vans Ajay/Murthy/Ganesh + leftovers back to stock).
2. Daily closing tally ("daily tracker"): opening, purchases, sales, profit, cash in hand, bank, GCMMF balance, dues, crates; marked closed with +/- notes; month-end profit.
3. GCMMF night indent vs morning bill + GCMMF account ledger.
4. Full crate accounting (products.per_crate exists now): crates with GCMMF / stock point / vans / shops, Rs 150 deposit, 300 owned.
5. Walk-in counter sales; physical stock count with variance; who collected each payment + cash handover.

## 2026-11-26 (cloud) 1.9.0 / vc14 — client call 2: stock points, fresh vs packaged dairy, admin corrections, start fresh
- Call 2 (Whisper, rough): 4 STOCK POINTS = main Stock point (godown) + vans Ajay Van, Ganesh Auto, Murthy Auto; all four visible with a
  TOTAL; returns from any van go back to the stock point; stock point opening = GCMMF bill; flow bill -> orders -> delivery -> payment;
  UI more user friendly; data to be cleared ("make it zero"). User: products split fresh vs packaged; admin must be able to correct a
  wrong entry from e.g. 10 days ago.
- Product files: fresh = "Uttamam_Price_List_26-11-2026.xlsx" (sections MILK / CURD & BUTTERMILK / PANEER, 19 items; Taaza 6L priced PER
  LITRE, 12 L per crate); packaged dairy = GCMMF "pricelist_27.6.26.xls" (1,418 items: Material, Description, Quantity per CRT/CAR, MRP,
  Retailer Price = our rate, Price to WD = landing). (The user first labelled them the other way round; contents checked.)
- Products: `groupOf(category)`: packaged dairy = category "Dairy · <kind>" (`dairyCategory`: Ice cream, Chocolate, Beverages, Cheese,
  Bakery & snacks, Milk powder, Ghee, Butter, Sweets, ... from code/description); fresh = section name or categoryOf. Import screen asks
  which list; Products + New order have a Fresh / Packaged dairy switch (+ category chips on Products).
- Stock points screen (`stockPoints` in logic.ts, `stockPointsDay` in db.ts): main stock point = godown opening + received + back - out -
  damaged = closing (+ value at landing price, + direct/counter shops = no route or route "Stock point"); each van = out / kept / back /
  still on van, sales, collected, dues, by product; total of all. Home rebuilt as the day's flow: 1 Stock in (bill) 2 Orders 3 Dispatch
  4 Deliveries & returns 5 Collections, then stock points summary, profit, dues, recent.
- Admin corrections (any date): editOrder (qty/rate per line, 0 removes, not below returned; date), editPayment (amount/mode/note/date),
  editReturn (qty, rate unless from an order, date), editCrates. Each writes `edits` (synced table, SCHEMA_VERSION 3; server hides it from
  phones < v3; phone resets its pull cursor when its schema version rises). Order screen "Correct this order (admin)", shop ledger: tap an
  entry (admin) to correct; "Corrected by X on ..." notes; More -> Corrections log.
- Server: /admin/clear ("Start fresh" card on /admin): backup "before clear", tombstones every row except settings, deletes uploaded bills.
  Push now answers `stale` (server rows newer than the pushed edit) and the phone applies them: a phone with an unsent older edit no
  longer keeps a row that was cleared/corrected elsewhere.
- Tests: npm test (16 groups incl. both list layouts, stock points, dates), db-check.sh (corrections + sync + stock equal), sync-check
  (start fresh + stale), check-auth/admin/check.mjs, migration 1.8.0 -> 1.9.0. Test transports now send v=SCHEMA_VERSION.
- TO DO BY THE USER after installing 1.9.0: /admin -> "Clear all data" (CLEAR), then import Fresh list (26-11), Packaged dairy list
  (27.6.26 .xls), Retailer list (DOC-...-WA0095) in that order.
- 1.9.1 / vc15: "Start fresh" also IN THE APP: More -> "Start fresh: clear all data (admin)" (type CLEAR) -> POST /admin/clear, then syncs.

## 2026-11-26 (cloud) 1.10.0 / vc16 — WEBSITE: the same app in the browser, in sync with the APK
- URL: https://distributor-desk-cloud.onrender.com/web (same logins, same shared data, same sync; works on laptop + phone browser).
- How: Expo web build of THIS codebase (react-native-web), so every app change is also a website change. `scripts/build-web.sh`
  -> `server/web` (committed: Render serves it; rebuild + commit it on every release that changes the app). Server serves /web/*
  with COOP/COEP/CORP headers (cross-origin isolated), SPA fallback to index.html, path traversal blocked (checked).
- Database on the web: expo-sqlite's web build answers SYNC calls from a worker with a ~ms timeout ("Sync operation timeout" at
  start-up and on big queries) -> NOT used. `src/sqlite.web.ts` = sql.js (SQLite WebAssembly, /web/sql-wasm.wasm) in the page with
  the same sync API (execSync/runSync/getAllSync/getFirstSync/withTransactionSync); whole DB saved to IndexedDB 0.8 s after a change
  and on tab hide. `src/sqlite.ts` = expo-sqlite on the phone (Metro picks .web.ts for the website). index.ts: website waits for the
  engine (`ready`) before requiring App; phone registers at once.
- Web shims: `src/webshim.ts` maps Alert.alert to window.alert/confirm (RN-web Alert is a no-op); files.ts: readBase64 (fetch blob),
  saveFile + shareFile = download, invoice = browser print dialog (Save as PDF); track.ts GPS phone-only; update check hidden on web;
  app shown as a centred 640 px column on big screens. SERVER_URL on web = the page's own origin.
- Verified in Chromium against a local server: setup/login, Excel import through the browser file picker (19 fresh products), sync
  push/pull, reload keeps login + data, a shop + order pushed by a "phone" appears on the website with the right due.
- Two browser tabs = two local copies (both sync; fine). Repo grows ~2-6 MB per web rebuild (hashed bundles): acceptable for now.
- server/.gitignore re-includes web/assets/node_modules (icon fonts of the website); first live deploy had no icons.

## 2026-11-28 (cloud) 1.11.0 / vc17 — "like Tally" + easier to use (client: not user friendly)
User chose: Tally = WORKING DATE + DAY CLOSING; pain points = hard to read/find, slow order entry, too many screens/buttons.
- Working date (db.workDay/setWorkDay, ops/admin; in memory, back to today on restart): `stamp()` dates every new entry (orders, payments,
  returns, order returns, deliveries, crates, bill receipts, stock moves) on it, keeping the time of day. DateBar (src/screens/DateBar.tsx)
  on Home, Day closing, Load the vans, Route, and New bill when not today (blue = today, butter = other date, red = closed).
- No carry-over: dispatchOrders(day) = THAT day only (was: + older undelivered); Route "ordered" = orderedOn(day).
- Day closing (src/screens/DayClose.tsx): stock opening + GCMMF bill + came back - sold - damaged = closing (+ value), money (sales,
  collections Cash/UPI/Cheque, cash to hand over, all dues at end of day = duesAsOf, profit), vans; "Close this day" (ops/admin) writes
  `days` (synced table, key 'YYYY-MM-DD', SCHEMA_VERSION 4, server MIN_V days:4; ops may write, only admin may delete = reopen).
  Closed day: assertOpen() blocks ops/delivery entries on it; admin can still enter/correct; "changed after closing" warning.
- Home rebuilt: date bar, 3 big totals (Sales / Collected / To collect), 6 big steps: GCMMF bill -> Sales to shops (+ big "New bill for
  a shop") -> Load the vans -> Deliveries & returns -> Collections -> Close the day. Stock points summary, profit, dues, recent moved out.
- Bigger text/buttons (ui.tsx: t 16, sub 14, h1 28, h2 18, buttons min 50 px, fields 17, tab bar 13 px labels / 25 px icons).
- New bill: a quantity box on every product row (type the number, Tally-style), shop's usual products (standing + last bill) first with
  a star, pre-filled from the standing order (banner + Clear), button "Save bill". Names: "New bill", "GCMMF bills (purchase)", "Load the vans".
- Checked on the web build with the client's real files: Nooka Raju Shop pre-fills 4 items = Rs 1,494.90 and Satish Mithilapuri
  Rs 4,464.64 = exactly the "Order value" column of their retailer sheet.
- Tests: db-check (working date stamping, day-only dispatch, close/lock/reopen, duesAsOf, days sync); the laptop's dispatch test now
  asks for a day (dispatchOrders(0) used to mean "all").
- 1.11.1 / vc18: **delete a user (admin only)**: More -> Users -> Edit -> "Delete this user". Server `DELETE /users/:id` (auth.deleteUser):
  row kept with `deleted_at` (name stays on everything they entered), active=false, username renamed `~deleted-<id>-<name>` (free to
  reuse), all sessions removed; hidden from /users and the driver list; nothing in desk_rows / desk_track is touched. Not yourself,
  never the last active admin; ops/delivery get 403. "Switch this user off" stays for a temporary stop. Tested in check-auth.mjs.

## 2026-11-29 (cloud) 1.12.0 / vc19 — scan bills with the camera
- Bills ("GCMMF bills (purchase)") -> **"Scan bill with camera"** (main button; "Choose PDF bill" stays). Phone: Google ML Kit
  document scanner (`react-native-document-scanner-plugin` 2.0.4, NEW NATIVE MODULE -> needs a fresh APK build, an OTA/JS-only update
  is not enough): finds page edges, crops, straightens, filters, retake, up to 10 pages per scan, can also import from the gallery.
  Needs Google Play services (downloads the scanner module on first use); no CAMERA permission in our app (ML Kit's own UI).
- Pages -> one PDF ON THE PHONE (`jpegsToPdf` in logic.ts: JPEGs embedded as-is, DCTDecode, A4-width pages, no library), then the
  same `POST /bills` upload as a picked PDF -> server pipeline unchanged. Name "Scan DD-MM-YYYY HHMM.pdf". 12 MB cap like PDFs.
- Website (`src/scan.web.ts`): same button opens the camera / photo picker (`capture=environment`), photos shrunk to 2400 px JPEG in
  a canvas, same PDF builder. Native module never enters the web bundle (Metro picks scan.web.ts).
- Checked: npm test (jpegSize, PDF structure + xref offsets, base64 with Android line breaks), tsc, expo export android + web;
  a generated 2-page scan PDF renders correctly through the server's own `pagesForAi` (unpdf). NOT device-tested, APK NOT built.
- 2026-11-29 RELEASED: APK 1.12.0 / vc19 built in the cloud session (android/ kept, versionCode/Name bumped in app/build.gradle,
  no prebuild; scanner autolinked), signed desk-release.keystore (f1a9c014...d7ec), 33.2 MB, PUBLISHED via scripts/publish.sh.
  main fast-forwarded to 1b05dec; Render deployed, /web serves the new bundle. Still NOT device-tested.

## 2026-11-29 (cloud) 1.13.0 / vc20 — previous dues + previous day bills
- **Previous dues** (screen `PrevDues`, Home -> "Previous dues", More -> Import card -> "Previous dues of shops"; ops/admin):
  dropdown (`RetailerPicker`: tap -> searchable sheet by name/area/route/phone) -> "Previous due ₹" prefilled with the shop's
  current one -> Save = sets `retailers.opening_due` (db.setOpeningDue; SET, not add, so saving twice never doubles it). Shows the
  new balance before saving; list of shops with a previous due + total; tap one to edit. Admin changes logged as 'prevdue' in the
  corrections log (server lets only admin write `edits`). Ageing treats it as 30+ days, as before.
- **Previous day bill**: New bill has a "BILL DATE" row (ops/admin): ‹ › step days, "Today"; Home -> "Previous day bill" opens
  New bill on yesterday. It is the working date (db.setWorkDay), so the bill, its stock move, crates etc. are dated that day.
  Closing stock is worked BACK from today's stock (stockDay), so the missed day's closing, the next day's opening and today's stock
  all come out right with no recalculation (db-check: a bill missed 2 days ago, entered by ops). Closed day: ops blocked, admin allowed.
  The working date stays on that day after saving (several missed bills in a row); the butter bar on Home shows it is not today.
- Checked: npm test, tsc, db-check (throwaway PG16), web build driven in Chromium at 390 px (previous due 1494.90 saved, list +
  total; bill saved 2 days back shows "27 NOV" and the new balance).
- 2026-11-29 RELEASED 1.13.0 / vc20: APK (signed f1a9c014...) PUBLISHED via scripts/publish.sh; main updated, Render deployed, /web live.

## 2026-12-01 (cloud) 1.14.0 / vc21 — client: stock point sales, final shelf stock, live map in the app; previous day bill removed
- **Previous day bill removed**: Home button and New bill's BILL DATE row are gone. The working date (DateBar on Home) stays; if it is not
  today, New bill shows a butter note "saved on <day>" with a "Today" button so a bill never lands on another day by mistake.
- **Sale at stock point** (Home step 2, before the vans): New bill with `counter` -> `orders.counter = 1` (new synced column, ADDED_COLUMNS;
  old phones ignore it). Shops on a van route get an "At stock point / On van: <route>" switch on New bill; shops with no route are stock
  point sales anyway. Counter bills count under the main stock point (kept at once), never show in Load the vans, Order shows "Sold at stock point".
  Home is now 8 steps: GCMMF bill -> Sale at stock point -> Van bills (by route) [+ New bill for a shop, Previous dues] -> Load the vans ->
  Deliveries & returns -> Collections -> Final stock on shelf -> Close the day.
- **Final stock on shelf** (screen ShelfStock, Home step 7, link from Close the day): type the physical count per product (blank = not
  counted, 0 = counted as zero), or "Get Excel template" (ID, Code, Product, Pack, Group, Stock in app, Final stock on shelf; all milk & curd
  + packaged products with stock) -> fill the last column -> "Upload filled Excel" fills the boxes for review -> Save. Matching: ID, else code,
  else name + pack (`parseShelfSheet`). Save (`db.saveShelfCount`, ops/admin, closed day blocked) writes one `stock_moves` row kind 'count'
  per counted product with qty = counted - app stock (0 = matched), so stock = the count and that day's closing = the count. StockMoves has
  `cnt`; shown as "Short/Extra on shelf count" in Close the day (+ value at landing price), Stock points, stock report. Red warning when van
  bills are not yet marked delivered (their unsold packets are not back yet, the count would be off).
- **Live map in the app** (screen LiveMap; Load the vans -> "Live map", per rider "See on map", Order -> "Where delivered"): Leaflet 1.9.4
  (unpkg) + OpenStreetMap tiles in `react-native-webview` 13.15.0 (NEW NATIVE MODULE -> fresh APK) / an iframe on the website (works under
  the site's COEP: crossorigin scripts + CORS tiles). Riders' last point (+ accuracy circle), today's trail (fixes worse than 100 m dropped),
  delivered shops as green dots, red when on duty with no point for 10 min; refreshes every 15 s. Server `GET /track/today?from=<phone's
  start of day>` (admin/ops). Rider GPS: Accuracy.High, every 30 s / 25 m while on duty (was Balanced, 2 min / 50 m); delivery stamp needs <= 50 m fix.
  No Google Maps key needed. OSM tile policy: fine for a few users; if usage grows, switch the tile URL in src/map/html.ts to a paid provider.
- Checked: npm test (shelf template round trip through real .xlsx, hand-typed sheet, counter stock points, stockDay with cnt), tsc,
  db-check.sh + server checks on throwaway PG16, expo export android + web; website driven in Chromium at 390 px with seeded data:
  stock point sale (Gold 6) -> Gold 104; template downloaded, filled (Taaza 178 vs 180, Curd 70), uploaded, saved -> "Short 2 (₹50)";
  Close the day 400 in - 46 out - 2 short = 352; live map showed both riders, trails and 2 delivered shops.
- 2026-12-01: 1.14.0 / vc21 APK BUILT + signed (f1a9c014...) but NOT released: pushing to main was refused by the session's permission
  check, so it waits for the user. 1.15.0 below supersedes it (same session).

## 2026-12-01 (cloud) 1.15.0 / vc22 — shop locations, fastest route + navigation for delivery, route adherence for ops
- **Shop location**: `retailers.lat/lng/loc_acc/loc_at/loc_by` (ADDED_COLUMNS, synced). Retailer screen card: ops/admin "I'm at the shop:
  save location" -> PickLocation (pin follows the phone's GPS at BestForNavigation, accuracy shown green <= 15 m / butter <= 40 m / red,
  drag the pin or tap the map to adjust, "Save anyway" prompt when > 40 m). Once saved: Navigate / On map / admin "Correct" (logged
  'shoploc' in the corrections log; db.clearShopLocation admin). Ops cannot move a saved location: db.ts throws, and the SERVER keeps the
  saved one on an ops push (sync.mjs, like credit_limit; sync-check 7b). Retailers list: "No location (n)" chip + 📍 on saved shops.
- **Stock point location**: settings point_lat / point_lng (admin; Stock points -> godown card). Vans' routes start there.
- **Fastest route**: server `POST /route/trip` (any login) -> public OSRM router (`OSRM_URL` env to swap), trip from the start through all
  stops, cached 6 h; returns order, legs, km, min, road line. App falls back to `planStops` (nearest-next + 2-opt, straight line, km x1.3)
  when offline. Render needs no new env var (NOTE locally Node needs NODE_USE_ENV_PROXY=1 behind the sandbox proxy).
- **Delivery: My deliveries -> "Route & navigation"** (RoutePlan): my undelivered shops in fastest order from MY GPS position, road line,
  numbered stops (next = big butter pin), "Next shop" card with km/min, **Navigate** (Google Maps turn-by-turn: `google.navigation:` on
  Android, directions URL elsewhere; src/nav.ts) and **Delivered** (same MarkSheet as My deliveries); re-plans after each delivery.
- **Ops: Route map per van** (Stock points van card "Route map ›", Today's route button): that route's shops (today's bills, else all
  shops on the route) from the stock point; "Save this order as stop numbers" (db.setRouteOrder).
- **Live map adherence**: per rider "Driven X km (trailKm, jitter ignored) · fastest route Y km · N/M shops in planned order"
  (followedPlan) and the planned route dashed next to the solid driven trail.
- Map page (src/map/html.ts) now: numbered stop pins, white-cased road line, blue "me" dot with accuracy, draggable pin, events back to the
  app (WebView postMessage / iframe postMessage), bigger zoom buttons. Website GPS uses navigator.geolocation (expo-location's web
  watcher crashes when stopped: "LocationEventEmitter.removeSubscription is not a function").
- Checked: npm test (haversine, planStops incl. 2-opt, followedPlan, trailKm jitter, navUrl), db-check (roles, ops cannot move, admin
  corrects + log, point location, stop numbers, sync to phone B), sync-check 7b (server enforcement), server checks, tsc, web build driven
  in Chromium with browser geolocation: Sky Park saved at ± 8 m, ops route map 3 stops 8.5 km by road, rider route 2 stops 5.1 km with
  Next shop card, live map planned vs driven. Real OSRM answered through the local server.
- 2026-12-01 RELEASED 1.15.0 / vc22 (includes 1.14.0): main fast-forwarded to 706bede (user said "Push it"), Render deployed
  (/route/trip live), APK signed f1a9c014... PUBLISHED via scripts/publish.sh (33.6 MB). NOT device-tested.

## 2026-12-01 (cloud) 1.15.1 / vc23 — shelf count fixes (client asked why "+12" / "+86")
- Explained: the number is shelf count minus the app's stock at that moment. Curd 1kg packet: app -5, shelf 7 -> +12; Curd 450g: app -43,
  shelf 43 -> +86. App stock was BELOW ZERO because more was billed than had been added to stock (GCMMF bill / opening stock not entered).
- BUG fixed: on a past working date (here Mon 30 Nov) the count was compared with TODAY's stock and set stock to the count, wiping out
  later days' sales. Now `appStockAt(stamp())` = the app's stock at that moment of the working date; diff against it; stock += diff.
- ShelfStock: "In app" (or "In app that day") = stock on the working date; red when below zero with "Is a GCMMF bill not added to
  stock?"; the count line now reads "app was N short of the shelf, corrected" instead of "counted today (+N)".
- db-check: past-date count keeps later sales; oversold to -5 then counted 7 gives +12.
- 2026-12-01 RELEASED 1.15.1 / vc23: main 6a0d167 (user: "Push it and publish"), APK PUBLISHED (signer f1a9c014...).

## 2026-12-01 (cloud) 1.16.0 / vc24 — shop rates, morning stock check, GCMMF bill "received as billed"
- **Shop rates** (client: "retailer specific cost change"; taken as the SELLING rate per shop): new synced table `rates(retailer_id,
  product_id, price, updated_at, by_name)`, SCHEMA_VERSION 5, server TABLES + MIN_V rates:5 (ops may write/delete, delivery not).
  New bill: the price on each product is tappable (ops/admin) -> RateSheet: type the rate, tick "Use this rate for <shop> on every
  bill from now" (saves db.setRate; same as normal rate = removes) or untick = this bill only. insertOrder resolves rate = typed > shop
  rate > product rate, so route standing orders (placeOrders) use shop rates too; Route's batch totals follow. Shop page: "Special
  rates (n)" card (rate in red if below normal), X = back to normal rate.
- **Morning stock check** (Home step 1, ShelfStock with params.morning): physical count vs OPENING stock (appStockAt(day start));
  rows that differ are highlighted red; save = 'mcount' stock moves at 00:00 of the working date (before every entry of the day), so
  "opening on shelf" = the count. StockMoves.mcnt; Close the day: "Opening stock (app) / ± Morning check / = Opening on shelf
  (correct)"; Stock points + stock report lines. A second morning count the same day compares with the corrected opening (no doubling).
  Home is now 9 steps (Morning check, GCMMF bill, Sale at stock point, Van bills, Load, Deliveries, Collections, Final stock, Close).
- **GCMMF bill -> Add to stock**: every line has "Received as billed (same item & qty)" ticked; untick -> type packets that really
  came (0 = none) and/or "change" the product; "+ Item received that is not on the bill" (existing product + packets). A swapped
  product does NOT take the bill line's landing price. Summary + alert: "N lines received differently: take it up with GCMMF".
  The differences are not stored separately (stock follows what came; the bill PDF/summary stays on the server).
- Checked: npm test, tsc, db-check (rates on single/typed/route bills, other shop normal, morning count at 00:00 + no doubling +
  opening on shelf, swapped bill lines, sync to phone B), server checks; web build driven in Chromium (morning check, ₹25.50 shop
  rate -> bill ₹51, special rates card, bill received differently).
- 2026-12-01 RELEASED 1.16.0 / vc24: main 3dedde2 (user: "Push it and publish"), Render deployed first (web bundle has 'Morning stock check'), then APK PUBLISHED (signer f1a9c014...). NOT device-tested.

## 2026-12-01 (cloud) 1.16.1 / vc25 — below-zero stock alert on Home
- Home (ops/admin): red card "N products below zero stock" (db.belowZero(stamp()) = app stock on the working date < 0, most negative
  first; 4 shown, "Show all"), with the likely causes and buttons "GCMMF bills" and "Count the shelf" (morning check if no morning
  check and no bills yet that day, else final shelf count). App-only change (no server change). db-check covers belowZero.
- 2026-12-01 RELEASED 1.16.1 / vc25: main 3c6d76f (user: "Push"), APK PUBLISHED (signer f1a9c014...).

## 2026-12-01 (cloud) 1.16.2 / vc26 — Home "To collect" split
- Home tiles: Sales | Collected, then **Prev dues pending** | **Today to collect** (was one "To collect"). Per shop (db.duesSplit ->
  logic.splitDues): payments/credits of the day clear the OLDEST dues first; prev = start-of-day due still unpaid, today = rest of what
  it owes at the end of the working date. prev + today = all positive dues (db-check). Advances (negative) count as 0. App-only change.
- 2026-12-01 RELEASED 1.16.2 / vc26: main 529d6e8 (user: "Push"), APK PUBLISHED (signer f1a9c014...).

## 2026-12-01 (cloud) 1.16.3 / vc27 — morning stock check AFTER the GCMMF bill (client: 7 left + bill 12 = 19 on shelf)
- Before: the morning check compared the count with yesterday's closing only and was saved at 00:00, so a count taken after the bill
  (19) gave +12 AND the bill added 12 again -> 31. Now the morning check is compared with the app's stock at the moment of counting
  (= yesterday's closing + bill - sold so far), saved at that time, like the evening count. Each row shows
  "Should be on shelf: 19 = yesterday 7 + bill 12 (- sold n)"; butter warning when no GCMMF bill is in stock yet that day.
- Home order: 1 GCMMF bill, 2 Morning stock check, then sales... Close the day / Stock points: Opening, + GCMMF bill, ± Morning check.
- Data already saved the old way (e.g. stock 31): doing the morning check again (count 19) corrects it to 19 (-12).
- db-check: the client's case (7 + 12, counted 19 -> matches, stock 19; counted 18 -> 1 short).
- 2026-12-01 RELEASED 1.16.3 / vc27: main b1e4e57 (user: "Push"), APK PUBLISHED (signer f1a9c014...).

## 2026-12-01 (cloud) 1.17.0 / vc28 — who sold what to whom, per product
- `orders.by_name` (synced, ADDED_COLUMNS): the login that made the bill (editor = login name, else username). Server initSync fills it
  ONCE for older bills from desk_rows.by_user (the login that pushed the row; under the push advisory lock, seq bumped so phones pull
  it; bills that have by_name are never touched). Caveat: for an old bill later corrected by admin, by_user is the admin.
- Reports -> Sales: tap a product -> every line: shop (to whom), date/time, bill no, sold from (Stock point / van route), billed by,
  delivered by (driver; "collected at stock point" for counter/no-route shops; "(not yet)" until delivered), kept qty x rate, returns;
  totals per stock point/van on top; tap a line -> the bill. db.soldLines(from, to).
- Export to Excel: new sheet "Sold items" (one row per bill line: Date, Time, Bill no, Product, Pack, Qty, Returned, Kept, Rate,
  Amount, Sold to, Area, Sold from, Billed by, Delivered by, Delivered at).
- Tests: db-check (soldLines fields, by_name syncs), sync-check 12 (backfill once, seq bumped, existing names kept).
- 2026-12-01 RELEASED 1.17.0 / vc28: main 21cd4e7 (user: "Push"), APK PUBLISHED (signer f1a9c014...).

## 2026-12-01 (cloud) 1.17.1 / vc29 — morning check without "sold"
- Client: sold must not be in the morning stock. Van bills are made before loading, so those packets are still on the shelf at the
  morning check. Expected = yesterday's closing + bill (+ earlier checks/adjustments) = db.morningExpected(at) = app stock + the day's
  bills so far (out - ret); diff against that; the bills still come off stock (stock = count - sold). Row text: "= yesterday 7 + bill 12".
  db-check: van bill of 5 before the check, counted 19 -> matches, stock 14.
- Same 1.17.1 (before release): Home "Sale at stock point" and "Van bills" merged into one step 3 "Sales: vans + stock point"
  (sub: "Vans n bills · ₹ | Stock point n · ₹"; tap = Today's route; "New bill for a shop" below, the bill's own switch picks
  stock point or van). Home is 8 steps: GCMMF bill, Morning check, Sales, Load the vans, Deliveries, Collections, Final stock, Close.
- 2026-12-01 RELEASED 1.17.1 / vc29: main 6f5c174 (user: "Push"), APK PUBLISHED (signer f1a9c014...).

## 2026-12-02 (cloud) 1.18.0 / vc30 — GCMMF crates from the bills, crate deposit, GCMMF balance after closing
- Morning check confirmed as the client wants (yesterday's final count = closing, + today's bill, vs shelf, shelf wins); row label
  now "= yesterday's final stock 7 + bill 12" when yesterday had a final count.
- Bill reading: server parse.mjs reads "Closing Crate Balance" (crate_closing) besides "Crate in Current Invoice" (crates_in_invoice);
  AI prompt asks for a `CRATES|<in invoice>|<closing balance>` line (parseRows). check.mjs covers both.
- Add to stock: "Crates on this bill" (both figures prefilled from the bill, editable; empty = not printed) + "Crate deposit (separate
  from the goods): n x ₹150". Saved on purchases (new synced columns crates_sent, crate_closing). Bills list shows them per invoice.
- New synced table `gcmmf(k day, balance, crates_sent, crate_closing, updated_at, by_name)`, SCHEMA_VERSION 6, server MIN_V gcmmf:6.
  Screen GcmmfAccount (Home step 9 "GCMMF balance & crates" after Close the day; link on Close the day): ops/admin type the GCMMF
  balance as on date (allowed after the day is closed); crates per day = bills of that day added (milk + curd), typed figures win;
  credited = previous closing + sent - closing (logic.crateDays; a day without a closing balance is skipped, the chain continues);
  crates held = closing x crate rate (settings crate_rate, default ₹150, admin); averages: sent / days with bills, credited / days with
  an earlier balance, held = mean closing; "zero credited" days; last 30 days table. Note shown: this is what GCMMF credited, not
  where crates physically are.
- Starting balance: bills added before 1.18.0 have no crate figures; to start the chain, set the working date to the day before and
  type that day's closing crate balance on the GCMMF screen.
- Tests: npm test (client's 26-11 example: 380 + 136 - 243 = 273, zero-credited day, skipped day, averages), db-check (bills ->
  crates, typed override, balance, roles, sync), check.mjs (bill reading). Web: receive sheet + GCMMF screen driven in Chromium.
- Same 1.18.0 (before release): **Business as on date** (screen BusinessAsOf, admin; Home button under step 9 + GCMMF screen),
  the client's partners' check. Set-up in settings (biz_start, biz_opening, biz_confirmed_to, biz_confirmed_profit,
  biz_expense_month, biz_investment, biz_interest_lakh; admin only). New synced table `topups(id, at, amount, partner, note)`
  (admin only on the server too; minus = money taken out). gcmmf gets `cash` (cash in hand at day end, typed with the GCMMF balance).
  logic.businessCheck: profit = confirmed profit + app profit (days after the confirmed date that have bills) + estimate for days with
  no bills at the average daily profit ((confirmed + app) / (confirmed days + app days)); should = opening + top-ups + profit;
  less crates held (latest closing crate balance x rate) = should be in cash/pending/GCMMF/stock; "What is there" = latest cash typed
  + shop dues + latest GCMMF balance + stock at landing price, gap shown; expenses = per month x days/30, interest = investment/1e5 x
  ₹ per lakh x days/30, "after expenses and interest" from "should be in business". Client's numbers reproduced exactly in npm test
  (338,342.07 / 301,892.07; estimate to 2-12: 3,627/day, 159,577, 360,103, 323,653; 68,200 + 12,076 = 80,276 -> 279,827).
  Interest on money held by a partner (Prasad) not included (client still to answer).
- 2026-12-02 RELEASED 1.18.0 / vc30: main 94f9b57 (user: "Push"), Render deployed first, then APK PUBLISHED (signer f1a9c014...).

## 2026-12-02 (cloud) 1.18.1 / vc31 — crate figures for bills read before 1.18.0
- Client screenshot: 4 bills of 02-12 showed "sent ? · closing balance ?" (added to stock before the reader picked up crates).
- Server `POST /bills/:id/crates` (ops/admin): reads ONLY the crate figures of the stored bill file: PDF text layer (parseBills),
  else a short AI question (CRATE_PROMPT: "CRATES|bill no|crate in current invoice|closing crate balance", parseCrateLines) on the raw
  PDF and the page images, one model at a time until every invoice has both numbers (90 s cap); saved into desk_bills.summary.
- App GCMMF screen: "Get crate figures from the bills" (when any bill of the day lacks them): takes figures already in the bill
  summaries, else calls the endpoint per bill file; db.setPurchaseCrates fills only empty figures (synced). Whatever still cannot be
  read is typed in the correction boxes. Checked locally: text-layer bill -> 104/200 + 32/43, delivery 403, button fills the screen.
  Scanned (no text layer) bills use the AI path: not testable here without keys, same ask() as bill reading.
- 2026-12-02 RELEASED 1.18.1 / vc31: main ca6002b (user: "Push"), server live first (/bills/:id/crates -> 401 unauthenticated), APK PUBLISHED.

## 2026-12-02 (cloud) 1.18.2 / vc32 — "105 crates" vs 102
- Client: bill 1166104366 summary said 105 crates, the GCMMF page used 102. 102 is right: the lines are 102 CRT (crates) + 3 CAR
  (paneer cartons); GCMMF's "Crate in Current Invoice" counts crates only. The code summary counted CRT + CAR as "crates".
  Now "102 crates + 3 cartons" (parse.mjs lineCrates/summarize); GET /bills rewrites the sentence for stored bills too.
  Bill card: red note when the printed crate count differs from the CRT lines. check.mjs covers the wording.
- 2026-12-02 RELEASED 1.18.2 / vc32: main 075fd8e (user: "Push"), APK PUBLISHED.

## 2026-12-02 (cloud) 1.18.3 / vc33 — audit of the flows ("check for silly mistakes like 105 vs 102")
- Crates per SUPPLY date (bill date), not the day added to stock; closing balance = latest bill of each series (1166 milk / 1167
  curd: first 4 digits) then added, not every bill's closing added (two milk bills on one day doubled it). logic.billDateKey,
  logic.dayCrates; GCMMF screen lists "Bills with supply date ...".
- Crates credited only when previous closing, sent AND closing are known (an unknown "sent" counted as 0 claimed "zero credited").
- "+ GCMMF bill" on Close the day / Stock points / Home step 1 / morning check counted admin stock corrections (adj) as received:
  now godown.received = bills only, godown.adjusted shown as "± Stock corrections (admin)".
- Reports -> Sales: product header said "qty" (billed) while its rows show kept: now "billed 38 · 2 came back · kept 36".
  Stock report formula line includes shelf checks.
- Standing orders (RouteOrders) chose shops by TODAY's weekday while Today's route uses the working date: now the working date.
- WhatsApp payment receipt dated today even for a payment on a past working date: now the payment's date.
- Load the vans: "Left in godown" said "yesterday's closing + today's bill" but shows the stock right now: label fixed.
  Bills: "1 uploads" -> "1 upload".
- OPEN QUESTION for the client: both invoices print "Crate Account 6000004": if milk and curd share ONE crate account, the day's
  closing is the last invoice's balance, not milk + curd added (as the client described). Code follows the client for now.
- Same 1.18.3 (before release): **final count = closing** (client: counted 0 yesterday, opening today was not 0). Cause: the final
  count was saved at the time it was taken; anything entered for that day afterwards (late delivery/unsold back, a bill or return on
  that working date) moved the closing. Now: the final count is saved at 23:59:59.999 of the working date (db.dayEnd) and stores the
  counted quantity (new synced column stock_moves.counted); "stock now" views use dayEnd (Home below-zero, ShelfStock).
  db.finalCountGaps(day) finds products whose closing is not the last final count (older counts: the stock right after the count);
  db.alignFinalCount(day) adds one correction at the end of that day (ops; closed day admin). Banner FinalCountGap: Close the day
  ("Closing is not the final count"), Home + morning check for yesterday ("Opening is not yesterday's final count"), with
  "Make closing of <date> = final count". db-check: client case (count 0, late return 3 -> fix -> opening 0) + old-style count.
- 2026-12-02 RELEASED 1.18.3 / vc33: main fbcfbde (user: "Push"), APK PUBLISHED (signer f1a9c014...).

## 2026-12-03 (laptop) 1.18.4 / vc34 — from the client calls of 2-12 (22:24 + 22:39, walkthrough of 1.18.3)
- Calls transcribed locally (faster-whisper large-v3-turbo, CPU; Telugu/English mix rendered as English, rough). The client walked the
  Home steps; most items were confirmations of what 1.16-1.18 already do (morning check = yesterday's closing + bill vs shelf, shelf wins;
  shop-wise rate "use on every bill from now"; GCMMF balance & crates after closing; business as on date).
- **Final stock on shelf / morning check: why short** (client: "difference = leak or misplaced / not traceable; leak goes back next day,
  written off"): short rows get Leak / Not traceable chips (default Not traceable); saved on the count move (new synced column
  stock_moves.reason, ADDED_COLUMNS); save message splits the short by reason; Close the day: "Short on shelf: Leak n · Not traceable n"
  (db.shortByReason, counts before 1.18.4 show as "No reason").
- **"Two bills"** (client: save from the standing order gave two bills): New bill warns when the shop already has a bill on the working
  date (Today's route standing orders + a New bill = two) and asks "Make another?"; double-tap guard on Place order and Route "Save all".
- NOT done / to ask the client (transcript unclear): (1) collections vs bank — shops pay into Bank of India, BOI -> GCMMF + HDFC;
  they want collected vs transferred to match (Pujitha posts it; WhatsApp group). Recording transfers to GCMMF is not built.
  (2) "10,669.82 on the starting page, I'll correct it". (3) GCMMF portal API (user/password) — client to check access.
  (4) "There is no GCMMF bill with this date" on GCMMF screen around 1st/2nd (supply date vs working date?).
  (5) one retailer with five shops: one rate for all five? (today a rate is per shop).
- Checked: npm test, tsc, db-check + sync-check on throwaway PG17 (reason syncs, billsOn), check-auth/admin ok; check.mjs 500 on the
  bill-reading step locally (needs AI keys; server code unchanged).

## 2026-12-03 (laptop) 1.19.0 / vc35 — Collections vs bank transfers (client call 2-12, 22:39)
- Client: shops pay into Bank of India; from BOI money is transferred to GCMMF and HDFC (Pujitha posts it). Collected should = transferred.
- New synced table `transfers(id, at, amount, to_acct, note, by_name)`, SCHEMA_VERSION 7, server MIN_V transfers:7 (v6 phones never get
  the rows); ops/admin write + delete (delete only while the day is open: assertOpen), delivery not.
- Screen BankCheck ("Collections vs bank"; Home button under step 6 "Collections" shows "₹x not transferred" / "matches ✓"): working date's
  collections by mode vs transfers (To GCMMF / HDFC / Other + UTR), difference this day, and running "since the first transfer entered:
  ₹x collected, not yet transferred" (collections before the first transfer are left out). GCMMF screen shows "Transferred to GCMMF this day".
- NOT linked to the GCMMF balance (that stays typed from GCMMF's statement). Cash collections are counted as collected: if cash is not
  deposited into BOI, the gap shows as "not transferred" (ask the client whether cash should be left out or have a "deposited" step).
- Checked: tsc, npm test, db-check (bankDay math, running total, roles, delete, sync to phone B), sync-check (v6 hidden, v7 sent,
  delivery rejected), check-auth/admin.
- 2026-12-03 RELEASED 1.19.0 / vc35: main 52b1cfc, server deployed first, APK PUBLISHED.

## 2026-12-03 (laptop) 1.19.1 / vc36 — transfers read from the WhatsApp group
- User: "we have to get the bank thing from WhatsApp as per the client, they share it in a group" (text or screenshots, not sure which).
- Collections vs bank -> "Read transfers from WhatsApp" (BankImport): (1) paste copied messages, (2) exported chat .txt or .zip
  (files.pickChat; zip read with XLSX.CFB, no new dependency; own UTF-8 decoder), (3) screenshots (files.pickShots, up to 8 JPEG/PNG)
  -> server `POST /bills/bank` (ops/admin; same ask() as bill reading, Gemini first then OpenRouter free; BANK_PROMPT answers
  `TXN|dd-mm-yyyy|DEBIT/CREDIT|amount|party|UTR`; nothing stored on the server).
- logic.parseBankText (WhatsApp Android/iPhone headers, multi-line messages, bank SMS: Rs/INR/₹ amount, debit vs credit, UTR/Ref/RRN or a
  12-digit UPI ref, date from the header else from the SMS text, GCMMF = gcmmf/amul/gujarat co-op/kaira, HDFC), parseBankAi, sameTransfer
  (same UTR, else same amount same day) -> rows to confirm: money out ticked, money in / already added not ticked; "Sent to" chips required.
  Saved with the message's date (addTransfer `at`); a closed day refuses (listed in the alert). Typing by hand stays.
- NOT verified: the AI screenshot path on Render (needs real screenshots + keys); real messages from the client's group (formats guessed
  from common BOI/UPI SMS). Ask the user for one real message + one screenshot to tune.
- Checked: npm test (parsers on Android/iPhone chat, bank SMS, AI lines, duplicates), tsc, db-check (dated transfer, closed day refused),
  sync-check (/bills/bank 400 on bad input, 403 for delivery), real deflated .zip read with XLSX.CFB.
- 2026-12-03 RELEASED 1.19.1 / vc36: main 799e076, server deployed first, APK PUBLISHED.

## 2026-12-03 (laptop) 1.19.2 / vc37 — transfers from Bank of India alert EMAILS (automatic)
- User: "build 2 (bank email alerts), because I get a debited message when I transfer".
- Server `server/bankmail.mjs` (deps imapflow + mailparser): reads ONE mailbox over IMAP, only mails whose sender contains BANK_MAIL_FROM
  (default "bankofindia"), last 30 days the first time then from the newest kept mail - 2 days; table desk_bank_mail(id = Message-ID,
  at, sender, subject, body, status new/done/ignored). Polls every 10 min while awake + when the app asks (GET /bank/mail?check=1,
  at most every 3 min). POST /bank/mail/done {ids, status}. ops/admin only. A wrong password is reported, never crashes.
- **Render env to set (Distributor Desk service): BANK_IMAP_USER, BANK_IMAP_PASS (Gmail App password, needs 2-step on that Gmail),
  optional BANK_IMAP_HOST, BANK_MAIL_FROM (part of BOI's sender address once we see a real alert).** Until set, the app hides the button.
  Suggested set-up: a new Gmail for the business; in the inbox that gets BOI alerts, a Gmail filter "from: bankofindia" -> forward to it.
- App: Collections vs bank shows "N new bank emails: review" -> BankImport loads them (logic.parseBankMail = whole mail is one txn,
  date from the text else the mail's date) -> same confirm list as WhatsApp; added = done, unticked / no amount = ignored (stop showing).
- NOT verified against a real mailbox / a real BOI alert email (sender address and wording guessed). check-bankmail.mjs covers the
  store with a fake mailbox + mailparser on an HTML-only alert.
- 2026-12-03 RELEASED 1.19.2 / vc37: main 9eeb8bf, server deployed first, APK PUBLISHED. Then 689a532 (server only): each mailbox
  check logs "bank mail: N alert(s) found, M new" or "bank mail: mailbox error: ..." (Render logs, service distributor-desk-cloud).
- 2026-12-03 user SET the Render env (BANK_IMAP_USER / BANK_IMAP_PASS). VERIFIED from Render logs: IMAP login works,
  "bank mail: 8 alert(s) found" (the first boot stored them, status 'new'). Real BOI email wording still NOT checked by us.

## RESUME HERE (2026-12-03, laptop -> continue anywhere) — current: 1.19.2 / versionCode 37, LIVE + PUBLISHED, main 689a532
- Pending with the USER: open Collections vs bank on 1.19.2 (admin/ops) -> "8 new bank emails: review" -> report any missing,
  wrong amounts, or blank "Sent to". Ask them to forward ONE real BOI alert email (account no. blanked) to tune
  src/logic.ts parseBankMail / oneTxn (and BANK_MAIL_FROM if BOI's sender lacks "bankofindia"). Add that email as a check in scripts/check.ts.
- The bank-mail DB table desk_bank_mail lives in the app's own Postgres (NOT on Render; no Render MCP query). Look at it through the app
  or server logs only. Server tests TRUNCATE: throwaway PG only (see the server-tests rule above), never server/.env.
- Open client questions (unchanged): cash in/out of the collections-vs-transfers check; "10,669.82 on the starting page"; GCMMF date
  issue; one rate for a retailer's five shops; GCMMF portal API; a real WhatsApp bank message/screenshot to tune parseBankText.
- Release recipe (laptop): bump app.json + android/app/build.gradle (versionCode/versionName by hand); gradlew assembleRelease with
  JDK 17 — CHECK the gradle exit code (a Windows "file used by another process" on mergeDexRelease = just rerun; once a stale APK was
  nearly published); aapt2 badging + apksigner (signer f1a9c014...d7ec); sh scripts/build-web.sh; commit; git fetch first;
  git push origin master:main; wait for the /web bundle hash; PUBLISH_KEY from ~/distributor-desk-keystore-v2/HANDOFF-laptop.md
  sh scripts/publish.sh. Cloud sessions build the APK in the session itself (see 2026-11-24 line ~169 and 2026-11-29 line ~417: JDK 17, signing from the keystore handoff, Maven 429 -> retry); there is NO CI workflow.

## 2026-12-03 (cloud) 1.20.0 / vc38 — client's 7 points
1. Collections vs bank: two kinds of entries. `transfers` gets `kind` ('out' | 'deposit') + `from_acct` (ADDED_COLUMNS). **Collection ->
   bank** = deposit into BOI / Central Bank (db.BANKS; refused for GCMMF/HDFC); **Bank -> out** = from BOI / Central Bank to GCMMF /
   HDFC / other. bankDay: deposits, cash collected, deposited, cashLeft (+ running since the first deposit); "collected vs transferred
   out" and sentToGcmmf count only kind 'out'. BankImport rows: Bank -> out / Collection -> bank chips, From/Into bank chips.
2. **Previous days frozen**: assertOpen refuses ops/delivery on any day before today unless admin unfroze it (settings
   'unfreeze:YYYY-MM-DD'; db.setDayFrozen, admin). Also on cancel bill, delete payment, assign orders, GCMMF entry. DateBar shows
   FROZEN / UNFROZEN and the admin button. Client-side rule like closed days. NOTE: next-morning bank alerts dated yesterday need admin.
3. Bank emails newest first (server ORDER BY at DESC + app sort); BANK_MAIL_FROM default "bankofindia,centralbank" (IMAP OR search);
   each alert tagged BOI / Central Bank from its sender/text. Central Bank's real sender address NOT verified yet.
4. Previous (opening) dues count only from the day the shop was added (r.created_at), so 27-11 (before the app) shows nothing; a
   previous due is always an older due (never "this day's" bill).
5. Final count -> next opening automatically, nothing shown: alignFinalCount now changes the count entry itself (qty, counted), run
   silently on Home (yesterday + working day), Close the day and the shelf screens; also on frozen/closed days; ops/admin phones only.
   Two phones doing it write the same row/value (no double correction). The 1.18.3 banner is gone.
6. Home shows only the day: Sales | Collected | To collect (this day's bills unpaid). New Dues screen (tabs This day's bills / Older
   dues, per shop, db.duesSplitByShop; "Set a shop's previous due" -> PrevDues) from the To collect tile and the "Dues" button.
7. **Stock never below 0**: insertOrder refuses a line above the stock (route batches shop after shop), godown write-off, undoing a
   return, admin bill corrections that push it lower, "Stock now" < 0. New bill / standing orders block instead of "Place anyway".
   Stock already negative from older versions: the shelf count brings it back (Home alert stays until then).
- Tests: npm test, db-check (freeze/unfreeze, ops + delivery refused, deposits/out, no-negative paths, auto final count without an extra
  row, dues from the shop's added day), check/auth/admin/bankmail (newest first). Web driven in Chromium.
- 2026-12-03 RELEASED 1.20.0 / vc38: main 6f2e6c8 (user: "Push"), Render deployed (first publish got 502 during the restart, retried after the deploy), APK PUBLISHED. android/app/build.gradle in the cloud checkout now at vc38.

## 2026-12-03 (cloud) 1.21.0 / vc39 — shops' requests (day before) -> GCMMF indent -> bill vs indent
- New synced tables `requests(k delivery day, retailer_id, product_id, qty, updated_at, by_name)` and `indent(k, product_id, qty packets,
  ...)`, SCHEMA_VERSION 8 (server MIN_V 8; ops write/delete). Frozen previous days lock them like any entry.
- Requests screen (Home step 10 "Next day: shop requests & GCMMF indent"; Today / Tomorrow / Day after): list of shops that asked;
  "Add / change a shop's request" = New bill in request mode (params.request = day; prefilled from the request, else the standing
  order; "Save request" = db.setRequest, replaces). "Start from standing orders" (db.requestsFromStanding: shops due that weekday with a
  standing order and no request).
- Indent screen: per product the shops' requests added up, default = rounded up to whole crates (logic.indentQty, per_crate), editable,
  "Save indent" (db.saveIndent replaces the day), "Share indent (WhatsApp)" (logic.indentText: "code name pack: N CRT", total crates).
  Once the day's GCMMF bill is in stock: bill (recv moves that day) vs indent per product, differences in red.
- Add to stock (GCMMF bill): each line shows "indent N pkts ✓" or the difference in red; indented products missing from the bill listed
  (indent of the bill's supply date, else the working date).
- Next day: New bill starts from the shop's request ("Filled from this shop's request"), else the standing order; route "Make standing
  orders" uses requests first.
- BUG FIX (from 1.18.3): RouteOrders' working-date edit had put a comment in front of `.filter((r) => !done.has(r.id))`, so shops that
  already had a bill that day were offered again (double bills possible). Restored. Checked other edits for the same pattern: none.
- Tests: npm test (indentQty, indentText), db-check (requests replace, standing fill keeps existing, indent, bill vs indent, frozen day,
  delivery refused, sync). Web: request -> indent (Taaza 30 -> 2 CRT, Curd 8 -> 1 CRT) -> saved.
- 2026-12-03 RELEASED 1.21.0 / vc39: main f2b66f3 (user: "Push"), Render deployed first, APK PUBLISHED (signer f1a9c014...).

## 2026-12-04 (cloud) 1.21.1 / vc40 — product names = GCMMF bill names
- Client: "product names should be same as in the bill, don't put random names". Products from the client's price lists kept their
  own names ("Taaza", "Curd 1kg bucket"); a bill line matched to them did not rename them (products made FROM a bill already had the
  bill name).
- Add to stock: a line ticked "received as billed" renames its product to the bill's exact description (db.setBillName) and gives it
  the bill's GCMMF material code unless it already has a GCMMF code (logic.isGcmmfCode: letters then digits). Not when another item came.
- Products -> "Use GCMMF bill names": reads the bills on the server, logic.billNameChanges (closest line per product: same code, else the
  fewest extra words, so "Gold" -> "Amul Gold 24x500 ml Pouch" not "...Gold Special..."), preview old -> new with ticks, db.applyBillNames.
- matchLine: a product carrying ANOTHER GCMMF code is not word-matched (stops a renamed product being matched to a different item);
  the client's own short codes (G5, S001) don't count.
- Tests: npm test (closest line, code rule), db-check (rename on receive, not on a different item, code handling, delivery refused, sync).
- Same 1.21.1 (before release): **final count saved on the wrong day** (client screenshot: morning check rows "yesterday 0 + bill 240
  − 240 earlier check/adjust", standing orders "not enough stock"). Last night's closing count was finished after midnight -> saved as
  TODAY's closing (23:59:59 today), and 1.20.0's automatic "closing = final count" kept pulling TODAY back to it, cancelling the morning
  GCMMF bill. Fixes: alignFinalCount only for days that are over (never today); db.moveCountsToPrevDay(day) moves the counts saved on a
  day to the day before (created_at = that day's 23:59:59.999, counted kept) and re-aligns it (admin; ops until 06:00); banner
  WrongDayCount on Home / shelf screens before 2 pm when today has final counts ("It was last night's: move it to <yesterday>");
  Final stock screen after midnight (before 06:00): "Count for yesterday" (saveShelfCount lets a final count go on yesterday until 06:00,
  db.lateNightCount). finalCountGaps: equal times -> the newest count row wins. db-check: the client's case (count on today, bill 240
  absorbed -> move -> stock 240, yesterday closes on 0, opening 0).
- Same 1.21.1 (before release): **battery** (client: the app uses a lot of battery).
  1. ui.useData: screens refresh on focus, and on DB changes ONLY while focused (stack screens left open no longer redo heavy queries
     - stock reports over 1,400 products, dues per shop - on every sync); db.changed() coalesces a burst into one notification.
  2. sync.ts: every 3 min (was 1 min) and only while the app is active (a delivery phone's location service kept the JS alive all day).
  3. track.ts: Accuracy.Balanced, 60 s / 50 m, deferred 120 s / 100 m (was High 30 s / 25 m from 1.14.0); points posted in batches (20 or
     ~3 min, not per point); duty only 05:00-21:00; the background task stops itself when off duty. "Delivered" keeps a precise fix.
  4. gps.watchHere(precise=false) for the route map: High every 5 s / 10 m (was best accuracy every 1 s / 2 m); Live map refresh 30 s.
  Checked: tests, web flows (request -> indent, smoke, Home updates after a bill when coming back). NOT measured on a phone.
- 2026-12-04 RELEASED 1.21.1 / vc40: main 8f14d8d (user: "Push"), APK PUBLISHED (signer f1a9c014...). Includes bill names, wrong-day final count fix, battery.

## 2026-12-04 (cloud) 1.21.2 / vc41 — morning count IS the stock
- Client: "the stock we keep in the morning stock check is the actual physical stock, that should be the stock, don't do + or -".
  saveShelfCount(morning) now compares with the app's stock right now (appStockAt(now)), so stock = exactly the count (1.17.1 had
  compared with yesterday + bill and then took the day's earlier bills off: 19 counted - 5 billed = 14). Bills after the check come off.
- Morning screen: not yet counted -> "Should be on shelf: X = yesterday closing a + bill b" (no "± earlier check/adjust");
  counted -> "Counted this morning · stock now: X". db-check updated (19 counted -> stock 19; recount 18 -> 18).
- 2026-12-04 RELEASED 1.21.2 / vc41: main e88def7 (user: "Push"), APK PUBLISHED (signer f1a9c014...).

## 2026-12-04 (cloud) 1.21.3 / vc42 — morning count applied to the current data
- Client photos: morning check "Counted this morning · stock now 240 / 12 / 768 / 36" but Products "Stock 0 / 28 / 0": last night's
  final count was still on TODAY (23:59:59, the "move it" card was not used); the morning screen reads the stock at "now" (without it),
  Products includes it.
- db.fixTodayCounts (run on Home / shelf screens open, ops/admin): when today has a morning check, a final count on today (before 2 pm)
  moves to yesterday (moveCountsToPrevDay auto) and realignMorningCounts sets each product's latest morning check so stock = counted
  (one stock calculation per save time). saveShelfCount(morning) moves such a count first, so it cannot happen again.
- db-check: the photo case (count 0 on today + bill 240 absorbed + morning 240 -> stock 240) and the prevention (3 + 12 -> 15).
  Web: final count 0 then morning 195 -> Products Stock 195.
- 2026-12-04 RELEASED 1.21.3 / vc42: main 3e17b7f (user: "Push"), APK PUBLISHED (signer f1a9c014...).

## 2026-12-04 (cloud) 1.21.4 / vc43 — last night's count moved in the evening too; requests without buttons
- Client (6:21 PM, 1.21.3, admin): Products Taaza 500 ml 7 vs morning check 747 (740 apart, same as before): last night's final count
  still on today because fixTodayCounts only moved it before 2 pm. Now each shelf count row stores `saved_at` (new synced column,
  real save time; a final count is dated 23:59:59). fixTodayCounts moves a final count on today when it was saved BEFORE the day's first
  morning check (saved_at), or - older rows without saved_at - when a morning check row of the same phone has a higher id, or before
  2 pm. Tonight's count (saved after the morning check) stays. moveCountsToPrevDay(day, auto, only ids).
- Requests screen: "Add / change a shop's request" and "Start from standing orders" removed. db.dayRequests(day): every shop due that
  weekday with its standing order, or its saved request ("changed"); tap a shop to change; small "Another shop (not due that day)" link.
  indentDay adds them up (no button needed).
- db-check: evening case (last night's count saved before the morning check moves at any hour; tonight's stays), standing orders in
  the list and the indent.

- 2026-12-04 RELEASED 1.21.4 / vc43: main 6ee8a27 (user: "Push"), APK PUBLISHED (signer f1a9c014...).

## 2026-12-04 (cloud) 1.22.0 / vc44 — the day's order pasted from WhatsApp → GCMMF indent
- Client sends the day's order on WhatsApp ("📦 MILK ORDER … ▪️ Gold 500ml: 21", and short ones "Gold 1L. 20 crt"). User: "It is not as
  per shop, we will give generic order, and then in order we will figure it out." So: Indent screen (and Requests) → "Paste the order
  from WhatsApp" (ops/admin): paste one or many messages → logic.parseOrderMessages (WhatsApp "[dd/mm, time] Name:" headers or
  "MILK ORDER"; plain number = packets, "crt" = crates × per_crate) → logic.matchOrderItem (same size, all words, fewest extra
  words); red lines → product picker or leave out. Totals per product (messages add up) → saveIndent for the day (indent already
  saved: Add to it / Replace) → opens the Indent screen to change, save and share. No shop matching; shops are decided in the orders.
- Indent screen: once an indent is saved, a product not in it shows 0 (not the shops' suggested amount).
- check.ts: the client's two exact messages parse fully and match their product names (own + GCMMF bill names). Web: paste → leave a
  line out → saved → Indent shows Gold 21 + 2 crt = 69, Taaza 34 + 1 crt = 58.

## 2026-12-04 (cloud) 1.23.0 / vc45 — stock point login (role "stock")
- User: a login for the stock point; they manage stock: physical vs system, mismatches checked offline; admin creates it.
- New role `stock` (server auth ROLES + desk_users role CHECK widened on start; /sync allowed). Sync rules: may write stock_moves
  ONLY kind count/mcount (no recv/adj, no deletes); a products row from it is stored unchanged (its phone's stock cache); no money,
  shops, orders, bills, settings. Users screen: admin picks "stock" (red pill).
- App: db.canStock() (ops/admin/stock) for saveShelfCount, moveCountsToPrevDay, alignFinalCount, realignMorningCounts,
  fixTodayCounts, WrongDayCount. Tabs for stock: Home (StockHome) + More only. StockHome: morning check + final count steps, below
  zero alert, "Did not match today: check on the shelf" (db.stockMismatch: system before the count, shelf count, diff, reason), and
  every product's SYSTEM stock next to its last physical count (db.lastCounts) with "check" on mismatches.
- sync-check: stock login saves an mcount; recv, new product, payment and a delete are rejected; product name/price kept.
  Web: admin adds "shelf1" (stock) → login → stock home → morning check saved → mismatch shown; rows on the server by shelf1.
- 2026-12-04 RELEASED 1.23.0 / vc45 (includes 1.22.0): main 8386256 (user: "Push"), APK PUBLISHED (signer f1a9c014...).

## 2026-12-04 (cloud) 1.23.1 / vc46 — update pop-up kept coming back
- Client: "Update this app?" over and over after 1.23.0. Cause: since 1.21.4 only app.json "version" was bumped, not
  expo.android.versionCode (stayed 43); the updater compared app.json's 43 with the server's 45 -> always "newer". Fix: update.ts reads
  the INSTALLED version code from Android (expo-application nativeBuildVersion; app.json only as fallback); app.json versionCode 46.
  check.ts now fails if app.json version/versionCode differ from android/app/build.gradle. Phones on 1.23.0 install 1.23.1 once more,
  then it stops. Release recipe: bump app.json version AND android.versionCode AND build.gradle.
- 2026-12-04 RELEASED 1.23.1 / vc46: main 0a4b6ed (user: "Push"), APK PUBLISHED (signer f1a9c014...).

## 2026-12-04 (cloud) 1.24.0 / vc47 — the client's price list (Uttamam_Price_List_04-12-2026.xlsx) as THE product template
- User: "This is the product names, use this as template." 18 products: S.No, GCMMF code, Product (as on GCMMF bill), Units per crate,
  GCMMF rate per crate, GST %, Cost per unit, Our sale price per unit/crate, Margin, MRP, Remarks, Short name used on route lists;
  sections MILK / CURD & BUTTERMILK / PANEER.
- Import (Products → Import → Fresh): names = column C (as on the GCMMF bill). A product matched by GCMMF code takes the sheet's name and
  pack. Old products without the code (typed names like "Gold", "Taaza 500ml") are matched by the sheet's short-name column, else by
  same pack + all words of the old name (logic.matchOrderItem), one to one, and get the bill name + pack + GCMMF code (history kept, no
  duplicate). Taaza 6L "per litre" read from any cell of the row (short name) -> unit 1 L. Preview shows "Renamed from", pack, code.
- "Download our price list (Excel, to change and upload)": logic.priceListSheet = the same 15-column layout (title, note, sections in
  the client's order, cost/rate/margin/GST computed), files.shareSheetRows. Upload it back = same products (round trip tested).
- check.ts: the client's rows parse (per litre, sections), code rename, short-name / words fallback, Curd 400 g untouched, round trip.
  Web: import of the real file renamed Taaza/Gold (no duplicates), 16 new; download opens in Excel layout.

## 2026-12-04 (cloud) server only — Neon network transfer used up: APK out of the DB path, full backup, move to a new database
- Cause: the APK (~33 MB) lives in Postgres (desk_app) and every phone's update download read it from Neon (5+ releases today x
  phones). Data itself is small (7,848 rows, daily backup 53 KB). Fix: index.mjs latestApk() keeps the APK in memory per version
  (one Neon read per version per server start; /app/latest stays a tiny query).
- Admin page (/admin): "Download full backup (file)" -> GET /admin/export (admin): every table (users with password hashes, sessions,
  devices, desk_rows, backups, snapshots, bills with PDFs as base64, bank mail, GPS track) as one JSON; the APK left out.
- Move to a new Postgres (server/migrate.mjs): Render env DATABASE_URL = NEW db, MIGRATE_FROM_URL = old Neon. On start, when the new db
  is empty (no desk_rows, no desk_users), all tables are copied in one transaction (timestamps exact, SERIAL sequences and
  desk_row_seq continued, so phones keep syncing from their cursor and stay logged in), then the server runs. Copy fails -> exit(1),
  never runs on an empty db. Later starts: "already has data, nothing copied". Remove MIGRATE_FROM_URL afterwards.
- Tested on local PG16 copies of the e2e db: checksums of desk_rows / sessions / users / apk / backups / track identical; old login token
  works on the new db; pull since 70 -> the 3 newer rows; export 200; bad MIGRATE_FROM_URL with an empty target -> exit 1. check-admin,
  check-auth, sync-check, db-check ok.
- 2026-12-04 RELEASED 1.24.0 / vc47 + server (APK from memory, full backup, MIGRATE_FROM_URL): main d359fb1 (user: "Push"), APK PUBLISHED (signer f1a9c014...).
- Server: MOVE_TO_URL (simpler move): DATABASE_URL stays the old Neon, MOVE_TO_URL = the new database; on start the server copies old ->
  new (only when new is empty) and runs on MOVE_TO_URL. Nobody needs to copy the old address. Tested on local PG (copy, restart no
  copy, rows/seq equal). New Neon project muddy-sound-79899583 / production (connection string never committed; this container cannot
  reach Neon's port, Render can).
- 4-Dec 15:16 INCIDENT: DATABASE_URL set to the new Neon (ap-southeast-1) + MIGRATE_FROM_URL to the address the user gave as "current"
  (us-east-2): that database had NO desk tables -> "migrate: copied " (nothing) and the server ran EMPTY from 15:17 (needsSetup true;
  phones syncing would get 401 = signed out). Service SUSPENDED ~15:22 via Render (phones see "offline", keep working). Old data
  untouched wherever it is; Render's old DATABASE_URL value was overwritten (not readable). Fixes: migrate refuses (exit 1) when the
  old db has 0 users or 0 desk_rows; "empty target" = no desk_rows only; the target is TRUNCATEd before the copy (wipes anything made
  while it ran empty, e.g. an admin created via /auth/setup). Tested locally (wrong address -> exit 1; intruder admin wiped).
  NEXT: user finds the real old connection string (Neon project whose Tables show desk_rows), then push + MIGRATE_FROM_URL + resume.
- 4-Dec 15:29 RESTORED: real old db = Neon ep-bold-dawn (ap-southeast-1, the project with desk_* tables; the us-east-2 address was
  another app's "cases" db). Resume briefly ran with the wrong MIGRATE_FROM_URL (empty server ~15:28-15:30, fetched 55 bank mails into
  the new db: truncated by hand before the copy). Copy at 15:29: new db = old exactly (10 users, 8 sessions, 7 devices, 7,855 rows,
  md5 of all desk_rows equal, seq 15102, 9 bills, 57 bank mails, 14 backups, 7 track, APK vc47). MIGRATE_FROM_URL set to "" (off).
  Phones synced during 15:17-15:22 / 15:28-15:30 were signed out: log in again (same passwords). TODO: reset the 3 Neon passwords
  pasted in chat (update Render DATABASE_URL for the new one); push a8ca196 (wrong-address guard) on the user's "Push".

## 1.25.0 (5-Dec-2026): physical stock is final + stock history (who changed what)
- Client: Taaza 500ml was 747 yesterday, 24 today: who changed it? Traced from the server: nobody overwrote it. 4 Dec 18-19h bill
  -21 (Shyam) -> 747, bill -12 (Prasad) -> 735; 5 Dec 06:34 morning check counted 792 (Prasad); 38 bills 06:00-09:30 = -768 -> 24.
  Found: 4 Dec has only 2 bills on the server (Rs 1,800; other days ~50 bills, Rs 1 lakh), no deliveries, no payments; the server
  worked all day and the 19:00 backup (before the DB move) has the same: not entered in the app (or stuck on a phone). Asked client.
- Client: "GCMMF bill is the stock sent by Amul, verified against the physical stock in the morning check; finally physical stock is
  to be taken." Before: a count was saved as a DIFFERENCE computed on the phone that saved it, a GCMMF bill entered after the
  morning check added on top, and "automatic corrections" (alignFinalCount, realignMorningCounts, moveCountsToPrevDay's gap fix)
  rewrote count rows from other phones (and took over their by_user on the server).
- Now (src/schema.ts deriveCounts, run after every local change and every pull, sync off): a count row keeps `counted`; its qty is
  worked out again from all entries in time order on every phone the same way, so stock right after a count = what was counted and
  only later entries change it. A GCMMF bill entered after that product's morning check of the same day counts as before it (checked
  in the count, adds nothing; still shown as received to compare). The corrections are gone (alignFinalCount / realignMorningCounts
  return 0). Checked on the live data: every product's stock is the same as before under the new rule (no jumps on update).
- Server: desk_history (every pushed change: table, row, who, old -> new, when; only real changes; never pulled by phones; in the
  full export and migration). GET /history/stock?product=&days= (admin, ops, stock): the product's timeline (GCMMF bills, morning
  checks, final counts, bills with shop and who made them, returns) with the stock after each step, same rule as the phones, plus
  every change to its stock entries.
- App: "Stock history" screen (Products -> a product -> "Stock history: who changed what"; stock point login: tap a product).
- Tests: db-check "physical stock is final" block (bill after the check adds nothing; late bill from another phone dated before a
  final count leaves the count; both phones agree); old "gap / correction" tests rewritten to the new rule.
- Released 5-Dec-2026 ~11:15 IST: main 40a1908, Render deploy live, APK 1.25.0 (code 48) published; desk_history created on the live DB.

## 1.25.1 (5-Dec-2026): delivery login sees only its own orders, always on today
- Client (screenshots): a delivery login showed "WORKING DATE (not today) Fri 4 Dec" and Collected / To collect of everyone's bills.
  Cause: the working date lives in the phone's memory and carried over from an ops/admin login on the same phone; Home used the
  whole day's figures for every role.
- Now: workDay() is always today for delivery / stock logins; setRole(role, userId) resets the working date when a different user
  logs in. db.ordersOf (a shop's bills) shows a delivery login only the bills assigned to it; db.myDay / myShops: Home shows
  "Collected (my shops)", "My bills to collect" (a shop's this-day due capped at what this driver billed there) and "N of M orders
  delivered today"; Dues and Today's route list only the shops / routes on the driver's orders.
- Tests: db-check "delivery login" block; the frozen-day test now checks a delivery login is on today. Browser check: owner moved
  the phone to 4 Dec, logged out; ajay logged in -> TODAY 5 Dec, Rs 500 (his bill only), My deliveries = his one shop.
- Also in 1.25.1: "after making standing orders, stock is not updated in Products for admin". Traced with desk_history: admin
  (Srinivasa varma), working date 4 Dec, saved morning checks of 1000 for all 23 products dated 4 Dec (11:35-11:38) and again dated
  today (11:50-11:53), then made 50 standing orders dated 4 Dec (Rs 1,05,254: the missing 4 Dec bills). Cause of the workaround: a
  bill for a PAST day was checked against TODAY's stock ("Not enough stock"). Under the count rule the 1000 count of today IS today's
  stock, so the 4 Dec bills did not change it (a phone still on 1.24 subtracts them: that is why the stock login looked "updated").
  Fix: insertOrder / New bill / Route standing orders check stock only for today's bills; a past day's bills are never blocked (that
  day may show a shortage; the next morning check is the stock). db-check "back-dated bills" block.
  Data: the 1000 counts were entered on purpose by the admin (client: "I did it wantedly"); the 50 standing orders are for 4 Dec
  (client chose option 1): kept as they are, today's stock = the 1000 count.
- Released 5-Dec-2026 ~12:40 IST: main b563beb, Render live, APK 1.25.1 (code 49) published.
- 5-Dec-2026 ~13:00 IST, client chose "B" (Products = 1000 - the standing orders): the 50 "Standing order" bills made by the admin
  at 11:53-11:55 and dated 4 Dec (Rs 1,05,254.21; no deliveries / returns / crates) moved to 5 Dec, same time of day (created_at +
  1 day; first 11:53:20, after the admin's last 1000 count 11:53:07). One Neon transaction under advisory lock 7001: desk_history
  rows (by_user NULL = done by us, old -> new) + desk_rows updated with new seq so phones pull it. 4 Dec: 2 bills Rs 1,800.55; 5 Dec:
  96 bills Rs 2,14,382.18. Stock (count rule): Taaza 500ml 182, Gold 500ml 451, Curd 450g 564 ... (1000 - standing orders).
- Client: "No, that standing order is 4 Dec only": the same 50 bills moved back to 4 Dec (created_at - 1 day, new seq, desk_history
  rows). 4 Dec: 52 bills Rs 1,07,054.76; 5 Dec: 46 bills Rs 1,09,127.97 (as before). Today's stock = the admin's 1000 count again.

## 1.25.2 (5-Dec-2026): a shop with no route = counter sales automatically
- Client: "What is this No route" (Load the vans: "Uttamam counter sale", Curd 450g x 1) -> "Mark Uttamam counter sale as counter
  sale automatically". Shops without a route were already treated as the main stock point (logic.pointOf) but their bills were
  not marked counter (NewOrder only sets counter for shops ON a van route), so they showed on Load the vans as "No route".
- Now insertOrder: a shop whose route is empty or "Stock point" -> counter = 1 (never on a van, no driver needed). Only that one shop
  has no route on the live data. Its 3 existing bills (never assigned / delivered) marked counter on the server (desk_history rows,
  new seq). db-check "no route = counter sale" block.
- Also in 1.25.2: **GCMMF bill upload for a van login** ("Give gccmf bill upload option for Ajay van"; client chose upload only, per
  login). desk_users.can_bills (admin ticks "Can upload GCMMF bills" in Users for a delivery / stock login). Server: such a login may
  GET/POST /bills only (retry, delete, bank, crates stay ops/admin). App: delivery Home "Upload GCMMF bill", More button; Bills shows
  scan/upload and "Waiting for the office to add it to stock" (no Add to stock / Retry). The phone re-reads /auth/me after each sync,
  so the switch works without logging out.
- **Morning stock check made clearer**: each product shows "Today's GCMMF bill: +N" (or "Not in today's GCMMF bill"), a column
  header "Physical stock count" above the inputs and a "Physical count" label on each box; shorter instructions.
- Released 5-Dec-2026 (server deploy + APK published); can_bills switched on for the live login ajay (id 5).
- **Crate closing balance taken once**: milk and curd bills of the same supply day print the SAME running balance (4-Dec: 1166104659
  and 1167155256 both 348 = 201 + 111 + 36). dayCrates used to add the series' balances (696, credited -348). Now one balance: per
  series the latest bill, then the bill added last (else the larger). Crates sent still added (147). check.ts updated.

## 1.26.0 (5-Dec-2026): Close the day = money, stock, crates (released 5-Dec-2026)
- Client: "In close of the day I need to know 1. Cash: what is my balance and where is my cash lying after profit or loss (GCMMF
  balance + cash in hand + in bank account + with retailers + crate balance or any other) 2. stock 3. crates".
- Close the day now has three numbered sections:
  1. **Money: where it is at day end**: cash in hand, in bank (all accounts), GCMMF balance (typed per day; a day without its own
     entry uses the last one, shown in amber "(from dd-mm)"), with shops (dues), crates with GCMMF (closing balance x crate rate),
     stock at landing price = total in the business. Then total the day before, change today, profit today (+ partners' top-ups),
     "Not explained by profit" (green when under Rs 1; shown only when cash, bank and GCMMF balance exist for both days).
     "Enter cash, bank and GCMMF balance" sheet (ops/admin).
  2. **Stock** (unchanged packet flow + value).
  3. **Crates**: GCMMF side (balance the day before + sent - credited = held), where they are (with shops, given / back today;
     the rest in godown / vans / to return), deposit value.
  The day's sales and collections follow; the closing snapshot also keeps the money figures.
- New synced column gcmmf.bank (local ADDED_COLUMNS + CREATE TABLE). db.saveGcmmf: a field not given keeps the saved value (the
  GCMMF screen and Close the day each save their own figures). Server push: a gcmmf row from an older app (no `bank` key) keeps the
  stored bank balance (tested on e2e). db.dayPosition / bankAsOf / cratesWithShops; db-check block.
- db-check's 1.18.0 crate test changed to the one-balance rule from 1.25.2 (both bills print the same 243).

## 1.26.1 (5-Dec-2026): step 10 = next day GCMMF indent only (products, no shops) (released 5-Dec-2026)
- Client: "In 10th column keep only next day GCMMF indent and remove retailers. Only products are required to be entered and send
  via WhatsApp". Home step 10 "Next day GCMMF indent" opens the indent directly (was Shops' requests).
- Indent screen: every milk & curd product listed (search adds packaged dairy), type packets, Save, "Send indent on WhatsApp"
  (saves, then opens WhatsApp with the text; share sheet if WhatsApp is not there). No shops' requests, no paste-from-WhatsApp,
  quantities no longer pre-filled from shops; "Start from the last indent (date)" copies the previous saved indent. Bill vs indent
  check kept. db.indentProducts / lastIndent + db-check. The Shops' requests screen is no longer linked (shop bills still start from
  standing orders).

## 1.26.2 (5-Dec-2026): sale at the stock point (admin, ops, stock login); Collections vs bank easier to find (released 5-Dec-2026)
- Client: "Collections vs bank transfer should be there for ops". Ops always had it (screen + server), but only as a small link
  between steps 6 and 7. Now a numbered step "6b Collections vs bank transfers" on Home (tick when it matches) and a button in More.
- Client: "include a new feature to provide sale from stock point ... it should be there in admin and stock user". New screen
  "Sale at stock point" (Home of admin / ops, and of the stock login): customer = the walk-in counter shop (a shop with no route)
  by default, or any shop; milk & curd listed, search for others; rate (shop's own rate, else product rate) and stock shown; Cash /
  UPI / Credit, amount received (default the total; less leaves the rest as due). Saves a counter bill (never on a van) + the
  payment: db.stockPointSale (need 'stock' = admin, ops, stock).
- Server: the stock login may now push NEW counter bills, their lines and payments (amount > 0, mode/note filled); never a van bill,
  never changing an existing bill or payment; its push puts bills before lines. Its old rules (counts only in stock_moves, product
  rows change nothing) stay. sync-check + db-check blocks; browser-checked as the stock login (bill + Cash payment on the server).

## 1.27.0 (5-Dec-2026): aligned with the client's business model (9 steps) (released with 1.27.1)
- Client explained the day: GCMMF bill made the night before -> scanned (Ajay / ops / admin) -> goods in the morning -> morning check
  -> bills, vans -> delivery + leaks -> unsold back to the stock point (also a retail point) -> evening tally, profit / loss ->
  where the money is, shown to admin and the investor. Answers: investor sees Business as on date with totals only; tallying never
  blocks, only warns; day business, balances carry forward; ops sees operations; retail sales for stock id, ops, admin.
- **Bill stock dated to the delivery morning**: a GCMMF bill's date is the night before delivery. Added to stock before the delivery
  morning (scanned at night), its stock is dated 5 am on the delivery day (db.deliveryStamp), so that night's closing count is not hit.
  Crates of a bill now sit on its delivery day (bill date + 1); no GCMMF day rows existed on the live data, so nothing to move.
- **Partner login (investor)**: new role 'partner' (server ROLES + role check constraint, ACCESS app only, sync writes none). Its Home
  is Business as on date (totals) + day by day; can pick a date; no shops, products, set-up or entries. Users screen offers it.
- **Daily expenses + net profit**: gcmmf.expenses / exp_note (typed with cash, bank, GCMMF balance at Close the day). Close the day:
  profit on sales - expenses = net profit; "not explained" against the net profit. Business as on date: bank balance in "what is
  there" (matches Close the day), expenses = typed from the first day typed + the monthly estimate before it; day-by-day table
  (net profit, total in business, not explained) for admin and partner, shown even before the set-up.
- **Stock point today** (stock login, ops, admin): opening + GCMMF bill +- checks - given to vans + back from vans - sold here (retail)
  - damaged = closing; retail sales list with cash / UPI / credit. db.stockPointStatement.
- **Warnings, never blocks**: a van bill (New bill / Today's route) before today's morning check asks "Bill anyway". Bills screen
  tells when a bill added at night counts from 5 am tomorrow.
- Server: an older app's GCMMF save keeps bank / expenses / exp_note. Tests: db-check (night bill, expenses, partner, stock point),
  sync-check (partner pulls, cannot write, no /bills); browser-checked partner Home and Stock point today.
- Not done yet (from the review): driver's end-of-route report and van-level leaks; spare packets loaded without a bill.

## 1.27.1 (5-Dec-2026): New bill = number pad only; GCMMF bill counts on the day it is scanned (released 5-Dec-2026)
- Client: "users are lay men ... In new orders facing problem with plus or minus. Give it as given in the standing order for key pad
  typing". New bill: the + / - buttons are gone; each product has one larger box typed with the number pad, keeping exactly what is
  typed ("1.", "12.5", empty). Prefill (request / standing order) and Clear reset it. Browser-checked key by key.
- Client: "Bill adding can be night or day. But bill added date will be always the day we distribute ... bill date will be confusing.
  We scan on which date is important". Reverted 1.27.0's 5 am rule: a GCMMF bill's stock AND crates are on the day it is added (the
  working date), never the printed date. The Add-to-stock sheet says "Adds to stock on <day>" (button shows the date); the bills list
  shows when each was scanned instead of the printed date; the bill-vs-indent check uses the indent of the day added. GCMMF screen:
  "GCMMF bills added on <day>". db.deliveryStamp removed; db-check updated (bill printed yesterday, added today -> today).

## 1.28.0 (5-Dec-2026): product names as on the bill, no duplicates; morning check = bill vs physical in crates + packets (released with 1.29.0)
- Client: "Use product names as per bill in all the places without duplication" and "product name, GCMMF bill and physical side by
  side, with crates and also packets; only these". Answers: compare with bill + yesterday's stock, keep the short mark, merge.
- **Live merge of duplicate products** (scratchpad merge.mjs, JSON backup of all 383 affected rows first, one transaction, every
  change in desk_history, seq bumped, children before products). GCMMF printed another material code for the same item
  (CUDCP.. on 1-2 Dec, CUDDP.. on 3-5 Dec), and matchLine skipped a product with another GCMMF code, so each code change made a
  new product. Merged keep <- drop: Masti Dahi 10 Kg Bucket 3000001296 <- 2000004706; 5 Kg Bucket 3000001955 <- 2000004438;
  Bucket 6x1 Kg 2000004437 <- 3000001953; Pouch 12x1 Kg 2000004436 <- 3000001951; Pouch 90x120 gm 2000004433 <- 3000001948.
  Counts at the same moment on both copies became one count (counted = sum; both 1000 placeholders stay 1000), other counts of
  the dropped copy became adjustments of the same size; sales, bills, GCMMF receipts moved; standing orders added together; a
  shop's rate kept when both had one. Kept products carry both codes ("CUDCP96 / CUDDP96"), per_crate from either.
  Also renamed "Gold Special 1L" to "Amul Gold Special 12x1 L Pouch" and deleted "Small curd 140g (old)" (never billed or sold).
  Live: 18 products, no row points at a removed id.
- **No new duplicates**: a product may hold several codes (logic codesOf / hasCode / addCode). Bill line matching: any of the
  product's codes first, then the very same name as on the bill (even with a new code), then the old word match. Taking a bill
  name adds the new GCMMF code to the product's codes; the price list import keeps old codes too; shelf Excel upload knows every code.
  The indent message sends the first code only.
- **Names without repeats**: the pack is shown after a name only when the bill name does not already say that size
  (logic packTag / pname): "Amul Taaza 24x500 ml Pouch", not "... Pouch 500 ml". Used on every screen, bill print and WhatsApp text.
- **Morning stock check**: each row is Product | GCMMF bill (crates, and packets) | Physical stock (Crates box + Packets box,
  "= N pkts"). Compared with bill + yesterday's stock; "N short / N extra", Leak / Not traceable as before. The long explanation,
  "Should be on shelf" and "yesterday closing" lines are gone. Single-unit items (buckets) have only the packets box. The closing
  shelf count uses the same crates + packets boxes. Excel upload splits the number into crates + packets.
- Tests: check.ts (alias codes, misread bill name, pack tag), db-check (a new GCMMF code is added, the old kept). All checks pass.

## 1.29.0 (5-Dec-2026): dashboard with stock point stock and the day's money; closing stock = next day's opening (released 5-Dec-2026, with 1.28.0)
- Client: "show the closing stock and use it as next day's opening. Stock point stock = opening + morning physical - all routes +
  returns + leaked packets. Show it on the dashboard with all products, and sales, collected, pending (old + today), bank, crate
  balance, GCMMF balance, cash in hand." Answers: the morning count already holds the opening (not added twice); leaked packets
  in their own column; counter sales are taken off too; dashboard for admin, ops, investor and the stock point.
- db.stockPointBoard(day), per product: opening (last night's closing), morning count (no check yet: opening + GCMMF bill,
  marked "not checked"), - routes (van bills), - counter sales, + returned (good packets back, less damaged at the stock point),
  + leaked (shop returns marked Leaked, not restocked), = stock point (sellable + leaked). Only bills / returns from the morning
  check on count (earlier ones are already in the count) and before the final count. Closing = final shelf count when saved,
  else the sellable stock; the next day's opening is that closing (checked in db-check).
- db.dashMoney(day): sales, collected, pending older + this day's (duesSplit), and bank, cash in hand, GCMMF balance, crate balance as
  last typed in Close the day ("as on dd-mm" when from an earlier day, "Not typed" when never), crates with shops.
- Dashboard (screens/Dashboard.tsx) at the top of Home (admin, ops; replaces the 3 tiles), StockHome (stock login) and Business
  (investor): 8 money tiles + Stock point stock of every milk & curd product (packets, crates, leaked) with total and value.
  "Full table" opens Stock point stock: Opening | Morning count | - Routes | - Counter sale | + Returned | + Leaked | = Stock point |
  Closing -> next day opening, with totals.
- (also in 1.29.0) **Route logins see no amounts** (client: "only ops and admin"): logic.inr shows "₹ —" while a delivery login is
  active (db.setRole), so every price, total, due and collection on every screen, print and message is hidden; Home shows
  "My orders today" and "Delivered x of y" instead of money tiles.
- (also in 1.29.0) **Admin can add, change and delete more**: a GCMMF bill already in stock (GCMMF account -> "Edit / delete":
  packets per product, 0 removes a line, bill no, total, crates; or take the whole bill out of stock; db.purchaseLines /
  editPurchase / deletePurchase); a morning check or final count (Stock history -> "Change count" / "Delete"; db.editCount /
  deleteCount; stock is recomputed from the entries); a delivered order ("Delete order (admin)": its delivery mark and returns go
  with it). Already there before: shops, products, orders (correct), payments, returns, crates, transfers, top-ups, users, bill PDFs.

## 1.29.1 (5-Dec-2026): no dues on the shop list for route logins (released 5-Dec-2026)
- Client: "Remove has dues filter for delivery logins". Retailers list for a delivery login: no "Has dues" filter, no due / advance /
  clear tag per shop, no "₹ due" total under the list. Admin, ops unchanged.

## 1.29.2 (5-Dec-2026): count boxes show the expected stock as a grey hint; entry symbol (released 5-Dec-2026)
- Client: "keep physical stock as it is mentioned there, don't keep dash; use some symbol to show it's an entry" (answer: grey hint,
  saved only when typed). Morning check and closing count: empty Crates / Packets boxes show the expected stock in light grey
  (morning: bill + yesterday's stock; closing: the app's stock), split into crates + loose packets, instead of "—". A ✎ symbol
  before the boxes marks them as entries; it turns into a green ✓ once that product's count is typed. Untyped = not counted, as before.

## 1.29.3 (6-Dec-2026): morning check = packets received from the GCMMF van, checked with the bill, with a reason (released 6-Dec-2026)
- Client: "physical stock received from the GCMMF van should be verified with the bill and entered manually, with the reason.
  Previous day's closing = today's opening. Morning stock = opening + physical received."
- Morning check rows: Product (with "Opening N", and "morning stock N" once typed) | GCMMF bill (crates, packets) | Received
  (physical) crates + packets, grey hint = the bill's packets. Compared with the bill: "N less than bill" / "N more than bill" /
  "As on bill ✓". A difference needs a reason: less = Leak / Not traceable / Short from GCMMF (must be chosen, Save says so);
  more = Extra from GCMMF. Saved as the morning count = opening + received (less anything billed or returned before the check,
  normally nothing), so stock and the dashboard follow; the reason is kept for "more" too (db.saveShelfCount).
- Excel template / upload only on the closing count now (it is a whole-shelf count).

## 1.29.4 (6-Dec-2026): after saving, the morning check shows what was saved (released 6-Dec-2026)
- Client: bill 14 crates of 450 g, 17 received and saved, but the boxes still showed 14 (the grey bill hint came back after Save),
  so it looked unsaved. Now a product already saved that day shows the SAVED figure in the boxes in green (morning: received =
  bill + difference; closing: the count), a green ✓✓ symbol, a green border and "Saved ✓ · Received 408 (17 cr) · 72 more than
  bill · Extra from GCMMF · Type to change". Typing over it saves a new figure as before. db.countsSaved(day, morning).

## 1.29.5 (6-Dec-2026): Amul Taaza 2x6 L Pouch in packets of 6 L, 2 a crate (released 6-Dec-2026)
- Client: "for 6 litre packets a crate means 2 packets". The item mixed units: GCMMF bills added packets (a 3-crate bill = 6),
  while shop bills, the standing order, rates and counts were in litres (₹52/L, 36 L), so its stock was wrong. Answer: packets.
- Live data (scratchpad six.mjs, JSON backup first, desk_history, seq): product unit "6 L", per_crate 2, price ₹312 (52 x 6),
  cost 308.4 per packet; 7 shop bill lines 36 L -> 6 packets at ₹312 (same totals), standing order 36 -> 6, morning / final
  counts typed in litres / 6 (today's 36 -> 6). GCMMF bill entries were packets already.
- Price list import: a "per litre" row for an item kept in packs of N litres is taken x N (price, MRP, cost) and per crate / N;
  the pack stays (logic diffProducts). Test in check.ts.

## 1.30.0 (6-Dec-2026): orders taken the day before, new orders kept apart (released 6-Dec-2026)
- Client: a day's orders are decided the night before, after the closing stock count; on the day they can be changed, and
  morning exceptions or new orders are added without disturbing the first order.
- Home: step 7b "Orders for tomorrow (date)" after the final shelf count (standing orders filled in), step 2b "Today's orders"
  (taken last night, tap to change or add a new order). Requests screen is now "Orders": the order-1 list per shop
  (+ new order on each row, Another shop) and a separate "New orders" section (Add a new order, time and who added it).
- Data: requests key k = day for order 1, day#n for new orders 2, 3, ... (db reqKey, requestOf, nextOrderNo, setRequest(n),
  dayRequests rows with n/at/by, ordersSaved). A new order starts empty and can be deleted; order 1 is never changed by it.
  Bills and vans: dayOrderOf = order 1 (or standing) + new orders; a bill made after a new order picks only later new orders.
- Tests: db-check orders block; browser check (new order for Satish Kirana listed apart, order 1 still 10 pkts).

## 1.31.0 (6-Dec-2026): each route's bills go to its rider; what stays is the stock point's, sold after the vans (released 6-Dec-2026)
- Client: 2b orders go to the person of each route (Ajay, Ganesh, Murthy...); the rest stays at the stock point with its person
  (Deepika or whoever); sales from the stock point happen after the vans finish, shown as "Stock point sale".
- Load the vans (Dispatch): "Who takes which route" card. Admin picks the rider of each van route and the stock point person
  (settings route_user:<route> / point_user, JSON {id, name}; server GET /users/staff = delivery + stock logins).
  insertOrder: a van bill is given to its route's rider at once, a stock point sale to the stock point person. "Give open bills to
  their route's rider" for bills made before (db.assignByRoute). "Left in stock point now · <person>" with vans out / all done.
- Stock point sale (was "Sale at stock point") is independent: any time, vans out or not (client: "after the vans the stock point
  is the sale point" = what is not loaded is the stock point's to sell). No vans-out warning. Home step 5b "Stock point sale".
  db.vansOut kept (tested) for reports. Labels: bill pill, dashboard column "− Stock point sale".
- Everything brought back (good unsold and leaked) shows at the stock point only: stock point card "+ Came back (good)" and
  "Leaked packets brought back (kept apart, not for sale)" with per product (stockPointsDay godown.leaked / leakedItems from
  stockPointBoard), same on Stock point today and in Load the vans "Left in stock point now". Vans show "To stock point", not
  their own "Back"; the rider is told to hand over unsold and leaked at the stock point.
- Tests: db-check route rider block (auto assign, stock point person, vans out until delivered, admin only). Leaked shown at the stock point.

## 1.32.0 (6-Dec-2026): Day tally: sale booked → collection → where it went → profit → realised profit → the business (released 6-Dec-2026)
- Client: after orders, load, delivery & returns the sale is booked; then collection, where it goes (banks, cash in hand, pending
  with shops, next day GCMMF bill); profit / loss; realised profit / loss (after product mismatch and collection mismatch);
  checking the day's business (invested, profit, expenses vs GCMMF, banks, shops, differences). Goal: know the investment and
  the returns, tally the business, find the losses.
- New screen Day tally (db.dayTally), Home step 6c, dashboard tiles "Book profit today" / "Realised profit today", link from
  Business as on date. Sections: 1 orders / vans / delivery (packets) · 2 sale booked = bills − returns credited (vans, stock
  point) · 3 collected (cash / UPI / bank), cash put in the bank, cash not yet in the bank, sent to GCMMF (next day bill) / HDFC,
  still with shops today / older · 4 expected vs typed: cash = last typed + cash collected − deposited − expenses; bank = last +
  deposited + UPI/bank − sent out; GCMMF = last + sent to GCMMF − the day's GCMMF bills; typed today − expected = short / more ·
  5 book profit (sales − landing cost − margin lost on returns − damaged) · 6 realised = book + shelf mismatch at landing price
  (by reason, GCMMF van extra / short included on that day; a later GCMMF adjustment shows on its own day) + cash, bank and GCMMF balance differences (a GCMMF credit / debit adjustment counts on its day) − expenses ·
  7 money at day end, change vs net profit, not explained · 8 invested (opening + top-ups), profit to date, − expenses −
  interest = net return, return %, a month, should be vs is there.
- Tests: db-check day tally block (sale booked, book profit, expected cash, cash short, shelf short at landing price, realised).

## 1.33.0 (6-Dec-2026): expenses by type (diesel, salary, rent, loading...), paid from cash or bank (released 6-Dec-2026)
- New synced table expenses (id, at, type, amount, note, by_name, paid_from); SCHEMA_VERSION 9, server TABLES / MIN_V 9 / ops may
  delete. A phone moving to a newer schema re-pulls everything once (syncengine pullAll, sync_state schema_v), so rows of a new
  table saved before it upgraded are not missed.
- Expenses screen (Home step 7c, Close the day, Day tally): types Diesel, Salary, Rent, Loading, Vehicle repair, Electricity,
  Phone / internet, Any other (type its own name, e.g. Tea or Bank charges; names used before offered as chips, kept as their own type in the month); amount, note, paid from Cash / Bank; this day's list (long-press delete) and the month by type with %.
  The day's total and a note ("Diesel 1500, Salary 800") go into gcmmf.expenses / exp_note, so profit, Close the day and
  Business as on date use it unchanged. Days typed the old way show as "Not split" in the month.
- Day tally: expected cash takes off cash-paid expenses, expected bank the bank-paid ones; realised profit lists expenses by type.
  Close the day's money sheet no longer has the expense fields (Expenses button instead).
- Tests: db-check expenses block.

## 1.39.5 — Phones with a large system font (Galaxy F14 etc.) (released 7-Dec-2026)
- Client: "Make compatible for older mobiles also like Galaxy F14". The app runs on Android 7.0+ (minSdk 24; the F14 has Android 13/14),
  but a large system font (Samsung: Settings > Display > Font size) made every screen crowded (photo: the order screen).
- The app's text now grows with the phone's font only up to 1.15x (MainActivity / MainApplication attachBaseContext).
  Kept in plugins/withFontScaleCap.js (app.json plugins) so a fresh prebuild keeps it; applied to the local android/ too.

## 1.39.4 — Order screen: the product boxes stay in view while typing (released 7-Dec-2026)
- Client photos (7-Dec, small Android phone): with the number pad open, shop card + help text + tabs + search + bottom bar filled
  what was left of the screen: the product list had no room, so the box being typed in could not be seen ("unable to modify").
- While the keyboard is up: only the shop name (one line), the search and the product boxes; the help text, "Filled from" note,
  tabs, van / stock point choice and the bottom bar (total, Save order) come back when the keyboard closes (Done on the last box,
  or the phone's back key).

## 1.39.3 — Order screen bottom bar tidied (released 7-Dec-2026)
- Client: "Unable modify now and showing badly". Since 1.39.0 the bottom bar held No order today + Save order + the total: the total
  wrapped onto 3 lines and the buttons were squeezed. Now "No order today" (order 1) / "Delete" (a new order) has its own row above;
  the total and Save order sit on one line.

## 1.39.2 — Typing orders: Next goes to the next box (released 7-Dec-2026)
- Client: "After typing in 1 box it is not going to next one. Make it some what user friendly."
- Order / bill screen: each quantity box has Next on the keyboard (Enter on the website): it moves to the next product's box and
  scrolls it into view (Done on the last). Tapping a box selects what is in it, so typing replaces it (the website too).

## 1.39.1 — No standing orders: each day's order is copied from the last day (released together with 1.39.0) (released 7-Dec-2026)
- Client 7-Dec: "It's better remove standing order, better to keep the order typed today to be replicated for tomorrow and change if
  required and keep on doing the same."
- A shop with nothing typed for a day starts from its last order: everything it ordered on the latest earlier day it ordered
  (order 1 + new orders), up to 30 days back; a "No order today" day is skipped. Only a shop that never had an order typed falls back
  to its old standing order (the first days). Bills, packing, loads, rider orders, orders vs stock all follow it.
- Orders list: "typed" / "same as 7 Dec" / "old standing order". Order screen fills from the last order. Shop screen: the Standing
  order card is gone.
- db.lastOrders(day), carriedOrderOf(rid, day); dayRequests `from`.
- Live 7-Dec: 17 shops typed today → tomorrow starts from them; 37 not typed yet (old standing order).
- db-check: standing only at first, tomorrow = today's whole order, a change carries on, "no order" day skipped.

## 1.39.0 — "No order today" for a shop (released 7-Dec-2026, in 1.39.1)
- Client 7-Dec: "Satish Mithilapuri have no order today what to do now". A shop with no saved order falls back to its standing order,
  and saving an empty order 1 did the same, so a shop could not be told "nothing today".
- Order screen (order 1): "No order today" button (asks first). Kept as order 1 with one line of 0: the standing order is not used,
  the shop gets no bill (a bill already made is cancelled, packets back), it is not in packing, loads, rider orders or the summaries.
  The Orders list shows it in red "No order today"; Modify and save quantities to undo (or save it empty to go back to the standing order).
- db: setRequest(..., none), dayOrderOf drops 0 lines, dayRequests `none`.
- db-check: no order → not the standing order, bill cancelled, not billed, not in the summary; undone.

## 1.38.9 — Bills are the orders in full (riders get what ops ordered) (released 7-Dec-2026)
- Client: "Riders should get the orders from ops or admin user ... The orders given by ops user should be flowed down to riders."
  Murthy's van was loaded with the full orders (Taaza 149, Gold 104, Curd 96) but his bills were cut to the app's stock (last route).
- Making bills (billPlan / makeBills), changing a bill to its order (setRequest, matchBills, Confirm again): the order in full, never
  cut to the app's stock figure. Products past the app's stock are listed ("More than the app's stock: check the GCMMF bill and the
  shelf count"); the app's stock may go below 0 until the count. A bill typed by hand (New bill) still checks the stock.
- Live copy 7-Dec after Confirm again: all 24 bills = orders, Sahasra billed; Murthy's bills ≈ his van (Taaza 144+5 / 149, Gold
  103 / 104, Curd 92 / 96). App stock then below 0: Taaza 500 ml -54, Curd -42, Gold -39, Taaza 180 ml -15, Shakti -12, Paneer -3.
- db-check updated: order in full past the stock, said in `short`.

## 1.38.8 — Confirming the orders also makes the bills the same as the orders (released 7-Dec-2026)
- Client: "With order confirmation". "Confirm orders" / "Confirm again" for today now (after a summary) first changes every bill
  already made that is not the same as the order (not delivered), then makes the new bills; says what was short. The Orders screen
  button is now "Make the bills the same as the orders" (same thing without confirming again).

## 1.38.7 — The bill follows the order (modify the order → the bill changes) (released 7-Dec-2026)
- 7-Dec: bills made 9:59, then duplicate orders deleted 10:03 → bills kept the old quantities (24 shops' bills ≠ orders).
- Client: "First order need to be taken and give modification button to modify. Once order modified, change bills accordingly."
- Orders screen: "Modify ›" on every shop. Saving (or deleting) an order now also changes that shop's van bill of the day to the order:
  lines down → packets back to stock; lines up / new products → as far as today's stock goes (says what is short); order empty → bill
  cancelled. Not changed (and says so): delivered bill or one with returns, stock point sales, extra-from-van bills, a shop with 2+ bills.
- Orders screen card "N bills not the same as the order" (shop, product: order vs bill) + "Make N bills the same as the orders":
  bills too big come down first (stock back), then the rest go up in route order as far as the stock goes. Home shows a red
  "N bills not the same as the order: check and fix" (opens the Orders screen).
- db.setRequest returns the bill change; db.billMismatches(day), db.matchBills(day).
- Live copy 7-Dec: 24 bills differ; Make the same → 22 match, left short: Srinu Paneer 15/12, Amul Police Station Gold 48/45, Curd 36/18.
- db-check: order down → bill down + stock back; match → bill up from stock; only as far as stock; order removed → bill cancelled.

## 1.38.6 — One product's orders, shop by shop (tap a product in "Today's orders vs stock") (released 7-Dec-2026)
- Client: "Where can we see the Taaza orders placed by all retailers" → "Yes, build it".
- Home card "Today's orders vs stock": each product opens "Orders of one product": total ordered, billed / to bill / in stock / short,
  then by route (route total, shops) every shop's order of it; a shop's new orders right under its order 1 (time, who added it).
- A new order with the same quantity as the shop's order 1 is marked "Same as order 1" and listed at the top ("maybe saved twice").
  Tap any order to open it (change or delete). Billed shops are marked.
- db.productOrders(day, pid). Live 7-Dec Taaza 500 ml: 932 from 45 shops (Ajay Van 610, Ganesh Auto 154, Murthy Auto 159, stock
  point 9); same-as-order-1: Suresh 48, GVR 10, Dwaraka 8, Kushi 10, Prudhvi 15 = 91.
- db-check: new order under its order 1, marked same, gone once deleted.

## 1.38.5 — Today's orders vs stock, product by product (ops / admin Home) (released 7-Dec-2026)
- Client: "Need to check product wise today's orders in ops and admin ... where can we find the differences". Before, only the
  "Make bills" preview listed the shortages.
- Home (ops/admin, today), under step 2b: card "Today's orders vs stock": per product ordered, billed, still to bill, in stock now and
  how many short (still to bill - stock). Shows the short products (red); "All N products" shows every product. Green when the stock
  covers every order not billed yet.
- db.ordersVsStock(day). Live 7-Dec (GCMMF bill and morning check done, no bills yet): 54 shops, 14 products, 9 short: Taaza 500 ml 164,
  Masti Curd 450 g 98, Gold 500 ml 92, Taaza 180 ml 60, Shakti 36, Paneer 18, Gold Special 6, Masti Dahi bucket 6 kg 6, Taaza 6 L 6.
- db-check: ordered 12 / stock 10 → 2 short; after billing → billed 12, nothing short.

## 1.38.4 — Riders see their shops' orders before the bills are made (released 7-Dec-2026)
- Client: "Show riders the orders before bills are made". My deliveries gets a card "Orders: bill not made yet": every shop on the
  rider's routes (route → rider in admin settings) with an order today and no bill yet, shop by shop with its products (order 1 or the
  standing order, plus new orders), in route order. Read only; says whether the office has confirmed the orders. A shop leaves the card
  when its bill is made (it then shows in the list to mark delivered). An extra-from-van bill does not count as the shop's bill.
- db.riderOrders(day, uid). Live copy 7-Dec (no bills yet): Ajay 22 shops, Murthy 14, Ganesh 17.
- db-check: the route's rider sees both shops, another rider none, none once billed.

## 1.38.3 — Bills from the confirmed orders (on confirm / one tap on Home) (released 7-Dec-2026)
- 7-Dec morning: riders saw nothing; 53 shops' orders were confirmed but no bills were made (riders see bills only).
- Client: make bills on confirm. Bills need that morning's stock, so: confirming TODAY's orders also makes the bills (after a
  summary); orders confirmed the night before are billed next morning with one tap on Home ("Make N bills from the confirmed
  orders", under step 3), after the GCMMF bill and the morning check. A later day is refused.
- db.billPlan: every van-route shop with an order that day and no bill; stock shared out in route order; a product short is billed
  only as far as the stock goes and listed ("ordered 48, billed 30"); shops over the credit limit left out for ops (admin
  includes them). db.makeBills: all in one go, each bill to its route's rider. Never twice (shops already billed are skipped).
- Orders screen: "Make bills for the orders not billed yet" once today's orders are confirmed.
- Website: "Not now" / "No" are marked as cancel, so the browser asks "OK = Make bills" (before, it asked "Not now?" first).
- db-check: later day refused, 10 in stock for 6 + 6 → 6 and 4, short "ordered 12, billed 10", not billed twice.

## 1.38.2 — Riders: shop cancelled the order; shop took more (from the extra on the van) (released 7-Dec-2026)
- Client: orders may be cancelled after the rider leaves; any increase or decrease must be recorded.
- Decrease: the delivery sheet's − (kept less, back as unsold) as before, plus "Shop cancelled the order": everything back to the
  stock point, shop not charged, returns with the reason Cancelled; the order shows "Cancelled / all back".
- Increase: "Shop took more (from the extra on your van)" in the delivery sheet, and "Extra on your van" card → "Sell extra to a
  shop" (any shop). db.vanSale makes a new bill for that shop at its rate (note "Extra from van"), on the rider, already delivered;
  never more than the extra the stock point gave (db.myVanExtra).
- Extra on the van = given − (the rider's bills + orders of its routes' shops not billed yet); an extra-from-van bill is on top of
  the shop's order, not in place of it.
- Server: a delivery login may write only NEW "Extra from van" bills on itself, lines at the shop's rate (or product rate);
  never another bill or a change. Its bill comes before its lines in a push (same as the stock point's sales).
- db-check: extra 3 → sell 2 → 1 left → selling 2 refused; cancel → returns reason Cancelled; server: van bill saved (line sent
  first), wrong rate refused, other / changed bills refused.

## 1.38.1 — The stock point gives each rider's load; the rider confirms it (released 7-Dec-2026)
- Client: extra stock is taken to sell on the way; the load is given by Deepika and confirmed by the rider.
- Stock point Home step "1b Load to riders" (screen GiveLoad; ops reach it from Load the vans): every route's rider (and anyone with
  van bills). Each starts from the rider's bills that day, else the confirmed orders of its routes; Deepika changes quantities and
  adds products (extra), then "Load given to <rider>". Status: given / rider received all ✓ / N different / changed.
- My load (rider) now confirms what Deepika gave ("Load given by Deepika at 6:10 am"), also before any bill is made.
- "Loads received by riders" (ops, stock point) shows the load given and "Extra on the van (no bill yet)": given − bills
  (before bills: − orders), so the office knows what to bill when the rider sells it.
- Stored as 'days' rows "given <date> <rider id>"; the server lets the stock login write only those. No stock change.
- db-check: plan from bills, give with 3 extra, rider must confirm again, rider confirms the given load, delivery cannot give;
  server allows the stock login's given row, refuses a day close.

## 1.38.0 — Deepika sees today's confirmed order as well as tomorrow's (released 7-Dec-2026)
- Client: the stock point should also see today's order (1.37.4 showed only the next day's). Home now has today's packing
  lists ("Today · Mon, 7 Dec order · confirmed …") and then tomorrow's ("Tomorrow · …"), each only once confirmed in 7b,
  else "not yet confirmed" (today's orders can be confirmed on the orders screen with the Today chip).

## 1.37.9 — No reminder text in the location notification (released 6-Dec-2026)
- Client: the notification messages are not required; showing the not-delivered shops in the app is enough. The location
  notification is back to "Sharing location for deliveries · Stops by itself when all your shops are done." (Android needs this one
  notification while location is shared in the background) and is no longer restarted when the count changes.
- Client: "Route & navigation" removed from My deliveries (riders use Shop locations on Home).

## 1.37.8 — Riders reminded of shops not marked delivered (released 6-Dec-2026)
- Client asked why the app drains battery: mostly location sharing on rider phones, which stays on until every shop is marked
  delivered (or 9 pm). Reminder so riders mark the last shop:
- Delivery Home and My deliveries: amber card "N shops not marked delivered" with the shop names ("location sharing (battery)
  stays on until all are marked"); on Home it opens My deliveries.
- The location notification (foreground service) now says "2 shops not marked delivered: A, B. Mark each shop so location
  stops." It is started again with the new text whenever the count changes (track.notMarked / syncTracking).

## 1.37.7 — Delivery Home: Shop locations instead of Today's route (released 6-Dec-2026)
- Client: remove Today's route for delivery users; give the retailers' saved locations instead, for any confusion.
- Delivery Home button "Today's route" → "Shop locations" (new screen ShopLocations): search; "My shops today" (shops of my orders)
  first, then the other shops with a saved location; tap → Google Maps navigation (Android) / directions page. Shops without a
  saved location are named at the end ("ask the office"). Route & navigation on My deliveries stays.

## 1.37.6 — Riders confirm the load they received (released 6-Dec-2026)
- Client: My load needs a button to confirm the quantity received, or else type what differs.
- My load (delivery login): "Received all ✓", or "Some quantity is different" → type what was received per product → "Save what
  I received". Then "Load received ✓ all as listed" / "Load confirmed with N differences" with each product (list vs received),
  "Change ›". A bill added or changed after confirming → "Your load changed after you confirmed: check it again".
- Ops (Load the vans) and the Uttamam stock point Home: "Loads received by riders": each rider, routes, received all ✓ /
  N different (with the products) / not yet confirmed / load changed.
- Stored as a 'days' row "load <date> <user id>" (summary = lines loaded / got). It changes no stock: packets not taken stay on
  the shelf (the final count shows them); a shop that gets less is marked so on delivery as usual.
- Server: a delivery login may write only its own "load <date> <its id>" days row (never a day close or another rider's).
- db-check: all, with a difference, ops sees it, a later bill → check again; server allows own row, refuses others.

## 1.37.5 — Confirmed orders summary on the ops Home (released 6-Dec-2026)
- Under step 7b, once the next day's orders are confirmed: "Mon, 7 Dec orders confirmed", when / by whom, shops and packets,
  each route (shops, packets) and the products (crates + packets; top 6, "All N products ›"). Tap opens the orders.
  Hidden while not confirmed or changed after confirming (7b then says so). db.ordersSummary.

## 1.37.4 — Confirm orders in 7b; the stock point packs from confirmed orders only (released 6-Dec-2026)
- Client: after taking the shops' orders in 7b, ops / admin press a final "Confirm orders for Mon, 7 Dec" (bottom of the orders
  screen). Only then Deepika's Home shows the packing lists, headed "Mon, 7 Dec order · confirmed 9:15 pm by Prasad". Until then
  (or when an order is changed after confirming) it shows "Mon, 7 Dec order: not yet confirmed".
- Today's packing list is removed from Deepika's Home (only the next day's, confirmed).
- Stored as a 'days' row with key "orders YYYY-MM-DD" (ops may write days; a day close uses the bare date key). db.ordersConfirmed
  compares the latest requests.updated_at for that date with the confirmation time.
- Home step 7b: done once confirmed; sub says confirmed / not yet confirmed / changed: confirm again.
- db-check: confirm, change after → needs confirming again, re-confirm, the stock login cannot confirm.

## 1.37.3 — Packing lists from the orders taken in 7b: today's and tomorrow's, with the date (released 6-Dec-2026)
- Each "Pack for <auto>" card says "Today's orders · Sun, 6 Dec · taken in 7b" under the heading.
- Client: "7b should be taken for packing": the lists come only from the shops' orders (Home step 7b, standing orders filled in),
  never from the bills. Deepika's Home shows today's lists (taken yesterday in 7b, packed in the morning) and, as soon as
  tomorrow's orders are typed in 7b, tomorrow's lists too (packed the same evening).
- db-check: a bill does not change the list; tomorrow's orders give their own list.

## 1.37.2 — Leaked packets: Sent to GCMMF, then good packets received from GCMMF (released 6-Dec-2026)
- Client: replacement comes after a few days; first the leaked packets are sent to GCMMF. Any packets given back go into the physical stock that day.
- Leaked packets screen: "Replaced by GCMMF" is now "Sent to GCMMF" (the packets leave the physical stock), next to Destroyed.
- New "With GCMMF: waiting for replacement" list (db.withGcmmf: sent − received per product). Tap → packets given back →
  "Received from GCMMF": a 'leak' stock entry with reason Received from GCMMF, counted 0, qty = packets, so the good stock goes up
  that day (db.receiveFromGcmmf). Extra packets are allowed; the waiting count never goes below 0.
- Uttamam stock point stock: new "+ From GCMMF (leaked replaced)" column (after the morning check it is added to the good stock);
  Stock point today shows it apart from admin corrections. 30-day log shows "+N good".
- Server: the stock login may save a Received from GCMMF entry with qty > 0 (counted forced to 0); other leaked entries stay qty 0.
- Live: Deepika's 2 x 120 g curd marked "Replaced by GCMMF" on 6-Dec are relabelled "Sent to GCMMF" (waiting for replacement).
- db-check: sent → waiting, received (with extra) → good stock and board up, waiting 0; server allows the received entry.
- Morning stock check: an extra now has a second reason, "Leaked packets return" (beside Extra from GCMMF): good packets GCMMF sent
  with the morning load for leaked ones. Netted per product and day, they reduce "With GCMMF: waiting" and show as "+N good" in the
  log; the stock itself is the count (no double add). Received from GCMMF on the Leaked packets screen is for packets given back later.
- If today's final count is already saved, packets received from GCMMF after it are added on top of that count.

## 1.37.1 — Add leaked packets (found outside a shelf count) (released 6-Dec-2026)
- Client 6-Dec-2026: 2 leaked packets of 120 g curd (Amul Masti Dahi Pouch 90x120 gm) to add, extra to the 54 good packets of today's final
  count. Done directly in live (a 'leak' entry, qty 0, counted -2, reason "Found leaked", saved with desk_history): leaked held 2, good stock 54.
- New on the Leaked packets screen: "Add leaked packets" (stock point / ops / admin): search the product, type packets, add. They go INTO
  leaked held; the good stock does not change (same 'leak' entry, counted = -packets). The 30-day list shows them as "+N Found leaked"
  (1.37.0 showed such an entry as "−-2").
- db-check: found leaked +2 held, good stock unchanged, listed as in; cleared again.
- Stock point Home (client): removed "Did not match today: check on the shelf" and "Stock: system vs last count" (search + every product).
  The steps still show how many did not match in the morning check / final count.

## 1.37.0 — Leaked packets stay in the physical stock until replaced or destroyed (released 6-Dec-2026)
- Client 6-Dec-2026: "Leak packets also should be mentioned in physical stock till replacement or destroy".
- Leaked packets held (per product, running): IN = returns from shops with a leak reason not put back on the shelf + shelf counts short
  with the reason Leak (netted per product / day / count, so a count put right the same day adds nothing); OUT = "Replaced by GCMMF" or
  "Destroyed". Before, a leaked packet showed only on the day it came back.
- New screen "Leaked packets held" (stock point Home step 6; links from the dashboard stock card and Stock point today): what is held per
  product (crates + packets), tap a product to mark packets Replaced by GCMMF or Destroyed (never more than held), and 30 days of in / out.
- Physical stock everywhere = good stock (for sale) + leaked held: Stock point stock table has "= Good stock (for sale)", "+ Leaked held",
  "= Physical stock" columns; the dashboard card shows "+N leaked held" per product and in the total; Stock point today ends with
  "+ Leaked packets held" and "= Physical stock". Shelf counts (morning and final) show "+N leaked held (kept apart: do not count here)":
  the count stays good packets only, so stock and profit work as before.
- Stored as a stock entry kind 'leak' with qty 0 (counted = packets, reason = how), so it can never change the good stock. The stock point
  login may save it (server forces qty 0); no schema change. Product stock history shows it as "Leaked packets cleared".
- Chatbot: new leaked_held look-up.
- Stock point login (client): "Stock point today" removed from her Home; its "Retail sales here" (sales count and ₹, cash / UPI received,
  on credit, each sale, New sale) is shown on her Home instead. Steps now: 1 Morning stock check, 2 Stock point sale (+ retail sales here),
  3 Stock point stock (good + leaked held = physical), 4 Final stock on shelf, 5 Leaked packets held. Ops / admin keep Stock point today.
- Packing per auto (client: "keep orders of Murthy and Ganesh here for morning check… just give her the products that need to be packed"):
  under the Morning stock check, "Pack for Murthy Auto" / "Pack for Ganesh Auto" (every route named "... Auto"), always open, products only:
  crates + loose and packets. From the day's bills where made, else from the shops' orders for the day (standing orders filled in).
  db-check: orders before bills, a bill replaces its shop's order, vans not shown.
- Renamed (client): the main stock point is "Uttamam stock point" on every screen (MAIN_POINT is a display name only, never stored; a route
  typed "Stock point" or "Uttamam stock point" still means counter sales). Data such as old bill notes is unchanged.
- app.json versionCode had stayed at 67 since 1.34.0 (APKs use build.gradle, so releases were right); now kept equal (npm test checks it).
- Live data: 3 leaked packets on record (returns of 5 Dec) show as held; mark them if they were already replaced or destroyed.
- db-check: in from a shelf count (corrected count nets) and a shop return, physical = good + held, clear part / refuse more than held /
  refuse other reasons, good stock unchanged, log netted; server accepts a stock login's 'leak' entry with qty 0 and refuses its 'recv'.

## 1.36.2 — Stock point login: no money figures (released 6-Dec-2026)
- Client 6-Dec-2026: hide money figures for the stock point user.
- Stock point Home: the money tiles (book / realised profit, sales, collected, pending dues, bank, cash in hand, GCMMF balance, crate
  balance) and the "come from Close the day" note are not shown; the stock point stock card shows packets only (no ₹ value).
- Stock point stock table: no stock value line. Shelf counts: the short shows packets only (no ₹ at landing price).
- Still shown: the stock point's own sales on step 2 and in Stock point today (amount and cash / UPI received), which she collects herself.
- Admin, ops and the investor see everything as before (browser test: owner still sees the tiles).

## 1.36.1 — Stock point login: its five jobs as clear steps on Home (released 6-Dec-2026)
- Client 6-Dec-2026: the stock point login should get Morning stock check, Final stock on shelf, Stock point sale, Stock point today and
  Stock point stock. All five existed and work for the stock role (browser test as a stock login: each opens, no errors), but "Stock point
  stock" was only a small "Full table ›" link inside the dashboard card, and the steps came below the money tiles.
- Stock point Home now starts with five numbered steps in the order of the day: 1 Morning stock check, 2 Stock point sale (today's sales and
  ₹), 3 Stock point stock (packets now, opens the full table), 4 Stock point today (opening + received − vans + returns − sold = closing),
  5 Final stock on shelf. The dashboard and the shelf checks follow below.
- Live: Deepika (id 10) is a stock login and is the stock point person.

## 1.36.0 — Live data for every login; the chatbot reads the live server database (released 6-Dec-2026)
- Client 6-Dec-2026: "It should read from db, nothing should be offline on a specific phone and later we sync" and "same with all accounts, data should be from live server updated".
- Every login (phone and website): a change is sent to the server at once (0.3 s after the last tap), and while the app is on screen it keeps
  one "wait" request open to the server (/sync/wait). The moment anyone saves, the server answers every waiting phone and they pull, so all
  screens show everyone's entries within about a second (browser test: 0.8 s). Before: pulled every 3 minutes, sent 3 s after a change.
  A full round every minute stays as a safety net. The server keeps the newest seq in memory, so waiting costs no database work.
- Warning bar on every screen, only when a phone is NOT live: red "No connection to the server. Showing data from <time>. N entries not sent
  yet: others cannot see them." / amber when entries take more than 15 s to go up. Tap to retry. Entries are never lost: they go up when the
  connection is back.
- Chatbot (Ask) now answers on the SERVER from the live database: the server keeps an in-memory copy of desk_rows (the app's own tables and
  tally logic, bundled from src/ into server/askcore.mjs by scripts/build-ask.sh), brought up to date from the database before every question.
  The look-ups and the model calls both run on the server; the answer shows "From the live server data at <time>". The old /ai/chat route is gone.
- Server runs on Indian time (TZ Asia/Kolkata unless set) so days match the app. Needs Node 22.13+ (node:sqlite).
- db-check: the chatbot sees a product another phone just saved without this phone syncing; /sync/wait wakes at once on another phone's save.

## 1.35.0 — Ask about your business (admin chatbot, free open-source AI) (released 6-Dec-2026)
- Client 6-Dec-2026: a chatbot that answers the admin's questions from the app's data, using free open-source models only.
- Home (admin only): "Ask about your business". Type a question in plain words or tap an idea (yesterday's profit, who owes most, top products, diesel this month, this week vs last week, stock short).
- How it works: the AI never gets the database. It asks for look-ups and the app runs them on the phone's / website's own copy:
  a READ-ONLY query (one SELECT only, and SQLite's query_only switched on, so nothing can ever be changed), the Day / Week / Month tally
  (the same numbers as the Tally screen) and shop dues. Only the small result (at most 200 rows / 6,000 characters) goes to the model.
  "How it was found" under each answer shows each look-up.
- Server: new /ai/chat (admin login only) keeps the keys and forwards to Groq (openai/gpt-oss-120b, then llama-3.3-70b-versatile, then qwen3.8-27b).
  When Groq is out of its free daily quota, OpenRouter's free open-source models (NVIDIA Nemotron, Google Gemma 4) take over with the existing OPENROUTER_API_KEY.
  A model that fails rests 10 minutes. AI_CHAT env can change the list. Needs GROQ_API_KEY on Render (free key, console.groq.com).
- db-check: write attempts refused (DELETE, UPDATE, PRAGMA, two statements, internal tables), the question loop with a failing look-up, the server
  forwarding to Groq (mocked), and an ops login refused (403).

## 1.34.1 — Tally: a count put right the same day no longer shows as a big extra and a big short (released 6-Dec-2026)
- Client photo, 6-Dec-2026: section 6 showed Stock extra ₹57,738 and Stock short ₹62,996. Most of it was one typing mistake: Paneer 15x200 gm entered as 675 at 07:05, put right to 45 at 07:08. That showed once as +630 extra and once as −630 short.
- Now each product's counts on the day are added up first, so a mistake that was put right nets to nothing. Only the true difference is shown.
- Under each line (Extra from GCMMF, Not traceable...) the products are listed with how many packets and what it cost, and whether it came from the morning check or the closing count.
- The realised profit was already right (it used the net figure); only the breakdown lines were too big.
- db-check: a product typed wrong and put right the same day nets to zero.

## 1.34.0 (6-Dec-2026): weekly and monthly tally; the website uses the whole screen (released 6-Dec-2026)
- Tally screen (was Day tally) has Day / Week / Month with ‹ › to move (week = Monday to Sunday). db.periodTally adds up each day
  (dayTally lite: no godown stock / money position / investment / dues split): orders, vans, sale booked (+ a day on average),
  collected, deposited, sent to GCMMF / HDFC, GCMMF bills, pending with shops at the start and end, cash / bank / GCMMF
  differences ("n of N days checked"), book profit, stock mismatch by reason, expenses by type with %, realised (+ a day on
  average), the business at the start vs the end with what is not explained, investment and returns, and a day-by-day table
  (* = cash not typed). A loss shows without a minus under a "loss" label.
- Website responsive: the frame is up to 1280 px (was a 640 px column); ui useWide / Grid / TwoCol: on a wide window Home has
  the dashboard on the left and the day's steps on the right; Tally, Close the day, Business as on date, Expenses and the vans
  on Stock points lay their cards in two columns; sheets open as a centred box. Phones and narrow windows unchanged.
- Home flow (client): 2b Today's orders → 3 Load the vans (with "Make bills from today's orders" / "One shop's bill") →
  4 Deliveries & returns → 5 Sales (was "Sales: vans + stock point", step 3): sale booked after returns, vans / stock point,
  buttons Stock point sale / Stock point today / Dues (the separate 5b step folded into it) → 6 Collections → 6b → 6c Tally.
- Tests: db-check period block (one day = day tally, week = sum of days, nothing after the working date); browser at 1440, 820,
  390 px: no sideways scroll, month in ~0.6 s.

## 1.39.6 — Today's route shows today's orders, not standing orders (released 7-Dec-2026)
- Client photo 7-Dec-2026: "Today's route" still showed "Usual: …" (old standing orders, e.g. Murali Nagar 240 when today's order is 360) and a yellow "Make standing orders (22 shops)" button.
- Each shop now shows "Today's order: …" (all its orders that day added up), "No order today", or "No order for today yet".
- The yellow button is now "Make today's bills from the orders (N shops, all vans)": the same bill flow as Confirm orders (bills = the orders in full, wrong bills fixed).
- The blue card says "N shops ordered today · M bills made". The pencil on each shop opens that shop's order for today to modify it.

## 1.40.0 — After delivery: vans back (physical count, to find leaks and differences) (released 7-Dec-2026)
- Client 7-Dec-2026: "Add after delivery physical stock also to understand the leaks or differences".
- New screen "After delivery: vans back" (Home step 4b for ops/admin; stock point Home step 3b). For each rider, per product:
  took (received on My load, else given, else bills) − sold on bills + shops gave back = should come back.
- The stock point types the good and leaked packets physically on the van ("All came back as expected" fills it). Missing = should − good − leaked.
- "Differences today" card: vans checked, missing on vans, leaked on vans, and shelf counts short at the stock point (by reason), with a link to the final shelf count.
- Saved as a 'days' row "back <date> <rider id>"; changes no stock (the final shelf count still sets the stock). Server lets the stock point login save these rows.

## 1.40.1 — Morning stock check shows the shelf count, not the count less today's bills (released 7-Dec-2026)
- Client 7-Dec-2026: "we got 8 crates through bill but our physical count is 97; entering 8 cr + 1 the total comes down" (Masti Dahi 12x1 Kg).
- The morning check line said "morning stock" = opening + received − what today's bills already took out, so once the bills were made it showed a smaller number than counted.
- It now says "Opening 0 · on shelf 97 · today's bills 97 · left 0". What is saved is unchanged (a count is saved as the stock at that moment, after the bills; every phone works stock out that way).

## 1.40.2 — Shelf count: a grey hint in the crates box is never left out (released 7-Dec-2026)
- Client photo 7-Dec-2026 (Masti Dahi 12x1 Kg): the crates box showed a grey "8" (the hint from the earlier save), only the loose "1" was typed, so the count was 1 packet ("95 less than bill").
- Typing in one box now fills the other box with the number it shows (crates or loose), so what you see is what is counted (8 cr + 1 = 97).

## 1.41.0 — Cash in hand (who holds the cash, until it reaches the bank) (released 7-Dec-2026)
- Client 7-Dec-2026: "cash collected is deposited in the bank, transferred to the bank or handed over to someone within the users; keep the column for Deepika, Ganesh, Murthy".
- New screen "Cash in hand" (Home step 6a, More). One column per person who holds cash (Murthy, Ganesh, Prasad, Shyam, Deepika…), plus anyone cash was handed to.
- Rows: in hand at start, cash collected, got from others, handed over, to bank, in hand now; "Cash with everyone" total.
- Client: "whoever enters the payment collects the cash and gives it to Prasad or Shyam, or transfers it to the bank by UPI". Payments now record who entered them (payments.by_name; the server stamps the logged-in user on every new payment, an edit keeps it), and that person holds the cash. A payment with no name (older app) is with the route's rider / the stock point person. Columns show only people with cash that day.
- Today's payments (from 7-Dec-2026) get their names from the server's record of who sent them (one-off, at release).
- "Cash given": who gives → Deposited in bank / Transferred to bank (BOI, Central Bank) / Handed over (to a person, or a typed name) → amount. Deposits and transfers also show in Collections vs bank.
- Saved in transfers (deposit with from_acct = person; new kind 'handover'); hand-overs are never counted as bank transfers out. Counted from 7-Dec-2026. Ops / admin enter it.
- Also in 1.41.0: payments must be marked Cash or UPI (no default; a UPI payment had been saved as Cash), and "Payments today: Cash or UPI?" on Cash in hand lets ops switch each of the day's payments (setPaymentMode, open days only).
- Also in 1.41.0 (client 7-Dec-2026: "give GCMMF scan and upload option to Deepika also"): the admin switch "can upload GCMMF bills" turned on for Deepika (live, 7-Dec); the stock point Home shows step 0 "GCMMF bill: scan or upload" for a login with that switch. The office (ops/admin) still checks the bill and adds it to stock.

## 1.41.1 — GCMMF indent typed in crates, with tomorrow's bill total (released 8-Dec-2026)
- Client 7-Dec-2026: "Take order in crates only … give total along with crates, which would be tomorrow's bill". The Indent screen's box is now **Crates** (products without a crate size are still typed in packets). It is saved as packets (crates × per crate), so the indent table, bill check and WhatsApp text are unchanged.
- Each line shows "24 a crate · 816 pkts · ₹22,179". The footer shows "N crates · Bill ≈ ₹X" (packets × landing cost). The bill check shows crates.
- 8-Dec indent from the WhatsApp milk order was saved live (158 crates, ≈ ₹1,15,021 at landing cost).

## 1.41.2 — Orders: route shops with no order are listed (released 8-Dec-2026)
- Client 8-Dec-2026: "why is Falloda not showing in orders but showing in retailers". Falloda (Ganesh Auto) was billed directly once (3-Dec) and never had a typed or standing order, so there was nothing to carry and the Orders list left it out. Orders now has a "No order yet (N)" section: route shops due that day with nothing to carry, and each one opens its order to type.

## 1.41.3 — Balances on the dashboard (released 8-Dec-2026)
- Client 8-Dec-2026: "Show balances in dashboard". The dashboard (Home, admin/ops/investor) now shows:
  - a **Cash with people (now)** tile, worked out live from Cash in hand (payments entered minus cash given or banked), with each holder named. The typed figure from Close the day stays as "Cash in hand (typed)". On 8-Dec live it was ₹51,499.55 (Mallina ₹47,022.95, Shyam ₹4,476.60), against a typed ₹0.
  - a **Cash balance by person** card;
  - a **Shop balances** card: every shop with a balance, largest first (8 shown, then "All N shops"). Each opens the shop; the total matches Pending.
  - Bank, cash typed and GCMMF tiles now open Close the day / GCMMF account. The stock login still sees no money.

## 1.41.4 — My money in the business (overall and present), on the dashboard (released 8-Dec-2026)
- Client 8-Dec-2026: "Show my overall money in the business and present money". There is a new dashboard card for admin and investor (not ops, not stock), built from Business as on date:
  - Overall: put in (opening + top-ups) + profit so far = overall money; less expenses and interest = overall after costs.
  - Present: cash with people (live, Cash in hand) + bank (typed) + with shops + GCMMF balance (typed) + stock at landing price + crates with GCMMF × deposit rate = present money, and how far it is from overall after costs.
  - A warning shows while the bank is ₹0 or not typed. Tapping the card opens Business as on date.
- Live on 8-Dec: put in ₹2,44,525.44; profit ₹1,76,543; overall ₹4,21,069; after costs ₹3,39,493. Present: cash ₹51,500 + bank ₹0 (typed 7-Dec) + shops ₹28,966 + GCMMF ₹22,189 + stock ₹1,16,136 + crates 394 × ₹150 = ₹2,77,892, which is ₹61,602 short; that is the untyped bank.

## 1.42.0 — Checker login: every mismatch on one screen (released 8-Dec-2026)
- Client 8-Dec-2026: "you suggest what should be in the dashboard to understand any mismatches" → "give these all in another user called checker".
- **New role `checker`** (server ROLES and desk_users check widened on start; sync WRITE/DELETE = none). Admin creates it in Users. Its home tab is **Checks**, followed by the balances dashboard. It can pick any date (DateBar) and enters nothing. Admin can open Checks from More too.
- `db.checks(day)` returns 15 lines, each green (matches), red (mismatch, with amount) or grey (cannot check: a figure not typed), and each opens its screen:
  - Money: present vs overall after costs; cash held from earlier days; cash collected vs deposited; bank and GCMMF balance typed.
  - GCMMF: last balance + paid − bills vs typed; bill vs indent; crate balance (red when nothing was credited or the balance jumps by more than 60, i.e. a misread bill).
  - Stock: shelf count vs app (₹ at landing cost, by reason); vans took − sold vs came back; leaked held.
  - Shops and riders: bills vs orders; bills marked delivered and returns; payments Cash or UPI; shops over credit limit or with nothing paid for 7 days.
  - Day: steps done (GCMMF bill, morning check, final count, vans back, day closed).
- Live on 8-Dec it flagged: bank ₹0 typed; ₹55,235 more cash deposited than cash payments entered; ₹51,500 held from 7-Dec by Mallina and Shyam; the 8-Dec bill's crate balance read as 5 (was 394); 0 of 53 bills marked delivered; vans back not counted.
- Tests: db-check (checks never throw; checker can change date and cannot write) and sync-check (a checker pulls, and its push is rejected).

## 1.42.1 — Packaged dairy never overwrites a milk & curd product (paneer) (released 8-Dec-2026)
- Client 8-Dec-2026, after entering the packaged dairy list: "Paneer in milk and curd is different to dairy". In the import, diffProducts now pairs a sheet row with an existing product only when both are in the same group (fresh vs `Dairy · `), for the code, name, alias and word matches alike. A dairy paneer with the fresh paneer's code or name becomes its own product, so the fresh paneer's price, pack and crate size stay as they are. existingForDiff now returns category. Test in scripts/check.ts.
- 8-Dec: the server is down (old Neon over its transfer quota; MOVE_TO_URL set to the new Neon, and the copy is waiting for the old db to be unblocked). Once it is back, check whether today's dairy import (made on the old app) changed the fresh paneer, from desk_history.

## 1.42.2 — Each bank's balance on the dashboard (released 8-Dec-2026)
- Client 8-Dec-2026: "While showing bank balance in BOI or any other bank is the thing you need to show in dashboard".
- Close the day → "Cash, bank, GCMMF balance" now has one box per bank (BOI, Central Bank) instead of one "all accounts" box, and shows the total. db.saveBankBalances(day, {bank: amount}) stores a days row "banks <date>" (no new column, so phones do not re-pull everything) and writes the sum into the GCMMF entry's bank total, so every check using the total is unchanged. A bank left empty keeps its last figure.
- db.bankBalancesAsOf(day): each bank's latest typed figure plus what moved since: deposits into it, transfers out of it, and UPI/other payments into BOI (the collection account).
- Dashboard: the Bank balance tile shows the total with "BOI ₹… · Central Bank ₹…"; My money and the present-money check list each bank ("typed 08-12, +₹… since"). Without any per-bank figure the old total is used.
- Tested: db-check (sum, deposit into Central Bank, transfer out of BOI, an empty bank keeps its figure, delivery cannot save) and in the browser (BOI 85,000 + Central Bank 12,500 → tile ₹97,500 with both banks).

## 1.43.0 — Badam milk as its own business line; cash with people after a Collections deposit (released 8-Dec-2026)
- Client 8-Dec-2026: "Add badam milk in product which will be taken from Uttamam badam milk and retailers are one and the same. Keep differentiate collection from both and in future from dairy products. As banks will be different". Answers: separate bill; choose the line on each payment; Badam milk bank = Central Bank; track Badam milk stock and cost.
- logic.ts: business lines (BizLine 'amul' | 'badam' | 'dairy', LINES with each line's name and bank, lineOf(category), lineKey, isGcmmfLine). A product is Badam milk when its category starts with "Badam". Packaged dairy stays on the Amul bill and bank for now (ready to split later).
- Products → Add/Edit: a "Badam milk (from Uttamam, own bills)" chip sets the category. Stock comes in with "+ Received" and the landing price is the cost, so stock value and profit work as for any product. Badam milk is never on the GCMMF indent and never matched to a GCMMF bill line.
- New `line` column on orders and payments ('' = Amul; older phones and entries stay Amul). Phones re-pull everything once because of the new columns.
- Bills: any bill with Amul and Badam milk items is split into one bill per line (new bill, morning bills, stock point sale, van extras). Crates go with the first bill. When an order changes, each line's bill follows its own products, and a Badam milk bill is made when a billed shop adds Badam milk. Bills vs orders compares all of a shop's bills of the day against its orders.
- Payments: the shop's payment form asks "For which business?" (Amul milk & curd / Badam milk, with each line's due) once a Badam milk product exists. A stock point sale's money goes to each line's bill in turn. The shop shows each line's due (Amul includes the opening due) and marks Badam milk bills and payments in the ledger.
- Bank: UPI for Badam milk goes into Central Bank, Amul UPI into BOI (bankBalancesAsOf). Dashboard "Collected" shows Amul and Badam totals. Cash in hand shows each line's cash and UPI and the bank it goes to.
- Cash with people (client: "Cash with people is showing in spite of cash deposit shown to BOI"): cashLedger is now one list of events in time order. A deposit entered on "Collections vs bank" (from 'Collection', no person named) comes off whoever held that day's cash, biggest holder first, and is matched against all of that day's cash payments, even ones entered after the deposit. Cash in hand says how much came off that way.
- Tests: db-check (two bills, crates on the first, dues per line, Badam UPI into Central Bank and not BOI, an order change makes the Badam bill, bills match the order, stock point sale with both lines, not on the indent; the Collections deposit). Checked in the browser: Badam product saved with its stock, payment form choice, Badam payment shown in the ledger with separate dues.

## 9-Dec-2026 — Paneer rates from 1 Dec (live data fix, no app change)
- Client sent GCMMF's fresh paneer rate sheet: "Check the GCMMF bills and update rates from 1st Dec". The bills' landing price matched the sheet (₹88.44 a 200 g packet = ₹3,970.40 ÷ 45 with tax), but the app sold at ₹89.20 against GCMMF's rate to retailers of ₹92.62 (₹4,167.90 ÷ 45).
- Client chose to raise the past bills too: 9 bill lines since 1 Dec (96 packets, 8 shops) now ₹92.62 and landing ₹88.44; those bills' totals were raised, adding ₹328.32 to dues. Shops on their own ₹94.20 / ₹95 rate were not touched.
- Products: Fresh Paneer 15x200 (FPRCP07) rate ₹92.62. The fresh 45x200 block (FPRCP04), overwritten by the 8-Dec dairy import, was put back (₹92.62 / ₹88.44 / MRP 110 / 45 a crate). The dairy "Malai Paneer Dice 50x200" (PNRCP01) is now its own Packaged dairy product. Added Fresh Paneer Block 14x1kg (FPRCP03): ₹423.70 to shops, ₹404.75 landing, MRP ₹475.
- Written straight to desk_rows with history (scratchpad paneer.mjs); phones get it on their next sync.
- Then (client: "GCMMF sends paneer 200 g as 45 or 15 a carton. Treat both as paneer in stock, same rate"): one product, "Amul Fresh Paneer 200g (15 or 45 a carton)", codes FPRCP07 / FPRCP04, 15 a crate on the indent (a 45 carton = 3). The separate 45x200 product was removed with its stock-count entries (nothing real was ever received into it; its 1000 count was a typo marked "Not traceable"); its one shop rate (₹94.20) moved over. Its 4-Dec bill line stays as history. A GCMMF bill line with either code goes into the one product (checked with matchLine). Script: scratchpad paneer2.mjs.
- Then (client: "Charge for retailers from today only"): the 9 past bill lines went back to ₹89.20 and their bills to the old totals (dues −₹328.32, back to before). Their landing price stays ₹88.44 (what the GCMMF bill charged). ₹92.62 applies to bills from 9-Dec on. Script: scratchpad paneer3.mjs.
- Then (client: "Cash has been taken as per new rates only, which seems to show excess cash for a few days"): the 9 bills went back to ₹92.62 (+₹328.32), and the 7 cash payments typed at exactly the old bill amount (same or next day) were raised to the new-rate total (+₹263.34), so those shops' dues are unchanged and the app's cash matches what the riders collected. Not changed: Suresh's payments (mixed amounts, not one bill; his due +₹51.30) and Varahi's ₹960 (already the new rate; due now ₹0.58 instead of a ₹13.10 advance). Script: scratchpad paneer4.mjs.

## 9-Dec-2026 — Shop rates from the client's list (live data, no app change)
- Client's list of shop rates (Ajay Van and some Ganesh Auto shops; Taaza = 500 ml, Gold = 500 ml, Curd = Masti Curd 450 g, Paneer = Fresh Paneer 200 g). 19 of 29 were already in the app; 10 added: Greenland Hostel (Taaza 28.55, Gold 34, Curd 32), Endada Shop (Gold 34.45, Curd 32, Paneer 95), Nooka Raju Shop (Taaza 28.25, Gold 34.25, Paneer 95), GVR (Taaza 28.25). Rates apply to new bills. Other shops' existing rates were left as they are. Script: scratchpad rates9.mjs.
- Rani Shop (Murthy Auto) added: Taaza 500 ml 28.55, Gold 500 ml 34.45, Masti Curd 450 g 32, Masti Dahi 1 kg pouch 65 (scratchpad rates10.mjs). Client: Amul Parlour TTD, NRI, Satish Mithilapuri, Suresh, Srinu PM Palem, Uzwala, Amul Police Station, Nagarapalem Container, Falloda, New Amul Parlour, Amul Parlour High School: no changes.
- Client: "These are all specific to retailers. Other than mentioned are as per list from GCMMF": 72 other shop rates removed (31 shops; 27 of them were the 120 g dahi at its list rate ₹8.50). Kept: the client's list (13 shops) and every rate of the 11 "no changes" shops. All other shops bill at the product's GCMMF rate. Removed rates are in desk_history (scratchpad rates11.mjs).

## 1.43.1 — Old dues and today's due on Retailers, Pay from the list (released 9-Dec-2026)
- Client 9-Dec-2026: "From retailers section due should be seen and give a button to pay old dues and present due or other".
- Retailers list: under each shop's due, "Old ₹… · Today ₹…" (db.dueSplitMap(workDay), the same split as Home's pending old / today: money paid that day goes against old dues first), and a Pay button on every shop with a due, which opens the shop with the payment form already open.
- Shop page: "Old dues ₹… · Today's due ₹…" under the balance. Payment form: one-tap chips "Old dues ₹…", "Today's due ₹…", "Full due ₹…" (when both) and "Other amount" (clears the box to type). The Badam milk chip says "advance" for a negative due.
- Checked in the browser (Retailers list with the split and Pay, Pay opens the form with the chips).

## 1.44.1 — Every dashboard figure opens its detail (released 17-Dec-2026)
- Client 17-Dec-2026: "while tapping the unsold stock in dash board it is not taking me to see what are the unsold stock". The tile had
  no tap. It now opens "Unsold stock" (Dashboard.tsx UnsoldStock): every product with good stock at the stock point, packets (and
  crates + loose), landing price each and value, biggest value first; the total = the tile. Negative stock in red, products with no
  landing price flagged. Button to the full stock table. Live 17-Dec: 10 products, 48,998.76 (butter, cheese, cream, Moti, paneer, curd).
- Client: "Same way keep the dash board active while tapping respective item". Every dashboard figure now opens its detail:
  Sales -> Reports Sales, Collected -> Reports Day book, Crate balance -> GCMMF account (crate account), each product row of the
  stock list -> its Stock history, the stock Total -> Unsold stock (stock point login: the full table), Total with shops -> Dues
  (the others already opened DayTally / Dues / Close the day / Cash in hand / GCMMF account / Indent / Badam / Business as on date).
  Checked in the browser: every tile and a product row open the right screen, no errors.

## 1.44.0 — GST tax invoice for shop bills (released 16-Dec-2026)
- Client 16-Dec-2026: "Add GST invoice option to shop bills in the app for dairy products on the above format" (the Tally tax invoice of
  Shivaai Enterprises SE-906 they sent; first one made by hand: UTTAMAM INFRA -> H.Sai Priya Resorts UI/26-27/001).
- Bill screen (ops / admin): "GST tax invoice". The first time it gives the bill the next number PREFIX/FY/NNN (db.nextGstNo: prefix =
  settings gst_prefix or the business name's initials, "UI"; consecutive per financial year from settings gst_from) and keeps it
  (orders.gst_no, never cleared: the server keeps it when an older app or an unsynced phone sends the bill without it). Shares the PDF
  (src/gstinvoice.ts, the client's layout): seller + buyer GSTIN / state, HSN, GST rate, quantity kept (returns taken off), rate incl.
  of tax, taxable value, CGST + SGST per rate (IGST when the shop's GSTIN is from another state), rounding, amounts in words.
- HSN + GST %: from the product's last GCMMF bill (products.hsn / gst, saved when a bill is received: GST % from the line's tax /
  amount), else logic.taxOf from the name (milk, cream, paneer 0 %; curd, buttermilk, butter, ghee, cheese, Badam / flavoured milk,
  milk powder, sweets, ice cream 5 %; seltzer 40 %). Checked against the 10.12.26 price list: 1,368 of 1,417 products agree; the rest
  are ice cream (list says 10 %) and snacks. Lines priced from the name are listed in the confirm box.
- Shop form: "GSTIN (for GST invoices)" (retailers.gstin, checked: 15 characters). No GSTIN = "Unregistered" on the invoice.
  More > Business details: "GST invoice prefix", "Start GST invoices at no.".
- Tests: db-check (the client's sample bill gives 7,931 / CGST 120.83 like Tally; numbering 002, 003; IGST for a Telangana shop;
- Live data at release: settings name UTTAMAM INFRA, GSTIN 37AAGFU0895F1ZW, Ganesh Nagar address, gst_prefix UI, gst_from 2 (001 made by hand); H.Sai Priya Resorts (3000006182) GSTIN 37AACCS3976N1ZN (scratchpad gstsetup.mjs). Business details were empty before (invoices said "My Distribution").
  returns; bill sets HSN/GST; stock login cannot number), sync-check (gst_no and gstin survive an older app / unsynced phone).

## 1.43.11 — A bill upload changes only cost, never the price (released 16-Dec-2026)
- Live 16-Dec: new butter prices were saved at 14:09; Mallina prasad uploaded GCMMF bill 1167156325 at 14:10 from a phone that had not pulled them,
  and the whole product row went up with the old price / MRP (only the cost was news). Client: "fix it so bills only change cost".
- products.price_at (new synced column, ALTER for old phones): the moment price / MRP were last set on purpose (Products edit, price list import,
  a new product). A bill upload never touches it. Server (sync push, products): when the server's price_at is newer than the phone's, the server
  keeps its price, MRP and price_at and takes the rest (cost, name, code). An older app that does not send price_at keeps the server's price_at.
- Tests: sync-check (admin raises price, ops uploads a bill 1 ms later unsynced: server + both phones end with new price AND new cost; a later
  price set on purpose wins; an old app keeps price_at).

## 1.43.10 — The stock point login can change the date (released 11-Dec-2026)
- Client 11-Dec-2026: "Show date change to deepika also." The date bar's Change now shows for the stock point login (Deepika) too: db.canChangeDay / workDay / setWorkDay include the stock role (delivery logins still always today). Her counts, loads, vans back and counter sales then go on the picked date; a closed day stays locked for her as for ops (assertOpen); no server change (it never checked dates for her rows).
- Tests: db-check (stock login picks yesterday and back; delivery cannot).
- Suvidha SKML (11-Dec question "why prices changed today"): special rates (Taaza 500 ₹28.55, Gold 500 ₹34.45, Curd 450 ₹32, paneer ₹95, above the normal ₹28.25 / ₹34.25 / ₹30.66 / ₹94.20) were saved by Mallina prasad 10-Dec 07:47, after the 10-Dec bill (06:24, normal prices); the 11-Dec bill (08:15) took them. Asked the client which prices are right; nothing changed.
- GCMMF 11-Dec (live data, 12-Dec): client Credit Info 12-Dec 07:42 (Available 15,258.12, Open Order 0, 231 crates) saved as end of 11-Dec. 10-Dec corrected 14,585.09 → 30,035.12: the 10-Dec screenshot had the open order 91,013.03 off, but GCMMF invoiced only 75,563 for 11-Dec supply (bills 1166105148 + 1167155807), so 15,450.03 came back. 10-Dec now 0 off; 11-Dec +4,050 = 27 crates returned (258 → 231) × 150, which the expected figure does not count. Bill 1166105210 (12-Dec) has crates sent read as 6000004, needs fixing in Bills.
- 16-Dec (live data): sale price + MRP raised to the new GCMMF MRPs (bills 1167156325 / 1166105612): Butter 100 g 57.71 -> 60.46 (MRP 66), Butter 500 g 283.96 -> 297.70 (MRP 325), Moti 450 ml 27 -> 28.80 (MRP 32). First GST tax invoice made outside the app for H.Sai Priya Resorts (UI/26-27/001, 73,015; script scratchpad inv/make.cjs).
- 16-Dec (live data): client amul_latest_prices.xlsx (10.12.26 list) checked: the 6 products on the 16-Dec GCMMF bills match it to 1 paisa; fresh pouch milk / curd / paneer are not in it. 42 products whose MRP was revised in it got MRP, sale price (= Retailer Price) and cost (= Price to WD) from it, price_at set (scratchpad price42.mjs). Left out as suspicious: Tricone BScotch 100->40, Sagar SMP 220->125, Creamer 4 kg 940->1120.

## 1.43.9 — Load riders in one step (released 11-Dec-2026)
- Client 11-Dec-2026: "Practically after receiving stock ops is getting confused giving orders to riders. There is a chance of always changing the order till the end of the riders. Try to make it simple."
- New screen "Load riders" (LoadRiders), Home step 3 (was "Load the vans" + the Make-bills buttons; "One shop's bill" stays). One card per rider (every route rider, even with nothing yet):
  - Packing: the list is live from the orders of the rider's routes (bills already made + orders not billed + order changes the bills did not follow yet), with crates; no bills needed, change orders freely.
  - One button "<rider> is leaving: make bills & give load" (db.riderLeaving): bills of its routes made / corrected to the orders, every open bill of those routes put on the rider, the load given = bills + "extra to sell on the way". Over-credit shops and products past the stock are reported.
  - Left: status "rider to confirm / rider confirmed / N different". An order changed after leaving turns the card red with only the difference ("Give 3 · Gold 500 ml", "Take back 2 · …") and one button "Give the change to <rider>" (same function); the rider confirms again on the phone.
- Client 11-Dec-2026: "After rider goes around orders are keep on changing." After leaving: an order change goes straight to the shop's bill (as before, setRequest → syncBillIn) and so to the rider's phone; a shop with NO bill yet whose route rider has left gets its bill at once, on that rider (setRequest). The van cannot hand back, so a smaller order only adds to "Extra on the van now" (the rider sells it with "Sell extra to a shop" or brings it back); the card turns red only when the orders need MORE than the van has ("Van short: Send 3 · …", or make an order smaller) and "Sent the shortfall to <rider>" adds only that to the load (riderLeaving keeps what was handed over).
- db.riderBoard(day), db.riderLeaving(day, uid, rider, extra); the given load now keeps the extra apart (summary.extra) and the first time given (summary.first). "Load the vans" (Dispatch) stays as "more options" (who takes which route, map, assign).
- Tests: db-check (live list follows an order change with no bill; leaving makes 2 bills + 2 extra; +3 after leaving with 2 extra = short 1, sent → load 14; a smaller order = no action, extra 5; a new order covered by the extra; a new shop billed on the rider at once; stock login cannot). Browser: Murthy leaving → 1 bill, 30 packets, card "Left · rider to confirm".

## 1.43.8 — Badam milk dashboard of its own (released 10-Dec-2026)
- Client 10-Dec-2026: "Give dash board seperately for badam milk" (counted in bottles; started 8-Dec).
- New screen "Badam milk (Uttamam)" (BadamDash): the day's bottles sold, sales, profit (sales − landing cost), collected (cash / UPI into Central Bank), bottles received from Uttamam, paid to Uttamam, bottles on hand at cost, still with shops, owed to Uttamam (received at cost − paid); "Since <first Badam entry>" totals; stock per Badam product; Badam dues by shop (tap → the shop). Opened from a Dashboard card (today's figures, when a Badam product exists) and More → "Badam milk (Uttamam) dashboard".
- Bank → out: an "Uttamam" chip (TRANSFER_TO) for paying Uttamam for Badam milk; not a GCMMF payment.
- Client 10-Dec-2026: "Only me, prasad, raghu only see this": settings 'badam_viewers' ([{id, name}]; none = admins only), db.canSeeBadam / setBadamViewers (admin); the Dashboard card, the More button and the screen follow it; the owner picks the logins on the screen ("Who can see this", never removing themself). Live data: Srinivasa varma (1), Mallina prasad (4), Bhaskara raju (9) (scratchpad badamview.mjs).
- db.badamDash(day). Tests: db-check (viewers: admins by default, chosen ops yes, other ops / admin no, ops cannot set; received / sold / cost / profit / UPI / shop due / on hand / owed, paying Uttamam, not GCMMF).

## 1.43.7 — Tonight's GCMMF bill and unsold stock value on the Dashboard; GCMMF check waits for tonight's bill (released 10-Dec-2026)
- Client 10-Dec-2026: "Keep today's bill amount in dash board with unsold stock value also." Dashboard tiles: "GCMMF bill tonight" (db.billTonight: the uploaded bill(s) for the next day's supply, else ≈ the next day's indent × landing price, amber; sub: for DD-MM supply, this morning's bill); "Unsold stock value" (stock point sellable packets × landing price, stockPointBoard.value).
- Client 10-Dec-2026: "Why my realised profit is in negative": 10-Dec realised −₹88,722 = book ₹3,667 − stock ₹1,376 − GCMMF ₹91,013. The typed 10-Dec GCMMF figure (22:06 Available ₹14,585.09) already has tonight's order off; the bill reaches the app next morning. dayTally: money.billPending (next day has an indent, no bill) → diff.gcmmf null (the check waits, note on the Day tally); the checker's GCMMF check says "waits for tonight's bill". 10-Dec realised then ₹2,290.87.
- Live estimate check: indents × landing price vs actual bills 7-Dec ₹1,15,017 vs ₹1,15,009, 8-Dec ₹1,07,154 vs ₹1,09,799; 11-Dec indent ≈ ₹74,111 (Curd 450 g changed to 14 crates in the app) vs GCMMF's Open Order ₹91,013.03.
- Tests: db-check (estimate = indent × cost, bills = gcmmfBilledOn, billPending → no GCMMF diff).

## 1.43.6 — Adjustments (own money put in) on the Dashboard, per person (released 10-Dec-2026)
- Client 10-Dec-2026: "Show in dashboard if any adjustments done by me or Bhaskara raju." The two owner logins are Srinivasa varma and Bhaskara raju (admin).
- Dashboard (admin, partner, checker): card "Adjustments (own money put in)": total per person (entries with no name show as "Not named"), total put in, what was put in on the day, the latest 6 entries (date · who · note · amount). Tap → Business as on date with the list open.
- The list (was "Partners' top-ups", now "Own money put in"): "Who put it in" chips = the logged-in name + the owner/partner logins (from /users) + names used before; a blank name is saved as whoever is logged in; tap an entry to set who put it in (db.setTopupPartner, admin only), long-press deletes as before.
- db.adjustments(day), db.setTopupPartner, db.editorName. Tests: db-check (per person, blank = who entered, the day only, named later, ops refused).
- Live data: the 9-Dec ₹15,000 top-up named Srinivasa varma (scratchpad name15000.mjs). The older ₹25,748, ₹4,174 and ₹44,000 have no name: the client names them by tapping.

## 1.43.5 — Named retail customers at the Uttamam counter (released 10-Dec-2026)
- Client 10-Dec-2026: "Retail customer names to be inserted for sale in retail shop so that if any dues for a specific person can be added or keep others as walk-in."
- Uttamam stock point sale → Change → **New customer** (name, phone optional): db.addRetailCustomer makes a customer with no route (served at the counter), area "Retail customer", no credit limit; same name twice is refused. Their dues show in Retailers like a shop's; they are listed right after the walk-in.
- Walk-in ("Uttamam counter sale", db.isWalkIn) stays the default and is paid in full: no Credit chip, a part payment is refused (app and db.stockPointSale), with a hint to pick / add the customer's name for a due.
- Client 10-Dec-2026: "Retailers should not be added with retail customers (counter sale)." db.isRetailCustomer (area "Retail customer", or the walk-in counter): Retailers has two tabs, **Shops** and **Counter customers** (Add, areas and No location only on Shops); the stock point sale's "Who is buying?" has **Counter customers** (default) / **Van shops**; New bill's shop picker and Shop locations leave counter customers out.
- Server: the stock point login may push a NEW retailers row only (forced route '', credit limit 0, opening due 0, no location); changing an existing shop is refused.
- Tests: db-check (walk-in paid in full, new customer, due on the customer, duplicate name, delivery refused), sync-check (stock login: new customer saved with no route / limit, existing shop refused).

## 1.43.4 — Paneer 15 and 45 cartons counted as one (released 10-Dec-2026)
- Client 9-Dec-2026 on the realised profit (₹7,189 = book ₹4,190 + shelf count ₹3,000): the count showed paneer 15×200 +14 and 45×200 −17 (same packet counted under the other carton). "Yes, count both paneer as one."
- logic.countKey(name): fresh paneer …x200 g → 'paneer 200 g' (one count group).
- Morning check and final shelf count: the cartons are one row "Amul Fresh Paneer 200 g (cartons of 15 + 45)", packets only, with stock / bill / opening / sales / saved counts added up.
- db.joinCounted (in saveShelfCount): the packets typed against any of them are the shelf total; each other carton keeps the app's stock (not below 0, not above the total), the first one takes the rest, so the difference is one line.
- Day tally: count lines of one group are netted into one ("Amul Fresh Paneer 200 g (15 + 45 cartons)"); 9-Dec shows paneer −3 (₹265) in place of +14 / −17.
- Tests: db-check (typed under one carton or both: the group total = the count; one tally line, −3).

## 1.43.3 — GCMMF bill counted the evening it is made (released 9-Dec-2026)
- Client 9-Dec-2026: "The GCMMF bill shown here is already paid yesterday. Today evening the bill will be generated and will be paid by night after keeping balances in the GCMMF account." And: "Available amount is today's balance in GCMMF with crates deposited yesterday night plus remaining amount in GCMMF yesterday night."
- db.gcmmfBilledOn(day) = the bills of the next supply day (purchasesOn(day + 1)): made that evening and paid that night, though scanned the next morning. Used by gcmmfBalanceLive, the day tally's expected GCMMF ("− GCMMF bill made tonight (next day's supply)") and the checker's GCMMF balance check. Live 9-Dec: ₹35,173.12 opening + ₹10,531 paid = ₹45,704.12 (the ₹1,09,799 of bills scanned this morning were paid last night). Tonight's bill shows once it is scanned tomorrow morning.
- Dashboard: a GCMMF balance below 0 reads "₹… still to pay for bills"; the tile shows "opening ₹… + paid ₹… − bills ₹…".
- Tests: db-check (a bill scanned the next morning comes off the evening before).

## 1.43.2 — Live bank and GCMMF balances on the dashboard (released 9-Dec-2026)
- Client 9-Dec-2026: "Bank balance in dashboard should be dynamic: as cash is deposited in the bank by users it should increase or decrease. GCMMF balances also."
- Live data showed why it stayed still: no per-bank figure had ever been typed (the last typed bank total was ₹0 on 7-Dec), and bankBalancesAsOf only moved banks that had their own typed figure; GCMMF showed the 7-Dec typed ₹22,189 as it was.
- bankBalancesAsOf: with no per-bank figure at all, the last typed bank total is BOI's (the collection account) and every other bank starts at 0 that day; then deposits in (cash or UPI) and payments out since move each bank (fromTotal flag). Live on 9-Dec: BOI ₹53,706 (₹0 typed + movement since 8-Dec).
- db.gcmmfBalanceLive(day): last typed GCMMF balance + paid to GCMMF since − GCMMF bills since. Dashboard tile shows it with "typed dd-mm ₹… + paid ₹… − bills ₹…"; My money and the checker's present-money line use it. Live on 9-Dec: ₹22,189 + ₹1,09,655 − ₹1,15,009 = ₹16,835.
- Client 9-Dec-2026 on Collections vs bank: "It might be cash or UPI. It is a deposit." So a "Collection → bank" entry is money reaching the bank, cash or UPI, and UPI is no longer added to the banks on its own (it was counted twice when the UPI was also typed as a deposit). Banks move only by deposits in and payments out.
  - Collections vs bank / checker: "Collected (cash + UPI) vs deposited in bank", so the gap is what is collected and not yet in the bank (all modes).
  - Day tally: expected bank = yesterday + deposited − sent out − bank expenses; expected cash takes off only the cash part of the deposit (deposited − that day's UPI/other).
  - Cash with people: a Collections deposit first covers that day's UPI, and only the rest is taken off whoever held the cash.
- Client 9-Dec-2026: "Bank out transfer to GCMMF or expenses or for anything to be recorded." Bank → out now offers GCMMF, HDFC, Expense and Other (any account / person / purpose, typed).
  - Expense: pick the type (Diesel, Salary, … or Any other with a name); saved as an expense paid from BOI / Central Bank, so it counts in the day's expenses and profit, comes off that bank's live balance, and shows under Bank → out ("Expenses from …", total out of the banks). Expenses screen: Paid from = Cash / BOI / Central Bank (older 'Bank' entries count as BOI).
  - Client on GCMMF: "bill amount is debited after we deposit in BOI and transfer to GCMMF; present balance has already been given along with crates" → the live GCMMF figure is the 9-Dec Credit Info balance + transfers to GCMMF − GCMMF bills, as built.
- The live figures are only as right as the last typed ones: type each bank and the GCMMF balance once at Close the day.
- Tests: db-check (the typed total is BOI's, a deposit adds and a payment out takes off, GCMMF = typed + paid − bills; a UPI payment alone moves no bank, a deposit covering the day's UPI leaves cash with people as it was).

## 9-Dec-2026 — GCMMF balance and crates typed from Credit Info (live data)
- From the client's GCMMF Credit Info screenshots, GCMMF balance = Spl. Liability − Receivables (crate value is counted apart as crates × rate): 8-Dec ₹84,777.12 (1,23,507 − 38,729.88), 254 crates; 9-Dec 12:28 ₹75,074.12 (1,23,507 − 48,432.88), 266 crates. Written as gcmmf rows (bank / cash left empty). Script: scratchpad gcm9.mjs.
- Corrected the same day (client: "Held at GCMMF: Available amount ₹35,173.12 + crates 266 × ₹150 = ₹39,900 → ₹75,073.12"): the GCMMF money balance is the Available amount, crates counted apart (else the crates were counted twice). 9-Dec balance ₹35,173.12; 8-Dec ₹46,677.12 (₹84,777.12 − 254 × 150). Script: scratchpad gcm9b.mjs.
- Client 9-Dec "start these figures from today morning along with bank balances; today's deposit in BOI is the starting balance already given by the user": written as the end of 8-Dec (= 9-Dec opening): GCMMF Available ₹35,173.12, 266 crates, BOI ₹10,678 (Shyam prasad's 8-Dec 21:33 entry), Central Bank ₹0 (days 'banks 2026-12-08' + gcmmf bank total); 9-Dec's own GCMMF row cleared so it runs live. Scripts: scratchpad gcm9c.mjs, gcm9d.mjs, bank9.mjs.
- 9-Dec 14:30: found the server had moved to the NEW database before 05:19 IST on 9-Dec (MOVE_TO_URL on restart); every live-data write made on 9-Dec (paneer, shop rates, GCMMF, banks) had gone to the old one. Copied to the live one: the 89 shop-rate rows (55 rates, as the client's list), GCMMF 8-Dec opening ₹35,173.12 / 266 crates, banks 8-Dec BOI ₹0, Central Bank ₹0 (client: today's BOI deposit, ₹10,531, is the balance; it went to GCMMF at 13:26). Not copied, waiting on the client: paneer merge / ₹92.62 bills and payments (the team set both paneer cartons to ₹94.20 on the live one today). Scratchpad db_url now = the live one (old kept as db_url_old). Script: scratchpad replay.mjs.
- Client 9-Dec: "Paneer is 94.20, reprice today's bills too." Paneer stays two products (15 and 45 cartons) at ₹94.20 as the team set them; my ₹92.62 merge and the past-bill raise are dropped (never reached the live data). Each shop's own paneer rate now also covers the 45 carton (7 rates). All 52 bills of 9-Dec repriced to the shop's own rate, else the list price: 51 lines, +₹54.20 / −₹263.28 (mostly Taaza 28.55 → 28.25, Gold 34.45 → 34.25, curd 32 → 30.66 for shops not on the client's list; paneer 89.20 → 94.20 / 95). Script: scratchpad reprice9.mjs.
- Client 9-Dec: "Delete the duplicate 10,678 deposit": Shyam prasad's 8-Dec 21:33 ₹10,678 Collection → BOI entry deleted (Mallina prasad's 20:21 one kept). Script: scratchpad deldup.mjs.
- Client 9-Dec: "Clear the 7 Dec figure": GCMMF balance of 7-Dec (₹22,189, not the Available amount) set empty; 8-Dec realised profit then ₹4,835.70 (book ₹4,606.78 + stock ₹228.92). Script: scratchpad gcm7.mjs.
- 10-Dec 09:55 Credit Info (client: "update GCMMF balance as on date"): Available ₹26,189.12 (1,23,507 − receivables 58,617.88 − crates 38,700), 258 crates → written as the end of 9-Dec (= 10-Dec opening), replacing the ₹24,642.12 typed at Close the day. Check: ₹35,173.12 + paid ₹1,01,785 − bill ₹1,01,438 + 8 crates back (266 → 258, ₹1,200 less held in crates) = ₹36,720.12; GCMMF shows exactly ₹10,531 less = the 9-Dec 13:26 BOI → GCMMF transfer, not credited by GCMMF (asked the client). Script: scratchpad gcm10.mjs.
- Client 10-Dec: "10,531 was the amount given by me for covering amount shortage" → "Yes, record 10,531 as my money": deleted the 9-Dec Collection → BOI deposits ₹10,000 + ₹531 (Shyam prasad) and the 13:26 BOI → GCMMF ₹10,531 (Srinivasa varma); added a top-up ₹10,531 on 9-Dec ("Own money: covered GCMMF shortage"). 9-Dec GCMMF then: ₹35,173.12 + ₹91,254 − ₹1,01,438 = ₹24,989.12 expected vs ₹26,189.12 on GCMMF's screen: +₹1,200 = 8 crates back (266 → 258). Script: scratchpad own10531.mjs.
- Client 10-Dec: "15000 is the amount I have adjusted yesterday": the 21:59 9-Dec Collection → BOI ₹15,000 (Srinivasa varma) deleted; the 22:00 BOI → GCMMF ₹15,000 kept (GCMMF's figure needs it) but its from changed to 'Own money' (off BOI and off Collections vs bank, still counted as paid to GCMMF); top-up ₹15,000 on 9-Dec. Then 9-Dec: GCMMF still +₹1,200 (crates), deposited ₹76,254 vs collected ₹86,737.15 → ₹10,483.15 not yet deposited; BOI ₹1 after Shyam's 10-Dec BOI → GCMMF ₹36,109. Script: scratchpad own15000.mjs.
- Client 10-Dec: "I wrongly assumed 10531 instead of 15000. Please check and redo the transaction": own10531.mjs undone (undo10531.mjs): the 10:53/10:54 Collection → BOI ₹10,000 + ₹531 and the 13:26 BOI → GCMMF ₹10,531 back as entered, the ₹10,531 top-up removed; the ₹15,000 own-money entry stays. 9-Dec then: deposited ₹86,785 vs collected ₹86,737.15 (−₹47.85, so the 10,531 was shop money); GCMMF expected ₹35,520.12 vs ₹26,189.12 on screen = −₹10,531 + ₹1,200 crates: asked the client whether the 10,531 payment was already inside the 12:28 Available ₹35,173.12.
- Client 10-Dec: the GCMMF milk order for 11-12-2026 ("It is tomorrows indent"), in crates, saved as the indent of delivery day 2026-12-11 in packets (crates × per crate), by Srinivasa varma; "Curd 140g" taken as Masti Dahi Pouch 90x120 gm. Script: scratchpad indent11.mjs.
- Client 10-Dec 22:06 Credit Info: Available ₹14,585.09, Open Order ₹91,013.03 (tonight's bill for 11-Dec), Receivables ₹20,792.12-, Spl. Liability ₹1,23,507-, 258 crates. Saved as the GCMMF figure at the end of 10-Dec (gcm10b.mjs). Check: ₹26,189.12 + paid 10-Dec ₹36,109 + ₹43,300 − ₹91,013.03 = ₹14,585.09 exactly. So Available = 1,23,507 + money held at GCMMF (− receivables) − open order − crates ₹38,700.
- Client 10-Dec: "Yes, 10,531 was paid before 12:28": GCMMF at the end of 8-Dec set to ₹35,173.12 − ₹10,531 = ₹24,642.12 (gcm8b.mjs). 9-Dec then: ₹24,642.12 + paid ₹1,01,785 − bill ₹1,01,438 = ₹24,989.12 vs ₹26,189.12 = +₹1,200 (8 crates back, Available nets crate value); deposited ₹86,785 vs collected ₹86,737.15. 10-Dec: deposited ₹94,410 vs collected ₹94,409.90; GCMMF −₹91,013.03 until tonight's bill is uploaded; BOI ₹15,001.
- Client 10-Dec: "Where is uttamam badam" (no Badam milk product had ever been added, old or new database) → "Badam milk 200 ml, buy 18, sell 20, MRP 25": product "Uttamam Badam Milk 200 ml" (id 999000000101, category 'Badam milk', unit 200 ml, cost ₹18, price ₹20, MRP ₹25, per crate 1, stock 0). Script: scratchpad badam.mjs.
- Checks then: 9-Dec is ₹9,703 less than 8-Dec + paid − bills (receivables went up ₹9,703 with no GCMMF bill or payment in the app yet: likely today's bill, not scanned yet). 8-Dec does not follow from the 7-Dec ₹22,189, which was probably typed from another line of the GCMMF screen.

Live data 17-Dec-2026: Nagamani's bill 3000006475 (delivered 08:04, Guru Murthy) corrected to what she got, as an admin correction
(order_items qty Taaza 500 ml 10→8, Masti Dahi 120 g 10→20, Masti Curd 450 g 10→5; total 918.30 → 786.20), logged in edits
999000000201 under Srinivasa varma, with desk_history. Her order had been modified at 09:14, after delivery, which does not change a bill.

## 1.45.0 — Balances: expected vs statement; BOI and Central Bank apart (released 18-Dec-2026)
Client 17-Dec-2026: "keep bank balance and GCMMF balances as expected because some entries might happen in GCMMF balance and bank
balance without our knowledge which we need to record and correct the balances along with the original balances. Keep BOI and Central
Bank bank balances separate in dashboard." (Dairy has no WD code of its own yet: dairy stock comes on the milk WD code 1034045 or from
other distributors, so ONE GCMMF account; a dairy WD code may start later.)
- db `balanceBook(day)` per account BOI / Central Bank / GCMMF: expected = start statement (settings `book_from <acct>`, else the first
  statement typed) + entries since (banks: deposits in − transfers out − expenses; GCMMF: + paid − bills ± (crates held at start − held
  now) × deposit) + differences recorded; statement = last typed (banks rows / gcmmf.balance, unchanged stores); diff = statement −
  expected on the statement's date. On live data, from the 8-Dec statement, GCMMF expected matches 9, 10 and 11-Dec to the rupee
  (crates counted); 17-Dec expected −45,713.88.
- Differences: days rows `adj <date> <id>` {acct, amount ±, reason, note} (`addBookAdjustment`, `deleteBookAdjustment`, ops; day open).
  Reasons: Bank charges, Interest, GCMMF debit note, GCMMF credit note, Crate credit, Entry missed in app, Other.
- New screen Balances (More, and the dashboard tiles): each account's expected, statement, difference, how expected is made, type the
  statement for the work day, "Start expected again from this statement", record / delete differences.
- Dashboard: separate tiles "BOI balance (expected)", "Central Bank balance (expected)", "GCMMF balance (expected)" with the statement
  and "differs ±₹x: record it" / "matches ✓".
- Bill reader: "Crate Account 6000004" is GCMMF's crate account NUMBER; a crate figure ≥ 100000 is not taken as crates
  (1166105210 / 1166105315 had crates sent 6000004).
- Found on the bill PDFs: both milk ("Route Fresh Product") and dairy ("Route GC07:…") bills are customer UTTAMAM INFRA (1034045);
  dairy bills print "Customer Closing Balance" 87,391.88 (16-Dec), milk bills 0.00.
- Tests: db-check balance block (expected, statement difference, record / delete, stock login refused).
- Realised profit tile (client 18-Dec-2026: "If I press realised profit tile it should give how I got that profit in a simple manner")
  opens the new screen ProfitHow: a numbered ladder in plain words from `dayTally(day, true).pl` — you sold → cost at GCMMF price →
  margin (%) → shop returns / damage → book profit → stock differences (by reason, packets and ₹) → money differences (cash, bank,
  GCMMF; "not checked" when not typed both days) → expenses (by type) → realised profit; then the top 5 products by margin (and
  products sold at a loss), and "Full day tally ›". Live 17-Dec: sold 1,24,904.38 − cost 1,20,169.27 = 4,735.11 − returns 33.70 =
  book 4,701.41 − stock 857.46 (short from GCMMF −2,382.12, extra from GCMMF +2,385.36, not traceable −1,355.23, extra +494.53)
  − expenses 0 = realised 3,843.95.

## 1.46.0 — Riders who load at the GCMMF godown (Ajay); typed loads (released 18-Dec-2026)
Client 17/18-Dec-2026: "Ajay comes from the GCMMF godown directly to customers with the modified data sent by ops. The option to load
and count with Deepika is not happening practically." Live data showed Deepika gave Ajay a load only twice since 7-Dec, and her
morning check could not match the bill (Ajay's 1,300–2,000 packets are on the same GCMMF bill but never reach her shelf).
- Setting `gcmmf_direct` (rider ids, ops): Load riders → open the rider's card → "Loads at the GCMMF godown? Tap if yes".
  db `directRiders`, `isDirectRider`, `setDirectRider`; `loadPlan` / `riderBoard` / `loadChecks` / `riderLoad` carry `direct`.
- Ops still taps "<rider> is leaving: make bills & give load" BEFORE the rider loads, so the phone shows the bills to load.
- The rider's My load: "Count the load at the GCMMF godown", buttons "GCMMF loaded all as on the bills ✓" / "GCMMF loaded a different
  quantity"; the differences show on ops' Load riders card as "x on the bills, y loaded by GCMMF (short / extra n)".
- Stock point: "Load to riders" shows the godown rider with "nothing to give from here" (no Give button) and step 1b is done without it.
- Morning check: `directLoads(day)` = the godown riders' packets per product (their count on My load, even if the bills changed after,
  else the load ops saved, else bills + unbilled orders). The GCMMF bill column shows "−n van · m here"; Deepika types only what reached
  the shelf; received = shelf + van, compared with the bill; the stock saved still holds the van's packets (its bills take them out).
  A blue box lists each godown rider's packets and where the number came from (count / load / bills / orders).
- Unchanged: unsold packets from the godown van come back to the stock point (vans back, final count); one GCMMF bill for everything.
- Live check (harness, Ajay = id 5 switched on in a local copy only): 16-Dec 1,977, 17-Dec 2,143, 18-Dec 1,761 packets off the shelf
  (Ajay's counts on My load).
- Tests: db-check godown block (ops only, from orders → load → rider's count with 2 short, switched off).
- Typed loads (client 18-Dec-2026: "Make loading of packets manual by typing in Deepika user, ops and admin"; confirmed: "Ops types
  Ajay's load, keep rider check, only show shortage"). Load to riders now opens with EMPTY crates + packets boxes, the bill (or order)
  quantity beside each product only as a guide; every product on the bills must be typed (0 allowed). db `typeLoad(day, uid, rider,
  lines)` checks that, saves the load with `typed: true` (loadGiven().typed; old rows count as typed), packets over the bills = extra on
  the van, returns short / extra. A godown rider's load: ops / admin only ("ops types that load"). Ops' "is leaving" button now only
  makes the bills (its load row is `typed: false`, "Bills made · load not typed") and offers "Type the load now"; the card has
  "Type <rider>'s load ›" / "Load typed by X · change ›". Short of the bills: card red "Loaded short" with the products; bills NOT
  changed. Rider check on My load unchanged (it checks the typed numbers). Morning check uses a godown rider's typed load (unless the
  rider's own check came after it). Stock point step 1b done = every stock-point rider typed.

## 1.46.1 — Load to riders follows the orders; bill differences flagged; packets returned from a van (released 18-Dec-2026)
Client 18-Dec-2026: "Load to riders is as per orders not as per bill". Live 18-Dec: Ganesh's two shops' orders were cut after their
bills (Amul Gold 113 → 100, Taaza 153 → 149) but Load to riders still showed the bill numbers.
- `loadPlan(day).expected` (the guide on Load to riders, the typed-load check, godown riders' morning figure, the extra on the van) now
  counts a billed shop whose order changed after its bill (not delivered) at its ORDER (`orderMinusBill`), only for shops billed on
  that rider; `riderBoard` no longer adds that itself (it read `expected`), so ops' card is not counted twice.
- Load to riders wording: "order N" beside each product, "Short of the orders", "Everything as ordered ✓"; the godown rider's My load
  says "as listed".
- Live check (harness): all three riders' lists now equal the orders (Ganesh 538, Guru Murthy 643, Ajay 1,837).
- Tests: db-check (a hand-made bill of 7 against an order of 4: the list counts 4; the 1.38.1 block's orders made to match its bills).
- Flags + returns (client 18-Dec-2026: "Flag the differences in the loading to riders and also add return of the packets"):
  - `riderBoard(day)[i].billDiffs` = open bills of the rider's routes that differ from the orders (shop, product, bill, order); shown in
    amber on Load to riders (stock point: "tell ops") and on ops' Load riders card with "Correct these bills to the orders"
    (`fixRiderBills(day, uid)`, ops: smaller first, stock back, then bigger, like matchBills but for that rider's routes).
  - "On the van more than ordered" (onVanExtra) shown on both screens with "Packets returned from the van ›": type what came back;
    `returnFromVan(day, uid, rider, [{key, qty}])` (stock point / ops / admin) takes them off the load (and its extra), keeps
    `returned: [{key, name, unit, qty, at, by}]` on the load row (kept when the load is typed again / a shortfall sent), the rider checks
    the new load, vans back expects that many less (returns after the rider's check are taken off what the rider took). No stock moves.
  - Live 18-Dec (local copy): Ganesh flagged "Falloda: Amul Gold bill 13, order 0; Taaza bill 4, order 0" (correcting removes that
    bill); more on Ganesh's van than ordered: Gold 4, Masti Curd 450 g 1, Taaza 180 ml 1; Guru Murthy: Masti Curd 450 g 18, Dahi 120 g
    19. Vee mart (route Endada, no rider) also has Butter 24 billed with no order: not on any rider's card.
  - Tests: db-check (flag, stock login cannot correct, corrected to 4; order cut → 3 more on the van → returned 3, delivery login
    refused, more than on the load refused, stock unchanged).

## 1.46.2 — View the original GCMMF bill (released 18-Dec-2026)
Client 18-Dec-2026 (checking the GCMMF balance against the portal): "First show the scanned bill in view to see the original bill".
- Server `GET /bills/:id/file` → {name, pdf (base64)} from desk_bills (admin / ops, and a login allowed to upload bills; riders 403;
  gone → 404). check-auth covers it.
- GCMMF bills screen: "View original bill" on every uploaded bill (read, reading or failed). Phone: saved to the cache and opened in the
  phone's PDF viewer (else the share sheet); website: a tab opened at the tap (`pdfTab`, so the browser does not block it) shows the
  PDF (`openPdf` in files.ts; no tab → a download).
- Browser check (local server, live bill 80's PDF): the tab gets the 0.5 MB PDF; no page errors.
- Crate figures read right from every bill (client: "crates credited can be solved with consecutive bills"): `crateSense` in
  parse.mjs, run on every read and on the crate re-read. Crates sent = the CRT lines (true on every bill read right so far); a sent
  figure ≥150 that differs with no whole closing is the closing shifted one box (1166105755: 370); a closing with a fraction (a KG
  weight, 1167156155: 347.706) or ≥100000 (Crate Account 6000004) is dropped; a bill with no CRT lines (dairy cartons) carries no
  closing. Replayed over all 46 stored invoices: every change matches the figures read off the PDFs by hand. Not caught: a wrong
  whole closing (1166105210 read 10, printed 331 — fixed by hand). The AI prompts say both are whole crates, never the account
  number or a weight.
- `fixBillYear`: a bill date more than 120 days from the upload takes the year closest to it (1167156452 was read 17-12-2025).
  Live data: that purchase fixed to 2026-12-17 with crates sent 28 (its 28 CRT lines).

## 1.46.3 — Day's money check only against yesterday's figure (released 19-Dec-2026)
Client 19-Dec-2026: "Why profit is showing abnormal" (19-Dec realised ₹76,531 on ₹436 of sales).
- Cause 1 (fixed): the day tally checked cash / bank / GCMMF against the last figure typed on ANY earlier day plus only this day's
  entries. GCMMF was last typed 11-Dec (₹15,258.12); 19-Dec's ₹26,685.12 made a +₹11,427 "difference" that ignored every payment and
  bill of 12–18 Dec, and it went into realised profit. Now a day is checked only when the day before was typed (as the week / month
  tallies already did); otherwise the card says yesterday was not typed and the Balances screen checks across the days. The GCMMF
  expected also takes the crates credited and the reasons recorded on Balances (bookMoves), the same as the Balances screen.
  db-check covers it.
- Cause 2 (data, client to confirm): Ajay is a GCMMF-godown rider, no load was typed for him, so the app took his orders (1,809
  packets) as loaded at the godown; the morning check typed the FULL bill as received at the shelf, so each of his packets showed as
  "Extra from GCMMF" (+₹65,083).
- Live data: curd bill 1167156574 date 10-Dec → 18-Dec (misread; uploaded 19-Dec 04:41).
- Cause 2 traced and corrected (client: "correct the morning check and add the warning"): the godown flag for Ajay was switched on
  18-Dec 11:31; the morning checks of 17 and 18-Dec (before it) and 19-Dec (after it) all typed the full bill. 19-Dec 07:08: 13
  products typed with Ajay's packets (Extra from GCMMF = exactly his packets, 1,809). Live: those counts lowered by his packets (extra
  0, reason cleared); the 07:37 re-check (Gold 500 ml +24 / Taaza 500 ml −24 swap) kept, its counts less his packets (457 / 610).
  19-Dec realised ₹69,282 → ₹4,170 (book ₹4,056 + ₹114 stock); Gold 1 L stock 0, Taaza 500 ml −2. Scripts: scratchpad mcfix*.mjs.
- Morning check warning: a product typed at the whole bill or more while a godown rider took some of it is not saved. "These look like
  Ajay's packets…": Cancel, or "Take Ajay's packets off" (each such product's count less his packets, then check and Save again). If
  his packets really came to the stock point, ops switch off his godown flag first.
- Dashboard "Dairy stock" tile (client 19-Dec-2026: "add dairy stock tile to dashboard"): packaged dairy at the stock point at
  landing price (live: ₹41,217 — butter 100 g 261, butter 500 g 60, cheese block 30, Moti 24), with products and packets; tap → the
  unsold stock list filtered to dairy (UnsoldStock {group: 'dairy'}, titled "Dairy stock"). Browser check: tile and screen, no errors.

## 1.46.4 — Collection rounds (morning / evening) for Satish (released 19-Dec-2026)
Client 19-Dec-2026: "For collection give the new user satish morning route, evening route for collection. Give chance to ops and
admin to allot the shops".
- Settings 'collect:<user id>' = {name, am: [shop ids], pm: [shop ids]} (visit order = order added). db: collectRoute(s),
  setCollectRoute (ops / admin), collectList (each shop's due, old / today split, paid that day and by whom), collectedBy,
  collectSlotNow (morning till 2 pm), hasCollectRound.
- More → "Collection routes" (ops / admin): pick the collector (delivery logins), Morning / Evening, tick shops (search, "In this
  round" filter, a shop in another round shows which), Save / Undo, "See the round".
- The collector's Home: "My collection · morning/evening" card (shops still owing, to collect, paid today) → Collection screen:
  the round in order with dues; tap a shop → its page with the payment box open. Payments are stamped with the collector's name.
- A delivery login WITH a collection round sees amounts (other riders still see "₹ —"): logic.setMoneyHidden takes a check.
- Server: ops may now save the settings collect:<id>, gcmmf_direct and book_from <acct>. Before, every settings write from an ops
  phone was rejected, so ops could not really switch a GCMMF-godown rider or start the expected balance again (Ajay's flag was set
  directly). check-auth covers it (no other setting for ops; none for a delivery login).
- db-check: rounds, order, no repeats, collector cannot allot, due / paid, amounts shown to a collector only. Browser: ops allots
  3 morning + 1 evening shop for a delivery login; that login's Home card, round (₹4,175 to collect) and shop page; no errors.

## 1.46.5 — PhonePe shops list (released 19-Dec-2026)
Client 19-Dec-2026: "Othera are in Phone pay route" (the shops in no collection round pay by PhonePe themselves) → "Yes, build the
PhonePe list".
- Kept as collection "round" 0 (settings 'collect:0', its morning list): ops may save it like any collect:<n> (no server change);
  1.46.4 phones ignore it (collectRoutes takes users > 0). db: PHONEPE, phonepeShops / setPhonepeShops (ops), phonepeList(day):
  each shop's due (old / today), paid today, last payment (when, amount, mode), days since, last bill; late = owes ≥ ₹1 and no
  payment for PHONEPE_LATE (3) days or never; late first, then owing (longest unpaid first), then the rest.
- Collection routes: "PhonePe" after the collectors (one list, no morning / evening), "See the PhonePe list". More → "PhonePe shops
  (who has stopped paying)": owed, paid today, "N owe ₹x and have not paid for 3 days or more: call them", each shop with a red mark
  when late; tap → the shop. db-check covers it; browser: 3 shops ticked, list shown, no errors.
- Live: the list = the 30 shops with a route in no round (₹95,140 owed; 5 late, ₹33,183: H.SAI PRIYA never paid, Falloda 6 days,
  Greenland Hostel 4, Raj Kumar 3, New Shop 3).
- Found: every payment of 12–19 Dec is entered as Cash (one Bank) — these shops' by Mallina prasad (125, ₹4,50,299). Asked the
  client whether PhonePe payments are being saved as Cash (Cash in hand and the bank check would then be off).
- Live data (client: "Yes, correct them to UPI"): the PhonePe-list shops' payments entered as Cash since 12-Dec → UPI: 128 payments,
  ₹4,59,416.56, all by Mallina prasad (desk_history keeps the old rows; amounts, dates, by_name unchanged). Cash with people unchanged
  (₹7,450: the Collection deposits already took UPI first). Script: scratchpad toupi.mjs.
- Live data (client 19-Dec: "Correct Falloda's bill to the order"): Falloda's 18-Dec order was nil; bill 3000006919 (Gold 13 / Taaza 4,
  ₹558.25, made 09:00, never marked delivered) cancelled with its two lines (desk_history keeps them). Falloda due ₹2,417.90 → ₹1,859.65.

## 1.46.6 — Pending dues: milk vs dairy (released 20-Dec-2026)
Client 19-Dec: "Give differentiate between pending dairy and milk".
- Dues → "Milk / dairy" tab: milk pending and dairy pending tiles, then each shop with its milk and dairy parts (dairy owers first;
  "Owing for dairy" filter). db.duesMilkDairy(day): dues at the end of the day; payments are not marked milk or dairy, so they clear the
  oldest bills first and what is owed is the newest bills, each split by its lines (groupOf: "Dairy · " = dairy; milk, curd, buttermilk,
  paneer = milk); a previous due or anything not covered by bills is milk. A delivery login sees only its shops.
- Live 19-Dec: ₹97,369.98 owed = milk ₹70,867.34 + dairy ₹26,502.64 (H.SAI PRIYA ₹24,447, Vee mart ₹1,451.04, Suvidha SKML ₹604.60).
- db-check: the newest bill covers what is owed; a previous due is milk.

## 1.46.7 — Book profit on stock landed (released 20-Dec-2026)
Client 20-Dec: "Profit to be booked should be when stock taken itself" → "book profit once it is landed in stock after scan, un sold
stock will be seen in realised profit".
- db.landedBook(from, to): stock received ('recv' moves: scanned GCMMF / dairy bills, Badam bottles, stock added in Products) at list
  price less landing price (products' current price / cost; no landing price = left out, shown). Per product: in vs billed (less
  packets returned to stock) → margin on stock not sold (or earlier stock sold).
- dayTally pl: book = landed book; sold = profit on the bills (old book); unsold (− margin of packets not billed); rates = sold − book +
  unsold (shop rates, returns, damage vs list price). realised = book + unsold + rates + stock + money − expenses = unchanged.
  Week / month sum them; the period's "net profit" (vs money position, stock at cost) stays on the bills.
- Day tally 5 "Book profit (on stock landed)" with the bills' profit below; 6 realised: book → unsold stock (top products) → shop rates →
  stock → money → expenses. Realised-profit ladder (ProfitHow) the same. Dashboard tile "Book profit today" = landed.
- Live: 20-Dec book ₹3,956.58 (₹1,04,203 landed), unsold −₹1,252.98 (970 pkts not billed yet), rates +₹134.52 → realised ₹2,838.12;
  19-Dec realised ₹3,441.41 unchanged.

## 1.46.8 — Book profit tile shows how it is made (released 20-Dec-2026)
Client 20-Dec: "When tapped book profit today it is showing something different, show exactly how we have arrived. See with all the tiles also".
- Dashboard "Book profit today" opened the Day tally (headed by realised profit). Now it opens BookProfit: the bills scanned in that day
  (bill no., packets, amount), the packets at selling price − at landing price = book profit (with a note when the bills' total differs
  from the packets at the Products landing price), then every product: packets × (selling price − landing price) = profit; total = tile.
  db.landedBook returns lines, bills, packets.
- All tiles walked on a copy of the live data (20-Dec): realised ₹4,296.05 = ProfitHow; sales ₹1,03,728.44 = Reports Sales; collected
  ₹0 = Day book; pending old ₹97,369.98 / today ₹1,03,728.44 = Dues; BOI ₹6,941, Central Bank ₹0, GCMMF ₹50,998.12 = Balances (how
  expected is made); cash with people ₹7,450.45 = Cash in hand; typed cash ₹0 (07-12) = Close the day; unsold ₹45,784.52 = Unsold
  stock; dairy ₹40,631.84 = Dairy stock; crates 350 = GCMMF account. Only the book profit tile opened something else.

## 1.46.9 — Realised profit on money collected (released 20-Dec-2026)
Client 20-Dec: "Realised profit should be actuals" → (asked: collected / delivered / money position) "How you recommend" → collected.
- db.collectedProfit(from, to): per shop, payments clear the previous due first (no profit: before the app), then bills oldest first;
  each rupee brings its bill's profit ÷ amount (both after returns). Day's share = covered by payments up to the day's end − before it
  (refunds take it back; an advance brings nothing till a bill). Per-shop list.
- dayTally pl.collected / collectedPaid / collectedShops / uncollected (= collected − profit on the bills); realised = collected + stock
  + money − expenses. Ladder: book (landed) → unsold → shop rates = profit on the bills → not collected yet = profit on money collected
  → stock → money → expenses = realised. Day tally and week / month the same. Business "profit so far" still on the bills.
- Live: 15–19 Dec collected profit ₹3,922 / 4,410 / 4,232 / 3,996 / 5,011 (≈4–5% of money paid), realised ₹3,391 / 4,269 / 3,374 /
  3,304 / 4,397; 20-Dec ₹0 (nothing collected yet).

## 1.46.10 — "Book profit" renamed "Expected profit" (released 20-Dec-2026)
Client 20-Dec: "Rename book profit today as expected profit today". Dashboard tile "Expected profit today", its screen "How the
expected profit was made", and every "Book profit" label in the Day tally (day / week / month) and the realised-profit ladder. Code
names (pl.book, landedBook, BookProfit screen) unchanged.

## 1.46.11 — Bills from other suppliers (released 20-Dec-2026)
Client 20-Dec: "Stock might be taken from other than GCMMF also which will be sent to scan" → (asked) "Track what we owe".
- Bills: "GCMMF bill" / "Other supplier's bill" before scanning or picking the PDF. desk_bills.other; POST /bills {other}. The server
  reads another supplier's bill with the AI only (PROMPT_OTHER: SUPPLIER / BILL / ITEM lines) and parse.parseOther proves it (rows
  qty × rate = amount, rows + GST = total); bill no. kept as "<supplier>/<no>"; summary names the supplier, no crates.
- Add to stock (Receive) for another supplier: matched against all products; no indent check, no crates; the bill's wording never
  renames a product (no HSN / GST copied); landing price is still updated from the bill. Stored with the supplier's name.
- db.isGcmmfBill(supplier) ('' or "GCMMF…"): only GCMMF bills feed purchasesOn / gcmmfBilledOn / crates / indent / GCMMF bill tonight.
  Expected profit (landedBook) counts every bill's stock.
- db.suppliersOwed(at): per other supplier, bills − paid (transfers out to its name) = owed, with bills and payments. Bank → out "Sent
  to" offers the suppliers' names (and in bank-message import). Suppliers screen (More → Other suppliers); Dashboard tile "Owed to other
  suppliers" (only once one exists). Owed comes off the money in the business: dayPosition (Close the day, Day tally), businessAsOf
  (Business as on date), My money.
- Bills screen title "Bills (purchase)". check.mjs: parseOther; db-check: other bill → stock + profit, GCMMF untouched, owed, paid.

## 1.46.12 — Other suppliers' bills: pieces are packets, one bill received once (released 21-Dec-2026)
Client 21-Dec: "Why 1152 is showing in app wrt amul fresh cream" → "1152 is wrongly read". Metro bill TORD10426906587 (24 × Amul
Fresh Cream 1 L, ₹5,700.13) was read as 24 × pack of 24 = 576 packets at ₹9.90 and received twice (once as Reliance, once as Metro):
1,152 in stock, Deepika counted 24 and wrote off 1,128. Live data fixed 21-Dec (creamfix.mjs: Reliance copy deleted, Metro bill
24 packets, cost ₹237.51, count write-off 0). Deepika re-scanned it 21-Dec 07:05 (desk_bills 92): 576 again, not to be received.
- parse.parseOther: a pack size (units_per_case) is kept only when the bill counts in cases / boxes / crates (CASES); pieces, a blank
  unit, or a rate close to the MRP mean one packet each. PROMPT_OTHER says the same and "never multiply the quantity yourself".
- db.receiveBill: another supplier's bill number already received under any supplier name is refused ("already in stock"); a short
  number (< 6 characters) must also have the same total. check.mjs: PCS / blank unit / rate≈MRP → 1, a real box stays; db-check: re-receive refused.

## 1.46.13 (139) — 22 Dec 2026
- New backend https://distributor-desk-2maq.onrender.com on Singapore Free, same active Postgres database. Keep the old migration variables unset. Old endpoint distributor-desk-cloud was suspended for usage. Do not rely on it.
- Install the signed APK over 1.46.12 once per device. Never clear data or uninstall for the switch. Check login, pending sync and More > Check for updates after installation.
- Includes confirmed deliveries during payment collection, advance recognition at billing and separate profit allocation. npm test and tsc --noEmit passed on Windows.
- Cloud builds: push the version bump in app.json (version and increasing android.versionCode) to private main or run Android workflow manually on main. GitHub Actions builds ARM64 and signs on a separate runner. Download Distributor-Desk-signed from the successful run. Never upload the unsigned artifact. No local keystore needed for cloud builds.
- Publishing is separate. Only signed APKs belong in vetukurishivavarma-eng/distributor-desk-releases (public). Never push source there. The update server accepts signed builds through the authenticated admin upload.
- RELEASED 22 Dec. Signed by the cloud workflow at https://github.com/vetukurishivavarma-eng/distributor-desk/actions/runs/50928170804 (ee27b21). App ID com.distributordesk.app, same certificate as 1.46.12. Verified the new URL in the compiled bundle. Both authenticated /app/apk and the anonymous GitHub download matched SHA-256 d341c8a5c68437dcccee6e792d5a1d0c3410b72d293ef9b98c6bffb4cc573635 (32246359 bytes). Feed /app/latest reports 139. No physical phone installation tested.
- Direct link https://github.com/vetukurishivavarma-eng/distributor-desk-releases/releases/download/v1.46.13/Distributor-Desk-1.46.13.apk
- Later Codex Cloud sessions can trigger a build with a main app.json bump or gh workflow run android.yml --ref main using authorized GitHub access. Workflow dispatch on main produces the signed artifact. Publishing credentials are separate from signing. The local Windows build was superseded by the verified cloud build.

## Server: a misread GCMMF bill quantity is repaired from amount / rate (26 Dec 2026, server only)
Client: a scanned GCMMF bill's Gold 12x1 L line (faint figure) was read with the wrong crate count, so stock showed far too many crates.
- parse.parseRows: a line whose qty × rate ≠ amount, where amount / rate is a whole number, takes that number as the quantity (rate and
  amount agree, so the quantity is the misread figure). The bill must still prove: lines = net, and cases = the printed "No. of Cases".
- check.mjs: a made-up nine-line bill with one line misread (75 for 35 crates) comes back as 35 and proves.

## 1.46.39 (165): collection at one look, the money trail (26 Dec 2026)
Client: shops pay cash, UPI to a person or UPI to BOI; cash passes through people before the bank. Show what was paid, who has it, what
reached the bank, and the gap, in one tap from the dashboard.
- Dashboard "Collection" (and Home step 6) opens `MoneyTrail`: shops paid (per way) - reached the bank - with people = gap; day by day;
  UPI to BOI with no bank entry; UPI with no account; bank entries with no sender (tap to say who).
- `payments.upi_to` = a person: that person holds it (cashLedger, and the server's own-cash limit) until a bank entry names them.
- A collection put in the bank now asks who sent it (`transfers.from_acct`: a person, or `SHOPS_UPI`). Unnamed ones work as before.

## 1.46.40 (166): tomorrow's orders and the GCMMF indent on one screen (26 Dec 2026)
Client: while typing tomorrow's order, show tomorrow's indent and let it be raised or cut as per the bill and the collection.
- `Requests` ("Orders and indent") has two tabs; the second is `IndentBody` (Indent.tsx). Home's indent step opens that tab.
- `indentPlan`: shops ordered, free stock (less today's orders still to bill), suggested whole crates. The indent stays what is typed;
  cutting it never changes an order, it shows the shortage and which shops ordered (ProductOrders).
- `NewOrder` for a coming day shows all orders against the indent, counting what is being typed. `indentMoney`: GCMMF + BOI + with people
  against the expected bill; dues apart; a warning while the money trail has a gap.
- `markIndentSent` / `indentSent`: a `days` row "indent sent <date>" when it is opened in WhatsApp, so a later change shows.

## 1.46.41 (167): mark how each shop paid, shop by shop, from 1 December (26 Dec 2026)
Client: "I need to update from 1st to till date", "mark all the entries". `MarkPayments` (More, and Collection → Choose the account):
one tap marks all of a shop's UPI payments with no account; open the shop to change any single payment (cash too).
`markPayments` checks every payment first, then saves all in one transaction (`changed()` must stay outside a transaction).
Also in 167: the WhatsApp indent is in GCMMF's milk order form (`indentText`): AMD name, retailer no. (Business details, `amd_name` /
`amd_no`), then product name as in the app and the crates. No product codes, no total.
Also in 167: a shop can pay by "UPI to other ›" = any app user (`PayChips`, one component for every payment form: shop page, counter sale,
corrections, Cash in hand, How each shop paid). That person then holds the money until a bank entry names them. Each shop shows its totals by way.

## 1.46.42 (168): the shops behind each line of Collection (26 Dec 2026)
Client: "after tapping collection I see the shops paid by cash, UPI to BOI etc. but unable to open the shop names". Each way in Collection
(`MoneyTrail`) opens `WayShops`: its shops for the day or since 7 Dec, and a shop opens its page. Both use `trailPays` / `trailWays`.
PhonePe Business QR (shops pay BOI through it) sends one total for several shops: `moneyTrail` first looks for a bank entry equal to a day's
(or 2-3 days') UPI to BOI, then shop by shop. A total that agrees with nothing is said (`loose`), not guessed.
Admin allows Ops or one delivery login (`mark_old:<ops|uid>`, on How each shop paid) to say how payments from 1 Dec were made, nothing else; a
delivery login never for money counted with itself. The server checks the same.
GCMMF paid from a person's account while net banking is down: Cash in hand → "Paid GCMMF from own account" (`addCashMove('gcmmf')`: kind out, from_acct = the
person). It comes off that person, counts as paid to GCMMF, no bank balance moves, and Collection shows it on its own line.

## 1.46.43 (build 169, 27-Dec-2026): realised profit no longer high in the morning and low at night
Cause: the morning check added what the godown rider's shops had ordered, even above the GCMMF bill, so packets that never came were saved as "Extra from
GCMMF" (stock and profit); the final count took them off at night. `godownTook`: a guess from orders / bills never exceeds what the bill leaves after the
shelf (`directLoads().guess`). `dayTally().pl.stockWait`: packets over the bill in the morning wait for that product's final count (until 06:00 next day).

## 1.46.44 (build 170, 27-Dec-2026): morning check asks for the extra crates GCMMF really sent
Capping at the bill (1.46.43) hid real extra crates. When shelf + godown rider's orders are over the bill, the row shows a yellow box: extra crates / packets
that really came (0 if none). About half a crate or more over must be answered before saving. Stock = opening + bill + extra - sales.
Same build: under the bill the box asks "Short from GCMMF" too. Saved in days row "gcmmf <date> 0" (`saveGcmmfSent`: x extra/short, g rider's orders at the first
check, t taken). Orders of his shops after that check come from the stock point (`directLoads` keeps to g). `shortTrail(day)` + ShortTrail.tsx "Who is short":
GCMMF -> godown rider -> stock point -> riders, per product. Also one line in Checks.

## 1.46.45 (build 171, 27-Dec-2026): GCMMF indent can be typed on a phone
With the keyboard up, the date, tabs and total box left no height for the products. `useTyping` (ui.tsx): they hide while typing, one line stays (crates, Done
typing) and the row being typed is scrolled into view.

## 1.46.46 (build 172, 27-Dec-2026): dashboard tile "GCMMF bill tonight (expected)"
Moved up beside Collection; pressing it opens `BillTonight.tsx` (the bill line by line), not the indent typing page. Uploaded bill, else the indent at landing prices, else the shops' orders (`billTonight().orders`).
`billCover`: the day's collection less the bill = short / excess (also on the tile), and BOI + with people + GCMMF balance less the bill (says the last GCMMF
payment entered: that second figure is wrong while payments are missing). Crates × deposit are added to the bill here and on the indent (`crateCount`:
no cartons, no loose buckets); GCMMF's credit for returned crates is shown, not taken off.

## 1.46.47 (build 173, 28-Dec-2026): a rider sees only its own shops' collection
Build 165 opened "All shops" for every rider with a round. Now: the rounds allotted to it; every shop only with the admin's tick on the user ("Sees all shops'
collection", setting `collect_all:<user id>`). The Retailers list of a rider who sees amounts: allotted + own van route + today's orders (`riderShops`).
The same tick on a stock point login: "Collection: all shops" on its home (look only) with the cash each rider still holds and gave it that day (`cashWithRiders`).
Cash in hand, "UPI to bank": "Sent from whose UPI" (any user or a typed name), kept in the note as "Bank transfer · UPI by <name>"; the money comes off the giver.

## Uttamam Retail 0.4.0 (28-Dec-2026): Accept a Distributor Desk bill
Both businesses sit in one shop, so stock moves by a bill: a stock point sale to the shop "Uttamam Retail" shows in the shop app (`fromDesk`) until the counter
counts it and taps Accept; then the packets are in the shop's own stock. And back (Distributor Desk 1.46.48, build 174): Stock > Send back in the shop app -> card "Return from Uttamam Retail" on the home of the stock point, ops and admin
-> counted and accepted -> ordinary shop return linked to the shop's newest bill lines. Good packets go into stock, leaked ones to "Leaked packets held".
GCMMF bill tonight, "To pay GCMMF tonight": the bill prints the crates (sent, closing) but "Customer Closing Balance" 0.00, so the money is worked out (`gcmmfLeft`): last typed balance
+ paid - bills - change in crates held × ₹150 (agreed to the paisa with GCMMF's "Available Amt" on 9, 10, 11 Dec). Typed balance of day D = after D's evening bill, before the next
morning's empties are credited. Below zero = GCMMF payments not entered. Empties credited: exact from the bill's closing crates; before the bill, as many as the last time.

## 1.46.49 (build 175, 28-Dec-2026): GCMMF balance step by step, one bill missing, typed against worked out
The tile showed opening + paid (no bill yet) as the balance: read as money left. Now `gcmmfDay(day)` / `GcmmfDay.tsx` (dashboard and GCMMF account): opening after last night's bill, paid, bill, crates,
balance after the bill. The bill can only be scanned the next morning: at night "Expected after the bill" (orders / indent), final with the scan. `billsToCome`: milk and curd bills
usually both come; with one in, no balance and no "to pay", but "Only 1 bill is in". Last night's bill not in stock yet: the opening says so.
Typed balance: never replaced; shown beside the worked-out one with the difference and what it looks like (`balanceGapWhy`: crates, a bill, else an entry missing), 10 days in GCMMF account.
Saving a different one asks first (`confirmGcmmfBalance`, 3 screens). GCMMF's Available Amt at night can be before all crates of the bill are added: do not take it as final.
Dates and times on every balance (client): as on (last sync), opening / closing night, last payment, bill scanned, typed when and by whom; banks and people: last entry (`lastMoneyAt`, `whenText`).
Same build, "Match a statement" (`src/statement.ts` pure reader + matcher, `StatementMatch.tsx`; dashboard, More, Balances): upload each day's GCMMF ledger or BOI / Central Bank Excel / CSV (dates read
day first, a file that does not add up is refused). Original balance against expected; lines not in the app are entered there on their own day (payer / sender / purpose chosen), app entries not on the
statement are listed, payments without a payer get named (`nameGcmmfPayer`; a bank line to GCMMF names the existing entry instead of adding a second). GCMMF original = deposit (setting
`gcmmf_deposit`, worked out the first time) − ledger closing − crates × ₹150, so that night's bills must be scanned first. Checks: `scripts/statement-check.mts`.
Not seen yet: a real BOI / Central Bank file (headings are guessed by name).

## 1.46.50 (build 176), 29-Dec-2026: delivery routes
Shop form: the route is chosen from buttons (route + rider; no-rider routes last; "Collects at the stock point"; "+ New route" is the only place a name is typed). Moving a shop puts it last on the new
route (`nextStop`); another spelling of a route joins that route (`sameRoute`); bills of today still with the earlier rider are pointed out. Ops may change a route's regular rider
(`route_user:*` in `opsSetting`; the server accepts only an active delivery login and writes its own name); who runs the stock point stays admin only. Collection rounds are separate and do not move.

## 1.46.51 (build 177), 29-Dec-2026: a day's own final count is not last night's
The stock point saved the final count at 11:27 (deliveries done by 9:09), then one product in the morning check at 12:03: `saveShelfCount(morning)` moved the 11:27 count to yesterday, so yesterday's
closing and today's stock were wrong. `ownFinal(day)`: a count saved after the day's first delivery is that day's own; it never moves (`moveCountsToPrevDay`, `fixTodayCounts`, the red card), and the morning
check of such a product is refused with the reason (the other products can still be checked). A count finished after midnight, before any delivery, still goes to yesterday.
Same build, old / today dues: money paid on a day clears that day's bill first, the rest the old dues (`splitDue`; before, the oldest first, so a shop that paid today's bill still showed it).
Exactly the old dues paid ("Old dues" button) clears those. Lists show "today paid ✓". Total dues, ageing and the milk / dairy split are unchanged (oldest bills first).
Same build: "Morning stock check" is shown as "<godown rider's first name> return stock" (`returnStock()`, from the riders set to load at the GCMMF godown); the dashboard column with the total is "Opening + received".
Same build, "Shortage and excess" (`ShortTrail.tsx`, card on Home, the stock point home and each rider's own home): per person (godown rider, stock point, each rider with bills) short red, excess
orange, OK green, "not counted yet" with a button to the count. `shortPeople(day)` from `shortTrail`; packets at the shop rate (never the landing price, riders see it). One `days` row a day, "short <date> 0"
(`recordShort`: after a van-back, return-stock or final count, once after the day is over, and when ops open a day that differs). `shortMonth`: from 1-Jan-2027 (`SHORT_FROM`), carried forward to the month end, then 0.
## 1.46.52 (build 178): open another person's login
More > "Open a user's login" (admin: everyone but the shop login; ops: riders only), no password. `desk_sessions.opened_by`, 12 hours, `auth.openLogin` / `userFor` check the opener's rights on every call; `desk_history.via` = who
really typed. Entries carry the opened person's name (cash too). The phone keeps the own login in `cloud.own`; everything typed is sent before the login changes (`sync.openLogin`, `backToOwn`); no GPS while opened.
Same build: the stock point login enters what a shop paid, cash or UPI (Collection > tap the shop, `ShopPayment.tsx`, `db.addShopPay`; needs the "Sees all shops' collection" tick). Cash is counted with that login. Add only;
shows the shop's payments of two days and asks when the same amount is already there.
## 1.46.53 (build 179): a scanned GCMMF bill goes into stock by itself
`server/autostock.mjs`, right after the bill is read (before it is 'done'): `db.autoBill` run in the server's copy of the app logic (askcore), saved through `sync.push` in the name of the person who scanned it (`desk_bills.by_user`).
Only when everything agrees: no warning, total, crates, every line of `billCheck`, bill dated 1-3 days back. Else `summary.auto[bill_no]` = the reason, shown on Bills, and it is added by hand as before. Other suppliers: always by hand.
## 1.46.54 (build 180)
Home (admin, ops): "All shops: paid and due" opens `Collect` on every shop in one tap; the round buttons are left out there when the login has no round.
## 1.46.55 (build 181): final count typed twice
Both counts carry the day's last millisecond; the higher id won, and ids start with the device number, so an older count from another device could win. The one saved last (`saved_at`) wins now (`deriveCounts`, `countsSaved`, `stockPointBoard`, `finalCountGaps`, `lastCounts`).
The Collection tile opens `Collect` (every shop, as the stock point sees it) for admin and ops; the money trail is a button on that page.
## 1.46.56 (build 182)
Shortage and excess: tap a rider's product for its shops (`shortShops`): billed this day and the time before, the different ones first; a shop left out today shows 0.
