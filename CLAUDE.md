# Distributor Desk: project guide

Android app + website + server for a dairy (GCMMF / Amul) distributor. Start here; `PROGRESS.md` is the long history (search it, don't read it whole).

**This repository is public.** Never write people's or shops' names, phone numbers, amounts, bank details, keys or live data in files, comments, tests or commit messages. Use roles and made-up shops.

## Talking to the user
- The user runs the business and is not a programmer: plain English, short, what to tap, no code words.
- "Not showing" / "wrong figure": look at how the screen works out the figure first, then explain the cause with the numbers.
- Live data changes only when the user asks for that change. Say exactly what will change first; keep the old value in `desk_history`.
- Pushing to `main` updates the live website and server at once AND publishes the app to phones. Get a clear yes for each release.

## How the business works
- Roles: `admin`; `ops` (office); `delivery` (riders); `stock` (stock point login: counts, loads the riders, new orders for today); `partner` and `checker` (read only).
- Day: orders the night before -> GCMMF bill added to stock -> morning stock check -> each rider's load is typed by the stock point -> deliveries -> returns, van back -> final count -> close the day.
- The whole GCMMF load (bill ± extra / short crates) comes on the godown rider's van: he delivers his shops, then gives the stock point the rest, which loads the other riders. Shortages are checked at each hand-over (`shortTrail`).
- Bills are normally made from the orders when a rider's load is saved. A shop's rider comes from its route. A shop with no van route collects at the stock point.
- New orders after the vans left: saved with nobody chosen, wait under "Orders to load"; the rider (or ops, or anyone who delivers) is chosen when it is loaded.
- One rider's round can be mornings only: don't suggest an evening round.
- Stock shown while billing is what is free: received less billed. A shelf count is what is physically there. Free stock may go below 0 only when fewer packets came than were billed.
- The app shows the morning check as "<godown rider> return stock" (`returnStock`): what the godown rider gives the stock point after his own shops.
- One bill can be shared by two riders (`saveBillPart`, days row `part <date> <bill id>`): the bill and the due stay whole; loads, van count and shortages use `carriedOrders`.
- The morning check saves opening + received, less the bills already made; later bills come off as usual.
- Cost: only GCMMF bills change a product's landing price. Urgent stock from another distributor keeps it; the difference is `stock_moves.extra` and shows as "Extra paid on urgent stock". A product GCMMF never sent uses that supplier's price.
- Uttamam stock point is wholesale: only retailers get products from it (no walk-in sales; staff take their own packets from a separate "Staff" list, on their due). Uttamam Retail is a separate business (counter sales at MRP) with its own app (`apps/uttamam-retail`, also at `/retail` on the server). Never mix the two: the links are the product list (names, MRP, retailer rates) and the bills made to the shop called "Uttamam Retail", which its counter accepts into its own stock; stock, sales and cash stay apart.
- A scanned bill is checked by `billCheck` / `billVsStock` (`logic.ts`): anything that does not agree must be confirmed on the paper before it goes into stock.
- Quantities are typed in boxes: no + / − buttons.
- Home is simple on purpose (`SimpleHome.tsx`, 1.46.61): each login sees only its own steps; the page with every step is "Everything else" (`AllSteps`). Do not add to Home without the user asking.

- Money trail (`moneyTrail`): shops paid = in the bank + with people + gap. A UPI payment keeps mode `UPI`; `payments.upi_to` says BOI or the person (Business details). That person holds it until a bank entry names them (`transfers.from_acct`; `SHOPS_UPI` = straight from shops).
- Money counted from a fresh date (`cashStart`, settings `cash_start`): cash with people from what was typed for the night before; earlier days read as before. The server uses the same row.
- Tonight's money (`nightMoney`, `NightMoney.tsx`, days row `money <date> 0`): ops alone handles the money. Each night's real cash + account is checked against the last count + the entries since; the app never changes a count.
- Statement upload (`StatementMatch.tsx`, 1.46.63): PDF / photos read by `server/stmtread.mjs` (own text first, a scan by AI), used only when the running balance proves every line. `db.statementAuto` enters only what is sure (`statementSure`: PhonePe QR money, bank charges, GCMMF named) from the money start day; the rest is asked. Typed entries and typed balances are never changed. Ops may enter a past day only from a statement (`fromPaper`). Each bank's account is remembered by its last 4 figures (`stmt_acct:<bank>`).
- Extra / short crates typed with the GCMMF bill (`saveGcmmfExtra`): an `mcount` row with no `counted`; the return stock count settles it.

## Code map
- `src/db.ts` all data rules (stock, bills, loads, profit); `src/logic.ts` pure helpers (bill lines, names, reports); `src/schema.ts` tables and added columns; `src/screens/` screens; `src/cloud.ts` server calls.
- `src/syncengine.ts`, `server/sync.mjs`: sync and what each role may write. The server checks every rule again: a change in `db.ts` for a role usually needs one there too.
- A new column: `schema.ts` (SPECS, TABLES_SQL, ADDED_COLUMNS) and `NEW_FIELDS` in `server/sync.mjs`, so an older phone cannot wipe it.
- `apps/uttamam-retail`, `server/retail.mjs`: the shop app and its server part (role `retail`, table `desk_retail`); read its README first. After a change there: `sh scripts/build-retail-web.sh`.
- `server/askcore.mjs` (Ask chatbot), `server/web` and `server/retail-web` (websites) are built files: never edit them.
- Phones run SQLite, the website sql.js, the server Postgres (`desk_rows` holds each row as JSON).

## Tests
`PG_BASE=postgres://postgres@127.0.0.1:5544 TSX=/path/to/tsx sh scripts/test-all.sh` runs everything side by side on a throwaway local Postgres (about a minute) and prints one line per check. Add a check for every fix: `scripts/db-check.mts` (data rules), `scripts/sync-check.mts` (roles, sync), `scripts/check.ts` (logic). Screens: Playwright against `server/index.mjs` with a throwaway database.

## Release
1. Put several fixes in one release where possible.
2. Raise `version` and `android.versionCode` in `app.json`.
3. `sh scripts/build-web.sh`; if `src/db.ts`, `logic.ts`, `schema.ts`, `syncengine.ts` or `assistant.ts` changed, also `sh scripts/build-ask.sh`.
4. Run the tests, commit, push the working branch. GitHub runs the tests there too (`tests.yml`): wait for green.
5. After the user's yes, push to `main`. GitHub then tests, builds, signs and publishes to phones by itself (`android.yml`). Nothing reaches phones if a test fails. Do not start `publish-android.yml` as well: it is only for publishing an earlier build by hand.
6. Check once: the release run is green, and the website serves the new `index-*.js`.

The website and server deploy from `main` straight away and do not wait for the tests on `main`: that is why step 4 must be green first. To change only documents or workflows, leave `app.json` alone and put `[skip render]` in the commit message.
