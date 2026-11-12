import * as SQLite from 'expo-sqlite';
import { ProductIn, RetailerIn, PriceChange, Existing, round2, due, ageingDays, deleteBlock, sha256 } from './logic';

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
`);

// ---- change notification: screens reload when data changes ----
const listeners = new Set<() => void>();
export const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
const changed = () => listeners.forEach((f) => f());

// ---- types ----
export type Product = { id: number; code: string; name: string; category: string; unit: string; price: number; mrp: number; stock: number; updated_at: number };
export type Retailer = { id: number; code: string; name: string; phone: string; area: string; opening_due: number; created_at: number };
export type RetailerRow = Retailer & { ordered: number; paid: number; due: number; last_order: number | null };
export type Order = { id: number; retailer_id: number; total: number; note: string; created_at: number };
export type Item = { order_id: number; product_id: number | null; name: string; unit: string; qty: number; price: number };
export type Payment = { id: number; retailer_id: number; amount: number; mode: string; note: string; created_at: number };

// ---- settings ----
export type Biz = { name: string; phone: string; gstin: string; address: string };
export function getBiz(): Biz {
  const rows = db.getAllSync<{ k: string; v: string }>('SELECT k, v FROM settings');
  const m = Object.fromEntries(rows.map((r) => [r.k, r.v]));
  return { name: m.name || 'My Distribution', phone: m.phone || '', gstin: m.gstin || '', address: m.address || '' };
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
      if (updateStock && c.stock != null) db.runSync('UPDATE products SET stock = ? WHERE id = ?', c.stock, c.id);
    }
    for (const p of added)
      db.runSync('INSERT INTO products(code, name, category, unit, price, mrp, stock, updated_at) VALUES (?,?,?,?,?,?,?,?)',
        p.code, p.name, p.category, p.unit, p.price, p.mrp, updateStock ? p.stock ?? 0 : 0, now); // a 'Case Qty' column is not stock unless the user says so
  });
  changed();
}

export function saveProduct(p: Pick<Product, 'name' | 'code' | 'unit' | 'category' | 'price' | 'mrp' | 'stock'> & { id?: number }) {
  const now = Date.now();
  if (p.id) db.runSync('UPDATE products SET name=?, code=?, unit=?, category=?, price=?, mrp=?, stock=?, updated_at=? WHERE id=?',
    p.name, p.code, p.unit, p.category, p.price, p.mrp, p.stock, now, p.id);
  else db.runSync('INSERT INTO products(name, code, unit, category, price, mrp, stock, updated_at) VALUES (?,?,?,?,?,?,?,?)',
    p.name, p.code, p.unit, p.category, p.price, p.mrp, p.stock, now);
  changed();
}

export function addStock(id: number, qty: number) {
  db.runSync('UPDATE products SET stock = stock + ? WHERE id = ?', qty, id);
  changed();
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
SELECT r.*, COALESCE(o.t, 0) ordered, COALESCE(p.t, 0) paid, o.last last_order
FROM retailers r
LEFT JOIN (SELECT retailer_id, SUM(total) t, MAX(created_at) last FROM orders GROUP BY retailer_id) o ON o.retailer_id = r.id
LEFT JOIN (SELECT retailer_id, SUM(amount) t FROM payments GROUP BY retailer_id) p ON p.retailer_id = r.id`;

const withDue = (r: Omit<RetailerRow, 'due'>): RetailerRow => ({ ...r, due: due(r.opening_due, r.ordered, r.paid) });
export const retailers = () => db.getAllSync<Omit<RetailerRow, 'due'>>(RET_SQL + ' ORDER BY r.name').map(withDue);
export const retailer = (id: number) => {
  const r = db.getFirstSync<Omit<RetailerRow, 'due'>>(RET_SQL + ' WHERE r.id = ?', id);
  return r ? withDue(r) : null;
};

