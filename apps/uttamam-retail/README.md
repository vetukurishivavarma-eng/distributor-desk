# Uttamam Retail

The retail shop's own counter app (`com.uttamam.retail`): a separate business from the distributor. The only link is the product list. Android app here; the same app for a browser is served at `/retail`.

- `retail.ts`: the shop's rules. Every entry (packets received, sale, return, count, day close) is a record that is never changed; stock and cash are worked out from them. `retail.test.ts` checks it.
- `sync.ts`: saved on the phone first, then sent to `POST /retail-api/sync` (`server/retail.mjs`, table `desk_retail`). Works without internet; two phones agree.
- Logins: role `retail` (this app only), or admin / ops.
- Names, MRP and retailer rates come from Distributor Desk's products and cannot be changed here; a change there is here at the next sync. Products not in that list are added in the shop.
- Stock is typed in the shop (Receive, Count): nothing comes from or goes to Distributor Desk's stock or bills.
- Stock → Receive → Scan bill / Choose PDF (`POST /retail-api/bill`): PDFs made by Distributor Desk are read by code (`parseDesk`), any other bill by the AI reader. The person checks every line first; one bill can be added once.
- Prices in paise. MRP = selling price; the retailer rate at the moment of the sale = cost.

After a change: raise the version here (`app.json`, `package.json`), `npm test`, `npm run typecheck`, `sh scripts/build-retail-web.sh`. GitHub builds the APK (`uttamam-retail-android.yml`).
