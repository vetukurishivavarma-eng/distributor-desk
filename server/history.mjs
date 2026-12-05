// Stock history of one product: every entry that moved its stock (GCMMF receipts, shelf counts, bills, returns, corrections), in time
// order, with who entered it and the stock after it. Plus every change ever sent for its stock entries (desk_history, from 5-Dec-2026):
// an entry edited or deleted later shows what it was, what it became and who changed it.
const DAY = 24 * 3600e3, IST = 5.5 * 3600e3;
const n = (v) => Number(v) || 0;

export async function stockHistory(pool, productKey, days = 7) {
  const k = String(productKey);
  const p = (await pool.query("SELECT d FROM desk_rows WHERE t = 'products' AND k = $1", [k])).rows[0]?.d;
  if (!p) throw Object.assign(new Error('Product not found.'), { status: 404 });
  const users = new Map((await pool.query('SELECT id, name FROM desk_users')).rows.map((u) => [u.id, u.name]));
  const who = (id) => (id == null ? '' : users.get(id) ?? `login ${id}`);
  // who FIRST saved each row (the row keeps only its last writer: an automatic fix on another phone would hide the person)
  const first = new Map((await pool.query(`SELECT DISTINCT ON (k) k, by_user FROM desk_history WHERE t = 'stock_moves' AND new_d->>'product_id' = $1
    ORDER BY k, id`, [k])).rows.map((r) => [r.k, r.by_user]));
  const ev = [];
  for (const r of (await pool.query(`SELECT k, d, by_user FROM desk_rows WHERE t = 'stock_moves' AND NOT deleted AND d->>'product_id' = $1`, [k])).rows) {
    const d = r.d, kind = d.kind;
    ev.push({ at: n(d.created_at), saved_at: d.saved_at ?? null, type: kind, qty: n(d.qty), counted: d.counted ?? null, reason: d.reason ?? '',
      by: who(first.get(r.k) ?? r.by_user), last_by: who(r.by_user), id: r.k });
  }
  for (const r of (await pool.query(`SELECT i.d i, o.d o, rt.d r FROM desk_rows i JOIN desk_rows o ON o.t = 'orders' AND o.k = i.d->>'order_id' AND NOT o.deleted
      LEFT JOIN desk_rows rt ON rt.t = 'retailers' AND rt.k = o.d->>'retailer_id'
      WHERE i.t = 'order_items' AND NOT i.deleted AND i.d->>'product_id' = $1`, [k])).rows)
    ev.push({ at: n(r.o.created_at), type: 'bill', qty: -n(r.i.qty), by: r.o.by_name || '', shop: r.r?.name ?? '', id: String(r.o.id) });
  for (const r of (await pool.query(`SELECT d FROM desk_rows WHERE t = 'returns' AND NOT deleted AND d->>'product_id' = $1`, [k])).rows) {
    const d = r.d, q = d.retailer_id == null ? -n(d.qty) : d.restock ? n(d.qty) : 0;
    ev.push({ at: n(d.created_at), type: d.retailer_id == null ? 'damage' : 'return', qty: q, by: '', id: String(d.id) });
  }
  // the same rule as the phones (src/schema.ts deriveCounts): a count IS the stock; a GCMMF bill entered after that product's morning
  // check of the same day belongs before it (the check verified it)
  const dayOf = (t) => Math.floor((t + IST) / DAY);
  const firstM = new Map();
  for (const e of ev) if (e.type === 'mcount' && e.counted != null) { const key = dayOf(e.at); if (!(firstM.get(key) <= e.at)) firstM.set(key, e.at); }
  for (const e of ev) {
    e.ord = 1;
    const m = e.type === 'recv' ? firstM.get(dayOf(e.at)) : null;
    if (m != null && e.at >= m) { e.entered_at = e.at; e.at = m; e.ord = 0; e.note = 'GCMMF bill entered after the morning check: checked in that count, adds nothing'; }
  }
  ev.sort((a, b) => a.at - b.at || a.ord - b.ord || (Number(a.id) || 0) - (Number(b.id) || 0));
  let stock = 0;
  for (const e of ev) {
    if ((e.type === 'count' || e.type === 'mcount') && e.counted != null) { e.qty = Math.round((Number(e.counted) - stock) * 1000) / 1000; stock = Number(e.counted); }
    else stock = Math.round((stock + e.qty) * 1000) / 1000;
    e.after = stock; delete e.ord;
  }
  const from = Date.now() - days * DAY;
  const opening = ev.filter((e) => e.at < from).at(-1)?.after ?? 0;
  const changes = (await pool.query(`SELECT h.at, h.k, h.by_user, h.old_d, h.new_d FROM desk_history h WHERE h.t = 'stock_moves'
      AND (h.new_d->>'product_id' = $1 OR h.old_d->>'product_id' = $1) AND h.at >= to_timestamp($2 / 1000.0) ORDER BY h.id`, [k, from])).rows
    .map((h) => ({ at: new Date(h.at).getTime(), id: h.k, by: who(h.by_user), action: !h.old_d ? 'added' : !h.new_d ? 'deleted' : 'changed', old: h.old_d, new: h.new_d }));
  return { product: { id: k, name: p.name, unit: p.unit }, stock, from, opening, entries: ev.filter((e) => e.at >= from), changes, tz: IST };
}