export function saveRetailer(r: Pick<Retailer, 'name' | 'phone' | 'area' | 'code' | 'opening_due'> & { id?: number }) {
  if (r.id) db.runSync('UPDATE retailers SET name=?, phone=?, area=?, code=?, opening_due=? WHERE id=?', r.name, r.phone, r.area, r.code, r.opening_due, r.id);
  else db.runSync('INSERT INTO retailers(name, phone, area, code, opening_due, created_at) VALUES (?,?,?,?,?,?)', r.name, r.phone, r.area, r.code, r.opening_due, Date.now());
  changed();
}

export function retailerDeleteBlock(id: number) {
  const n = (sql: string) => db.getFirstSync<{ n: number }>(sql, id)!.n;
  return deleteBlock('retailer', { orders: n('SELECT COUNT(*) n FROM orders WHERE retailer_id = ?'), payments: n('SELECT COUNT(*) n FROM payments WHERE retailer_id = ?'),
    openingDue: n('SELECT opening_due n FROM retailers WHERE id = ?') });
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
export function placeOrder(retailerId: number, lines: { product: Product; qty: number }[], note: string) {
  let id = 0;
  db.withTransactionSync(() => {
    const total = round2(lines.reduce((s, l) => s + l.qty * l.product.price, 0));
    id = db.runSync('INSERT INTO orders(retailer_id, total, note, created_at) VALUES (?,?,?,?)', retailerId, total, note, Date.now()).lastInsertRowId;
    for (const { product: p, qty } of lines) {
      db.runSync('INSERT INTO order_items(order_id, product_id, name, unit, qty, price) VALUES (?,?,?,?,?,?)', id, p.id, p.name, p.unit, qty, p.price);
      db.runSync('UPDATE products SET stock = stock - ? WHERE id = ?', qty, p.id);
    }
  });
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

// ---- payments ----
export function addPayment(retailerId: number, amount: number, mode: string, note: string) {
  db.runSync('INSERT INTO payments(retailer_id, amount, mode, note, created_at) VALUES (?,?,?,?,?)', retailerId, round2(amount), mode, note, Date.now());
  changed();
}
export function deletePayment(id: number) { db.runSync('DELETE FROM payments WHERE id = ?', id); changed(); }
export const paymentsOf = (rid: number) => db.getAllSync<Payment>('SELECT * FROM payments WHERE retailer_id = ? ORDER BY created_at DESC', rid);

export function ageOf(r: RetailerRow) {
  const os = db.getAllSync<{ total: number; at: number }>('SELECT total, created_at at FROM orders WHERE retailer_id = ?', r.id);
  return ageingDays(os, r.opening_due, r.paid, Date.now());
}

// ---- dashboard ----
export function today() {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const t = start.getTime();
  const s = db.getFirstSync<{ n: number; t: number }>('SELECT COUNT(*) n, COALESCE(SUM(total),0) t FROM orders WHERE created_at >= ?', t)!;
  const c = db.getFirstSync<{ t: number }>('SELECT COALESCE(SUM(amount),0) t FROM payments WHERE created_at >= ?', t)!;
  const low = db.getFirstSync<{ n: number }>('SELECT COUNT(*) n FROM products WHERE stock <= 5')!;
  return { orders: s.n, sales: s.t, collected: c.t, lowStock: low.n };
}

export type Activity = { kind: 'order' | 'payment'; id: number; retailer_id: number; shop: string; amount: number; at: number };
export const recent = (limit = 15) => db.getAllSync<Activity>(`
  SELECT 'order' kind, o.id, o.retailer_id, r.name shop, o.total amount, o.created_at at FROM orders o JOIN retailers r ON r.id = o.retailer_id
  UNION ALL
  SELECT 'payment', p.id, p.retailer_id, r.name, p.amount, p.created_at FROM payments p JOIN retailers r ON r.id = p.retailer_id
  ORDER BY at DESC LIMIT ?`, limit);

// ---- backup / restore (whole DB as JSON) ----
const TABLES = ['settings', 'products', 'retailers', 'orders', 'order_items', 'payments'] as const;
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
