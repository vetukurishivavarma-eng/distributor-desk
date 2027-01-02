import { openDatabaseSync } from './sqlite'; // phone: expo-sqlite; website: sql.js (sqlite.web.ts)
import { TABLES_SQL, TRIGGERS_SQL, migrate, RECOMPUTE_STOCK_SQL, SCHEMA_VERSION, deriveCounts, OTHER_SUPPLIER_RECEIPT, otherSupplierReceiptTimes, isOtherSupplierReceipt } from './schema';
import type { Sql } from './syncengine';
import { whenText, indentQty, profitReport, usualToStanding, stockPoints as stockPointsCalc, type SaleLine, type ReturnLine, type UsualProduct, pname } from './logic';
import { billCheck, billGst, billUnits, landingCost, matchLine, type BillLine as ScanLine } from './logic';
import { lineOf, lineKey, LINES, isGcmmfLine, countKey, type BizLine } from './logic';
import { setMoneyHidden, hasCode, isGcmmfCode, addCode, onDay, splitDue, dayCrates, businessCheck, crateDays, CRATE_RATE, crateCount, splitDues, splitModes, EVERY_DAY, ProductIn, RetailerIn, PriceChange, Existing, round2, pointOf, MAIN_POINT, due, ageingDays, deleteBlock, sha256, StockMoves, noMoves, stockDay, DAY, ageBuckets, dayStart, loads, creditOver } from './logic';
import { billKind, billsToCome, balanceGapWhy, type BillKind, shortName, type DailyReport, type ReportPerson } from './logic';
import { matchStatement, type AppEntry, type Statement, type StLine } from './statement';
import { gstinOk, taxOf, gstInvoice, finYear, GST_STATES, groupOf } from './logic';

// desk2.db = the shared-data database (the old desk.db of versions up to 1.3.x stays on the phone untouched and is not used).
export const db = openDatabaseSync('desk2.db');
db.execSync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
db.execSync(TABLES_SQL);
// Upgrading from 1.4.x: the server held back rows this phone did not understand (deliveries), and old pulls dropped the new
// columns. Pull everything once more (safe: applying is idempotent and unsent local edits are never overwritten).
// A newer schema also means tables the server held back from this phone (edits, 1.9.0): pull everything again once.
const schemaWas = Number(db.getFirstSync<{ v: string }>("SELECT v FROM sync_state WHERE k = 'schema'")?.v ?? 0);
if (migrate((s) => db.execSync(s), (t) => db.getAllSync<{ name: string }>(`PRAGMA table_info(${t})`).map((c) => c.name)) > 0 || schemaWas < SCHEMA_VERSION)
  db.runSync("INSERT OR REPLACE INTO sync_state(k, v) VALUES ('cursor', '0')");
db.runSync("INSERT OR REPLACE INTO sync_state(k, v) VALUES ('schema', ?)", String(SCHEMA_VERSION));
db.execSync(TRIGGERS_SQL); // DROP + CREATE every start, so a changed column list (e.g. products.cost) takes effect

// ---- ids that are unique across phones: device number * 1e9 + counter (the server hands out device numbers at login) ----
const state = (k: string) => db.getFirstSync<{ v: string }>('SELECT v FROM sync_state WHERE k = ?', k)?.v;
const setState = (k: string, v: string) => db.runSync('INSERT OR REPLACE INTO sync_state(k, v) VALUES (?, ?)', k, v);
export const deviceNo = () => Number(state('device')) || 0;
export const setDevice = (n: number) => setState('device', String(n));
function newId() {
  const dev = deviceNo();
  if (!dev) throw new Error('This phone is not registered with the server yet. Log in again.');
  const c = (Number(state('idc')) || 0) + 1;
  setState('idc', String(c));
  return dev * 1e9 + c;
}

// ---- change notification: screens reload when data changes ----
const listeners = new Set<() => void>();
export const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
// a burst of changes (a sync applying rows, a batch save) wakes the screens once, not once per change
let pending: ReturnType<typeof setTimeout> | null = null;
/** Stock again from the entries: every count = what was counted (see deriveCounts). Local only: each phone works it out the same way. */
function restock() {
  db.runSync('UPDATE syncflag SET on_ = 1');
  try { db.withTransactionSync(() => { deriveCounts(syncSql); db.execSync(RECOMPUTE_STOCK_SQL); }); } finally { db.runSync('UPDATE syncflag SET on_ = 0'); }
}
const changed = () => { restock(); if (pending) return; pending = setTimeout(() => { pending = null; listeners.forEach((f) => f()); }, 0); };
/** Called by the sync after it applied rows from the server. */
export const notifyChanged = changed;

/** The engine's view of this database. */
export const syncSql: Sql = {
  all: (sql, ...p) => db.getAllSync(sql, ...p) as any[], first: (sql, ...p) => (db.getFirstSync(sql, ...p) ?? undefined) as any,
  run: (sql, ...p) => { db.runSync(sql, ...p); }, exec: (sql) => db.execSync(sql), tx: (fn) => db.withTransactionSync(fn),
};

// Restore receipts already on this phone, even if the first sync after updating has no new rows.
if (!state('supplier_receipt_stock')) {
  restock();
  setState('supplier_receipt_stock', '1');
}

// ---- types ----
/** price = what shops pay us; cost = landing price (what one packet costs us from GCMMF); mrp = what the shop sells it for. */
export type Product = { id: number; code: string; name: string; category: string; unit: string; price: number; mrp: number; stock: number; low_at: number; updated_at: number; cost: number; per_crate: number; hsn?: string; gst?: number | null };
export type Retailer = { id: number; code: string; name: string; phone: string; area: string; opening_due: number; credit_limit: number; route: string; route_days: number; route_seq: number; created_at: number;
  lat: number | null; lng: number | null; loc_acc: number | null; loc_at: number | null; loc_by: string; gstin?: string };
export type RetailerRow = Retailer & { ordered: number; paid: number; returned: number; crates: number; due: number; last_order: number | null };
export type Order = { id: number; retailer_id: number; total: number; note: string; created_at: number; assigned_to: number; assigned_name: string; counter: number; by_name: string; line?: string; gst_no?: string };
export type Item = { id: number; order_id: number; product_id: number | null; name: string; unit: string; qty: number; price: number; cost: number };
export type Return = { id: number; retailer_id: number | null; product_id: number | null; name: string; unit: string; qty: number; price: number; reason: string; restock: number; created_at: number; order_id: number | null; item_id: number | null };
export type Crate = { id: number; retailer_id: number; order_id: number | null; given: number; taken: number; created_at: number };
export type Payment = { id: number; retailer_id: number; amount: number; mode: string; note: string; created_at: number; line?: string; upi_to?: string };

// ---- settings ----
/** gst_prefix: GST invoice numbers PREFIX/26-27/001 (default: the business name's initials); gst_from: first number the app may use. */
export type Biz = { name: string; phone: string; gstin: string; address: string; upi: string; upi_person: string; gst_prefix: string; gst_from: string;
  /** As GCMMF knows us, on top of the WhatsApp indent (1.46.41): the AMD name ('' = the business name) and the retailer number. */
  amd_name: string; amd_no: string };
export function getBiz(): Biz {
  const rows = db.getAllSync<{ k: string; v: string }>('SELECT k, v FROM settings');
  const m = Object.fromEntries(rows.map((r) => [r.k, r.v]));
  return { name: m.name || 'My Distribution', phone: m.phone || '', gstin: m.gstin || '', address: m.address || '', upi: m.upi || '', upi_person: m.upi_person || '', gst_prefix: m.gst_prefix || '', gst_from: m.gst_from || '', amd_name: m.amd_name || '', amd_no: m.amd_no || '' };
}
export function setBiz(b: Biz) {
  need('admin');
  db.withTransactionSync(() => {
    for (const [k, v] of Object.entries(b)) db.runSync('INSERT OR REPLACE INTO settings(k, v) VALUES (?, ?)', k, v.trim());
  });
  changed();
}

// ---- roles ----
// The role comes from the server login (cloud.ts sets it). admin = everything; ops = daily work (orders, catalog, stock, bills,
// reports); delivery = route, collect payments, returns, crates; stock = the stock point's shelf counts (physical vs system) only.
// This replaces the old local admin PIN.
export type Role = 'admin' | 'ops' | 'delivery' | 'stock' | 'partner' | 'checker' | 'retail';
let role: Role | null = null;
let receiveBills = false;
let me = 0; // the logged-in user's id (a delivery login sees only the orders given to it)
/** Set on login / logout. A new login starts on today (the working date of the previous login on this phone does not carry over). */
export const setRole = (r: Role | null, userId = 0, receive = false) => { if (userId !== me) work = 0; role = r; receiveBills = r === 'stock' && receive; me = userId; setMoneyHidden(r === 'delivery' ? () => !hasCollectRound(me) : false); changed(); };
export const isDelivery = () => role === 'delivery';
export const myId = () => me;
export const isAdmin = () => role === 'admin';
export const isOps = () => role === 'admin' || role === 'ops';
/** The stock point login (counts only). */
export const canReceiveBills = () => isOps() || receiveBills;
export const isStockUser = () => role === 'stock';
/** Investor login: sees Business as on date (totals) only, enters nothing (1.27.0). */
export const isPartner = () => role === 'partner';
/** Checker login (1.42.0): sees the Checks (every mismatch) and can look at any date; enters nothing. */
export const isChecker = () => role === 'checker';
/** May count the shelf and fix counts: admin, ops or the stock point login. */
export const canStock = () => isOps() || role === 'stock';
const need = (level: 'ops' | 'admin' | 'stock') => {
  if (level === 'admin' ? !isAdmin() : level === 'stock' ? !canStock() : !isOps()) throw new Error(level === 'admin' ? 'Admin only.' : 'Your login cannot do this. Ask an admin or ops user.');
};

let editor = '';
/** Name shown in the corrections log and on closed days (set from the login). */
export const setEditor = (name: string) => { editor = name; };

// ---- working date + day closing (like Tally) ----
// Every entry is dated to the WORKING date (default today; ops/admin can pick an earlier date, like Tally's F2). Each day's orders,
// deliveries and returns stay on that day. A closed day is locked for ops/delivery; an admin can still correct it or reopen it.
let work = 0; // 0 = today
const today0 = () => dayStart(Date.now());
// delivery logins always work on today; ops/admin, partner, checker and (1.43.10, client 11-Dec-2026: "Show date change to deepika also")
// the stock point login can pick another working date (a closed day stays locked for the stock point, as for ops)
const canPickDay = () => isOps() || isPartner() || isChecker() || isStockUser();
export const workDay = () => (canPickDay() && work && work !== today0() ? work : today0());
export const isWorkToday = () => workDay() === today0();
export const canChangeDay = () => canPickDay();
export function setWorkDay(d: number) {
  if (!canPickDay()) throw new Error('Only ops, admin or the stock point can change the working date.');
  const day = dayStart(d);
  if (day > today0()) throw new Error('The working date cannot be in the future.');
  work = day === today0() ? 0 : day;
  changed();
}
/** Time stamp for a new entry: now, or the same time of day on the working date. */
/** Last moment of the working date: "stock now" on that date includes its final count (saved at this moment). */
export const dayEnd = () => workDay() + DAY - 1;
export const stamp = () => (isWorkToday() ? Date.now() : workDay() + (Date.now() - today0()));
export const dayKey = (ms: number) => { const t = new Date(ms); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };
export type DayClose = { k: string; closed_at: number; by_name: string; summary: string };
export const dayClosed = (ms: number) => db.getFirstSync<DayClose>('SELECT * FROM days WHERE k = ?', dayKey(ms)) ?? null;
// Every day before today is FROZEN for ops and delivery: no new entries, no changes, until an admin unfreezes that day
// (settings 'unfreeze:YYYY-MM-DD' = '1'). Admin can always correct. A closed day stays locked even when unfrozen.
const unfreezeKey = (ms: number) => `unfreeze:${dayKey(ms)}`;
export const isUnfrozen = (ms: number) => db.getFirstSync<{ v: string }>('SELECT v FROM settings WHERE k = ?', unfreezeKey(ms))?.v === '1';
export const isFrozen = (ms: number) => dayStart(ms) < today0() && !isUnfrozen(ms);
export function setDayFrozen(day: number, frozen: boolean) {
  need('admin');
  if (frozen) db.runSync('DELETE FROM settings WHERE k = ?', unfreezeKey(day));
  else db.runSync('INSERT OR REPLACE INTO settings(k, v) VALUES (?, ?)', unfreezeKey(day), '1');
  changed();
}
// 1.46.63: what an uploaded bank statement or GCMMF ledger shows may be entered on its own day by ops, frozen or closed: the paper comes the day after.
let onPaper = false;
const fromPaper = <T,>(f: () => T): T => { onPaper = true; try { return f(); } finally { onPaper = false; } };
/** Entries on a past (frozen) or closed day: admin only (corrections). */
function assertOpen(at: number) {
  if (isAdmin() || onPaper) return;
  const dmy = dayKey(at).split('-').reverse().join('-');
  const c = dayClosed(at);
  if (c) throw new Error(`${dmy} is closed (by ${c.by_name || 'admin'}). Ask an admin to reopen the day.`);
  if (isFrozen(at)) throw new Error(`${dmy} is a previous day: it is frozen. Ask an admin to unfreeze it.`);
}
/** Before something the server writes for today (a shop return accepted). */
export const assertTodayOpen = () => assertOpen(Date.now());
export function closeDay(day: number, summary: unknown) {
  need('ops');
  if (dayStart(day) > today0()) throw new Error('Cannot close a future day.');
  db.runSync('INSERT OR REPLACE INTO days(k, closed_at, by_name, summary) VALUES (?,?,?,?)', dayKey(day), Date.now(), editor, JSON.stringify(summary));
  changed();
}
export function reopenDay(day: number) {
  need('admin');
  db.runSync('DELETE FROM days WHERE k = ?', dayKey(day));
  changed();
}

// ---- products ----
export const products = () => db.getAllSync<Product>('SELECT * FROM products ORDER BY category, name');
/** Catalogue for new sales, loads and requests. The full catalogue still resolves historical records. */
export const activeProducts = () => products().filter((p) => lineOf(p.category) !== 'badam');
const discontinuedOrderProducts = (day: number) => new Set(dayStart(day) >= today0()
  ? db.getAllSync<{ id: number }>("SELECT id FROM products WHERE LOWER(LTRIM(category)) LIKE 'badam%'").map((p) => p.id)
  : []);
export const productCount = () => db.getFirstSync<{ n: number }>('SELECT COUNT(*) n FROM products')!.n;
export const existingForDiff = () => db.getAllSync<Existing>('SELECT id, code, name, unit, price, mrp, cost, per_crate, category FROM products');

export function applyPriceImport(changes: PriceChange[], added: ProductIn[], updateStock: boolean) {
  need('ops');
  const now = stamp();
  db.withTransactionSync(() => {
    for (const c of changes) {
      db.runSync('UPDATE products SET price_at = CASE WHEN price IS NOT ? OR mrp IS NOT ? THEN ? ELSE price_at END WHERE id = ?', c.newPrice, c.newMrp, now, c.id);
      db.runSync('UPDATE products SET price = ?, mrp = ?, cost = COALESCE(?, cost), per_crate = COALESCE(?, per_crate), name = COALESCE(?, name), unit = COALESCE(?, unit), code = COALESCE(?, code), updated_at = ? WHERE id = ?',
        c.newPrice, c.newMrp, c.newCost ?? null, c.perCrate ?? null, c.newName ?? null, c.newUnit ?? null, c.newCode ? (isGcmmfCode(c.code) && isGcmmfCode(c.newCode) ? addCode(c.code, c.newCode) : c.newCode) : null, now, c.id);
      if (updateStock && c.stock != null) {
        const old = db.getFirstSync<{ stock: number }>('SELECT stock FROM products WHERE id = ?', c.id)!.stock;
        if (old !== c.stock) { db.runSync('UPDATE products SET stock = ? WHERE id = ?', c.stock, c.id); move(c.id, 'adj', c.stock - old, now); }
      }
    }
    for (const p of added) {
      const stock = updateStock ? p.stock ?? 0 : 0; // a 'Case Qty' column is not stock unless the user says so
      const id = newId();
      db.runSync('INSERT INTO products(id, code, name, category, unit, price, mrp, stock, updated_at, cost, per_crate, price_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
        id, p.code, p.name, p.category, p.unit, p.price, p.mrp, stock, now, p.cost ?? 0, p.perCrate ?? 0, now);
      if (stock) move(id, 'adj', stock, now);
    }
  });
  changed();
}

/** Every stock change that isn't an order or a return is logged here, so the day-wise stock report adds up. */
const move = (id: number, kind: 'recv' | 'adj' | 'count' | 'mcount' | 'leak', qty: number, at = stamp(), counted: number | null = null, reason = '', receivedCount: number | null = null, extra: number | null = null) =>
  db.runSync('INSERT INTO stock_moves(id, product_id, kind, qty, created_at, counted, reason, saved_at, received_count, extra) VALUES (?,?,?,?,?,?,?,?,?,?)', newId(), id, kind, qty, at, counted, reason,
    kind === 'count' || kind === 'mcount' || kind === 'leak' ? Date.now() : null, receivedCount, extra); // a shelf count remembers when it was really saved

/**
 * The morning check is saved as opening + received LESS the bills made before it, so it has to follow those bills. `back` packets of a
 * bill dated `at` are no longer out (negative = more went out): that day's later morning checks change by as much. Without this a bill
 * deleted after the check and made again came off the stock twice (24-Dec-2026, Gold 500 ml). A check with no received quantity and the
 * final shelf count are left alone: what was counted stays.
 */
const rebill = (productId: number | null, at: number, back: number) => {
  if (productId == null || Math.abs(back) < 1e-9) return;
  db.runSync(`UPDATE stock_moves SET counted = ROUND(counted + ?, 3) WHERE kind = 'mcount' AND counted IS NOT NULL AND received_count IS NOT NULL
    AND product_id = ? AND created_at > ? AND created_at < ?`, back, productId, at, dayStart(at) + DAY);
};
/** `stock` = the "stock now" field (changing it on an existing product is a correction: admin only); `received` is added on top. */
export function saveProduct(p: Pick<Product, 'name' | 'code' | 'unit' | 'category' | 'price' | 'mrp' | 'stock' | 'low_at'> & { id?: number; cost?: number }, received = 0) {
  need('ops');
  const now = stamp();
  if (received) assertOpen(now);
  let id = p.id ?? 0;
  db.withTransactionSync(() => {
    const old = p.id ? db.getFirstSync<{ stock: number }>('SELECT stock FROM products WHERE id = ?', p.id)!.stock : 0;
    if (p.id && p.stock !== old && !isAdmin()) throw new Error('Only admin can correct "Stock now". Use "+ Received" for new stock.');
    if ((!p.id || p.stock !== old || received) && !(p.stock + received >= 0)) throw new Error('Stock cannot be below 0.');
    if (p.id) db.runSync('UPDATE products SET price_at = CASE WHEN price IS NOT ? OR mrp IS NOT ? THEN ? ELSE price_at END WHERE id = ?', p.price, p.mrp, now, p.id);
    if (p.id) db.runSync('UPDATE products SET name=?, code=?, unit=?, category=?, price=?, mrp=?, stock=?, low_at=?, updated_at=?, cost=COALESCE(?, cost) WHERE id=?',
      p.name, p.code, p.unit, p.category, p.price, p.mrp, p.stock + received, p.low_at, now, p.cost ?? null, p.id);
    else {
      id = newId();
      db.runSync('INSERT INTO products(id, name, code, unit, category, price, mrp, stock, low_at, updated_at, cost, price_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
        id, p.name, p.code, p.unit, p.category, p.price, p.mrp, p.stock + received, p.low_at, now, p.cost ?? 0, now);
    }
    if (p.stock !== old) move(id, 'adj', p.stock - old, now);
    if (received) move(id, 'recv', received, now);
  });
  changed();
  return id;
}

/** A product takes the bill's name; a new GCMMF material code is added to its codes (GCMMF changes codes of the same item), own short codes give way. */
function setBillName(id: number, name: string, code: string, at: number) {
  const cur = db.getFirstSync<{ code: string }>('SELECT code FROM products WHERE id = ?', id)?.code ?? '';
  // a code another product already carries was misread or misprinted on this line: never give it to two products (26-Dec-2026)
  if (code.trim() && db.getAllSync<{ id: number; code: string }>('SELECT id, code FROM products WHERE id <> ? AND code LIKE ?', id, `%${code.trim()}%`).some((p) => hasCode(p, code))) code = '';
  const keep = !isGcmmfCode(code) ? (cur || code.trim()) : isGcmmfCode(cur) ? addCode(cur, code) : code.trim();
  db.runSync('UPDATE products SET name = ?, code = ?, updated_at = ? WHERE id = ?', name.trim(), keep, at, id);
}
/** Rename products to their names on the GCMMF bill (and give them the bill's material code if they have none). Ops/admin. */
export function applyBillNames(list: { id: number; name: string; code: string }[]) {
  need('ops');
  const now = stamp();
  db.withTransactionSync(() => {
    for (const x of list) if (x.name.trim()) setBillName(x.id, x.name, x.code, now);
  });
  changed();
}
/** Reason the product can't be deleted, or null. */
export const productDeleteBlock = (id: number) =>
  deleteBlock('product', { orders: db.getFirstSync<{ n: number }>('SELECT COUNT(DISTINCT order_id) n FROM order_items WHERE product_id = ?', id)!.n });

/** Admin only, and only a product never ordered (the "added by mistake" case). */
export function deleteProduct(id: number) {
  const why = !isAdmin() ? 'Admin only.' : productDeleteBlock(id);
  if (why) throw new Error(why);
  db.withTransactionSync(() => { // children first, so every delete is recorded for sync
    db.runSync('DELETE FROM stock_moves WHERE product_id = ?', id); db.runSync('DELETE FROM standing WHERE product_id = ?', id); db.runSync('DELETE FROM rates WHERE product_id = ?', id); db.runSync('DELETE FROM requests WHERE product_id = ?', id); db.runSync('DELETE FROM indent WHERE product_id = ?', id);
    db.runSync('DELETE FROM products WHERE id = ?', id);
  });
  changed();
}

// ---- retailers ----
const RET_SQL = `
SELECT r.*, COALESCE(o.t, 0) ordered, COALESCE(p.t, 0) paid, ROUND(COALESCE(x.t, 0), 2) returned, COALESCE(c.t, 0) crates, o.last last_order
FROM retailers r
LEFT JOIN (SELECT retailer_id, SUM(total) t, MAX(created_at) last FROM orders GROUP BY retailer_id) o ON o.retailer_id = r.id
LEFT JOIN (SELECT retailer_id, SUM(amount) t FROM payments GROUP BY retailer_id) p ON p.retailer_id = r.id
LEFT JOIN (SELECT retailer_id, SUM(qty * price) t FROM returns WHERE retailer_id IS NOT NULL GROUP BY retailer_id) x ON x.retailer_id = r.id
LEFT JOIN (SELECT retailer_id, SUM(given - taken) t FROM crates GROUP BY retailer_id) c ON c.retailer_id = r.id`;

const withDue = (r: Omit<RetailerRow, 'due'>): RetailerRow => ({ ...r, due: due(r.opening_due, r.ordered, r.paid, r.returned) });
export const retailers = () => db.getAllSync<Omit<RetailerRow, 'due'>>(RET_SQL + ' ORDER BY r.name').map(withDue);
export const retailer = (id: number) => {
  const r = db.getFirstSync<Omit<RetailerRow, 'due'>>(RET_SQL + ' WHERE r.id = ?', id);
  return r ? withDue(r) : null;
};

type RetailerSave = Pick<Retailer, 'name' | 'phone' | 'area' | 'code' | 'opening_due' | 'credit_limit' | 'route' | 'route_days' | 'route_seq'> & { id?: number; gstin?: string };
/** 1.46.50: "murthy  auto" is the route "Murthy Auto", not a new one without a rider. */
export function sameRoute(name: string) {
  const key = (x: string) => x.trim().replace(/\s+/g, ' ').toLowerCase(), k = key(name);
  return k ? routes().find((r) => key(r) === k) ?? name.trim().replace(/\s+/g, ' ') : '';
}
/** The stop number after the last one on a route (a shop moved there goes last until its number is changed). */
export const nextStop = (route: string) => (db.getFirstSync<{ n: number | null }>('SELECT MAX(route_seq) n FROM retailers WHERE route = ?', route)?.n ?? 0) + 1;
/** Today's bills of a shop, not delivered yet, that are with another rider than its route's. */
export const billsWithOtherRider = (rid: number, route: string) => { const w = routeRider(route), day = workDay();
  return w ? db.getFirstSync<{ n: number }>(`SELECT COUNT(*) n FROM orders o WHERE o.retailer_id = ? AND o.counter = 0 AND NOT (o.note LIKE ?) AND o.created_at >= ? AND o.created_at < ? AND o.assigned_to > 0 AND o.assigned_to <> ?
    AND NOT EXISTS (SELECT 1 FROM deliveries d WHERE d.order_id = o.id)`, rid, NEW_LIKE, day, day + DAY, w.id)!.n : 0; };
export function saveRetailer(r: RetailerSave) {
  need('ops');
  const old = r.id ? db.getFirstSync<{ l: number }>('SELECT credit_limit l FROM retailers WHERE id = ?', r.id)!.l : 0;
  if (r.credit_limit !== old && !isAdmin()) throw new Error('Only admin can change the credit limit.');
  const gstin = (r.gstin ?? '').trim().toUpperCase();
  if (gstin && !gstinOk(gstin)) throw new Error('Check the GSTIN: 15 characters like 37AACCS3976N1ZN.');
  const v = [r.name, r.phone, r.area, r.code, r.opening_due, r.credit_limit, sameRoute(r.route), r.route_days, r.route_seq];
  if (r.id) {
    db.runSync('UPDATE retailers SET name=?, phone=?, area=?, code=?, opening_due=?, credit_limit=?, route=?, route_days=?, route_seq=? WHERE id=?', [...v, r.id]);
    if (r.gstin !== undefined) db.runSync('UPDATE retailers SET gstin = ? WHERE id = ? AND gstin IS NOT ?', gstin, r.id, gstin);
  } else db.runSync('INSERT INTO retailers(id, name, phone, area, code, opening_due, credit_limit, route, route_days, route_seq, created_at, gstin) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', [newId(), ...v, Date.now(), gstin]);
  changed();
}

// ---- shops' requests (the day before) -> GCMMF indent -> bill vs indent ----
/** A shop's request for the delivery day starting at `day` (same shape as a standing order). */
/**
 * Orders for a delivery day (client 6-Dec-2026): order 1 = taken the night before (key "YYYY-MM-DD"); a NEW order for the same shop
 * that day (morning exceptions, new orders) is kept apart as order 2, 3... (key "YYYY-MM-DD#2"), so it never changes order 1.
 */
export const reqKey = (day: number, n = 1) => (n > 1 ? `${dayKey(day)}#${n}` : dayKey(day));
export const requestOf = (rid: number, day: number, n = 1) => db.getAllSync<Saved>('SELECT product_id, qty FROM requests WHERE k = ? AND retailer_id = ?', reqKey(day, n), rid);
/** The next order number for a shop's new order that day (2, 3, ...). */
export const nextOrderNo = (rid: number, day: number) => 1 + Math.max(1, ...db.getAllSync<{ k: string }>('SELECT DISTINCT k FROM requests WHERE k LIKE ? AND retailer_id = ?', dayKey(day) + '#%', rid)
  .map((r) => Number(r.k.split('#')[1]) || 1));
/**
 * 1.39.1 (client 7-Dec-2026: "remove standing order, keep the order typed today to be replicated for tomorrow and change if required"):
 * each shop's last order before `day` = everything it ordered on the latest earlier day it ordered something (order 1 + new orders),
 * up to 30 days back. A "no order today" day is skipped (the shop goes back to its last real order). `from` = that day's key.
 */
export function lastOrders(day: number, rid?: number): Map<number, { from: string; lines: Saved[] }> {
  const to = dayKey(day), since = dayKey(dayStart(day) - 30 * DAY);
  const rows = db.getAllSync<{ rid: number; d: string; product_id: number; qty: number }>(`SELECT retailer_id rid, substr(k, 1, 10) d, product_id, SUM(qty) qty FROM requests
    WHERE substr(k, 1, 10) < ? AND substr(k, 1, 10) >= ?${rid != null ? ' AND retailer_id = ?' : ''} GROUP BY rid, d, product_id HAVING SUM(qty) > 0 ORDER BY d DESC`, ...(rid != null ? [to, since, rid] : [to, since]));
  const out = new Map<number, { from: string; lines: Saved[] }>();
  for (const r of rows) { const o = out.get(r.rid); if (o && o.from !== r.d) continue; const x = o ?? { from: r.d, lines: [] }; x.lines.push({ product_id: r.product_id, qty: round2(r.qty) }); out.set(r.rid, x); }
  return out;
}
/** Order 1 when nothing was typed for the day: the shop's last order (above), else (no order typed yet, the first days) its old standing order. */
export const carriedOrderOf = (rid: number, day: number) => carriedOrder(rid, day);
function carriedOrder(rid: number, day: number, last?: Map<number, { from: string; lines: Saved[] }>, standing?: Saved[]) {
  const l = (last ?? lastOrders(day, rid)).get(rid);
  return l ? { from: l.from, lines: l.lines } : { from: 'standing', lines: standing ?? standingOf(rid) };
}
/**
 * Everything a shop ordered for that day, added together (its bill starts from it): order 1 (or its standing order when it is due that
 * day and no order 1 was saved) + its new orders. `after`: only new orders saved after that moment (the shop was billed already).
 */
export function dayOrderOf(rid: number, day: number, after = 0): Saved[] {
  const discontinued = discontinuedOrderProducts(day);
  const sum = new Map<number, number>();
  const add = (xs: Saved[]) => { for (const l of xs) if (l.product_id != null && !discontinued.has(l.product_id)) sum.set(l.product_id, round2((sum.get(l.product_id) ?? 0) + l.qty)); };
  if (!after) {
    const first = requestOf(rid, day);
    if (first.length) add(first);
    else { const r = db.getFirstSync<{ route_days: number }>('SELECT route_days FROM retailers WHERE id = ?', rid); if (r && onDay(r.route_days, dayStart(day) + 12 * 3600e3)) add(carriedOrder(rid, day).lines); }
  }
  add(db.getAllSync<Saved>('SELECT product_id, qty FROM requests WHERE k LIKE ? AND retailer_id = ? AND updated_at > ?', dayKey(day) + '#%', rid, after));
  return [...sum].filter(([, qty]) => qty > 0).map(([product_id, qty]) => ({ product_id, qty })); // a "no order today" line (0) adds nothing
}
/** Replace one of a shop's orders for a delivery day (order 1 by default; empty lines = that order removed, order 1 then falls back to the
 *  standing order). `none` (1.39.0): order 1 = "no order today" (kept as one line of 0, so the standing order is not used). Ops/admin. */
export function setRequest(rid: number, day: number, lines: { product: Product; qty: number }[], n = 1, none = false) {
  need('ops');
  assertOpen(dayStart(day) + 12 * 3600e3);
  const k = reqKey(day, n), now = Date.now();
  db.withTransactionSync(() => {
    db.runSync('DELETE FROM requests WHERE k = ? AND retailer_id = ?', k, rid);
    for (const l of lines) if (l.qty > 0) db.runSync('INSERT INTO requests(k, retailer_id, product_id, qty, updated_at, by_name) VALUES (?,?,?,?,?,?)', k, rid, l.product.id, l.qty, now, editor);
    if (none && n === 1) { const pid = standingOf(rid)[0]?.product_id ?? products()[0]?.id; if (pid != null) db.runSync('INSERT INTO requests(k, retailer_id, product_id, qty, updated_at, by_name) VALUES (?,?,?,?,?,?)', k, rid, pid, 0, now, editor); }
  });
  let bill: BillSync = { kind: 'none', short: [] };
  db.withTransactionSync(() => { bill = syncBillIn(rid, day); }); // 1.38.7: the shop's bill follows its order
  // 1.43.9: no bill yet and its route's rider has already left today: bill it now, on that rider (the rider sees it on the phone)
  if (bill.kind === 'none' && dayStart(day) === today0()) {
    const r = retailer(rid), w = r ? routeRider(r.route) : null;
    if (r && w && w.id > 0 && loadGiven(day, w.id)) {
      const b = billPlan(day).bills.find((x) => x.r.id === rid);
      if (b) { db.withTransactionSync(() => { insertOrder(rid, b.lines, '', noCrates, stamp(), false, true); }); bill = { kind: 'updated', short: [] }; }
    }
  }
  changed();
  return bill;
}
/**
 * 1.38.7 (client 7-Dec-2026: "once order modified, change bills accordingly"): make the shop's van bill of that day the same as its
 * order (all its orders that day added together). Lines down: the packets go back to stock. Lines up / new products: in full (1.38.9; `short` = more than the app's stock figure), as far as
 * today's stock goes (`short` lists the rest). Order removed: the bill is cancelled. Not changed: a delivered bill (or one with returns),
 * a stock point sale, an extra-from-van bill, or a shop with more than one bill that day. `onlyDown`: only take lines down (pass 1 of
 * matchBills, so stock is freed before any bill takes more).
 */
export type BillSync = { kind: 'none' | 'same' | 'updated' | 'removed' | 'delivered' | 'many'; short: string[]; id?: number };
/** The bill line of a product: Badam milk has its own bills (1.43.0), everything else is on the Amul bill. */
const billLineOf = (category: string | undefined): BizLine => (lineOf(category ?? '') === 'badam' ? 'badam' : 'amul');
/** Each line's bill follows the order's products of that line; the results are put together (the strongest kind wins). */
function syncBillIn(rid: number, day: number, onlyDown = false): BillSync {
  const rs = (['amul', 'badam'] as BizLine[]).map((l) => syncBillLine(rid, day, onlyDown, l)).filter((r) => r.kind !== 'none');
  if (rs.length <= 1) return rs[0] ?? { kind: 'none', short: [] };
  const rank: BillSync['kind'][] = ['many', 'delivered', 'updated', 'removed', 'same'];
  return { kind: rank.find((k) => rs.some((r) => r.kind === k)) ?? 'same', short: rs.flatMap((r) => r.short), id: rs[0].id };
}
function syncBillLine(rid: number, day: number, onlyDown: boolean, line: BizLine): BillSync {
  // Existing Badam bills still belong to the ledger. Do not recreate or reconcile them as active orders.
  if (line === 'badam' && dayStart(day) >= today0()) return { kind: 'none', short: [] };
  const P = new Map(products().map((p) => [p.id, p]));
  const want = new Map<number, number>();
  for (const l of dayOrderOf(rid, day)) if (l.product_id != null && l.qty > 0 && billLineOf(P.get(l.product_id)?.category) === line) want.set(l.product_id, round2((want.get(l.product_id) ?? 0) + l.qty));
  const all = db.getAllSync<{ id: number; created_at: number; line: string }>("SELECT id, created_at, COALESCE(line, '') line FROM orders WHERE retailer_id = ? AND created_at >= ? AND created_at < ? AND counter = 0 AND note <> ?", rid, day, day + DAY, VAN_NOTE);
  const bills = all.filter((b) => lineKey(b.line) === line || (line === 'amul' && b.line === 'dairy'));
  if (!bills.length) {
    // the shop was billed (other line) and now also orders this line: its own bill, made like the morning bills
    if (onlyDown || !all.length || !want.size) return { kind: 'none', short: [] };
    assertOpen(all[0].created_at);
    const id = insertOne(rid, [...want].filter(([pid]) => P.has(pid)).map(([pid, qty]) => ({ product: P.get(pid)!, qty })), '', noCrates, all[0].created_at, false, true, line);
    return { kind: 'updated', short: [], id };
  }
  if (bills.length > 1) return { kind: 'many', short: [] };
  const { id, created_at } = bills[0];
  if (db.getFirstSync('SELECT 1 FROM deliveries WHERE order_id = ? UNION ALL SELECT 1 FROM returns WHERE order_id = ?', id, id)) return { kind: 'delivered', short: [], id };
  assertOpen(created_at);
  const live = dayStart(day) === today0(), own = ratesOf(rid);
  const stockOf = (pid: number) => db.getFirstSync<{ stock: number }>('SELECT stock FROM products WHERE id = ?', pid)?.stock ?? 0;
  const take = (pid: number, n: number) => db.runSync('UPDATE products SET stock = stock - ? WHERE id = ?', n, pid);
  const short: string[] = [];
  let changedAny = false;
  for (const it of db.getAllSync<Item>('SELECT * FROM order_items WHERE order_id = ?', id)) {
    if (it.product_id == null) continue; // a typed line (no product): left as it is
    let w = want.get(it.product_id) ?? 0;
    want.set(it.product_id, 0); // a second line of the same product goes
    if (onlyDown) w = Math.min(w, it.qty);
    if (w < it.qty - 1e-9) {
      if (w <= 1e-9) db.runSync('DELETE FROM order_items WHERE id = ?', it.id); else db.runSync('UPDATE order_items SET qty = ? WHERE id = ?', round2(w), it.id);
      take(it.product_id, -(it.qty - w)); rebill(it.product_id, created_at, it.qty - w); changedAny = true;
    } else if (w > it.qty + 1e-9) {
      const add = w - it.qty; // 1.38.9: the bill is the order in full
      if (live && add > stockOf(it.product_id) + 1e-9) short.push(`${pname(it)}: more than the app's stock (${round2(Math.max(0, stockOf(it.product_id)))})`);
      if (add > 1e-9) { db.runSync('UPDATE order_items SET qty = ? WHERE id = ?', round2(it.qty + add), it.id); take(it.product_id, add); rebill(it.product_id, created_at, -add); changedAny = true; }
    }
  }
  if (!onlyDown) for (const [pid, w] of want) {
    const p = P.get(pid); if (!p || !(w > 0)) continue;
    const add = w;
    if (live && add > stockOf(pid) + 1e-9) short.push(`${pname(p)}: more than the app's stock (${round2(Math.max(0, stockOf(pid)))})`);
    if (add > 1e-9) { db.runSync('INSERT INTO order_items(id, order_id, product_id, name, unit, qty, price, cost) VALUES (?,?,?,?,?,?,?,?)', newId(), id, p.id, p.name, p.unit, round2(add), own.get(p.id) ?? p.price, p.cost ?? 0); take(p.id, add); rebill(p.id, created_at, -add); changedAny = true; }
  }
  if (!changedAny) return { kind: 'same', short, id };
  const left = db.getAllSync<Item>('SELECT * FROM order_items WHERE order_id = ?', id);
  if (!left.length) { db.runSync('DELETE FROM crates WHERE order_id = ?', id); db.runSync('DELETE FROM orders WHERE id = ?', id); return { kind: 'removed', short, id }; }
  db.runSync('UPDATE orders SET total = ? WHERE id = ?', round2(left.reduce((a, l) => a + l.qty * l.price, 0)), id);
  return { kind: 'updated', short, id };
}
/** Shops of the day whose van bill is not the same as their order (product by product). */
export function billMismatches(day: number) {
  const discontinued = discontinuedOrderProducts(day);
  const P = new Map(products().map((p) => [p.id, p]));
  const bills = db.getAllSync<{ id: number; rid: number; name: string; route: string; seq: number }>(`SELECT o.id, o.retailer_id rid, r.name, r.route, r.route_seq seq FROM orders o JOIN retailers r ON r.id = o.retailer_id
    WHERE o.created_at >= ? AND o.created_at < ? AND o.counter = 0 AND o.note <> ? ORDER BY r.route, r.route_seq, r.name`, day, day + DAY, VAN_NOTE);
  const out: { rid: number; name: string; route: string; delivered: boolean; diffs: { name: string; ordered: number; billed: number }[] }[] = [];
  // per shop, all its bills of the day against all its orders (1.43.0: a shop with Badam milk has two bills, one per line)
  const shops = new Map<number, { rid: number; name: string; route: string; ids: number[] }>();
  for (const b of bills) { const x = shops.get(b.rid) ?? { rid: b.rid, name: b.name, route: b.route, ids: [] }; x.ids.push(b.id); shops.set(b.rid, x); }
  for (const b of shops.values()) {
    const got = new Map<number, number>();
    for (const oid of b.ids) for (const it of db.getAllSync<Item>('SELECT * FROM order_items WHERE order_id = ?', oid)) if (it.product_id != null && !discontinued.has(it.product_id)) got.set(it.product_id, round2((got.get(it.product_id) ?? 0) + it.qty));
    const want = new Map<number, number>(); for (const l of dayOrderOf(b.rid, day)) if (l.product_id != null && l.qty > 0) want.set(l.product_id, round2((want.get(l.product_id) ?? 0) + l.qty));
    const diffs = [...new Set([...want.keys(), ...got.keys()])].map((pid) => ({ name: P.get(pid) ? pname(P.get(pid)!) : '?', ordered: want.get(pid) ?? 0, billed: got.get(pid) ?? 0 }))
      .filter((x) => Math.abs(x.ordered - x.billed) > 1e-9);
    if (diffs.length) out.push({ rid: b.rid, name: b.name, route: b.route, delivered: b.ids.some((id) => !!db.getFirstSync('SELECT 1 FROM deliveries WHERE order_id = ? UNION ALL SELECT 1 FROM returns WHERE order_id = ?', id, id)), diffs });
  }
  return out;
}
/** Make every van bill of the day the same as its order: first every bill that is too big comes down (stock back), then the rest go up
 *  to the order in full (1.38.9). Returns per shop what happened. Ops/admin. */
export function matchBills(day: number) {
  need('ops');
  const list = billMismatches(day).filter((x) => !x.delivered);
  const res: { name: string; r: BillSync }[] = [];
  db.withTransactionSync(() => {
    const down = new Map(list.map((x) => [x.rid, syncBillIn(x.rid, day, true).kind]));
    for (const x of list) { const r = syncBillIn(x.rid, day); const d0 = down.get(x.rid); res.push({ name: x.name, r: r.kind === 'none' && d0 === 'removed' ? { ...r, kind: 'removed' } : r.kind === 'same' && d0 === 'updated' ? { ...r, kind: 'updated' } : r }); }
  });
  changed();
  return res;
}
/** Quick start for a delivery day: every shop due that weekday that has a standing order and no request yet gets its standing order
 *  as its request (then change only the shops that asked for something different). Returns how many shops were filled. */
export function requestsFromStanding(day: number) {
  need('ops');
  assertOpen(dayStart(day) + 12 * 3600e3);
  const k = dayKey(day), now = Date.now(), noon = dayStart(day) + 12 * 3600e3;
  const has = new Set(db.getAllSync<{ id: number }>('SELECT DISTINCT retailer_id id FROM requests WHERE k = ?', k).map((r) => r.id));
  let n = 0;
  db.withTransactionSync(() => {
    for (const r of db.getAllSync<{ id: number; route_days: number }>('SELECT id, route_days FROM retailers')) {
      if (has.has(r.id) || !onDay(r.route_days, noon)) continue;
      const st = standingOf(r.id);
      if (!st.length) continue;
      for (const l of st) db.runSync('INSERT INTO requests(k, retailer_id, product_id, qty, updated_at, by_name) VALUES (?,?,?,?,?,?)', k, r.id, l.product_id, l.qty, now, editor);
      n++;
    }
  });
  changed();
  return n;
}
/**
 * What each shop takes on a delivery day, with no buttons to press: its own request when one was saved, else its standing order
 * (every shop due that weekday). `asked` = a request was saved (it asked for something different).
 */
export function dayRequests(day: number) {
  const k = dayKey(day), noon = dayStart(day) + 12 * 3600e3;
  const discontinued = discontinuedOrderProducts(day);
  const active = (lines: Saved[]) => lines.filter((l) => l.product_id == null || !discontinued.has(l.product_id));
  const req = new Map<number, Saved[]>();
  for (const r of db.getAllSync<{ rid: number; product_id: number; qty: number }>('SELECT retailer_id rid, product_id, qty FROM requests WHERE k = ?', k))
    req.set(r.rid, [...(req.get(r.rid) ?? []), { product_id: r.product_id, qty: r.qty }]);
  const extra = new Map<string, { rid: number; n: number; at: number; by: string; lines: Saved[] }>(); // new orders: shop + order no.
  for (const r of db.getAllSync<{ k: string; rid: number; product_id: number; qty: number; at: number; by: string }>('SELECT k, retailer_id rid, product_id, qty, updated_at at, by_name by FROM requests WHERE k LIKE ?', k + '#%')) {
    const key = `${r.rid}|${r.k}`, e = extra.get(key) ?? { rid: r.rid, n: Number(r.k.split('#')[1]) || 2, at: r.at, by: r.by, lines: [] };
    e.lines.push({ product_id: r.product_id, qty: r.qty }); e.at = Math.max(e.at, r.at); extra.set(key, e);
  }
  const st = new Map<number, Saved[]>();
  for (const r of db.getAllSync<{ rid: number; product_id: number; qty: number }>('SELECT retailer_id rid, product_id, qty FROM standing'))
    st.set(r.rid, [...(st.get(r.rid) ?? []), { product_id: r.product_id, qty: r.qty }]);
  const shops = db.getAllSync<{ id: number; name: string; area: string; route: string; route_days: number }>('SELECT id, name, area, route, route_days FROM retailers ORDER BY route, route_seq, name');
  const pk = (lines: Saved[]) => Math.round(lines.reduce((a, l) => a + l.qty, 0) * 1000) / 1000;
  const last = lastOrders(day);
  const first = shops.flatMap((r) => {
    const asked = req.has(r.id), carried = !asked && onDay(r.route_days, noon) ? carriedOrder(r.id, day, last, st.get(r.id) ?? []) : null;
    const lines = active(asked ? req.get(r.id)!.filter((l) => l.qty > 0) : carried?.lines ?? []);
    return lines.length || asked ? [{ ...r, n: 1, at: 0, by: '', asked, none: asked && !lines.length, from: carried?.from ?? '', lines, items: lines.length, packets: pk(lines) }] : []; // none: "no order today"
  });
  const byId = new Map(shops.map((r) => [r.id, r]));
  const extras = [...extra.values()].filter((e) => byId.has(e.rid)).sort((a, b) => a.at - b.at)
    .map((e) => ({ ...e, lines: active(e.lines) })).filter((e) => e.lines.length > 0)
    .map((e) => ({ ...byId.get(e.rid)!, n: e.n, at: e.at, by: e.by, asked: true, none: false, from: '', lines: e.lines, items: e.lines.length, packets: pk(e.lines) }));
  return [...first, ...extras];
}
/** Shops that take something on that delivery day (request or standing order), with how many items / packets. */
export const requestShops = (day: number) => dayRequests(day);
export type IndentRow = { id: number; code: string; name: string; unit: string; per_crate: number; category: string; requested: number; ordered: number | null; received: number };
/** Per product for that delivery day: packets the shops asked for, the indent sent to GCMMF (null = not saved yet), packets received on bills that day. */
/** Every product with its indent / GCMMF receipt for a delivery day (the indent screen: products only, no shops). */
export function indentProducts(day: number): IndentRow[] {
  const k = dayKey(day);
  const ind = new Map(db.getAllSync<{ id: number; q: number }>('SELECT product_id id, qty q FROM indent WHERE k = ?', k).map((r) => [r.id, r.q]));
  const rec = new Map(db.getAllSync<{ id: number; q: number }>("SELECT product_id id, SUM(qty) q FROM stock_moves WHERE kind = 'recv' AND created_at >= ? AND created_at < ? GROUP BY product_id", day, day + DAY).map((r) => [r.id, r.q]));
  return products().filter((p) => isGcmmfLine(p.category)).map((p) => ({ id: p.id, code: p.code, name: p.name, unit: p.unit, per_crate: p.per_crate, category: p.category, // Badam milk: not from GCMMF
    requested: 0, ordered: ind.has(p.id) ? ind.get(p.id)! : null, received: round2(rec.get(p.id) ?? 0) }));
}
/** The last indent saved before a delivery day (to start the next one from it): product id -> packets, and its day key. */
export function lastIndent(day: number) {
  const k = db.getFirstSync<{ k: string }>('SELECT k FROM indent WHERE k < ? ORDER BY k DESC LIMIT 1', dayKey(day))?.k;
  return k ? { k, qty: indentOf(keyDay(k)) } : null;
}
export function indentDay(day: number): IndentRow[] {
  const k = dayKey(day);
  // what the shops take that day: saved requests, else standing orders of the shops due that weekday
  const req = new Map<number, number>();
  for (const s of dayRequests(day)) for (const l of s.lines) if (l.product_id != null) req.set(l.product_id, (req.get(l.product_id) ?? 0) + l.qty);
  const ind = new Map(db.getAllSync<{ id: number; q: number }>('SELECT product_id id, qty q FROM indent WHERE k = ?', k).map((r) => [r.id, r.q]));
  const rec = new Map(db.getAllSync<{ id: number; q: number }>("SELECT product_id id, SUM(qty) q FROM stock_moves WHERE kind = 'recv' AND created_at >= ? AND created_at < ? GROUP BY product_id", day, day + DAY).map((r) => [r.id, r.q]));
  const ids = new Set([...req.keys(), ...ind.keys(), ...rec.keys()]);
  return products().filter((p) => ids.has(p.id) && isGcmmfLine(p.category)).map((p) => ({ id: p.id, code: p.code, name: p.name, unit: p.unit, per_crate: p.per_crate, category: p.category,
    requested: round2(req.get(p.id) ?? 0), ordered: ind.has(p.id) ? ind.get(p.id)! : null, received: round2(rec.get(p.id) ?? 0) }));
}
/**
 * Orders and indent together (1.46.40, client 26-Dec-2026: "club tomorrow's order and the GCMMF indent"): every GCMMF product with what
 * the shops ordered, the stock left for it (free now, less today's orders still to bill) and the crates to order. Only a suggestion:
 * the indent stays what is typed, and nothing here changes a shop's order. Only for a coming day whose GCMMF bill is not in yet.
 */
export type PlanRow = IndentRow & { free: number; suggest: number; indent: number };
export function indentPlan(day: number): PlanRow[] {
  const ask = new Map(indentDay(day).map((r) => [r.id, r.requested])), rows = indentProducts(day), coming = day > today0() && !rows.some((r) => r.received > 0);
  const stock = new Map(products().map((p) => [p.id, p.stock]));
  if (coming) for (let d = today0(); d < day; d += DAY) for (const x of ordersVsStock(d).list) stock.set(x.id, (stock.get(x.id) ?? 0) - x.toBill);
  // a day in between (order for the day after tomorrow): its own indent comes in before this one
  if (coming) for (let d = today0() + DAY; d < day; d += DAY) for (const [id, q] of indentOf(d)) stock.set(id, (stock.get(id) ?? 0) + q);
  return rows.map((r) => {
    const requested = ask.get(r.id) ?? 0, free = coming ? round2(Math.max(0, stock.get(r.id) ?? 0)) : 0;
    return { ...r, requested, free, suggest: coming ? indentQty(requested - free, r.per_crate).packets : 0, indent: r.ordered ?? 0 };
  });
}
/** The money there is for a coming day's GCMMF bill, the evening before. A balance never typed = null, and then nothing is concluded. */
export function indentMoney(day: number) {
  const eve = day - DAY, boi = bankBalancesAsOf(eve).find((b) => b.bank === 'BOI');
  const gcmmf = gcmmfBalanceLive(eve)?.balance ?? null, bank = boi?.k ? boi.amount : null, people = cashLedger(eve).total;
  return { gcmmf, bank, people, have: gcmmf == null || bank == null ? null : round2(gcmmf + bank + people), gap: moneyTrail(eve, 1).gap, dues: round2(retailers().reduce((a, r) => a + Math.max(0, r.due), 0)) };
}
const sentKey = (day: number) => `indent sent ${dayKey(day)}`;
/** Kept when the indent is opened in WhatsApp to send: what was in it, so a later change shows. */
export function markIndentSent(day: number) {
  need('ops');
  db.runSync('INSERT OR REPLACE INTO days(k, closed_at, by_name, summary) VALUES (?,?,?,?)', sentKey(day), Date.now(), editor, JSON.stringify([...indentOf(day)]));
  changed();
}
export function indentSent(day: number) {
  const r = db.getFirstSync<{ closed_at: number; by_name: string; summary: string }>('SELECT closed_at, by_name, summary FROM days WHERE k = ?', sentKey(day));
  if (!r) return null;
  let was = new Map<number, number>(); try { was = new Map(JSON.parse(r.summary)); } catch { /* bad row */ }
  const now = indentOf(day);
  return { at: r.closed_at, by: r.by_name, changed: [...new Set([...was.keys(), ...now.keys()])].some((id) => Math.abs((was.get(id) ?? 0) - (now.get(id) ?? 0)) > 1e-9) };
}
/** Save the GCMMF indent (packets per product) for a delivery day; replaces the day's indent. Ops/admin. */
export function saveIndent(day: number, lines: { id: number; qty: number }[]) {
  need('ops');
  assertOpen(dayStart(day) + 12 * 3600e3);
  const k = dayKey(day), now = Date.now();
  db.withTransactionSync(() => {
    db.runSync('DELETE FROM indent WHERE k = ?', k);
    for (const l of lines) if (l.qty > 0) db.runSync('INSERT INTO indent(k, product_id, qty, updated_at, by_name) VALUES (?,?,?,?,?)', k, l.id, l.qty, now, editor);
  });
  changed();
}
/** The indent for a day as product id -> packets (for the bill check). */
export const indentOf = (day: number) => new Map(db.getAllSync<{ id: number; q: number }>('SELECT product_id id, qty q FROM indent WHERE k = ?', dayKey(day)).map((r) => [r.id, r.q]));

// ---- a shop's own rates ----
/** product id -> this shop's rate (only products with a special rate). */
export const ratesOf = (rid: number) => new Map(db.getAllSync<{ product_id: number; price: number }>('SELECT product_id, price FROM rates WHERE retailer_id = ?', rid).map((r) => [r.product_id, r.price]));
export const rateList = (rid: number) => db.getAllSync<{ product_id: number; price: number; updated_at: number; by_name: string; name: string; unit: string; normal: number }>(
  `SELECT x.product_id, x.price, x.updated_at, x.by_name, p.name, p.unit, p.price normal FROM rates x JOIN products p ON p.id = x.product_id WHERE x.retailer_id = ? ORDER BY p.name`, rid);
/** Set (price) or remove (null) a shop's own rate for a product. Ops/admin. */
export function setRate(rid: number, productId: number, price: number | null) {
  need('ops');
  if (price == null) db.runSync('DELETE FROM rates WHERE retailer_id = ? AND product_id = ?', rid, productId);
  else {
    if (!(price >= 0) || !Number.isFinite(price)) throw new Error('Rate must be 0 or more.');
    db.runSync('INSERT OR REPLACE INTO rates(retailer_id, product_id, price, updated_at, by_name) VALUES (?,?,?,?,?)', rid, productId, round2(price), Date.now(), editor);
  }
  changed();
}

// ---- where the shops are ----
// Ops/admin stand at the shop once and save the phone's GPS position (or place the pin by hand). After that only admin can move it.
export function setShopLocation(id: number, lat: number, lng: number, acc: number | null) {
  need('ops');
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180) || (lat === 0 && lng === 0)) throw new Error('That is not a position.');
  const old = db.getFirstSync<{ lat: number | null; lng: number | null; name: string }>('SELECT lat, lng, name FROM retailers WHERE id = ?', id);
  if (!old) throw new Error('Shop not found.');
  const had = old.lat != null && old.lng != null;
  if (had && !isAdmin()) throw new Error('This shop already has a location. Only admin can correct it.');
  db.withTransactionSync(() => {
    db.runSync('UPDATE retailers SET lat = ?, lng = ?, loc_acc = ?, loc_at = ?, loc_by = ? WHERE id = ?', lat, lng, acc, Date.now(), editor, id);
    if (had) logEdit('shoploc', id, { lat: old.lat, lng: old.lng }, { lat, lng });
  });
  changed();
}
/** Admin only: forget a wrong location so it can be captured again at the shop. */
export function clearShopLocation(id: number) {
  need('admin');
  const old = db.getFirstSync<{ lat: number | null; lng: number | null }>('SELECT lat, lng FROM retailers WHERE id = ?', id);
  db.withTransactionSync(() => {
    db.runSync("UPDATE retailers SET lat = NULL, lng = NULL, loc_acc = NULL, loc_at = NULL, loc_by = '' WHERE id = ?", id);
    if (old?.lat != null) logEdit('shoploc', id, old, null);
  });
  changed();
}
/** The main stock point (godown): where the vans start. Admin sets it (settings point_lat / point_lng). */
export function pointLocation(): { lat: number; lng: number } | null {
  const g = (k: string) => Number(db.getFirstSync<{ v: string }>('SELECT v FROM settings WHERE k = ?', k)?.v);
  const lat = g('point_lat'), lng = g('point_lng');
  return Number.isFinite(lat) && Number.isFinite(lng) && (lat || lng) ? { lat, lng } : null;
}
export function setPointLocation(lat: number, lng: number) {
  need('admin');
  db.withTransactionSync(() => {
    db.runSync("INSERT OR REPLACE INTO settings(k, v) VALUES ('point_lat', ?)", String(lat));
    db.runSync("INSERT OR REPLACE INTO settings(k, v) VALUES ('point_lng', ?)", String(lng));
  });
  changed();
}
/** Ops: save a route's stop numbers in the given order (e.g. the fastest order from the route map). */
export function setRouteOrder(ids: number[]) {
  need('ops');
  db.withTransactionSync(() => ids.forEach((id, i) => db.runSync('UPDATE retailers SET route_seq = ? WHERE id = ?', i + 1, id)));
  changed();
}

/** Previous due (balance from before the app / old books) for one shop: sets the shop's opening due. Dues follow. */
export function setOpeningDue(id: number, amount: number) {
  need('ops');
  const r = db.getFirstSync<{ name: string; opening_due: number }>('SELECT name, opening_due FROM retailers WHERE id = ?', id);
  if (!r) throw new Error('Shop not found.');
  if (!Number.isFinite(amount) || amount < 0) throw new Error('Enter the previous due as 0 or more.');
  const v = round2(amount);
  if (v === r.opening_due) return;
  db.withTransactionSync(() => {
    db.runSync('UPDATE retailers SET opening_due = ? WHERE id = ?', v, id);
    if (isAdmin()) logEdit('prevdue', id, { amount: r.opening_due, note: r.name }, { amount: v, note: r.name }); // corrections log syncs for admin only
  });
  changed();
}

export function retailerDeleteBlock(id: number) {
  const n = (sql: string) => db.getFirstSync<{ n: number }>(sql, id)!.n;
  return deleteBlock('retailer', { orders: n('SELECT COUNT(*) n FROM orders WHERE retailer_id = ?'), payments: n('SELECT COUNT(*) n FROM payments WHERE retailer_id = ?'),
    openingDue: n('SELECT opening_due n FROM retailers WHERE id = ?'), other: n('SELECT (SELECT COUNT(*) FROM returns WHERE retailer_id = ?1) + (SELECT COUNT(*) FROM crates WHERE retailer_id = ?1) n') });
}

/** Admin only, and only a shop with no orders, payments or opening due. */
export function deleteRetailer(id: number) {
  const why = !isAdmin() ? 'Admin only.' : retailerDeleteBlock(id);
  if (why) throw new Error(why);
  db.withTransactionSync(() => { db.runSync('DELETE FROM standing WHERE retailer_id = ?', id); db.runSync('DELETE FROM rates WHERE retailer_id = ?', id); db.runSync('DELETE FROM requests WHERE retailer_id = ?', id); db.runSync('DELETE FROM retailers WHERE id = ?', id); });
  changed();
}

/** Upsert by code, else by name (case-insensitive). Opening due only set on new retailers. */
/** Upsert by code, else by name. A "Usual order" column becomes the shop's standing order (products must be imported first). */
export function importRetailers(list: RetailerIn[]) {
  need('ops');
  let added = 0, updated = 0, standing = 0;
  const unmatched = new Map<string, number>();
  const prods = db.getAllSync<UsualProduct>('SELECT id, name, unit, category, per_crate FROM products');
  db.withTransactionSync(() => {
    for (const r of list) {
      const hit = (r.code && db.getFirstSync<{ id: number }>('SELECT id FROM retailers WHERE code = ? AND code != ""', r.code))
        || db.getFirstSync<{ id: number }>('SELECT id FROM retailers WHERE lower(name) = lower(?)', r.name);
      if (hit) {
        db.runSync(`UPDATE retailers SET phone = CASE WHEN ? != '' THEN ? ELSE phone END,
          area = CASE WHEN ? != '' THEN ? ELSE area END, code = CASE WHEN ? != '' THEN ? ELSE code END,
          route = CASE WHEN ? != '' THEN ? ELSE route END, route_seq = CASE WHEN ? != '' THEN ? ELSE route_seq END WHERE id = ?`,
          r.phone, r.phone, r.area, r.area, r.code, r.code, r.route ?? '', r.route ?? '', r.route ?? '', r.routeSeq ?? 0, hit.id);
        updated++;
        if (r.usual) applyUsual(hit.id, r.usual);
      } else {
        db.runSync('INSERT INTO retailers(id, name, phone, area, code, opening_due, created_at, route, route_seq) VALUES (?,?,?,?,?,?,?,?,?)',
          newId(), r.name, r.phone, r.area, r.code, r.openingDue, Date.now(), r.route ?? '', r.routeSeq ?? 0);
        added++;
        if (r.usual) applyUsual(db.getFirstSync<{ id: number }>('SELECT id FROM retailers WHERE lower(name) = lower(?)', r.name)!.id, r.usual);
      }
    }
  });
  changed();
  return { added, updated, standing, unmatched: [...unmatched].sort((a, b) => b[1] - a[1]) };

  function applyUsual(rid: number, text: string) {
    const u = usualToStanding(text, prods);
    u.unmatched.forEach((l) => unmatched.set(l, (unmatched.get(l) ?? 0) + 1));
    if (!u.lines.length) return;
    db.runSync('DELETE FROM standing WHERE retailer_id = ?', rid);
    for (const l of u.lines) db.runSync('INSERT INTO standing(retailer_id, product_id, qty) VALUES (?,?,?)', rid, l.productId, l.qty);
    standing++;
  }
}

// ---- who has which route, who runs the stock point (client 6-Dec-2026; admin sets them, settings 'route_user:<route>' / 'point_user') ----
export type Who = { id: number; name: string };
const whoOf = (k: string): Who | null => {
  try { const w = JSON.parse(db.getFirstSync<{ v: string }>('SELECT v FROM settings WHERE k = ?', k)?.v || 'null'); return w && w.id > 0 ? { id: Number(w.id), name: String(w.name || '') } : null; } catch { return null; }
};
export const routeRider = (route: string): Who | null => (route ? whoOf(`route_user:${route}`) : null);
export const pointPerson = (): Who | null => whoOf('point_user');
function setWho(k: string, w: Who | null, role: 'admin' | 'ops' = 'admin') {
  need(role);
  if (w && w.id > 0) db.runSync('INSERT OR REPLACE INTO settings(k, v) VALUES (?, ?)', k, JSON.stringify({ id: w.id, name: w.name }));
  else db.runSync('DELETE FROM settings WHERE k = ?', k);
  changed();
}
export const setRouteRider = (route: string, w: Who | null) => setWho(`route_user:${route}`, w, 'ops'); // ops too since 1.46.50
export const setPointPerson = (w: Who | null) => setWho('point_user', w);
/** Van routes (not the stock point itself) and their riders. */
export const routeRiders = () => routes().filter((r) => pointOf(r) !== MAIN_POINT).map((route) => ({ route, who: routeRider(route) }));
/** Give the day's open (not delivered) van bills to their route's rider; bills of a route with no rider are left as they are. */
export function assignByRoute(day: number) {
  need('ops');
  let n = 0;
  db.withTransactionSync(() => {
    for (const o of db.getAllSync<{ id: number; route: string; assigned_to: number }>(`SELECT o.id, r.route, o.assigned_to FROM orders o JOIN retailers r ON r.id = o.retailer_id
        WHERE o.counter = 0 AND NOT (o.note LIKE ?) AND o.created_at >= ? AND o.created_at < ? AND NOT EXISTS (SELECT 1 FROM deliveries d WHERE d.order_id = o.id)`, NEW_LIKE, day, day + DAY)) {
      const w = routeRider(o.route);
      if (w && w.id !== o.assigned_to) { db.runSync('UPDATE orders SET assigned_to = ?, assigned_name = ? WHERE id = ?', w.id, w.name, o.id); n++; }
    }
  });
  if (n) changed();
  return n;
}
/** Vans still out on `day`: van bills not yet marked delivered, by rider. Stock point sales come after the vans are done. */
export function vansOut(day: number) {
  const rows = db.getAllSync<{ name: string; route: string; total: number; open_n: number }>(`SELECT o.assigned_name name, r.route, COUNT(*) total,
      SUM(CASE WHEN EXISTS (SELECT 1 FROM deliveries d WHERE d.order_id = o.id) THEN 0 ELSE 1 END) open_n
    FROM orders o JOIN retailers r ON r.id = o.retailer_id WHERE o.counter = 0 AND o.created_at >= ? AND o.created_at < ? GROUP BY o.assigned_name, r.route`, day, day + DAY);
  const by = new Map<string, { name: string; total: number; left: number }>();
  for (const x of rows) { const k = x.name || pointOf(x.route) || 'Not assigned'; const b = by.get(k) ?? { name: k, total: 0, left: 0 }; b.total += x.total; b.left += x.open_n; by.set(k, b); }
  const list = [...by.values()];
  return { total: list.reduce((a, x) => a + x.total, 0), left: list.reduce((a, x) => a + x.left, 0), riders: list };
}

// ---- orders ----
export type Crates = { given: number; taken: number };
const noCrates: Crates = { given: 0, taken: 0 };
export type BillLine = { product: Product; qty: number; price?: number };
/** One bill per business line (1.43.0: Badam milk on its own bill, its own dues and collection). Returns the first bill's id. */
function insertOrder(retailerId: number, lines0: BillLine[], note: string, cr: Crates, at: number, counter = false, fromOrder = false, sent = false) {
  const by = new Map<BizLine, BillLine[]>();
  for (const l of lines0) { const k: BizLine = lineOf(l.product.category ?? '') === 'badam' ? 'badam' : 'amul'; /* packaged dairy stays on the Amul bill for now */ by.set(k, [...(by.get(k) ?? []), l]); }
  if (by.size <= 1) return insertOne(retailerId, lines0, note, cr, at, counter, fromOrder, [...by.keys()][0] ?? 'amul', sent);
  let first = 0;
  for (const k of (['amul', 'dairy', 'badam'] as BizLine[]).filter((x) => by.has(x))) {
    const id = insertOne(retailerId, by.get(k)!, note, first ? noCrates : cr, at, counter, fromOrder, k, sent); // crates go with the first bill
    first ||= id;
  }
  return first;
}
function insertOne(retailerId: number, lines0: BillLine[], note: string, cr: Crates, at: number, counter: boolean, fromOrder: boolean, line: BizLine, sent = false) {
  // the rate: typed on the bill, else this shop's own rate, else the product's rate
  const own = ratesOf(retailerId);
  const lines = lines0.map((l) => ({ ...l, rate: l.price ?? own.get(l.product.id) ?? l.product.price }));
  if (lines.some((l) => !(l.rate >= 0))) throw new Error('A rate must be 0 or more.');
  const total = round2(lines.reduce((s, l) => s + l.qty * l.rate, 0));
  // a shop with no route (or the route "Stock point") is served at the stock point: its bills are counter sales, never on a van
  const sr = db.getFirstSync<{ route: string }>('SELECT route FROM retailers WHERE id = ?', retailerId)?.route ?? '';
  if (pointOf(sr) === MAIN_POINT && !sent) counter = true; // `sent`: somebody takes it to the shop
  // who takes it (client 6-Dec-2026): a van bill goes to the rider of the shop's route, a stock point sale to the stock point person
  const who = counter ? pointPerson() : routeRider(sr);
  const id = newId();
  db.runSync('INSERT INTO orders(id, retailer_id, total, note, created_at, counter, by_name, assigned_to, assigned_name, line) VALUES (?,?,?,?,?,?,?,?,?,?)',
    id, retailerId, total, note, at, counter ? 1 : 0, editor, who?.id ?? 0, who?.name ?? '', line === 'amul' ? '' : line);
  for (const { product: p, qty, rate } of lines) {
    // stock never goes below 0: a bill (or a route batch, shop after shop) can only take what is there
    // only for today's bills: a bill entered later for a PAST day (the goods already went out) is never blocked by today's stock;
    // the next morning check (physical) is the stock (5-Dec-2026: back-entering 4 Dec's bills was blocked by 5 Dec's stock)
    const have = db.getFirstSync<{ stock: number }>('SELECT stock FROM products WHERE id = ?', p.id)?.stock ?? 0;
    if (!fromOrder && dayStart(at) === today0() && qty > have + 1e-9) throw new Error(`Not enough stock: ${pname(p)} has ${Math.max(0, Math.round(have * 1000) / 1000)}, this needs ${qty}. Add the GCMMF bill to stock first, or bill less.`);
    db.runSync('INSERT INTO order_items(id, order_id, product_id, name, unit, qty, price, cost) VALUES (?,?,?,?,?,?,?,?)', newId(), id, p.id, p.name, p.unit, qty, rate, p.cost ?? 0);
    db.runSync('UPDATE products SET stock = stock - ? WHERE id = ?', qty, p.id);
    rebill(p.id, at, -qty); // a bill dated before that day's morning check
  }
  if (cr.given || cr.taken) db.runSync('INSERT INTO crates(id, retailer_id, order_id, given, taken, created_at) VALUES (?,?,?,?,?,?)', newId(), retailerId, id, cr.given, cr.taken, at);
  return id;
}
/** Several orders in one go (route's standing orders). All or nothing. */
export function placeOrders(batch: { retailerId: number; lines: BillLine[] }[], note: string) {
  need('ops');
  const now = stamp();
  assertOpen(now);
  db.withTransactionSync(() => { for (const b of batch) insertOrder(b.retailerId, b.lines, note, noCrates, now); });
  changed();
}
/** `counter` = sold at the stock point: the shop collected it there, so it never goes on a van (no loading, no delivery step). */
/**
 * `who` (24-Dec-2026: "after distribution completed there might be new orders which need to be assigned to Satish or ops or any one"):
 * this person delivers it, whoever has the shop's route. Such a bill (note "New order") is never given back to the route's rider, and
 * what the shop had not ordered yet is saved as its new order too, so its orders and bills still agree. `who` = AT_LOADING (25-Dec-2026:
 * "we shall choose the rider when it got loaded in stock point"): nobody yet; it waits under Orders to load until the rider is chosen.
 */
export function placeOrder(retailerId: number, lines: BillLine[], note: string, cr: Crates = noCrates, counter = false, who: Who | null = null) {
  need(who ? 'stock' : 'ops'); // the stock point login only makes orders somebody is chosen to deliver
  let id = 0;
  const now = stamp();
  assertOpen(now);
  db.withTransactionSync(() => {
    if (!who) { id = insertOrder(retailerId, lines, note, cr, now, counter); return; }
    const day = dayStart(now), open = new Map(orderMinusBill(retailerId, day)), k = reqKey(day, nextOrderNo(retailerId, day));
    const had = new Set(db.getAllSync<{ id: number }>('SELECT id FROM orders WHERE retailer_id = ?', retailerId).map((o) => o.id));
    id = insertOrder(retailerId, lines, note ? `${NEW_NOTE}: ${note}` : NEW_NOTE, cr, now, false, false, true);
    for (const o of db.getAllSync<{ id: number }>('SELECT id FROM orders WHERE retailer_id = ?', retailerId)) if (!had.has(o.id)) // Badam milk has its own bill
      db.runSync('UPDATE orders SET assigned_to = ?, assigned_name = ? WHERE id = ?', who.id, who.name, o.id);
    for (const l of lines) {
      const more = round2(l.qty - Math.max(0, open.get(l.product.id) ?? 0));
      if (more > 0) db.runSync('INSERT INTO requests(k, retailer_id, product_id, qty, updated_at, by_name) VALUES (?,?,?,?,?,?)', k, retailerId, l.product.id, more, now, editor);
    }
  });
  changed();
  return id;
}

/**
 * The stock point's day (client 5-Dec-2026: "stock point is also a retail point and a distribution point ... it needs to be shown
 * separately"): opening + GCMMF bill +- checks + back from vans - given to vans - sold here (retail) - damaged = closing, and the
 * retail sales made here (counter bills) with the money taken for them.
 */
/**
 * Stock point stock per product for a day (client 5-Dec-2026):
 *   stock point = morning stock + later supplier receipts - van loads - counter sales + good returns.
 * The morning count already holds yesterday's closing (opening) and the GCMMF bill, so the opening is shown, not added again.
 * Bills and returns made BEFORE that product's morning check are already in the count, so only those after it are taken.
 * No morning check yet: opening + all receipts stands in for it (checked = false). Leaked packets are kept apart (not sellable).
 * Closing = the final shelf count when saved, else the sellable stock; it is the next day's opening.
 */
export function stockPointBoard(day: number) {
  const to = day + DAY, r3 = (n: number) => Math.round(n * 1000) / 1000;
  const rep = new Map(stockReport(day).map((r) => [r.p.id, r])), typedSent = sentMoves(day);
  const lastBy = (kind: string) => new Map(db.getAllSync<{ id: number; p: number; counted: number; received_count: number | null; at: number }>(
    'SELECT id, product_id p, counted, received_count, created_at at FROM stock_moves WHERE kind = ? AND counted IS NOT NULL AND created_at >= ? AND created_at < ? ORDER BY created_at, COALESCE(saved_at, 0), id', kind, day, to).map((x) => [x.p, x]));
  const mc = lastBy('mcount'), fc = lastBy('count');
  const items = db.getAllSync<{ p: number; counter: number; rider: number; qty: number; at: number }>(`SELECT i.product_id p, o.counter, o.assigned_to rider, i.qty, o.created_at at FROM order_items i
    JOIN orders o ON o.id = i.order_id WHERE i.product_id IS NOT NULL AND o.created_at >= ? AND o.created_at < ?`, day, to);
  const rets = db.getAllSync<{ p: number; qty: number; restock: number; reason: string; at: number; shop: number | null; rider: number | null }>(`SELECT r.product_id p, r.qty, r.restock, r.reason, r.created_at at,
    r.retailer_id shop, o.assigned_to rider FROM returns r
    LEFT JOIN orders o ON o.id = r.order_id AND o.counter = 0 AND o.created_at >= ? AND o.created_at < ?
    WHERE r.product_id IS NOT NULL AND r.created_at >= ? AND r.created_at < ?`, day, to, day, to);
  const direct = directRiders();
  const loads = new Map(db.getAllSync<{ k: string }>("SELECT k FROM days WHERE k LIKE ?", `given ${dayKey(day)} %`).flatMap(({ k }) => {
    const uid = Number(k.slice(k.lastIndexOf(' ') + 1));
    if (!(uid > 0) || direct.has(uid)) return [];
    const given = loadGiven(day, uid);
    if (!given?.physicallyTyped) return [];
    const saved = vanBackSaved(day, uid);
    return [[uid, { given, loaded: keyLine(given.lines), back: new Map(saved?.lines.map((line) => [line.key, line.good])) }]] as const;
  }));
  const heldNow = leakHeld(to), shared = partMoves(day);
  const gb = db.getAllSync<{ p: number; qty: number; at: number }>("SELECT product_id p, qty, created_at at FROM stock_moves WHERE kind = 'leak' AND reason = ? AND created_at >= ? AND created_at < ?", GCMMF_BACK, day, to);
  const supplierTimes = otherSupplierReceiptTimes((sql, ...params) => db.getAllSync(sql, ...params), day, to);
  const supplierReceipts = db.getAllSync<{ id: number; p: number; qty: number; at: number; reason: string }>(
    "SELECT id, product_id p, qty, created_at at, reason FROM stock_moves WHERE kind = 'recv' AND created_at >= ? AND created_at < ?", day, to)
    .filter((row) => isOtherSupplierReceipt(row.reason, row.at, supplierTimes));
  const rows = products().map((p) => {
    const r = rep.get(p.id), m = mc.get(p.id), f = fc.get(p.id), from = m?.at ?? -1, until = f?.at ?? Infinity;
    const live = (t: number) => t >= from && t < until; // after the morning check, before the final count
    const sum = (xs: { qty: number }[]) => r3(xs.reduce((a, x) => a + x.qty, 0));
    const mine = items.filter((x) => x.p === p.id && live(x.at)), back = rets.filter((x) => x.p === p.id && live(x.at));
    const opening = r?.opening ?? 0, recv = r?.recv ?? 0;
    const morning = m ? m.counted : r3(opening + recv + (typedSent.get(p.id) ?? 0)); // extra / short typed with the bill
    // A morning receipt entry already deducts bills made before the check. Put those back for each
    // rider whose physical load replaces their bills. A legacy shelf count stays the starting balance.
    const key = `p${p.id}`;
    const billedRoutes = sum(mine.filter((x) => !x.counter));
    const billedReturns = sum(back.filter((x) => x.shop != null && x.restock));
    let routes = billedRoutes, returned = billedReturns;
    for (const [uid, load] of loads) {
      if (m && m.received_count == null && load.given.first < m.at) continue;
      routes += (load.loaded.get(key) ?? 0) - sum(mine.filter((x) => !x.counter && x.rider === uid));
      returned += (load.back.get(key) ?? 0) - sum(back.filter((x) => x.restock && x.rider === uid));
      if (m?.received_count != null) {
        routes -= sum(items.filter((x) => !x.counter && x.rider === uid && x.p === p.id && x.at < m.at));
        returned -= sum(rets.filter((x) => x.restock && x.rider === uid && x.p === p.id && x.at < m.at)); // in the saved count, and in what came back on the van
      }
    }
    // a bill shared by two riders: its packets leave this stock once, or not at all when a godown rider gave them out of his own van.
    // Counted so far: with the bill (its rider's load not typed) and in the typed load of the one who gave them.
    for (const x of shared) if (x.pid === p.id) {
      const godown = (uid: number) => !!m && direct.has(uid);
      routes += x.qty * ((godown(x.to) ? 0 : 1) - (!godown(x.from) && !loads.has(x.from) ? 1 : 0) - (loads.has(x.to) ? 1 : 0));
    }
    const loadAdjustment = r3(billedRoutes - routes + returned - billedReturns);
    routes = r3(routes);
    returned = r3(returned - sum(back.filter((x) => x.shop == null)));
    const counter = sum(mine.filter((x) => x.counter));
    const leaked = sum(back.filter((x) => x.shop != null && !x.restock && /leak/i.test(x.reason)));
    const fromGcmmf = sum(gb.filter((x) => x.p === p.id && live(x.at))); // good packets given back for leaked ones (before the morning check they are in it)
    const receivedLater = m ? sum(supplierReceipts.filter((x) => x.p === p.id &&
      (!f || x.at < f.at || (x.at === f.at && x.id < f.id)) &&
      (x.at > m.at || (x.at === m.at && x.id > m.id)))) : 0;
    const sellable = r3(morning + receivedLater - routes - counter + returned + fromGcmmf);
    const held = heldNow.get(p.id) ?? 0; // leaked packets held: physical stock, not for sale
    return { id: p.id, held, physical: r3(sellable + held), name: p.name, unit: p.unit, per_crate: p.per_crate, cost: p.cost ?? 0, category: p.category, opening, recv, checked: !!m, morning, morningReceived: m?.received_count ?? null, receivedLater,
      routes, counter, returned, fromGcmmf, leaked, sellable, loadAdjustment, total: r3(sellable + leaked), closing: f ? f.counted : sellable, finalCounted: !!f };
  });
  const active = rows.filter((x) => x.checked || x.finalCounted || [x.opening, x.morning, x.receivedLater, x.routes, x.counter, x.returned, x.fromGcmmf, x.leaked, x.sellable, x.closing, x.held, x.loadAdjustment].some((v) => v !== 0));
  const add = (k: 'opening' | 'morning' | 'receivedLater' | 'routes' | 'counter' | 'returned' | 'fromGcmmf' | 'leaked' | 'sellable' | 'total' | 'closing' | 'held' | 'physical') => r3(active.reduce((a, x) => a + x[k], 0));
  return { rows: active, value: round2(active.reduce((a, x) => a + x.sellable * x.cost, 0)),
    totals: { opening: add('opening'), morning: add('morning'), receivedLater: add('receivedLater'), routes: add('routes'), counter: add('counter'), returned: add('returned'), fromGcmmf: add('fromGcmmf'), leaked: add('leaked'),
      sellable: add('sellable'), total: add('total'), closing: add('closing'), held: add('held'), physical: add('physical') }, checked: active.some((x) => x.checked) };
}

/** Metro receipts share their purchase timestamp with the stock movements, including older bills. */
export function dairyStock(day: number, rows: ReturnType<typeof stockPointBoard>['rows']) {
  const metro = new Set(db.getAllSync<{ id: number }>(`
    WITH metro_receipts AS (
      SELECT created_at FROM purchases WHERE created_at < ? GROUP BY created_at
      HAVING COUNT(*) = 1 AND MAX(CASE
        WHEN LOWER(supplier) LIKE '%metro%' OR LOWER(bill_no) LIKE 'metro/%' THEN 1 ELSE 0 END) = 1
    )
    SELECT DISTINCT m.product_id id FROM stock_moves m JOIN metro_receipts r ON r.created_at = m.created_at
    WHERE m.kind = 'recv' AND m.qty > 0`, day + DAY).map((row) => row.id));
  const products = rows.filter((row) => row.sellable !== 0 &&
    (groupOf(row.category) === 'dairy' || metro.has(row.id)));
  return {
    rows: products,
    packets: round3(products.reduce((sum, row) => sum + row.sellable, 0)),
    value: round2(products.reduce((sum, row) => sum + row.sellable * row.cost, 0)),
  };
}
// ---- orders confirmed for a delivery day (client 6-Dec-2026) ----
// After taking the shops' orders in Home step 7b, ops / admin press "Confirm orders": only then the stock point sees the packing lists.
// Kept as a 'days' row with the key "orders <date>" (closed_at = when confirmed); a day close uses the bare date key, so they never meet.
const confKey = (day: number) => `orders ${dayKey(day)}`;
/** When the orders for a delivery day were confirmed, and whether any order was changed after that (then it needs confirming again). */
export function ordersConfirmed(day: number) {
  const r = db.getFirstSync<{ closed_at: number; by_name: string }>('SELECT closed_at, by_name FROM days WHERE k = ?', confKey(day));
  if (!r) return null;
  const k = dayKey(day);
  const last = db.getFirstSync<{ t: number | null }>('SELECT MAX(updated_at) t FROM requests WHERE k = ? OR k LIKE ?', k, k + '#%')!.t ?? 0;
  return { at: r.closed_at, by: r.by_name, changed: last > r.closed_at };
}
export function confirmOrders(day: number) {
  need('ops');
  const shops = dayRequests(day);
  if (!shops.length) throw new Error('No orders for that day yet.');
  const summary = JSON.stringify({ shops: new Set(shops.map((r) => r.id)).size, packets: Math.round(shops.reduce((a, r) => a + r.packets, 0) * 1000) / 1000 });
  db.runSync('INSERT OR REPLACE INTO days(k, closed_at, by_name, summary) VALUES (?,?,?,?)', confKey(day), Date.now(), editor, summary);
  changed();
}

/**
 * Bills from the confirmed orders (client 7-Dec-2026: "make bills on confirm"). Only on the delivery day itself (bills need that
 * morning's stock): every van-route shop with an order that day and no bill yet. Stock is shared out in route order; a product short
 * 1.38.9: billed in full, the order is what the rider takes; `short` lists products past the app's stock figure. Shops over their credit limit are left out for ops (admin includes them).
 */
export function billPlan(day: number) {
  const done = orderedOn(day), P = new Map(products().map((p) => [p.id, p]));
  const left = new Map([...P.values()].map((p) => [p.id, Math.max(0, p.stock)]));
  const live = dayStart(day) === today0(); // a past day's bills are never limited by today's stock
  const shops = retailers().filter((r) => pointOf(r.route) !== MAIN_POINT && !done.has(r.id)).sort((a, b) => a.route.localeCompare(b.route) || a.route_seq - b.route_seq || a.name.localeCompare(b.name));
  const bills: { r: RetailerRow; lines: BillLine[]; total: number }[] = [], overCredit: string[] = [];
  const short = new Map<number, { name: string; need: number; billed: number }>();
  const ordered = new Map<number, number>(); // every shop's order per product (the shortage list shows the total ordered)
  for (const r of shops) {
    const want = dayOrderOf(r.id, day).filter((l) => l.product_id != null && l.qty > 0 && P.has(l.product_id));
    if (!want.length) continue;
    const own = ratesOf(r.id);
    const lines: BillLine[] = [];
    for (const l of want) {
      const p = P.get(l.product_id!)!, have = left.get(p.id) ?? 0, q = l.qty; // 1.38.9: the bill is the order in full (riders get what ops ordered)
      ordered.set(p.id, round2((ordered.get(p.id) ?? 0) + l.qty));
      if (live && q > have + 1e-9 && !short.has(p.id)) short.set(p.id, { name: pname(p), need: 0, billed: 0 }); // more than the app's stock figure
      if (q > 0) lines.push({ product: p, qty: round2(q) });
    }
    const total = round2(lines.reduce((a, l) => a + l.qty * (own.get(l.product.id) ?? l.product.price), 0));
    if (!lines.length) continue;
    if (!isAdmin() && creditOver(r.due, total, r.credit_limit) > 0) { overCredit.push(r.name); continue; }
    for (const l of lines) left.set(l.product.id, round2((left.get(l.product.id) ?? 0) - l.qty));
    bills.push({ r, lines, total });
  }
  for (const [id, sh] of short) sh.need = ordered.get(id) ?? 0;
  for (const [id, sh] of short) sh.billed = round2(bills.reduce((a, b) => a + (b.lines.find((l) => l.product.id === id)?.qty ?? 0), 0));
  return { day, bills, overCredit, short: [...short.values()], total: round2(bills.reduce((a, b) => a + b.total, 0)) };
}
/** Make the bills of billPlan in one go (all or nothing); each goes to its route's rider. */
export function makeBills(day: number) {
  need('ops');
  if (dayStart(day) > today0()) throw new Error('Bills for a later day are made on that morning, after the GCMMF bill and the ' + returnStock() + '.');
  const plan = billPlan(day);
  if (!plan.bills.length) return plan;
  const at = dayStart(day) === today0() ? stamp() : dayStart(day) + 9 * 3600e3;
  assertOpen(at);
  db.withTransactionSync(() => { for (const b of plan.bills) insertOrder(b.r.id, b.lines, '', noCrates, at, false, true); });
  changed();
  return plan;
}
/** Confirmed orders of the day still without bills (for the ops Home button). */
export const unbilledConfirmed = (day: number) => { const c = ordersConfirmed(day); return c && !c.changed ? billPlan(day) : null; };

/** Orders for a delivery day per route (shops, packets) and per product, for the ops Home summary of confirmed orders. */
export function ordersSummary(day: number) {
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const reqs = dayRequests(day), P = new Map(products().map((p) => [p.id, p]));
  const routes = new Map<string, { route: string; shops: Set<number>; packets: number }>();
  const prods = new Map<number, { id: number; name: string; unit: string; per_crate: number; qty: number }>();
  for (const r of reqs) {
    if (!r.packets) continue; // "no order today"
    const k = r.route || MAIN_POINT, o = routes.get(k) ?? { route: k, shops: new Set<number>(), packets: 0 };
    o.shops.add(r.id); o.packets = r3(o.packets + r.packets); routes.set(k, o);
    for (const l of r.lines) { const p = l.product_id != null ? P.get(l.product_id) : undefined; if (!p) continue;
      const x = prods.get(p.id) ?? { id: p.id, name: p.name, unit: p.unit, per_crate: p.per_crate, qty: 0 }; x.qty = r3(x.qty + l.qty); prods.set(p.id, x); }
  }
  const list = [...routes.values()].map((o) => ({ route: o.route, shops: o.shops.size, packets: o.packets })).sort((a, b) => a.route.localeCompare(b.route));
  return { routes: list, shops: new Set(reqs.map((r) => r.id)).size, packets: r3(list.reduce((a, x) => a + x.packets, 0)),
    products: [...prods.values()].filter((x) => x.qty > 0).sort((a, b) => b.qty - a.qty) };
}

/**
 * 1.38.5 (client 7-Dec-2026: "product wise today's orders, where can we find the differences"): per product, what the shops ordered for
 * the day, how much of it is billed (shops that have a bill that day), what is still to bill, the stock now and the shortfall
 * (still to bill - stock). Products short first. The stock is today's live stock, so it is shown for today only.
 */
export function ordersVsStock(day: number) {
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const done = orderedOn(day), P = new Map(products().map((p) => [p.id, p]));
  const m = new Map<number, { id: number; name: string; unit: string; per_crate: number; ordered: number; billed: number; toBill: number; stock: number; short: number }>();
  for (const r of dayRequests(day)) for (const l of r.lines) {
    const p = l.product_id != null ? P.get(l.product_id) : undefined; if (!p || !(l.qty > 0)) continue;
    const x = m.get(p.id) ?? { id: p.id, name: p.name, unit: p.unit, per_crate: p.per_crate, ordered: 0, billed: 0, toBill: 0, stock: r3(p.stock), short: 0 };
    x.ordered = r3(x.ordered + l.qty);
    if (done.has(r.id)) x.billed = r3(x.billed + l.qty); else x.toBill = r3(x.toBill + l.qty);
    m.set(p.id, x);
  }
  const list = [...m.values()].map((x) => ({ ...x, short: r3(Math.max(0, x.toBill - Math.max(0, x.stock))) }))
    .sort((a, b) => b.short - a.short || b.ordered - a.ordered);
  return { list, shortCount: list.filter((x) => x.short > 0).length, shops: new Set(dayRequests(day).filter((r) => r.packets > 0).map((r) => r.id)).size };
}

/**
 * 1.38.6 (client 7-Dec-2026: "where can we see the Taaza orders placed by all retailers"): every shop's order of one product for the
 * day, in route order, each order separately (order 1 or the standing order, then new orders). `same`: a new order with the same
 * quantity of this product as the shop's order 1 (maybe saved twice). `billed`: the shop has a bill that day.
 */
export function productOrders(day: number, pid: number) {
  const done = orderedOn(day), reqs = dayRequests(day);
  const qtyOf = (r: (typeof reqs)[number]) => r.lines.filter((l) => l.product_id === pid).reduce((a, l) => a + l.qty, 0);
  const first = new Map(reqs.filter((r) => r.n === 1).map((r) => [r.id, qtyOf(r)]));
  const rows = reqs.map((r) => ({ id: r.id, name: r.name, area: r.area, route: r.route || MAIN_POINT, n: r.n, at: r.at, by: r.by, qty: Math.round(qtyOf(r) * 1000) / 1000,
    same: r.n > 1 && Math.abs((first.get(r.id) ?? -1) - qtyOf(r)) < 1e-9, billed: done.has(r.id) })).filter((x) => x.qty > 0);
  // each shop's new orders right under its order 1 (dayRequests: orders 1 in route order, then new orders by time)
  const ordered = rows.filter((x) => x.n === 1).flatMap((x) => [x, ...rows.filter((y) => y.n > 1 && y.id === x.id)]);
  ordered.push(...rows.filter((y) => y.n > 1 && !ordered.includes(y)));
  const routes = [...new Set(ordered.map((x) => x.route))].map((route) => {
    const list = ordered.filter((x) => x.route === route);
    return { route, list, qty: Math.round(list.reduce((a, x) => a + x.qty, 0) * 1000) / 1000, shops: new Set(list.map((x) => x.id)).size };
  });
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  return { routes, qty: r3(rows.reduce((a, x) => a + x.qty, 0)), shops: new Set(rows.map((x) => x.id)).size, same: rows.filter((x) => x.same), sameQty: r3(rows.filter((x) => x.same).reduce((a, x) => a + x.qty, 0)) };
}

// ---- load received by the rider (client 6-Dec-2026) ----
// On My load the delivery login confirms what it received from the stock point: "Received all" or the quantities that differ.
// Kept as a 'days' row keyed "load <date> <user id>" (summary = JSON lines: what was loaded and what was received). It changes no
// stock: packets not taken stay on the shelf (the final count shows them) and a shop that gets less is marked so on delivery.
export type LoadLine = { key: string; name: string; unit: string; loaded: number; got: number };
const loadKey = (day: number, userId: number) => `load ${dayKey(day)} ${userId}`;
export function loadConfirm(day: number, userId: number, now?: { key: string; loaded: number }[]) {
  const r = db.getFirstSync<{ closed_at: number; by_name: string; summary: string }>('SELECT closed_at, by_name, summary FROM days WHERE k = ?', loadKey(day, userId));
  if (!r) return null;
  let lines: LoadLine[] = []; try { lines = JSON.parse(r.summary).lines ?? []; } catch { /* old or bad row */ }
  const diffs = lines.filter((l) => Math.abs(l.got - l.loaded) > 1e-9);
  // the load changed after confirming (a bill added / changed): confirm again
  const was = new Map(lines.map((l) => [l.key, l.loaded]));
  const changed = !!now && (now.length !== lines.length || now.some((x) => Math.abs((was.get(x.key) ?? -1) - x.loaded) > 1e-9));
  return { at: r.closed_at, by: r.by_name, lines, diffs, changed };
}
export function confirmLoad(day: number, lines: LoadLine[]) {
  if (!isDelivery() && !isOps()) throw new Error('Only the delivery login confirms its load.');
  if (!lines.length) throw new Error('Nothing loaded.');
  if (lines.some((l) => !(l.got >= 0) || !Number.isFinite(l.got))) throw new Error('Received must be 0 or more.');
  const clean = lines.map((l) => ({ key: l.key, name: l.name, unit: l.unit, loaded: l.loaded, got: Math.round(l.got * 1000) / 1000 }));
  db.runSync('INSERT OR REPLACE INTO days(k, closed_at, by_name, summary) VALUES (?,?,?,?)', loadKey(day, me), Date.now(), editor, JSON.stringify({ lines: clean }));
  changed();
}
// ---- load given by the stock point (client 7-Dec-2026): Deepika enters what she hands each rider, the rider confirms it ----
// A 'days' row keyed "given <date> <rider id>" (summary = {rider, lines}). Prefilled from the rider's bills that day, else from the
// orders for the rider's routes; extra packets (to sell on the way) are typed on top. The typed load feeds the stock-point view.
export type GivenLine = { key: string; product_id: number | null; name: string; unit: string; per_crate: number; qty: number };
const givenKey = (day: number, uid: number) => `given ${dayKey(day)} ${uid}`;
export function loadGiven(day: number, uid: number) {
  const r = db.getFirstSync<{ closed_at: number; by_name: string; summary: string }>('SELECT closed_at, by_name, summary FROM days WHERE k = ?', givenKey(day, uid));
  if (!r) return null;
  let lines: GivenLine[] = [], extra: GivenLine[] | null = null, first = r.closed_at, typed = true, physicallyTyped = false, returned: VanReturn[] = [];
  try { const j = JSON.parse(r.summary); lines = j.lines ?? []; extra = Array.isArray(j.extra) ? j.extra : null; first = Number(j.first) || r.closed_at; typed = j.typed !== false; physicallyTyped = j.typed === true; returned = Array.isArray(j.returned) ? j.returned : []; } catch { /* bad row */ }
  return { at: r.closed_at, first, by: r.by_name, lines, extra, typed, physicallyTyped, returned };
}
/** `extra` (1.43.9): the packets on top of the bills (to sell on the way), kept apart so a later change of the bills is shown alone.
 *  `typed` (1.46.0, client 18-Dec-2026: "make loading of packets manual by typing in Deepika, ops and admin"): true = the packets were
 *  counted and typed on Load to riders; false = saved by ops' "is leaving" button from the bills (still to be typed). A rider loading at
 *  the GCMMF godown is typed by ops / admin (from what the rider reads out), not by the stock point. */
export function giveLoad(day: number, uid: number, rider: string, lines: GivenLine[], extra?: GivenLine[], typed = false) {
  need('stock');
  if (typed && !isOps() && isDirectRider(uid)) throw new Error(`${rider} loads at the GCMMF godown: ops types that load.`);
  const tidy = (xs: GivenLine[]) => xs.filter((l) => l.qty > 0).map((l) => ({ key: l.key, product_id: l.product_id, name: l.name, unit: l.unit, per_crate: l.per_crate ?? 0, qty: Math.round(l.qty * 1000) / 1000 }));
  const clean = tidy(lines);
  if (!clean.length && (!typed || !lines.length)) throw new Error('Type the packets given.');
  if (lines.some((l) => !(l.qty >= 0) || !Number.isFinite(l.qty))) throw new Error('Packets must be 0 or more.');
  const was = loadGiven(day, uid);
  db.runSync('INSERT OR REPLACE INTO days(k, closed_at, by_name, summary) VALUES (?,?,?,?)', givenKey(day, uid), Date.now(), editor,
    JSON.stringify({ rider, lines: clean, ...(extra ? { extra: tidy(extra) } : {}), first: was?.first ?? Date.now(), typed, ...(was?.returned?.length ? { returned: was.returned } : {}) }));
  changed();
}
/**
 * Save the load typed on Load to riders (1.46.0): every product the rider's shops ordered must be typed, 0 allowed; packets over the
 * orders are the extra on the van (1.46.1: orders, not bills). Returns the differences: short (shown to ops, bills not changed) and extra.
 */
export function typeLoad(day: number, uid: number, rider: string, lines: GivenLine[]) {
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  if (lines.some((l) => !(l.qty >= 0) || !Number.isFinite(l.qty))) throw new Error('Type the packets loaded for every product (0 if none).');
  const exp = loadPlan(day).find((x) => x.uid === uid)?.expected ?? [];
  const typed = keyLine(lines);
  const missing = exp.filter((e) => !typed.has(e.key));
  if (missing.length) throw new Error(`Type the packets for ${missing.slice(0, 3).map((e) => e.name).join(', ')}${missing.length > 3 ? '…' : ''} (0 if none loaded).`);
  const base = keyLine(exp);
  const diffs = lines.map((l) => ({ key: l.key, name: l.name, unit: l.unit, billed: base.get(l.key) ?? 0, loaded: r3(l.qty), diff: r3(l.qty - (base.get(l.key) ?? 0)) })).filter((d) => Math.abs(d.diff) > 1e-9);
  const extra = diffs.filter((d) => d.diff > 0).map((d) => ({ ...lines.find((l) => l.key === d.key)!, qty: d.diff }));
  giveLoad(day, uid, rider, lines, extra, true);
  return { short: diffs.filter((d) => d.diff < 0), extra: diffs.filter((d) => d.diff > 0) };
}
/** Packets taken back off a van to the stock point (1.46.2): kept on the load row so the load, the rider's check and vans back follow. */
export type VanReturn = { key: string; name: string; unit: string; qty: number; at: number; by: string };
/**
 * 1.46.2 (client 18-Dec-2026: "flag the differences in the loading to riders and also add return of the packets"): packets handed back
 * from a van to the stock point (an order cut after loading, a shop that took nothing). The load given comes down by them (extra first,
 * then the rest), the rider checks the new load, and vans back expects that many less. The stock-point view uses the reduced load.
 * Stock point, ops, admin.
 */
export function returnFromVan(day: number, uid: number, rider: string, back: { key: string; qty: number }[]) {
  need('stock');
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const was = loadGiven(day, uid);
  if (!was) throw new Error(`No load saved for ${rider} yet.`);
  const take = back.filter((b) => b.qty > 0);
  if (back.some((b) => !(b.qty >= 0) || !Number.isFinite(b.qty))) throw new Error('Packets must be 0 or more.');
  if (!take.length) throw new Error('Type the packets returned.');
  const lines = was.lines.map((l) => ({ ...l })), extra = (was.extra ?? []).map((l) => ({ ...l }));
  const ret: VanReturn[] = [];
  for (const b of take) {
    const l = lines.find((x) => x.key === b.key);
    if (!l || l.qty < b.qty - 1e-9) throw new Error(`${l?.name ?? 'That product'}: only ${l?.qty ?? 0} on ${rider}'s load.`);
    l.qty = r3(l.qty - b.qty);
    const e = extra.find((x) => x.key === b.key); if (e) e.qty = r3(Math.max(0, e.qty - b.qty));
    ret.push({ key: b.key, name: l.name, unit: l.unit, qty: r3(b.qty), at: Date.now(), by: editor });
  }
  db.runSync('INSERT OR REPLACE INTO days(k, closed_at, by_name, summary) VALUES (?,?,?,?)', givenKey(day, uid), Date.now(), editor,
    JSON.stringify({ rider, lines: lines.filter((l) => l.qty > 0), extra: extra.filter((l) => l.qty > 0), first: was.first, typed: was.typed, returned: [...was.returned, ...ret] }));
  changed();
  return { packets: r3(ret.reduce((a, x) => a + x.qty, 0)) };
}
/**
 * Bills of a rider's routes that differ from the shops' orders (not delivered yet), per shop and product (1.46.2: flagged on the load
 * screens; ops corrects them with fixRiderBills).
 */
export function riderBillDiffs(day: number, uid: number, routes?: string[]) {
  const rs = new Set(routes ?? routeRiders().filter((r) => r.who?.id === uid).map((r) => r.route));
  return billMismatches(day).filter((m) => !m.delivered && rs.has(m.route));
}
/** Ops: make the open bills of a rider's routes the same as the orders (smaller first, stock back, then bigger). */
export function fixRiderBills(day: number, uid: number) {
  need('ops');
  const list = riderBillDiffs(day, uid, loadPlan(day).find((x) => x.uid === uid)?.routes);
  const short = new Set<string>();
  db.withTransactionSync(() => {
    for (const x of list) syncBillIn(x.rid, day, true);
    for (const x of list) for (const t of syncBillIn(x.rid, day).short) short.add(t);
  });
  changed();
  return { fixed: list.length, short: [...short] };
}
/** The list a rider confirms: what the stock point gave (when entered), else the rider's bills. */
export function riderLoad(day: number, uid: number) {
  const g = loadGiven(day, uid);
  const direct = isDirectRider(uid);
  if (g) return { given: g, direct, rows: g.lines.map((l) => ({ key: l.key, name: l.name, unit: l.unit, loaded: l.qty, kept: 0, back: 0 })) };
  return { given: null, direct, rows: loads(carriedOrders(day, uid).filter((o) => !o.counter)).get(uid) ?? [] };
}
/** Riders the stock point loads today: every route's rider and anyone with van bills; what is expected (bills, else orders) and the status. */
export function loadPlan(day: number) {
  const all = carriedOrders(day).filter((o) => !o.counter), os = all.filter((o) => o.assigned_to > 0);
  const P = new Map(products().map((p) => [p.id, p]));
  const riders = new Map<number, { uid: number; name: string; routes: string[] }>();
  for (const { route, who } of routeRiders()) if (who && who.id > 0) { const x = riders.get(who.id) ?? { uid: who.id, name: who.name, routes: [] }; x.routes.push(route); riders.set(who.id, x); }
  for (const o of os) { const x = riders.get(o.assigned_to) ?? { uid: o.assigned_to, name: o.assigned_name || 'Delivery', routes: [] }; const own = routeRider(o.route); /* a bill of a shop on another rider's route does not bring that whole route */ if (o.route && o.note !== VAN_NOTE && !o.note.startsWith(NEW_NOTE) && (!own || own.id === o.assigned_to) && !x.routes.includes(o.route)) x.routes.push(o.route); riders.set(o.assigned_to, x); } // selling extra to another route's shop does not take on that route
  const reqs = dayRequests(day), direct = directRiders();
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  // 1.46.1 (client 18-Dec-2026: "Load to riders is as per orders, not as per bill"): a billed shop whose order changed after its bill
  // (not delivered yet) counts at its ORDER: its bill follows the order when ops taps the leaving button / the rider delivers
  const mism = billMismatches(day).filter((m) => !m.delivered);
  return [...riders.values()].map((x) => {
    const mine = os.filter((o) => o.assigned_to === x.uid);
    const m = new Map<string, GivenLine>();
    const add = (pid: number | null, name: string, unit: string, qty: number) => {
      const p = pid != null ? P.get(pid) : undefined, key = pid != null ? `p${pid}` : `n${name}|${unit}`;
      const o = m.get(key) ?? { key, product_id: pid, name: p?.name ?? name, unit: p?.unit ?? unit, per_crate: p?.per_crate ?? 0, qty: 0 }; o.qty = r3(o.qty + qty); m.set(key, o);
    };
    // the rider's bills, plus the orders of its routes' shops that have no bill yet (bills made later replace their orders)
    const billedShops = new Set(mine.filter((o) => o.note !== VAN_NOTE).map((o) => o.retailer_id)); // an extra-from-van bill is on top of the shop's order
    for (const o of mine) for (const l of o.lines) add(l.product_id, l.name, l.unit, l.qty);
    // an order already billed on somebody else (or waiting for its rider to be chosen at loading) is theirs to deliver, not this rider's
    const theirs = new Map<string, number>();
    for (const o of all) if (o.assigned_to !== x.uid && o.note !== VAN_NOTE && (o.assigned_to > 0 || o.note.startsWith(NEW_NOTE))) for (const l of o.lines) theirs.set(`${o.retailer_id}|${l.product_id}`, (theirs.get(`${o.retailer_id}|${l.product_id}`) ?? 0) + l.qty);
    for (const r of reqs.filter((r) => x.routes.includes(r.route) && !billedShops.has(r.id))) for (const l of r.lines) {
      const p = l.product_id != null ? P.get(l.product_id) : undefined, k = `${r.id}|${l.product_id}`, off = Math.min(l.qty, theirs.get(k) ?? 0);
      if (off) theirs.set(k, (theirs.get(k) ?? 0) - off);
      if (l.qty - off > 1e-9) add(l.product_id, p?.name ?? '?', p?.unit ?? '', l.qty - off);
    }
    for (const mm of mism.filter((mm) => x.routes.includes(mm.route) && billedShops.has(mm.rid))) for (const [pid, dq] of orderMinusBill(mm.rid, day)) add(pid, P.get(pid)?.name ?? '?', P.get(pid)?.unit ?? '', dq);
    const expected = [...m.values()].filter((l) => l.qty > 0).sort((a, b) => a.name.localeCompare(b.name));
    const given = loadGiven(day, x.uid), rl = riderLoad(day, x.uid);
    const c = rl.rows.length ? loadConfirm(day, x.uid, rl.rows.map((r) => ({ key: r.key, loaded: r.loaded }))) : null;
    // extra on the van: given more than the rider's bills + the orders not billed yet (to sell on the way)
    const base = new Map(expected.map((l) => [l.key, l.qty]));
    const extra = given ? given.lines.map((l) => ({ key: l.key, name: l.name, unit: l.unit, qty: r3(l.qty - (base.get(l.key) ?? 0)) })).filter((e) => e.qty > 1e-9) : [];
    return { ...x, direct: direct.has(x.uid), from: mine.length ? 'bills' as const : 'orders' as const, expected, given, c, extra, packets: r3((given ? given.lines : expected).reduce((a, l) => a + l.qty, 0)) };
  }).filter((x) => x.expected.length || x.given).sort((a, b) => a.name.localeCompare(b.name));
}
/**
 * Packets the stock point still has to type on Load to riders because of an order given out late (1.46.30, "whatever it is, Deepika needs
 * to load the riders"): a rider with no load typed who has a new order or a bill moved from the route's rider, or a rider whose typed load is short for a bill made after it was typed
 * or not delivered yet; or a rider already delivering with no load typed. Riders loading at the GCMMF godown are typed by ops.
 */
export function loadsToType(day: number) {
  const os = carriedOrders(day).filter((o) => !o.counter && o.assigned_to > 0 && o.note !== VAN_NOTE);
  return loadPlan(day).filter((x) => !x.direct).flatMap((x) => {
    const mine = os.filter((o) => o.assigned_to === x.uid), typed = !!x.given?.typed;
    // already delivering with no load typed (25-Dec-2026): until it is typed the rider cannot give a shop the extra packets on the van
    const gone = !typed && mine.some((o) => o.delivered_at) && !vanBackSaved(day, x.uid);
    const late = mine.filter((o) => (typed ? !o.delivered_at || o.created_at > x.given!.at : o.note.startsWith(NEW_NOTE) || (routeRider(o.route)?.id ?? x.uid) !== x.uid || gone));
    const pids = new Set(late.flatMap((o) => o.lines.map((l) => l.product_id)));
    const have = keyLine(typed ? x.given!.lines : []);
    const lines = !late.length ? [] : x.expected.filter((l) => !typed || pids.has(l.product_id)).map((l) => ({ ...l, qty: Math.round((l.qty - (have.get(l.key) ?? 0)) * 1000) / 1000 })).filter((l) => l.qty > 0);
    return lines.length ? [{ uid: x.uid, name: x.name, typed, lines }] : [];
  });
}
// ---- load riders in one step (1.43.9, client 11-Dec-2026: "after receiving stock ops is getting confused giving orders to riders; the order
// keeps changing till the riders leave; make it simple") ----
// Before a rider leaves nothing is fixed: the rider's list is the live orders of its routes (and bills already made). One button when the
// rider leaves makes / corrects the bills of its routes to the orders and records the load given (bills + extra to sell on the way). An order
// changed after that shows on the rider's card as only the difference (+ give / − take back) with one button that does the same again.
const keyLine = (l: { key: string; qty: number }[]) => new Map(l.map((x) => [x.key, x.qty]));
/** A shop's order minus its van bills of the day, per product (only the products that differ). */
function orderMinusBill(rid: number, day: number) {
  const discontinued = discontinuedOrderProducts(day);
  const m = new Map<number, number>();
  for (const l of dayOrderOf(rid, day)) if (l.product_id != null && l.qty > 0) m.set(l.product_id, (m.get(l.product_id) ?? 0) + l.qty);
  for (const it of db.getAllSync<{ product_id: number | null; qty: number }>(`SELECT i.product_id, i.qty FROM order_items i JOIN orders o ON o.id = i.order_id
      WHERE o.retailer_id = ? AND o.created_at >= ? AND o.created_at < ? AND o.counter = 0 AND o.note <> ?`, rid, day, day + DAY, VAN_NOTE))
    if (it.product_id != null && !discontinued.has(it.product_id)) m.set(it.product_id, (m.get(it.product_id) ?? 0) - it.qty);
  return [...m].map(([pid, q]) => [pid, Math.round(q * 1000) / 1000] as const).filter(([, q]) => Math.abs(q) > 1e-9);
}
export function riderBoard(day: number) {
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const mism = billMismatches(day).filter((x) => !x.delivered);
  const plan = billPlan(day).bills;
  const list = loadPlan(day);
  const P = new Map(products().map((p) => [p.id, p]));
  // riders with a route but nothing yet still show (so ops sees every van)
  for (const { route, who } of routeRiders()) if (who && who.id > 0 && !list.some((x) => x.uid === who.id)) list.push({ uid: who.id, name: who.name, routes: [route], direct: isDirectRider(who.id), from: 'orders', expected: [], given: null, c: null, extra: [], packets: 0 } as any);
  for (const x of list) for (const { route, who } of routeRiders()) if (who?.id === x.uid && !x.routes.includes(route)) x.routes.push(route);
  return list.map((x) => {
    const given = x.given, extra = given?.extra ?? (given ? x.extra.map((e) => ({ key: e.key, product_id: e.key.startsWith('p') ? Number(e.key.slice(1)) : null, name: e.name, unit: e.unit, per_crate: P.get(Number(e.key.slice(1)))?.per_crate ?? 0, qty: e.qty })) : []);
    // what the rider should have now = the live list (bills + orders not billed) + the extra; given = what was handed over
    // x.expected already counts a billed shop whose order changed at its order (loadPlan)
    const want = new Map(x.expected.map((l) => [l.key, { ...l }]));
    const live = [...want.values()].filter((l) => l.qty > 1e-9).map((l) => ({ ...l })).sort((a, b) => a.name.localeCompare(b.name));
    for (const e of extra) { const w = want.get(e.key); want.set(e.key, w ? { ...w, qty: r3(w.qty + e.qty) } : { ...e }); }
    const had = keyLine(given?.lines ?? []);
    // 1.43.9 (client 11-Dec-2026: "after the rider goes around orders keep on changing"): the van cannot hand anything back, so after leaving
    // only what the van is SHORT of needs ops (send more); an order made smaller just leaves more extra on the van (sell or bring back)
    const liveMap = keyLine(live);
    const changes = given ? live.map((l) => ({ key: l.key, name: l.name, unit: l.unit, per_crate: l.per_crate, now: l.qty, given: had.get(l.key) ?? 0, diff: r3(l.qty - (had.get(l.key) ?? 0)) }))
      .filter((c) => c.diff > 1e-9) : [];
    const onVanExtra = given ? given.lines.map((l) => ({ key: l.key, name: l.name, unit: l.unit, per_crate: l.per_crate, qty: r3(l.qty - (liveMap.get(l.key) ?? 0)) })).filter((e) => e.qty > 1e-9) : [];
    const routes = new Set(x.routes);
    return { uid: x.uid, name: x.name, routes: x.routes, direct: x.direct, lines: live, packets: r3(live.reduce((a, l) => a + l.qty, 0)), extra, extraPackets: r3(extra.reduce((a, l) => a + l.qty, 0)),
      given, left: !!given, changes, onVanExtra, confirmed: x.c ? (x.c.changed ? 'again' as const : x.c.diffs.length ? 'diff' as const : 'ok' as const) : null, diffs: x.c?.diffs ?? [],
      toBill: plan.filter((b) => routes.has(b.r.route)).length, toFix: mism.filter((m) => routes.has(m.route)).length,
      billDiffs: mism.filter((m) => routes.has(m.route)), returned: given?.returned ?? [] };
  }).sort((a, b) => a.name.localeCompare(b.name));
}
/** The rider leaves (or takes a change after leaving): bills of its routes made / corrected to the orders, then the load given = its bills
 *  + `extra`. Ops. Returns what happened (bills made, bills changed, shops left out over the credit limit, products past the stock). */
export function riderLeaving(day: number, uid: number, rider: string, extra: GivenLine[]) {
  need('ops');
  if (dayStart(day) > today0()) throw new Error('Riders are loaded on the delivery day itself.');
  const routes = new Set(routeRiders().filter((r) => r.who?.id === uid).map((r) => r.route));
  const at = dayStart(day) === today0() ? stamp() : dayStart(day) + 9 * 3600e3;
  assertOpen(at);
  const plan = billPlan(day), mine = plan.bills.filter((b) => routes.has(b.r.route));
  const fix = billMismatches(day).filter((x) => !x.delivered && routes.has(x.route));
  const short = new Set<string>();
  db.withTransactionSync(() => {
    for (const x of fix) syncBillIn(x.rid, day, true);
    for (const x of fix) for (const t of syncBillIn(x.rid, day).short) short.add(t);
    for (const b of mine) insertOrder(b.r.id, b.lines, '', noCrates, at, false, true);
    // every open bill of these routes goes to this rider, but not one given to somebody else on purpose (a new order, or any bill
    // moved by hand after this rider left)
    const left = !!loadGiven(day, uid);
    for (const o of db.getAllSync<{ id: number }>(`SELECT o.id FROM orders o JOIN retailers r ON r.id = o.retailer_id WHERE o.counter = 0 AND o.created_at >= ? AND o.created_at < ?
        AND r.route IN (${[...routes].map(() => '?').join(',') || "''"}) AND NOT EXISTS (SELECT 1 FROM deliveries d WHERE d.order_id = o.id)
        AND NOT ((o.assigned_to > 0 AND ? = 1) OR o.note LIKE ?)`, day, day + DAY, ...routes, left ? 1 : 0, NEW_LIKE))
      db.runSync('UPDATE orders SET assigned_to = ?, assigned_name = ? WHERE id = ? AND assigned_to <> ?', uid, rider, o.id, uid);
  });
  for (const x of plan.short) short.add(x.name);
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const was = loadGiven(day, uid);
  let m: Map<string, GivenLine>;
  if (was) { // after leaving: what was handed over stays; only what the van is short of is added (sent more)
    m = new Map(was.lines.map((l) => [l.key, { ...l }]));
    const card = riderBoard(day).find((x) => x.uid === uid);
    for (const c of card?.changes ?? []) { const w = m.get(c.key); if (w) w.qty = r3(w.qty + c.diff); else m.set(c.key, { key: c.key, product_id: c.key.startsWith('p') ? Number(c.key.slice(1)) : null, name: c.name, unit: c.unit, per_crate: c.per_crate, qty: c.diff }); }
    const oldEx = keyLine(was.extra ?? []);
    for (const e of extra) { const dq = r3(e.qty - (oldEx.get(e.key) ?? 0)); if (Math.abs(dq) < 1e-9) continue; const w = m.get(e.key); if (w) w.qty = r3(Math.max(0, w.qty + dq)); else if (dq > 0) m.set(e.key, { ...e, qty: dq }); }
  } else {
    const me2 = loadPlan(day).find((x) => x.uid === uid);
    m = new Map((me2?.expected ?? []).map((l) => [l.key, { ...l }]));
    for (const e of extra) { const w = m.get(e.key); if (w) w.qty = r3(w.qty + e.qty); else m.set(e.key, { ...e }); }
  }
  const lines = [...m.values()].filter((l) => l.qty > 0);
  if (!lines.length) throw new Error(`Nothing to load for ${rider}: no orders on ${[...routes].join(', ') || 'its routes'}.`);
  giveLoad(day, uid, rider, lines, extra.filter((e) => e.qty > 0), !!was?.typed);
  return { made: mine.length, fixed: fix.length, overCredit: plan.overCredit.filter((n) => retailers().some((r) => r.name === n && routes.has(r.route))), short: [...short],
    packets: r3(lines.reduce((a, l) => a + l.qty, 0)) };
}
// ---- vans back after delivery (1.40.0, client 7-Dec-2026: "add after delivery physical stock also to understand the leaks or differences") ----
// When a van comes back, the stock point counts what is physically on it, per product: good packets and leaked packets.
// Should come back = what the rider took (received on My load, else given, else the bills) - what the bills sold + what shops gave back.
// Missing = should come back - good - leaked: packets lost or not accounted for on that van. Kept as a 'days' row
// "back <date> <rider id>" (summary = {rider, lines}). For typed loads, the stock-point view uses the count of good packets back.
export type BackLine = { key: string; product_id: number | null; name: string; unit: string; per_crate: number; took: number; sold: number; returned: number; leakedRet: number; expected: number; good: number | null; leaked: number | null; missing: number | null };
const backKey = (day: number, uid: number) => `back ${dayKey(day)} ${uid}`;
export function vanBackSaved(day: number, uid: number) {
  const r = db.getFirstSync<{ closed_at: number; by_name: string; summary: string }>('SELECT closed_at, by_name, summary FROM days WHERE k = ?', backKey(day, uid));
  if (!r) return null;
  let lines: { key: string; good: number; leaked: number }[] = []; try { lines = JSON.parse(r.summary).lines ?? []; } catch { /* bad row */ }
  return { at: r.closed_at, by: r.by_name, lines };
}
export function vanBackPlan(day: number, onlyRider?: number) {
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const P = new Map(products().map((p) => [p.id, p]));
  const keyOf = (pid: number | null, name: string, unit: string) => (pid != null ? `p${pid}` : `n${name}|${unit}`);
  return loadPlan(day).filter((x) => onlyRider == null || x.uid === onlyRider).map((x) => {
    const planned = keyLine(x.expected);
    const m = new Map<string, BackLine & { pending: number; van: number; unsellableRet: number; unlinkedGood: number }>();
    const get = (key: string, pid: number | null, name: string, unit: string) => {
      let o = m.get(key);
      if (!o) { const p = pid != null ? P.get(pid) : undefined; o = { key, product_id: pid, name: p?.name ?? name, unit: p?.unit ?? unit, per_crate: p?.per_crate ?? 0, took: 0, sold: 0, pending: 0, van: 0, returned: 0, unsellableRet: 0, unlinkedGood: 0, leakedRet: 0, expected: 0, good: null, leaked: null, missing: null }; m.set(key, o); }
      return o;
    };
    const pidOf = (key: string) => (key.startsWith('p') ? Number(key.slice(1)) || null : null);
    // what the rider took: received on My load, else what the stock point entered as given, else the bills
    const os = carriedOrders(day, x.uid).filter((o) => !o.counter);
    const check = x.c;
    const handedBack = check ? (x.given?.returned ?? []).filter((r) => r.at > check.at) : [];
    // An updated physical load supersedes an earlier confirmation. A hand-back alone just reduces it.
    let newLoad = false;
    if (check?.changed && x.given?.physicallyTyped && x.given.at >= check.at) {
      const previous = new Map(check.lines.map((l) => [l.key, l.loaded]));
      for (const r of handedBack) previous.set(r.key, r3((previous.get(r.key) ?? 0) - r.qty));
      const current = keyLine(x.given.lines);
      newLoad = x.given.lines.some((l) => r3(previous.get(l.key) ?? 0) !== l.qty)
        || [...previous].some(([key, qty]) => qty > 0 && !current.has(key));
    }
    if (check?.lines.length && !newLoad) {
      for (const l of check.lines) get(l.key, pidOf(l.key), l.name, l.unit).took += l.got;
      for (const r of handedBack) get(r.key, pidOf(r.key), r.name, r.unit).took -= r.qty;
    }
    else if (x.given) for (const l of x.given.lines) get(l.key, l.product_id, l.name, l.unit).took += l.qty;
    // no load typed: the van left with its bills. A bill "Extra from van" came out of those packets, it was never loaded on top of them
    else for (const o of os) if (o.note !== VAN_NOTE) for (const l of o.lines) get(keyOf(l.product_id, l.name, l.unit), l.product_id, l.name, l.unit).took += l.qty;
    for (const o of os) for (const l of o.lines) {
      const row = get(keyOf(l.product_id, l.name, l.unit), l.product_id, l.name, l.unit);
      row.sold += l.qty; if (o.note === VAN_NOTE) row.van += l.qty;
      if (!o.delivered_at) row.pending += l.left;
    }
    // packets the shops gave back on this van: returns on the rider's bills, and returns that day from its routes' shops not tied to a bill
    const ids = os.filter((o) => !o.part).map((o) => o.id), routes = x.routes; // what a shared bill gave back stays with the bill's own rider
    const rets = db.getAllSync<{ product_id: number | null; name: string; unit: string; qty: number; restock: number; reason: string; order_id: number | null; route: string | null }>(
      `SELECT x.product_id, x.name, x.unit, x.qty, x.restock, x.reason, x.order_id, r.route FROM returns x LEFT JOIN retailers r ON r.id = x.retailer_id
       WHERE x.created_at >= ? AND x.created_at < ? AND x.retailer_id IS NOT NULL`, day, day + DAY);
    for (const t of rets) {
      if (!(t.order_id != null ? ids.includes(t.order_id) : t.route != null && routes.includes(t.route))) continue;
      const o = get(keyOf(t.product_id, t.name, t.unit), t.product_id, t.name, t.unit);
      o.returned += t.qty;
      if (!t.restock) o.unsellableRet += t.qty;
      if (t.restock && t.order_id == null) o.unlinkedGood += t.qty;
      if (!t.restock && /leak/i.test(t.reason)) o.leakedRet += t.qty;
    }
    const saved = vanBackSaved(day, x.uid), sv = new Map((saved?.lines ?? []).map((l) => [l.key, l]));
    for (const l of sv.values()) {
      if (m.has(l.key) || (!l.good && !l.leaked)) continue;
      const pid = pidOf(l.key);
      const product = pid == null ? undefined : P.get(pid);
      get(l.key, pid, product?.name ?? 'Product no longer in catalogue', product?.unit ?? '');
    }
    const lines = [...m.values()].map((o) => {
      // an extra sold from the van can be a packet another shop gave back: it does not come back a second time
      const expected = r3(Math.max(0, Math.max(0, o.took - (o.sold - o.van)) + o.returned - o.van)), b = sv.get(o.key);
      const good = saved ? b?.good ?? 0 : null, leaked = saved ? b?.leaked ?? 0 : null;
      const stillToBill = r3(Math.max(0, (planned.get(o.key) ?? 0) - o.sold));
      return { ...o, took: r3(o.took), sold: r3(o.sold), returned: r3(o.returned), leakedRet: r3(o.leakedRet), expected, good, leaked, missing: saved ? r3(expected - good! - leaked!) : null, stillToBill };
    }).filter((o) => o.took || o.sold || o.returned || (o.good ?? 0) || (o.leaked ?? 0)).sort((a, b) => a.name.localeCompare(b.name));
    const sum = (f: (l: BackLine) => number) => r3(lines.reduce((a, l) => a + f(l), 0));
    return { uid: x.uid, name: x.name, routes: x.routes, saved, lines, bills: os.filter((o) => !o.part).length, open: os.filter((o) => !o.delivered_at).length,
      expected: sum((l) => l.expected), good: sum((l) => l.good ?? 0), leaked: sum((l) => l.leaked ?? 0),
      missing: sum((l) => Math.max(0, l.missing ?? 0)), extra: sum((l) => Math.max(0, -(l.missing ?? 0))) };
  }).filter((x) => x.lines.length);
}
/**
 * Who is short, product by product (client 27-Dec-2026: the whole GCMMF load comes on the godown rider's van; he delivers, gives the stock point
 * the rest, and the stock point loads the other riders). Each hand-over is checked: GCMMF's bill ± extra / short -> godown rider -> stock
 * point -> riders. short > 0 = packets missing with them, < 0 = more than there should be; null = that count is not typed yet.
 */
export type ShortStep = { uid: number; who: string; kind: 'godown' | 'rider' | 'shelf'; text: string; short: number | null };
export function shortTrail(day: number) {
  const r3 = round3, sent = gcmmfSent(day), ids = directRiders(), plan = loadPlan(day).filter((x) => ids.has(x.uid));
  const who = plan.map((x) => x.name).join(', ') || 'Godown rider', gid = plan[0]?.uid ?? [...ids][0] ?? 0;
  const billedTo = new Map(db.getAllSync<{ p: number; uid: number; q: number }>(`SELECT i.product_id p, o.assigned_to uid, SUM(i.qty) q FROM order_items i JOIN orders o ON o.id = i.order_id
    WHERE o.counter = 0 AND i.product_id IS NOT NULL AND o.created_at >= ? AND o.created_at < ? GROUP BY 1, 2`, day, day + DAY).map((x) => [`${x.p}|${x.uid}`, x.q]));
  const vans = vanBackPlan(day).filter((x) => !ids.has(x.uid)), billed = [...billedTo.keys()].some((k) => ids.has(Number(k.split('|')[1]))), now = directLoads(day).total;
  const shared = partMoves(day);
  const rows = stockPointBoard(day).rows.map((b) => {
    const steps: ShortStep[] = [], s = sent.get(b.id), sold = billed ? r3([...ids].reduce((a, uid) => a + (billedTo.get(`${b.id}|${uid}`) ?? 0), 0)) : now.get(b.id) ?? 0;
    let phantom = 0;
    if (countKey(b.name)) { /* paneer cartons are counted as one product: the bill per carton size cannot be compared */ }
    else if (s && s.g != null && s.t != null && b.recv > 0 && b.morningReceived != null) {
      const billedGave = Math.min(s.g, sold); phantom = r3(Math.max(0, s.t - billedGave)); // counted into the stock for the rider, but not with any shop
      const gave = r3(billedGave + shared.filter((x) => x.pid === b.id).reduce((a, x) => a + x.qty * (Number(ids.has(x.to)) - Number(ids.has(x.from))), 0)); // his part of a shared bill
      steps.push({ uid: gid, who, kind: 'godown', short: r3(b.recv + s.x - gave - b.morningReceived), text: `GCMMF sent ${r3(b.recv + s.x)} − shops ${gave} − given to the stock point ${b.morningReceived}` });
    } else if (b.recv > 0 && ids.size) steps.push({ uid: gid, who, kind: 'godown', short: null, text: `Not typed in ${returnStock()} yet` });
    for (const v of vans) {
      const l = v.lines.find((x) => x.key === `p${b.id}`); if (!l || !(l.took || l.sold || l.returned || l.good || l.leaked)) continue;
      steps.push({ uid: v.uid, who: v.name, kind: 'rider', short: v.saved ? r3(l.took - l.sold + l.returned - (l.good ?? 0) - (l.leaked ?? 0)) : null,
        text: `Loaded ${l.took} − shops ${l.sold}${l.returned ? ` + shops gave back ${l.returned}` : ''}${v.saved ? ` − brought back ${r3((l.good ?? 0) + (l.leaked ?? 0))}` : ' · van not counted back yet'}` });
    }
    const should = r3(b.sellable - phantom);
    if (b.checked) steps.push({ uid: 0, who: 'Stock point', kind: 'shelf', short: b.finalCounted ? r3(should - b.closing) : null, text: `Should be ${should}${b.finalCounted ? ` − counted ${b.closing}` : ' · final count not done yet'}` });
    // without the return stock his share and the stock point's cannot be told apart: say so, a missing line would read as nothing wrong
    else if ((b.recv > 0 && ids.size) || b.finalCounted) steps.push({ uid: 0, who: 'Stock point', kind: 'shelf', short: null, text: `${returnStock()} not typed: cannot be checked` });
    return { id: b.id, name: b.name, unit: b.unit, per_crate: b.per_crate, bill: b.recv, sent: s?.x ?? null, steps, off: steps.some((x) => x.short) };
  }).filter((x) => x.steps.length);
  const people = new Map<string, { who: string; short: number; more: number; waiting: number }>();
  for (const x of rows.flatMap((r) => r.steps)) {
    const p = people.get(x.who) ?? { who: x.who, short: 0, more: 0, waiting: 0 };
    if (x.short == null) p.waiting++; else if (x.short > 0) p.short = r3(p.short + x.short); else p.more = r3(p.more - x.short);
    people.set(x.who, p);
  }
  return { rows, people: [...people.values()], gcmmf: { typed: sent.size > 0, extra: r3([...sent.values()].reduce((a, x) => a + Math.max(0, x.x), 0)), short: r3([...sent.values()].reduce((a, x) => a + Math.max(0, -x.x), 0)) } };
}
/**
 * Shortage and excess per person (client 29-Dec-2026: "shortage or excess from each should be clearly shown", "it should reflect in the users",
 * "record the same from 1st January and carry forward till month end"). Packets at the shop rate: every login may see it, so never the
 * landing price. One 'days' row per day, "short <date> 0", keeps the result (working out a month from the entries is slow on a phone); it is
 * written again when a count of the day is saved, once after the day is over, and when ops open the day and it differs.
 */
export const SHORT_FROM = new Date(2027, 0, 1).getTime();
export type ShortPerson = { uid: number; who: string; kind: ShortStep['kind']; short: number; more: number; loss: number; gain: number; waiting: number;
  lines: { id: number; name: string; short: number }[] };
export type ShortDay = { people: ShortPerson[]; gcmmf: { typed: boolean; extra: number; short: number } };
const shortKey = (day: number) => `short ${dayKey(day)} 0`;
export function shortPeople(day: number, trail = shortTrail(day)): ShortDay {
  const price = new Map(products().map((p) => [p.id, p.price])), m = new Map<number, ShortPerson>();
  for (const r of trail.rows) for (const x of r.steps) {
    const p = m.get(x.uid) ?? { uid: x.uid, who: x.who, kind: x.kind, short: 0, more: 0, loss: 0, gain: 0, waiting: 0, lines: [] }, v = Math.abs(x.short ?? 0) * (price.get(r.id) ?? 0);
    if (x.short == null) p.waiting++;
    else if (x.short) { if (x.short > 0) { p.short = round3(p.short + x.short); p.loss = round2(p.loss + v); } else { p.more = round3(p.more - x.short); p.gain = round2(p.gain + v); }
      p.lines.push({ id: r.id, name: r.name, short: x.short }); }
    m.set(x.uid, p);
  }
  const order = { godown: 0, shelf: 1, rider: 2 };
  return { people: [...m.values()].sort((a, b) => order[a.kind] - order[b.kind] || a.who.localeCompare(b.who)), gcmmf: trail.gcmmf };
}
export function shortRecorded(day: number): (ShortDay & { at: number }) | null {
  const r = db.getFirstSync<{ closed_at: number; summary: string }>('SELECT closed_at, summary FROM days WHERE k = ?', shortKey(day));
  try { const x = r ? JSON.parse(r.summary) : null; return x?.people ? { people: x.people, gcmmf: x.gcmmf, at: r!.closed_at } : null; } catch { return null; }
}
const canRecordShort = () => isOps() || isStockUser();
/** Keep the day's result; true when something was written. A day nobody worked is not kept. */
export function recordShort(day: number, now = Date.now()): boolean {
  if (!canRecordShort() || dayStart(day) > today0()) return false;
  const d = shortPeople(dayStart(day)), old = shortRecorded(day), over = dayStart(day) + DAY;
  if (!d.people.length && !old) return false;
  if (old && JSON.stringify({ people: old.people, gcmmf: old.gcmmf }) === JSON.stringify(d) && (old.at >= over || now < over)) return false;
  db.runSync('INSERT OR REPLACE INTO days(k, closed_at, by_name, summary) VALUES (?,?,?,?)', shortKey(day), now, editor, JSON.stringify(d));
  changed();
  return true;
}
/** Home: yesterday once after it is over (late bills, returns), and up to `max` earlier days since SHORT_FROM that have no record. */
export function recordShortDays(max = 2) {
  if (!canRecordShort()) return 0;
  let n = 0; const y = daysBefore(today0(), 1);
  if (y >= SHORT_FROM && (shortRecorded(y)?.at ?? 0) < today0() && recordShort(y)) n++;
  for (let d = daysBefore(y, 1), i = 0; d >= SHORT_FROM && i < 31 && n < max; d = daysBefore(d, 1), i++) if (!shortRecorded(d) && recordShort(d)) n++;
  return n;
}
const shortAfter = (day: number) => { try { recordShort(day); } catch { /* the count itself is saved: the record is written again later */ } };
/** The month of `day` up to `day`: per person each day's shortage (loss) and excess (gain) and the balance carried forward; a new month starts at 0. */
export function shortMonth(day: number) {
  const d0 = dayStart(day), t = new Date(d0), first = Math.max(SHORT_FROM, new Date(t.getFullYear(), t.getMonth(), 1).getTime());
  const people = new Map<number, { uid: number; who: string; short: number; more: number; loss: number; gain: number; balance: number; notCounted: number; days: { day: number; short: number; more: number; net: number; balance: number; waiting: number }[] }>();
  let missing = 0;
  if (d0 >= SHORT_FROM) for (let x = first; x <= d0; x = dayStart(x + DAY * 1.5)) {
    const r = shortRecorded(x); if (!r) { if (x < today0()) missing++; continue; }
    for (const p of r.people) {
      const o = people.get(p.uid) ?? { uid: p.uid, who: p.who, short: 0, more: 0, loss: 0, gain: 0, balance: 0, notCounted: 0, days: [] }, net = round2(p.gain - p.loss);
      o.who = p.who; o.short = round3(o.short + p.short); o.more = round3(o.more + p.more); o.loss = round2(o.loss + p.loss); o.gain = round2(o.gain + p.gain); o.balance = round2(o.balance + net);
      if (p.waiting) o.notCounted++;
      o.days.push({ day: x, short: p.short, more: p.more, net, balance: o.balance, waiting: p.waiting }); people.set(p.uid, o);
    }
  }
  return { from: first, started: d0 >= SHORT_FROM, missing, people: [...people.values()].sort((a, b) => a.balance - b.balance) };
}
/** Which people a login sees: a rider only itself, everybody else all. */
export const seesShort = (uid: number) => !isDelivery() || uid === me;
/**
 * One product of one rider, shop by shop (1.46.56, client 31-Dec-2026: "if I press on the excess I should see the retailers product wise to
 * find the difference"): the bills behind "shops N" in shortTrail, next to what each shop took the time before. A shop that took it from
 * this rider the day before but has none now is listed with 0: a bill forgotten or put on another rider.
 */
export type ShortShop = { shop: number; name: string; qty: number; van: number; back: number; last: number | null; lastAt: number | null; open: boolean };
export function shortShops(day: number, uid: number, pid: number): ShortShop[] {
  if (!seesShort(uid) || !uid) return [];
  const m = new Map<number, ShortShop>(), get = (shop: number, name: string) => m.get(shop) ?? (m.set(shop, { shop, name, qty: 0, van: 0, back: 0, last: null, lastAt: null, open: false }), m.get(shop)!);
  const bills = (from: number) => db.getAllSync<{ shop: number; name: string; qty: number; note: string; done: number | null }>(`SELECT o.retailer_id shop, r.name, SUM(i.qty) qty, o.note, (SELECT 1 FROM deliveries d WHERE d.order_id = o.id) done
    FROM order_items i JOIN orders o ON o.id = i.order_id JOIN retailers r ON r.id = o.retailer_id WHERE o.counter = 0 AND i.product_id = ? AND o.assigned_to = ? AND o.created_at >= ? AND o.created_at < ? GROUP BY o.id`, pid, uid, from, from + DAY);
  const nameOf = (id: number) => retailer(id)?.name ?? '?', moves = partMoves(day).filter((x) => x.pid === pid), shopOf = (id: number) => order(id)!.retailer_id;
  for (const b of bills(day)) { const x = get(b.shop, b.name); x.qty = round3(x.qty + b.qty); if (b.note === VAN_NOTE) x.van = round3(x.van + b.qty); if (!b.done) x.open = true; }
  for (const x of moves) { const r = shopOf(x.order); if (x.to === uid) { const o = get(r, nameOf(r)); o.qty = round3(o.qty + x.qty); } else if (x.from === uid) { const o = get(r, nameOf(r)); o.qty = round3(o.qty - x.qty); } }
  for (const b of bills(daysBefore(day, 1))) get(b.shop, b.name);
  for (const r of db.getAllSync<{ shop: number; name: string; qty: number }>(`SELECT x.retailer_id shop, r.name, SUM(x.qty) qty FROM returns x JOIN retailers r ON r.id = x.retailer_id LEFT JOIN orders o ON o.id = x.order_id
    WHERE x.product_id = ? AND x.created_at >= ? AND x.created_at < ? GROUP BY 1`, pid, day, day + DAY)) if (m.has(r.shop)) m.get(r.shop)!.back = r.qty;
  for (const x of m.values()) {
    const p = db.getAllSync<{ at: number; qty: number }>(`SELECT o.created_at at, i.qty FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.retailer_id = ? AND i.product_id = ? AND o.created_at >= ? AND o.created_at < ? ORDER BY o.created_at DESC`, x.shop, pid, daysBefore(day, 14), day);
    if (p.length) { x.lastAt = dayStart(p[0].at); x.last = round3(p.filter((q) => dayStart(q.at) === x.lastAt).reduce((a, q) => a + q.qty, 0)); }
  }
  return [...m.values()].sort((a, b) => Number(b.qty !== b.last) - Number(a.qty !== a.last) || a.name.localeCompare(b.name));
}
/** The rider still carries open deliveries. Only deliveries that happened reduce the load. */
export function riderVanStock(day: number, uid: number) {
  const handedBack = vanBackSaved(day, uid);
  const lines = handedBack ? [] : (vanBackPlan(day, uid)[0]?.lines ?? []).map((line) => {
    const good = round3(Math.max(0, line.took - line.sold + line.pending + line.returned - line.unsellableRet));
    const available = round3(Math.max(0, good - line.pending - line.stillToBill - line.unlinkedGood));
    return { key: line.key, name: line.name, unit: line.unit, good, available, pending: round3(line.pending), unsellable: round3(line.unsellableRet) };
  }).filter((line) => line.good || line.unsellable);
  const total = round3(lines.reduce((sum, line) => sum + line.good + line.unsellable, 0));
  return { lines, total, handedBack: !!handedBack };
}
export function saveVanBack(day: number, uid: number, rider: string, lines: { key: string; good: number; leaked: number }[]) {
  need('stock');
  if (lines.some((l) => !(l.good >= 0) || !(l.leaked >= 0) || !Number.isFinite(l.good) || !Number.isFinite(l.leaked))) throw new Error('Packets must be 0 or more.');
  const clean = lines.map((l) => ({ key: l.key, good: Math.round(l.good * 1000) / 1000, leaked: Math.round(l.leaked * 1000) / 1000 }));
  db.runSync('INSERT OR REPLACE INTO days(k, closed_at, by_name, summary) VALUES (?,?,?,?)', backKey(day, uid), Date.now(), editor, JSON.stringify({ rider, lines: clean }));
  changed(); shortAfter(day);
}
/**
 * 1.38.4 (client 7-Dec-2026: "show riders the orders before bills are made"): the orders of the shops on the rider's routes that have
 * no bill yet, read only, in route order (a shop's orders that day added together). They go away as their bills are made.
 */
export function riderOrders(day: number, uid: number) {
  const routes = new Set(routeRiders().filter((r) => r.who?.id === uid).map((r) => r.route));
  if (!routes.size) return [];
  const billed = new Set(dispatchOrders(day).filter((o) => !o.counter && o.note !== VAN_NOTE).map((o) => o.retailer_id));
  const P = new Map(products().map((p) => [p.id, p]));
  const m = new Map<number, { id: number; name: string; area: string; route: string; lines: { key: string; name: string; unit: string; qty: number }[] }>();
  for (const r of dayRequests(day)) {
    if (!routes.has(r.route) || billed.has(r.id)) continue;
    const x = m.get(r.id) ?? { id: r.id, name: r.name, area: r.area, route: r.route, lines: [] };
    for (const l of r.lines) {
      const p = l.product_id != null ? P.get(l.product_id) : undefined, key = `p${l.product_id}`;
      const o = x.lines.find((y) => y.key === key);
      if (o) o.qty = Math.round((o.qty + l.qty) * 1000) / 1000; else x.lines.push({ key, name: p?.name ?? '?', unit: p?.unit ?? '', qty: l.qty });
    }
    m.set(r.id, x);
  }
  return [...m.values()].map((x) => ({ ...x, lines: x.lines.filter((l) => l.qty > 0) })).filter((x) => x.lines.length);
}
/** Every rider with a load on the day and their load check (for ops and the stock point). */
export function loadChecks(day: number) {
  return loadPlan(day).map((x) => ({ uid: x.uid, name: x.name, routes: x.routes, packets: x.packets, c: x.c, given: x.given, extra: x.extra, direct: x.direct }));
}
// ---- riders who load at the GCMMF godown (1.46.0, client 18-Dec-2026: "Ajay comes from the GCMMF godown directly to customers with the
// data sent by ops; loading and counting with Deepika is not happening") ----
// A setting (ops) lists the riders whose van is loaded at the GCMMF godown. Their packets are on the same GCMMF bill but never reach the
// stock point shelf: the stock point does not give them a load, the rider counts what GCMMF loaded on My load, and the morning check
// compares the shelf with the bill less these riders' loads. Unsold packets still come back to the stock point (vans back, final count).
const DIRECT_KEY = 'gcmmf_direct';
export function directRiders() {
  const v = db.getFirstSync<{ v: string }>('SELECT v FROM settings WHERE k = ?', DIRECT_KEY)?.v || '';
  return new Set(v.split(',').map(Number).filter((n) => n > 0));
}
export const isDirectRider = (uid: number) => directRiders().has(uid);
/**
 * The name of the morning count (client 29-Dec-2026: named after the godown rider, "<rider> return stock"): the rider takes the whole GCMMF
 * load, serves the own shops first and gives the stock point the rest, which is what is counted. The first name comes from the route riders.
 */
export const godownName = () => { const ids = directRiders(); return [...new Set(routeRiders().filter((r) => r.who && ids.has(r.who.id)).map((r) => r.who!.name.trim().split(/\s+/)[0]))].join(' + ') || 'Godown'; };
export const returnStock = () => `${godownName()} return stock`;

// ---- collection routes (1.46.4, client 19-Dec-2026: "For collection give the new user satish morning route, evening route for
// collection. Give chance to ops and admin to allot the shops"): a collection login has a morning and an evening list of shops,
// allotted by ops / admin (settings 'collect:<user id>' = {name, am: [shop ids], pm: [shop ids]}, in visit order). The collector
// sees those shops with what each owes, taps one and records the payment as usual (payments are stamped with who took them).
export type CollectSlot = 'am' | 'pm';
export type CollectRoute = { uid: number; name: string; am: number[]; pm: number[] };
const collectKey = (uid: number) => `collect:${uid}`;
const parseCollect = (uid: number, v: string | undefined): CollectRoute => {
  let o: any = null; try { o = JSON.parse(v || 'null'); } catch { /* bad row */ }
  const ids = (x: unknown) => (Array.isArray(x) ? [...new Set(x.map(Number).filter((n) => n > 0))] : []);
  return { uid, name: String(o?.name ?? ''), am: ids(o?.am), pm: ids(o?.pm) };
};
export const collectRoute = (uid: number) => parseCollect(uid, db.getFirstSync<{ v: string }>('SELECT v FROM settings WHERE k = ?', collectKey(uid))?.v);
/** A delivery login with a collection round sees amounts (it collects money); other riders never do. */
export function hasCollectRound(uid: number) { try { const c = collectRoute(uid); return c.am.length + c.pm.length > 0; } catch { return false; } }
/** 1.46.47 (client 28-Dec-2026: "only one user to see all collections"): a rider sees the shops allotted to it; every shop only with the admin's tick. */
const collectAllKey = (uid: number) => `collect_all:${uid}`;
export const collectsAll = (uid: number) => db.getFirstSync<{ v: string }>('SELECT v FROM settings WHERE k = ?', collectAllKey(uid))?.v === '1';
export function setCollectsAll(uid: number, on: boolean) {
  need('admin');
  db.runSync('INSERT OR REPLACE INTO settings(k, v) VALUES (?, ?)', collectAllKey(uid), on ? '1' : '0');
  changed();
}
/** The shops a rider who sees amounts may open from Retailers: allotted to it, on its van route, on its orders of the day. null = every shop. */
export function riderShops(day: number): Set<number> | null {
  if (!isDelivery() || !hasCollectRound(me) || collectsAll(me)) return null;
  const c = collectRoute(me), routes = new Set(routeRiders().filter((r) => r.who?.id === me).map((r) => r.route));
  return new Set([...c.am, ...c.pm, ...myShops(day), ...retailers().filter((r) => routes.has(r.route)).map((r) => r.id)]);
}
/** Every collector with shops allotted. */
export const collectRoutes = (): CollectRoute[] => db.getAllSync<{ k: string; v: string }>("SELECT k, v FROM settings WHERE k LIKE 'collect:%' ORDER BY k")
  .map((r) => parseCollect(Number(r.k.slice(8)), r.v)).filter((c) => c.uid > 0 && (c.am.length || c.pm.length));
/** Ops / admin: the shops of one collector's morning or evening round (the other round is kept). uid 0 = the PhonePe list. */
export function setCollectRoute(uid: number, name: string, slot: CollectSlot, shopIds: number[]) {
  need('ops');
  if (!(uid >= 0) || !Number.isInteger(uid)) throw new Error('Pick the collector.');
  const cur = collectRoute(uid), next = { name: name.trim() || cur.name, am: cur.am, pm: cur.pm, [slot]: [...new Set(shopIds.filter((n) => n > 0))] };
  if (!next.am.length && !next.pm.length) db.runSync('DELETE FROM settings WHERE k = ?', collectKey(uid));
  else db.runSync('INSERT OR REPLACE INTO settings(k, v) VALUES (?, ?)', collectKey(uid), JSON.stringify(next));
  changed();
}
/** Morning round till 2 pm, evening after. */
export const collectSlotNow = (at = Date.now()): CollectSlot => (new Date(at).getHours() < 14 ? 'am' : 'pm');
/** One collector's round on `day`: each shop with what it owes (older dues / this day's bills) and what was paid that day, by anyone. */
export function collectList(uid: number, slot: CollectSlot | 'all', day: number) { // 'all' (1.46.39): every shop, by name; a rider without the tick: its own rounds together
  const every = retailers(), own = collectRoute(uid);
  const ids = slot !== 'all' ? own[slot] : isDelivery() && !collectsAll(me) ? [...new Set([...own.am, ...own.pm])] : every.filter((r) => !isRetailCustomer(r)).map((r) => r.id);
  // how each shop paid: this day's payments per way, and the last one before
  const ways = new Map<number, { label: string; amount: number }[]>(), totals = new Map<string, number>();
  for (const w of db.getAllSync<{ id: number; mode: string; upi_to: string; v: number }>(`SELECT retailer_id id, mode, upi_to, SUM(amount) v FROM payments WHERE created_at >= ? AND created_at < ?
      GROUP BY retailer_id, mode, upi_to ORDER BY mode, upi_to`, day, day + DAY)) ways.set(w.id, [...(ways.get(w.id) ?? []), { label: payText(w), amount: round2(w.v) }]);
  const last = new Map(db.getAllSync<{ id: number; at: number; mode: string; upi_to: string }>(`SELECT p.retailer_id id, p.created_at at, p.mode, p.upi_to FROM payments p
      JOIN (SELECT retailer_id r, MAX(created_at) m FROM payments WHERE created_at < ? GROUP BY retailer_id) x ON x.r = p.retailer_id AND x.m = p.created_at`, day).map((x) => [x.id, { at: x.at, label: payText(x) }]));
  const rs = new Map(every.map((r) => [r.id, r])), split = dueSplitMap(day);
  const paid = new Map(db.getAllSync<{ id: number; v: number; who: string }>(`SELECT retailer_id id, SUM(amount) v, GROUP_CONCAT(DISTINCT by_name) who FROM payments
      WHERE created_at >= ? AND created_at < ? GROUP BY retailer_id`, day, day + DAY).map((x) => [x.id, x]));
  const shops = ids.map((id) => rs.get(id)).filter((r): r is RetailerRow => !!r).map((r) => {
    const sp = split.get(r.id) ?? { prev: 0, today: 0, billed: 0 }, p = paid.get(r.id);
    return { id: r.id, name: r.name, area: r.area, route: r.route, phone: r.phone, due: round2(r.due), prev: round2(sp.prev), today: round2(sp.today), todayPaid: sp.billed > 0 && sp.today < 1, paid: round2(p?.v ?? 0), paidBy: p?.who ?? '', how: ways.get(r.id) ?? [], last: last.get(r.id) ?? null };
  });
  for (const x of shops) for (const w of x.how) totals.set(w.label, round2((totals.get(w.label) ?? 0) + w.amount));
  return { shops, ways: [...totals].map(([label, amount]) => ({ label, amount })), due: round2(shops.reduce((a, x) => a + Math.max(0, x.due), 0)), paid: round2(shops.reduce((a, x) => a + x.paid, 0)),
    open: shops.filter((x) => x.due >= 1).length, missing: ids.length - shops.length };
}
// ---- PhonePe shops (1.46.5, client 19-Dec-2026: "Others are in Phone pay route" → "Yes, build the PhonePe list"): shops that pay by
// PhonePe themselves, nobody collects. Kept as collection "round" 0 (settings 'collect:0', morning list; ops may save it, as any
// collect:<n>). The list shows what each owes and when it last paid: one that owes and has not paid for PHONEPE_LATE days stands out.
export const PHONEPE = 0, PHONEPE_LATE = 3;
export const phonepeShops = () => collectRoute(PHONEPE).am;
export const setPhonepeShops = (ids: number[]) => setCollectRoute(PHONEPE, 'PhonePe', 'am', ids);
export function phonepeList(day: number) {
  const ids = phonepeShops(), end = day + DAY;
  const rs = new Map(retailers().map((r) => [r.id, r])), split = dueSplitMap(day);
  const last = new Map(db.getAllSync<{ id: number; at: number; amount: number; mode: string; upi_to: string }>(`SELECT p.retailer_id id, p.created_at at, p.amount, p.mode, p.upi_to FROM payments p
      WHERE p.created_at < ? AND p.created_at = (SELECT MAX(q.created_at) FROM payments q WHERE q.retailer_id = p.retailer_id AND q.created_at < ?)`, end, end).map((x) => [x.id, x]));
  const bill = new Map(db.getAllSync<{ id: number; at: number }>('SELECT retailer_id id, MAX(created_at) at FROM orders WHERE created_at < ? GROUP BY retailer_id', end).map((x) => [x.id, x.at]));
  const paidToday = new Map(db.getAllSync<{ id: number; v: number }>('SELECT retailer_id id, SUM(amount) v FROM payments WHERE created_at >= ? AND created_at < ? GROUP BY retailer_id', day, end).map((x) => [x.id, x.v]));
  const shops = ids.map((id) => rs.get(id)).filter((r): r is RetailerRow => !!r).map((r) => {
    const sp = split.get(r.id) ?? { prev: 0, today: 0, billed: 0 }, lp = last.get(r.id) ?? null;
    const days = lp ? Math.max(0, Math.round((dayStart(day) - dayStart(lp.at)) / DAY)) : null; // days since the last payment (0 = today)
    const late = r.due >= 1 && (days == null || days >= PHONEPE_LATE);
    return { id: r.id, name: r.name, route: r.route, due: round2(r.due), prev: round2(sp.prev), today: round2(sp.today), todayPaid: sp.billed > 0 && sp.today < 1, paidToday: round2(paidToday.get(r.id) ?? 0),
      lastPaid: lp ? { at: lp.at, amount: round2(lp.amount), mode: payText(lp) } : null, days, lastBill: bill.get(r.id) ?? null, late };
  }).sort((a, b) => Number(b.late) - Number(a.late) || Number(b.due >= 1) - Number(a.due >= 1) || (b.days ?? 1e9) - (a.days ?? 1e9) || b.due - a.due); // not paying, then owing (longest unpaid first), then the rest
  return { shops, due: round2(shops.reduce((a, x) => a + Math.max(0, x.due), 0)), paidToday: round2(shops.reduce((a, x) => a + x.paidToday, 0)),
    late: shops.filter((x) => x.late).length, lateDue: round2(shops.filter((x) => x.late).reduce((a, x) => a + x.due, 0)), missing: ids.length - shops.length };
}

/** What the logged-in collector took on `day` (payments stamped with their name). */
export const collectedBy = (name: string, day: number) => round2(db.getFirstSync<{ v: number }>('SELECT COALESCE(SUM(amount), 0) v FROM payments WHERE by_name = ? AND created_at >= ? AND created_at < ?', name, day, day + DAY)!.v);
export function setDirectRider(uid: number, on: boolean) {
  need('ops');
  const s = directRiders(); if (on) s.add(uid); else s.delete(uid);
  db.runSync('INSERT OR REPLACE INTO settings(k, v) VALUES (?, ?)', DIRECT_KEY, [...s].sort((a, b) => a - b).join(','));
  changed();
}
/**
 * What the godown riders took from GCMMF on `day`, per product id: the rider's count on My load when done, else the load saved when
 * ops tapped "is leaving", else its bills + the orders of its routes not billed yet. With where each rider's number came from (for the morning check).
 */
export function directLoads(day: number) {
  // guess = the part nobody typed or counted: taken from the orders / bills, which can be more than GCMMF sent (see godownTook)
  const ids = directRiders(), total = new Map<number, number>(), guess = new Map<number, number>();
  const plan = loadPlan(day).filter((x) => ids.has(x.uid)), riders = plan.map((x) => {
    // the load ops typed (what GCMMF put on the van) unless the rider counted it differently after; else the rider's count, even if the
    // bills changed after it (orders changed after leaving do not change what GCMMF put on the van)
    const typed = !!x.given?.typed, riderAfter = !!(x.c && x.c.lines.length && (!typed || (!x.c.changed && x.c.at >= x.given!.at)));
    const counted = riderAfter;
    const lines = counted ? x.c!.lines.map((l) => ({ key: l.key, qty: l.got })) : (x.given ? x.given.lines : x.expected).map((l) => ({ key: l.key, qty: l.qty }));
    for (const l of lines) { const pid = l.key.startsWith('p') ? Number(l.key.slice(1)) : NaN; if (!(pid > 0 && l.qty > 0)) continue;
      total.set(pid, round3((total.get(pid) ?? 0) + l.qty)); if (!counted && !typed) guess.set(pid, round3((guess.get(pid) ?? 0) + l.qty)); }
    return { uid: x.uid, name: x.name, from: counted ? 'counted' as const : typed ? 'typed' as const : x.given ? 'loaded' as const : x.from, packets: round3(lines.reduce((a, l) => a + l.qty, 0)) };
  });
  // shared bills: the check adds these loads and takes off the bills, so both must hold the same: the bill stays whole with its own rider here
  const seen = new Map(plan.map((x, i) => [x.uid, riders[i].from === 'counted' ? x.c!.at : x.given ? x.given.at : Infinity]));
  for (const x of partMoves(day)) for (const [uid, sign] of [[x.to, -1], [x.from, 1]] as const) {
    const t = seen.get(uid); if (t == null) continue;
    const n = sign * (t === Infinity ? x.qty : partAt(x.part, x.to, x.pid, t)); if (!n) continue;
    total.set(x.pid, round3(Math.max(0, (total.get(x.pid) ?? 0) + n))); if (guess.has(x.pid)) guess.set(x.pid, round3(Math.max(0, guess.get(x.pid)! + n)));
  }
  // shops billed to the rider after the morning check are served from the stock point: those packets were never on the godown van
  for (const [id, x] of gcmmfSent(day)) if (x.g != null && guess.has(id) && (total.get(id) ?? 0) > x.g) {
    const cut = Math.min(guess.get(id)!, total.get(id)! - x.g); total.set(id, round3(total.get(id)! - cut)); guess.set(id, round3(guess.get(id)! - cut)); }
  return { total, guess, riders };
}
/**
 * What GCMMF really sent against its bill, per product (days row "gcmmf <date> 0", typed in the morning check): x = packets extra (+) or short (−),
 * g = the godown riders' orders at the first morning check, t = what the check took for them.
 */
const sentRowKey = (day: number) => `gcmmf ${dayKey(day)} 0`;
// b = typed with the bill (2-Jan-2027), so before the morning check: g and t come with the check
export type GcmmfSent = { id: number; x: number; g?: number; t?: number; b?: 1 };
export function gcmmfSent(day: number): Map<number, GcmmfSent> {
  const r = db.getFirstSync<{ summary: string }>('SELECT summary FROM days WHERE k = ?', sentRowKey(day));
  try { return new Map((JSON.parse(r?.summary ?? '{}').lines ?? []).map((l: GcmmfSent) => [l.id, l])); } catch { return new Map(); }
}
export function saveGcmmfSent(day: number, lines: GcmmfSent[]) {
  need('stock');
  if (lines.some((l) => ![l.x, l.g, l.t].every(Number.isFinite) || l.g! < 0 || l.t! < 0)) throw new Error('Packets must be numbers.');
  const m = gcmmfSent(day);
  for (const l of lines) m.set(l.id, { ...l, g: m.get(l.id)?.g ?? l.g, ...(m.get(l.id)?.b ? { b: 1 as const } : {}) });
  db.runSync('INSERT OR REPLACE INTO days(k, closed_at, by_name, summary) VALUES (?,?,?,?)', sentRowKey(day), Date.now(), editor, JSON.stringify({ lines: [...m.values()] }));
  changed(); shortAfter(day);
}
/**
 * Extra / short crates typed right after the bill (client 2-Jan-2027: "products will be scanned and taken into stock; if any changes, added or
 * decreased; then bills are made; after that stock is checked physically"). The stock follows at once: a morning entry without a count (counted
 * null), which the return stock, a real count, settles by itself. A product already counted that day keeps its counted stock: only what
 * GCMMF sent is noted, for the shortages. Typed again = the new figure, never added on top.
 */
export const sentMoves = (day: number) => new Map(db.getAllSync<{ p: number; q: number }>(`SELECT product_id p, ROUND(SUM(qty), 3) q FROM stock_moves WHERE kind = 'mcount' AND counted IS NULL
  AND reason IN ('Extra from GCMMF', 'Short from GCMMF') AND created_at >= ? AND created_at < ? GROUP BY product_id`, day, day + DAY).map((r) => [r.p, r.q]));
/** The products of the day's GCMMF bills with what was typed: x null = nothing typed. */
export function gcmmfExtraList(day: number) {
  const q = new Map<number, number>(), sent = gcmmfSent(day), P = new Map(products().map((p) => [p.id, p]));
  for (const b of purchasesOn(day)) for (const l of purchaseLines(b.id!)?.lines ?? []) q.set(l.product_id, round3((q.get(l.product_id) ?? 0) + l.qty));
  for (const [id, s] of sent) if (s.b && s.x && !q.has(id)) q.set(id, 0); // the bill was taken out of stock afterwards
  return [...q].flatMap(([id, bill]) => { const p = P.get(id); return p ? [{ id, name: p.name, unit: p.unit, per_crate: p.per_crate, bill, x: sent.get(id)?.b ? sent.get(id)!.x : null }] : []; }).sort((a, b) => a.name.localeCompare(b.name));
}
export function saveGcmmfExtra(day: number, lines: { id: number; x: number }[]) {
  need('stock'); const at = stamp(); assertOpen(at);
  if (dayStart(at) !== dayStart(day)) throw new Error('Open the day of the bill first.');
  const list = new Map(gcmmfExtraList(day).map((r) => [r.id, r]));
  for (const l of lines) { const r = list.get(l.id);
    if (!r) throw new Error('This product is not on the GCMMF bill of this day.');
    if (!Number.isFinite(l.x)) throw new Error('Packets must be numbers.');
    if (r.bill + l.x < 0) throw new Error(`${r.name}: short ${-l.x}, but the bill has only ${r.bill}.`); }
  const m = gcmmfSent(day), had = sentMoves(day), counted = new Set([...shelfCountsOn(day, true), ...shelfCountsOn(day)].map((c) => c.product_id));
  db.withTransactionSync(() => {
    for (const l of lines) {
      const x = round3(l.x), d = counted.has(l.id) ? 0 : round3(x - (had.get(l.id) ?? 0));
      m.set(l.id, { ...m.get(l.id), id: l.id, x, b: 1 });
      if (d) { db.runSync('UPDATE products SET stock = stock + ? WHERE id = ?', d, l.id); move(l.id, 'mcount', d, at, null, d > 0 ? 'Extra from GCMMF' : 'Short from GCMMF'); }
    }
    db.runSync('INSERT OR REPLACE INTO days(k, closed_at, by_name, summary) VALUES (?,?,?,?)', sentRowKey(day), Date.now(), editor, JSON.stringify({ lines: [...m.values()] }));
  });
  changed(); shortAfter(day);
}
/**
 * What the godown riders took of a product, seen from the shelf. 27-Dec-2026: the rider's shops had ordered 588 and GCMMF billed 492, so with
 * 24 on the shelf the morning check saved 120 packets that never came, and the realised profit opened thousands too high. A guess from
 * the orders never takes more than the bill leaves after the shelf (also when the orders are below the bill: 160 ordered, 39 on the shelf,
 * bill 180 made 19 extra; the order was cut later); a load typed or counted at the godown is used as it is.
 */
export function godownTook(total: number, guess: number, bill: number, shelf: number) {
  if (!(bill > 0) || !(guess > 0)) return total;
  const sure = total - guess;
  return round3(sure + Math.min(guess, Math.max(0, bill - sure - shelf)));
}

// ---- packing per auto (client 6-Dec-2026) ----
/**
 * What the stock point packs for each auto before it comes in: the routes named "... Auto" (Murthy Auto, Ganesh Auto). Per route, every
 * product's total from the shops' orders for that delivery day: the orders taken the evening before in Home step 7b (standing orders
 * filled in). 1.37.3 (client: "7b should be taken"): only the orders, never the bills; the Home shows today's and tomorrow's.
 */
export function autoPackLists(day = workDay()) {
  const routes = db.getAllSync<{ route: string }>("SELECT DISTINCT route FROM retailers WHERE route <> '' ORDER BY route").map((r) => r.route).filter((r) => /auto/i.test(r));
  const reqs = dayRequests(day);
  const P = new Map(products().map((p) => [p.id, p]));
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  return routes.map((route) => {
    const pending = reqs.filter((r) => r.route === route);
    const m = new Map<string, { id: number | null; name: string; unit: string; per_crate: number; category: string; qty: number }>();
    const add = (pid: number | null, name: string, unit: string, qty: number) => {
      const p = pid != null ? P.get(pid) : undefined, k = pid != null ? String(pid) : `${name}|${unit}`;
      const o = m.get(k) ?? { id: pid, name: p?.name ?? name, unit: p?.unit ?? unit, per_crate: p?.per_crate ?? 0, category: p?.category ?? '', qty: 0 };
      o.qty = r3(o.qty + qty); m.set(k, o);
    };
    for (const r of pending) for (const l of r.lines) { const p = l.product_id != null ? P.get(l.product_id) : undefined; add(l.product_id, p?.name ?? '?', p?.unit ?? '', l.qty); }
    const lines = [...m.values()].filter((x) => x.qty > 0).sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
    return { route, rider: routeRider(route)?.name ?? '', orders: pending.length, shops: new Set(pending.map((r) => r.id)).size,
      lines, packets: r3(lines.reduce((a, x) => a + x.qty, 0)) };
  });
}

// ---- leaked packets held (client 6-Dec-2026) ----
// A leaked packet stays in the PHYSICAL stock (kept apart, not for sale) until GCMMF replaces it or it is destroyed.
// In: leaked packets brought back from shops (a return with a leak reason, not put back on the shelf) and shelf counts short with the
// reason Leak (netted per product, day and count, so a count put right the same day does not add any). Out: a 'leak' stock entry
// (qty 0, so the good stock never changes; counted = packets; reason = Sent to GCMMF / Destroyed; 'Replaced by GCMMF' in 1.37.x).
// 1.37.2 (client): leaked packets are first SENT to GCMMF; the good packets GCMMF gives back days later are a 'leak' entry with
// reason Received from GCMMF, counted 0 and qty = packets: they go INTO the good (and physical) stock that day, extra ones included.
export const LEAK_OUT = ['Sent to GCMMF', 'Destroyed'] as const;
export const GCMMF_SENT = 'Sent to GCMMF', GCMMF_BACK = 'Received from GCMMF';
/** Morning check extra with this reason (client 6-Dec-2026) = good packets GCMMF sent in place of leaked ones: they count as received from GCMMF. */
export const LEAK_RETURN = 'Leaked packets return';
/** Morning-check extras with the reason Leaked packets return, netted per product and day (a check put right the same day nets). */
function leakReturns(from = 0, to = Number.MAX_SAFE_INTEGER) {
  const g = new Map<string, { p: number; at: number; net: number; ret: number }>();
  for (const x of db.getAllSync<{ p: number; qty: number; reason: string; at: number }>(
    "SELECT product_id p, qty, reason, created_at at FROM stock_moves WHERE kind = 'mcount' AND created_at >= ? AND created_at < ? ORDER BY created_at", from, to)) {
    const k = `${x.p}|${dayStart(x.at)}`, o = g.get(k) ?? { p: x.p, at: x.at, net: 0, ret: 0 };
    o.net += x.qty; if (x.qty > 0 && x.reason === LEAK_RETURN) o.ret += x.qty; o.at = x.at; g.set(k, o);
  }
  return [...g.values()].filter((o) => o.net > 1e-9 && o.ret > 0).map((o) => ({ p: o.p, at: o.at, qty: Math.round(Math.min(o.net, o.ret) * 1000) / 1000 }));
}
export function leakHeld(at = dayEnd() + 1) {
  const r3 = (n: number) => Math.round(n * 1000) / 1000, m = new Map<number, number>();
  const add = (p: number, q: number) => m.set(p, r3((m.get(p) ?? 0) + q));
  for (const r of db.getAllSync<{ p: number; q: number }>(`SELECT product_id p, SUM(qty) q FROM returns WHERE product_id IS NOT NULL AND retailer_id IS NOT NULL
      AND restock = 0 AND LOWER(reason) LIKE '%leak%' AND created_at < ? GROUP BY product_id`, at)) add(r.p, r.q);
  const g = new Map<string, { p: number; net: number; leak: number }>();
  for (const x of db.getAllSync<{ p: number; kind: string; qty: number; reason: string; at: number }>(
    "SELECT product_id p, kind, qty, reason, created_at at FROM stock_moves WHERE kind IN ('count', 'mcount') AND created_at < ?", at)) {
    const k = `${x.p}|${dayStart(x.at)}|${x.kind}`, o = g.get(k) ?? { p: x.p, net: 0, leak: 0 };
    o.net += x.qty; if (x.qty < 0 && /leak/i.test(x.reason)) o.leak += -x.qty; g.set(k, o);
  }
  for (const o of g.values()) if (o.net < -1e-9 && o.leak > 0) add(o.p, Math.min(-o.net, o.leak));
  for (const r of db.getAllSync<{ p: number; q: number }>("SELECT product_id p, SUM(counted) q FROM stock_moves WHERE kind = 'leak' AND created_at < ? GROUP BY product_id", at)) add(r.p, -r.q);
  return m;
}
/** Products with leaked packets held now (or at the end of `day`). */
export function leakedList(day = workDay()) {
  const h = leakHeld(dayStart(day) + DAY);
  return products().filter((p) => (h.get(p.id) ?? 0) > 1e-9).map((p) => ({ id: p.id, name: p.name, unit: p.unit, per_crate: p.per_crate, cost: p.cost ?? 0, held: h.get(p.id)! }));
}
/** Leaked packets sent to GCMMF / destroyed: they leave the physical stock (sent ones wait for GCMMF's good packets: withGcmmf). */
export function clearLeak(productId: number, qty: number, how: string) {
  need('stock');
  if (!(LEAK_OUT as readonly string[]).includes(how)) throw new Error('Choose Sent to GCMMF or Destroyed.');
  const held = leakHeld(dayEnd() + 1).get(productId) ?? 0; // the whole working day: a closing count is dated 23:59:59
  if (!(qty > 0)) throw new Error('Type how many packets.');
  if (qty > held + 1e-9) throw new Error(`Only ${held} leaked packets of this product are held.`);
  const at = stamp(); assertOpen(at);
  move(productId, 'leak', 0, at, Math.round(qty * 1000) / 1000, how);
  changed();
}
/**
 * Leaked packets found at the stock point, outside a shelf count (e.g. 2 packets on top of the counted good stock): they go INTO leaked
 * held without changing the good stock (a 'leak' entry with counted = -packets).
 */
export function addLeak(productId: number, qty: number) {
  need('stock');
  if (!(qty > 0)) throw new Error('Type how many packets.');
  const at = stamp(); assertOpen(at);
  move(productId, 'leak', 0, at, -Math.round(qty * 1000) / 1000, 'Found leaked');
  changed();
}
/** Leaked packets sent to GCMMF and not yet given back as good packets, per product (extra packets given back never go below 0). */
export function withGcmmf() {
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const rows = db.getAllSync<{ p: number; sent: number; back: number; last: number }>(`SELECT product_id p, SUM(CASE WHEN reason = ? THEN counted ELSE 0 END) sent,
    SUM(CASE WHEN reason = ? THEN qty ELSE 0 END) back, MAX(CASE WHEN reason = ? THEN created_at END) last FROM stock_moves WHERE kind = 'leak' GROUP BY product_id`, GCMMF_SENT, GCMMF_BACK, GCMMF_SENT);
  const P = new Map(products().map((p) => [p.id, p]));
  const mret = new Map<number, number>();
  for (const x of leakReturns()) mret.set(x.p, r3((mret.get(x.p) ?? 0) + x.qty));
  return rows.map((r) => ({ ...r, waiting: r3(r.sent - r.back - (mret.get(r.p) ?? 0)) })).filter((r) => r.waiting > 1e-9 && P.has(r.p))
    .map((r) => { const p = P.get(r.p)!; return { id: p.id, name: p.name, unit: p.unit, per_crate: p.per_crate, waiting: r.waiting, last: r.last }; })
    .sort((a, b) => a.name.localeCompare(b.name));
}
/** Good packets GCMMF gave back for leaked ones (any number, extra included): added to the good stock now, like a stock-in. */
export function receiveFromGcmmf(productId: number, qty: number) {
  need('stock');
  if (!(qty > 0) || !Number.isFinite(qty)) throw new Error('Type how many packets GCMMF gave back.');
  if (!products().some((p) => p.id === productId)) throw new Error('Product not found.');
  const at = stamp(); assertOpen(at);
  const q = Math.round(qty * 1000) / 1000;
  db.withTransactionSync(() => {
    db.runSync('UPDATE products SET stock = stock + ? WHERE id = ?', q, productId);
    move(productId, 'leak', q, at, 0, GCMMF_BACK);
    // today's final count already saved (dated 23:59:59, later than now): the packets came after it, so they go on top of what was counted,
    // or that count (the stock by construction) would take them off again
    const c = db.getFirstSync<{ id: number }>("SELECT id FROM stock_moves WHERE product_id = ? AND kind = 'count' AND counted IS NOT NULL AND created_at > ? AND created_at < ? ORDER BY created_at DESC, COALESCE(saved_at, 0) DESC, id DESC LIMIT 1",
      productId, at, dayStart(at) + DAY);
    if (c) db.runSync('UPDATE stock_moves SET counted = ROUND(counted + ?, 3) WHERE id = ?', q, c.id);
  });
  changed();
}
/** Good packets received from GCMMF for leaked ones over [from, to) (in the stock entries they sit with the corrections). */
export const gcmmfBack = (from: number, to: number) => Math.round(db.getFirstSync<{ q: number }>(
  "SELECT COALESCE(SUM(qty), 0) q FROM stock_moves WHERE kind = 'leak' AND reason = ? AND created_at >= ? AND created_at < ?", GCMMF_BACK, from, to)!.q * 1000) / 1000;
/** Leaked packets in and out over [from, to), newest first. */
export function leakLog(from: number, to: number) {
  const ins = db.getAllSync<{ at: number; name: string; unit: string; qty: number; who: string }>(`SELECT x.created_at at, p.name, p.unit, x.qty, r.name who FROM returns x
    JOIN products p ON p.id = x.product_id JOIN retailers r ON r.id = x.retailer_id WHERE x.restock = 0 AND LOWER(x.reason) LIKE '%leak%' AND x.created_at >= ? AND x.created_at < ?`, from, to)
    .map((x) => ({ ...x, kind: 'in' as const, how: `Back from ${x.who}` }));
  // shelf counts short with the reason Leak, netted per product, day and count (a count put right the same day shows the true number)
  const g = new Map<string, { at: number; name: string; unit: string; net: number; leak: number }>();
  for (const x of db.getAllSync<{ at: number; name: string; unit: string; qty: number; reason: string; p: number; kind: string }>(`SELECT m.created_at at, p.name, p.unit, m.qty, m.reason,
      m.product_id p, m.kind FROM stock_moves m JOIN products p ON p.id = m.product_id WHERE m.kind IN ('count', 'mcount') AND m.created_at >= ? AND m.created_at < ? ORDER BY m.created_at`, from, to)) {
    const k = `${x.p}|${dayStart(x.at)}|${x.kind}`, o = g.get(k) ?? { at: x.at, name: x.name, unit: x.unit, net: 0, leak: 0 };
    o.net += x.qty; if (x.qty < 0 && /leak/i.test(x.reason)) o.leak += -x.qty; o.at = x.at; g.set(k, o);
  }
  const shelf = [...g.values()].filter((o) => o.net < -1e-9 && o.leak > 0)
    .map((o) => ({ at: o.at, name: o.name, unit: o.unit, qty: Math.round(Math.min(-o.net, o.leak) * 1000) / 1000, kind: 'in' as const, how: 'Found leaked in a shelf count' }));
  const outs = db.getAllSync<{ at: number; name: string; unit: string; qty: number; how: string }>(`SELECT m.created_at at, p.name, p.unit, m.counted qty, m.reason how FROM stock_moves m
    JOIN products p ON p.id = m.product_id WHERE m.kind = 'leak' AND m.reason <> ? AND m.created_at >= ? AND m.created_at < ?`, GCMMF_BACK, from, to)
    .map((x) => (x.qty < 0 ? { ...x, qty: -x.qty, kind: 'in' as const, how: x.how || 'Found leaked' } : { ...x, kind: 'out' as const })); // counted < 0 = found (in)
  const back = db.getAllSync<{ at: number; name: string; unit: string; qty: number; how: string }>(`SELECT m.created_at at, p.name, p.unit, m.qty, m.reason how FROM stock_moves m
    JOIN products p ON p.id = m.product_id WHERE m.kind = 'leak' AND m.reason = ? AND m.created_at >= ? AND m.created_at < ?`, GCMMF_BACK, from, to)
    .map((x) => ({ ...x, kind: 'good' as const, how: 'Good packets received from GCMMF (added to good stock)' }));
  const P = new Map(products().map((p) => [p.id, p]));
  const mret = leakReturns(from, to).filter((x) => P.has(x.p)).map((x) => ({ at: x.at, name: P.get(x.p)!.name, unit: P.get(x.p)!.unit, qty: x.qty, kind: 'good' as const,
    how: 'Leaked packets return (extra in the ' + returnStock() + ': good stock)' }));
  return [...ins, ...shelf, ...outs, ...back, ...mret].sort((a, b) => b.at - a.at);
}
/** The dashboard's money for a day: sales, collected, pending (older + this day's), and the balances last typed in Close the day. */
export function dashMoney(day: number) {
  const to = day + DAY;
  const sales = round2(db.getFirstSync<{ t: number }>('SELECT COALESCE(SUM(total), 0) t FROM orders WHERE created_at >= ? AND created_at < ?', day, to)!.t);
  const collected = round2(db.getFirstSync<{ t: number }>('SELECT COALESCE(SUM(amount), 0) t FROM payments WHERE created_at >= ? AND created_at < ?', day, to)!.t);
  const split = duesSplit(day), cash = cashAsOf(day), bank = bankAsOf(day), gb = gcmmfBalanceAsOf(day);
  const crates = crateAccount().days.filter((x) => x.closing != null && x.k <= dayKey(day)).pop() ?? null;
  return { sales, collected, pendingOld: round2(split.prev), pendingToday: round2(split.today), pending: round2(split.prev + split.today),
    bank: bank?.bank ?? null, bankDay: bank?.k ?? null, cash: cash?.cash ?? null, cashDay: cash?.k ?? null, gcmmf: gb?.balance ?? null, gcmmfDay: gb?.k ?? null,
    crates: crates?.closing ?? null, cratesDay: crates?.k ?? null, shopCrates: cratesWithShops(to) };
}
export function stockPointStatement(day: number) {
  const to = day + DAY, g = stockPointsDay(day).godown;
  const retail = db.getAllSync<{ id: number; shop: string; total: number; at: number; by_name: string; qty: number }>(`SELECT o.id, r.name shop, o.total, o.created_at at, o.by_name,
      (SELECT COALESCE(SUM(qty), 0) FROM order_items WHERE order_id = o.id) qty FROM orders o JOIN retailers r ON r.id = o.retailer_id
    WHERE o.counter = 1 AND o.created_at >= ? AND o.created_at < ? ORDER BY o.created_at DESC`, day, to);
  const retailQty = Math.round(retail.reduce((a, x) => a + x.qty, 0) * 1000) / 1000;
  const paid = db.getAllSync<{ mode: string; t: number }>(`SELECT mode, SUM(amount) t FROM payments WHERE note = 'Sale at stock point' AND created_at >= ? AND created_at < ? GROUP BY mode`, day, to);
  const sales = round2(retail.reduce((a, x) => a + x.total, 0)), got = round2(paid.reduce((a, x) => a + x.t, 0));
  return { g, toVans: Math.round((g.out - retailQty) * 1000) / 1000, retailQty, retail, sales, cash: round2(paid.find((p) => p.mode === 'Cash')?.t ?? 0),
    upi: round2(paid.find((p) => p.mode === 'UPI')?.t ?? 0), credit: round2(Math.max(0, sales - got)) };
}
/** Van bills before today's morning check: a warning only, never a block (client 5-Dec-2026: "tallying should not block any process"). */
export const morningCheckPending = () => isWorkToday() && db.getFirstSync<{ n: number }>("SELECT COUNT(*) n FROM stock_moves WHERE kind = 'mcount' AND counted IS NOT NULL AND created_at >= ?", today0())!.n === 0;
export const morningWarn = () => returnStock() + ' is not saved yet. Bills made now use the stock the app expects, not the counted shelf. Count the shelf first if you can.';
/** The nameless walk-in customer of the old counter: its past bills stay, nothing new is sold to it (26-Dec-2026: the stock point is wholesale). */
export const isWalkIn = (r: { name: string }) => /counter sale|walk.?in/i.test(r.name);
export const RETAIL_AREA = 'Retail customer';
/** Named people at the stock point (1.43.5), kept apart from the shops: in practice the staff, who take a packet on their own due. */
export const isRetailCustomer = (r: { area: string; name: string }) => r.area === RETAIL_AREA || isWalkIn(r); // the old walk-in counter goes with them
export const isStaffBuyer = (r: { area: string; name: string }) => isRetailCustomer(r) && !isWalkIn(r);
/** Who can buy at the stock point: retailers (those with no van route, who collect here, first) and the staff list; never a walk-in. */
export function stockPointBuyers() {
  const here = (r: RetailerRow) => Number(pointOf(r.route) === MAIN_POINT), all = retailers();
  return { shops: all.filter((r) => !isRetailCustomer(r)).sort((a, b) => here(b) - here(a) || a.name.localeCompare(b.name)), staff: all.filter(isStaffBuyer).sort((a, b) => a.name.localeCompare(b.name)) };
}
/**
 * Sale at the stock point (admin, ops, stock login; client 5-Dec-2026): a counter bill (never on a van) and, unless on credit, the
 * money received for it, in one go. Stock goes down at once like any bill.
 */
export function stockPointSale(retailerId: number, lines: BillLine[], pay: { mode: 'Cash' | 'UPI' | 'Credit'; amount: number; to?: string }) {
  need('stock');
  if (!lines.length) throw new Error('Add at least one product.');
  if (lines.some((l) => !(l.qty > 0))) throw new Error('Quantities must be more than 0.');
  if (pay.mode !== 'Credit' && !(pay.amount >= 0)) throw new Error('Amount received must be 0 or more.');
  const who = retailer(retailerId);
  if (who && isWalkIn(who)) throw new Error('The Uttamam stock point sells only to retailers. Choose the shop.');
  const now = stamp();
  assertOpen(now);
  let id = 0;
  db.withTransactionSync(() => {
    id = insertOrder(retailerId, lines, 'Sale at stock point', noCrates, now, true);
    if (pay.mode !== 'Credit' && pay.amount > 0) {
      // money received goes to each line's bill in turn (Amul first), any extra to the last one
      const bills = db.getAllSync<{ total: number; line: string }>("SELECT total, line FROM orders WHERE retailer_id = ? AND created_at = ? AND note = 'Sale at stock point' ORDER BY line", retailerId, now);
      let left = round2(pay.amount);
      bills.forEach((b, i) => {
        const a = i === bills.length - 1 ? left : Math.min(left, b.total);
        left = round2(left - a);
        if (a > 0) db.runSync('INSERT INTO payments(id, retailer_id, amount, mode, note, created_at, by_name, line, upi_to) VALUES (?,?,?,?,?,?,?,?,?)', newId(), retailerId, round2(a), pay.mode, 'Sale at stock point', now, editor, b.line, pay.mode === 'UPI' ? pay.to ?? '' : '');
      });
    }
  });
  changed();
  return { id, total: db.getFirstSync<{ total: number }>('SELECT total FROM orders WHERE id = ?', id)!.total };
}

/** Cancel an order: stock goes back, due drops. */
export function deleteOrder(id: number) {
  need('ops');
  const od = order(id);
  const block = od && orderBlock(od);
  if (block) throw new Error(block);
  const done = !!db.getFirstSync('SELECT 1 FROM deliveries WHERE order_id = ? UNION ALL SELECT 1 FROM returns WHERE order_id = ?', id, id);
  // a delivered bill (admin; ops too since 24-Dec-2026): its delivery mark and returns go with it, so stock and dues are as if it was never made
  db.withTransactionSync(() => {
    for (const r of db.getAllSync<Return>('SELECT * FROM returns WHERE order_id = ? AND restock = 1', id)) rebill(r.product_id, r.created_at, -r.qty);
    if (done) { db.runSync('DELETE FROM returns WHERE order_id = ?', id); db.runSync('DELETE FROM deliveries WHERE order_id = ?', id); }
    for (const it of db.getAllSync<Item>('SELECT * FROM order_items WHERE order_id = ?', id))
      if (it.product_id) { db.runSync('UPDATE products SET stock = stock + ? WHERE id = ?', it.qty, it.product_id); if (od) rebill(it.product_id, od.created_at, it.qty); }
    db.runSync('DELETE FROM crates WHERE order_id = ?', id); db.runSync('DELETE FROM order_items WHERE order_id = ?', id);
    db.runSync('DELETE FROM orders WHERE id = ?', id);
  });
  changed();
}

export const order = (id: number) => db.getFirstSync<Order>('SELECT * FROM orders WHERE id = ?', id);
export const deliveryOf = (orderId: number) => db.getFirstSync<{ user_id: number; at: number; lat: number | null; lng: number | null }>('SELECT user_id, at, lat, lng FROM deliveries WHERE order_id = ? ORDER BY at LIMIT 1', orderId);
export const orderItems = (id: number) => db.getAllSync<Item>('SELECT * FROM order_items WHERE order_id = ?', id);
/** A shop's bills; a delivery login sees only the bills given to it. */
export const ordersOf = (rid: number) => isDelivery()
  ? db.getAllSync<Order>('SELECT * FROM orders WHERE retailer_id = ? AND assigned_to = ? ORDER BY created_at DESC', rid, me)
  : db.getAllSync<Order>('SELECT * FROM orders WHERE retailer_id = ? ORDER BY created_at DESC', rid);

/** Confirmed deliveries for a shop while taking payment. A collector can review shops on either of their rounds. */
export function collectionDeliveries(rid: number, day: number) {
  if (isDelivery()) {
    const { am, pm } = collectRoute(me);
    if (!am.includes(rid) && !pm.includes(rid)) return null;
  } else if (!isOps()) return null;

  const deliveries = db.getAllSync<{ id: number; at: number; line: string }>(`
    SELECT o.id, MIN(d.at) at, o.line
    FROM orders o JOIN deliveries d ON d.order_id = o.id
    WHERE o.retailer_id = ?
    GROUP BY o.id
    HAVING MIN(d.at) >= ? AND MIN(d.at) < ?
    ORDER BY at DESC, o.id DESC`, rid, day, day + DAY);
  return deliveries.map((delivery) => ({
    ...delivery,
    lines: orderLines(delivery.id).map(({ id, name, unit, left, returned, price }) => ({
      id, name, unit, kept: left, returned, amount: round2(left * price),
    })),
  }));
}

// ---- routes + standing orders ----
export type Saved = { product_id: number | null; qty: number };
export const routes = () => db.getAllSync<{ route: string }>("SELECT DISTINCT route FROM retailers WHERE route != '' ORDER BY route").map((r) => r.route);
export const standingOf = (rid: number) => db.getAllSync<Saved>('SELECT product_id, qty FROM standing WHERE retailer_id = ?', rid);
export function setStanding(rid: number, lines: { product: Product; qty: number }[]) {
  need('ops');
  db.withTransactionSync(() => {
    db.runSync('DELETE FROM standing WHERE retailer_id = ?', rid);
    for (const l of lines) if (l.qty > 0) db.runSync('INSERT INTO standing(retailer_id, product_id, qty) VALUES (?,?,?)', rid, l.product.id, l.qty);
  });
  changed();
}
export const lastOrderOf = (rid: number) => db.getAllSync<Saved>(
  'SELECT product_id, qty FROM order_items WHERE order_id = (SELECT id FROM orders WHERE retailer_id = ? ORDER BY created_at DESC LIMIT 1)', rid);
/** Per shop: standing order lines and last order lines with names, for the route list. */
export function usualAll() {
  const m = new Map<number, { standing: { name: string; qty: number; product_id: number }[]; last: { name: string; qty: number }[] }>();
  const get = (id: number) => m.get(id) ?? (m.set(id, { standing: [], last: [] }), m.get(id)!);
  for (const x of db.getAllSync<{ rid: number; product_id: number; name: string; qty: number }>('SELECT s.retailer_id rid, s.product_id, p.name, s.qty FROM standing s JOIN products p ON p.id = s.product_id ORDER BY p.name'))
    get(x.rid).standing.push(x);
  for (const x of db.getAllSync<{ rid: number; name: string; qty: number }>(`SELECT o.retailer_id rid, i.name, i.qty FROM order_items i JOIN orders o ON o.id = i.order_id
      WHERE o.id IN (SELECT id FROM orders o2 WHERE o2.created_at = (SELECT MAX(created_at) FROM orders o3 WHERE o3.retailer_id = o2.retailer_id))`))
    get(x.rid).last.push(x);
  return m;
}
export const billsOn = (rid: number, day: number) => db.getAllSync<{ id: number; total: number }>('SELECT id, total FROM orders WHERE retailer_id = ? AND created_at >= ? AND created_at < ? ORDER BY created_at', rid, day, day + DAY);
export const orderedSince = (t: number) => new Set(db.getAllSync<{ id: number }>('SELECT DISTINCT retailer_id id FROM orders WHERE created_at >= ?', t).map((r) => r.id));

// ---- crates (trays) ----
export function addCrates(retailerId: number, cr: Crates) {
  const now = stamp();
  assertOpen(now);
  db.runSync('INSERT INTO crates(id, retailer_id, given, taken, created_at) VALUES (?,?,?,?,?)', newId(), retailerId, cr.given, cr.taken, now);
  changed();
}
export function deleteCrates(id: number) {
  if (!isAdmin()) throw new Error('Admin only.');
  db.runSync('DELETE FROM crates WHERE id = ?', id);
  changed();
}
export const cratesOf = (rid: number) => db.getAllSync<Crate>('SELECT * FROM crates WHERE retailer_id = ? ORDER BY created_at DESC', rid);
export const cratesOfOrder = (oid: number) => db.getFirstSync<Crates>('SELECT COALESCE(SUM(given),0) given, COALESCE(SUM(taken),0) taken FROM crates WHERE order_id = ?', oid)!;
export const cratesBetween = (from: number, to: number) => db.getFirstSync<Crates>('SELECT COALESCE(SUM(given),0) given, COALESCE(SUM(taken),0) taken FROM crates WHERE created_at >= ? AND created_at < ?', from, to)!;

// ---- payments ----
/** How a shop can pay (1.46.39, client 26-Dec-2026: "a column to identify how retailer transferred, by cash, UPI to a person, UPI to BOI").
 *  The mode stays 'UPI' for every report; upi_to says which account it went to. The person's name is in Business details. */
export type PayWay = { label: string; mode: string; to: string };
export const payText = (p: { mode: string; upi_to?: string | null }) => (p.mode === 'UPI' && p.upi_to ? `UPI to ${p.upi_to}` : p.mode);
export function payWays(): PayWay[] {
  const who = (db.getFirstSync<{ v: string }>("SELECT v FROM settings WHERE k = 'upi_person'")?.v ?? '').trim() || 'owner';
  return [{ mode: 'Cash', to: '' }, { mode: 'UPI', to: who }, { mode: 'UPI', to: 'BOI' }].map((w) => ({ ...w, label: payText({ mode: w.mode, upi_to: w.to }) }));
}
/** `line`: which business the money is for (1.43.0: Amul / Badam milk, collected and banked apart). */
export function addPayment(retailerId: number, amount: number, mode: string, note: string, line: BizLine = 'amul', upiTo = '') {
  const now = stamp();
  assertOpen(now);
  db.runSync('INSERT INTO payments(id, retailer_id, amount, mode, note, created_at, by_name, line, upi_to) VALUES (?,?,?,?,?,?,?,?,?)', newId(), retailerId, round2(amount), mode, note, now, editor, line === 'amul' ? '' : line, mode === 'UPI' ? upiTo : '');
  changed();
}
/** The stock point login enters what a shop paid (1.46.52, client 29-Dec-2026: "she also need to take cash and entry upi also"), only with the
 *  admin's "sees all shops' collection" tick. Cash is then with her; UPI stays with the account it went to. */
export function addShopPay(retailerId: number, amount: number, w: { mode: string; to: string }, line: BizLine = 'amul') {
  if (!isOps() && !(isStockUser() && collectsAll(me))) need('ops');
  if (!retailer(retailerId)) throw new Error('Shop not found.');
  if (!(amount > 0)) throw new Error('Type the amount.');
  if (w.mode !== 'Cash' && !(w.mode === 'UPI' && w.to.trim())) throw new Error('Choose cash, or the account the UPI went to.');
  addPayment(retailerId, amount, w.mode, '', line, w.to.trim());
}
/** A shop's payments of the working day and the day before, newest first (so the same one is not entered twice). */
export const recentPays = (retailerId: number, day = workDay()) => db.getAllSync<{ id: number; at: number; amount: number; mode: string; upi_to: string; by: string }>(
  'SELECT id, created_at at, amount, mode, upi_to, by_name by FROM payments WHERE retailer_id = ? AND created_at >= ? AND created_at < ? ORDER BY created_at DESC', retailerId, daysBefore(day, 1), day + DAY);
export function deletePayment(id: number) {
  need('ops');
  const p = db.getFirstSync<{ created_at: number }>('SELECT created_at FROM payments WHERE id = ?', id);
  if (p) assertOpen(p.created_at); // a previous day's payment: frozen
  db.runSync('DELETE FROM payments WHERE id = ?', id); changed();
}
/** 1.41.0 (client 7-Dec-2026: "22 payments received by Prasad might be cash or UPI"): ops switch a payment between Cash and UPI on an open day. */
export const setPaymentMode = (id: number, mode: 'Cash' | 'UPI', upiTo = '') => markPayments([id], { label: '', mode, to: upiTo });
/** 1.46.41: every payment since 1 December by shop; `open` = its UPI payments with no account said. Most to mark first. */
export const MARK_FROM = new Date(2026, 11, 1).getTime();
export type MarkShop = { id: number; name: string; route: string; how: { label: string; amount: number }[]; // how: the totals, cash / UPI to whom
  pays: { id: number; at: number; amount: number; mode: string; upi_to: string }[]; open: { id: number; amount: number }[] };
export function paymentsToMark(): MarkShop[] {
  const m = new Map<number, MarkShop>();
  for (const p of db.getAllSync<{ id: number; at: number; amount: number; mode: string; upi_to: string; rid: number; name: string; route: string }>(`SELECT p.id, p.created_at at, p.amount, p.mode, p.upi_to, r.id rid, r.name, r.route
      FROM payments p JOIN retailers r ON r.id = p.retailer_id WHERE p.created_at >= ? ORDER BY p.created_at DESC`, MARK_FROM)) {
    const x = m.get(p.rid) ?? { id: p.rid, name: p.name, route: p.route || MAIN_POINT, how: [], pays: [], open: [] }; m.set(p.rid, x);
    x.pays.push(p); if (p.mode === 'UPI' && !p.upi_to) x.open.push(p);
    const l = p.mode === 'UPI' && !p.upi_to ? 'UPI, account not said' : payText(p), h = x.how.find((y) => y.label === l); if (h) h.amount = round2(h.amount + p.amount); else x.how.push({ label: l, amount: p.amount });
  }
  const t = (x: MarkShop) => x.open.reduce((a, p) => a + p.amount, 0);
  return [...m.values()].sort((a, b) => t(b) - t(a) || a.name.localeCompare(b.name));
}
/** Who may say how a payment of an earlier day was made, given by the admin (26-Dec-2026: "for old data I can make done through ops",
 *  "give the same to [the collector]"): 'ops' = every ops login, or one delivery login's id. Never the amount, shop or date. */
export const markAllowed = (who: 'ops' | number) => db.getFirstSync<{ v: string }>('SELECT v FROM settings WHERE k = ?', `mark_old:${who}`)?.v === '1';
export function setMarkAllowed(who: 'ops' | number, on: boolean) { need('admin'); db.runSync('INSERT OR REPLACE INTO settings(k, v) VALUES (?, ?)', `mark_old:${who}`, on ? '1' : '0'); changed(); }
export const canMarkOld = () => isAdmin() || (isOps() ? markAllowed('ops') : isDelivery() && markAllowed(me));
/** May open "How each shop paid": ops (today's payments always), and a delivery login the admin allowed. */
export const canMarkPays = () => isOps() || canMarkOld();
/** Say how several payments were paid: all or none (a frozen day in it: the admin, or ops when the admin allowed it). */
export function markPayments(ids: number[], w: PayWay) {
  if (!canMarkPays()) need('ops');
  if (w.mode !== 'Cash' && w.mode !== 'UPI') throw new Error('Cash or UPI.');
  const to = w.mode === 'UPI' ? w.to : '', todo: number[] = [], old = canMarkOld();
  for (const id of ids) { // everything is checked before anything is changed
    const p = db.getFirstSync<{ created_at: number; mode: string; upi_to: string; by_name: string }>('SELECT created_at, mode, upi_to, by_name FROM payments WHERE id = ?', id);
    if (!p) throw new Error('Payment not found.');
    if (p.mode === w.mode && p.upi_to === to) continue;
    if (!(old && p.created_at >= MARK_FROM && (p.mode === 'Cash' || p.mode === 'UPI'))) assertOpen(p.created_at); // a closed or earlier day
    if (isDelivery() && (p.mode === 'Cash' ? p.by_name === editor : p.upi_to === editor)) throw new Error('This money is counted with you. Ask ops or admin to change it.'); // nobody takes money off their own name
    todo.push(id);
  }
  if (!todo.length) return;
  db.withTransactionSync(() => { for (const id of todo) db.runSync('UPDATE payments SET mode = ?, upi_to = ? WHERE id = ?', w.mode, to, id); });
  changed();
}
/** A day's payments (Cash / UPI to check), newest first, with the shop and who entered it. */
export const paymentsOn = (day: number) => db.getAllSync<{ id: number; amount: number; mode: string; upi_to: string; at: number; by: string; note: string; shop: string; route: string }>(
  `SELECT p.id, p.amount, p.mode, p.upi_to, p.created_at at, p.by_name by, p.note, r.name shop, r.route FROM payments p JOIN retailers r ON r.id = p.retailer_id
   WHERE p.created_at >= ? AND p.created_at < ? ORDER BY p.created_at DESC`, day, day + DAY);
/** A shop's due per business line (1.43.0): bills less returns less payments of that line; Amul (with the opening due) is the rest of
 * the shop's due. Only lines the shop has used. */
export function duesByLine(rid: number, totalDue: number) {
  const q = (sql: string) => new Map(db.getAllSync<{ l: string; v: number }>(sql, rid).map((x) => [lineKey(x.l), x.v]));
  const billed = q("SELECT COALESCE(line, '') l, SUM(total) v FROM orders WHERE retailer_id = ? GROUP BY 1");
  const back = q("SELECT COALESCE(o.line, '') l, SUM(rt.qty * rt.price) v FROM returns rt LEFT JOIN orders o ON o.id = rt.order_id WHERE rt.retailer_id = ? GROUP BY 1");
  const paid = q("SELECT COALESCE(line, '') l, SUM(amount) v FROM payments WHERE retailer_id = ? GROUP BY 1");
  const other = (['dairy', 'badam'] as BizLine[]).filter((l) => billed.has(l) || paid.has(l))
    .map((l) => ({ line: l, name: LINES[l].name, due: round2((billed.get(l) ?? 0) - (back.get(l) ?? 0) - (paid.get(l) ?? 0)) }));
  if (!other.length) return [];
  return [{ line: 'amul' as BizLine, name: LINES.amul.name, due: round2(totalDue - other.reduce((x, o) => x + o.due, 0)) }, ...other];
}
/** Has any shop ever had a Badam milk bill or payment, or is there a Badam milk product? Then the forms offer the line choice. */
export const hasBadam = () => !!db.getFirstSync("SELECT 1 FROM products WHERE LOWER(category) LIKE 'badam%' UNION ALL SELECT 1 FROM orders WHERE line = 'badam' LIMIT 1");
/** Money collected on a day per business line (1.43.0), cash and UPI apart, with the bank each line's money goes to. Only when
 *  there is more than Amul (a Badam milk product or bill), else []. */
export function collectedByLine(day: number) {
  if (!hasBadam()) return [];
  const rows = db.getAllSync<{ l: string; cash: number; upi: number }>(`SELECT COALESCE(line, '') l, ROUND(SUM(CASE WHEN LOWER(mode) LIKE '%cash%' THEN amount ELSE 0 END), 2) cash,
    ROUND(SUM(CASE WHEN LOWER(mode) LIKE '%cash%' THEN 0 ELSE amount END), 2) upi FROM payments WHERE created_at >= ? AND created_at < ? GROUP BY 1`, day, day + DAY);
  return (['amul', 'badam'] as BizLine[]).map((l) => {
    const xs = rows.filter((r) => (lineKey(r.l) === 'badam') === (l === 'badam'));
    const cash = round2(xs.reduce((a, r) => a + r.cash, 0)), upi = round2(xs.reduce((a, r) => a + r.upi, 0));
    return { line: l, name: LINES[l].name, bank: LINES[l].bank, cash, upi, total: round2(cash + upi) };
  });
}
/**
 * 1.43.8 (client 10-Dec-2026: "Give dashboard separately for badam milk"; bottles only, started 8-Dec): the Badam milk line on a day and
 * since it started: bottles received from Uttamam and their cost, bills to shops (bottles, sales, landing cost, profit), returns, money
 * collected (cash / UPI into Central Bank), dues still with shops, paid to Uttamam (Bank -> out "Uttamam") and what is still owed to
 * Uttamam, and the bottles on hand at landing price.
 */
export function badamDash(day: number) {
  const end = day + DAY;
  const prods = db.getAllSync<{ id: number; name: string; cost: number; price: number; mrp: number; stock: number }>("SELECT id, name, cost, price, mrp, stock FROM products WHERE LOWER(category) LIKE 'badam%' ORDER BY name");
  const ids = prods.map((p) => p.id), inIds = ids.length ? `(${ids.join(',')})` : '(NULL)';
  const cost = new Map(prods.map((p) => [p.id, p.cost ?? 0]));
  const first = db.getFirstSync<{ t: number | null }>(`SELECT MIN(t) t FROM (SELECT MIN(created_at) t FROM orders WHERE line = 'badam' UNION ALL SELECT MIN(created_at) FROM payments WHERE line = 'badam'
    UNION ALL SELECT MIN(created_at) FROM stock_moves WHERE product_id IN ${inIds} AND kind = 'recv' UNION ALL SELECT MIN(at) FROM transfers WHERE to_acct = 'Uttamam')`)!.t;
  const from = first != null ? dayStart(first) : day;
  const span = (a: number, b: number) => {
    const recv = db.getAllSync<{ p: number; q: number }>(`SELECT product_id p, SUM(qty) q FROM stock_moves WHERE kind = 'recv' AND product_id IN ${inIds} AND created_at >= ? AND created_at < ? GROUP BY 1`, a, b);
    const items = db.getFirstSync<{ q: number; v: number; c: number }>(`SELECT COALESCE(SUM(i.qty), 0) q, COALESCE(SUM(i.qty * i.price), 0) v, COALESCE(SUM(i.qty * COALESCE(NULLIF(i.cost, 0), p.cost, 0)), 0) c
      FROM order_items i JOIN orders o ON o.id = i.order_id LEFT JOIN products p ON p.id = i.product_id WHERE i.product_id IN ${inIds} AND o.created_at >= ? AND o.created_at < ?`, a, b)!;
    const sales = db.getFirstSync<{ v: number; n: number }>("SELECT COALESCE(SUM(total), 0) v, COUNT(*) n FROM orders WHERE line = 'badam' AND created_at >= ? AND created_at < ?", a, b)!;
    const back = db.getFirstSync<{ q: number; v: number; c: number }>(`SELECT COALESCE(SUM(qty), 0) q, COALESCE(SUM(qty * price), 0) v, COALESCE(SUM(qty * COALESCE(NULLIF(cost, 0), 0)), 0) c FROM returns
      WHERE product_id IN ${inIds} AND created_at >= ? AND created_at < ?`, a, b)!;
    const pay = db.getFirstSync<{ cash: number; upi: number }>(`SELECT COALESCE(SUM(CASE WHEN LOWER(mode) LIKE '%cash%' THEN amount ELSE 0 END), 0) cash,
      COALESCE(SUM(CASE WHEN LOWER(mode) LIKE '%cash%' THEN 0 ELSE amount END), 0) upi FROM payments WHERE line = 'badam' AND created_at >= ? AND created_at < ?`, a, b)!;
    const paidU = db.getFirstSync<{ v: number }>("SELECT COALESCE(SUM(amount), 0) v FROM transfers WHERE to_acct = 'Uttamam' AND kind != 'deposit' AND at >= ? AND at < ?", a, b)!.v;
    const recvQ = recv.reduce((x, r) => x + r.q, 0), recvV = recv.reduce((x, r) => x + r.q * (cost.get(r.p) ?? 0), 0);
    const salesNet = round2(sales.v - back.v), costNet = round2(items.c - back.c);
    return { received: round2(recvQ), receivedValue: round2(recvV), bills: sales.n, bottles: round2(items.q - back.q), sales: salesNet, cost: costNet, profit: round2(salesNet - costNet),
      returned: round2(back.q), cash: round2(pay.cash), upi: round2(pay.upi), collected: round2(pay.cash + pay.upi), paidUttamam: round2(paidU) };
  };
  const today = span(day, end), total = span(from, end);
  // dues: Badam bills less returns less Badam payments, per shop, up to the end of the day
  const shops = db.getAllSync<{ id: number; name: string; route: string; due: number }>(`SELECT r.id, r.name, r.route,
      ROUND(COALESCE((SELECT SUM(total) FROM orders WHERE retailer_id = r.id AND line = 'badam' AND created_at < ?), 0)
      - COALESCE((SELECT SUM(rt.qty * rt.price) FROM returns rt JOIN orders o ON o.id = rt.order_id WHERE rt.retailer_id = r.id AND o.line = 'badam' AND rt.created_at < ?), 0)
      - COALESCE((SELECT SUM(amount) FROM payments WHERE retailer_id = r.id AND line = 'badam' AND created_at < ?), 0), 2) due
    FROM retailers r`, end, end, end).filter((x) => Math.abs(x.due) >= 1).sort((a, b) => b.due - a.due);
  const board = new Map(stockPointBoard(day).rows.map((r) => [r.id, r]));
  const stock = prods.map((p) => { const b = board.get(p.id); const q = b ? b.sellable : p.stock; return { id: p.id, name: p.name, bottles: q, value: round2(q * (p.cost ?? 0)), cost: p.cost, price: p.price, mrp: p.mrp }; });
  return { products: prods.length, since: dayKey(from), today, total, shops, dues: round2(shops.reduce((a, x) => a + x.due, 0)),
    owedUttamam: round2(total.receivedValue - total.paidUttamam), stock, stockValue: round2(stock.reduce((a, x) => a + x.value, 0)), bottlesOnHand: round2(stock.reduce((a, x) => a + x.bottles, 0)) };
}
/** 1.43.8 (client 10-Dec-2026: "Only me, prasad, raghu only see this"): who may open the Badam milk dashboard, kept in settings
 *  ('badam_viewers', [{ id, name }]); none set = the owner logins (admin) only. */
export function badamViewers(): { id: number; name: string }[] {
  try { const v = JSON.parse(db.getFirstSync<{ v: string }>("SELECT v FROM settings WHERE k = 'badam_viewers'")?.v || 'null'); return Array.isArray(v) ? v.filter((x) => x && x.id > 0).map((x) => ({ id: Number(x.id), name: String(x.name || '') })) : []; } catch { return []; }
}
export const canSeeBadam = () => { const v = badamViewers(); return v.length ? v.some((x) => x.id === me) : isAdmin(); };
export function setBadamViewers(list: { id: number; name: string }[]) {
  need('admin');
  db.runSync("INSERT OR REPLACE INTO settings(k, v) VALUES ('badam_viewers', ?)", JSON.stringify(list.map((x) => ({ id: x.id, name: x.name })))); changed();
}
export const paymentsOf = (rid: number) => db.getAllSync<Payment>('SELECT * FROM payments WHERE retailer_id = ? ORDER BY created_at DESC', rid);

export function ageOf(r: RetailerRow) {
  const os = db.getAllSync<{ total: number; at: number }>('SELECT total, created_at at FROM orders WHERE retailer_id = ?', r.id);
  return ageingDays(os, r.opening_due, r.paid + r.returned, Date.now());
}

/** Shops with dues, unpaid amount split by age, riskiest first (most in 30+, then 16-30, ...). */
export function ageing() {
  const os = new Map<number, { total: number; at: number }[]>();
  for (const o of db.getAllSync<{ rid: number; total: number; at: number }>('SELECT retailer_id rid, total, created_at at FROM orders'))
    os.set(o.rid, [...(os.get(o.rid) ?? []), o]);
  const now = Date.now();
  return retailers().filter((r) => r.due > 0)
    .map((r) => ({ r, b: ageBuckets(os.get(r.id) ?? [], r.opening_due, r.paid + r.returned, now) }))
    .sort((x, y) => y.b[3] - x.b[3] || y.b[2] - x.b[2] || y.b[1] - x.b[1] || y.b[0] - x.b[0]);
}
export const lastPaymentOf = (rid: number) => db.getFirstSync<Payment>('SELECT * FROM payments WHERE retailer_id = ? ORDER BY created_at DESC LIMIT 1', rid);

// ---- returns & damages ----
/** retailerId set: shop return, credited to its dues; restock = good packets back into stock. retailerId null: damaged in godown, stock goes down. */
export function addReturn(x: { retailerId: number | null; product: Product; qty: number; price: number; reason: string; restock: boolean }) {
  const at = stamp();
  assertOpen(at);
  db.withTransactionSync(() => {
    db.runSync('INSERT INTO returns(id, retailer_id, product_id, name, unit, qty, price, reason, restock, created_at, cost) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      newId(), x.retailerId, x.product.id, x.product.name, x.product.unit, x.qty, round2(x.price), x.reason, x.restock ? 1 : 0, at, x.product.cost ?? 0);
    const d = x.retailerId == null ? -x.qty : x.restock ? x.qty : 0;
    if (d < 0) { const have = db.getFirstSync<{ stock: number }>('SELECT stock FROM products WHERE id = ?', x.product.id)?.stock ?? 0;
      if (-d > have + 1e-9) throw new Error(`Only ${Math.max(0, have)} of ${x.product.name} in stock: cannot write off ${-d}.`); }
    if (d) db.runSync('UPDATE products SET stock = stock + ? WHERE id = ?', d, x.product.id);
  });
  changed();
}

// ---- returns linked to an order line: credit at THAT order's rate, never more than was delivered ----
export type OrderLine = Item & { returned: number; left: number };
/** Order lines with what already came back and what can still come back. */
export function orderLines(orderId: number): OrderLine[] {
  return db.getAllSync<Item & { returned: number }>(`SELECT i.*, COALESCE((SELECT SUM(r.qty) FROM returns r WHERE r.item_id = i.id), 0) returned
    FROM order_items i WHERE i.order_id = ? ORDER BY i.id`, orderId).map((l) => ({ ...l, left: round2(l.qty - l.returned) }));
}
function insertLinkedReturn(orderId: number, line: OrderLine, retailerId: number, qty: number, reason: string, restock: boolean, at: number) {
  if (!(qty > 0)) return;
  if (qty > line.left + 1e-9) throw new Error(`${line.name}: only ${line.left} can come back from this order (${line.qty} delivered, ${line.returned} already returned).`);
  db.runSync(`INSERT INTO returns(id, retailer_id, product_id, name, unit, qty, price, reason, restock, created_at, order_id, item_id, cost)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, newId(), retailerId, line.product_id, line.name, line.unit, qty, line.price, reason, restock ? 1 : 0, at, orderId, line.id, line.cost ?? 0);
  if (restock && line.product_id) db.runSync('UPDATE products SET stock = stock + ? WHERE id = ?', qty, line.product_id);
}
/** Return from a specific order (any role that may record returns): qty per order line id. */
export function addOrderReturn(orderId: number, qtys: Record<number, number>, reason: string, restock: boolean) {
  const o = order(orderId);
  if (!o) throw new Error('Order not found.');
  const lines = orderLines(orderId), now = stamp();
  assertOpen(now);
  db.withTransactionSync(() => { for (const l of lines) insertLinkedReturn(orderId, l, o.retailer_id, qtys[l.id] ?? 0, reason, restock, now); });
  changed();
}

// ---- dispatch: orders assigned to delivery logins, delivered / unsold ----
export const UNSOLD = 'Unsold';
/** The shop cancelled its order after the rider left (client 7-Dec-2026): everything comes back, the shop is not charged. */
export const CANCELLED = 'Cancelled';
export const VAN_NOTE = 'Extra from van';
/** The rider of the shop's route, when that rider has already left today: a new order needs somebody chosen to deliver it (else null). */
export function riderGone(rid: number, day = workDay()): Who | null {
  if (dayStart(day) !== today0()) return null;
  const w = routeRider(db.getFirstSync<{ route: string }>('SELECT route FROM retailers WHERE id = ?', rid)?.route ?? '');
  return w && loadGiven(day, w.id) ? w : null;
}
/** A bill given to one person on purpose (placeOrder `who`): it stays with them. */
export const NEW_NOTE = 'New order';
/** Nobody yet: the rider is chosen when the order is loaded at the stock point. */
export const AT_LOADING: Who = { id: 0, name: '' };
/** Bills to be taken to a shop with nobody chosen yet. */
export const ordersToLoad = (day: number) => dispatchOrders(day).filter((o) => !o.counter && !o.delivered_at && !(o.assigned_to > 0));
const NEW_LIKE = NEW_NOTE + '%';
/** Good packets physically left on my van after reserving the rest of my deliveries. */
export function myVanExtra(day = workDay()) {
  return new Map(riderVanStock(day, me).lines.filter((line) => line.available > 0).map((line) => [line.key, line.available]));
}
/**
 * A shop takes more than its bill (client 7-Dec-2026): the rider bills it from the extra on the van. A new bill for that shop at its
 * rate (note "Extra from van"), on the rider and already delivered; it can never exceed available good stock on the van.
 */
export function vanSale(retailerId: number, lines: BillLine[]) {
  const at = stamp();
  let id = 0;
  db.withTransactionSync(() => { id = insertVanSale(retailerId, lines, at); });
  changed();
  return id;
}
function insertVanSale(retailerId: number, lines: BillLine[], at: number) {
  if (!isDelivery() && !isOps()) throw new Error('Only a delivery login sells from its van.');
  assertOpen(at);
  if (!lines.length || lines.some((l) => !(l.qty > 0) || !Number.isFinite(l.qty))) throw new Error('Type how many packets.');
  const extra = myVanExtra(dayStart(at));
  for (const l of lines) {
    const key = `p${l.product.id}`;
    const have = extra.get(key) ?? 0;
    if (l.qty > have + 1e-9) throw new Error(have > 0 ? `Only ${have} extra ${pname(l.product)} on your van.` : `No extra ${pname(l.product)} is available on your van. Check your saved load and pending deliveries.`);
    extra.set(key, have - l.qty);
  }
  const id = insertOrder(retailerId, lines.map((l) => ({ product: l.product, qty: l.qty })), VAN_NOTE, noCrates, at, false, true); // the packets are on the van (checked above): the shelf's free stock does not decide
  db.runSync('UPDATE orders SET assigned_to = ?, assigned_name = ? WHERE id = ?', me, editor, id);
  db.runSync('INSERT INTO deliveries(id, order_id, user_id, at, lat, lng) VALUES (?,?,?,?,?,?)', newId(), id, me, at, null, null);
  return id;
}
/** Ops: give orders to a delivery login (id 0 = take them back). Delivered orders stay where they are. */
export function assignOrders(orderIds: number[], userId: number, userName: string) {
  need('stock');
  if (!isOps() && !(userId > 0)) throw new Error('Choose who delivers.');
  for (const id of orderIds) { const o = db.getFirstSync<{ created_at: number }>('SELECT created_at FROM orders WHERE id = ?', id); if (o) assertOpen(o.created_at); }
  db.withTransactionSync(() => {
    for (const id of orderIds) db.runSync(`UPDATE orders SET assigned_to = ?, assigned_name = ? WHERE id = ?
      AND NOT EXISTS (SELECT 1 FROM deliveries d WHERE d.order_id = orders.id)`, userId, userId ? userName : '', id);
  });
  changed();
}
export type DispatchLine = OrderLine;
export type DispatchOrder = Order & { shop: string; phone: string; area: string; route: string; route_seq: number; delivered_at: number | null; lines: DispatchLine[] };
/** Orders of the day starting at `from` (only that day). `onlyUser` = a delivery login's own list. */
export function dispatchOrders(from: number, onlyUser?: number): DispatchOrder[] {
  const os = db.getAllSync<Omit<DispatchOrder, 'lines'>>(`SELECT o.*, r.name shop, r.phone, r.area, r.route, r.route_seq,
      (SELECT MIN(d.at) FROM deliveries d WHERE d.order_id = o.id) delivered_at
    FROM orders o JOIN retailers r ON r.id = o.retailer_id
    WHERE o.created_at >= ? AND o.created_at < ? + 86400000 -- that day only: a day's orders never carry into the next (Tally style)
      AND (? = 0 OR o.assigned_to = ?)
    ORDER BY r.route, r.route_seq, r.name`, from, from, onlyUser ?? 0, onlyUser ?? 0);
  return os.map((o) => ({ ...o, lines: orderLines(o.id) }));
}
/**
 * One bill, two riders (1.46.57, client 31-Dec-2026: a shop with two places keeps one bill, but the godown rider gives a part of it on his way
 * and the bill's own rider the rest). The bill, its amount and the shop's due stay whole; only the packets each rider carried are split.
 * Kept as a 'days' row "part <date> <bill id>" (summary = {uid, name, lines, log}); log = what was typed when, so that a load counted before
 * the part was typed is not taken to hold it.
 */
export type PartLine = { id: number; qty: number };
export type BillPart = { uid: number; name: string; lines: PartLine[]; log: { at: number; uid: number; lines: PartLine[] }[] };
const partKey = (o: { id: number; created_at: number }) => `part ${dayKey(o.created_at)} ${o.id}`;
const readPart = (summary?: string): BillPart | null => { try { const x = JSON.parse(summary ?? ''); return Array.isArray(x?.lines) ? { ...x, log: x.log ?? [] } : null; } catch { return null; } };
export function billPart(o: { id: number; created_at: number }): BillPart | null {
  const p = readPart(db.getFirstSync<{ summary: string }>('SELECT summary FROM days WHERE k = ?', partKey(o))?.summary);
  return p?.lines.length ? p : null;
}
/** Why a bill cannot be shared between two riders ('' = it can). */
export const partBlock = (o: Order) => (o.counter ? 'This was sold at the stock point.' : o.note === VAN_NOTE ? 'This was sold from the van.' : !(o.assigned_to > 0) ? 'Choose who delivers this bill first.' : '');
/** `lines` = the packets `who` gave to the shop; none = the bill's own rider gave everything. */
export function saveBillPart(orderId: number, who: Who, lines: PartLine[]) {
  need('stock');
  const o = order(orderId);
  if (!o) throw new Error('Bill not found.');
  assertOpen(o.created_at);
  const no = partBlock(o); if (no) throw new Error(no);
  const clean = lines.filter((l) => l.qty !== 0).map((l) => ({ id: l.id, qty: round3(l.qty) }));
  if (clean.length && !(who.id > 0)) throw new Error('Choose who gave the packets.');
  if (clean.length && who.id === o.assigned_to) throw new Error(`The bill is already ${who.name}'s. Choose the other rider.`);
  const have = new Map<number, number>(), items = orderLines(orderId);
  for (const l of items) if (l.product_id != null) have.set(l.product_id, round3((have.get(l.product_id) ?? 0) + l.qty));
  for (const l of clean) {
    if (!(l.qty > 0) || !Number.isFinite(l.qty)) throw new Error('Packets must be 0 or more.');
    if (l.qty > (have.get(l.id) ?? 0) + 1e-9) throw new Error(`${items.find((x) => x.product_id === l.id)?.name ?? 'This product'}: the bill has only ${have.get(l.id) ?? 0}.`);
  }
  const at = Date.now(), old = readPart(db.getFirstSync<{ summary: string }>('SELECT summary FROM days WHERE k = ?', partKey(o))?.summary);
  if (!clean.length && !old?.lines.length) return;
  const p: BillPart = { uid: who.id, name: who.name, lines: clean, log: [...(old?.log ?? []), { at, uid: who.id, lines: clean }].slice(-20) };
  db.runSync('INSERT OR REPLACE INTO days(k, closed_at, by_name, summary) VALUES (?,?,?,?)', partKey(o), at, editor, JSON.stringify(p));
  changed(); shortAfter(dayStart(o.created_at));
}
/** dispatchOrders as carried: a shared bill stands once with its own rider (less the part) and once, `part`, with the rider who gave that part. */
export type CarriedOrder = DispatchOrder & { part?: BillPart };
const dayParts = (day: number) => new Map(db.getAllSync<{ k: string; summary: string }>('SELECT k, summary FROM days WHERE k LIKE ?', `part ${dayKey(day)} %`)
  .flatMap((r) => { const p = readPart(r.summary); return p?.lines.length ? [[Number(r.k.slice(r.k.lastIndexOf(' ') + 1)), p] as const] : []; }));
function carriedOrders(day: number, onlyUser?: number): CarriedOrder[] {
  const parts = dayParts(day);
  if (!parts.size) return dispatchOrders(day, onlyUser);
  return dispatchOrders(day).flatMap((o): CarriedOrder[] => {
    const p = parts.get(o.id);
    if (!p || partBlock(o) || p.uid === o.assigned_to) return [o]; // the whole bill was moved to that rider since: nothing to share
    const left = new Map(p.lines.map((l) => [l.id, l.qty])), theirs: DispatchLine[] = [], own: DispatchLine[] = [];
    for (const l of o.lines) {
      const q = l.product_id == null ? 0 : Math.min(l.qty, left.get(l.product_id) ?? 0);
      if (q > 0) { left.set(l.product_id!, round3(left.get(l.product_id!)! - q)); theirs.push({ ...l, qty: q, returned: 0, left: q }); }
      if (l.qty - q > 1e-9) own.push(q > 0 ? { ...l, qty: round3(l.qty - q), left: round3(Math.max(0, l.left - q)) } : l);
    }
    return theirs.length ? [{ ...o, lines: own }, { ...o, assigned_to: p.uid, assigned_name: p.name, lines: theirs, part: p }] : [o];
  }).filter((o) => !onlyUser || o.assigned_to === onlyUser);
}
/** The shared packets of a day, per product: whose bill, who gave them. */
function partMoves(day: number) {
  if (!dayParts(day).size) return [];
  const os = carriedOrders(day), own = new Map(os.filter((o) => !o.part).map((o) => [o.id, o.assigned_to]));
  return os.filter((o) => o.part).flatMap((o) => o.lines.map((l) => ({ order: o.id, pid: l.product_id!, qty: l.qty, from: own.get(o.id)!, to: o.assigned_to, part: o.part! })));
}
/** Packets of a product `uid` was said to give at the time `t`. */
const partAt = (p: BillPart, uid: number, pid: number, t: number) => { const x = [...p.log].reverse().find((y) => y.at <= t); return x?.uid === uid ? x.lines.find((l) => l.id === pid)?.qty ?? 0 : 0; };
/**
 * The shop kept `kept[lineId]` of each line; the rest comes back as an 'Unsold' return linked to the order (credited at the order's
 * rate, back into stock). Then the order is marked delivered. Once only.
 */
export function markDelivered(orderId: number, kept: Record<number, number>, userId: number, pos: { lat: number; lng: number } | null = null, reason = UNSOLD, extra: BillLine[] = []) {
  const o = order(orderId);
  if (!o) throw new Error('Order not found.');
  if (db.getFirstSync('SELECT 1 FROM deliveries WHERE order_id = ?', orderId)) throw new Error('Already marked delivered.');
  const lines = orderLines(orderId), now = stamp();
  assertOpen(now);
  db.withTransactionSync(() => {
    if (extra.length) {
      if (o.counter || o.assigned_to !== me || userId !== me || reason === CANCELLED) throw new Error('Extra packets can only be billed on your own active van delivery.');
      insertVanSale(o.retailer_id, extra, now);
    }
    for (const l of lines) {
      const k = kept[l.id] ?? l.left;
      if (!(k >= 0) || k > l.left + 1e-9) throw new Error(`${l.name}: kept must be 0 to ${l.left}.`);
      insertLinkedReturn(orderId, l, o.retailer_id, round2(l.left - k), reason, true, now);
    }
    db.runSync('INSERT INTO deliveries(id, order_id, user_id, at, lat, lng) VALUES (?,?,?,?,?,?)', newId(), orderId, userId, now, pos?.lat ?? null, pos?.lng ?? null);
  });
  changed();
}
/** Admin only: undo a return (credit and stock effect both reversed). */
export function deleteReturn(id: number) {
  if (!isAdmin()) throw new Error('Admin only.');
  const x = db.getFirstSync<Return>('SELECT * FROM returns WHERE id = ?', id);
  if (!x) return;
  db.withTransactionSync(() => {
    const d = x.retailer_id == null ? x.qty : x.restock ? -x.qty : 0;
    if (d < 0 && x.product_id) { const have = db.getFirstSync<{ stock: number }>('SELECT stock FROM products WHERE id = ?', x.product_id)?.stock ?? 0;
      if (-d > have + 1e-9) throw new Error(`Undoing this return takes ${-d} ${x.name} out of stock, but only ${Math.max(0, have)} is there.`); }
    if (d && x.product_id) db.runSync('UPDATE products SET stock = stock + ? WHERE id = ?', d, x.product_id);
    db.runSync('DELETE FROM returns WHERE id = ?', id);
  });
  changed();
}
export const returnsOf = (rid: number) => db.getAllSync<Return>('SELECT * FROM returns WHERE retailer_id = ? ORDER BY created_at DESC', rid);
/** Rate this shop was last billed for the product, else today's rate. */
export const lastRate = (rid: number, p: Product) => db.getFirstSync<{ price: number }>(
  'SELECT i.price FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.retailer_id = ? AND i.product_id = ? ORDER BY o.created_at DESC LIMIT 1', rid, p.id)?.price ?? p.price;
export const returnsBetween = (from: number, to: number) => db.getAllSync<Return & { shop: string | null }>(
  'SELECT x.*, r.name shop FROM returns x LEFT JOIN retailers r ON r.id = x.retailer_id WHERE x.created_at >= ? AND x.created_at < ? ORDER BY x.created_at', from, to);

// ---- stock by day ----
function movesBetween(from: number, to: number) {
  const m = new Map<number, StockMoves>();
  const add = (id: number | null, k: keyof StockMoves, q: number) => { if (id == null) return; const v = m.get(id) ?? noMoves(); v[k] += q; m.set(id, v); };
  for (const r of db.getAllSync<{ id: number; q: number }>('SELECT i.product_id id, SUM(i.qty) q FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.created_at >= ? AND o.created_at < ? GROUP BY i.product_id', from, to)) add(r.id, 'out', r.q);
  for (const r of db.getAllSync<{ id: number; k: string; q: number }>('SELECT product_id id, kind k, SUM(qty) q FROM stock_moves WHERE created_at >= ? AND created_at < ? GROUP BY product_id, kind', from, to))
    add(r.id, r.k === 'count' ? 'cnt' : r.k === 'mcount' ? 'mcnt' : r.k === 'recv' ? 'recv' : 'adj', r.q);
  for (const r of db.getAllSync<{ id: number; dmg: number; q: number }>(`SELECT product_id id, retailer_id IS NULL dmg, SUM(qty) q FROM returns
      WHERE created_at >= ? AND created_at < ? AND (retailer_id IS NULL OR restock = 1) GROUP BY product_id, retailer_id IS NULL`, from, to)) add(r.id, r.dmg ? 'dmg' : 'ret', r.q);
  return m;
}
/** Opening + received + adjusted + returned - delivered - damaged = closing, per product, for the day starting at `from`. */
export function stockReport(from: number) {
  const day = movesBetween(from, from + DAY), after = movesBetween(from + DAY, Number.MAX_SAFE_INTEGER);
  return products().map((p) => ({ p, ...stockDay(p.stock, day.get(p.id) ?? noMoves(), after.get(p.id) ?? noMoves()) }));
}

// ---- dashboard ----
export function today() {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const t = start.getTime();
  const s = db.getFirstSync<{ n: number; t: number }>('SELECT COUNT(*) n, COALESCE(SUM(total),0) t FROM orders WHERE created_at >= ?', t)!;
  const c = db.getFirstSync<{ t: number }>('SELECT COALESCE(SUM(amount),0) t FROM payments WHERE created_at >= ?', t)!;
  const low = db.getFirstSync<{ n: number }>('SELECT COUNT(*) n FROM products WHERE stock <= low_at')!;
  return { orders: s.n, sales: s.t, collected: c.t, lowStock: low.n, profit: profit(t, t + DAY).profit };
}

export type Activity = { kind: 'order' | 'payment'; id: number; retailer_id: number; shop: string; amount: number; at: number };
export const recent = (limit = 15) => db.getAllSync<Activity>(`
  SELECT 'order' kind, o.id, o.retailer_id, r.name shop, o.total amount, o.created_at at FROM orders o JOIN retailers r ON r.id = o.retailer_id
  UNION ALL
  SELECT 'payment', p.id, p.retailer_id, r.name, p.amount, p.created_at FROM payments p JOIN retailers r ON r.id = p.retailer_id
  ORDER BY at DESC LIMIT ?`, limit);

// ---- reports ----
export function dayBook(from: number) {
  const to = from + DAY;
  const o = db.getFirstSync<{ n: number; t: number }>('SELECT COUNT(*) n, COALESCE(SUM(total),0) t FROM orders WHERE created_at >= ? AND created_at < ?', from, to)!;
  const rets = returnsBetween(from, to);
  const val = (f: (x: Return) => boolean) => round2(rets.filter(f).reduce((a, x) => a + x.qty * x.price, 0));
  return {
    orders: o.n, sales: round2(o.t), rets, crates: cratesBetween(from, to),
    modes: db.getAllSync<{ mode: string; t: number }>('SELECT mode, SUM(amount) t FROM payments WHERE created_at >= ? AND created_at < ? GROUP BY mode', from, to),
    pays: db.getAllSync<Payment & { shop: string }>('SELECT p.*, r.name shop FROM payments p JOIN retailers r ON r.id = p.retailer_id WHERE p.created_at >= ? AND p.created_at < ? ORDER BY p.created_at', from, to),
    returns: val((x) => x.retailer_id != null), damaged: val((x) => x.retailer_id == null),
  };
}
/** The 4 stock points for one day: main stock point (godown) + each van. See stockPoints in logic.ts. */
export function stockPointsDay(day: number) {
  const to = day + DAY;
  const orders = dispatchOrders(day).filter((o) => o.created_at < to);
  const shops = retailers().map((r) => ({ route: r.route, due: r.due }));
  const pays = db.getAllSync<{ route: string; amount: number }>(`SELECT r.route, p.amount FROM payments p JOIN retailers r ON r.id = p.retailer_id
    WHERE p.created_at >= ? AND p.created_at < ?`, day, to);
  const sp = stockPointsCalc(orders, shops, pays);
  // the godown itself: opening + bill received + came back - went out - damaged = closing (packets), and what that stock cost
  const st = stockReport(day);
  const sum = (f: (r: (typeof st)[number]) => number) => Math.round(st.reduce((a, r) => a + f(r), 0) * 1000) / 1000;
  const godown = { opening: sum((r) => r.opening), received: sum((r) => r.recv), adjusted: sum((r) => r.adj), back: sum((r) => r.ret), out: sum((r) => r.out),
    damaged: sum((r) => r.dmg), counted: sum((r) => r.cnt), morning: sum((r) => r.mcnt), closing: sum((r) => r.closing),
    morningValue: round2(st.reduce((a, r) => a + r.mcnt * (r.p.cost || 0), 0)),
    countValue: round2(st.reduce((a, r) => a + r.cnt * (r.p.cost || 0), 0)),
    value: round2(st.reduce((a, r) => a + Math.max(r.closing, 0) * (r.p.cost || 0), 0)),
    items: st.filter((r) => r.closing > 0).map((r) => ({ name: r.p.name, unit: r.p.unit, qty: r.closing })) };
  // client 6-Dec-2026: everything brought back from the vans, good or leaked, is shown at the stock point only (leaked kept apart, not for sale)
  const lb = stockPointBoard(day).rows.filter((r) => r.leaked > 0);
  const leaked = { qty: Math.round(lb.reduce((a, r) => a + r.leaked, 0) * 1000) / 1000, items: lb.map((r) => ({ name: r.name, unit: r.unit, qty: r.leaked })) };
  return { ...sp, godown: { ...godown, leaked: leaked.qty, leakedItems: leaked.items } };
}

/** Profit for orders/returns made in [from, to). See profitReport in logic.ts for how returns and damage count. */
export function profit(from: number, to: number) {
  const lines = db.getAllSync<SaleLine>(`SELECT i.product_id, i.name, i.unit, o.retailer_id, r.name shop, i.qty, i.price, i.cost
    FROM order_items i JOIN orders o ON o.id = i.order_id JOIN retailers r ON r.id = o.retailer_id WHERE o.created_at >= ? AND o.created_at < ?`, from, to);
  const rets = db.getAllSync<ReturnLine>(`SELECT x.product_id, x.name, x.unit, x.retailer_id, r.name shop, x.qty, x.price, x.cost, x.restock
    FROM returns x LEFT JOIN retailers r ON r.id = x.retailer_id WHERE x.created_at >= ? AND x.created_at < ?`, from, to);
  return profitReport(lines, rets);
}
/** Products sold or in stock that have no landing price yet. */
export const productsWithoutCost = () => db.getFirstSync<{ n: number }>('SELECT COUNT(*) n FROM products WHERE cost <= 0')!.n;

/**
 * Every product line sold in [from, to): when, which bill, to which shop, where from (stock point or which van), who made the bill,
 * who delivered it, qty, how many came back, rate and amount kept. For the "who sold what to whom" report and its Excel sheet.
 */
export type SoldLine = { item_id: number; order_id: number; at: number; product_id: number | null; name: string; unit: string; qty: number; price: number;
  returned: number; shop: string; area: string; route: string; counter: number; by_name: string; assigned_name: string; delivered_at: number | null };
export const soldLines = (from: number, to: number) => db.getAllSync<SoldLine>(`SELECT i.id item_id, o.id order_id, o.created_at at, i.product_id, i.name, i.unit,
    i.qty, i.price, COALESCE((SELECT SUM(x.qty) FROM returns x WHERE x.item_id = i.id), 0) returned, r.name shop, r.area, r.route, o.counter, o.by_name,
    o.assigned_name, (SELECT MIN(d.at) FROM deliveries d WHERE d.order_id = o.id) delivered_at
  FROM order_items i JOIN orders o ON o.id = i.order_id JOIN retailers r ON r.id = o.retailer_id
  WHERE o.created_at >= ? AND o.created_at < ? ORDER BY i.name, i.unit, o.created_at`, from, to);

export function sales(from: number, to: number) {
  return {
    products: db.getAllSync<{ name: string; unit: string; qty: number; value: number }>(`SELECT i.name, i.unit, SUM(i.qty) qty, ROUND(SUM(i.qty * i.price), 2) value
      FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.created_at >= ? AND o.created_at < ? GROUP BY i.name, i.unit ORDER BY value DESC`, from, to),
    shops: db.getAllSync<{ id: number; name: string; area: string; orders: number; value: number }>(`SELECT r.id, r.name, r.area, COUNT(*) orders, ROUND(SUM(o.total), 2) value
      FROM orders o JOIN retailers r ON r.id = o.retailer_id WHERE o.created_at >= ? AND o.created_at < ? GROUP BY o.retailer_id ORDER BY value DESC`, from, to),
    returns: db.getFirstSync<{ t: number }>('SELECT ROUND(COALESCE(SUM(qty * price), 0), 2) t FROM returns WHERE retailer_id IS NOT NULL AND created_at >= ? AND created_at < ?', from, to)!.t,
  };
}

// ---- supplier bills -> stock received ----
/** Packets each bill added to stock, by bill number (bills received since `from`). */
export function receivedLines(from: number) {
  const m = new Map<string, { product_id: number; name: string; qty: number }[]>();
  for (const r of db.getAllSync<{ no: string; product_id: number; name: string; qty: number }>(`SELECT u.bill_no no, m.product_id, p.name, m.qty FROM purchases u
      JOIN stock_moves m ON m.created_at = u.created_at AND m.kind = 'recv' JOIN products p ON p.id = m.product_id WHERE u.created_at >= ?`, from)) m.set(r.no, [...(m.get(r.no) ?? []), r]);
  return m;
}
export const receivedBillNos = () => new Set(db.getAllSync<{ bill_no: string }>('SELECT bill_no FROM purchases').map((r) => r.bill_no));
/**
 * The product's own landing price (GCMMF's bill or price sheet), null when it has none: no price yet, or its price came from another
 * supplier's bill because GCMMF never sent it (then that supplier's newest bill is its price).
 */
export function ownCost(id: number): number | null {
  const cost = db.getFirstSync<{ cost: number }>('SELECT cost FROM products WHERE id = ?', id)?.cost ?? 0;
  if (!(cost > 0)) return null;
  const last = db.getFirstSync<{ reason: string }>("SELECT reason FROM stock_moves WHERE product_id = ? AND kind = 'recv' AND extra IS NULL ORDER BY created_at DESC, id DESC", id);
  return last?.reason === OTHER_SUPPLIER_RECEIPT ? null : cost;
}
/** What urgent stock received in [from, to) cost above GCMMF's price (−: it was cheaper), and which products. */
export function urgentExtra(from: number, to: number) {
  const items = db.getAllSync<{ name: string; unit: string; qty: number; value: number }>(`SELECT p.name, p.unit, SUM(m.qty) qty, ROUND(SUM(m.qty * m.extra), 2) value
    FROM stock_moves m JOIN products p ON p.id = m.product_id WHERE m.kind = 'recv' AND m.extra IS NOT NULL AND ABS(m.extra) > 0.001 AND m.created_at >= ? AND m.created_at < ?
    GROUP BY p.id ORDER BY value DESC`, from, to);
  return { total: round2(items.reduce((a, x) => a + x.value, 0)), items };
}
/**
 * A scanned GCMMF bill straight into stock (1.46.53): '' = added as billed, else why a person has to look at the paper first. Everything must
 * agree: the reader's own sums, the total, the crates, every line with its product (billCheck), and the bill must be a night before's.
 */
export function autoBill(inv: { bill_no: string; supplier: string; bill_date: string; total: number; items: (ScanLine & { hsn?: string; tax?: number; qty_unit?: string })[]; crates_in_invoice?: number | null; crate_closing?: number | null; other?: boolean; warned?: boolean }): string {
  if (inv.other || !isGcmmfBill(inv.supplier)) return 'It is not a GCMMF bill.';
  if (receivedBillNos().has(inv.bill_no)) return '';
  const d = /^(\d{4})-(\d\d)-(\d\d)$/.exec(inv.bill_date ?? ''), old = d ? Math.round((dayStart(stamp()) - new Date(+d[1], +d[2] - 1, +d[3]).getTime()) / DAY) : -1;
  if (old < 1 || old > 3) return d ? `The bill's date is ${d[3]}-${d[2]}-${d[1]}: check on which day its stock belongs.` : 'The date of the bill could not be read.';
  if (inv.warned) return 'The figures read do not add up.';
  const all = products(), own = all.filter((p) => isGcmmfLine(p.category ?? '')), picks = inv.items.map((it) => matchLine(it, own)), c = billCheck(inv, picks.map((p) => p ?? 'new'), all, inv.crates_in_invoice ?? null);
  if (c.issues.length) return c.issues.map((x) => (x.line >= 0 ? `${inv.items[x.line].name}: ` : '') + x.text).slice(0, 3).join('; ') + '.';
  if (!c.packets || c.totalOk !== true || (c.crates > 0 && c.cratesOk !== true)) return 'The total or the crates could not be read.';
  try {
    receiveBill({ ...inv, crates_sent: inv.crates_in_invoice ?? null, crate_closing: inv.crate_closing ?? null },
      inv.items.map((it, i) => ({ productId: picks[i]!.id, units: billUnits(it), cost: landingCost(it), billName: it.name, billCode: it.code, ...billGst(it) })));
    return '';
  } catch (e: any) { return e.message; }
}
/** Add a supplier bill's packets to stock (one 'recv' move per product). A bill number can only be received once. */
export type NewProduct = { name: string; code: string; unit: string; category: string; price: number; mrp: number };
/** Lines with productId = null and a newProduct create that product first (stock starts at the bill's packets). */
export function receiveBill(bill: { bill_no: string; supplier: string; bill_date: string; total: number; crates_sent?: number | null; crate_closing?: number | null },
  lines: { productId: number | null; newProduct?: NewProduct; units: number; cost?: number; billName?: string; billCode?: string; hsn?: string; gst?: number }[]) {
  if (!canReceiveBills()) throw new Error('Your login cannot add bills to stock.');
  if (!bill.bill_no) throw new Error('This bill has no bill number.');
  // the stock is on the day the bill is scanned and added (the working date), never the date printed on the bill: GCMMF prints the
  // night before or early morning, so that date confuses (client 5-Dec-2026: "we scan on which date is important")
  const now = stamp();
  assertOpen(now);
  db.withTransactionSync(() => {
    if (db.getFirstSync('SELECT 1 FROM purchases WHERE bill_no = ?', bill.bill_no)) throw new Error(`Bill ${bill.bill_no} is already in stock.`);
    // 21-Dec-2026: one bill read twice gave two supplier names ("Reliance…/TORD1…" and "Metro…/TORD1…"): the number alone decides
    const no = bill.bill_no.includes('/') ? bill.bill_no.slice(bill.bill_no.lastIndexOf('/') + 1).trim() : '';
    // a long number is enough; a short one ("77") must also have the same total (two suppliers can both have a bill 77)
    const twin = no ? db.getAllSync<{ bill_no: string; supplier: string; total: number }>("SELECT bill_no, supplier, total FROM purchases WHERE bill_no LIKE ? ESCAPE '\\'", `%/${no.replace(/[\\%_]/g, (c) => '\\' + c)}`)
      .find((p) => no.length >= 6 || Math.abs((p.total || 0) - (bill.total || 0)) < 1) : null;
    if (twin) throw new Error(`Bill ${no} is already in stock (received as ${twin.supplier || twin.bill_no}).`);
    let units = 0;
    for (const l of lines) {
      if (!(l.units > 0)) continue;
      let id = l.productId;
      if (id == null) {
        if (!l.newProduct) continue;
        const p = l.newProduct;
        id = newId();
        db.runSync('INSERT INTO products(id, name, code, unit, category, price, mrp, stock, low_at, updated_at, cost, price_at) VALUES (?,?,?,?,?,?,?,0,5,?,?,?)',
          id, p.name, p.code, p.unit, p.category, p.price, p.mrp, now, l.cost ?? 0, now);
      }
      // product names follow the GCMMF bill exactly (a line received as billed): "Taaza" becomes "Amul Taaza 24x500 ml Pouch"
      if (l.productId != null && l.billName?.trim())
        setBillName(id, l.billName, l.billCode ?? '', now);
      // the bill tells us today's landing price: keep the product's cost up to date with it. Urgent stock from another distributor
      // (25-Dec-2026: "which they give at a higher price other than GCMMF") leaves it alone: what it cost above it is kept on the receipt
      const urgent = l.productId != null && !isGcmmfBill(bill.supplier) ? ownCost(id) : null;
      const extra = urgent == null ? null : l.cost && l.cost > 0 ? round2(l.cost - urgent) : 0;
      if (l.cost && l.cost > 0 && urgent == null) db.runSync('UPDATE products SET stock = stock + ?, updated_at = ?, cost = ? WHERE id = ?', l.units, now, l.cost, id);
      else db.runSync('UPDATE products SET stock = stock + ?, updated_at = ? WHERE id = ?', l.units, now, id);
      // the bill's HSN and GST % (GST tax invoices to shops, 1.44.0)
      if (l.hsn && l.gst != null && l.gst >= 0) db.runSync('UPDATE products SET hsn = ?, gst = ? WHERE id = ? AND (hsn IS NOT ? OR gst IS NOT ?)', l.hsn, l.gst, id, l.hsn, l.gst);
      move(id, 'recv', l.units, now, null, isGcmmfBill(bill.supplier) ? '' : OTHER_SUPPLIER_RECEIPT, null, extra);
      units += l.units;
    }
    db.runSync('INSERT INTO purchases(id, bill_no, supplier, bill_date, total, units, created_at, crates_sent, crate_closing) VALUES (?,?,?,?,?,?,?,?,?)',
      newId(), bill.bill_no, bill.supplier, bill.bill_date, bill.total, units, now, bill.crates_sent ?? null, bill.crate_closing ?? null);
  });
  changed();
}

// ---- final stock on the shelf (physical count) ----
// Ops counts what is really on the shelf at the stock point and types it in (or fills the Excel template). For each counted product
// the difference from the app's stock is saved as a 'count' stock move, so the app's stock becomes exactly what was counted and
// that day's closing = the count. A product counted with no difference still gets a 0 move: it shows as counted.
/** Why the shelf is short (client): a leak goes back to GCMMF the next day and is written off; not traceable = misplaced / lost. */
export const SHORT_REASONS = ['Leak', 'Not traceable'] as const;
export type ShelfLine = { id: number; qty: number; reason?: string; receivedCount?: number };
/**
 * `morning` = the morning stock check, done AFTER the GCMMF bill is in: the shelf should hold yesterday's closing + the bill
 * (sales are not taken off: see morningExpected). Like the evening count it is compared with the app's stock at the moment of counting, so a bill is
 * never counted twice. (Before 1.16.3 it was compared with yesterday's closing only and saved at 00:00: 7 + a bill of 12 counted
 * as 19 gave +12 AND the bill's 12 = 31. Doing the morning check again now corrects that.)
 */
export function saveShelfCount(lines: ShelfLine[], morning = false) {
  need('stock');
  // the final count is the LAST entry of its day (23:59:59.999): that day's closing = the count, whatever time it was taken
  const now = morning ? stamp() : workDay() + DAY - 1;
  // last night's closing count taken after midnight: yesterday may still take it until 06:00 (it is frozen otherwise)
  if (!(!morning && lateNightCount(workDay()))) assertOpen(now);
  else if (dayClosed(now) && !isAdmin()) throw new Error('Yesterday is closed. Ask an admin to reopen it.');
  let short = 0, extra = 0, n = 0;
  // compare with the app's stock ON THE WORKING DATE (up to this time of that day), not today's: a count for a past day must not
  // wipe out the sales and bills entered on the days after it
  // morning: what should be on the shelf = yesterday's closing + the bill, NOT minus the day's bills so far (van bills are made
  // before loading, the packets are still on the shelf); those sales still come off the stock as usual
  // the count IS the stock (client: "the morning stock check is the actual physical stock, don't do + or -"): compared with the app's
  // stock right now, so after saving, stock = exactly what was counted; bills made after the check come off as usual
  // a morning check: a final count already saved on today is last night's (finished after midnight): put it on yesterday first,
  // or it would cancel this count (and the morning's bill) at the end of the day
  if (morning && lines.some(({ receivedCount }) => receivedCount != null && (!Number.isFinite(receivedCount) || receivedCount < 0)))
    throw new Error('Packets received must be 0 or more.');
  if (morning) { // a product with this day's own final count needs no morning check (it would cancel the count)
    const f = ownFinal(now), done = lines.filter((l) => f.products.has(l.id)).map((l) => db.getFirstSync<{ name: string }>('SELECT name FROM products WHERE id = ?', l.id)?.name ?? '?');
    if (done.length) throw new Error(`The final count of ${done.slice(0, 3).join(', ')}${done.length > 3 ? ` and ${done.length - 3} more` : ''} is already saved (${whenText(f.at!)}), so the stock is right. ${returnStock()} is not needed for ${done.length > 1 ? 'these' : 'this'}. To correct, use Final stock.`);
  }
  if (morning && dayStart(now) === today0() && finalCountsOn(now) > 0) moveCountsToPrevDay(now, true);
  const app = appStockAt(now);
  lines = joinCounted(lines, app);
  db.withTransactionSync(() => {
    for (const l of lines) {
      // morning: qty = opening + received − today's bills, so it is below 0 when fewer packets came than were billed. That is saved as it
      // is (25-Dec-2026: one packet short of a fully billed milk stopped the whole check): the stock shows how many bills are to be cut.
      if (!Number.isFinite(l.qty) || (l.qty < 0 && !(morning && l.receivedCount != null))) throw new Error('Shelf stock must be 0 or more.');
      if (!app.has(l.id)) continue;
      const diff = Math.round((l.qty - app.get(l.id)!) * 1000) / 1000;
      if (diff) db.runSync('UPDATE products SET stock = stock + ? WHERE id = ?', diff, l.id);
      move(l.id, morning ? 'mcount' : 'count', diff, now, l.qty, diff < 0 ? l.reason || 'Not traceable' : diff > 0 && morning ? l.reason || '' : '', morning ? l.receivedCount ?? null : null);
      if (diff < 0) short -= diff; else extra += diff;
      n++;
    }
  });
  changed(); shortAfter(dayStart(now));
  return { counted: n, short: Math.round(short * 1000) / 1000, extra: Math.round(extra * 1000) / 1000 };
}
/**
 * Products counted as one (logic.countKey: paneer 200 g in cartons of 15 or 45): the packets typed against any of them are the total on
 * the shelf. Each other carton keeps the app's stock (never below 0, never more than the total) and the first one takes the rest, so the
 * whole difference shows on one line, and packets counted under the wrong carton are not a loss on one and a gain on the other.
 */
export function joinCounted(lines: ShelfLine[], app: Map<number, number>): ShelfLine[] {
  const names = new Map(db.getAllSync<{ id: number; name: string }>('SELECT id, name FROM products').map((p) => [p.id, p.name]));
  const groups = new Map<string, ShelfLine[]>();
  for (const l of lines) { const k = countKey(names.get(l.id) ?? ''); if (k) groups.set(k, [...(groups.get(k) ?? []), l]); }
  if (![...groups.values()].some((g) => g.length)) return lines;
  const out = lines.filter((l) => !countKey(names.get(l.id) ?? ''));
  for (const [k, g] of groups) {
    const ids = [...names].filter(([, n]) => countKey(n) === k).map(([id]) => id).filter((id) => app.has(id)).sort((a, b) => a - b);
    if (!ids.length) continue;
    let left = round3(g.reduce((a, l) => a + l.qty, 0));
    const reason = g.find((l) => l.reason)?.reason;
    const share = ids.slice(1).map((id) => { const q = Math.min(Math.max(0, app.get(id) ?? 0), left); left = round3(left - q); return { id, qty: q, reason }; });
    const typed = g.flatMap((l) => l.receivedCount == null ? [] : [l.receivedCount]);
    const receivedCount = typed.length ? round3(typed.reduce((a, qty) => a + qty, 0)) : undefined;
    out.push({ id: ids[0], qty: left, reason, receivedCount }, ...share);
  }
  return out;
}
const round3 = (n: number) => Math.round(n * 1000) / 1000;
/** Packets short on the day's shelf counts (morning + final), by reason. Counts saved before 1.18.4 have no reason. */
export const shortByReason = (day: number) => db.getAllSync<{ reason: string; qty: number }>(`SELECT CASE WHEN reason = '' THEN 'No reason' ELSE reason END reason,
  ROUND(-SUM(qty), 3) qty FROM stock_moves WHERE kind IN ('count', 'mcount') AND qty < 0 AND created_at >= ? AND created_at < ? GROUP BY 1 ORDER BY 1`, day, day + DAY);
/**
 * Products whose closing on `day` is not the final shelf count of that day (something was entered for that day after the count).
 * counted = the quantity counted (stored since 1.18.3; for older counts, the app's stock right after the count).
 */
export function finalCountGaps(day: number) {
  const last = db.getAllSync<{ id: number; product_id: number; created_at: number; counted: number | null }>(`SELECT m.id, m.product_id, m.created_at, m.counted FROM stock_moves m
    WHERE m.kind = 'count' AND m.created_at >= ? AND m.created_at < ? AND m.created_at = (SELECT MAX(x.created_at) FROM stock_moves x
      WHERE x.kind = 'count' AND x.product_id = m.product_id AND x.created_at >= ? AND x.created_at < ?) ORDER BY COALESCE(m.saved_at, 0) DESC, m.id DESC`, day, day + DAY, day, day + DAY); // equal times: the newest count wins
  if (!last.length) return [];
  const close = new Map(stockReport(day).map((r) => [r.p.id, r]));
  const out: { id: number; name: string; unit: string; counted: number; closing: number; moveId: number }[] = [];
  const seen = new Set<number>();
  for (const m of last) {
    const r = close.get(m.product_id);
    if (!r || seen.has(m.product_id)) continue;
    seen.add(m.product_id);
    const counted = m.counted ?? appStockAt(m.created_at).get(m.product_id)!;
    if (Math.abs(r.closing - counted) > 1e-6) out.push({ id: m.product_id, name: r.p.name, unit: r.p.unit, counted, closing: r.closing, moveId: m.id });
  }
  return out;
}
/** Kept for the screens that call it: since 5-Dec-2026 every count is the stock by construction (deriveCounts), so nothing is ever corrected or rewritten. */
export const alignFinalCount = (_day: number) => 0;
/** Between midnight and 06:00 a final count may still go on yesterday (last night's closing count, finished after midnight). */
export const lateNightCount = (day: number) => dayStart(day) === today0() - DAY && Date.now() < today0() + 6 * 3600e3;
/** Final shelf counts saved ON the day starting at `day` (how many products). */
export const finalCountsOn = (day: number) => db.getFirstSync<{ n: number }>("SELECT COUNT(DISTINCT product_id) n FROM stock_moves WHERE kind = 'count' AND created_at >= ? AND created_at < ?", dayStart(day), dayStart(day) + DAY)!.n;
/**
 * 1.46.51 (29-Dec-2026): final counts of the day starting at `day` that are really that day's: saved after its first delivery. The stock
 * point counted at 11:27 with the vans back, then saved one product in the morning check; the app took the 11:27 count for last night's
 * and made it yesterday's closing. at = when the first of them was saved (null: none, so a count on the day can only be last night's).
 */
export function ownFinal(day: number): { ids: Set<number>; products: Set<number>; at: number | null } {
  const d0 = dayStart(day), rows = db.getAllSync<{ id: number; product_id: number; saved_at: number }>(`SELECT id, product_id, saved_at FROM stock_moves WHERE kind = 'count' AND created_at >= ? AND created_at < ? AND saved_at >
    (SELECT MIN(d.at) FROM deliveries d JOIN orders o ON o.id = d.order_id WHERE o.created_at >= ? AND o.created_at < ? AND d.at >= ?)`, d0, d0 + DAY, d0, d0 + DAY, d0);
  return { ids: new Set(rows.map((r) => r.id)), products: new Set(rows.map((r) => r.product_id)), at: rows.length ? Math.min(...rows.map((r) => r.saved_at)) : null };
}
/**
 * A final count saved on the wrong day (done after midnight, so it landed on today): move it to the day before, as that day's closing.
 * Then the day before closes on the count, and this day = the count + its own bills and sales. Admin (the day before is frozen); ops
 * only until 06:00. Returns the number of products moved.
 */
export function moveCountsToPrevDay(day: number, auto = false, only?: number[]) {
  need('stock');
  const d0 = dayStart(day), prev = d0 - DAY;
  // auto = done by the app because a morning check exists today (a final count already on today can only be last night's)
  if (!auto && !isAdmin() && !(d0 === today0() && Date.now() < today0() + 6 * 3600e3)) throw new Error('The day before is frozen: ask an admin to move the count.');
  if (!auto && dayClosed(prev) && !isAdmin()) throw new Error('The day before is closed: ask an admin.');
  const own = ownFinal(d0).ids; // the day's own final count never moves
  const rows = db.getAllSync<{ id: number; product_id: number; qty: number; counted: number | null }>("SELECT id, product_id, qty, counted FROM stock_moves WHERE kind = 'count' AND created_at >= ? AND created_at < ?", d0, d0 + DAY)
    .filter((r) => (!only || only.includes(r.id)) && !own.has(r.id));
  if (!rows.length) return 0;
  db.withTransactionSync(() => {
    for (const r of rows) {
      // keep what was counted: for an older row without it, the stock right after the count as it is now
      const counted = r.counted ?? appStockAt(d0 + DAY - 1).get(r.product_id) ?? 0;
      db.runSync('UPDATE stock_moves SET created_at = ?, counted = ? WHERE id = ?', d0 - 1, counted, r.id);
    }
  });
  // the day before now closes on the count: deriveCounts (in changed) makes each count = what was counted
  changed();
  return new Set(rows.map((r) => r.product_id)).size;
}
/** Not needed since 5-Dec-2026 (deriveCounts): a count is never rewritten. */
export const realignMorningCounts = (_day: number) => 0;
/**
 * Today's data, as the client expects it: when a morning check exists today, a final count saved on today (last night's, after
 * midnight) goes to yesterday, and every product counted this morning has exactly its counted stock (less the bills after the check).
 * Run when Home / the morning check is opened. Ops/admin phones.
 */
export function fixTodayCounts() {
  if (!canStock()) return 0;
  const d0 = today0();
  const hasMorning = db.getFirstSync<{ n: number }>("SELECT COUNT(*) n FROM stock_moves WHERE kind = 'mcount' AND counted IS NOT NULL AND created_at >= ? AND created_at < ?", d0, d0 + DAY)!.n > 0;
  if (!hasMorning) return 0;
  let n = 0;
  // which final counts on today are LAST NIGHT's: saved before this morning's check (by the time it was saved; older rows without it:
  // saved earlier on the same phone, or it is still before 2 pm). Tonight's real final count, saved after the morning check, stays.
  const counts = db.getAllSync<{ id: number; saved_at: number | null }>("SELECT id, saved_at FROM stock_moves WHERE kind = 'count' AND created_at >= ? AND created_at < ?", d0, d0 + DAY);
  if (counts.length) {
    const ms = db.getAllSync<{ id: number; saved_at: number | null }>("SELECT id, saved_at FROM stock_moves WHERE kind = 'mcount' AND counted IS NOT NULL AND created_at >= ? AND created_at < ?", d0, d0 + DAY);
    const firstMorning = Math.min(...ms.map((m) => m.saved_at ?? Infinity));
    const dev = (id: number) => Math.floor(id / 1e9);
    const lastNight = counts.filter((c) => (c.saved_at != null && Number.isFinite(firstMorning) ? c.saved_at < firstMorning
      : ms.some((m) => dev(m.id) === dev(c.id) && m.id > c.id) || Date.now() < d0 + 14 * 3600e3)).map((c) => c.id);
    if (lastNight.length) n += moveCountsToPrevDay(d0, true, lastNight);
  }
  n += realignMorningCounts(d0);
  return n;
}
/** What the app says is in stock at moment `at`, per product: stock now minus everything entered after `at`. */
export function appStockAt(at: number) {
  const after = movesBetween(at + 1, Number.MAX_SAFE_INTEGER);
  return new Map(products().map((p) => [p.id, stockDay(p.stock, noMoves(), after.get(p.id) ?? noMoves()).closing]));
}
/** Morning check: per product, what should be on the shelf at `at` = app stock + what the day's bills took out so far (net of returns). */
export function morningExpected(at: number) {
  const st = appStockAt(at), sold = movesBetween(dayStart(at), at + 1);
  return new Map([...st].map(([id, q]) => { const m = sold.get(id); return [id, Math.round((q + (m ? m.out - m.ret : 0)) * 1000) / 1000]; }));
}
/** Products whose stock in the app is below zero at moment `at` (more billed than the app knows came in), most negative first. */
export function belowZero(at: number) {
  const st = appStockAt(at);
  return products().map((p) => ({ id: p.id, name: p.name, unit: p.unit, stock: st.get(p.id) ?? p.stock }))
    .filter((p) => p.stock < 0).sort((a, b) => a.stock - b.stock);
}
/** The day's net stock adjustment and latest saved count per product. */
export type SavedShelfCount = { product_id: number; diff: number; reason: string; counted: number; received_count: number | null };
export const countsSaved = (day: number, morning = false) => new Map(db.getAllSync<SavedShelfCount>(
  `WITH counts AS (
    SELECT product_id, reason, counted, received_count,
      SUM(qty) OVER (PARTITION BY product_id) diff,
      ROW_NUMBER() OVER (PARTITION BY product_id ORDER BY created_at DESC, COALESCE(saved_at, 0) DESC, id DESC) latest
    FROM stock_moves WHERE kind = ? AND NOT (kind = 'mcount' AND counted IS NULL AND reason LIKE '% from GCMMF') AND created_at >= ? AND created_at < ?
  ) SELECT product_id, diff, reason, counted, received_count FROM counts WHERE latest = 1`,
  morning ? 'mcount' : 'count', day, day + DAY).map((r) => [r.product_id, r]));
export const shelfCountsOn = (day: number, morning = false) => db.getAllSync<{ product_id: number; diff: number; at: number }>(
  `SELECT product_id, SUM(qty) diff, MAX(created_at) at FROM stock_moves WHERE kind = ? AND NOT (kind = 'mcount' AND counted IS NULL AND reason LIKE '% from GCMMF') AND created_at >= ? AND created_at < ? GROUP BY product_id`,
  morning ? 'mcount' : 'count', day, day + DAY);

/**
 * Shelf counts of a day that did not match the system (for the stock point to check on the shelf): system before the count, what was
 * counted, the difference and its reason. Morning and final counts, newest first.
 */
export const stockMismatch = (day: number) => db.getAllSync<{ id: number; product_id: number; name: string; unit: string; kind: 'count' | 'mcount'; diff: number; counted: number | null; reason: string; at: number }>(
  `SELECT m.id, m.product_id, p.name, p.unit, m.kind, m.qty diff, m.counted, m.reason, m.created_at at FROM stock_moves m JOIN products p ON p.id = m.product_id
   WHERE m.kind IN ('count', 'mcount') AND m.created_at >= ? AND m.created_at < ? AND ROUND(m.qty, 3) <> 0 ORDER BY m.created_at DESC, p.name`, dayStart(day), dayStart(day) + DAY);
/** Each product's last physical count (morning or final): product id -> counted + when. */
export function lastCounts() {
  const m = new Map<number, { counted: number; at: number; kind: string }>();
  for (const r of db.getAllSync<{ product_id: number; counted: number; at: number; kind: string }>(
    "SELECT product_id, counted, created_at at, kind FROM stock_moves WHERE kind IN ('count', 'mcount') AND counted IS NOT NULL ORDER BY created_at DESC, COALESCE(saved_at, 0) DESC, id DESC"))
    if (!m.has(r.product_id)) m.set(r.product_id, r);
  return m;
}

// ---- GCMMF account: money balance typed by ops/admin + crates from the GCMMF bills ----
export type GcmmfRow = { k: string; balance: number | null; crates_sent: number | null; crate_closing: number | null; updated_at: number; by_name: string; cash: number | null; bank: number | null; expenses: number | null; exp_note: string };
export const crateRate = () => Number(db.getFirstSync<{ v: string }>("SELECT v FROM settings WHERE k = 'crate_rate'")?.v) || CRATE_RATE;
export function setCrateRate(r: number) {
  need('admin');
  if (!(r > 0)) throw new Error('Crate deposit must be more than 0.');
  db.runSync("INSERT OR REPLACE INTO settings(k, v) VALUES ('crate_rate', ?)", String(r)); changed();
}
export const gcmmfRow = (day: number) => db.getFirstSync<GcmmfRow>('SELECT * FROM gcmmf WHERE k = ?', dayKey(day)) ?? null;
/** GCMMF bills put into stock on a day, with their crate figures. */
type PurchaseCrates = { id?: number; bill_no: string; total: number; bill_date: string; created_at: number; crates_sent: number | null; crate_closing: number | null };
/** Supply date of a received bill: its bill date, else the day it was added to stock. */
/** The day of a GCMMF bill = the day it was scanned and added to stock (= the day the goods are distributed), not its printed date. */
const supplyKey = (p: { bill_date: string; created_at: number }) => dayKey(p.created_at);
/** 1.46.11: a GCMMF bill (every bill before other suppliers came; the GCMMF reader marks "GCMMF (Amul)"). Only these touch the GCMMF
 * balance, crates, the indent check and "GCMMF bill tonight"; another supplier's bill only adds stock and what is owed to it. */
export const isGcmmfBill = (supplier: string | null | undefined) => !supplier?.trim() || /^gcmmf/i.test(supplier.trim());
const allPurchases = () => db.getAllSync<PurchaseCrates & { supplier: string }>('SELECT id, bill_no, supplier, total, bill_date, created_at, crates_sent, crate_closing FROM purchases ORDER BY bill_no')
  .filter((p) => isGcmmfBill(p.supplier));
/**
 * 1.46.11 (client 20-Dec-2026: stock from suppliers other than GCMMF, "Track what we owe"): each other supplier's bills added to stock
 * up to `at`, less what was paid to it (Bank → out to that supplier, its name as on the bill) = still owed. Newest bill first per supplier.
 */
export function suppliersOwed(at = Date.now() + DAY) {
  const bills = db.getAllSync<{ supplier: string; bill_no: string; bill_date: string; total: number; created_at: number }>(
    'SELECT supplier, bill_no, bill_date, total, created_at FROM purchases WHERE created_at < ? ORDER BY created_at DESC', at).filter((b) => !isGcmmfBill(b.supplier));
  const key = (x: string) => x.trim().toLowerCase();
  const paid = new Map<string, { amount: number; list: { at: number; amount: number; from: string; note: string }[] }>();
  for (const t of db.getAllSync<{ to_acct: string; amount: number; at: number; from_acct: string; note: string }>(
    "SELECT to_acct, amount, at, from_acct, note FROM transfers WHERE kind != 'deposit' AND at < ? ORDER BY at DESC", at)) {
    const o = paid.get(key(t.to_acct)) ?? { amount: 0, list: [] }; o.amount += t.amount; o.list.push({ at: t.at, amount: t.amount, from: t.from_acct, note: t.note }); paid.set(key(t.to_acct), o);
  }
  const by = new Map<string, { name: string; billed: number; bills: typeof bills }>();
  for (const b of bills) { const o = by.get(key(b.supplier)) ?? { name: b.supplier.trim(), billed: 0, bills: [] }; o.billed += b.total; o.bills.push(b); by.set(key(b.supplier), o); }
  const list = [...by].map(([k, o]) => { const p = paid.get(k); return { name: o.name, billed: round2(o.billed), paid: round2(p?.amount ?? 0), owed: round2(o.billed - (p?.amount ?? 0)), bills: o.bills, payments: p?.list ?? [] }; })
    .sort((a, b) => b.owed - a.owed);
  return { list, owed: round2(list.reduce((a, x) => a + x.owed, 0)) };
}
/** Other suppliers' names (as on their bills), for "Bank → out: sent to". */
export const otherSuppliers = () => [...new Set(db.getAllSync<{ supplier: string }>('SELECT DISTINCT supplier FROM purchases').map((r) => r.supplier.trim()).filter((x) => !isGcmmfBill(x)))].sort();
/** GCMMF bills of one SUPPLY date (the bill date), with their crate figures. */
/** A GCMMF bill in stock and its lines (the stock it added), for the admin to change or delete. */
export function purchaseLines(id: number) {
  const p = db.getFirstSync<{ id: number; bill_no: string; supplier: string; bill_date: string; total: number; units: number; created_at: number; crates_sent: number | null; crate_closing: number | null }>('SELECT * FROM purchases WHERE id = ?', id);
  if (!p) return null;
  return { p, lines: db.getAllSync<{ id: number; product_id: number; name: string; unit: string; qty: number; per_crate: number }>(`SELECT m.id, m.product_id, p.name, p.unit,
    m.qty, p.per_crate FROM stock_moves m JOIN products p ON p.id = m.product_id WHERE m.kind = 'recv' AND m.created_at = ? ORDER BY p.name`, p.created_at) };
}
/** Admin: change a GCMMF bill already in stock (packets per line, 0 = remove the line; bill number, total, crates). Stock follows. */
export function editPurchase(id: number, x: { bill_no: string; total: number; crates_sent: number | null; crate_closing: number | null; lines: { id: number; qty: number }[] }) {
  need('admin');
  const cur = purchaseLines(id);
  if (!cur) throw new Error('This bill is not in stock any more.');
  if (!x.bill_no.trim()) throw new Error('Type the bill number.');
  if (db.getFirstSync('SELECT 1 FROM purchases WHERE bill_no = ? AND id <> ?', x.bill_no.trim(), id)) throw new Error(`Bill ${x.bill_no.trim()} is already in stock.`);
  if (x.lines.some((l) => !(l.qty >= 0))) throw new Error('Packets must be 0 or more.');
  db.withTransactionSync(() => {
    let units = 0;
    for (const l of cur.lines) {
      const q = x.lines.find((y) => y.id === l.id)?.qty ?? l.qty;
      if (q > 0) { if (q !== l.qty) db.runSync('UPDATE stock_moves SET qty = ? WHERE id = ?', q, l.id); units += q; }
      else db.runSync('DELETE FROM stock_moves WHERE id = ?', l.id);
      if (q !== l.qty) logEdit('purchase', id, { product: l.name, qty: l.qty }, { product: l.name, qty: q });
    }
    db.runSync('UPDATE purchases SET bill_no = ?, total = ?, units = ?, crates_sent = ?, crate_closing = ? WHERE id = ?',
      x.bill_no.trim(), round2(x.total), units, x.crates_sent, x.crate_closing, id);
  });
  changed();
}
/** Admin: take a GCMMF bill out of stock completely (added by mistake, or twice). */
export function deletePurchase(id: number) {
  need('admin');
  const cur = purchaseLines(id);
  if (!cur) return;
  db.withTransactionSync(() => {
    db.runSync("DELETE FROM stock_moves WHERE kind = 'recv' AND created_at = ?", cur.p.created_at);
    db.runSync('DELETE FROM purchases WHERE id = ?', id);
  });
  changed();
}
/** Admin: change what a shelf count (morning check or final count) says was counted. Stock follows (a count is the stock). */
export function editCount(moveId: number, counted: number) {
  need('admin');
  if (!(counted >= 0) || !Number.isFinite(counted)) throw new Error('Type the count (0 or more).');
  const m = db.getFirstSync<{ kind: string; counted: number | null }>('SELECT kind, counted FROM stock_moves WHERE id = ?', moveId);
  if (!m || (m.kind !== 'count' && m.kind !== 'mcount')) throw new Error('This count is not there any more.');
  db.runSync('UPDATE stock_moves SET counted = ? WHERE id = ?', Math.round(counted * 1000) / 1000, moveId);
  changed();
}
/** Admin: delete a shelf count entry (counted by mistake). The stock goes back to what the other entries say. */
export function deleteCount(moveId: number) {
  need('admin');
  db.runSync("DELETE FROM stock_moves WHERE id = ? AND kind IN ('count', 'mcount', 'adj')", moveId);
  changed();
}
/** The start of the day `n` days before `day` (for lists of days). */
export const daysBefore = (day: number, n: number) => dayStart(day - n * DAY);
export const purchasesOn = (day: number) => allPurchases().filter((p) => supplyKey(p) === dayKey(day));
/**
 * What GCMMF debits on `day` (client 9-Dec-2026: "the GCMMF bill shown here is already paid yesterday; today evening the bill will be
 * generated and paid by night"): the bill for the next morning's supply is made in the evening and paid that night, so it belongs to
 * this day's GCMMF balance, though it is scanned into the app the next morning.
 */
export const gcmmfBilledOn = (day: number) => round2(purchasesOn(day + DAY).reduce((a, x) => a + (x.total ?? 0), 0));
const stockedKind = (at: number) => billKind(db.getAllSync<{ name: string }>("SELECT p.name FROM stock_moves m JOIN products p ON p.id = m.product_id WHERE m.kind = 'recv' AND m.created_at = ?", at).map((r) => r.name));
/** Which bills (milk, curd) came on each of the last days with GCMMF bills, up to the ones received on `day`. */
function usualBills(day: number): BillKind[][] {
  const by = new Map<string, BillKind[]>();
  for (const p of allPurchases()) if (p.created_at >= day - 6 * DAY && p.created_at < day + DAY) { const k = dayKey(p.created_at); by.set(k, [...(by.get(k) ?? []), stockedKind(p.created_at)]); }
  return [...by.values()];
}
/** Money left with GCMMF after the bill made on the evening of `day` (1.46.48, client: "find the crate balance and remaining balance from the bill"):
 * the bill prints the crates but no money balance, so: the last balance typed + paid - bills - (crates held now - then) × deposit. */
export function gcmmfLeft(day: number) {
  const t = gcmmfBalanceAsOf(day);
  if (!t) return null;
  const m = bookMoves('GCMMF', keyDay(t.k) + DAY, day + DAY);
  return { left: round2(t.balance + m.inn - m.out + m.crates + m.adj), crates: cratesHeldAt(day), from: t.k };
}
/**
 * 1.43.7 (client 10-Dec-2026: "Keep today's bill amount in dashboard with unsold stock value also"): the GCMMF bill made this evening (for
 * the next morning's supply, counted on this day since 1.43.3): the uploaded bill(s), else an estimate from that indent at landing prices;
 * and this morning's bill (received today).
 */
export function billTonight(day: number) {
  const next = day + DAY, bills = purchasesOn(next), prod = new Map(products().map((p) => [p.id, p])), indent = indentOf(next), indented = indent.size > 0;
  // 1.46.46: no indent saved yet: what the shops' orders for that day would come to (suggested crates)
  const ask: [number, number][] = bills.length ? [] : indented ? [...indent] : indentPlan(next).filter((r) => r.suggest > 0).map((r) => [r.id, r.suggest]);
  const line = (id: number, qty: number) => { const p = prod.get(id), rate = p?.cost ?? 0; return { id, name: p?.name ?? '?', unit: p?.unit ?? '', per: p?.per_crate ?? 0, qty, rate, amount: round2(qty * rate) }; };
  const sum = (x: Iterable<[number, number]>) => { let v = 0; for (const [id, q] of x) v += q * (prod.get(id)?.cost ?? 0); return round2(v); };
  const morning = purchasesOn(day), rate = crateRate(), all = (x: [number, number][]) => crateCount(x.map(([id, qty]) => ({ name: '', per_crate: 0, ...prod.get(id), qty })));
  // crates × deposit are charged with the bill, but not printed in its total (client 27-Dec-2026)
  const crates = bills.length ? bills.reduce((a, b) => a + (b.crates_sent ?? all((purchaseLines(b.id!)?.lines ?? []).map((l) => [l.product_id, l.qty]))), 0) : all(ask);
  const goods = bills.length ? round2(bills.reduce((a, x) => a + (x.total ?? 0), 0)) : sum(ask);
  const total = round2(goods + crates * rate), paidNow = sentToGcmmf(day), g = gcmmfLeft(day - DAY), closing = bills.length ? crateAccount().days.find((x) => x.k === dayKey(next))?.closing ?? null : null;
  // empty crates GCMMF credited since the last bill: exact from this bill's closing crate balance; before the bill, as many as the last time
  const lastBack = crateAccount().days.filter((x) => x.k <= dayKey(day) && x.credited != null).pop()?.credited ?? 0;
  const exact = closing != null && g?.crates != null, empties = exact ? g!.crates! + crates - closing! : lastBack, credit = round2(empties * rate);
  const toCome = bills.length ? billsToCome(usualBills(day), bills.map((b) => stockedKind(b.created_at))) : []; // 1.46.49: only one of the two bills is in
  const missing = g && g.left < -1 ? round2(-g.left) : 0; // GCMMF gives nothing unpaid: below zero = payments not entered here
  return { crates, rate, deposit: round2(crates * rate), goods, total, last: g?.left ?? null, empties, credit, exact, missing, toCome, pay: !g || missing || toCome.length || !(total > 0) ? null : round2(total - credit - g.left - paidNow), amount: round2(bills.reduce((a, x) => a + (x.total ?? 0), 0)), bills: bills.length, estimate: sum(indent), indented, orders: bills.length || indented ? 0 : sum(ask),
    uncosted: ask.filter(([id]) => !((prod.get(id)?.cost ?? 0) > 0)).length, paid: paidNow, list: bills.map((b) => ({ no: b.bill_no, total: b.total ?? 0 })),
    lines: ask.filter(([, q]) => q > 0).map(([id, q]) => line(id, q)).sort((a, b) => b.amount - a.amount),
    supply: dayKey(next), morning: round2(morning.reduce((a, x) => a + (x.total ?? 0), 0)), morningBills: morning.length };
}
/**
 * The GCMMF balance of one day, step by step (1.46.49, client 28-Dec-2026: asked why the balance is so high before the bill, and for the opening):
 * opening (after last night's bill) + paid + crates back less crates sent − tonight's bill = balance after the bill. closing = null while a
 * bill or its crate figure is still to come. typed = the balance typed for this day, diff = typed − worked out ("typed might be different").
 */
export function gcmmfDay(day: number) {
  const b = billTonight(day), adj = bookMoves('GCMMF', day, day + DAY).adj, open = gcmmfLeft(day - DAY);
  const crates = round2(b.credit - b.deposit), typed = gcmmfRow(day)?.balance ?? null;
  // an opening worked out over a night whose bill was not added to stock yet is too high
  const late = open && open.from !== dayKey(day - DAY) ? (purchasesOn(day).length ? billsToCome(usualBills(day - DAY), purchasesOn(day).map((x) => stockedKind(x.created_at))) : usualBills(day - DAY).length >= 3 ? ['milk', 'curd'] as BillKind[] : []) : [];
  const closing = open && b.bills && !b.toCome.length && b.exact && !late.length ? round2(open.left + b.paid + crates - b.goods + adj) : null;
  const diff = typed != null && closing != null ? round2(typed - closing) : null;
  const row = gcmmfRow(day), at = (sql: string, a: number) => db.getFirstSync<{ t: number | null }>(sql, a, a + DAY)?.t ?? null;
  // when each figure is from: last payment, bill added to stock, balance typed (and by whom)
  const when = { paid: at("SELECT MAX(at) t FROM transfers WHERE to_acct = 'GCMMF' AND kind != 'deposit' AND at >= ? AND at < ?", day), bill: purchasesOn(day + DAY).reduce<number | null>((a, x) => Math.max(a ?? 0, x.created_at), null),
    typed: typed != null ? row!.updated_at : null, by: row?.by_name ?? '' };
  return { k: dayKey(day), when, opening: open?.left ?? null, from: open?.from ?? null, late, paid: b.paid, bills: b.bills, goods: b.goods, list: b.list, toCome: b.toCome,
    // the bill is scanned the next morning (client 28-Dec-2026): until then, what the balance should be after the expected bill
    expected: !b.bills && !late.length && b.pay != null ? round2(adj - b.pay) : null,
    cratesKnown: b.exact, sent: b.crates, empties: b.empties, rate: b.rate, crates, adj, closing, typed, diff, why: diff != null && Math.abs(diff) >= 1 ? balanceGapWhy(diff, b.rate, b.list) : '' };
}
/** Before a typed GCMMF balance is saved: what to look at if it is not what the app works out for that day (null = agrees, or nothing to compare with). */
export function gcmmfTypedGap(day: number, v: number) {
  const g = gcmmfDay(day);
  if (g.closing == null || Math.abs(v - g.closing) < 1) return null;
  const diff = round2(v - g.closing);
  return { worked: g.closing, diff, why: balanceGapWhy(diff, g.rate, g.list) };
}
/** Tonight's bill against the money (27-Dec-2026, client: "after bill I can understand the collection amount and shortages or excess"): today's
 * collection less the bill, and what is left of all the money. An uploaded bill is already in the GCMMF balance: not taken off twice. */
export function billCover(day: number) {
  const b = billTonight(day), bill = b.total, collected = dashMoney(day).collected, m = indentMoney(day + DAY);
  const last = db.getFirstSync<{ t: number | null }>("SELECT MAX(at) t FROM transfers WHERE to_acct = 'GCMMF' AND kind != 'deposit' AND at < ?", day + DAY)?.t ?? null;
  const gcmmf = b.last != null ? round2(b.last + b.paid + b.credit) : m.gcmmf == null ? null : round2(m.gcmmf + (b.bills ? b.amount : 0)); // before tonight's bill
  const back = crateAccount().days.filter((x) => x.k <= dayKey(day + DAY) && x.credited != null && x.closing != null).pop();
  return { b, bill, back: back ? { k: back.k, crates: back.credited!, amount: round2(back.credited! * b.rate) } : null, collected: round2(collected), diff: round2(collected - bill), bank: m.bank, people: round2(m.people), gcmmf, last,
    left: gcmmf == null || m.bank == null ? null : round2(gcmmf + m.bank + m.people - bill) };
}
/** Fill in a received bill's crate figures (read from the bill file later). Only empty figures are filled; typed day totals still win. */
export function setPurchaseCrates(billNo: string, sent: number | null, closing: number | null) {
  need('ops');
  db.runSync('UPDATE purchases SET crates_sent = COALESCE(crates_sent, ?), crate_closing = COALESCE(crate_closing, ?) WHERE bill_no = ?', sent, closing, billNo);
  changed();
}
/** Ops/admin: the GCMMF balance as on that date, and crate figures when the bills' ones are missing or wrong (null = use the bills). */
export function saveGcmmf(day: number, x0: { balance?: number | null; crates_sent?: number | null; crate_closing?: number | null; cash?: number | null; bank?: number | null; expenses?: number | null; exp_note?: string }) {
  // a field not given keeps what is saved (Close the day saves the money figures, the GCMMF screen the crate figures)
  const old = gcmmfRow(day);
  const x = { balance: x0.balance !== undefined ? x0.balance : old?.balance ?? null, crates_sent: x0.crates_sent !== undefined ? x0.crates_sent : old?.crates_sent ?? null,
    crate_closing: x0.crate_closing !== undefined ? x0.crate_closing : old?.crate_closing ?? null, cash: x0.cash !== undefined ? x0.cash : old?.cash ?? null,
    bank: x0.bank !== undefined ? x0.bank : old?.bank ?? null, expenses: x0.expenses !== undefined ? x0.expenses : old?.expenses ?? null,
    exp_note: x0.exp_note !== undefined ? x0.exp_note.trim() : old?.exp_note ?? '' };
  if (x.expenses != null && !(x.expenses >= 0)) throw new Error('Expenses must be 0 or more.');
  need('ops');
  assertOpen(dayStart(day) + 12 * 3600e3); // a previous day's GCMMF entry: frozen like everything else
  if (x.cash != null && !Number.isFinite(x.cash)) throw new Error('Cash must be a number.');
  if (x.bank != null && !Number.isFinite(x.bank)) throw new Error('Bank balance must be a number.');
  for (const v of [x.crates_sent, x.crate_closing]) if (v != null && !(v >= 0)) throw new Error('Crates must be 0 or more.');
  if (x.balance != null && !Number.isFinite(x.balance)) throw new Error('Balance must be a number.');
  db.runSync('INSERT OR REPLACE INTO gcmmf(k, balance, crates_sent, crate_closing, updated_at, by_name, cash, bank, expenses, exp_note) VALUES (?,?,?,?,?,?,?,?,?,?)',
    dayKey(day), x.balance, x.crates_sent, x.crate_closing, Date.now(), editor, x.cash, x.bank, x.expenses, x.exp_note);
  changed();
}
/** Every day with a GCMMF bill or a GCMMF entry: crates sent (added) / closing (one balance, the latest bill's) from the bills, typed values win. */
export function crateAccount() {
  const byDay = new Map<string, PurchaseCrates[]>();
  for (const p of allPurchases()) { const k = supplyKey(p); byDay.set(k, [...(byDay.get(k) ?? []), p]); }
  const bills = new Map([...byDay].map(([k, ps]) => [k, dayCrates(ps)]));
  const typed = new Map(db.getAllSync<GcmmfRow>('SELECT * FROM gcmmf').map((r) => [r.k, r]));
  const keys = new Set([...bills.keys(), ...[...typed.values()].filter((r) => r.crates_sent != null || r.crate_closing != null).map((r) => r.k)]);
  return crateDays([...keys].map((k) => {
    const b = bills.get(k), t = typed.get(k);
    return { k, sent: t?.crates_sent ?? b?.sent ?? null, closing: t?.crate_closing ?? b?.closing ?? null };
  }));
}
/** The last GCMMF balance typed on or before `day`. */
export const gcmmfBalanceAsOf = (day: number) => db.getFirstSync<{ k: string; balance: number }>(
  'SELECT k, balance FROM gcmmf WHERE balance IS NOT NULL AND k <= ? ORDER BY k DESC LIMIT 1', dayKey(day)) ?? null;

/** Last cash in hand typed on or before `day`. */
export const cashAsOf = (day: number) => db.getFirstSync<{ k: string; cash: number }>(
  'SELECT k, cash FROM gcmmf WHERE cash IS NOT NULL AND k <= ? ORDER BY k DESC LIMIT 1', dayKey(day)) ?? null;

/** Last bank balance (all accounts) typed on or before `day`. */
export const bankAsOf = (day: number) => db.getFirstSync<{ k: string; bank: number }>(
  'SELECT k, bank FROM gcmmf WHERE bank IS NOT NULL AND k <= ? ORDER BY k DESC LIMIT 1', dayKey(day)) ?? null;
// ---- each bank's balance (1.42.2, client 8-Dec-2026: "while showing bank balance, show BOI or any other bank in the dashboard") ----
// Typed at Close the day, one figure per bank, kept in a days row "banks <date>" (summary = {bank: amount}); their sum is the day's
// bank total in the GCMMF entry, so every check that uses the total carries on unchanged.
const banksKey = (day: number) => `banks ${dayKey(day)}`;
export function saveBankBalances(day: number, bal: Record<string, number | null>) {
  need('ops');
  assertOpen(dayStart(day) + 12 * 3600e3);
  const typed = Object.fromEntries(Object.entries(bal).filter(([, v]) => v != null && Number.isFinite(v)).map(([k, v]) => [k, round2(v!)]));
  if (!Object.keys(typed).length) return;
  // a bank left empty keeps its last figure, so the total is always every bank's latest balance
  const last = bankBalancesAsOf(day - DAY);
  const all = { ...Object.fromEntries(last.map((x) => [x.bank, x.amount])), ...typed };
  db.runSync('INSERT OR REPLACE INTO days(k, closed_at, by_name, summary) VALUES (?,?,?,?)', banksKey(day), Date.now(), editor, JSON.stringify(typed));
  saveGcmmf(day, { bank: round2(Object.values(all).reduce((x, v) => x + v, 0)) });
}
/** Each bank's latest typed balance on or before `day`, then what moved since (deposits in, transfers out; UPI into BOI, the collection account). */
export function bankBalancesAsOf(day: number) {
  const rows = db.getAllSync<{ k: string; summary: string }>("SELECT k, summary FROM days WHERE k LIKE 'banks %' AND k <= ? ORDER BY k DESC", banksKey(day));
  const latest = new Map<string, { amount: number; k: string }>();
  for (const r of rows) { let m: Record<string, number> = {}; try { m = JSON.parse(r.summary); } catch { /* bad row */ }
    for (const [bank, v] of Object.entries(m)) if (!latest.has(bank) && typeof v === 'number') latest.set(bank, { amount: v, k: r.k.slice(6) }); }
  const end = day + DAY;
  // 1.43.2 (client 9-Dec-2026: "bank balance should be dynamic: as cash is deposited by users it should increase or decrease"): no
  // figure typed per bank yet -> the last typed bank total is BOI's (the collection account) and every other bank starts at 0 that day
  const tot = latest.size ? null : bankAsOf(day);
  if (tot) for (const b of BANKS) latest.set(b, { amount: b === 'BOI' ? tot.bank : 0, k: tot.k });
  return [...new Set<string>([...BANKS, ...latest.keys()])].map((bank) => {
    const t = latest.get(bank);
    if (!t) return { bank, amount: 0, k: null as string | null, typed: null as number | null, moved: 0, fromTotal: false };
    const from = keyDay(t.k) + DAY; // the typed figure is the end of that day
    const inn = db.getFirstSync<{ v: number }>("SELECT COALESCE(SUM(amount), 0) v FROM transfers WHERE kind = 'deposit' AND to_acct = ? AND at >= ? AND at < ?", bank, from, end)!.v;
    const out = db.getFirstSync<{ v: number }>("SELECT COALESCE(SUM(amount), 0) v FROM transfers WHERE kind NOT IN ('deposit', 'handover') AND from_acct = ? AND at >= ? AND at < ?", bank, from, end)!.v;
    // 1.43.2 (client: "it might be cash or UPI, it is a deposit"): UPI reaches the bank as a "Collection -> bank" entry like cash, so
    // payments are not added again here (that counted UPI twice)
    // expenses paid straight from this bank come off it too ('Bank' from older phones = BOI)
    const exp = db.getFirstSync<{ v: number }>("SELECT COALESCE(SUM(amount), 0) v FROM expenses WHERE (paid_from = ? OR (? = 'BOI' AND paid_from = 'Bank')) AND at >= ? AND at < ?", bank, bank, from, end)!.v;
    const moved = round2(inn - out - exp);
    return { bank, amount: round2(t.amount + moved), k: t.k, typed: t.amount, moved, fromTotal: !!tot };
  });
}
/** GCMMF balance now (1.43.2: "GCMMF balances also" dynamic): the last typed balance + paid to GCMMF since − GCMMF bills since. */
export function gcmmfBalanceLive(day: number) {
  const t = gcmmfBalanceAsOf(day);
  if (!t) return null;
  let paid = 0, billed = 0;
  for (let d = keyDay(t.k) + DAY; d <= day; d += DAY) { paid += sentToGcmmf(d); billed += gcmmfBilledOn(d); }
  return { balance: round2(t.balance + paid - billed), typed: t.balance, k: t.k, paid: round2(paid), billed: round2(billed) };
}
// ---- 1.45.0 balance book: expected vs statement (client 17-Dec-2026: "keep bank balance and GCMMF balances as expected because some
// entries might happen in GCMMF balance and bank balance without our knowledge which we need to record and correct the balances along
// with the original balances. Keep BOI and Central Bank separate in dashboard") ----
// Per account (BOI, Central Bank, GCMMF = the milk WD code 1034045, which also carries the dairy bills for now):
//  expected = the balance it STARTS from (a statement figure) + every entry since (deposits in, transfers out, expenses paid from it;
//             GCMMF: + paid to GCMMF − GCMMF bills ± crates (crates held at the start − crates held now) × deposit) + differences recorded;
//  statement = the last balance typed from the bank / GCMMF (Close the day, the GCMMF screen or Balances), kept as typed;
//  difference = statement − expected on the statement's date: something happened that the app does not know (bank charges, interest,
//             a GCMMF debit / credit note…). Recording it (amount + reason) is a "differences" entry: expected moves, the statement stays.
// Start = the date set on the Balances screen (settings 'book_from <acct>'), else the first statement typed.
export const BOOK = ['BOI', 'Central Bank', 'GCMMF'] as const;
export type BookAcct = typeof BOOK[number];
export const BOOK_REASONS = ['Bank charges', 'Interest', 'GCMMF debit note', 'GCMMF credit note', 'Crate credit', 'Entry missed in app', 'Other'] as const;
export type BookAdj = { k: string; key: string; acct: string; amount: number; reason: string; note: string; at: number; by: string };
/** Every statement balance typed for an account, oldest first ('YYYY-MM-DD' = end of that day). */
export function statementsOf(acct: BookAcct): { k: string; amount: number }[] {
  if (acct === 'GCMMF') return db.getAllSync<{ k: string; balance: number }>('SELECT k, balance FROM gcmmf WHERE balance IS NOT NULL ORDER BY k').map((r) => ({ k: r.k, amount: r.balance }));
  const out: { k: string; amount: number }[] = [];
  for (const r of db.getAllSync<{ k: string; summary: string }>("SELECT k, summary FROM days WHERE k LIKE 'banks %' ORDER BY k")) {
    let m: Record<string, number> = {}; try { m = JSON.parse(r.summary); } catch { /* bad row */ }
    if (typeof m[acct] === 'number') out.push({ k: r.k.slice(6), amount: m[acct] });
  }
  return out;
}
export function bookAdjustments(acct?: string): BookAdj[] {
  return db.getAllSync<{ k: string; closed_at: number; by_name: string; summary: string }>("SELECT k, closed_at, by_name, summary FROM days WHERE k LIKE 'adj %' ORDER BY k").map((r) => {
    let m: { acct?: string; amount?: number; reason?: string; note?: string } = {}; try { m = JSON.parse(r.summary); } catch { /* bad row */ }
    return { k: r.k.slice(4, 14), key: r.k, acct: m.acct ?? '', amount: Number(m.amount) || 0, reason: m.reason ?? '', note: m.note ?? '', at: r.closed_at, by: r.by_name };
  }).filter((a) => !acct || a.acct === acct);
}
/** Record what made a difference (+ money came into the account, − went out), on the day it happened. */
export function addBookAdjustment(acct: BookAcct, day: number, amount: number, reason: string, note = '') {
  need('ops');
  if (!(BOOK as readonly string[]).includes(acct)) throw new Error('Pick the account.');
  if (!Number.isFinite(amount) || Math.abs(amount) < 0.005) throw new Error('Type the amount (minus for money that went out).');
  if (!reason.trim()) throw new Error('Pick the reason.');
  assertOpen(dayStart(day) + 12 * 3600e3);
  db.runSync('INSERT INTO days(k, closed_at, by_name, summary) VALUES (?,?,?,?)', `adj ${dayKey(day)} ${newId()}`, Date.now(), editor,
    JSON.stringify({ acct, amount: round2(amount), reason: reason.trim(), note: note.trim() }));
  changed();
}
export function deleteBookAdjustment(key: string) {
  need('ops');
  if (!key.startsWith('adj ')) return;
  assertOpen(keyDay(key.slice(4, 14)) + 12 * 3600e3);
  db.runSync('DELETE FROM days WHERE k = ?', key); changed();
}
const bookFromKey = (acct: string) => `book_from ${acct}`;
export const bookFrom = (acct: BookAcct) => db.getFirstSync<{ v: string }>('SELECT v FROM settings WHERE k = ?', bookFromKey(acct))?.v || '';
/** Start the expected balance from the statement typed on `day` (ops). */
export function setBookFrom(acct: BookAcct, day: number) {
  need('ops');
  const k = dayKey(day);
  if (!statementsOf(acct).some((x) => x.k === k)) throw new Error(`No ${acct} statement balance typed for ${k.split('-').reverse().join('-')}.`);
  db.runSync('INSERT OR REPLACE INTO settings(k, v) VALUES (?, ?)', bookFromKey(acct), k); changed();
}
/** Type a statement balance for one account on `day` (the end of that day). */
export function saveStatement(acct: BookAcct, day: number, amount: number) {
  if (!Number.isFinite(amount)) throw new Error('Type the balance (minus if overdrawn / we owe GCMMF).');
  if (acct === 'GCMMF') { need('ops'); saveGcmmf(day, { balance: round2(amount) }); return; }
  let had: Record<string, number> = {}; // the other bank's balance typed for that day stays
  try { had = JSON.parse(db.getFirstSync<{ summary: string }>('SELECT summary FROM days WHERE k = ?', banksKey(dayStart(day)))?.summary ?? '{}'); } catch { /* bad row */ }
  saveBankBalances(day, { ...had, [acct]: amount });
}
/** Crates held with GCMMF at the end of day `g`: typed on the GCMMF screen that day, else the last bill's closing balance up to the bill made that night. */
function cratesHeldAt(g: number): number | null {
  const typed = db.getFirstSync<{ c: number }>('SELECT crate_closing c FROM gcmmf WHERE k = ? AND crate_closing IS NOT NULL', dayKey(g));
  if (typed) return typed.c;
  const last = crateAccount().days.filter((d) => d.closing != null && d.k <= dayKey(g + DAY)).at(-1);
  return last?.closing ?? null;
}
/** The entries the app knows on one account over whole days [from, to): money in (+) and out (−), and, for GCMMF, the crate change. */
function bookMoves(acct: BookAcct, from: number, to: number) {
  if (to <= from) return { inn: 0, out: 0, crates: 0, adj: 0 };
  const adj = round2(bookAdjustments(acct).filter((a) => { const t = keyDay(a.k); return t >= from && t < to; }).reduce((x, a) => x + a.amount, 0));
  if (acct === 'GCMMF') {
    let inn = 0, out = 0;
    for (let d = from; d < to; d += DAY) { inn += sentToGcmmf(d); out += gcmmfBilledOn(d); }
    const a = cratesHeldAt(from - DAY), b = cratesHeldAt(to - DAY);
    const crates = a != null && b != null ? round2((a - b) * crateRate()) : 0;
    return { inn: round2(inn), out: round2(out), crates, adj };
  }
  const inn = db.getFirstSync<{ v: number }>("SELECT COALESCE(SUM(amount), 0) v FROM transfers WHERE kind = 'deposit' AND to_acct = ? AND at >= ? AND at < ?", acct, from, to)!.v;
  const sent = db.getFirstSync<{ v: number }>("SELECT COALESCE(SUM(amount), 0) v FROM transfers WHERE kind NOT IN ('deposit', 'handover') AND from_acct = ? AND at >= ? AND at < ?", acct, from, to)!.v;
  const exp = db.getFirstSync<{ v: number }>("SELECT COALESCE(SUM(amount), 0) v FROM expenses WHERE (paid_from = ? OR (? = 'BOI' AND paid_from = 'Bank')) AND at >= ? AND at < ?", acct, acct, from, to)!.v;
  return { inn: round2(inn), out: round2(sent + exp), crates: 0, adj };
}
export type BookLine = { acct: BookAcct; start: { k: string; amount: number } | null; expected: number | null; statement: { k: string; amount: number } | null;
  expectedAtStatement: number | null; diff: number | null; since: { inn: number; out: number; crates: number; adj: number } | null };
/** Expected vs statement for each account at the end of `day`. */
export function balanceBook(day: number): BookLine[] {
  const end = dayStart(day) + DAY;
  return BOOK.map((acct) => {
    const all = statementsOf(acct).filter((x) => keyDay(x.k) < end), set = bookFrom(acct);
    const start = (set ? all.find((x) => x.k === set) : null) ?? all[0] ?? null;
    const statement = all.at(-1) ?? null;
    if (!start) return { acct, start: null, expected: null, statement, expectedAtStatement: null, diff: null, since: null };
    const s0 = keyDay(start.k) + DAY;
    const tot = (m: { inn: number; out: number; crates: number; adj: number }) => m.inn - m.out + m.crates + m.adj;
    const since = bookMoves(acct, s0, end);
    const expected = round2(start.amount + tot(since));
    let expectedAtStatement: number | null = null, diff: number | null = null;
    if (statement && statement.k >= start.k) {
      expectedAtStatement = round2(start.amount + tot(bookMoves(acct, s0, keyDay(statement.k) + DAY)));
      diff = round2(statement.amount - expectedAtStatement);
    }
    return { acct, start, expected, statement, expectedAtStatement, diff, since };
  });
}

// ---- a statement uploaded each day, against the app's entries (1.46.49) ----
/** The app's entries on one account, two days either side of the statement (a bank posts later at times). */
function statementEntries(acct: BookAcct, from: string, to: string): AppEntry[] {
  const a = keyDay(from) - 2 * DAY, b = keyDay(to) + 3 * DAY, out: AppEntry[] = [];
  const add = (x: Omit<AppEntry, 'k' | 'key'> & { at: number }) => out.push({ ...x, key: `${x.type}${x.id}`, k: dayKey(x.at) });
  const ts = db.getAllSync<Transfer>("SELECT * FROM transfers WHERE at >= ? AND at < ? AND kind != 'handover' ORDER BY at", a, b);
  if (acct === 'GCMMF') {
    for (const t of ts) if (t.to_acct === 'GCMMF' && t.kind !== 'deposit') add({ at: t.at, amount: t.amount, type: 'transfer', id: t.id, note: t.note, bill: '', payer: t.from_acct, label: `Paid from ${payerOf(t)}` });
    // a bill is made the night before it is added to stock
    for (const p of allPurchases()) if (p.created_at - DAY >= a && p.created_at - DAY < b) add({ at: p.created_at - DAY, amount: -(p.total ?? 0), type: 'bill', id: p.id!, note: '', bill: p.bill_no, label: `Bill ${p.bill_no}` });
  } else {
    for (const t of ts) if (t.kind === 'deposit' ? t.to_acct === acct : t.from_acct === acct)
      add({ at: t.at, amount: t.kind === 'deposit' ? t.amount : -t.amount, type: 'transfer', id: t.id, note: t.note, bill: '', label: t.kind === 'deposit' ? `From ${t.from_acct === 'Collection' ? 'collection' : t.from_acct}` : `To ${t.to_acct}` });
    for (const e of db.getAllSync<Expense>('SELECT * FROM expenses WHERE at >= ? AND at < ?', a, b)) if (expBankOf(e.paid_from) === acct) add({ at: e.at, amount: -e.amount, type: 'expense', id: e.id, note: e.note, bill: '', label: `Expense: ${e.type}` });
  }
  for (const x of bookAdjustments(acct)) { const at = keyDay(x.k) + DAY / 2; if (at >= a && at < b) add({ at, amount: x.amount, type: 'adj', id: Number(x.key.split(' ')[2]) || 0, note: x.note, bill: '', label: `Difference: ${x.reason}` }); }
  return out;
}
/** Who a transfer out was paid from. Blank: BOI on entries before 1.20.0; "payer not named" on the ones entered from the GCMMF ledger. */
export const payerOf = (t: { from_acct: string; note: string }) => t.from_acct || (/payer not named/i.test(t.note) ? 'payer not named' : 'BOI');
export const statementMatch = (acct: BookAcct, st: Statement) => matchStatement(st.lines, statementEntries(acct, st.from, st.to), st.from, st.to, paperName(acct));
const paperName = (acct: BookAcct) => (acct === 'GCMMF' ? 'GCMMF ledger' : `${acct} statement`);
/**
 * The original balance at the end of a statement. A bank prints it. The GCMMF ledger prints what is owed without the crates, so:
 * Available Amt = deposit − owed − crates held × ₹150 (agreed to the paisa with the GCMMF app). The deposit is kept once worked out.
 */
export function statementBalance(acct: BookAcct, st: Statement): { amount: number | null; expected: number | null; deposit: number | null; waitBill: boolean; before: number | null } {
  const end = keyDay(st.to), line = balanceBook(end).find((x) => x.acct === acct)!;
  if (acct !== 'GCMMF') {
    const prev = balanceBook(end - (Math.round((end - keyDay(st.from)) / DAY) + 1) * DAY).find((x) => x.acct === acct)!.expected;
    return { amount: st.closing, expected: line.expected, deposit: null, waitBill: false, before: st.opening != null && prev != null ? round2(st.opening - prev) : null };
  }
  const open = gcmmfLeft(keyDay(st.from) - DAY), rate = crateRate(), kept = Number(db.getFirstSync<{ v: string }>("SELECT v FROM settings WHERE k = 'gcmmf_deposit'")?.v) || null;
  const deposit = kept ?? (open?.crates != null && st.opening != null ? round2(open.left + st.opening + open.crates * rate) : null);
  const b = billTonight(end), ready = b.bills > 0 && !b.toCome.length && b.exact, crates = ready ? cratesHeldAt(end) : null;
  return { amount: deposit != null && st.closing != null && crates != null ? round2(deposit - st.closing - crates * rate) : null, expected: ready ? gcmmfWorked(end) : null, deposit, waitBill: !ready, before: null };
}
/** The balance worked out for the night of `day`, whatever was typed that day. */
const gcmmfWorked = (day: number) => gcmmfDay(day).closing;
export function saveStatementBalance(acct: BookAcct, st: Statement, amount: number) {
  need('ops');
  const x = statementBalance(acct, st);
  if (acct === 'GCMMF' && x.waitBill) throw new Error('Scan the bill of that night first: its crates are part of the balance.');
  fromPaper(() => saveStatement(acct, keyDay(st.to), amount));
  if (acct === 'GCMMF' && isAdmin() && x.deposit != null && Math.abs((x.amount ?? 0) - amount) < 0.01) { db.runSync("INSERT OR REPLACE INTO settings(k, v) VALUES ('gcmmf_deposit', ?)", String(x.deposit)); changed(); }
}
/** Start a bank's expected balance from this statement's opening: the evening before its first line. */
export function startFromStatement(acct: BookAcct, st: Statement) {
  if (acct === 'GCMMF' || st.opening == null) throw new Error('This statement has no opening balance.');
  const day = daysBefore(keyDay(st.from) + DAY / 2, 1);
  fromPaper(() => saveStatement(acct, day, st.opening!)); setBookFrom(acct, day);
}
export const BANK_CHARGES = 'Bank charges', CAME_IN = ['Interest', 'Other came in'] as const, WENT_OUT = [BANK_CHARGES, 'Other went out'] as const;
/** Who can have paid GCMMF, and who can have sent money to the bank. */
export const statementPayers = () => [...BANKS, ...cashPeople(), 'Own money'];
export const statementSenders = () => [SHOPS_UPI, ...cashPeople(), ...CAME_IN];
export const statementUses = () => [...TRANSFER_TO, ...bankPeople(), ...otherSuppliers(), ...EXPENSE_TYPES.filter((e) => e !== 'Any other'), ...WENT_OUT];
/** What a line is most likely, from its text ('' = ask). */
export function statementGuess(acct: BookAcct, l: StLine): string {
  if (acct === 'GCMMF') return '';
  const words = l.text.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 3); // banks cut names short: "BHASKA"
  const named = (who: string[]) => who.find((n) => n.toLowerCase().split(' ').some((p) => p.length > 3 && words.some((w) => w === p || (w.length > 4 && p.startsWith(w))))) ?? '';
  if (/neft.*phonepe/i.test(l.text) && l.amount > 0) return SHOPS_UPI;
  if (l.amount < 0) return /gcmmf|amul|gujarat\s*co/i.test(l.text) ? 'GCMMF' : /charge|chrg|\bsms\b|gst\b|\bfee\b/i.test(l.text) ? BANK_CHARGES : /hdfc/i.test(l.text) ? 'HDFC' : named(bankPeople());
  return /\bint(erest)?\b/i.test(l.text) && !/upi|imps|neft/i.test(l.text) ? 'Interest' : named(cashPeople());
}
/** Enter one statement line the app does not have, on its own day. A payment to GCMMF already entered without its payer is named, never entered twice. */
export const enterStatementLine = (acct: BookAcct, l: StLine, as: string): string => { need('ops'); return fromPaper(() => enterLine(acct, l, as)); };
function enterLine(acct: BookAcct, l: StLine, as: string): string {
  const day = dayStart(keyDay(l.k) + DAY / 2), at = l.k === dayKey(Date.now()) ? Date.now() : day + 12 * 3600e3, amt = Math.abs(l.amount), src = paperName(acct);
  const note = [src, l.ref, l.text].filter(Boolean).join(' ').slice(0, 140);
  if (l.what === 'bill') throw new Error('A bill comes in by scanning it and adding it to stock.');
  if (acct === 'GCMMF' && l.what === 'note') { addBookAdjustment('GCMMF', day, l.amount, l.amount > 0 ? 'GCMMF credit note' : 'GCMMF debit note', note); return 'entered'; }
  if (!as) throw new Error('Choose who paid, or what it was for.');
  if (acct === 'GCMMF') {
    if (l.amount < 0) { addBookAdjustment('GCMMF', day, l.amount, 'GCMMF debit note', note); return 'entered'; }
    addTransfer(amt, 'GCMMF', note, at, as, 'out'); return 'entered';
  }
  if (l.amount > 0) {
    if ((CAME_IN as readonly string[]).includes(as)) addBookAdjustment(acct, day, amt, as === 'Interest' ? 'Interest' : 'Other', note);
    else addTransfer(amt, acct, note, at, 'Collection', 'deposit', as);
    return 'entered';
  }
  if ((WENT_OUT as readonly string[]).includes(as)) addBookAdjustment(acct, day, -amt, as === BANK_CHARGES ? 'Bank charges' : 'Other', note);
  else if ((EXPENSE_TYPES as readonly string[]).includes(as)) addExpense(day, as, amt, note, acct);
  else if (bankPeople().includes(as)) addBankToPerson(acct, as, amt, note, at);
  else {
    if (as === 'GCMMF') {
      const same = db.getAllSync<Transfer>("SELECT * FROM transfers WHERE to_acct = 'GCMMF' AND kind = 'out' AND ABS(amount - ?) < 0.01 AND at >= ? AND at < ? ORDER BY ABS(at - ?)", amt, day - 2 * DAY, day + 3 * DAY, at);
      const free = same.find((t) => !t.from_acct);
      if (free) { nameGcmmfPayer(free.id, acct); return 'payer named'; }
      const other = same.find((t) => t.from_acct !== acct);
      if (other) throw new Error(`${dayKey(other.at).split('-').reverse().join('-')}: this amount is already entered as paid to GCMMF from ${other.from_acct}. If it was paid from ${acct}, delete that entry first.`);
    }
    addTransfer(amt, as, note, at, acct, 'out');
  }
  return 'entered';
}
/** Is this bank statement our own account? 'ok', 'ask' (the first time, or no account number printed), 'other' (another bank or another account). */
export function statementOwner(acct: BookAcct, st: Statement): 'ok' | 'ask' | 'other' {
  if (acct === 'GCMMF') return 'ok';
  const known = db.getFirstSync<{ v: string }>('SELECT v FROM settings WHERE k = ?', `stmt_acct:${acct}`)?.v;
  if (st.bank && st.bank !== acct) return 'other';
  return !st.tail || !known ? 'ask' : known === st.tail ? 'ok' : 'other';
}
/** Remember the last 4 figures of our account, so another person's statement is never taken for it. */
export function keepStatementOwner(acct: BookAcct, st: Statement) {
  need('ops');
  if (acct !== 'GCMMF' && st.tail) { db.runSync('INSERT OR REPLACE INTO settings(k, v) VALUES (?, ?)', `stmt_acct:${acct}`, st.tail); changed(); }
}
const AUTO_FROM = '2027-01-01'; // the money is counted from here (client 2-Jan-2027); older days are only shown
/**
 * What the bank's own line says beyond doubt ('' = ask): the PhonePe shop QR's money, its charges, a payment to GCMMF. Not when something typed
 * near that day, but not on the statement, could be the same money with another amount.
 */
export function statementSure(acct: BookAcct, l: StLine, extra: AppEntry[]): string {
  if (acct === 'GCMMF' || l.what !== 'bank') return '';
  const typed = (re: RegExp, near = Infinity) => extra.some((a) => Math.abs(a.amount - l.amount) <= near * Math.abs(l.amount) && Math.sign(a.amount) === Math.sign(l.amount) && Math.abs(keyDay(a.k) - keyDay(l.k)) < 2.5 * DAY && re.test(a.label));
  if (l.amount > 0) return /neft.*phonepe/i.test(l.text) && !typed(/shops/i) && !typed(/collection/i, 0.1) ? SHOPS_UPI : '';
  if (/gcmmf/i.test(l.text) && !/charge|chrg/i.test(l.text)) return typed(/gcmmf/i) ? '' : 'GCMMF';
  return l.amount >= -1000 && /^charges?\b|chrg|\bcharges?\b|sms\s*ch/i.test(l.text) && !typed(/charge/i) ? BANK_CHARGES : '';
}
export type StatementAuto = { done: { line: StLine; as: string; how: string }[]; kept: number | null };
/**
 * Everything sure in an uploaded statement goes in by itself, and the original balance with it (client 2-Jan-2027: "updated automatically as and when
 * original statements got uploaded"). Nothing typed by a person is changed: a balance typed for that night stays. day: today, whose balance is not final.
 */
export function statementAuto(acct: BookAcct, st: Statement, o: { scan?: boolean; printed?: string } = {}): StatementAuto {
  need('ops');
  const from = cashStart(Date.now())?.k ?? AUTO_FROM, m = statementMatch(acct, st), done: StatementAuto['done'] = [];
  for (const line of m.missing) {
    const as = line.k < from || (o.scan && line.i === 0) ? '' : statementSure(acct, line, m.extra); if (!as) continue;
    try { done.push({ line, as, how: enterStatementLine(acct, line, as) }); } catch { /* stays in the list to answer */ }
  }
  let kept: number | null = null; const b = statementBalance(acct, st), deposit = acct !== 'GCMMF' || !!db.getFirstSync("SELECT 1 FROM settings WHERE k = 'gcmmf_deposit'");
  // the closing of a scan is looked at by a person; a statement printed the same evening may miss that day's last entries
  if (!o.scan && !b.waitBill && deposit && b.amount != null && st.to >= from && st.to < dayKey(Date.now()) && o.printed !== st.to && !statementsOf(acct).some((x) => x.k === st.to)) { saveStatementBalance(acct, st, b.amount); kept = b.amount; }
  return { done, kept };
}
/** A payment to GCMMF entered from its ledger without the payer: say whose account it was. That account's balance goes down by it. */
export function nameGcmmfPayer(id: number, from: string) {
  need('ops');
  const t = db.getFirstSync<Transfer>("SELECT * FROM transfers WHERE id = ? AND to_acct = 'GCMMF'", id);
  if (!t || t.from_acct || !from.trim()) return;
  db.runSync('UPDATE transfers SET from_acct = ?, note = ? WHERE id = ?', from.trim(), t.note.replace(/:?\s*payer not named/i, ''), id); changed();
}
/** When the money in one bank account, or with people (''), last changed up to the end of `day`: shown beside the balance. */
export function lastMoneyAt(acct: string, day: number): number | null {
  const end = dayStart(day) + DAY, one = (sql: string, ...a: (string | number)[]) => db.getFirstSync<{ t: number | null }>(sql, ...a)?.t ?? 0;
  const t = acct ? Math.max(one('SELECT MAX(at) t FROM transfers WHERE at < ? AND (to_acct = ? OR from_acct = ?)', end, acct, acct), one('SELECT MAX(at) t FROM expenses WHERE at < ? AND paid_from = ?', end, acct))
    : Math.max(one("SELECT MAX(created_at) t FROM payments WHERE created_at < ? AND (LOWER(mode) LIKE '%cash%' OR (mode = 'UPI' AND upi_to NOT IN ('', 'BOI')))", end), one("SELECT MAX(at) t FROM transfers WHERE at < ? AND kind IN ('deposit', 'handover', 'person')", end));
  return t || null;
}
/** Crates with shops at a moment: given out less taken back, all shops. */
export const cratesWithShops = (at: number) => db.getFirstSync<{ n: number }>('SELECT COALESCE(SUM(given - taken), 0) n FROM crates WHERE created_at < ?', at)!.n;

/**
 * Close of the day, client 5-Dec-2026: "what is my balance and where is my cash lying after profit or loss (GCMMF balance + cash in
 * hand + bank + with retailers + crate balance or any other), stock, crates". Where the business's money is at the end of `day`, the
 * same at the end of the day before, and whether the change is explained by the day's profit (+ partners' top-ups).
 * Cash / bank / GCMMF balance are typed per day; a day without its own entry uses the last one typed (`old` = from an earlier day).
 */
export function dayPosition(day: number) {
  const at = (d: number) => {
    const k = dayKey(d), cash = cashAsOf(d), bank = bankAsOf(d), gb = gcmmfBalanceAsOf(d);
    const crates = crateAccount().days.filter((x) => x.closing != null && x.k <= k).pop() ?? null;
    const rate = crateRate(), shopCrates = cratesWithShops(d + DAY), g = stockPointsDay(d).godown;
    const parts = { cash: cash?.cash ?? 0, bank: bank?.bank ?? 0, gcmmf: gb?.balance ?? 0, dues: duesAsOf(d + DAY),
      crates: round2((crates?.closing ?? 0) * rate), stock: round2(g.value), suppliers: -suppliersOwed(d + DAY).owed }; // 1.46.11: owed to other suppliers
    return { k, ...parts, total: round2(Object.values(parts).reduce((a, v) => a + v, 0)), typed: cash != null && bank != null && gb != null,
      from: { cash: cash?.k ?? null, bank: bank?.k ?? null, gcmmf: gb?.k ?? null, crates: crates?.k ?? null },
      crateBal: crates?.closing ?? null, crateDay: crates && crates.k === k ? crates : null, shopCrates, rate, stockQty: g.closing };
  };
  const today = at(day), prev = at(day - DAY);
  const pr = round2(profit(day, day + DAY).profit), row = gcmmfRow(day), expenses = round2(row?.expenses ?? 0), urgent = urgentExtra(day, day + DAY).total, net = round2(pr - expenses - urgent);
  const top = db.getFirstSync<{ t: number }>('SELECT COALESCE(SUM(amount), 0) t FROM topups WHERE at >= ? AND at < ?', day, day + DAY)!.t;
  const change = round2(today.total - prev.total);
  // what the money did today, explained: + net profit (sales profit - expenses paid) + partners' top-ups; the rest is "not explained"
  return { today, prev, profit: pr, expenses, urgent, net, topups: round2(top), change, unexplained: round2(change - net - top), checked: today.typed && prev.typed,
    row, shopMoves: cratesBetween(day, day + DAY) };
}

/** The last `n` days' money, newest first: total in the business, profit, expenses, net, not explained (Business as on date). */
export function moneyDays(day: number, n = 7) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const d0 = dayStart(day - i * DAY + 3600e3), p = dayPosition(d0);
    out.push({ k: dayKey(d0), total: p.today.total, profit: p.profit, expenses: p.expenses, net: p.net, change: p.change, unexplained: p.checked ? p.unexplained : null });
  }
  return out;
}
/** Expenses typed day by day (Close the day) from a date on: the total and the first day typed. */
export const expensesFrom = (fromKey: string, toKey: string) => db.getFirstSync<{ t: number; first: string | null }>(
  'SELECT COALESCE(SUM(expenses), 0) t, MIN(k) first FROM gcmmf WHERE expenses IS NOT NULL AND k >= ? AND k <= ?', fromKey, toKey)!;

// ---- collections vs bank: shops pay into the collection account (Bank of India); from there money goes to GCMMF / HDFC ----
export const TRANSFER_TO = ['GCMMF', 'HDFC', 'Uttamam'] as const; // 'Uttamam' (1.43.8): paid for Badam milk
/** The business's own bank accounts: collections are deposited into these, transfers out go from these. */
export const BANKS = ['BOI', 'Central Bank'] as const;
export type Transfer = { id: number; at: number; amount: number; to_acct: string; note: string; by_name: string; from_acct: string; kind: string };
/**
 * kind 'out' = from a bank (BOI / Central Bank) to GCMMF / HDFC / other; kind 'deposit' = collection money put into BOI / Central Bank
 * (`to` = the bank). `at` = when it happened (a bank email's / WhatsApp message's date); default now on the working date.
 */
export function addTransfer(amount: number, to: string, note: string, at = stamp(), from = 'BOI', kind: 'out' | 'deposit' = 'out', sender = '') { // sender: who a deposit came from (a person or SHOPS_UPI), '' = not said
  need('ops');
  if (!(amount > 0) || !Number.isFinite(amount)) throw new Error('Type the amount.');
  if (!to.trim()) throw new Error(kind === 'deposit' ? 'Pick the bank it went into.' : 'Pick where the money went.');
  if (kind === 'deposit' && (TRANSFER_TO as readonly string[]).includes(to.trim())) throw new Error('A collection goes into BOI or Central Bank, not GCMMF / HDFC.');
  assertOpen(at);
  db.runSync('INSERT INTO transfers(id, at, amount, to_acct, note, by_name, from_acct, kind) VALUES (?,?,?,?,?,?,?,?)',
    newId(), at, round2(amount), to.trim(), note.trim(), editor, kind === 'deposit' ? sender.trim() || 'Collection' : from, kind);
  changed();
}
export function deleteTransfer(id: number) {
  need('ops');
  const t = db.getFirstSync<{ at: number }>('SELECT at FROM transfers WHERE id = ?', id);
  if (!t) return;
  assertOpen(t.at);
  db.runSync('DELETE FROM transfers WHERE id = ?', id); changed();
}
/**
 * One day: collected from shops (by mode) against transferred out (by account). Carried = collected - transferred over all days from
 * the first day a transfer was entered up to the end of `day` (collections before that are not part of the check).
 */
export function bankDay(day: number) {
  const end = day + DAY;
  const modes = db.getAllSync<{ mode: string; upi_to: string; t: number }>('SELECT mode, upi_to, ROUND(SUM(amount), 2) t FROM payments WHERE created_at >= ? AND created_at < ? GROUP BY mode, upi_to ORDER BY t DESC', day, end)
    .map((m) => ({ mode: payText(m), t: m.t }));
  const all = db.getAllSync<Transfer>('SELECT * FROM transfers WHERE at >= ? AND at < ? ORDER BY at', day, end);
  const list = all.filter((t) => t.kind !== 'deposit' && t.kind !== 'handover'), deposits = all.filter((t) => t.kind === 'deposit'); // a cash hand-over between people is not a bank transfer (1.41.0)
  // bank -> a person (1.46.60) is not collection money sent on: it is with that person, and counts when that person pays GCMMF
  const collected = round2(modes.reduce((a, m) => a + m.t, 0)), toPeople = round2(list.reduce((a, t) => a + (t.kind === TO_PERSON ? t.amount : 0), 0)), sent = round2(list.reduce((a, t) => a + t.amount, 0) - toPeople);
  // collection -> bank (1.43.2, client 9-Dec-2026: "it might be cash or UPI, it is a deposit"): a deposit entry is money that reached the
  // bank, cash or UPI, so it is matched against everything collected, not cash only
  const cash = collected;
  const deposited = round2(deposits.reduce((a, t) => a + t.amount, 0));
  const firstDep = db.getFirstSync<{ at: number | null }>("SELECT MIN(at) at FROM transfers WHERE kind = 'deposit'")!.at;
  let depCarried: number | null = null, depSince: number | null = null;
  if (firstDep != null && firstDep < end) {
    depSince = dayStart(firstDep);
    const c = db.getFirstSync<{ t: number }>('SELECT COALESCE(SUM(amount), 0) t FROM payments WHERE created_at >= ? AND created_at < ?', depSince, end)!.t;
    const dsum = db.getFirstSync<{ t: number }>("SELECT COALESCE(SUM(CASE WHEN kind = 'deposit' THEN amount ELSE -amount END), 0) t FROM transfers WHERE kind IN ('deposit', 'person') AND at < ?", end)!.t;
    depCarried = round2(c - dsum);
  }
  const first = db.getFirstSync<{ at: number | null }>("SELECT MIN(at) at FROM transfers WHERE kind NOT IN ('deposit', 'handover', 'person')")!.at;
  let carried: number | null = null, since: number | null = null;
  if (first != null && first < end) {
    since = dayStart(first);
    const c = db.getFirstSync<{ t: number }>('SELECT COALESCE(SUM(amount), 0) t FROM payments WHERE created_at >= ? AND created_at < ?', since, end)!.t;
    const s = db.getFirstSync<{ t: number }>("SELECT COALESCE(SUM(amount), 0) t FROM transfers WHERE kind NOT IN ('deposit', 'handover', 'person') AND at < ?", end)!.t;
    carried = round2(c - s);
  }
  // expenses paid from a bank (Expenses or Bank -> out): shown with the money out of the bank
  const exp = expensesOn(day).filter((x) => expBankOf(x.paid_from)), expOut = round2(exp.reduce((a, x) => a + x.amount, 0));
  return { modes, list, collected, sent, toPeople, diff: round2(collected - sent), carried, since, exp, expOut,
    deposits, cash, deposited, cashLeft: round2(cash - deposited), depCarried, depSince };
}
// ---- cash in hand (1.41.0, client 7-Dec-2026: "cash collected is deposited in the bank, transferred to the bank or handed over to someone
// within the users; keep the column for Deepika, Ganesh, Murthy") ----
// Who holds the cash (client: "whoever enters the payment collects the cash and gives it to Prasad or Shyam, or transfers it to the bank
// by UPI"): the person who entered the payment (payments.by_name, stamped by the server). A payment with no name (older app): a van
// route's rider; a sale at the stock point (or a shop with no van) the stock point person; else 'Office'. Then the cash moves: deposited / transferred into a bank (a 'deposit' transfer with
// from_acct = the person, so Collections vs bank sees it too) or handed over to another person (kind 'handover', from -> to).
// Counted from 7-Dec-2026 (cash before that was settled the old way); old deposits from 'Collection' are not anyone's.
export const CASH_FROM = new Date(2026, 11, 7).getTime();
/**
 * Count from a fresh date (client 2-Jan-2027: "cash with people, bank balances, GCMMF balances from 1st of this month"): what each person really
 * held the night before is typed once by an admin; from that day on, only entries since then count. Earlier days read as they did before.
 * settings cash_start = {"k":"2027-01-01","open":{"name":amount}}; the server reads the same row before it accepts a rider's own cash entry.
 */
export function cashStart(day: number): { day: number; k: string; open: Record<string, number> } | null {
  const v = db.getFirstSync<{ v: string }>("SELECT v FROM settings WHERE k = 'cash_start'")?.v; if (!v) return null;
  try { const x = JSON.parse(v), at = keyDay(x.k); return Number.isFinite(at) && day >= at ? { day: at, k: x.k, open: x.open ?? {} } : null; } catch { return null; }
}
export const cashFrom = (day: number) => cashStart(day)?.day ?? CASH_FROM;
/** Start the three money figures on `day`: who held what, and the original bank balances, on the night before. Blank bank = left as it is. */
export function saveMoneyStart(day: number, open: Record<string, number>, banks: Partial<Record<(typeof BANKS)[number], number>>) {
  need('admin');
  const d0 = dayStart(day), eve = daysBefore(d0 + DAY / 2, 1);
  if (d0 < CASH_FROM || d0 > today0()) throw new Error('Pick a day from 7 Dec 2026 up to today.');
  if ([...Object.values(open), ...Object.values(banks)].some((v) => !Number.isFinite(v))) throw new Error('Amounts must be numbers.');
  for (const [b, v] of Object.entries(banks)) { saveStatement(b as BookAcct, eve, v!); setBookFrom(b as BookAcct, eve); }
  if (statementsOf('GCMMF').some((x) => x.k === dayKey(eve))) setBookFrom('GCMMF', eve);
  db.runSync("INSERT OR REPLACE INTO settings(k, v) VALUES ('cash_start', ?)", JSON.stringify({ k: dayKey(d0), open: Object.fromEntries(Object.entries(open).filter(([, v]) => v).map(([n, v]) => [n, round2(v)])) }));
  changed();
}
/** The three tiles: where each figure started, what came in and went out since, and now. */
export function moneyTiles(day: number) {
  const st = cashStart(day), from = cashFrom(day), l = cashLedger(day), opening = round2(Object.values(st?.open ?? {}).reduce((a, v) => a + v, 0));
  const inn = round2(trailPays(day).filter((p) => /cash/i.test(p.mode) || (p.mode === 'UPI' && p.upi_to && p.upi_to !== 'BOI')).reduce((a, p) => a + p.amount, 0)
    + cashMoves(from, day + DAY).filter((t) => t.kind === TO_PERSON).reduce((a, t) => a + t.amount, 0));
  return { set: !!st, from, people: l.people, cash: { opening, inn, out: round2(opening + inn - l.total), now: l.total }, book: balanceBook(day) };
}
/**
 * What was entered before the start date, kept to look at (client 2-Jan-2027: "keep before entries somewhere, if I have doubt will see"): what each
 * person held that night by those entries, and every money entry, newest first. who = a person (then also what came from shops, per day), bank or GCMMF.
 */
export function oldMoney(day: number, who = '') {
  const st = cashStart(day); if (!st) return null;
  const eve = daysBefore(st.day + DAY / 2, 1), people = cashLedger(eve).people.filter((p) => Math.abs(p.closing) >= 1).map((p) => ({ name: p.name, amount: p.closing, typed: st.open[p.name] ?? 0 })).sort((a, b) => b.amount - a.amount);
  const rows = allTransfers().filter((t) => t.at < st.day && (!who || t.from_acct === who || t.to_acct === who)).map((t) => ({ at: t.at, amount: t.amount, text: `${t.kind === 'deposit' && t.from_acct === 'Collection' ? 'Collection' : payerOf(t)} → ${t.to_acct}`, note: [t.note, t.by_name ? `by ${t.by_name}` : ''].filter(Boolean).join(' · ') }));
  const shops = new Map<number, { amount: number; n: number }>();
  if (who) for (const p of trailPays(eve, CASH_FROM)) if (/cash/i.test(p.mode) ? p.by === who : p.mode === 'UPI' && p.upi_to === who) { const k = dayStart(p.at), x = shops.get(k) ?? { amount: 0, n: 0 }; x.amount = round2(x.amount + p.amount); x.n++; shops.set(k, x); }
  for (const [k, x] of shops) rows.push({ at: k, amount: x.amount, text: `Shops → ${who}`, note: `${x.n} payment${x.n === 1 ? '' : 's'} that day` });
  return { start: st.k, eve, people, rows: rows.sort((a, b) => b.at - a.at) };
}
export const CASH_OFFICE = 'Office';
/** transfers.from_acct of a deposit that shops paid straight into the bank by UPI: nobody held it. */
export const SHOPS_UPI = 'Shops by UPI';
export const CASH_HOW = { deposit: 'Cash deposit', transfer: 'Bank transfer', gcmmf: 'From own account' } as const;
/** 1.46.42 (26-Dec-2026: "collections were sent to individual accounts due to net banking failures"): GCMMF paid straight from the account of
 *  a person who holds collections. kind 'out' with that person in from_acct: paid to GCMMF, off that person, and no bank balance moves. */
const PERSON_OUT = "(kind NOT IN ('deposit', 'handover') AND to_acct = 'GCMMF' AND from_acct NOT IN ('', 'BOI', 'Central Bank', 'HDFC', 'Uttamam', 'Own money', 'Collection'))";
/** 1.46.60 (1-Jan-2027: "NetBanking is not working", BOI pays a person, who pays GCMMF): kind 'person' = bank -> a person's own account.
 *  Off the bank like any transfer out, and with that person until it is paid to GCMMF, handed over or put back. */
const TO_PERSON = 'person';
/** Collection money on the move from 7 Dec: into a bank, to another person, to GCMMF from a person's account, or from a bank to a person. */
const cashMoves = (from: number, end: number) => db.getAllSync<Transfer>(`SELECT * FROM transfers WHERE (kind IN ('deposit', 'handover', '${TO_PERSON}') OR ${PERSON_OUT}) AND at >= ? AND at < ? ORDER BY at`, from, end);
const toGcmmfDirect = (t: Transfer) => t.kind !== 'deposit' && t.kind !== 'handover' && t.kind !== TO_PERSON;
const cashPermissionKey = (uid: number) => `cash_handover:${uid}`;
export const cashHandoverEnabled = (uid: number) => db.getFirstSync<{ v: string }>('SELECT v FROM settings WHERE k = ?', cashPermissionKey(uid))?.v === '1';
/** A rider or the stock point login (25-Dec-2026) with the admin's tick: sees and records its own cash only. */
export const canRecordOwnCash = () => (isDelivery() || isStockUser()) && cashHandoverEnabled(me);
export function setCashHandoverEnabled(uid: number, enabled: boolean) {
  need('admin');
  db.runSync('INSERT OR REPLACE INTO settings(k, v) VALUES (?, ?)', cashPermissionKey(uid), enabled ? '1' : '0');
  changed();
}
/** 1.46.47: the stock point login ticked for all shops receives the riders' cash: what each rider still holds, and what it gave this login on `day`. */
export function cashWithRiders(day: number) {
  if (!isStockUser() || !collectsAll(me)) return [];
  const l = cashLedger(day), riders = new Set([...routeRiders().map((r) => r.who?.name), ...collectRoutes().filter((c) => c.uid > 0).map((c) => c.name)]);
  return l.people.filter((p) => riders.has(p.name) && p.name !== editor).map((p) => ({ name: p.name, holds: p.closing,
    gave: round2(l.moves.filter((t) => t.kind === 'handover' && t.from_acct === p.name && t.to_acct === editor).reduce((a, t) => a + t.amount, 0)) }))
    .filter((p) => p.holds > 0.004 || p.gave > 0).sort((a, b) => b.holds - a.holds);
}
const cashHolder = (route: string, note: string, riders: Map<string, string>, point: string) =>
  note === 'Sale at stock point' || !route || pointOf(route) === MAIN_POINT ? point : riders.get(route) ?? CASH_OFFICE;
export function cashPeople() {
  const point = pointPerson()?.name, names: string[] = [];
  const add = (n?: string | null) => { if (n && !names.includes(n)) names.push(n); };
  for (const p of db.getAllSync<{ n: string }>("SELECT DISTINCT by_name n FROM payments WHERE by_name != '' AND LOWER(mode) LIKE '%cash%' AND created_at >= ?", CASH_FROM)) add(p.n);
  for (const p of db.getAllSync<{ n: string }>("SELECT DISTINCT upi_to n FROM payments WHERE mode = 'UPI' AND upi_to NOT IN ('', 'BOI') AND created_at >= ?", CASH_FROM)) add(p.n);
  add(point); for (const r of routeRiders()) add(r.who?.name);
  for (const t of db.getAllSync<{ f: string; dest: string; kind: string }>("SELECT from_acct f, to_acct dest, kind FROM transfers WHERE (kind IN ('deposit', 'handover', 'person') OR " + PERSON_OUT + ") AND at >= ?", CASH_FROM)) {
    if (t.f !== 'Collection' && t.f !== SHOPS_UPI && t.kind !== TO_PERSON) add(t.f); if (t.kind === 'handover' || t.kind === TO_PERSON) add(t.dest);
  }
  return names;
}
export type CashRow = { name: string; opening: number; collected: number; upi: number; got: number; gave: number; banked: number; closing: number };
export function cashLedger(day: number) {
  const end = day + DAY, r2 = round2;
  const riders = new Map(routeRiders().filter((r) => r.who).map((r) => [r.route, r.who!.name])), point = pointPerson()?.name ?? CASH_OFFICE;
  const rows = new Map<string, CashRow>();
  const row = (name: string) => { let x = rows.get(name); if (!x) { x = { name, opening: 0, collected: 0, upi: 0, got: 0, gave: 0, banked: 0, closing: 0 }; rows.set(name, x); } return x; };
  for (const n of cashPeople()) row(n);
  const st = cashStart(day), from = st?.day ?? CASH_FROM;
  for (const n of Object.keys(st?.open ?? {})) row(n);
  // everything in time order, with each person's running cash, so a deposit entered on "Collections vs bank" (from 'Collection', no
  // person named) comes off whoever held the cash at that moment, the biggest holder first (client 8-Dec-2026: "cash with people is
  // showing in spite of cash deposited in BOI"); a deposit larger than the cash held is older cash and takes nobody's
  type Ev = { at: number; kind: 'pay' | 'deposit' | 'handover' | 'coll' | 'bank'; amount: number; who: string; to?: string; upi?: boolean };
  const evs: Ev[] = [];
  for (const p of db.getAllSync<{ amount: number; at: number; note: string; route: string | null; by: string }>(`SELECT p.amount, p.created_at at, p.note, r.route, p.by_name by FROM payments p
      LEFT JOIN retailers r ON r.id = p.retailer_id WHERE LOWER(p.mode) LIKE '%cash%' AND p.created_at >= ? AND p.created_at < ?`, from, end))
    evs.push({ at: p.at, kind: 'pay', amount: p.amount, who: p.by || cashHolder(p.route ?? '', p.note, riders, point) });
  // UPI into a person's own account (1.46.39): that person holds it until it is sent on to the bank
  const toPerson = "mode = 'UPI' AND upi_to NOT IN ('', 'BOI')";
  for (const p of db.getAllSync<{ amount: number; at: number; who: string }>(`SELECT amount, created_at at, upi_to who FROM payments WHERE ${toPerson} AND created_at >= ? AND created_at < ?`, from, end))
    evs.push({ at: p.at, kind: 'pay', amount: p.amount, who: p.who, upi: true });
  const moves = cashMoves(from, end);
  for (const t of moves) if (t.from_acct !== SHOPS_UPI) evs.push({ at: t.at, kind: t.kind === TO_PERSON ? 'bank' : t.from_acct === 'Collection' ? (t.kind === 'deposit' ? 'coll' : 'handover') : t.kind === 'handover' ? 'handover' : 'deposit', amount: t.amount, who: t.from_acct, to: t.to_acct });
  // a Collections deposit is matched against all of that day's cash (payments are often entered after the money went to the bank)
  const ord = (e: Ev) => (e.kind === 'coll' ? dayStart(e.at) + DAY - 1 : e.at);
  evs.sort((a, b) => ord(a) - ord(b) || (a.kind === 'pay' ? -1 : 1));
  const run = new Map<string, number>(), add = (n: string, v: number) => run.set(n, (run.get(n) ?? 0) + v);
  for (const [n, v] of Object.entries(st?.open ?? {})) { row(n).opening += v; add(n, v); } // held on the night before the start
  // a Collections deposit can be cash or UPI (client 9-Dec-2026): it covers that day's UPI / bank payments first, only the rest is cash
  const upiLeft = new Map(db.getAllSync<{ at: number; amount: number }>("SELECT created_at at, amount FROM payments WHERE LOWER(mode) NOT LIKE '%cash%' AND NOT (mode = 'UPI' AND upi_to NOT IN ('', 'BOI')) AND created_at >= ? AND created_at < ?", from, end)
    .reduce((m, p) => m.set(dayStart(p.at), (m.get(dayStart(p.at)) ?? 0) + p.amount), new Map<number, number>()));
  for (const t of moves) if (t.from_acct === SHOPS_UPI) { const k = dayStart(t.at); upiLeft.set(k, Math.max(0, (upiLeft.get(k) ?? 0) - t.amount)); }
  for (const e of evs) {
    const before = e.at < day;
    if (e.kind === 'coll') { const d0 = dayStart(e.at), u = Math.min(e.amount, upiLeft.get(d0) ?? 0); upiLeft.set(d0, (upiLeft.get(d0) ?? 0) - u); e.amount -= u; }
    if (e.kind === 'pay') { const x = row(e.who); if (before) x.opening += e.amount; else if (e.upi) x.upi += e.amount; else x.collected += e.amount; add(e.who, e.amount); continue; }
    if (e.kind === 'bank') { const x = row(e.to!); if (before) x.opening += e.amount; else x.got += e.amount; add(e.to!, e.amount); continue; }
    if (e.kind === 'coll') {
      let left = e.amount;
      for (const [n, v] of [...run].filter(([, v]) => v > 0.004).sort((a, b) => b[1] - a[1])) {
        if (left <= 0.004) break;
        const take = Math.min(v, left), x = row(n); left -= take; add(n, -take);
        if (before) x.opening -= take; else x.banked += take;
      }
      continue;
    }
    const f = row(e.who); add(e.who, -e.amount);
    if (e.kind === 'deposit') { if (before) f.opening -= e.amount; else f.banked += e.amount; }
    else { const to = row(e.to!); add(e.to!, e.amount); if (before) { f.opening -= e.amount; to.opening += e.amount; } else { f.gave += e.amount; to.got += e.amount; } }
  }
  const people = [...rows.values()].map((x) => ({ ...x, opening: r2(x.opening), collected: r2(x.collected), upi: r2(x.upi), got: r2(x.got), gave: r2(x.gave), banked: r2(x.banked),
    closing: r2(x.opening + x.collected + x.upi + x.got - x.gave - x.banked) }))
    .filter((x) => x.name !== CASH_OFFICE || [x.opening, x.collected, x.upi, x.got, x.gave, x.banked].some((v) => Math.abs(v) > 0.004));
  const busy = people.filter((x) => [x.opening, x.collected, x.upi, x.got, x.gave, x.banked].some((v) => Math.abs(v) > 0.004));
  return { people: busy.length ? busy : people, everyone: people.map((x) => x.name), moves: moves.filter((t) => t.at >= day && t.from_acct !== 'Collection' && t.from_acct !== SHOPS_UPI), fromCollections: round2(moves.filter((t) => t.at >= day && t.from_acct === 'Collection' && t.kind === 'deposit').reduce((a, t) => a + t.amount, 0)), total: r2(people.reduce((a, x) => a + x.closing, 0)) };
}
// ---- the money trail (1.46.39): shops paid -> with people -> in the bank, and the gap ----
/** Rounding and small differences below this are not a gap. */
export const TRAIL_OK = 300;
export type TrailDeposit = { id: number; at: number; amount: number; bank: string; maybe: string; why: string };
/** Who a bank entry came from: a person who held the money, or the shops themselves by UPI. A past day: admin, as every correction. */
export function setDepositFrom(id: number, from: string) {
  need('ops');
  const t = db.getFirstSync<Transfer>("SELECT * FROM transfers WHERE id = ? AND kind = 'deposit'", id);
  if (!t) throw new Error('Bank entry not found.');
  if (!from.trim()) throw new Error('Choose who sent it.');
  assertOpen(t.at);
  db.runSync('UPDATE transfers SET from_acct = ? WHERE id = ?', from.trim(), id); changed();
}
/** Every payment from the start (7 December, or the day set in cashStart) to the end of `day`, oldest first, with how it was paid (`way`): the lines of Collection and the shops behind them. */
export type TrailPay = { id: number; at: number; amount: number; mode: string; upi_to: string; by: string; shopId: number; shop: string; route: string; way: string };
export const trailPays = (day: number, from = cashFrom(day)): TrailPay[] => db.getAllSync<Omit<TrailPay, 'way'>>(`SELECT p.id, p.created_at at, p.amount, p.mode, p.upi_to, p.by_name by, p.retailer_id shopId, COALESCE(r.name, '') shop, COALESCE(r.route, '') route
    FROM payments p LEFT JOIN retailers r ON r.id = p.retailer_id WHERE p.created_at >= ? AND p.created_at < ? ORDER BY p.created_at`, from, day + DAY).map((p) => ({ ...p, way: p.mode === 'UPI' && !p.upi_to ? 'UPI, account not said' : payText(p) }));
/** The ways used, in the usual order: cash, UPI to the usual person, UPI to BOI, other people, the rest. */
export function trailWays(pays: { way: string }[]) {
  const order = ['Cash', ...payWays().slice(1).map((w) => w.label)], at = (l: string) => { const i = order.indexOf(l); return i < 0 ? (l.startsWith('UPI') ? 5 : 9) : i; };
  return [...new Set(pays.map((p) => p.way))].sort((a, b) => at(a) - at(b) || a.localeCompare(b));
}
/**
 * Everything since CASH_FROM up to the end of `day`: paid by the shops (per way) = reached the bank + still with people + gap. Cash and
 * UPI to a person are always with somebody until a bank entry takes them off, so a gap is UPI said to be paid with no bank entry for it.
 */
export function moneyTrail(day: number, recent = 7) {
  const end = day + DAY, r2 = round2;
  const from = cashFrom(day), open = r2(Object.values(cashStart(day)?.open ?? {}).reduce((a, v) => a + v, 0));
  const pays = trailPays(day);
  const moves = cashMoves(from, end), deps = moves.filter((t) => t.kind === 'deposit'), direct = moves.filter(toGcmmfDirect), back = moves.filter((t) => t.kind === TO_PERSON), gone = [...deps, ...direct, ...back.map((t) => ({ ...t, amount: -t.amount }))]; // back: out of the bank to a person, with people again. // gone: in the bank, or paid to GCMMF from a person's account
  const sum = (xs: { at: number; amount: number }[], a = from, b = end) => r2(xs.reduce((v, x) => v + (x.at >= a && x.at < b ? x.amount : 0), 0));
  const ways = trailWays(pays).map((l) => { const xs = pays.filter((p) => p.way === l); return { label: l, today: sum(xs, day), total: sum(xs) }; });
  const ledger = cashLedger(day), held = ledger.total, gapAt = (d: number, h: number) => r2(open + sum(pays, from, d + DAY) - sum(gone, from, d + DAY) - h);
  const gap = gapAt(day, held), first = Math.max(from, day - (recent - 1) * DAY);
  const days: { day: number; paid: number; bank: number; gap: number }[] = [], before = first > from ? gapAt(first - DAY, cashLedger(first - DAY).total) : 0;
  let last = before, gapSince: number | null = null;
  for (let d = first; d <= day; d += DAY) {
    const g = d === day ? gap : gapAt(d, cashLedger(d).total);
    if (Math.abs(g) < TRAIL_OK) gapSince = null; else if (gapSince == null && Math.abs(last) < TRAIL_OK) gapSince = d;
    days.unshift({ day: d, paid: sum(pays, d, d + DAY), bank: sum(gone, d, d + DAY), gap: r2(g - last) }); last = g;
  }
  // a UPI payment to BOI should be one bank entry of the same amount, from the day before (typed late) to 3 days after
  const free = new Set(deps.filter((t) => t.from_acct === 'Collection' || t.from_acct === SHOPS_UPI)), joined = new Set<Transfer>();
  let left = pays.filter((p) => p.mode === 'UPI' && p.upi_to === 'BOI');
  // PhonePe Business sends the shops' money as one total (26-Dec-2026): a bank entry equal to all of a day's UPI to BOI, or of 2-3 days together
  const byTotal = () => {
    const ds = [...new Set(left.map((p) => dayStart(p.at)))];
    for (let n = 1; n <= 3; n++) for (let i = 0; i + n <= ds.length; i++) {
      const xs = left.filter((p) => dayStart(p.at) >= ds[i] && dayStart(p.at) <= ds[i + n - 1]), v = r2(xs.reduce((a, p) => a + p.amount, 0)), end = ds[i + n - 1];
      if (xs.length < 2 || end - ds[i] > 3 * DAY) continue;
      const hit = [...free].find((t) => Math.abs(t.amount - v) < 0.01 && t.at >= end && t.at < end + 4 * DAY);
      if (hit) { free.delete(hit); if (hit.from_acct !== SHOPS_UPI) joined.add(hit); left = left.filter((p) => !xs.includes(p)); }
    }
  };
  byTotal();
  left = left.filter((p) => {
    const hit = [...free].filter((t) => Math.abs(t.amount - p.amount) < 0.01 && t.at >= dayStart(p.at) - DAY && t.at < dayStart(p.at) + 4 * DAY).sort((a, b) => Math.abs(a.at - p.at) - Math.abs(b.at - p.at))[0];
    if (hit) free.delete(hit); return !hit;
  });
  byTotal(); // some shops paid BOI one by one, the rest came as a total
  const missing = left, loose = left.length ? sum([...free].filter((t) => t.from_acct === SHOPS_UPI && t.at >= dayStart(left[0].at))) : 0; // combined money that equals no day's total
  const near = (a: number, b: number) => Math.abs(a - b) < 1, unnamed: TrailDeposit[] = [];
  for (const t of deps) if (t.from_acct === 'Collection' && (free.has(t) || joined.has(t)) && t.at >= first) { // the likely sender: given that very amount just before, or holding exactly that
    const h = moves.filter((m) => m.kind === 'handover' && near(m.amount, t.amount) && m.at < t.at + DAY && m.at > t.at - 3 * DAY).pop(), p = ledger.people.find((x) => near(x.closing, t.amount));
    unnamed.unshift({ id: t.id, at: t.at, amount: t.amount, bank: t.to_acct, maybe: joined.has(t) ? SHOPS_UPI : h?.to_acct ?? p?.name ?? '', why: joined.has(t) ? 'equals the shops\' UPI to BOI' : h ? `got ${rsText(h.amount)} from ${h.from_acct}` : p ? 'holds this amount' : '' });
  }
  const un = pays.filter((p) => p.mode === 'UPI' && !p.upi_to && p.at >= first);
  return { from, open, gap, gapSince, held, ways, days, unnamed, missing: missing.reverse(), loose, everyone: ledger.everyone, unsaid: { count: un.length, amount: sum(un) }, direct: { today: sum(direct, day), total: sum(direct) }, back: { today: sum(back, day), total: sum(back) },
    today: { paid: sum(pays, day), bank: sum(deps, day) }, total: { paid: sum(pays), bank: sum(deps) },
    people: ledger.people.filter((p) => Math.abs(p.closing) >= 1).map((p) => ({ name: p.name, amount: p.closing, old: r2(Math.max(0, Math.min(p.closing, p.opening - p.gave - p.banked))) })).sort((a, b) => b.amount - a.amount) };
}
const rsText = (v: number) => '₹' + Math.round(v).toLocaleString('en-IN');
/** Record cash deposited, transferred by UPI or handed over. Enabled riders and stock point logins can record only their own cash. */
export function addCashMove(how: 'deposit' | 'transfer' | 'handover' | 'gcmmf', from: string, to: string, amount: number, note = '', at = stamp()) {
  const own = canRecordOwnCash();
  if (!own || how === 'gcmmf') need('ops');
  if (how === 'gcmmf') to = 'GCMMF';
  amount = round2(amount);
  if (!(amount > 0) || !Number.isFinite(amount)) throw new Error('Type the amount.');
  if (!from.trim()) throw new Error('Pick who gives the cash.');
  if (!to.trim()) throw new Error(how === 'handover' ? 'Pick who gets the cash.' : 'Pick the bank.');
  if (how === 'handover' && from.trim() === to.trim()) throw new Error('Pick a different person to hand over to.');
  if (how === 'gcmmf' && [CASH_OFFICE, 'Collection', 'Own money', ...BANKS, ...TRANSFER_TO].includes(from.trim())) throw new Error('Pick the person whose account paid.');
  if (how !== 'handover' && how !== 'gcmmf' && !(BANKS as readonly string[]).includes(to.trim())) throw new Error('Pick BOI or Central Bank.');
  if (at < CASH_FROM) throw new Error('Cash in hand starts on 7 Dec 2026.');
  assertOpen(at);
  if (own) {
    if (!editor || from.trim() !== editor) throw new Error('Record cash only from your own collections.');
    const held = cashLedger(dayStart(at)).people.find((p) => p.name === editor)?.closing ?? 0;
    if (amount > held + 0.004) throw new Error('The amount exceeds your cash in hand.');
  }
  const n = how === 'handover' ? note.trim() : [CASH_HOW[how], note.trim()].filter(Boolean).join(' · ');
  db.runSync('INSERT INTO transfers(id, at, amount, to_acct, note, by_name, from_acct, kind) VALUES (?,?,?,?,?,?,?,?)',
    newId(), at, amount, to.trim(), n, editor, from.trim(), how === 'handover' ? 'handover' : how === 'gcmmf' ? 'out' : 'deposit');
  changed();
}
/**
 * Tonight's money (client 2-Jan-2027: "everything is handled by ops only; an individual account is used till BOI NetBanking"): one person holds the
 * money. Each night the real cash and the real business money in that account are typed (days row `money <date> 0`). What should be there = the
 * last count + that person's entries on the days after it. Worked out again each time, so an entry typed late explains its own night. A count is never changed by the app.
 */
export type NightCount = { k: string; day: number; who: string; cash: number; acct: number; by: string; at: number };
export const nightCounts = (day: number): NightCount[] => db.getAllSync<{ k: string; closed_at: number; by_name: string; summary: string }>("SELECT k, closed_at, by_name, summary FROM days WHERE k LIKE 'money ____-__-__ 0' ORDER BY k DESC LIMIT 60").flatMap((r) => {
  try { const x = JSON.parse(r.summary), k = r.k.slice(6, 16), d = keyDay(k); return d <= dayStart(day) && typeof x.cash === 'number' && typeof x.acct === 'number' ? [{ k, day: d, who: x.who, cash: x.cash, acct: x.acct, by: r.by_name, at: r.closed_at }] : []; } catch { return []; } });
export function nightMoney(day: number) {
  const all = nightCounts(day), set = db.getFirstSync<{ v: string }>("SELECT v FROM settings WHERE k = 'upi_person'")?.v.trim(), who = all.find((c) => c.day === day)?.who ?? (set || all[0]?.who || editor);
  const mine = all.filter((c) => c.who === who), rows = new Map<number, CashRow | undefined>(), on = (d: number) => { if (!rows.has(d)) rows.set(d, cashLedger(d).people.find((p) => p.name === who)); return rows.get(d); };
  const check = (to: number, last: NightCount) => { const x = { shops: 0, got: 0, gave: 0, banked: 0, spent: 0 };
    for (let d = dayStart(last.day + DAY * 1.5); d <= to; d = dayStart(d + DAY * 1.5)) { const r = on(d); if (r) { x.shops += r.collected + r.upi; x.got += r.got; x.gave += r.gave; x.banked += r.banked; }
      for (const e of expensesOn(d)) if (!expBankOf(e.paid_from)) x.spent += e.amount; } // expenses paid in cash: the office pays them from this money
    const m = { shops: round2(x.shops), got: round2(x.got), gave: round2(x.gave), banked: round2(x.banked), spent: round2(x.spent) };
    return { ...m, start: round2(last.cash + last.acct), from: last.day, should: round2(last.cash + last.acct + m.shops + m.got - m.gave - m.banked - m.spent) }; };
  const last = mine.find((c) => c.day < day) ?? null, done = mine.find((c) => c.day === day) ?? null, past = mine.slice(0, 8);
  return { who, last, done, sum: last ? check(day, last) : null,
    nights: past.flatMap((c) => { const p = mine.find((y) => y.day < c.day), has = round2(c.cash + c.acct); return [{ day: c.day, has, diff: p ? round2(has - check(c.day, p).should) : null }]; }),
    // cash another person took today and has not handed over yet
    others: cashLedger(day).people.filter((p) => p.name !== who).map((p) => ({ name: p.name, amount: round2(Math.min(p.closing, p.collected + p.upi - p.gave - p.banked)) })).filter((p) => p.amount >= 1) };
}
export function saveNightCount(day: number, cash: number, acct: number) {
  need('ops'); assertOpen(stamp());
  if (dayStart(stamp()) !== dayStart(day)) throw new Error('Open the day you counted first.');
  if (![cash, acct].every((v) => Number.isFinite(v) && v >= 0)) throw new Error('Type both amounts: 0 if there is none.');
  const { who } = nightMoney(day); if (!who) throw new Error('Log in first.');
  db.runSync('INSERT OR REPLACE INTO days(k, closed_at, by_name, summary) VALUES (?,?,?,?)', `money ${dayKey(day)} 0`, Date.now(), editor, JSON.stringify({ who, cash: round2(cash), acct: round2(acct) })); changed();
}
/** People a bank can send money to: everyone who holds or has held money, without "Office". */
export const bankPeople = () => cashPeople().filter((n) => n !== CASH_OFFICE);
/** BOI (or Central Bank) sent money to a person's own account: off the bank, with that person. */
export function addBankToPerson(bank: string, person: string, amount: number, note = '', at = stamp()) {
  need('ops');
  amount = round2(amount); person = person.trim();
  if (!(amount > 0) || !Number.isFinite(amount)) throw new Error('Type the amount.');
  if (!(BANKS as readonly string[]).includes(bank)) throw new Error('Pick BOI or Central Bank.');
  if (!person || [CASH_OFFICE, 'Collection', 'Own money', 'Uttamam', SHOPS_UPI, ...BANKS, ...TRANSFER_TO].includes(person)) throw new Error('Pick the person who got the money.');
  if (at < CASH_FROM) throw new Error('Cash in hand starts on 7 Dec 2026.');
  assertOpen(at);
  db.runSync('INSERT INTO transfers(id, at, amount, to_acct, note, by_name, from_acct, kind) VALUES (?,?,?,?,?,?,?,?)', newId(), at, amount, person, note.trim(), editor, bank, TO_PERSON);
  changed();
}
export const allTransfers = () => db.getAllSync<Transfer>('SELECT * FROM transfers ORDER BY at');
/** Sent to GCMMF on `day` (bank transfers), for the GCMMF screen. */
export const sentToGcmmf = (day: number) => db.getFirstSync<{ t: number }>(`SELECT ROUND(COALESCE(SUM(amount), 0), 2) t FROM transfers WHERE to_acct = 'GCMMF' AND kind != 'deposit' AND at >= ? AND at < ?`, day, day + DAY)!.t;

// ---- Business as on date (partners' check; admin) ----
export type Topup = { id: number; at: number; amount: number; partner: string; note: string };
export const topups = () => db.getAllSync<Topup>('SELECT * FROM topups ORDER BY at DESC');
export function addTopup(at: number, amount: number, partner: string, note: string) {
  need('admin');
  if (!(amount !== 0) || !Number.isFinite(amount)) throw new Error('Amount must be a number (minus for money taken out).');
  db.runSync('INSERT INTO topups(id, at, amount, partner, note) VALUES (?,?,?,?,?)', newId(), dayStart(at) + 12 * 3600e3, round2(amount), partner.trim() || editor, note.trim()); changed();
}
export function deleteTopup(id: number) { need('admin'); db.runSync('DELETE FROM topups WHERE id = ?', id); changed(); }
// 1.43.6 (client 10-Dec-2026: "Show in dashboard if any adjustments done by me or Bhaskara raju"): who put the money in, per entry
export function setTopupPartner(id: number, partner: string) { need('admin'); db.runSync('UPDATE topups SET partner = ? WHERE id = ?', partner.trim(), id); changed(); }
export const editorName = () => editor;
/** Own money put in (top-ups / adjustments) up to the end of `day`: total per person (blank = 'Not named') and the latest entries. */
export function adjustments(day: number, latest = 6) {
  const rows = db.getAllSync<Topup>('SELECT * FROM topups WHERE at < ? ORDER BY at DESC, id DESC', day + DAY);
  const per = new Map<string, { name: string; total: number; count: number; last: number }>();
  for (const t of rows) {
    const name = t.partner.trim() || 'Not named', p = per.get(name) ?? { name, total: 0, count: 0, last: t.at };
    p.total = round2(p.total + t.amount); p.count++; per.set(name, p);
  }
  const people = [...per.values()].sort((a, b) => (a.name === 'Not named' ? 1 : b.name === 'Not named' ? -1 : b.last - a.last));
  return { people, recent: rows.slice(0, latest), total: round2(rows.reduce((a, t) => a + t.amount, 0)), count: rows.length,
    onDay: round2(rows.filter((t) => t.at >= day).reduce((a, t) => a + t.amount, 0)) };
}
/** Set-up figures of the partners' check, kept in settings (synced; admin only). */
export type BizSetup = { start: string; opening: number; confirmedTo: string; confirmedProfit: number; expensePerMonth: number; investment: number; interestPerLakh: number };
const BIZ_KEYS: Record<keyof BizSetup, string> = { start: 'biz_start', opening: 'biz_opening', confirmedTo: 'biz_confirmed_to', confirmedProfit: 'biz_confirmed_profit',
  expensePerMonth: 'biz_expense_month', investment: 'biz_investment', interestPerLakh: 'biz_interest_lakh' };
export function bizSetup(): BizSetup {
  const m = Object.fromEntries(db.getAllSync<{ k: string; v: string }>("SELECT k, v FROM settings WHERE k LIKE 'biz_%'").map((r) => [r.k, r.v]));
  const n = (k: string, d: number) => (m[k] != null && m[k] !== '' && Number.isFinite(Number(m[k])) ? Number(m[k]) : d);
  return { start: m.biz_start ?? '', opening: n('biz_opening', 0), confirmedTo: m.biz_confirmed_to ?? '', confirmedProfit: n('biz_confirmed_profit', 0),
    expensePerMonth: n('biz_expense_month', 0), investment: n('biz_investment', 0), interestPerLakh: n('biz_interest_lakh', 1000) };
}
export function setBizSetup(b: BizSetup) {
  need('admin');
  db.withTransactionSync(() => { for (const [f, k] of Object.entries(BIZ_KEYS)) db.runSync('INSERT OR REPLACE INTO settings(k, v) VALUES (?, ?)', k, String(b[f as keyof BizSetup])); });
  changed();
}
const keyDay = (k: string) => { const [y, mo, d] = k.split('-').map(Number); return new Date(y, mo - 1, d).getTime(); };
/** Everything the "Business as on date" screen shows, for the day starting at `day`. */
export function businessAsOf(day: number) {
  const b = bizSetup();
  if (!b.start) return null;
  const start = keyDay(b.start), end = day + DAY;
  const days = Math.max(0, Math.round((end - start) / DAY));
  const conf = b.confirmedTo ? keyDay(b.confirmedTo) + DAY : start; // the app's own profit counts from the day after the confirmed date
  const confirmedDays = Math.max(0, Math.round((conf - start) / DAY));
  let appProfit = 0, appDays = 0, missingDays = 0;
  for (let t = conf; t < end; t += DAY) {
    const d0 = dayStart(t + 3600e3); // safe across clock changes
    const n = db.getFirstSync<{ n: number }>('SELECT COUNT(*) n FROM orders WHERE created_at >= ? AND created_at < ?', d0, d0 + DAY)!.n;
    if (n) { appProfit += profit(d0, d0 + DAY).profit; appDays++; } else missingDays++;
  }
  const urgent = urgentExtra(conf, end).total; appProfit -= urgent; // paid above GCMMF's price for urgent stock
  const crates = crateAccount().days.filter((x) => x.closing != null && x.k <= dayKey(day)).pop() ?? null;
  const rate = crateRate();
  const top = db.getFirstSync<{ t: number }>('SELECT COALESCE(SUM(amount), 0) t FROM topups WHERE at < ?', end)!.t;
  const calc = businessCheck({ days, opening: b.opening, topups: top, confirmedProfit: b.confirmedProfit, confirmedDays, appProfit: round2(appProfit), appDays,
    missingDays, cratesHeld: (crates?.closing ?? 0) * rate, expensePerMonth: b.expensePerMonth, investment: b.investment, interestPerLakh: b.interestPerLakh });
  // what is actually there: cash typed, bank typed (1.27.0), shop dues, GCMMF balance typed, stock at landing price
  const cash = cashAsOf(day), bank = bankAsOf(day), gb = gcmmfBalanceAsOf(day), pending = duesAsOf(end), stock = stockPointsDay(day).godown.value;
  const owedSuppliers = suppliersOwed(end).owed; // 1.46.11: bills of other suppliers not paid yet
  const actual = round2((cash?.cash ?? 0) + (bank?.bank ?? 0) + pending + (gb?.balance ?? 0) + stock - owedSuppliers);
  // expenses: the ones typed at Close the day from the first day typed; before that the monthly figure from the set-up
  const ex = expensesFrom(b.start, dayKey(day));
  const estDays = ex.first ? Math.max(0, Math.round((keyDay(ex.first) - start) / DAY)) : days;
  const expEst = round2(b.expensePerMonth * estDays / 30), expenses = round2(expEst + ex.t);
  return { setup: b, days, confirmedDays, appProfit: round2(appProfit), urgent, appDays, missingDays, topups: round2(top), crates, rate, ...calc,
    expenses, expEst, estDays, expTyped: round2(ex.t), expFirst: ex.first, afterCosts: round2(calc.should - expenses - calc.interest),
    cash, bank, gcmmf: gb, pending, stock, owedSuppliers, actual, gap: round2(actual - calc.balance) };
}

// ---- file copy (share sheet). Restoring a file is gone: the server holds the shared data, a restore would fork it. ----
const TABLES = ['settings', 'products', 'retailers', 'orders', 'order_items', 'payments', 'returns', 'stock_moves', 'crates', 'standing', 'purchases'] as const;
export function exportAll() {
  return JSON.stringify({ app: 'distributor-desk', v: 1, at: Date.now(), data: Object.fromEntries(TABLES.map((t) => [t, db.getAllSync(`SELECT * FROM ${t}`)])) });
}


// ---- admin corrections of old entries (any date). Every change is logged in `edits` (synced): who, when, before -> after. ----
export type Edit = { id: number; at: number; by_name: string; what: string; ref: number; before: string; after: string };
function logEdit(what: string, ref: number, before: unknown, after: unknown) {
  db.runSync('INSERT INTO edits(id, at, by_name, what, ref, before, after) VALUES (?,?,?,?,?,?,?)',
    newId(), Date.now(), editor, what, ref, JSON.stringify(before), JSON.stringify(after));
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export const editsOf = (ref: number) => db.getAllSync<Edit>('SELECT * FROM edits WHERE ref = ? ORDER BY at DESC', ref);
export const allEdits = (limit = 200) => db.getAllSync<Edit>('SELECT * FROM edits ORDER BY at DESC LIMIT ?', limit);

/** Payment: amount, mode, note, date. Dues follow automatically. */
export function editPayment(id: number, x: { amount: number; mode: string; upi_to?: string; note: string; at: number }) {
  need('admin');
  const p = db.getFirstSync<Payment>('SELECT * FROM payments WHERE id = ?', id);
  if (!p) throw new Error('Payment not found.');
  if (!(x.amount > 0)) throw new Error('Amount must be more than 0.');
  const to = x.mode === 'UPI' ? x.upi_to ?? p.upi_to ?? '' : '';
  const before = { amount: p.amount, mode: payText(p), note: p.note, at: p.created_at };
  const after = { amount: round2(x.amount), mode: payText({ mode: x.mode, upi_to: to }), note: x.note.trim(), at: x.at };
  if (same(before, after)) return;
  db.withTransactionSync(() => {
    db.runSync('UPDATE payments SET amount = ?, mode = ?, upi_to = ?, note = ?, created_at = ? WHERE id = ?', after.amount, x.mode, to, after.note, after.at, id);
    logEdit('payment', id, before, after);
  });
  changed();
}

/** Why ops cannot edit or delete this bill ('' = they can). Admin always can. Delivered bills are allowed (client 24-Dec-2026). */
export function orderBlock(o: Order) {
  if (isAdmin()) return '';
  if (o.gst_no) return `This bill has GST invoice ${o.gst_no}. Ask an admin to change or delete it.`;
  try { assertOpen(o.created_at); } catch (e: any) { return String(e.message); }
  return '';
}

/** Order: quantity and rate of each line (0 = remove the line), and the date for admin. Total, dues and stock follow.
 *  A line cannot go below what already came back from it. */
export function editOrder(id: number, x: { at: number; lines: { itemId: number; qty: number; price: number }[] }) {
  need('ops');
  const o = order(id);
  if (!o) throw new Error('Order not found.');
  const cur = orderLines(id);
  if (!isAdmin()) {
    const block = orderBlock(o);
    if (block) throw new Error(block);
    if (x.at !== o.created_at) throw new Error('Only an admin can change the order date.');
  }
  const before = { at: o.created_at, lines: cur.map((l) => ({ itemId: l.id, name: l.name, qty: l.qty, price: l.price })) };
  for (const n of x.lines) {
    const l = cur.find((c) => c.id === n.itemId);
    if (!l) throw new Error('Order line not found.');
    if (!Number.isFinite(n.qty) || !Number.isFinite(n.price) || n.qty < 0 || n.price < 0) throw new Error(`${l.name}: quantity and rate must be 0 or more.`);
    if (n.qty < l.returned) throw new Error(`${l.name}: ${l.returned} already came back from this order, so it cannot be less than that.`);
  }
  const lines = cur.map((l) => { const n = x.lines.find((y) => y.itemId === l.id); return { itemId: l.id, name: l.name, qty: n ? round2(n.qty) : l.qty, price: n ? round2(n.price) : l.price }; });
  if (!lines.some((l) => l.qty > 0)) throw new Error('An order needs at least one line. To remove the whole order, cancel it instead.');
  const after = { at: x.at, lines };
  if (same(before, after)) return;
  db.withTransactionSync(() => {
    for (const l of lines) {
      const old = cur.find((c) => c.id === l.itemId)!;
      if (x.at === o.created_at) rebill(old.product_id, x.at, old.qty - l.qty);
      else { rebill(old.product_id, o.created_at, old.qty); rebill(old.product_id, x.at, -l.qty); }
      if (l.qty === 0) db.runSync('DELETE FROM order_items WHERE id = ?', l.itemId);
      else if (l.qty !== old.qty || l.price !== old.price) db.runSync('UPDATE order_items SET qty = ?, price = ? WHERE id = ?', l.qty, l.price, l.itemId);
    }
    const total = round2(lines.reduce((a, l) => a + l.qty * l.price, 0));
    db.runSync('UPDATE orders SET total = ?, created_at = ? WHERE id = ?', total, x.at, id);
    logEdit('order', id, before, after);
    const ids = cur.map((c) => c.product_id).filter((v): v is number => v != null);
    const was = new Map(ids.map((pid) => [pid, db.getFirstSync<{ stock: number }>('SELECT stock FROM products WHERE id = ?', pid)?.stock ?? 0]));
    db.runSync('UPDATE syncflag SET on_ = 1'); // the stock figure is derived: recompute it, but this is not a change to sync
    try { deriveCounts(syncSql); db.execSync(RECOMPUTE_STOCK_SQL); } finally { db.runSync('UPDATE syncflag SET on_ = 0'); }
    for (const pid of ids) { // a correction may not push stock below 0 (if it was already below, it may not go further down)
      const now = db.getFirstSync<{ stock: number; name: string }>('SELECT stock, name FROM products WHERE id = ?', pid)!;
      if (now.stock < -1e-9 && now.stock < was.get(pid)! - 1e-9) throw new Error(`Not enough stock of ${now.name} for this correction (would be ${now.stock}).`);
    }
  });
  changed();
}

/** Return / damage entry: quantity, rate (shop returns not tied to an order line), date. */
export function editReturn(id: number, x: { qty: number; price: number; at: number }) {
  need('admin');
  const r = db.getFirstSync<Return>('SELECT * FROM returns WHERE id = ?', id);
  if (!r) throw new Error('Return not found.');
  if (!(x.qty > 0)) throw new Error('Quantity must be more than 0. To remove it, delete the entry.');
  if (r.item_id) {
    const it = db.getFirstSync<{ qty: number; name: string }>('SELECT qty, name FROM order_items WHERE id = ?', r.item_id);
    const others = db.getFirstSync<{ q: number }>('SELECT COALESCE(SUM(qty), 0) q FROM returns WHERE item_id = ? AND id <> ?', r.item_id, id)!.q;
    if (it && others + x.qty > it.qty + 1e-9) throw new Error(`Only ${round2(it.qty - others)} of ${it.name} can come back from that order.`);
  }
  const before = { qty: r.qty, price: r.price, at: r.created_at };
  const after = { qty: round2(x.qty), price: r.item_id ? r.price : round2(x.price), at: x.at }; // a return from an order keeps that order's rate
  if (same(before, after)) return;
  db.withTransactionSync(() => {
    db.runSync('UPDATE returns SET qty = ?, price = ?, created_at = ? WHERE id = ?', after.qty, after.price, after.at, id);
    logEdit('return', id, before, after);
    db.runSync('UPDATE syncflag SET on_ = 1');
    try { deriveCounts(syncSql); db.execSync(RECOMPUTE_STOCK_SQL); } finally { db.runSync('UPDATE syncflag SET on_ = 0'); }
  });
  changed();
}

/** Crate entry: given / taken back, date. */
export function editCrates(id: number, x: { given: number; taken: number; at: number }) {
  need('admin');
  const c = db.getFirstSync<Crate>('SELECT * FROM crates WHERE id = ?', id);
  if (!c) throw new Error('Crate entry not found.');
  if (!(x.given >= 0) || !(x.taken >= 0) || !(x.given + x.taken > 0)) throw new Error('Enter crates given and/or taken back.');
  const before = { given: c.given, taken: c.taken, at: c.created_at };
  const after = { given: Math.round(x.given), taken: Math.round(x.taken), at: x.at };
  if (same(before, after)) return;
  db.withTransactionSync(() => {
    db.runSync('UPDATE crates SET given = ?, taken = ?, created_at = ? WHERE id = ?', after.given, after.taken, after.at, id);
    logEdit('crates', id, before, after);
  });
  changed();
}
export const paymentById = (id: number) => db.getFirstSync<Payment>('SELECT * FROM payments WHERE id = ?', id) ?? null;
export const returnById = (id: number) => db.getFirstSync<Return>('SELECT * FROM returns WHERE id = ?', id) ?? null;
export const crateById = (id: number) => db.getFirstSync<Crate>('SELECT * FROM crates WHERE id = ?', id) ?? null;
/** Shops that got an order on the day starting at `day` (that day only). */
/** Shops with an order saved for that day (order 1 or a new order). */
export const ordersSaved = (day: number) => db.getFirstSync<{ n: number }>("SELECT COUNT(DISTINCT retailer_id) n FROM requests WHERE k = ? OR k LIKE ?", dayKey(day), dayKey(day) + '#%')!.n;
/** When a shop was last billed on that day (0 = not billed that day). */
export const lastBillAt = (rid: number, day: number) => db.getFirstSync<{ t: number | null }>('SELECT MAX(created_at) t FROM orders WHERE retailer_id = ? AND created_at >= ? AND created_at < ?', rid, day, day + DAY)?.t ?? 0;
export const orderedOn = (day: number) => new Set(db.getAllSync<{ id: number }>('SELECT DISTINCT retailer_id id FROM orders WHERE created_at >= ? AND created_at < ?', day, day + DAY).map((r) => r.id));
/** All shops' dues as they stood at `at` (opening dues + orders - payments - returns up to then). */
/** Every shop's due at moment `at` (opening + bills - payments - shop returns before it). */
// A shop's previous due (opening due, from before the app) counts from the day the shop was added, not on dates before it.
// `openingBy`: count the opening due of shops added before this moment (the split counts a shop added that day as an older due).
export const duesByShopAsOf = (at: number, openingBy = at) => new Map(db.getAllSync<{ id: number; d: number }>(`SELECT r.id,
    CASE WHEN r.created_at < ? THEN r.opening_due ELSE 0 END
  + COALESCE((SELECT SUM(total) FROM orders o WHERE o.retailer_id = r.id AND o.created_at < ?), 0)
  - COALESCE((SELECT SUM(amount) FROM payments p WHERE p.retailer_id = r.id AND p.created_at < ?), 0)
  - COALESCE((SELECT SUM(qty * price) FROM returns x WHERE x.retailer_id = r.id AND x.created_at < ?), 0) d FROM retailers r`, openingBy, at, at, at)
  .map((r) => [r.id, round2(r.d)]));
/** Per shop for the day starting at `day`: dues from before it still pending (prev) and that day's own bills still unpaid (today). */
export function duesSplitByShop(day: number) {
  const start = duesByShopAsOf(day, day + DAY), end = duesByShopAsOf(day + DAY); // a previous due is never "this day's" bill
  const billed = new Map(db.getAllSync<{ id: number; t: number }>('SELECT retailer_id id, SUM(total) t FROM orders WHERE created_at >= ? AND created_at < ? GROUP BY retailer_id', day, day + DAY).map((r) => [r.id, r.t]));
  const rs = new Map(db.getAllSync<{ id: number; name: string; area: string; route: string }>('SELECT id, name, area, route FROM retailers').map((r) => [r.id, r]));
  return [...end].map(([id, e]) => ({ ...rs.get(id)!, billed: round2(billed.get(id) ?? 0), ...splitDue({ start: start.get(id) ?? 0, billed: billed.get(id) ?? 0, end: e }) }))
    .filter((x) => x.prev > 0 || x.today > 0);
}
/**
 * 1.46.6 (client 19-Dec-2026: "Give differentiate between pending dairy and milk"): what each shop still owes at the end of `day`,
 * split milk / dairy. Payments are not marked milk or dairy, so they clear the oldest bills first: what is owed is the newest bills,
 * each split by its lines ("Dairy · " products = dairy; milk, curd, buttermilk, paneer = milk). A previous due (from before the app)
 * or anything not covered by bills counts as milk.
 */
export function duesMilkDairy(day: number) {
  const end = day + DAY, dues = duesByShopAsOf(end);
  const rs = new Map(db.getAllSync<{ id: number; name: string; area: string; route: string }>('SELECT id, name, area, route FROM retailers').map((r) => [r.id, r]));
  const bills = new Map<number, { total: number; milk: number; dairy: number }[]>();
  const lines = db.getAllSync<{ id: number; rid: number; total: number; v: number; cat: string | null }>(`SELECT o.id, o.retailer_id rid, o.total,
    oi.qty * oi.price v, p.category cat FROM orders o LEFT JOIN order_items oi ON oi.order_id = o.id LEFT JOIN products p ON p.id = oi.product_id
    WHERE o.created_at < ? ORDER BY o.created_at DESC, o.id DESC`, end);
  let last = -1;
  for (const l of lines) {
    const xs = bills.get(l.rid) ?? (bills.set(l.rid, []), bills.get(l.rid)!);
    if (l.id !== last) { xs.push({ total: l.total, milk: 0, dairy: 0 }); last = l.id; }
    const b = xs[xs.length - 1];
    if (groupOf(l.cat ?? '') === 'dairy') b.dairy += l.v ?? 0; else b.milk += l.v ?? 0;
  }
  const shops = [];
  for (const [id, owed] of dues) {
    if (owed < 0.5) continue;
    let left = owed, milk = 0, dairy = 0;
    for (const b of bills.get(id) ?? []) {
      if (left <= 0.005) break;
      if (b.total <= 0) continue;
      const take = Math.min(left, b.total), lines = b.milk + b.dairy;
      const d = lines > 0 ? (take * b.dairy) / lines : 0;
      dairy += d; milk += take - d; left -= take;
    }
    milk += left;
    shops.push({ ...rs.get(id)!, id, due: round2(owed), milk: round2(milk), dairy: round2(dairy) });
  }
  shops.sort((a, b) => b.dairy - a.dairy || b.due - a.due);
  return { shops, milk: round2(shops.reduce((a, x) => a + x.milk, 0)), dairy: round2(shops.reduce((a, x) => a + x.dairy, 0)), due: round2(shops.reduce((a, x) => a + x.due, 0)) };
}
/** Each shop's due split for `day`: old dues (from before the day) and the day's own bills still unpaid (Retailers list, payment chips). */
export const dueSplitMap = (day: number) => new Map(duesSplitByShop(day).map((x) => [x.id, { prev: x.prev, today: x.today, billed: x.billed }]));
/** Shops on the orders given to this delivery login on `day`. */
export const myShops = (day: number) => new Set(db.getAllSync<{ id: number }>('SELECT DISTINCT retailer_id id FROM orders WHERE assigned_to = ? AND created_at >= ? AND created_at < ?', me, day, day + DAY).map((r) => r.id));
/**
 * A delivery login's own day: its orders, delivered, collected from its shops, and its bills still to collect (a shop's "this day"
 * due counted only up to what this login billed there: another driver's bill to the same shop is not its money to collect).
 */
export function myDay(day: number) {
  const os = db.getAllSync<{ id: number; retailer_id: number; total: number; done: number }>(`SELECT o.id, o.retailer_id, o.total,
    EXISTS (SELECT 1 FROM deliveries d WHERE d.order_id = o.id) done FROM orders o WHERE o.assigned_to = ? AND o.created_at >= ? AND o.created_at < ?`, me, day, day + DAY);
  const mine = new Map<number, number>();
  for (const o of os) mine.set(o.retailer_id, (mine.get(o.retailer_id) ?? 0) + o.total);
  const shops = [...mine.keys()];
  const collected = shops.length ? db.getFirstSync<{ t: number }>(`SELECT COALESCE(SUM(amount), 0) t FROM payments WHERE created_at >= ? AND created_at < ? AND retailer_id IN (${shops.map(() => '?').join(',')})`, day, day + DAY, ...shops)!.t : 0;
  const split = duesSplitByShop(day).filter((r) => mine.has(r.id));
  return { orders: os.length, delivered: os.filter((o) => o.done).length, sales: round2(os.reduce((a, o) => a + o.total, 0)), collected: round2(collected),
    toCollect: round2(split.reduce((a, r) => a + Math.min(r.today, mine.get(r.id)!), 0)), prev: round2(split.reduce((a, r) => a + r.prev, 0)) };
}
/** Home: dues still pending from before the working date vs. the working date's own bills still to collect. */
export function duesSplit(day: number) {
  const start = duesByShopAsOf(day, day + DAY), end = duesByShopAsOf(day + DAY);
  const billed = new Map(db.getAllSync<{ id: number; t: number }>('SELECT retailer_id id, SUM(total) t FROM orders WHERE created_at >= ? AND created_at < ? GROUP BY retailer_id', day, day + DAY).map((r) => [r.id, r.t]));
  return splitDues([...end].map(([id, e]) => ({ start: start.get(id) ?? 0, billed: billed.get(id) ?? 0, end: e })));
}
export const duesAsOf = (at: number) => round2(db.getFirstSync<{ d: number }>(`SELECT
    COALESCE((SELECT SUM(opening_due) FROM retailers WHERE created_at < ?), 0)
  + COALESCE((SELECT SUM(total) FROM orders WHERE created_at < ?), 0)
  - COALESCE((SELECT SUM(amount) FROM payments WHERE created_at < ?), 0)
  - COALESCE((SELECT SUM(qty * price) FROM returns WHERE retailer_id IS NOT NULL AND created_at < ?), 0) d`, at, at, at, at)!.d);

/**
 * 1.46.9 (client 20-Dec-2026: "Realised profit should be actuals"): profit is realised when the shop pays. Within each business, a shop's payments clear
 * its Amul opening due first on Amul bills (no profit known: from before the app), then its bills oldest first; a payment brings the profit share of the
 * bill it clears (bill profit ÷ bill amount, both after returns). The profit realised in [from, to) = the share covered by all payments
 * up to `to` less the share covered by payments before `from` (so a refund / negative payment takes it back). Money paid beyond every
 * bill (an advance) brings none till a bill comes.
 */
export function collectedProfit(from: number, to: number) {
  // Include shops billing against earlier advances, even without a new payment.
  const pay = db.getAllSync<{ id: number; badam: number; before: number; upto: number }>(`SELECT retailer_id id,
      CASE WHEN line = 'badam' THEN 1 ELSE 0 END badam,
      SUM(CASE WHEN created_at < ? THEN amount ELSE 0 END) before, SUM(amount) upto
    FROM payments WHERE created_at < ? AND retailer_id IN (
      SELECT retailer_id FROM payments WHERE created_at >= ? AND created_at < ?
      UNION SELECT retailer_id FROM orders WHERE created_at >= ? AND created_at < ?
    ) GROUP BY retailer_id, 2`, from, to, from, to, from, to);
  if (!pay.length) return { profit: 0, paid: 0, shops: [] as { id: number; name: string; paid: number; profit: number }[] };
  const ids = [...new Set(pay.map((p) => p.id))], inIds = `(${ids.join(',')})`;
  const open = new Map(db.getAllSync<{ id: number; d: number }>(`SELECT id, CASE WHEN created_at < ? THEN opening_due ELSE 0 END d FROM retailers WHERE id IN ${inIds}`, to).map((r) => [r.id, r.d]));
  const names = new Map(db.getAllSync<{ id: number; name: string }>(`SELECT id, name FROM retailers WHERE id IN ${inIds}`).map((r) => [r.id, r.name]));
  const bills = db.getAllSync<{ rid: number; at: number; line: string; amt: number; prof: number }>(`SELECT o.retailer_id rid, o.created_at at, o.line,
      o.total - COALESCE((SELECT SUM(x.qty * x.price) FROM returns x WHERE x.order_id = o.id), 0) amt,
      COALESCE((SELECT SUM(i.qty * (i.price - i.cost)) FROM order_items i WHERE i.order_id = o.id AND i.cost > 0), 0)
      - COALESCE((SELECT SUM(CASE WHEN x.restock = 1 THEN x.qty * (x.price - x.cost) ELSE x.qty * x.price END) FROM returns x WHERE x.order_id = o.id AND (x.cost > 0 OR x.restock = 0)), 0) prof
    FROM orders o WHERE o.retailer_id IN ${inIds} AND o.created_at < ? ORDER BY o.created_at, o.id`, to);
  const by = new Map<number, typeof bills>();
  for (const b of bills) (by.get(b.rid) ?? (by.set(b.rid, []), by.get(b.rid)!)).push(b);
  // Compare coverage using only bills that existed at each boundary.
  const covered = (rid: number, badam: boolean, paid: number, until: number) => {
    let left = paid - (badam ? 0 : Math.max(0, open.get(rid) ?? 0)), got = 0;
    for (const b of by.get(rid) ?? []) {
      if (left <= 0 || b.at >= until) break;
      if (b.amt <= 0 || (b.line === 'badam') !== badam) continue;
      const take = Math.min(left, b.amt); got += (take * b.prof) / b.amt; left -= take;
    }
    return got;
  };
  const totals = new Map(ids.map(id => [id, { id, name: names.get(id) ?? '', paid: 0, profit: 0 }]));
  for (const p of pay) {
    const shop = totals.get(p.id)!;
    shop.paid += p.upto - p.before;
    shop.profit += covered(p.id, !!p.badam, p.upto, to) - covered(p.id, !!p.badam, p.before, from);
  }
  const shops = [...totals.values()].map(s => ({ ...s, paid: round2(s.paid), profit: round2(s.profit) }))
    .filter(s => s.paid !== 0 || s.profit !== 0)
    .sort((a, b) => b.profit - a.profit);
  return { profit: round2(shops.reduce((a, x) => a + x.profit, 0)), paid: round2(shops.reduce((a, x) => a + x.paid, 0)), shops };
}
/**
 * 1.46.7 (client 20-Dec-2026: "Profit to be booked should be when stock taken itself" -> "book profit once it is landed in stock after
 * scan, unsold stock will be seen in realised profit"): the margin on the stock received in [from, to) (scanned GCMMF bills, Badam
 * bottles, stock added in Products), at the list price less the landing price. With it, per product, what came in vs what went out on
 * bills (less packets returned to stock): the margin on stock not sold yet (or on earlier stock sold now) is taken off in realised profit.
 */
export function landedBook(from: number, to: number) {
  type P = { id: number; name: string; unit: string; price: number; cost: number; q: number };
  const got = db.getAllSync<P>(`SELECT p.id, p.name, p.unit, p.price, p.cost, SUM(m.qty) q FROM stock_moves m JOIN products p ON p.id = m.product_id
    WHERE m.kind = 'recv' AND m.created_at >= ? AND m.created_at < ? GROUP BY p.id`, from, to);
  const out = db.getAllSync<P>(`SELECT p.id, p.name, p.unit, p.price, p.cost, SUM(x.q) q FROM (
      SELECT i.product_id pid, i.qty q FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.created_at >= ? AND o.created_at < ?
      UNION ALL SELECT product_id, -qty FROM returns WHERE retailer_id IS NOT NULL AND restock = 1 AND created_at >= ? AND created_at < ?) x
    JOIN products p ON p.id = x.pid GROUP BY p.id`, from, to, from, to);
  const m = new Map<number, P & { inn: number; out: number }>();
  for (const r of got) m.set(r.id, { ...r, inn: r.q, out: 0 });
  for (const r of out) { const o = m.get(r.id) ?? { ...r, inn: 0, out: 0 }; o.out = r.q; m.set(r.id, o); }
  let sales = 0, cost = 0, book = 0, uncosted = 0, unsold = 0, unsoldQty = 0;
  const items: { name: string; unit: string; inn: number; out: number; left: number; value: number }[] = [];
  // every product landed: packets × (selling price − landing price) = its book profit (the Book profit screen)
  const lines: { name: string; unit: string; qty: number; price: number; cost: number; margin: number; profit: number }[] = [];
  for (const r of m.values()) {
    const mg = r.cost > 0 ? r.price - r.cost : 0;
    if (r.cost > 0) { sales += r.inn * r.price; cost += r.inn * r.cost; book += r.inn * mg; } else uncosted += r.inn * r.price;
    if (r.inn) lines.push({ name: r.name, unit: r.unit, qty: r.inn, price: r.price, cost: r.cost, margin: round2(mg), profit: round2(r.inn * mg) });
    const left = round2(r.inn - r.out);
    if (Math.abs(left) > 1e-6) { unsold += left * mg; unsoldQty += left; items.push({ name: r.name, unit: r.unit, inn: r.inn, out: r.out, left, value: round2(left * mg) }); }
  }
  items.sort((a, b) => b.value - a.value); lines.sort((a, b) => b.profit - a.profit);
  // the bills scanned in [from, to) whose packets these are; stock added in Products (no bill) is the rest
  const bills = db.getAllSync<{ bill_no: string; supplier: string; bill_date: string; total: number; units: number }>(
    'SELECT bill_no, supplier, bill_date, total, units FROM purchases WHERE created_at >= ? AND created_at < ? ORDER BY created_at', from, to);
  return { sales: round2(sales), cost: round2(cost), book: round2(book), uncosted: round2(uncosted), unsold: round2(unsold), unsoldQty: round2(unsoldQty), items, lines, bills,
    packets: round2(lines.reduce((a, l) => a + l.qty, 0)) };
}
/** The figures behind the WhatsApp daily report (dailyReportText), each worked out as its own screen does. Ops only: it carries profit and balances. */
export function dailyReport(day: number): DailyReport {
  need('ops');
  const t = dayTally(day, true), m = moneyTrail(day, 1), trail = shortTrail(day), board = new Map(stockPointBoard(day).rows.map((r) => [r.id, r])), g = gcmmfDay(day), b = billTonight(day), due = duesSplit(day);
  const people = new Map<number, ReportPerson>(), rank = { godown: 0, shelf: 1, rider: 2 }, kinds = new Map<number, number>();
  for (const r of trail.rows) for (const x of r.steps) {
    const p = people.get(x.uid) ?? { who: x.who, counted: 0, waiting: 0, lines: [] };
    if (x.short != null) { p.counted++; if (x.short) p.lines.push({ name: shortName(r), short: x.short }); }
    else if (x.kind !== 'shelf' || !board.get(r.id)?.checked || board.get(r.id)!.sellable) p.waiting++; // nothing left and nothing counted: nobody counts an empty shelf
    people.set(x.uid, p); kinds.set(x.uid, rank[x.kind]);
  }
  const final = shelfCountsOn(day, false).length > 0, vans = vanBackPlan(day).filter((v) => !v.saved && !directRiders().has(v.uid)).map((v) => v.name);
  const open = Math.max(0, t.flow.vanBills - t.flow.delivered), staffCheck = [
    purchasesOn(day).length ? '' : 'GCMMF bill not added to stock', shelfCountsOn(day, true).length ? '' : `${returnStock()} not saved`, vans.length ? `Van not counted back: ${vans.join(', ')}` : '',
    open ? `${open} bill${open > 1 ? 's' : ''} not marked delivered` : ''].filter(Boolean);
  const book = new Map(balanceBook(day).map((x) => [x.acct as string, x.expected])), boi = book.get('BOI') ?? null, miss = round2(m.missing.reduce((a, p) => a + p.amount, 0));
  const check = [b.missing ? `About ${rsText(b.missing)} paid to GCMMF is not entered` : '', miss ? `${rsText(miss)} UPI to BOI not seen in the bank (${m.missing.length} payment${m.missing.length > 1 ? 's' : ''})` : '',
    m.unsaid.count ? `${m.unsaid.count} UPI payment${m.unsaid.count > 1 ? 's' : ''} without the account, ${rsText(m.unsaid.amount)}` : '', boi != null && boi < -1 ? 'BOI is below zero: deposits are not entered, or a payment was not from BOI' : ''].filter(Boolean);
  return { day, final, bills: t.flow.bills, sales: t.flow.booked, collected: t.money.collected, cash: t.money.cash, upi: t.money.upi, other: t.money.other, due: round2(due.prev + due.today),
    people: [...people].sort(([a, x], [c, y]) => kinds.get(a)! - kinds.get(c)! || x.who.localeCompare(y.who)).map(([, p]) => p), gcmmf: trail.gcmmf, staffCheck,
    own: { ways: m.ways.filter((w) => w.today).map((w) => ({ label: w.label, amount: w.today })), billProfit: t.pl.sold, expected: t.pl.book, realised: t.pl.realised, expenses: t.pl.expenses,
      boi, central: book.get('Central Bank') ?? null, gcmmf: b.missing ? null : g.closing ?? g.expected, gcmmfFinal: g.closing != null, paidGcmmf: sentToGcmmf(day),
      held: m.held, holders: m.people.map((p) => ({ name: p.name, amount: p.amount })), gap: Math.abs(m.gap) < TRAIL_OK ? null : m.gap, check } };
}
/**
 * The day's business, in the order it happens (client 6-Dec-2026): orders -> loaded on the vans -> delivered & returns -> sale booked
 * -> collected -> where the collection went (bank, GCMMF for the next bill, cash in hand, still with shops) -> book profit ->
 * realised profit (after stock mismatch and money mismatch) -> where the business's money is (invested vs there, differences).
 * Expected cash / bank / GCMMF balance are worked out from yesterday's typed figure and today's entries; the typed figure of today
 * against it is the mismatch (only when both days are typed).
 */
export function dayTally(day: number, lite = false) {
  // lite (one day of a week / month tally): skips the slow parts (godown stock, money position, investment, dues split)
  const to = day + DAY, k = dayKey(day);
  const book = dayBook(day), pr = profit(day, to), bk = bankDay(day);
  const sp = lite ? stockPointsCalc(dispatchOrders(day).filter((o) => o.created_at < to), [], []) : stockPointsDay(day);
  const pos = lite ? (null as unknown as ReturnType<typeof dayPosition>) : dayPosition(day);
  const vans = sp.points.filter((p) => p.name !== MAIN_POINT), main = sp.points.find((p) => p.name === MAIN_POINT);
  const ordered = requestShops(day).filter((r) => r.n === 1).length, newOrders = requestShops(day).filter((r) => r.n > 1).length;
  const sum = (xs: number[]) => round2(xs.reduce((a, v) => a + v, 0));
  const leaked = lite ? round2(db.getFirstSync<{ q: number }>(`SELECT COALESCE(SUM(qty), 0) q FROM returns WHERE retailer_id IS NOT NULL AND restock = 0
      AND LOWER(reason) LIKE '%leak%' AND created_at >= ? AND created_at < ?`, day, to)!.q) : stockPointBoard(day).totals.leaked;
  // 1-4: orders, loading, delivery, sale booked (bills less what came back, credited to the shop)
  const flow = {
    ordered, newOrders, bills: book.orders, billed: book.sales,
    loaded: sum(vans.map((v) => v.loaded)), vanBills: sum(vans.map((v) => v.orders)), delivered: sum(vans.map((v) => v.delivered)),
    kept: sum(vans.map((v) => v.kept)), back: sum(vans.map((v) => v.back)), leaked,
    returnsValue: book.returns, booked: round2(book.sales - book.returns),
    vanSales: sum(vans.map((v) => v.sales)), pointSales: round2(main?.sales ?? 0),
  };
  // 5-6: collection and where it went
  const m = splitModes(book.modes);
  const split = lite ? { today: 0, prev: 0 } : duesSplit(day);
  const out = new Map<string, number>();
  for (const t of bk.list) out.set(t.to_acct, round2((out.get(t.to_acct) ?? 0) + t.amount));
  const sentOut = round2(bk.sent), toGcmmf = round2(out.get('GCMMF') ?? 0);
  const row = gcmmfRow(day), expenses = round2(row?.expenses ?? 0);
  const exps = expensesOn(day);
  const expBank = round2(exps.filter((x) => expBankOf(x.paid_from)).reduce((a, x) => a + x.amount, 0)), expCash = round2(expenses - expBank);
  const expBy = new Map<string, number>();
  for (const x of exps) expBy.set(x.type, round2((expBy.get(x.type) ?? 0) + x.amount));
  const bills = gcmmfBilledOn(day); // what GCMMF debits this day: the next morning's bill, made this evening
  // 1.43.7 (client 10-Dec-2026: "Why my realised profit is in negative"): GCMMF's figure takes tonight's order off at once ("Open Order"),
  // the bill reaches the app next morning; till then the next day has an indent but no bill and the GCMMF check waits (not a −₹91,013 loss)
  const billPending = !purchasesOn(day + DAY).length && indentOf(day + DAY).size > 0;
  const prevCash = cashAsOf(day - DAY), prevBank = bankAsOf(day - DAY), prevG = gcmmfBalanceAsOf(day - DAY);
  // 1.46.3 (client 19-Dec-2026: "Why profit is showing abnormal"): a day is checked only against the figure typed for the day before.
  // Before, the last figure typed on any earlier day was used with only this day's entries (GCMMF 11-Dec ₹15,258 + nothing on 19-Dec
  // vs ₹26,685 typed): every payment and bill of 12-18 Dec was missed and the whole gap showed as the day's profit. Across days the
  // Balances screen (balanceBook) checks it, day by day.
  const yk = dayKey(day - DAY), stale = { cash: !!prevCash && prevCash.k !== yk, bank: !!prevBank && prevBank.k !== yk, gcmmf: !!prevG && prevG.k !== yk };
  const gmv = bookMoves('GCMMF', day, to); // + sent − billed ± crates credited (held at yesterday's end − today's) × deposit + reasons recorded
  const typed = { cash: row?.cash ?? null, bank: row?.bank ?? null, gcmmf: row?.balance ?? null };
  // a deposit entry is cash or UPI (1.43.2): it covers the day's UPI / bank payments first, the rest left someone's cash
  const direct = round2(cashMoves(day, to).filter(toGcmmfDirect).reduce((a, t) => a + t.amount, 0)); // GCMMF paid from a person's account: off the people, not off BOI
  const depCash = round2(Math.max(0, bk.deposited + direct - m.upi - m.other));
  const expect = {
    cash: prevCash && !stale.cash ? round2(prevCash.cash + m.cash - depCash - expCash) : null, // expenses paid in cash
    bank: prevBank && !stale.bank ? round2(prevBank.bank + bk.deposited - (sentOut - direct) - expBank) : null,
    gcmmf: prevG && !stale.gcmmf ? round2(prevG.balance + gmv.inn - gmv.out + gmv.crates + gmv.adj) : null,
  };
  const diff = (a: number | null, b: number | null) => (a != null && b != null ? round2(a - b) : null);
  const money = {
    collected: m.total, cash: m.cash, upi: m.upi, other: m.other, deposited: bk.deposited, depCash, cashLeft: round2(m.total - bk.deposited),
    out: [...out].map(([acct, amount]) => ({ acct, amount })), sentOut, toGcmmf, gcmmfBills: bills, expenses, expCash, expBank, expTypes: [...expBy].map(([type, amount]) => ({ type, amount })), expNote: row?.exp_note ?? '',
    pendingToday: round2(split.today), pendingOld: round2(split.prev), collectedOfToday: round2(Math.max(0, flow.booked - split.today)),
    prev: { cash: prevCash, bank: prevBank, gcmmf: prevG }, stale, gcmmfCrates: gmv.crates, gcmmfAdj: gmv.adj, typed, expect,
    diff: { cash: diff(typed.cash, expect.cash), bank: diff(typed.bank, expect.bank), gcmmf: billPending ? null : diff(typed.gcmmf, expect.gcmmf) }, billPending,
  };
  // 7-8: book profit, then realised (stock mismatch at landing price, money mismatch, expenses)
  const cost = new Map(products().map((p) => [p.id, p.cost ?? 0]));
  const all = stockMismatch(day).map((x) => ({ ...x, value: round2(x.diff * (cost.get(x.product_id) ?? 0)) }));
  // the GCMMF van sent more / less than its bill: profit / loss of THAT day (client 6-Dec-2026); a later adjustment by GCMMF shows on its own day
  const isG = (x: { kind: string; reason: string }) => x.kind === 'mcount' && /gcmmf/i.test(x.reason);
  // 27-Dec-2026 (client: "realised profit is showing more in the morning and less in the evening"): packets the morning check found over
  // the bill were profit at once, and the final count took them off again at night. They wait for that product's final count; a day whose
  // time to count is over (06:00 next morning) keeps them.
  const canCount = Date.now() < to + 6 * 3600e3, finals = new Set(canCount ? shelfCountsOn(day, false).map((c) => c.product_id) : []);
  const upBy = new Map<number, number>();
  for (const x of all) if (x.kind === 'mcount') upBy.set(x.product_id, round2((upBy.get(x.product_id) ?? 0) + x.diff));
  const waits = (x: { product_id: number; kind: string }) => canCount && x.kind === 'mcount' && !finals.has(x.product_id) && (upBy.get(x.product_id) ?? 0) > 0;
  const held = all.filter(waits), stockWait = { qty: sum(held.map((x) => x.diff)), value: sum(held.map((x) => x.value)) };
  const mis = all.filter((x) => !waits(x)), gm = all.filter(isG);
  const gcmmfSettle = { extra: sum(gm.filter((x) => x.diff > 0).map((x) => x.value)), short: sum(gm.filter((x) => x.diff < 0).map((x) => -x.value)),
    extraQty: sum(gm.filter((x) => x.diff > 0).map((x) => x.diff)), shortQty: sum(gm.filter((x) => x.diff < 0).map((x) => -x.diff)) };
  // one line per product and count (morning check / closing count): a product counted again the same day (a typing mistake put
  // right) nets out instead of showing once as extra and once as short (client 6-Dec-2026: Paneer 675 typed, corrected to 45)
  const net = new Map<string, { name: string; unit: string; kind: string; diff: number; value: number; reason: string; at: number }>();
  for (const x of [...mis].sort((a, b) => a.at - b.at)) {
    const ck = countKey(x.name); // paneer 15 / 45 cartons: one line (counted as one, client 9-Dec-2026)
    const k = `${ck ?? x.product_id}|${x.kind}`, o = net.get(k) ?? { name: ck ? 'Amul Fresh Paneer 200 g (15 + 45 cartons)' : x.name, unit: x.unit, kind: x.kind, diff: 0, value: 0, reason: '', at: 0 };
    o.diff = round2(o.diff + x.diff); o.value = round2(o.value + x.value); if (x.reason) o.reason = x.reason; o.at = x.at; net.set(k, o);
  }
  const items = [...net.values()].filter((x) => Math.abs(x.diff) > 1e-6).map((x) => {
    // a reason given for the other direction (e.g. "Not traceable" but more in the end) does not fit: plain Extra / Not traceable
    const fits = x.reason && (x.diff > 0 ? !/short|not traceable|leak/i.test(x.reason) : !/extra/i.test(x.reason));
    return { ...x, reason: fits ? x.reason : x.diff > 0 ? 'Extra' : 'Not traceable' };
  }).sort((a, b) => a.value - b.value);
  const byReason = new Map<string, { qty: number; value: number }>();
  for (const x of items) {
    const b = byReason.get(x.reason) ?? { qty: 0, value: 0 }; b.qty = round2(b.qty + x.diff); b.value = round2(b.value + x.value); byReason.set(x.reason, b);
  }
  const stockLoss = sum(mis.map((x) => x.value)); // negative = loss
  const moneyDiff = round2((money.diff.cash ?? 0) + (money.diff.bank ?? 0) + (money.diff.gcmmf ?? 0)); // a GCMMF credit / debit (adjustment) counts on its day
  // 1.46.9: realised = profit on the money actually collected (collectedProfit) + stock and money differences − expenses
  const cp = collectedProfit(day, to), uncollected = round2(cp.profit - pr.profit);
  const urg = urgentExtra(day, to); // 1.46.32: paid above GCMMF's price for urgent stock, on the day it was bought
  const realised = round2(cp.profit + stockLoss + moneyDiff - expenses - urg.total);
  // 1.46.7: book profit = margin on the stock landed this day; realised takes off the margin on what was not sold (unsold) and the
  // difference between list price and what the bills really got (shop rates, returns, damage) = rates; realised itself is unchanged
  const lb = landedBook(day, to), rates = round2(pr.profit - lb.book + lb.unsold);
  const pl = { sales: pr.sales, cost: pr.cost, gross: pr.gross, returnsLoss: pr.returnsLoss, damageLoss: pr.damageLoss, book: lb.book, sold: pr.profit, margin: pr.margin,
    landed: { sales: lb.sales, cost: lb.cost, uncosted: lb.uncosted }, unsold: -lb.unsold, unsoldQty: lb.unsoldQty, unsoldItems: lb.items, rates,
    collected: cp.profit, collectedPaid: cp.paid, collectedShops: cp.shops, uncollected,
    uncosted: pr.uncosted, stock: [...byReason].map(([reason, v]) => ({ reason, ...v })), stockItems: items.map(({ name, unit, kind, diff, value, reason }) => ({ name, unit, kind, diff, value, reason })), stockLoss, stockWait, gcmmfSettle, cashDiff: money.diff.cash, bankDiff: money.diff.bank, gcmmfDiff: money.diff.gcmmf,
    moneyDiff, expenses, urgent: urg.total, urgentItems: urg.items, realised };
  // 9: the business: invested, profit, where the money is
  const biz = lite ? null : businessAsOf(day);
  const invested = biz ? round2(biz.setup.opening + biz.topups) : null;
  const inv = biz ? { invested, profitToDate: biz.profit, afterCosts: round2(biz.profit - biz.expenses - biz.interest), expenses: biz.expenses, interest: biz.interest,
    days: biz.days, exact: biz.exact, roi: invested ? Math.round(((biz.profit - biz.expenses - biz.interest) / invested) * 1000) / 10 : null,
    perMonth: biz.days ? round2(((biz.profit - biz.expenses - biz.interest) / biz.days) * 30) : 0, should: biz.balance, actual: biz.actual, gap: biz.gap } : null;
  return { k, flow, money, pl, pos, inv };
}

// ---- expenses by type (client 6-Dec-2026: diesel, salary, rent, loading...) ----
export const EXPENSE_TYPES = ['Diesel', 'Salary', 'Rent', 'Loading', 'Vehicle repair', 'Electricity', 'Phone / internet', 'Any other'] as const;
/** Names used before with "Any other" (newest first), offered as quick picks. */
export const otherExpenseNames = () => db.getAllSync<{ type: string }>(`SELECT type FROM expenses WHERE type NOT IN (${EXPENSE_TYPES.map(() => '?').join(',')}) GROUP BY type ORDER BY MAX(at) DESC LIMIT 8`, ...EXPENSE_TYPES).map((r) => r.type);
export const PAID_FROM = ['Cash', 'BOI', 'Central Bank'] as const;
/** Which bank an expense was paid from (1.43.2: "bank out to GCMMF or expenses or anything to be recorded"); older 'Bank' = BOI; null = cash. */
export const expBankOf = (paidFrom: string) => (paidFrom === 'Cash' || !paidFrom ? null : paidFrom === 'Bank' ? 'BOI' : paidFrom);
export type Expense = { id: number; at: number; type: string; amount: number; note: string; by_name: string; paid_from: string };
export const expensesOn = (day: number) => db.getAllSync<Expense>('SELECT * FROM expenses WHERE at >= ? AND at < ? ORDER BY at', dayStart(day), dayStart(day) + DAY);
/** The day's entries -> the day's total in gcmmf.expenses (what profit, Close the day and Business as on date read) and a short note. */
function expenseTotal(day: number) {
  const xs = expensesOn(day);
  const by = new Map<string, number>();
  for (const x of xs) by.set(x.type, round2((by.get(x.type) ?? 0) + x.amount));
  saveGcmmf(day, { expenses: xs.length ? round2(xs.reduce((a, x) => a + x.amount, 0)) : null, exp_note: [...by].map(([t, v]) => `${t} ${v}`).join(', ') });
}
export function addExpense(day: number, type: string, amount: number, note: string, paidFrom: string = 'Cash') {
  need('ops');
  if (!(amount > 0) || !Number.isFinite(amount)) throw new Error('Type the amount.');
  if (!type.trim()) throw new Error('Pick the type of expense.');
  const at = dayStart(day) === today0() ? Date.now() : dayStart(day) + 12 * 3600e3;
  assertOpen(at);
  db.runSync('INSERT INTO expenses(id, at, type, amount, note, by_name, paid_from) VALUES (?,?,?,?,?,?,?)', newId(), at, type.trim(), round2(amount), note.trim(), editor, expBankOf(paidFrom) ?? 'Cash');
  expenseTotal(day); // saves the day total and refreshes (changed)
}
export function deleteExpense(id: number) {
  need('ops');
  const x = db.getFirstSync<Expense>('SELECT * FROM expenses WHERE id = ?', id);
  if (!x) return;
  assertOpen(x.at);
  db.runSync('DELETE FROM expenses WHERE id = ?', id);
  expenseTotal(x.at);
}
/** Expenses over [from, to) by type, for the month view. Days typed the old way (one total, no entries) show as "Not split". */
export function expensesByType(from: number, to: number) {
  const rows = db.getAllSync<{ type: string; t: number; n: number }>('SELECT type, ROUND(SUM(amount), 2) t, COUNT(*) n FROM expenses WHERE at >= ? AND at < ? GROUP BY type ORDER BY t DESC', from, to);
  const days = new Set(db.getAllSync<{ at: number }>('SELECT at FROM expenses WHERE at >= ? AND at < ?', from, to).map((r) => dayKey(r.at)));
  const old = db.getAllSync<{ k: string; expenses: number }>('SELECT k, expenses FROM gcmmf WHERE expenses IS NOT NULL AND k >= ? AND k < ?', dayKey(from), dayKey(to))
    .filter((r) => !days.has(r.k));
  const notSplit = round2(old.reduce((a, r) => a + r.expenses, 0));
  const list = [...rows, ...(notSplit ? [{ type: 'Not split (typed as one total)', t: notSplit, n: old.length }] : [])];
  return { list, total: round2(list.reduce((a, r) => a + r.t, 0)) };
}

/**
 * Week / month tally (client 6-Dec-2026): every day of [from, to) up to the working date added up. Cash / bank / GCMMF differences
 * and the realised profit are the sums of each day's (a day counts only when it and the day before were typed); the business is
 * compared from the start of the first day to the end of the last.
 */
export function periodTally(from: number, to: number) {
  const end = Math.min(to, workDay() + DAY);
  const days: { day: number; t: ReturnType<typeof dayTally> }[] = [];
  for (let t = from; t < end; t += DAY) { const d0 = dayStart(t + 3600e3); if (!days.some((x) => x.day === d0)) days.push({ day: d0, t: dayTally(d0, true) }); }
  const sum = (f: (t: ReturnType<typeof dayTally>) => number | null) => round2(days.reduce((a, x) => a + (f(x.t) ?? 0), 0));
  const merge = <T,>(f: (t: ReturnType<typeof dayTally>) => T[], key: (x: T) => string, val: (x: T) => number[]) => {
    const m = new Map<string, number[]>();
    for (const x of days) for (const y of f(x.t)) { const k = key(y), v = val(y), o = m.get(k) ?? v.map(() => 0); m.set(k, o.map((a, i) => round2(a + v[i]))); }
    return [...m];
  };
  const flow = { ordered: sum((t) => t.flow.ordered), newOrders: sum((t) => t.flow.newOrders), bills: sum((t) => t.flow.bills), billed: sum((t) => t.flow.billed),
    loaded: sum((t) => t.flow.loaded), vanBills: sum((t) => t.flow.vanBills), delivered: sum((t) => t.flow.delivered), kept: sum((t) => t.flow.kept),
    back: sum((t) => t.flow.back), leaked: sum((t) => t.flow.leaked), returnsValue: sum((t) => t.flow.returnsValue), booked: sum((t) => t.flow.booked),
    vanSales: sum((t) => t.flow.vanSales), pointSales: sum((t) => t.flow.pointSales) };
  const last = days.length ? days[days.length - 1].day : dayStart(from);
  const typedDays = (f: (t: ReturnType<typeof dayTally>) => number | null) => days.filter((x) => f(x.t) != null).length;
  const money = { collected: sum((t) => t.money.collected), cash: sum((t) => t.money.cash), upi: sum((t) => t.money.upi), other: sum((t) => t.money.other),
    deposited: sum((t) => t.money.deposited), cashLeft: sum((t) => t.money.cashLeft), sentOut: sum((t) => t.money.sentOut), toGcmmf: sum((t) => t.money.toGcmmf),
    gcmmfBills: sum((t) => t.money.gcmmfBills), expenses: sum((t) => t.money.expenses), expCash: sum((t) => t.money.expCash), expBank: sum((t) => t.money.expBank),
    out: merge((t) => t.money.out, (x) => x.acct, (x) => [x.amount]).map(([acct, [amount]]) => ({ acct, amount })),
    expTypes: merge((t) => t.money.expTypes, (x) => x.type, (x) => [x.amount]).map(([type, [amount]]) => ({ type, amount })).sort((a, b) => b.amount - a.amount),
    duesStart: duesAsOf(dayStart(from)), duesEnd: duesAsOf(last + DAY),
    diff: { cash: sum((t) => t.money.diff.cash), bank: sum((t) => t.money.diff.bank), gcmmf: sum((t) => t.money.diff.gcmmf) },
    checked: { cash: typedDays((t) => t.money.diff.cash), bank: typedDays((t) => t.money.diff.bank), gcmmf: typedDays((t) => t.money.diff.gcmmf) } };
  const sales = sum((t) => t.pl.sales), book = sum((t) => t.pl.book), sold = sum((t) => t.pl.sold);
  const pl = { sales, cost: sum((t) => t.pl.cost), gross: sum((t) => t.pl.gross), returnsLoss: sum((t) => t.pl.returnsLoss), damageLoss: sum((t) => t.pl.damageLoss),
    book, sold, margin: sales > 0 ? Math.round((sold / sales) * 1000) / 10 : 0, uncosted: sum((t) => t.pl.uncosted),
    landed: { sales: sum((t) => t.pl.landed.sales), cost: sum((t) => t.pl.landed.cost), uncosted: sum((t) => t.pl.landed.uncosted) },
    unsold: sum((t) => t.pl.unsold), unsoldQty: sum((t) => t.pl.unsoldQty), rates: sum((t) => t.pl.rates),
    collected: sum((t) => t.pl.collected), collectedPaid: sum((t) => t.pl.collectedPaid), uncollected: sum((t) => t.pl.uncollected),
    stock: merge((t) => t.pl.stock, (x) => x.reason, (x) => [x.qty, x.value]).map(([reason, [qty, value]]) => ({ reason, qty, value })),
    stockLoss: sum((t) => t.pl.stockLoss), stockWait: { qty: sum((t) => t.pl.stockWait.qty), value: sum((t) => t.pl.stockWait.value) }, moneyDiff: sum((t) => t.pl.moneyDiff), expenses: sum((t) => t.pl.expenses), urgent: sum((t) => t.pl.urgent),
    urgentItems: merge((t) => t.pl.urgentItems, (x) => x.name, (x) => [x.qty, x.value]).map(([name, [qty, value]]) => ({ name, qty, value })), realised: sum((t) => t.pl.realised) };
  const start = days.length ? dayPosition(days[0].day).prev : null, endPos = days.length ? dayPosition(last) : null;
  const top = db.getFirstSync<{ t: number }>('SELECT COALESCE(SUM(amount), 0) t FROM topups WHERE at >= ? AND at < ?', dayStart(from), last + DAY)!.t;
  const net = round2(sold - pl.expenses - pl.urgent), change = start && endPos ? round2(endPos.today.total - start.total) : 0;
  const pos = start && endPos ? { start, end: endPos.today, change, net, topups: round2(top), unexplained: round2(change - net - top), checked: start.typed && endPos.today.typed } : null;
  const biz = days.length ? businessAsOf(last) : null;
  const invested = biz ? round2(biz.setup.opening + biz.topups) : null;
  const inv = biz ? { invested, profitToDate: biz.profit, afterCosts: round2(biz.profit - biz.expenses - biz.interest), roi: invested ? Math.round(((biz.profit - biz.expenses - biz.interest) / invested) * 1000) / 10 : null,
    perMonth: biz.days ? round2(((biz.profit - biz.expenses - biz.interest) / biz.days) * 30) : 0, exact: biz.exact } : null;
  const list = days.map(({ day, t }) => ({ k: dayKey(day), booked: t.flow.booked, collected: t.money.collected, book: t.pl.book, expenses: t.pl.expenses,
    realised: t.pl.realised, checked: t.money.diff.cash != null }));
  return { from: dayStart(from), last, n: days.length, flow, money, pl, pos, inv, list };
}

// ---- Checks (1.42.0, client 8-Dec-2026: "you suggest what should be in the dashboard for me to understand any mismatches" ->
// "give these all in another user called checker"). Every place money or stock can go missing, one line each: green when it matches,
// red with the amount when it does not, grey when it cannot be checked yet (a figure not typed). Read only; each line opens its screen.
export type Check = { group: 'Money' | 'GCMMF' | 'Stock' | 'Shops and riders' | 'Day'; title: string; ok: boolean | null; value: string; detail: string; go: string; params?: object };
export function checks(day: number): Check[] {
  const out: Check[] = [], k = dayKey(day), end = day + DAY;
  const rs = (v: number) => `₹${Math.round(v).toLocaleString('en-IN')}`, r3 = (n: number) => Math.round(n * 1000) / 1000;
  const ddmm = (x: string) => `${x.slice(8, 10)}-${x.slice(5, 7)}`;
  const P = new Map(products().map((p) => [p.id, p]));
  const cl = cashLedger(day), b = businessAsOf(day);
  // 1. present money vs what it should be
  if (b) {
    const crates = (b.crates?.closing ?? 0) * b.rate, bb = bankBalancesAsOf(day), bankNow = bb.some((x) => x.k) ? round2(bb.reduce((a, x) => a + x.amount, 0)) : b.bank?.bank ?? 0;
    const gNow = gcmmfBalanceLive(day)?.balance ?? 0, present = round2(cl.total + bankNow + b.pending + gNow + b.stock + crates), diff = round2(present - b.afterCosts);
    out.push({ group: 'Money', title: 'Present money vs overall after costs', ok: Math.abs(diff) < 1000, value: `${diff < 0 ? 'short' : 'more'} ${rs(Math.abs(diff))}`,
      detail: `Present ${rs(present)} (cash ${rs(cl.total)}, bank ${rs(bankNow)}, shops ${rs(b.pending)}, GCMMF ${rs(gNow)}, stock ${rs(b.stock)}, crates ${rs(crates)}) · should be ${rs(b.afterCosts)} after expenses and interest`, go: 'BusinessAsOf' });
  }
  // 2. cash held from earlier days (not banked or handed over)
  const held = cl.people.map((p) => ({ name: p.name, v: round2(Math.max(0, Math.min(p.closing, p.opening - p.gave - p.banked))) })).filter((x) => x.v >= 1);
  out.push({ group: 'Money', title: 'Cash held from earlier days (not banked)', ok: !held.length, value: held.length ? rs(held.reduce((a, x) => a + x.v, 0)) : 'none',
    detail: held.length ? held.map((x) => `${x.name} ${rs(x.v)}`).join(' · ') : `Cash with people now ${rs(cl.total)}, all from today.`, go: 'CashHand' });
  // 3. cash collected vs deposited (since the first deposit was entered)
  const bd = bankDay(day);
  if (bd.depCarried != null) out.push({ group: 'Money', title: 'Collected vs deposited in bank', ok: Math.abs(bd.depCarried) < 1,
    value: bd.depCarried >= 0 ? `${rs(bd.depCarried)} not deposited` : `${rs(-bd.depCarried)} more deposited`,
    detail: bd.depCarried >= 0 ? 'Payments entered (cash + UPI) but not yet entered on Collections vs bank (cash should be with someone: see Cash in hand).'
      : 'More went into the bank than payments entered: shop payments missing, or a deposit entered twice.', go: 'BankCheck' });
  const mt = moneyTrail(day);
  out.push({ group: 'Money', title: 'Money the shops paid: in the bank or with a person', ok: Math.abs(mt.gap) < TRAIL_OK, value: Math.abs(mt.gap) < TRAIL_OK ? 'no gap' : `${rs(Math.abs(mt.gap))} ${mt.gap > 0 ? 'not found' : 'extra in the bank'}`,
    detail: `Paid ${rs(mt.total.paid)}, bank ${rs(mt.total.bank)}, with people ${rs(mt.held)}.`, go: 'MoneyTrail' });
  // 4. balances typed
  const bank = bankAsOf(day), gb = gcmmfBalanceAsOf(day), fresh = (x: { k: string } | null) => !!x && x.k >= dayKey(day - DAY);
  out.push({ group: 'Money', title: 'Bank and GCMMF balance typed', ok: fresh(bank) && fresh(gb) && (bank?.bank ?? 0) !== 0 ? true : bank || gb ? false : null,
    value: `bank ${bank ? `${rs(bank.bank)} (${ddmm(bank.k)})` : 'not typed'} · GCMMF ${gb ? `${rs(gb.balance)} (${ddmm(gb.k)})` : 'not typed'}`,
    detail: 'Typed at Close the day. Until they are typed every day, the money checks above cannot be trusted.', go: 'DayClose' });
  // 5. GCMMF: last balance + paid - bills = what the balance should be
  const prevBal = gcmmfBalanceAsOf(day - DAY), sent = sentToGcmmf(day), bills = purchasesOn(day), billed = gcmmfBilledOn(day), row = gcmmfRow(day);
  const waitBill = !purchasesOn(day + DAY).length && indentOf(day + DAY).size > 0; // 1.43.7: tonight's bill not uploaded yet
  if (prevBal && row?.balance != null && waitBill) out.push({ group: 'GCMMF', title: 'GCMMF balance vs paid and billed', ok: null, value: 'waits for tonight\'s bill',
    detail: `GCMMF's figure already takes tonight's order off; upload the bill for ${ddmm(dayKey(day + DAY))} supply and this is checked.`, go: 'GcmmfAccount' });
  else if (prevBal && row?.balance != null) {
    const exp = round2(prevBal.balance + sent - billed), diff = round2(row.balance - exp);
    out.push({ group: 'GCMMF', title: 'GCMMF balance vs paid and billed', ok: Math.abs(diff) < 1, value: Math.abs(diff) < 1 ? 'matches' : `${diff < 0 ? 'less' : 'more'} ${rs(Math.abs(diff))}`,
      detail: `Last ${rs(prevBal.balance)} (${ddmm(prevBal.k)}) + paid ${rs(sent)} − tonight's bill (tomorrow's supply) ${rs(billed)} = ${rs(exp)}; typed ${rs(row.balance)}`, go: 'GcmmfAccount' });
  } else out.push({ group: 'GCMMF', title: 'GCMMF balance vs paid and billed', ok: null, value: 'cannot check',
    detail: `Paid ${rs(sent)}, tonight's bill ${rs(billed)} (scanned tomorrow). Type the GCMMF balance every day (yesterday and today) to check it.`, go: 'GcmmfAccount' });
  // 6. GCMMF bill vs indent
  const ind = indentProducts(day).filter((x) => x.ordered != null && x.received > 0 || x.ordered != null && bills.length);
  const off = ind.filter((x) => Math.abs(x.received - (x.ordered ?? 0)) > 1e-9);
  const crt = (x: { per_crate: number }, n: number) => (x.per_crate > 0 ? `${r3(n / x.per_crate)} cr` : `${n}`);
  out.push({ group: 'GCMMF', title: 'GCMMF bill vs indent', ok: ind.length ? !off.length : null, value: ind.length ? (off.length ? `${off.length} differ` : 'as indented') : 'no indent or bill',
    detail: off.length ? off.map((x) => `${x.name}: indent ${crt(x, x.ordered ?? 0)}, bill ${crt(x, x.received)}`).join(' · ') : '', go: 'Indent', params: { day } });
  // 7. crates
  const cd = crateAccount().days.find((x) => x.k === k);
  const jump = cd && cd.prev != null && cd.closing != null ? Math.abs(cd.closing - cd.prev) : 0;
  out.push({ group: 'GCMMF', title: 'Crate balance with GCMMF', ok: cd ? !cd.zero && jump <= 60 : null,
    value: cd ? `${cd.closing ?? '?'} (was ${cd.prev ?? '?'})` : 'no bill',
    detail: cd ? `Came with the bill ${cd.sent ?? '?'} · returned and credited ${cd.credited ?? '?'}.${cd.zero ? ' Nothing credited: were the crates given back?' : ''}${jump > 60 ? ' The balance jumped: check the crate figure read from the bill.' : ''} Count the crates you returned and compare.` : 'No GCMMF bill or crate figures for this day.', go: 'GcmmfAccount' });
  // 8. shelf counts vs the app's stock
  const short = [...shelfCountsOn(day, true), ...shelfCountsOn(day)].filter((x) => x.diff < 0);
  const shortV = round2(short.reduce((a, x) => a + -x.diff * (P.get(x.product_id)?.cost ?? 0), 0)), why = shortByReason(day);
  out.push({ group: 'Stock', title: 'Shelf count vs app stock', ok: !short.length, value: short.length ? `short ${rs(shortV)}` : 'matches',
    detail: short.length ? [...new Map(short.map((x) => [x.product_id, x])).values()].slice(0, 8).map((x) => `${P.get(x.product_id) ? pname(P.get(x.product_id)!) : '?'} ${r3(x.diff)}`).join(' · ')
      + (why.length ? ` · by reason: ${why.map((w) => `${w.reason} ${w.qty}`).join(', ')}` : '') : '', go: 'ShelfStock' });
  // 9. vans back
  const vans = vanBackPlan(day), notSaved = vans.filter((v) => !v.saved), miss = vans.filter((v) => v.saved && (v.missing || v.extra));
  out.push({ group: 'Stock', title: 'Vans: took − sold vs came back', ok: !vans.length ? null : !notSaved.length && !miss.length,
    value: !vans.length ? 'no loads' : notSaved.length ? `${notSaved.length} not counted` : miss.length ? `${r3(miss.reduce((a, v) => a + v.missing, 0))} pkts missing` : 'all came back',
    detail: [...miss.map((v) => `${v.name}: ${v.missing} missing${v.extra ? `, ${v.extra} extra` : ''}`), ...notSaved.map((v) => `${v.name}: not counted yet`)].join(' · '), go: 'VanBack' });
  const st = shortTrail(day), ss = st.rows.flatMap((r) => r.steps), bad = st.people.filter((p) => p.short || p.more);
  if (ss.length) out.push({ group: 'Stock', title: 'Who is short', ok: bad.length ? false : ss.some((x) => x.short == null) ? null : true,
    value: bad.length ? `${r3(st.people.reduce((a, p) => a + p.short, 0))} pkts short` : ss.some((x) => x.short == null) ? 'counts not done' : 'nobody',
    detail: bad.map((p) => `${p.who}: ${[p.short ? `${p.short} short` : '', p.more ? `${p.more} more` : ''].filter(Boolean).join(', ')}`).join(' · '), go: 'ShortTrail' });
  // 10. leaked held
  const sp = stockPointBoard(day);
  out.push({ group: 'Stock', title: 'Leaked packets held (not replaced yet)', ok: !sp.totals.held, value: sp.totals.held ? `${sp.totals.held} pkts` : 'none', detail: '', go: 'LeakedStock' });
  // 11. bills vs orders
  const mm = billMismatches(day);
  out.push({ group: 'Shops and riders', title: 'Bills vs orders', ok: !mm.length, value: mm.length ? `${mm.length} shops differ` : 'same',
    detail: mm.slice(0, 6).map((x) => `${x.name}: ${x.diffs.map((y) => `${y.name} ${y.ordered}→${y.billed}`).join(', ')}`).join(' · '), go: 'Requests', params: { day } });
  // 12. delivered / returns
  const disp = dispatchOrders(day).filter((o) => !o.counter), open = disp.filter((o) => !o.delivered_at);
  const rets = db.getFirstSync<{ n: number }>('SELECT COUNT(*) n FROM returns WHERE created_at >= ? AND created_at < ?', day, end)!.n;
  out.push({ group: 'Shops and riders', title: 'Bills marked delivered', ok: disp.length ? !open.length : null, value: disp.length ? `${disp.length - open.length} of ${disp.length}` : 'no bills',
    detail: `${rets} return${rets === 1 ? '' : 's'} entered.${open.length ? ` Not marked: ${[...new Set(open.map((o) => o.shop))].slice(0, 8).join(', ')}${open.length > 8 ? '…' : ''}` : ''}`, go: 'Dispatch' });
  // 13. payments Cash / UPI
  const pays = paymentsOn(day), odd = pays.filter((p) => !/^(cash|upi)$/i.test(p.mode));
  const sumM = (re: RegExp) => rs(pays.filter((p) => re.test(p.mode)).reduce((a, p) => a + p.amount, 0));
  out.push({ group: 'Shops and riders', title: 'Payments marked Cash or UPI', ok: !odd.length, value: `${pays.length} payments`,
    detail: `Cash ${sumM(/^cash$/i)} · UPI ${sumM(/^upi$/i)}${odd.length ? ` · ${odd.length} other: ${odd.map((p) => `${p.shop} ${p.mode || '?'}`).join(', ')}` : ''}. Check each UPI is in the bank.`, go: 'CashHand' });
  // 14. shops over credit limit / nothing paid for 7 days
  const lastPay = new Map(db.getAllSync<{ rid: number; at: number }>('SELECT retailer_id rid, MAX(created_at) at FROM payments WHERE created_at < ? GROUP BY retailer_id', end).map((x) => [x.rid, x.at]));
  const shops = retailers(), over = shops.filter((r) => r.credit_limit > 0 && r.due > r.credit_limit), slow = shops.filter((r) => r.due >= 1 && (lastPay.get(r.id) ?? 0) < end - 7 * DAY);
  out.push({ group: 'Shops and riders', title: 'Shops over limit or not paying', ok: !over.length && !slow.length, value: `${over.length} over limit · ${slow.length} no payment 7 days`,
    detail: [...over.map((r) => `${r.name} ${rs(r.due)} (limit ${rs(r.credit_limit)})`), ...slow.slice(0, 8).map((r) => `${r.name} ${rs(r.due)}`)].join(' · '), go: 'Dues', params: { tab: 'prev' } });
  // 15. the day's steps
  const has = (kind: string) => db.getFirstSync<{ n: number }>('SELECT COUNT(*) n FROM stock_moves WHERE kind = ? AND (counted IS NOT NULL OR kind <> \'mcount\') AND created_at >= ? AND created_at < ?', kind, day, end)!.n > 0;
  const steps: [string, boolean][] = [['GCMMF bill added', bills.length > 0], [returnStock(), has('mcount')], ['final count', has('count')],
    ['vans back', !!vans.length && !notSaved.length], ['day closed', !!dayClosed(day)]];
  const missed = steps.filter((x) => !x[1]).map((x) => x[0]);
  out.push({ group: 'Day', title: 'Steps done', ok: !missed.length, value: missed.length ? `${missed.length} missed` : 'all done', detail: missed.length ? `Not done: ${missed.join(', ')}` : '', go: 'Home' });
  return out;
}

// ---- GST tax invoice for a shop bill (1.44.0, client 16-Dec-2026: "Add GST invoice option to shop bills for dairy products") ----
/** Invoice number prefix: settings gst_prefix, else the business name's initials ("UTTAMAM INFRA" -> "UI"). */
export function gstPrefix(b = getBiz()) {
  return (b.gst_prefix.trim() || b.name.split(/\s+/).filter(Boolean).map((w) => w[0]).join('').toUpperCase() || 'INV').replace(/[^A-Za-z0-9-]/g, '');
}
/** The next free number of this financial year: after every number the app gave, and at least settings gst_from. */
export function nextGstNo(at: number, b = getBiz()) {
  const head = `${gstPrefix(b)}/${finYear(at)}/`;
  const used = db.getAllSync<{ g: string }>("SELECT gst_no g FROM orders WHERE gst_no LIKE ?", head + '%').map((r) => Number(r.g.slice(head.length)) || 0);
  const n = Math.max(Number(b.gst_from) || 1, 1 + Math.max(0, ...used));
  return head + String(n).padStart(3, '0');
}
export type GstInvoiceData = ReturnType<typeof gstInvoiceOf>;
/**
 * The GST tax invoice of a bill: what the shop kept (returns taken off), rates including GST split into taxable value + CGST/SGST
 * (IGST when the shop's GSTIN is from another state). Gives the bill its invoice number the first time (ops / admin); the same
 * number after that. `unknown` = lines whose HSN / GST % came from the product name, not from a GCMMF bill.
 */
export function gstInvoiceOf(orderId: number, assign = true) {
  const o = order(orderId);
  if (!o) throw new Error('Bill not found.');
  const r = retailer(o.retailer_id)!, b = getBiz();
  if (!b.gstin.trim()) throw new Error('Add the business GSTIN first: More > Business details.');
  let no = o.gst_no ?? '';
  if (!no && assign) {
    need('ops');
    no = nextGstNo(o.created_at, b);
    db.runSync("UPDATE orders SET gst_no = ? WHERE id = ? AND gst_no = ''", no, orderId);
    no = order(orderId)!.gst_no || no;
    changed();
  }
  const prods = new Map(db.getAllSync<Product>('SELECT * FROM products').map((p) => [p.id, p]));
  const unknown: string[] = [];
  const lines = orderLines(orderId).map((l) => {
    const p = l.product_id != null ? prods.get(l.product_id) : undefined;
    const t = taxOf({ name: p?.name ?? l.name, category: p?.category, hsn: p?.hsn, gst: p?.gst });
    if (!t.known && l.left > 0) unknown.push(l.name);
    return { name: l.name, hsn: t.hsn, gst: t.gst, qty: l.left, unit: 'pc', rate: l.price };
  });
  const sellerState = b.gstin.trim().slice(0, 2), buyerState = (r.gstin ?? '').slice(0, 2);
  const interstate = !!buyerState && buyerState !== sellerState;
  return { no, order: o, shop: r, biz: b, sellerState, sellerStateName: GST_STATES[sellerState] ?? '', buyerState: buyerState || sellerState,
    buyerStateName: GST_STATES[buyerState || sellerState] ?? '', interstate, unknown, ...gstInvoice(lines, interstate) };
}
