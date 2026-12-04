// Local database schema + the triggers that record every change for syncing. Pure strings (no Expo import) so Node tests can load it.
// This is a NEW database file (desk2.db): shared data starts fresh, rows get ids from the phone's device number (see db.ts newId).

export type Spec = { t: string; keys: string[]; cols: string[]; update?: string; children?: [table: string, col: string][] };

/** Every synced table. `update` = the columns whose change counts (products.stock is derived, never synced or flagged). */
export const SPECS: Spec[] = [
  { t: 'settings', keys: ['k'], cols: ['k', 'v'] },
  { t: 'products', keys: ['id'], cols: ['id', 'code', 'name', 'category', 'unit', 'price', 'mrp', 'low_at', 'updated_at', 'cost', 'per_crate'],
    update: 'code, name, category, unit, price, mrp, low_at, updated_at, cost, per_crate', children: [['stock_moves', 'product_id'], ['standing', 'product_id'], ['rates', 'product_id'], ['requests', 'product_id'], ['indent', 'product_id']] },
  { t: 'retailers', keys: ['id'], cols: ['id', 'code', 'name', 'phone', 'area', 'opening_due', 'created_at', 'credit_limit', 'route', 'route_days', 'route_seq', 'lat', 'lng', 'loc_acc', 'loc_at', 'loc_by'],
    children: [['standing', 'retailer_id'], ['rates', 'retailer_id'], ['requests', 'retailer_id']] },
  { t: 'orders', keys: ['id'], cols: ['id', 'retailer_id', 'total', 'note', 'created_at', 'assigned_to', 'assigned_name', 'counter', 'by_name'],
    children: [['order_items', 'order_id'], ['crates', 'order_id'], ['deliveries', 'order_id']] },
  { t: 'order_items', keys: ['id'], cols: ['id', 'order_id', 'product_id', 'name', 'unit', 'qty', 'price', 'cost'] },
  { t: 'payments', keys: ['id'], cols: ['id', 'retailer_id', 'amount', 'mode', 'note', 'created_at'] },
  { t: 'returns', keys: ['id'], cols: ['id', 'retailer_id', 'product_id', 'name', 'unit', 'qty', 'price', 'reason', 'restock', 'created_at', 'order_id', 'item_id', 'cost'] },
  { t: 'stock_moves', keys: ['id'], cols: ['id', 'product_id', 'kind', 'qty', 'created_at', 'counted', 'reason', 'saved_at'] },
  { t: 'crates', keys: ['id'], cols: ['id', 'retailer_id', 'order_id', 'given', 'taken', 'created_at'] },
  { t: 'standing', keys: ['retailer_id', 'product_id'], cols: ['retailer_id', 'product_id', 'qty'] },
  { t: 'purchases', keys: ['id'], cols: ['id', 'bill_no', 'supplier', 'bill_date', 'total', 'units', 'created_at', 'crates_sent', 'crate_closing'] },
  // "Order delivered" by a delivery login (what the shop did not keep is a return linked to the order, reason 'Unsold').
  { t: 'deliveries', keys: ['id'], cols: ['id', 'order_id', 'user_id', 'at', 'lat', 'lng'] },
  // admin corrections of old entries: who changed what, when, and the values before/after (1.9.0)
  { t: 'edits', keys: ['id'], cols: ['id', 'at', 'by_name', 'what', 'ref', 'before', 'after'] },
  // Tally-style day closing: one row per closed date ("2026-11-27"), with that day's totals as they were when it was closed (1.11.0)
  { t: 'days', keys: ['k'], cols: ['k', 'closed_at', 'by_name', 'summary'] },
  // a shop's own selling rate for a product (overrides the product's rate on that shop's bills) (1.16.0)
  // GCMMF account per day ('YYYY-MM-DD'): the money balance typed by ops/admin, and crate figures typed over the bills' ones (1.18.0)
  { t: 'gcmmf', keys: ['k'], cols: ['k', 'balance', 'crates_sent', 'crate_closing', 'updated_at', 'by_name', 'cash'] },
  // partners' top-ups (money put into the business), for "Business as on date" (1.18.0, admin only)
  { t: 'topups', keys: ['id'], cols: ['id', 'at', 'amount', 'partner', 'note'] },
  // money sent out of the collection account (Bank of India) to GCMMF / HDFC, to match against what was collected from shops (1.19.0)
  { t: 'transfers', keys: ['id'], cols: ['id', 'at', 'amount', 'to_acct', 'note', 'by_name', 'from_acct', 'kind'] },
  // shops' requests for a delivery date (taken the day before) and the GCMMF indent built from them (1.21.0)
  { t: 'requests', keys: ['k', 'retailer_id', 'product_id'], cols: ['k', 'retailer_id', 'product_id', 'qty', 'updated_at', 'by_name'] },
  { t: 'indent', keys: ['k', 'product_id'], cols: ['k', 'product_id', 'qty', 'updated_at', 'by_name'] },
  { t: 'rates', keys: ['retailer_id', 'product_id'], cols: ['retailer_id', 'product_id', 'price', 'updated_at', 'by_name'] },
];

