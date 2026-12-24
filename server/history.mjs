// Stock history of one product: every entry that moved its stock (GCMMF receipts, shelf counts, bills, returns, corrections), in time
// order, with who entered it and the stock after it. Plus every change ever sent for its stock entries (desk_history, from 5-Dec-2026):
// an entry edited or deleted later shows what it was, what it became and who changed it.
const DAY = 24 * 3600e3, IST = 5.5 * 3600e3;
const n = (v) => Number(v) || 0, r3 = (v) => Math.round(v * 1000) / 1000;

/**
 * How a morning check's number is made up (24-Dec-2026: "what do you mean by morning figure"): packets on the shelf (last night's stock +
 * received, + corrections - damaged) less the bills already made before the check. Riders who load at the GCMMF godown (`direct`) take
 * nothing from this shelf, so their bills are left out. `other` = what these do not explain (a count changed by hand, a godown load that
 * was not the same as its bills), so shelf - billed + returned + other is always the saved number. `ev` is in time order, `after` filled in.
 */
export function morningParts(ev, i, direct, dayOf) {
  const e = ev[i], day = dayOf(e.at);
  if (e.type !== 'mcount' || e.counted == null || e.received == null) return null;
  let opening = 0, adj = 0, billed = 0, returned = 0;
  for (const x of ev.slice(0, i)) {
    if (dayOf(x.at) < day) opening = x.after;
    else if (x.type === 'bill') { if (!direct.has(x.rider)) billed -= x.qty; }
    else if (x.type === 'return') { if (!direct.has(x.rider)) returned += x.qty; }
    else if (x.type === 'adj' || x.type === 'leak' || x.type === 'damage') adj += x.qty;
  }
  const shelf = r3(opening + e.received + adj), free = n(e.counted);
  return { opening, received: e.received, adj: r3(adj), shelf, billed: r3(billed), returned: r3(returned), other: r3(free - (shelf - billed + returned)), free };
}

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
    ev.push({ at: n(d.created_at), saved_at: d.saved_at ?? null, type: kind, qty: n(d.qty), counted: d.counted ?? null, received: d.received_count == null ? null : n(d.received_count), reason: d.reason ?? '',
      by: who(first.get(r.k) ?? r.by_user), last_by: who(r.by_user), id: r.k });
  }
  for (const r of (await pool.query(`SELECT i.d i, o.d o, rt.d r FROM desk_rows i JOIN desk_rows o ON o.t = 'orders' AND o.k = i.d->>'order_id' AND NOT o.deleted
      LEFT JOIN desk_rows rt ON rt.t = 'retailers' AND rt.k = o.d->>'retailer_id'
      WHERE i.t = 'order_items' AND NOT i.deleted AND i.d->>'product_id' = $1`, [k])).rows)
    ev.push({ at: n(r.o.created_at), type: 'bill', qty: -n(r.i.qty), by: r.o.by_name || '', shop: r.r?.name ?? '', id: String(r.o.id), rider: n(r.o.assigned_to) });
  for (const r of (await pool.query(`SELECT x.d, o.d->>'assigned_to' rider FROM desk_rows x LEFT JOIN desk_rows o ON o.t = 'orders' AND o.k = x.d->>'order_id'
      WHERE x.t = 'returns' AND NOT x.deleted AND x.d->>'product_id' = $1`, [k])).rows) {
    const d = r.d, q = d.retailer_id == null ? -n(d.qty) : d.restock ? n(d.qty) : 0;
    ev.push({ at: n(d.created_at), type: d.retailer_id == null ? 'damage' : 'return', qty: q, by: '', id: String(d.id), rider: n(r.rider) });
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
  const set = (await pool.query("SELECT d->>'v' v FROM desk_rows WHERE t = 'settings' AND k = 'gcmmf_direct' AND NOT deleted")).rows[0]?.v;
  const direct = new Set(String(set ?? '').split(',').map(Number).filter((x) => x > 0));
  ev.forEach((e, i) => { const m = morningParts(ev, i, direct, dayOf); if (m) e.morning = m; });
  for (const e of ev) delete e.rider;
  const from = Date.now() - days * DAY;
  const opening = ev.filter((e) => e.at < from).at(-1)?.after ?? 0;
  const changes = (await pool.query(`SELECT h.at, h.k, h.by_user, h.old_d, h.new_d FROM desk_history h WHERE h.t = 'stock_moves'
      AND (h.new_d->>'product_id' = $1 OR h.old_d->>'product_id' = $1) AND h.at >= to_timestamp($2 / 1000.0) ORDER BY h.id`, [k, from])).rows
    .map((h) => ({ at: new Date(h.at).getTime(), id: h.k, by: who(h.by_user), action: !h.old_d ? 'added' : !h.new_d ? 'deleted' : 'changed', old: h.old_d, new: h.new_d }));
  return { product: { id: k, name: p.name, unit: p.unit }, stock, from, opening, entries: ev.filter((e) => e.at >= from), changes, tz: IST };
}
