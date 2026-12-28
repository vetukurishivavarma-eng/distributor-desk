# Uttamam Retail

The retail shop's own counter app (`com.uttamam.retail`): a separate business from the distributor. Two links: the product list, and the bills Distributor Desk makes to the shop called "Uttamam Retail". Android app here; the same app for a browser is served at `/retail`.

- `retail.ts`: the shop's rules. Every entry (packets received, sale, return, count, day close) is a record that is never changed; stock and cash are worked out from them. `retail.test.ts` checks it.
- `sync.ts`: saved on the phone first, then sent to `POST /retail-api/sync` (`server/retail.mjs`, table `desk_retail`). Works without internet; two phones agree.
- Logins: role `retail` (this app only), or admin / ops.
- Names, MRP and retailer rates come from Distributor Desk's products and cannot be changed here; a change there is here at the next sync. Products not in that list are added in the shop.
- Stock is typed in the shop (Receive, Count). A bill made to "Uttamam Retail" in Distributor Desk waits in Stock → Receive until the counter counts it and taps Accept (`acceptBill`, `fromDesk`): one `receive` entry with `bill.desk`, once, never more than billed. A bill changed or deleted there before that is changed or gone here; after that only a count changes stock. 
- Stock → Send back (`sendback`): packets leave the shop's stock and wait in Distributor Desk (home of the stock point, ops and admin: `src/screens/ShopReturns.tsx`, `/shop-returns`). Accepting writes ordinary `returns` rows there, linked to the shop's newest bill lines (their rate; never more than billed), and a `taken` entry here; packets not counted there are the shop's again.
- Stock → Receive → Scan bill / Choose PDF (`POST /retail-api/bill`): PDFs made by Distributor Desk are read by code (`parseDesk`), any other bill by the AI reader. The person checks every line first; one bill can be added once.
- Prices in paise. MRP = selling price; the retailer rate at the moment of the sale = cost.

After a change: raise the version here (`app.json`, `package.json`), `npm test`, `npm run typecheck`, `sh scripts/build-retail-web.sh`. GitHub builds the APK (`uttamam-retail-android.yml`).