export const TABLES_SQL = `
CREATE TABLE IF NOT EXISTS products(
  id INTEGER PRIMARY KEY, code TEXT NOT NULL DEFAULT '', name TEXT NOT NULL, category TEXT NOT NULL DEFAULT '',
  unit TEXT NOT NULL DEFAULT '', price REAL NOT NULL, mrp REAL NOT NULL DEFAULT 0, stock REAL NOT NULL DEFAULT 0,
  low_at REAL NOT NULL DEFAULT 5, updated_at INTEGER NOT NULL, cost REAL NOT NULL DEFAULT 0, per_crate INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS retailers(
  id INTEGER PRIMARY KEY, code TEXT NOT NULL DEFAULT '', name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '',
  area TEXT NOT NULL DEFAULT '', opening_due REAL NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
  credit_limit REAL NOT NULL DEFAULT 0, route TEXT NOT NULL DEFAULT '', route_days INTEGER NOT NULL DEFAULT 127, route_seq INTEGER NOT NULL DEFAULT 0,
  lat REAL, lng REAL, loc_acc REAL, loc_at INTEGER, loc_by TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS orders(
  id INTEGER PRIMARY KEY, retailer_id INTEGER NOT NULL REFERENCES retailers(id), total REAL NOT NULL,
  note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, assigned_to INTEGER NOT NULL DEFAULT 0, assigned_name TEXT NOT NULL DEFAULT '',
  counter INTEGER NOT NULL DEFAULT 0, by_name TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS order_items(
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE, product_id INTEGER, name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT '', qty REAL NOT NULL, price REAL NOT NULL, cost REAL NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS payments(
  id INTEGER PRIMARY KEY, retailer_id INTEGER NOT NULL REFERENCES retailers(id), amount REAL NOT NULL,
  mode TEXT NOT NULL DEFAULT 'Cash', note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS returns(
  id INTEGER PRIMARY KEY, retailer_id INTEGER REFERENCES retailers(id), product_id INTEGER, name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT '', qty REAL NOT NULL, price REAL NOT NULL, reason TEXT NOT NULL DEFAULT '',
  restock INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, order_id INTEGER, item_id INTEGER, cost REAL NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS stock_moves(
  id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, qty REAL NOT NULL, created_at INTEGER NOT NULL, counted REAL, reason TEXT NOT NULL DEFAULT '', saved_at INTEGER);
CREATE TABLE IF NOT EXISTS crates(
  id INTEGER PRIMARY KEY, retailer_id INTEGER NOT NULL REFERENCES retailers(id), order_id INTEGER REFERENCES orders(id) ON DELETE CASCADE,
  given INTEGER NOT NULL DEFAULT 0, taken INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS standing(
  retailer_id INTEGER NOT NULL REFERENCES retailers(id) ON DELETE CASCADE, product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  qty REAL NOT NULL, PRIMARY KEY(retailer_id, product_id));
CREATE TABLE IF NOT EXISTS purchases(
  id INTEGER PRIMARY KEY, bill_no TEXT NOT NULL, supplier TEXT NOT NULL DEFAULT '', bill_date TEXT NOT NULL DEFAULT '',
  total REAL NOT NULL, units REAL NOT NULL, created_at INTEGER NOT NULL, crates_sent REAL, crate_closing REAL);
CREATE TABLE IF NOT EXISTS deliveries(
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE, user_id INTEGER NOT NULL, at INTEGER NOT NULL,
  lat REAL, lng REAL);
CREATE INDEX IF NOT EXISTS ix_orders_r ON orders(retailer_id);
CREATE INDEX IF NOT EXISTS ix_orders_at ON orders(created_at);
CREATE INDEX IF NOT EXISTS ix_pay_r ON payments(retailer_id);
CREATE INDEX IF NOT EXISTS ix_items_o ON order_items(order_id);
CREATE INDEX IF NOT EXISTS ix_ret_r ON returns(retailer_id);
CREATE INDEX IF NOT EXISTS ix_crates_r ON crates(retailer_id);
CREATE INDEX IF NOT EXISTS ix_moves_p ON stock_moves(product_id);
CREATE INDEX IF NOT EXISTS ix_items_p ON order_items(product_id);

CREATE INDEX IF NOT EXISTS ix_deliv_o ON deliveries(order_id);
CREATE TABLE IF NOT EXISTS edits(
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, by_name TEXT NOT NULL DEFAULT '', what TEXT NOT NULL, ref INTEGER NOT NULL,
  before TEXT NOT NULL DEFAULT '', after TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS ix_edits_ref ON edits(ref);
CREATE TABLE IF NOT EXISTS gcmmf(k TEXT PRIMARY KEY, balance REAL, crates_sent REAL, crate_closing REAL, updated_at INTEGER NOT NULL, by_name TEXT NOT NULL DEFAULT '', cash REAL);
CREATE TABLE IF NOT EXISTS transfers(id INTEGER PRIMARY KEY, at INTEGER NOT NULL, amount REAL NOT NULL, to_acct TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '', by_name TEXT NOT NULL DEFAULT '', from_acct TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'out');
CREATE TABLE IF NOT EXISTS topups(id INTEGER PRIMARY KEY, at INTEGER NOT NULL, amount REAL NOT NULL, partner TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS requests(k TEXT NOT NULL, retailer_id INTEGER NOT NULL, product_id INTEGER NOT NULL, qty REAL NOT NULL,
  updated_at INTEGER NOT NULL, by_name TEXT NOT NULL DEFAULT '', PRIMARY KEY(k, retailer_id, product_id));
CREATE TABLE IF NOT EXISTS indent(k TEXT NOT NULL, product_id INTEGER NOT NULL, qty REAL NOT NULL, updated_at INTEGER NOT NULL,
  by_name TEXT NOT NULL DEFAULT '', PRIMARY KEY(k, product_id));
CREATE TABLE IF NOT EXISTS rates(
  retailer_id INTEGER NOT NULL REFERENCES retailers(id) ON DELETE CASCADE, product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  price REAL NOT NULL, updated_at INTEGER NOT NULL, by_name TEXT NOT NULL DEFAULT '', PRIMARY KEY(retailer_id, product_id));
CREATE TABLE IF NOT EXISTS days(k TEXT PRIMARY KEY, closed_at INTEGER NOT NULL, by_name TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '');

-- sync bookkeeping (never synced): the dirty list, the "applying a pull" flag, and small state (device number, id counter, cursor)
CREATE TABLE IF NOT EXISTS outbox(t TEXT NOT NULL, k TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY(t, k));
CREATE TABLE IF NOT EXISTS syncflag(on_ INTEGER NOT NULL);
INSERT INTO syncflag SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM syncflag);
CREATE TABLE IF NOT EXISTS sync_state(k TEXT PRIMARY KEY, v TEXT NOT NULL);
`;

