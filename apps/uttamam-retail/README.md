# Uttamam Retail

The shop's own counter app (`com.uttamam.retail`), linked to Distributor Desk. Android app here; the same app for a browser is served at `/retail`.

- `retail.ts`: the shop's rules. Every entry (sale, return, bill received, count, day close) is a record that is never changed; stock and cash are worked out from them. `retail.test.ts` checks it.
- `sync.ts`: saved on the phone first, then sent to `POST /retail-api/sync` (`server/retail.mjs`, table `desk_retail`). Works without internet; two phones agree.
- Logins: role `retail` (this app only), or admin / ops. An admin links the shop: Retailers → the shop → Link to the Uttamam Retail app.
- Bills made for that shop in Distributor Desk show under Stock at the rate on the bill; staff count and take them into stock.
- Prices in paise. MRP = selling price; the rate on the stock point's bill = cost.

After a change: raise the version here (`app.json`, `package.json`), `npm test`, `npm run typecheck`, `sh scripts/build-retail-web.sh`. GitHub builds the APK (`uttamam-retail-android.yml`).
