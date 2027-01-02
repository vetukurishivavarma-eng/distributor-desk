// Shared live data. One generic row store: every synced row of every table lives in desk_rows as JSON with a timestamp.
// Phones PUSH their changed rows (last write wins by timestamp) and PULL everything newer than their cursor (seq).
// Writes are serialized with an advisory lock so seq order == commit order and a puller can never skip a row.
const httpErr = (status, message) => Object.assign(new Error(message), { status });

export const TABLES = ['settings', 'products', 'retailers', 'orders', 'order_items', 'payments', 'returns', 'stock_moves', 'crates', 'standing', 'purchases', 'deliveries', 'edits', 'days', 'rates', 'gcmmf', 'topups', 'transfers', 'requests', 'indent', 'expenses'];
const NEW_FIELDS = { products: ['hsn', 'gst'], retailers: ['gstin'], orders: ['gst_no'], payments: ['upi_to'], stock_moves: ['received_count', 'extra'] };
/** Schema version a phone needs before it can take a table (older phones would stop syncing on an unknown table). */
const MIN_V = { deliveries: 2, edits: 3, days: 4, rates: 5, gcmmf: 6, topups: 6, transfers: 7, requests: 8, indent: 8, expenses: 9 };
// Who may write which table, and which tables they may delete from (a delete is a tombstone row).
const WRITE = { admin: TABLES, ops: TABLES.filter((t) => t !== 'settings' && t !== 'edits' && t !== 'topups'),
   delivery: ['payments', 'returns', 'crates', 'deliveries', 'days', 'orders', 'order_items'], // orders: only NEW "Extra from van" bills (checked below) // days: only its own "load <date> <id>" row (checked below)
   stock: ['stock_moves', 'products', 'orders', 'order_items', 'payments', 'days', 'retailers', 'requests'], partner: [], checker: [] }; // partner (investor), checker: read only // stock point: shelf counts + NEW counter sales (checked below)
// 1.46.50: and a route's regular rider (route_user:<route>), an active delivery login (checked in checkLinked).
// 1.46.4: the few settings ops may change (the app asks for ops on them): collection rounds, GCMMF-godown riders, the Balances start date.
// Before, every settings write from an ops phone was rejected, so ops could not switch a godown rider or start the expected again.
export const opsSetting = (k) => /^(collect:\d{1,9}|gcmmf_direct|book_from [A-Za-z ]{1,30}|stmt_acct:[A-Za-z ]{1,30}|route_user:[^\n]{1,60})$/.test(String(k));
const DELETE = { admin: TABLES, ops: ['orders', 'order_items', 'crates', 'payments', 'standing', 'rates', 'transfers', 'requests', 'indent', 'expenses'], delivery: [], stock: [], partner: [], checker: [] };
const MAX_CHANGES = 500;