/** Sent with every pull: the server only sends tables this version knows (2 = deliveries, 1.5.0). */
export const SCHEMA_VERSION = 8; // 3 = edits (1.9.0), 4 = days (1.11.0), 5 = rates (1.16.0), 6 = gcmmf (1.18.0), 7 = transfers (1.19.0), 8 = requests + indent (1.21.0)

/** Columns added after 1.4.x: phones that already have desk2.db get them with ALTER TABLE (CREATE TABLE IF NOT EXISTS skips them). */
export const ADDED_COLUMNS: [table: string, col: string, def: string][] = [
  ['transfers', 'from_acct', "TEXT NOT NULL DEFAULT ''"], // BOI / Central Bank ('' = BOI, before 1.20.0); 'Collection' for a deposit
  ['transfers', 'kind', "TEXT NOT NULL DEFAULT 'out'"],   // 'out' = bank -> GCMMF/HDFC/other; 'deposit' = collection -> BOI / Central Bank (1.20.0)
  ['orders', 'assigned_to', 'INTEGER NOT NULL DEFAULT 0'], // server user id of the delivery login, 0 = not assigned
  ['orders', 'assigned_name', "TEXT NOT NULL DEFAULT ''"],
  ['returns', 'order_id', 'INTEGER'], // the order this came back from (NULL = old style shop return)
  ['returns', 'item_id', 'INTEGER'], // the order line: caps the qty and fixes the rate
  ['deliveries', 'lat', 'REAL'], // where "delivered" was marked (1.6.0)
  ['deliveries', 'lng', 'REAL'],
  ['products', 'cost', 'REAL NOT NULL DEFAULT 0'], // landing price per packet (1.7.0)
  ['order_items', 'cost', 'REAL NOT NULL DEFAULT 0'], // landing price at the time of the sale: profit history never changes
  ['returns', 'cost', 'REAL NOT NULL DEFAULT 0'],
  ['products', 'per_crate', 'INTEGER NOT NULL DEFAULT 0'], // packets in one crate (from the product sheet / GCMMF bill)
  ['retailers', 'lat', 'REAL'], // where the shop is (saved once at the shop by ops/admin; only admin corrects it) (1.15.0)
  ['retailers', 'lng', 'REAL'],
  ['retailers', 'loc_acc', 'REAL'], // GPS accuracy in metres when saved (null = placed by hand on the map)
  ['retailers', 'loc_at', 'INTEGER'],
  ['retailers', 'loc_by', "TEXT NOT NULL DEFAULT ''"],
  ['orders', 'counter', 'INTEGER NOT NULL DEFAULT 0'],
  ['stock_moves', 'counted', 'REAL'], // shelf counts: the quantity counted (the move's qty is the difference) (1.18.3)
  ['stock_moves', 'reason', "TEXT NOT NULL DEFAULT ''"],
  ['stock_moves', 'saved_at', 'INTEGER'], // shelf counts: the real moment it was saved (a final count is dated 23:59:59) (1.21.4) // shelf count short: 'Leak' or 'Not traceable' (1.18.4)
  ['purchases', 'crates_sent', 'REAL'], // "Crate in Current Invoice" on the GCMMF bill (1.18.0)
  ['purchases', 'crate_closing', 'REAL'], // "Closing Crate Balance" on the GCMMF bill
  ['orders', 'by_name', "TEXT NOT NULL DEFAULT ''"], // who made the bill (login name) (1.17.0); older bills filled in by the server // 1 = sold at the stock point (shop collected it there), never goes on a van (1.14.0)
];
/** Run after TABLES_SQL: adds missing columns, then the indexes that need them. `cols(t)` = current column names. */
export function migrate(exec: (sql: string) => void, cols: (t: string) => string[]): number {
  let added = 0;
  for (const [t, c, def] of ADDED_COLUMNS) if (!cols(t).includes(c)) { exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`); added++; }
  exec('CREATE INDEX IF NOT EXISTS ix_ret_o ON returns(order_id); CREATE INDEX IF NOT EXISTS ix_orders_as ON orders(assigned_to);');
  return added;
}

const NOW_MS = "CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)";
const key = (row: 'NEW' | 'OLD', keys: string[]) => keys.map((c) => `${row}.${c}`).join(" || ':' || ");


/** One trigger per insert / update / delete on every synced table: it only notes WHICH row changed (and when). The row itself is read at push time. */
export const TRIGGERS_SQL = SPECS.map((s) => {
  const mk = (name: string, ev: string, row: 'NEW' | 'OLD') =>
    `DROP TRIGGER IF EXISTS sy_${name}_${s.t}; CREATE TRIGGER sy_${name}_${s.t} AFTER ${ev} ON ${s.t} WHEN (SELECT on_ FROM syncflag) = 0 BEGIN
       INSERT OR REPLACE INTO outbox(t, k, ts) VALUES ('${s.t}', ${key(row, s.keys)}, ${NOW_MS}); END;`;
  return [mk('i', 'INSERT', 'NEW'), mk('u', `UPDATE${s.update ? ' OF ' + s.update : ''}`, 'NEW'), mk('d', 'DELETE', 'OLD')].join('\n');
}).join('\n');

/** products.stock = stock moves - delivered + shop returns put back - godown damage. Derived, so two phones can never disagree. */
export const RECOMPUTE_STOCK_SQL = `UPDATE products SET stock = ROUND(
    COALESCE((SELECT SUM(qty) FROM stock_moves m WHERE m.product_id = products.id), 0)
  - COALESCE((SELECT SUM(qty) FROM order_items i WHERE i.product_id = products.id), 0)
  + COALESCE((SELECT SUM(CASE WHEN r.retailer_id IS NULL THEN -r.qty WHEN r.restock = 1 THEN r.qty ELSE 0 END) FROM returns r WHERE r.product_id = products.id), 0), 3)`;
