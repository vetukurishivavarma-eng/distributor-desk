# Uttamam Retail

A separate Expo point-of-sale app with one store enabled. The Android app ID is `com.uttamam.retail`.

## Start

Run `npm ci` in this folder. Use `npm start` for Expo development or `npm run web` to try the same workflow in a browser. Run `npm test` and `npm run typecheck` for validation.

## First sale

1. Open **Stock** and add a product with its printed MRP and retailer WD rate.
2. Use **Receive** to enter the packet quantity delivered to the store.
3. Open **Counter**, add packets, select Cash or UPI and record the bill after receiving the payment.
4. Use **Bills** to record any refunds. Only resellable packets go back into stock.
5. Use **Close day** to reconcile the drawer. The app locks further entries for that store day after closing.

Prices are stored in integer paise. Bills snapshot both rates. The MRP is the selling price and the retailer WD rate is the cost used in gross profit. UPI records a payment already received. The app does not initiate or confirm bank payments.

The first version runs on a single device. Android uses local SQLite and web development uses browser storage. Both retain records across app restarts in the same installation. There is no automatic data transfer to Distributor Desk, shared login, or cross-device backup. Use test entries until a deployment and backup process is agreed.

Sales, returns, receipts, products and closes are scoped to a store. A future multi-store release will need store selection, account permissions, and shared synchronization.