export async function initSync(pool) {
  await pool.query(`
    CREATE SEQUENCE IF NOT EXISTS desk_row_seq;
    CREATE TABLE IF NOT EXISTS desk_rows(t TEXT NOT NULL, k TEXT NOT NULL, d JSONB, ts BIGINT NOT NULL, deleted BOOLEAN NOT NULL DEFAULT false,
      seq BIGINT NOT NULL, by_user INT, PRIMARY KEY(t, k));
    CREATE INDEX IF NOT EXISTS ix_desk_rows_seq ON desk_rows(seq);
    CREATE TABLE IF NOT EXISTS desk_devices(n SERIAL PRIMARY KEY, user_id INT, at TIMESTAMPTZ NOT NULL DEFAULT now());
    -- every change any phone sends, kept for good (never pulled by phones): who changed what, from what to what, when (5-Dec-2026)
    CREATE TABLE IF NOT EXISTS desk_history(id BIGSERIAL PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now(), t TEXT NOT NULL, k TEXT NOT NULL,
      by_user INT, old_d JSONB, new_d JSONB, old_by INT, ts BIGINT);
    ALTER TABLE desk_history ADD COLUMN IF NOT EXISTS via INT; -- 1.46.52: the admin / ops who had this login open
    CREATE INDEX IF NOT EXISTS ix_desk_history_tk ON desk_history(t, k);
    CREATE INDEX IF NOT EXISTS ix_desk_history_at ON desk_history(at);`);
  // 1.17.0: bills made before the app recorded who made them get the name of the login that sent them to the server (by_user).
  // Only bills with no by_name at all; seq moves on so phones pull the name. Safe to run on every start.
  const c = await pool.connect();
  try {
    await c.query('BEGIN'); await c.query('SELECT pg_advisory_xact_lock(7001)'); // same lock as push: seq order stays commit order
    await c.query(`UPDATE desk_rows r SET d = r.d || jsonb_build_object('by_name', u.name), seq = nextval('desk_row_seq')
      FROM desk_users u WHERE r.t = 'orders' AND NOT r.deleted AND r.d IS NOT NULL AND NOT (r.d ? 'by_name') AND u.id = r.by_user`);
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  await bump(pool);
}

// ---- live (1.36.0): phones keep one "wait" request open; the moment any phone saves, every waiting phone is told and pulls.
// The newest seq is kept in memory (one server instance), so waiting costs no database work.
let head = 0;
const waiters = new Set();
export async function bump(pool) {
  head = Number((await pool.query('SELECT COALESCE(MAX(seq), 0) s FROM desk_rows')).rows[0].s);
  for (const w of waiters) w();
}
/** GET /sync/wait?since=n: answers at once when there is something newer than n, else when something is saved, else after ~25 s. */
export function wait(since, ms = 25_000) {
  const n = Number(since) || 0;
  if (head > n) return Promise.resolve({ seq: head });
  return new Promise((resolve) => {
    const done = () => { clearTimeout(t); waiters.delete(done); resolve({ seq: head }); };
    const t = setTimeout(done, ms);
    waiters.add(done);
  });
}
/** The newest change in Distributor Desk (kept in memory). */
export const headSeq = () => head;
export const waiting = () => waiters.size;

/** A new phone install gets its own number: row ids it creates are n * 1e9 + counter, so ids never collide between phones. */
export async function newDevice(pool, me) {
  return { n: (await pool.query('INSERT INTO desk_devices(user_id) VALUES ($1) RETURNING n', [me.id])).rows[0].n };
}

// the same row whatever the key order (Postgres jsonb stores keys in its own order)
const same = (v) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));
const rowOut = (r) => ({ t: r.t, k: r.k, d: r.deleted ? null : r.d, ts: Number(r.ts), seq: Number(r.seq) });

