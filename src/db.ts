import * as SQLite from 'expo-sqlite';
import { EVERY_DAY, ProductIn, RetailerIn, PriceChange, Existing, round2, due, ageingDays, deleteBlock, sha256, StockMoves, noMoves, stockDay, DAY, ageBuckets } from './logic';

export const db = SQLite.openDatabaseSync('desk.db');

db.execSync(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS products(
  id INTEGER PRIMARY KEY, code TEXT NOT NULL DEFAULT '', name TEXT NOT NULL, category TEXT NOT NULL DEFAULT '',
  unit TEXT NOT NULL DEFAULT '', price REAL NOT NULL, mrp REAL NOT NULL DEFAULT 0, stock REAL NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS retailers(
  id INTEGER PRIMARY KEY, code TEXT NOT NULL DEFAULT '', name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '',
  area TEXT NOT NULL DEFAULT '', opening_due REAL NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS orders(
  id INTEGER PRIMARY KEY, retailer_id INTEGER NOT NULL REFERENCES retailers(id), total REAL NOT NULL,
  note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS order_items(
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE, product_id INTEGER, name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT '', qty REAL NOT NULL, price REAL NOT NULL);
CREATE TABLE IF NOT EXISTS payments(
  id INTEGER PRIMARY KEY, retailer_id INTEGER NOT NULL REFERENCES retailers(id), amount REAL NOT NULL,
  mode TEXT NOT NULL DEFAULT 'Cash', note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ix_orders_r ON orders(retailer_id);
CREATE INDEX IF NOT EXISTS ix_pay_r ON payments(retailer_id);
CREATE INDEX IF NOT EXISTS ix_items_o ON order_items(order_id);
CREATE TABLE IF NOT EXISTS returns(
  id INTEGER PRIMARY KEY, retailer_id INTEGER REFERENCES retailers(id), product_id INTEGER, name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT '', qty REAL NOT NULL, price REAL NOT NULL, reason TEXT NOT NULL DEFAULT '',
  restock INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS stock_moves(
  id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, qty REAL NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS crates(
  id INTEGER PRIMARY KEY, retailer_id INTEGER NOT NULL REFERENCES retailers(id), order_id INTEGER REFERENCES orders(id) ON DELETE CASCADE,
  given INTEGER NOT NULL DEFAULT 0, taken INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ix_crates_r ON crates(retailer_id);
CREATE TABLE IF NOT EXISTS standing(
  retailer_id INTEGER NOT NULL REFERENCES retailers(id) ON DELETE CASCADE, product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  qty REAL NOT NULL, PRIMARY KEY(retailer_id, product_id));
CREATE INDEX IF NOT EXISTS ix_ret_r ON returns(retailer_id);
CREATE INDEX IF NOT EXISTS ix_orders_at ON orders(created_at);
CREATE TABLE IF NOT EXISTS purchases(
  id INTEGER PRIMARY KEY, bill_no TEXT NOT NULL UNIQUE, supplier TEXT NOT NULL DEFAULT '', bill_date TEXT NOT NULL DEFAULT '',
  total REAL NOT NULL, units REAL NOT NULL, created_at INTEGER NOT NULL);
`);

// ---- migrations: add columns to installs from older versions (never drop data) ----
function addCol(table: string, col: string, def: string) {
  if (!db.getAllSync<{ name: string }>(`PRAGMA table_info(${table})`).some((c) => c.name === col)) db.execSync(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}
addCol('products', 'low_at', 'REAL NOT NULL DEFAULT 5');
addCol('retailers', 'credit_limit', 'REAL NOT NULL DEFAULT 0'); // 0 = no limit
addCol('retailers', 'route', "TEXT NOT NULL DEFAULT ''");
addCol('retailers', 'route_days', `INTEGER NOT NULL DEFAULT ${EVERY_DAY}`); // weekday bitmask, bit 0 = Sunday
addCol('retailers', 'route_seq', 'INTEGER NOT NULL DEFAULT 0'); // visit order on the route, 0 = not set

// ---- change notification: screens reload when data changes ----
const listeners = new Set<() => void>();
export const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
const changed = () => listeners.forEach((f) => f());

// ---- types ----
export type Product = { id: number; code: string; name: string; category: string; unit: string; price: number; mrp: number; stock: number; low_at: number; updated_at: number };
export type Retailer = { id: number; code: string; name: string; phone: string; area: string; opening_due: number; credit_limit: number; route: string; route_days: number; route_seq: number; created_at: number };
export type RetailerRow = Retailer & { ordered: number; paid: number; returned: number; crates: number; due: number; last_order: number | null };
export type Order = { id: number; retailer_id: number; total: number; note: string; created_at: number };
export type Item = { order_id: number; product_id: number | null; name: string; unit: string; qty: number; price: number };
export type Return = { id: number; retailer_id: number | null; product_id: number | null; name: string; unit: string; qty: number; price: number; reason: string; restock: number; created_at: number };
export type Crate = { id: number; retailer_id: number; order_id: number | null; given: number; taken: number; created_at: number };
export type Payment = { id: number; retailer_id: number; amount: number; mode: string; note: string; created_at: number };

// ---- settings ----
export type Biz = { name: string; phone: string; gstin: string; address: string; upi: string };
export function getBiz(): Biz {
  const rows = db.getAllSync<{ k: string; v: string }>('SELECT k, v FROM settings');
  const m = Object.fromEntries(rows.map((r) => [r.k, r.v]));
  return { name: m.name || 'My Distribution', phone: m.phone || '', gstin: m.gstin || '', address: m.address || '', upi: m.upi || '' };
}
export function setBiz(b: Biz) {
  db.withTransactionSync(() => {
    for (const [k, v] of Object.entries(b)) db.runSync('INSERT OR REPLACE INTO settings(k, v) VALUES (?, ?)', k, v.trim());
  });
  changed();
}

// ---- admin (local PIN, internal app) ----
// Hash = sha256(salt + pin), salt from SQLite's randomblob. Admin mode lasts until the app is closed.
let admin = false;
export const isAdmin = () => admin;
export const hasAdminPin = () => !!db.getFirstSync('SELECT 1 FROM settings WHERE k = ?', 'admin_pin');
const pinHash = (pin: string, salt: string) => sha256(salt + pin);
export function unlockAdmin(pin: string) {
  const m = Object.fromEntries(db.getAllSync<{ k: string; v: string }>("SELECT k, v FROM settings WHERE k IN ('admin_pin','admin_salt')").map((r) => [r.k, r.v]));
  admin = !!m.admin_pin && pinHash(pin, m.admin_salt ?? '') === m.admin_pin;
  changed();
  return admin;
}
/** First run (no PIN yet) or while unlocked. */
export function setAdminPin(pin: string) {
  if (hasAdminPin() && !admin) throw new Error('Unlock admin first.');
  const salt = db.getFirstSync<{ s: string }>('SELECT hex(randomblob(16)) s')!.s;
  db.withTransactionSync(() => {
    db.runSync('INSERT OR REPLACE INTO settings(k, v) VALUES (?, ?)', 'admin_salt', salt);
    db.runSync('INSERT OR REPLACE INTO settings(k, v) VALUES (?, ?)', 'admin_pin', pinHash(pin, salt));
  });
  admin = true;
  changed();
}
export function lockAdmin() { admin = false; changed(); }

// ---- products ----
export const products = () => db.getAllSync<Product>('SELECT * FROM products ORDER BY category, name');
export const productCount = () => db.getFirstSync<{ n: number }>('SELECT COUNT(*) n FROM products')!.n;
export const existingForDiff = () => db.getAllSync<Existing>('SELECT id, code, name, unit, price, mrp FROM products');

export function applyPriceImport(changes: PriceChange[], added: ProductIn[], updateStock: boolean) {
  const now = Date.now();
  db.withTransactionSync(() => {
    for (const c of changes) {
      db.runSync('UPDATE products SET price = ?, mrp = ?, updated_at = ? WHERE id = ?', c.newPrice, c.newMrp, now, c.id);
      if (updateStock && c.stock != null) {
        const old = db.getFirstSync<{ stock: number }>('SELECT stock FROM products WHERE id = ?', c.id)!.stock;
        if (old !== c.stock) { db.runSync('UPDATE products SET stock = ? WHERE id = ?', c.stock, c.id); move(c.id, 'adj', c.stock - old, now); }
      }
    }
    for (const p of added) {
      const stock = updateStock ? p.stock ?? 0 : 0; // a 'Case Qty' column is not stock unless the user says so
      const id = db.runSync('INSERT INTO products(code, name, category, unit, price, mrp, stock, updated_at) VALUES (?,?,?,?,?,?,?,?)',
        p.code, p.name, p.category, p.unit, p.price, p.mrp, stock, now).lastInsertRowId;
      if (stock) move(id, 'adj', stock, now);
    }
  });
  changed();
}

/** Every stock change that isn't an order or a return is logged here, so the day-wise stock report adds up. */
const move = (id: number, kind: 'recv' | 'adj', qty: number, at = Date.now()) =>
  db.runSync('INSERT INTO stock_moves(product_id, kind, qty, created_at) VALUES (?,?,?,?)', id, kind, qty, at);

/** `stock` = the "stock now" field (changing it on an existing product is a correction: admin only); `received` is added on top. */
export function saveProduct(p: Pick<Product, 'name' | 'code' | 'unit' | 'category' | 'price' | 'mrp' | 'stock' | 'low_at'> & { id?: number }, received = 0) {
  const now = Date.now();
  let id = p.id ?? 0;
  db.withTransactionSync(() => {
    const old = p.id ? db.getFirstSync<{ stock: number }>('SELECT stock FROM products WHERE id = ?', p.id)!.stock : 0;
    if (p.id && p.stock !== old && !admin) throw new Error('Only admin can correct "Stock now". Use "+ Received" for new stock.');
    if (p.id) db.runSync('UPDATE products SET name=?, code=?, unit=?, category=?, price=?, mrp=?, stock=?, low_at=?, updated_at=? WHERE id=?',
      p.name, p.code, p.unit, p.category, p.price, p.mrp, p.stock + received, p.low_at, now, p.id);
    else id = db.runSync('INSERT INTO products(name, code, unit, category, price, mrp, stock, low_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
      p.name, p.code, p.unit, p.category, p.price, p.mrp, p.stock + received, p.low_at, now).lastInsertRowId;
    if (p.stock !== old) move(id, 'adj', p.stock - old, now);
    if (received) move(id, 'recv', received, now);
  });
  changed();
  return id;
}

/** Reason the product can't be deleted, or null. */
export const productDeleteBlock = (id: number) =>
  deleteBlock('product', { orders: db.getFirstSync<{ n: number }>('SELECT COUNT(DISTINCT order_id) n FROM order_items WHERE product_id = ?', id)!.n });

/** Admin only, and only a product never ordered (the "added by mistake" case). */
export function deleteProduct(id: number) {
  const why = !admin ? 'Admin only.' : productDeleteBlock(id);
  if (why) throw new Error(why);
  db.runSync('DELETE FROM products WHERE id = ?', id);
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

type RetailerSave = Pick<Retailer, 'name' | 'phone' | 'area' | 'code' | 'opening_due' | 'credit_limit' | 'route' | 'route_days' | 'route_seq'> & { id?: number };
export function saveRetailer(r: RetailerSave) {
  const old = r.id ? db.getFirstSync<{ l: number }>('SELECT credit_limit l FROM retailers WHERE id = ?', r.id)!.l : 0;
  if (r.credit_limit !== old && !admin) throw new Error('Only admin can change the credit limit.');
  const v = [r.name, r.phone, r.area, r.code, r.opening_due, r.credit_limit, r.route, r.route_days, r.route_seq];
  if (r.id) db.runSync('UPDATE retailers SET name=?, phone=?, area=?, code=?, opening_due=?, credit_limit=?, route=?, route_days=?, route_seq=? WHERE id=?', [...v, r.id]);
  else db.runSync('INSERT INTO retailers(name, phone, area, code, opening_due, credit_limit, route, route_days, route_seq, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)', [...v, Date.now()]);
  changed();
}

export function retailerDeleteBlock(id: number) {
  const n = (sql: string) => db.getFirstSync<{ n: number }>(sql, id)!.n;
  return deleteBlock('retailer', { orders: n('SELECT COUNT(*) n FROM orders WHERE retailer_id = ?'), payments: n('SELECT COUNT(*) n FROM payments WHERE retailer_id = ?'),
    openingDue: n('SELECT opening_due n FROM retailers WHERE id = ?'), other: n('SELECT (SELECT COUNT(*) FROM returns WHERE retailer_id = ?1) + (SELECT COUNT(*) FROM crates WHERE retailer_id = ?1) n') });
}

/** Admin only, and only a shop with no orders, payments or opening due. */
export function deleteRetailer(id: number) {
  const why = !admin ? 'Admin only.' : retailerDeleteBlock(id);
  if (why) throw new Error(why);
  db.runSync('DELETE FROM retailers WHERE id = ?', id);
  changed();
}

/** Upsert by code, else by name (case-insensitive). Opening due only set on new retailers. */
export function importRetailers(list: RetailerIn[]) {
  let added = 0, updated = 0;
  db.withTransactionSync(() => {
    for (const r of list) {
      const hit = (r.code && db.getFirstSync<{ id: number }>('SELECT id FROM retailers WHERE code = ? AND code != ""', r.code))
        || db.getFirstSync<{ id: number }>('SELECT id FROM retailers WHERE lower(name) = lower(?)', r.name);
      if (hit) {
        db.runSync(`UPDATE retailers SET phone = CASE WHEN ? != '' THEN ? ELSE phone END,
          area = CASE WHEN ? != '' THEN ? ELSE area END, code = CASE WHEN ? != '' THEN ? ELSE code END WHERE id = ?`,
          r.phone, r.phone, r.area, r.area, r.code, r.code, hit.id);
        updated++;
      } else {
        db.runSync('INSERT INTO retailers(name, phone, area, code, opening_due, created_at) VALUES (?,?,?,?,?,?)', r.name, r.phone, r.area, r.code, r.openingDue, Date.now());
        added++;
      }
    }
  });
  changed();
  return { added, updated };
}

// ---- orders ----
export type Crates = { given: number; taken: number };
const noCrates: Crates = { given: 0, taken: 0 };
function insertOrder(retailerId: number, lines: { product: Product; qty: number }[], note: string, cr: Crates, at: number) {
  const total = round2(lines.reduce((s, l) => s + l.qty * l.product.price, 0));
  const id = db.runSync('INSERT INTO orders(retailer_id, total, note, created_at) VALUES (?,?,?,?)', retailerId, total, note, at).lastInsertRowId;
  for (const { product: p, qty } of lines) {
    db.runSync('INSERT INTO order_items(order_id, product_id, name, unit, qty, price) VALUES (?,?,?,?,?,?)', id, p.id, p.name, p.unit, qty, p.price);
    db.runSync('UPDATE products SET stock = stock - ? WHERE id = ?', qty, p.id);
  }
  if (cr.given || cr.taken) db.runSync('INSERT INTO crates(retailer_id, order_id, given, taken, created_at) VALUES (?,?,?,?,?)', retailerId, id, cr.given, cr.taken, at);
  return id;
}
/** Several orders in one go (route's standing orders). All or nothing. */
export function placeOrders(batch: { retailerId: number; lines: { product: Product; qty: number }[] }[], note: string) {
  const now = Date.now();
  db.withTransactionSync(() => { for (const b of batch) insertOrder(b.retailerId, b.lines, note, noCrates, now); });
  changed();
}
export function placeOrder(retailerId: number, lines: { product: Product; qty: number }[], note: string, cr: Crates = noCrates) {
  let id = 0;
  db.withTransactionSync(() => { id = insertOrder(retailerId, lines, note, cr, Date.now()); });
  changed();
  return id;
}

/** Cancel an order: stock goes back, due drops. */
export function deleteOrder(id: number) {
  db.withTransactionSync(() => {
    for (const it of db.getAllSync<Item>('SELECT * FROM order_items WHERE order_id = ?', id))
      if (it.product_id) db.runSync('UPDATE products SET stock = stock + ? WHERE id = ?', it.qty, it.product_id);
    db.runSync('DELETE FROM orders WHERE id = ?', id);
  });
  changed();
}

export const order = (id: number) => db.getFirstSync<Order>('SELECT * FROM orders WHERE id = ?', id);
export const orderItems = (id: number) => db.getAllSync<Item>('SELECT * FROM order_items WHERE order_id = ?', id);
export const ordersOf = (rid: number) => db.getAllSync<Order>('SELECT * FROM orders WHERE retailer_id = ? ORDER BY created_at DESC', rid);

// ---- routes + standing orders ----
export type Saved = { product_id: number | null; qty: number };
export const routes = () => db.getAllSync<{ route: string }>("SELECT DISTINCT route FROM retailers WHERE route != '' ORDER BY route").map((r) => r.route);
export const standingOf = (rid: number) => db.getAllSync<Saved>('SELECT product_id, qty FROM standing WHERE retailer_id = ?', rid);
export function setStanding(rid: number, lines: { product: Product; qty: number }[]) {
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
export const orderedSince = (t: number) => new Set(db.getAllSync<{ id: number }>('SELECT DISTINCT retailer_id id FROM orders WHERE created_at >= ?', t).map((r) => r.id));

// ---- crates (trays) ----
export function addCrates(retailerId: number, cr: Crates) {
  db.runSync('INSERT INTO crates(retailer_id, given, taken, created_at) VALUES (?,?,?,?)', retailerId, cr.given, cr.taken, Date.now());
  changed();
}
export function deleteCrates(id: number) {
  if (!admin) throw new Error('Admin only.');
  db.runSync('DELETE FROM crates WHERE id = ?', id);
  changed();
}
export const cratesOf = (rid: number) => db.getAllSync<Crate>('SELECT * FROM crates WHERE retailer_id = ? ORDER BY created_at DESC', rid);
export const cratesOfOrder = (oid: number) => db.getFirstSync<Crates>('SELECT COALESCE(SUM(given),0) given, COALESCE(SUM(taken),0) taken FROM crates WHERE order_id = ?', oid)!;
export const cratesBetween = (from: number, to: number) => db.getFirstSync<Crates>('SELECT COALESCE(SUM(given),0) given, COALESCE(SUM(taken),0) taken FROM crates WHERE created_at >= ? AND created_at < ?', from, to)!;

// ---- payments ----
export function addPayment(retailerId: number, amount: number, mode: string, note: string) {
  db.runSync('INSERT INTO payments(retailer_id, amount, mode, note, created_at) VALUES (?,?,?,?,?)', retailerId, round2(amount), mode, note, Date.now());
  changed();
}
export function deletePayment(id: number) { db.runSync('DELETE FROM payments WHERE id = ?', id); changed(); }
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
  db.withTransactionSync(() => {
    db.runSync('INSERT INTO returns(retailer_id, product_id, name, unit, qty, price, reason, restock, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      x.retailerId, x.product.id, x.product.name, x.product.unit, x.qty, round2(x.price), x.reason, x.restock ? 1 : 0, Date.now());
    const d = x.retailerId == null ? -x.qty : x.restock ? x.qty : 0;
    if (d) db.runSync('UPDATE products SET stock = stock + ? WHERE id = ?', d, x.product.id);
  });
  changed();
}
/** Admin only: undo a return (credit and stock effect both reversed). */
export function deleteReturn(id: number) {
  if (!admin) throw new Error('Admin only.');
  const x = db.getFirstSync<Return>('SELECT * FROM returns WHERE id = ?', id);
  if (!x) return;
  db.withTransactionSync(() => {
    const d = x.retailer_id == null ? x.qty : x.restock ? -x.qty : 0;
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
  for (const r of db.getAllSync<{ id: number; k: 'recv' | 'adj'; q: number }>('SELECT product_id id, kind k, SUM(qty) q FROM stock_moves WHERE created_at >= ? AND created_at < ? GROUP BY product_id, kind', from, to)) add(r.id, r.k, r.q);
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
  return { orders: s.n, sales: s.t, collected: c.t, lowStock: low.n };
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
export const receivedBillNos = () => new Set(db.getAllSync<{ bill_no: string }>('SELECT bill_no FROM purchases').map((r) => r.bill_no));
/** Add a supplier bill's packets to stock (one 'recv' move per product). A bill number can only be received once. */
export type NewProduct = { name: string; code: string; unit: string; category: string; price: number; mrp: number };
/** Lines with productId = null and a newProduct create that product first (stock starts at the bill's packets). */
export function receiveBill(bill: { bill_no: string; supplier: string; bill_date: string; total: number },
  lines: { productId: number | null; newProduct?: NewProduct; units: number }[]) {
  if (!bill.bill_no) throw new Error('This bill has no bill number.');
  const now = Date.now();
  db.withTransactionSync(() => {
    if (db.getFirstSync('SELECT 1 FROM purchases WHERE bill_no = ?', bill.bill_no)) throw new Error(`Bill ${bill.bill_no} is already in stock.`);
    let units = 0;
    for (const l of lines) {
      if (!(l.units > 0)) continue;
      let id = l.productId;
      if (id == null) {
        if (!l.newProduct) continue;
        const p = l.newProduct;
        id = db.runSync('INSERT INTO products(name, code, unit, category, price, mrp, stock, low_at, updated_at) VALUES (?,?,?,?,?,?,0,5,?)',
          p.name, p.code, p.unit, p.category, p.price, p.mrp, now).lastInsertRowId;
      }
      db.runSync('UPDATE products SET stock = stock + ?, updated_at = ? WHERE id = ?', l.units, now, id);
      move(id, 'recv', l.units, now);
      units += l.units;
    }
    db.runSync('INSERT INTO purchases(bill_no, supplier, bill_date, total, units, created_at) VALUES (?,?,?,?,?,?)',
      bill.bill_no, bill.supplier, bill.bill_date, bill.total, units, now);
  });
  changed();
}

// ---- backup / restore (whole DB as JSON) ----
const TABLES = ['settings', 'products', 'retailers', 'orders', 'order_items', 'payments', 'returns', 'stock_moves', 'crates', 'standing', 'purchases'] as const;
export function exportAll() {
  return JSON.stringify({ app: 'distributor-desk', v: 1, at: Date.now(), data: Object.fromEntries(TABLES.map((t) => [t, db.getAllSync(`SELECT * FROM ${t}`)])) });
}
export function restoreAll(json: string) {
  const b = JSON.parse(json);
  if (b?.app !== 'distributor-desk' || !b.data) throw new Error('Not a backup file from this app.');
  db.withTransactionSync(() => {
    for (const t of [...TABLES].reverse()) db.runSync(`DELETE FROM ${t}`);
    for (const t of TABLES) {
      for (const row of (b.data[t] ?? []) as Record<string, SQLite.SQLiteBindValue>[]) {
        const cols = Object.keys(row).filter((c) => /^[a-z_]+$/.test(c)); // keys come from a file: never trust them as SQL
        db.runSync(`INSERT INTO ${t}(${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, cols.map((c) => row[c]));
      }
    }
  });
  changed();
}