export async function push(pool, me, body) {
  let changes = body?.changes;
  if (!Array.isArray(changes) || changes.length > MAX_CHANGES) throw httpErr(400, `Send at most ${MAX_CHANGES} changes at a time.`);
  const receiveBills = me.role === 'stock' && me.can_receive_bills;
  const canWrite = receiveBills ? [...WRITE.stock, 'purchases'] : WRITE[me.role] ?? [];
  const canDelete = DELETE[me.role] ?? [];
  const ownCash = me.role === 'delivery' || me.role === 'stock'; // may add (never change) its own cash moves, with the admin's tick: checkLinked
  const rejected = [], stale = [];
  // a stock point login's sale: the bill before its lines (rows saved in the same millisecond can come in any order)
  if ((me.role === 'stock' || me.role === 'delivery') && Array.isArray(changes)) { const rank = { products: 0, orders: 0, order_items: 1, stock_moves: 1, transfers: 3 }; changes = [...changes].sort((a, b) => (rank[a?.t] ?? 2) - (rank[b?.t] ?? 2)); }
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query('SELECT pg_advisory_xact_lock(7001)');
    const now = Date.now();
    for (const ch of changes) {
      if (!TABLES.includes(ch?.t) || typeof ch.k !== 'string' || ch.k.length > 100 || !Number.isFinite(ch.ts)) throw httpErr(400, 'Bad change.');
      const del = ch.d === null;
      if (!del && (typeof ch.d !== 'object' || Array.isArray(ch.d))) throw httpErr(400, 'Bad change.');
      const cur = (await c.query('SELECT t, k, d, ts, deleted, seq, by_user FROM desk_rows WHERE t = $1 AND k = $2', [ch.t, ch.k])).rows[0];
      if (ownCash && ch.t === 'transfers' && !del && cur && !cur.deleted && cur.by_user === me.id
          && same({ ...ch.d, by_name: me.name }) === same(cur.d)) continue;
      const newRiderCashMove = ownCash && ch.t === 'transfers' && !del && !cur;
      const newOpsOrderEdit = me.role === 'ops' && ch.t === 'edits' && !del && !cur;
      // ops deleting a delivered bill: its delivery mark and its own returns go with it (a return with no bill stays admin only)
      const opsBillPart = me.role === 'ops' && del && (ch.t === 'deliveries' || ch.t === 'returns') && (!cur || cur.deleted || cur.d?.order_id != null);
      if (!(del ? canDelete : canWrite).includes(ch.t) && !opsBillPart && !(me.role === 'ops' && ch.t === 'settings' && opsSetting(ch.k))
          && !newRiderCashMove && !newOpsOrderEdit) { rejected.push({ ...ch, cur: cur ? rowOut(cur) : null }); continue; }
      const ts = Math.min(ch.ts, now + 60_000); // a phone with a wrong clock cannot win forever
      // older than what the server has: ignored, and the phone gets the server's version back (its pull may already be past it)
      if (cur && Number(cur.ts) > ts) { stale.push(rowOut(cur)); continue; }
      let d = ch.d;
      if (!del) {
        const why = await checkLinked(c, me, ch.t, ch.k, d);
        if (typeof why === 'string') { rejected.push({ ...ch, cur: cur ? rowOut(cur) : null, why }); continue; }
        d = why;
      }
      // who entered a payment holds the cash (1.41.0): the server stamps the logged-in user's name on a new payment; an edit keeps it
      if (!del && ch.t === 'payments') d = { ...d, by_name: cur && !cur.deleted && cur.d.by_name ? cur.d.by_name : String(me.name ?? '').slice(0, 60) };
      // Ops may edit a shop but never its credit limit (admin only): keep what the server has.
      if (!del && ch.t === 'retailers' && me.role !== 'admin') d = { ...d, credit_limit: cur && !cur.deleted ? cur.d.credit_limit ?? 0 : 0 };
      // A shop's saved location: ops may fill it in once; moving or clearing it is admin only.
      if (!del && ch.t === 'retailers' && me.role !== 'admin' && cur && !cur.deleted && cur.d.lat != null && cur.d.lng != null)
        d = { ...d, lat: cur.d.lat, lng: cur.d.lng, loc_acc: cur.d.loc_acc ?? null, loc_at: cur.d.loc_at ?? null, loc_by: cur.d.loc_by ?? '' };
      // A product's price / MRP: the newest one set ON PURPOSE wins (1.43.11). A phone that uploads a bill before it has pulled a new
      // price sends the whole row with its old price; only its cost (and stock name / code) are news. Keep the server's newer price.
      if (!del && ch.t === 'products' && cur && !cur.deleted) {
        const mine = Number(d.price_at) || 0, theirs = Number(cur.d.price_at) || 0;
        if (!('price_at' in d)) d = { ...d, price_at: theirs }; // an older app: it does not know the field, keep it
        else if (theirs > mine) d = { ...d, price: cur.d.price, mrp: cur.d.mrp, price_at: theirs };
      }
      // 1.44.0 fields an older app does not know (GST invoices): keep the server's. A bill's GST invoice number, once given, never goes.
      if (!del && cur && !cur.deleted) for (const f of NEW_FIELDS[ch.t] ?? []) if (!(f in d) && cur.d[f] != null) d = { ...d, [f]: cur.d[f] };
      if (!del && ch.t === 'orders' && cur && !cur.deleted && cur.d.gst_no && !d.gst_no) d = { ...d, gst_no: cur.d.gst_no };
      // an older app saves the GCMMF day without the bank balance / expenses (1.26.0, 1.27.0): keep them
      if (!del && ch.t === 'gcmmf' && cur && !cur.deleted) for (const f of ['bank', 'expenses', 'exp_note']) if (!(f in d) && cur.d[f] != null) d = { ...d, [f]: cur.d[f] };
      const newD = del ? null : d, oldD = cur && !cur.deleted ? cur.d : null;
      if (same(newD) !== same(oldD)) // the history: only real changes (a phone re-sending the same row is not one)
        await c.query('INSERT INTO desk_history(t, k, by_user, via, old_d, new_d, old_by, ts) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
          [ch.t, ch.k, me.id, me.opened_by ?? null, oldD == null ? null : JSON.stringify(oldD), newD == null ? null : JSON.stringify(newD), cur?.by_user ?? null, ts]);
      await c.query(`INSERT INTO desk_rows(t, k, d, ts, deleted, seq, by_user) VALUES ($1, $2, $3, $4, $5, nextval('desk_row_seq'), $6)
        ON CONFLICT (t, k) DO UPDATE SET d = EXCLUDED.d, ts = EXCLUDED.ts, deleted = EXCLUDED.deleted, seq = EXCLUDED.seq, by_user = EXCLUDED.by_user`,
        [ch.t, ch.k, del ? null : JSON.stringify(d), ts, del, me.id]);
    }
    await c.query('COMMIT');
    if (changes.length > rejected.length) await bump(pool);
    return { ok: true, rejected, stale };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

const istDay = (ms) => new Date(Number(ms) + 5.5 * 3600e3).toISOString().slice(0, 10);
const live = async (c, t, k) => (await c.query('SELECT d FROM desk_rows WHERE t = $1 AND k = $2 AND NOT deleted', [t, String(k)])).rows[0]?.d ?? null;
/**
 * Rules the phone also follows, enforced here so no phone can get round them. Returns the row to store, or a reason to refuse.
 * - "delivered" (deliveries): only for an existing order; a delivery login only for orders assigned to it; who = the logged-in user.
 * - a return linked to an order line: the line must belong to that order, total returned <= delivered qty, credit at the order's rate.
 */
async function checkLinked(c, me, t, k, d) {
  if (me.role === 'ops' && t === 'settings' && k.startsWith('route_user:')) { // 1.46.50: a route's rider must be a delivery login that is switched on
    let w = null; try { w = JSON.parse(d.v); } catch { /* not a person */ }
    const u = Number.isSafeInteger(w?.id) ? (await c.query("SELECT id, name FROM desk_users WHERE id = $1 AND role = 'delivery' AND active", [w.id])).rows[0] : null;
    return u ? { k, v: JSON.stringify({ id: u.id, name: u.name }) } : 'Choose a delivery login for this route.';
  }
  if (me.role === 'ops' && t === 'edits') {
    if (d.what !== 'order' || String(d.id) !== k || !Number.isSafeInteger(d.id) || !Number.isSafeInteger(d.ref))
      return 'Ops can only record an order edit.';
    const o = await live(c, 'orders', d.ref);
    if (!o) return 'Order not found.';
    let before, after;
    try { before = JSON.parse(d.before); after = JSON.parse(d.after); } catch { return 'Invalid order edit.'; }
    if (before?.at !== o.created_at || after?.at !== o.created_at || !Array.isArray(before.lines) || !Array.isArray(after.lines))
      return 'An Ops edit must keep the order date.';
    return { id: d.id, at: Date.now(), what: 'order', ref: d.ref, before: d.before, after: d.after, by_name: me.name };
  }
  if ((me.role === 'delivery' || me.role === 'stock') && t === 'transfers') {
    if ((await live(c, 'settings', `cash_handover:${me.id}`))?.v !== '1') return 'Cash handovers are not enabled for your login.';
    const to = typeof d.to_acct === 'string' ? d.to_acct.trim() : '';
    if (d.from_acct !== me.name || !to || to === me.name) return 'Pick who gets the cash from your own collections.';
    const since = Date.parse('2026-12-07T00:00:00+05:30'), cents = Math.round(d.amount * 100);
    if (String(d.id) !== k || !Number.isSafeInteger(d.id) || d.id <= 0 || !Number.isSafeInteger(d.at) || d.at < since || d.at > Date.now() + 60_000
        || typeof d.amount !== 'number' || !Number.isSafeInteger(cents) || cents <= 0) return 'This cash entry has an invalid amount or date.';
    if (d.kind === 'handover') {
      const { rowCount } = await c.query('SELECT 1 FROM desk_users WHERE name = $1 AND id <> $2 AND active AND deleted_at IS NULL', [to, me.id]);
      if (!rowCount) return 'Choose an active user to receive the cash.';
    } else if (d.kind !== 'deposit' || !['BOI', 'Central Bank'].includes(to) || !/^(Cash deposit|Bank transfer)( · |$)/.test(d.note ?? '')) {
      return 'Choose a cash deposit or UPI transfer to BOI or Central Bank.';
    }
    // money counted from a fresh date (settings cash_start, same rule as cashStart in src/db.ts): what the person held then + entries since
    let from = since, held = 0;
    try { const x = JSON.parse((await live(c, 'settings', 'cash_start'))?.v ?? 'null'), at = x ? Date.parse(`${x.k}T00:00:00+05:30`) : NaN; if (d.at >= at) { from = at; held = Number(x.open?.[me.name]) || 0; } } catch { /* not set */ }
    const { rows: [balance] } = await c.query(`
      SELECT
        COALESCE(SUM((d->>'amount')::numeric) FILTER (WHERE t='payments' AND (CASE WHEN lower(d->>'mode') LIKE '%cash%' THEN d->>'by_name' ELSE d->>'upi_to' END)=$1), 0)
        + COALESCE(SUM((d->>'amount')::numeric) FILTER (WHERE t='transfers' AND d->>'kind' IN ('handover','person') AND d->>'to_acct'=$1), 0)
        - COALESCE(SUM((d->>'amount')::numeric) FILTER (WHERE t='transfers' AND d->>'from_acct'=$1), 0) AS amount
      FROM desk_rows WHERE NOT deleted AND (
        t='payments' AND (lower(d->>'mode') LIKE '%cash%' OR d->>'mode' = 'UPI' AND d->>'upi_to' = $1) AND (d->>'created_at')::bigint BETWEEN $2 AND $3
        OR t='transfers' AND d->>'kind' IN ('handover','deposit','person') AND (d->>'at')::bigint BETWEEN $2 AND $3
      )`, [me.name, from, d.at]);
    if (cents > Math.round((Number(balance.amount) + held) * 100)) return 'The amount exceeds your recorded cash in hand.';
    return { id: d.id, at: d.at, amount: cents / 100, to_acct: to, note: String(d.note ?? '').slice(0, 250), by_name: me.name, from_acct: me.name, kind: d.kind };
  }
  if (me.role === 'stock') {
    if (t === 'purchases') {
      const existing = await live(c, t, k);
      if (existing) return same(existing) === same(d) ? existing : 'A stock login cannot change a received bill.';
      return typeof d.bill_no === 'string' && d.bill_no.trim() && Number.isFinite(d.units) && d.units > 0 && Number.isFinite(d.total) && d.total >= 0
        ? d : 'A receipt needs a bill number, a total and positive quantities.';
    }
    // load given to a rider (1.38.1) and what came back on the van (1.40.0): only "given|back <date> <rider id>" rows, never a day close
    // "gcmmf <date> 0" = packets GCMMF sent extra or short (1.46.44); "short <date> 0" = the day's shortage and excess per person (1.46.51)
    // "part <date> <bill id>" = the packets of a bill another rider gave (1.46.57)
    if (t === 'days') return /^(?:(given|back|part) \d{4}-\d{2}-\d{2} \d+|(gcmmf|short) \d{4}-\d{2}-\d{2} 0)$/.test(String(k)) && d.k === k ? d : 'The stock point login can only save the load given to a rider and what came back.';
    // the stock point login counts the shelf: count rows only; a product row it sends (its phone's stock cache) changes nothing
    // leaked packets: sent to GCMMF / destroyed / found change no stock (qty 0); good packets GCMMF gives back for them (1.37.2) are stock in
    if (t === 'stock_moves') {
      const existing = await live(c, t, k);
      if (existing?.kind === 'recv') return same(existing) === same(d) ? existing : 'A stock login cannot change a receipt movement.';
      if (d.kind === 'recv' && me.can_receive_bills) {
        return !existing && Number.isFinite(d.qty) && d.qty > 0 && await live(c, 'products', d.product_id)
          ? { ...d, counted: null, extra: Number.isFinite(d.extra) ? d.extra : null, reason: d.reason === 'Other supplier receipt' ? d.reason : '' } : 'A receipt movement needs a product and a positive quantity.';
      }
      if (d.kind === 'count' || d.kind === 'mcount') return d;
      if (d.kind !== 'leak') return 'The stock point login can only save shelf counts and leaked packets.';
      if (d.reason === 'Received from GCMMF') {
        const q = Number(d.qty);
        return q > 0 && q <= 100000 ? { ...d, counted: 0 } : 'Packets received from GCMMF must be more than 0.';
      }
      return { ...d, qty: 0 };
    }
    // 26-Dec-2026: the app no longer makes these (the stock point is wholesale); still taken from a phone not updated yet, so its sale is not lost
    // a retail customer named at the counter (1.43.5, client 10-Dec-2026: "retail customer names for sale in the retail shop so that dues
    // for a specific person can be added"): only a NEW customer of the stock point (no route, no credit limit, no location)
    if (t === 'retailers') {
      if (await live(c, t, k)) return 'The stock point login cannot change an existing shop or customer.';
      return { ...d, route: '', credit_limit: 0, lat: null, lng: null, loc_acc: null, loc_at: null, loc_by: '', opening_due: 0 };
    }
    // 1.46.29 ("give for Deepika also for assigning Satish"): a new order somebody takes to the shop, and today's open van bills moved to
    // somebody else. Only who delivers can change on an existing bill; a new order's lines are at the shop's rate.
    if (t === 'requests') {
      if (await live(c, t, k)) return 'The stock point login cannot change an existing order.';
      return String(d.k).startsWith(`${istDay(Date.now())}#`) && /^\d{4}-\d{2}-\d{2}#\d+$/.test(d.k) && k === `${d.k}:${d.retailer_id}:${d.product_id}` && Number(d.qty) > 0
        && await live(c, 'retailers', d.retailer_id) && await live(c, 'products', d.product_id) ? { ...d, by_name: me.name } : 'The stock point login can only add a new order for today.';
    }
    if (t === 'orders' && Number(d.counter) !== 1) {
      const cur = await live(c, t, k);
      if (cur && same(cur) === same(d)) return cur;
      if (istDay(cur ? cur.created_at : d.created_at) !== istDay(Date.now())) return 'The stock point login can only give out today\'s orders.';
      const to = (await c.query("SELECT id, name FROM desk_users WHERE id = $1 AND active AND deleted_at IS NULL AND role IN ('delivery', 'ops', 'admin')", [Number(d.assigned_to) || 0])).rows[0];
      if (cur) {
        if (Number(cur.counter) === 1 || ['retailer_id', 'total', 'note', 'created_at'].some((f) => cur[f] !== d[f])) return 'The stock point login can only change who delivers a bill.';
        if ((await c.query("SELECT 1 FROM desk_rows WHERE t = 'deliveries' AND NOT deleted AND d->>'order_id' = $1", [k])).rowCount) return 'This order is already delivered.';
        return to ? { ...cur, assigned_to: to.id, assigned_name: to.name } : 'Choose who delivers.';
      }
      if (!/^New order(: |$)/.test(String(d.note))) return 'The stock point login can only make stock point (counter) sales and new orders to deliver.';
      if (!(await live(c, 'retailers', d.retailer_id))) return 'Shop not found.';
      if (!Number(d.assigned_to)) return { ...d, assigned_to: 0, assigned_name: '', by_name: me.name }; // the rider is chosen when it is loaded (1.46.31)
      return to ? { ...d, assigned_to: to.id, assigned_name: to.name, by_name: me.name } : 'Choose who delivers.';
    }
    if (t === 'order_items' && !(await live(c, t, k))) {
      const o = (await c.query("SELECT d, by_user FROM desk_rows WHERE t = 'orders' AND k = $1 AND NOT deleted", [String(d.order_id)])).rows[0];
      if (o && Number(o.d.counter) !== 1) {
        if (o.by_user !== me.id || !/^New order(: |$)/.test(String(o.d.note))) return 'Bill not found.';
        const rate = await live(c, 'rates', `${o.d.retailer_id}:${d.product_id}`), p = await live(c, 'products', d.product_id);
        if (!p || !(Math.abs(Number(d.price) - Number(rate ? rate.price : p.price)) < 0.005)) return 'The rate must be the shop\'s rate.';
        return Number(d.qty) > 0 ? d : 'Quantity must be more than 0.';
      }
    }
    // sale at the stock point (1.26.2): new counter bills, their lines and the money received; never changing an existing one
    if (t === 'orders' || t === 'order_items' || t === 'payments') {
      if (await live(c, t, k)) return 'The stock point login cannot change an existing bill or payment.';
      if (t === 'orders') return Number(d.counter) === 1 ? { ...d, assigned_to: 0 } : 'The stock point login can only make stock point (counter) sales.';
      if (t === 'order_items') { const o = await live(c, 'orders', d.order_id); return o && Number(o.counter) === 1 ? d : 'Bill not found.'; }
      return Number(d.amount) > 0 ? { ...d, mode: String(d.mode || 'Cash'), note: String(d.note ?? '') } : 'Amount must be more than 0.';
    }
    const p = await live(c, 'products', k);
    if (!me.can_receive_bills) {
      if (!p) return 'The stock point login cannot add products.';
      return { ...p, updated_at: d.updated_at ?? p.updated_at };
    }
    const cost = Number(d.cost);
    if (!Number.isFinite(cost) || cost < 0) return 'Product cost must be non-negative.';
    const received = { name: d.name, code: d.code, cost, hsn: d.hsn, gst: d.gst, updated_at: d.updated_at };
    return p ? { ...p, ...Object.fromEntries(Object.entries(received).filter(([, value]) => value !== undefined)) }
      : { ...d, stock: 0, price: cost, mrp: cost };

  }
  // extra sold from the van (1.38.2): a delivery login makes only NEW bills on itself, "Extra from van", at the shop's rate
  if (me.role === 'delivery' && (t === 'orders' || t === 'order_items')) {
    if (await live(c, t, k)) return 'A delivery login cannot change an existing bill.';
    if (t === 'orders') {
      if (d.note !== 'Extra from van' || Number(d.counter) !== 0) return 'A delivery login can only bill extra from its van.';
      if (!(await live(c, 'retailers', d.retailer_id))) return 'Shop not found.';
      return { ...d, assigned_to: me.id };
    }
    const o = await live(c, 'orders', d.order_id);
    if (!o || o.note !== 'Extra from van' || Number(o.assigned_to) !== me.id) return 'Bill not found.';
    const rate = await live(c, 'rates', `${o.retailer_id}:${d.product_id}`), p = await live(c, 'products', d.product_id);
    const want = rate ? Number(rate.price) : p ? Number(p.price) : NaN;
    if (!p || !(Math.abs(Number(d.price) - want) < 0.005)) return 'The rate must be the shop\'s rate.';
    return Number(d.qty) > 0 ? d : 'Quantity must be more than 0.';
  }
  // a delivery login adds payments; it changes a saved one only when the admin allowed it, and only how it was paid (1.46.42)
  if (me.role === 'delivery' && t === 'payments') {
    const cur = await live(c, t, k);
    if (!cur) return d;
    const mode = d.mode ?? cur.mode, to = mode === 'UPI' ? d.upi_to ?? cur.upi_to ?? '' : '';
    if (Number(d.amount) !== Number(cur.amount) || String(d.retailer_id) !== String(cur.retailer_id) || Number(d.created_at) !== Number(cur.created_at)) return 'A delivery login cannot change a saved payment.';
    if (mode === cur.mode && to === (cur.upi_to ?? '')) return cur; // the same payment sent again
    if ((await live(c, 'settings', `mark_old:${me.id}`))?.v !== '1' || !['Cash', 'UPI'].includes(mode) || !['Cash', 'UPI'].includes(cur.mode)) return 'Your login cannot change how a payment was made.';
    if (cur.mode === 'Cash' ? cur.by_name === me.name : cur.upi_to === me.name) return 'This money is counted with you. Ask ops or admin to change it.';
    return { ...cur, mode, upi_to: to };
  }
  if (me.role === 'delivery' && t === 'days') {
    // load received (1.37.6): a delivery login writes only its own load check
    return new RegExp(`^load \\d{4}-\\d{2}-\\d{2} ${me.id}$`).test(String(k)) && d.k === k ? { ...d, by_name: String(d.by_name ?? '').slice(0, 60) } : 'A delivery login can only confirm its own load.';
  }
  if (t === 'deliveries') {
    const o = await live(c, 'orders', d.order_id);
    if (!o) return 'Order not found.';
    if (me.role === 'delivery' && Number(o.assigned_to) !== me.id) return 'This order is not assigned to you.';
    return { ...d, user_id: me.id };
  }
  if (t === 'returns' && d.item_id != null) {
    const it = await live(c, 'order_items', d.item_id);
    if (!it || String(it.order_id) !== String(d.order_id)) return 'That order line does not exist.';
    const qty = Number(d.qty);
    const others = Number((await c.query(`SELECT COALESCE(SUM((d->>'qty')::numeric), 0) s FROM desk_rows
      WHERE t = 'returns' AND NOT deleted AND d->>'item_id' = $1 AND k <> $2`, [String(d.item_id), k])).rows[0].s);
    if (!(qty > 0) || others + qty > Number(it.qty) + 1e-9) return `Only ${Math.max(0, Number(it.qty) - others)} of ${it.name} can come back from this order.`;
    return { ...d, price: it.price, product_id: it.product_id, name: it.name, unit: it.unit, ...(it.cost != null ? { cost: it.cost } : {}) }; // landing price of that sale
  }
  return d;
}

/** `v` = the phone's schema version. Phones before 1.5.0 (no v) do not know the deliveries table: their sync would stop on it. */
export async function pull(pool, since, limit = 500, v = 0) {
  const n = Math.max(0, Number(since) || 0), lim = Math.min(1000, Math.max(1, Number(limit) || 500));
  const hidden = Object.entries(MIN_V).filter(([, min]) => !(Number(v) >= min)).map(([t]) => t);
  const { rows } = await pool.query(`SELECT t, k, d, ts, deleted, seq FROM desk_rows WHERE seq > $1 AND NOT (t = ANY($3::text[])) ORDER BY seq LIMIT $2`,
    [n, lim, hidden]);
  return { rows: rows.map(rowOut), seq: rows.length ? Number(rows[rows.length - 1].seq) : n, more: rows.length === lim };
}
