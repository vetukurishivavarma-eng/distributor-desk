// Pure logic, no React / no native imports, so scripts/check.ts can run it in Node.

export type Row = Record<string, unknown>;

/** cost = landing price per packet, perCrate = packets in one crate (both optional: only some sheets have them). */
export type ProductIn = { code: string; name: string; category: string; unit: string; price: number; mrp: number; stock: number | null; cost?: number; perCrate?: number; alias?: string };
/** route/routeSeq/usual come from sheets like the client's "Retailers list" (Route, Retailer, Usual order, Pending). */
export type RetailerIn = { code: string; name: string; phone: string; area: string; openingDue: number; route?: string; routeSeq?: number; usual?: string };

const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Header aliases seen on GCMMF / distributor sheets. First alias that matches a column wins.
const PRODUCT_COLS = {
  code: ['materialcode', 'material', 'itemcode', 'productcode', 'sku', 'code', 'matcode'],
  name: ['materialdescription', 'description', 'productname', 'itemname', 'product', 'item', 'name', 'particulars'],
  category: ['category', 'group', 'productgroup', 'brand', 'segment'],
  // before unit/price: "Units per crate" and "Cost per unit" must not be read as the pack or the price
  perCrate: ['unitspercrate', 'unitspercase', 'packspercrate', 'packetspercrate', 'quantitypercrtcar', 'quantitypercrt', 'qtypercrt', 'quantitypercar', 'percrate', 'percase'],
  cost: ['costperunit', 'pricetowd', 'landingprice', 'landingcost', 'landing', 'costprice', 'cost'], // GCMMF list: "Price to WD" = what we pay
  unit: ['pack', 'packsize', '=unit', 'uom', '=size'], // '=' = whole header only ("Margin per unit" is not a pack size)
  price: ['oursalepriceperunit', 'oursaleprice', 'saleprice', 'sellingprice', 'ratetoshops', 'distributorprice', 'dbprice', 'retailerprice', 'rlp', 'netrate', 'billingrate', 'price', '=rate', '=dp'],
  mrp: ['mrp', 'maxretailprice'],
  stock: ['stock', 'qty', 'quantity', 'openingstock', 'closingstock'],
  alias: ['shortname', 'routename', 'shortnameusedonroutelists'], // the client's own short name ("Taaza 500ml")
} as const;

const RETAILER_COLS = {
  code: ['retailercode', 'customercode', 'partycode', 'code'],
  name: ['retailername', 'retailer', 'shopname', 'customername', 'partyname', 'shop', 'customer', 'party', 'name'],
  phone: ['whatsapp', 'whatsappno', 'mobile', 'mobileno', 'phone', 'phoneno', 'contact', 'contactno'],
  area: ['area', 'locality', 'address', 'location'],
  route: ['route', 'routename', 'van', 'vehicle', 'beat'],
  openingDue: ['openingdue', 'opening', 'openingbalance', 'balance', 'due', 'outstanding', 'pending'],
  usual: ['usualorder', 'standingorder', 'dailyorder', 'regularorder'],
} as const;

/** Map our field -> the sheet's actual header key. Exact alias match beats substring match. */
export function mapHeaders<K extends string>(headers: string[], cols: Record<K, readonly string[]>, exactOnly = false): Partial<Record<K, string>> {
  const out: Partial<Record<K, string>> = {};
  const used = new Set<string>();
  const hs = headers.map((h) => ({ h, n: norm(h) }));
  for (const pass of exactOnly ? ['exact'] as const : ['exact', 'contains'] as const) {
    for (const field of Object.keys(cols) as K[]) {
      if (out[field]) continue;
      for (const alias of cols[field]) {
        const exactAlias = alias.startsWith('='), a = exactAlias ? alias.slice(1) : alias;
        if (exactAlias && pass !== 'exact') continue;
        const hit = hs.find(({ h, n }) => !used.has(h) && (pass === 'exact' ? n === a : n.includes(a)));
        if (hit) { out[field] = hit.h; used.add(hit.h); break; }
      }
    }
  }
  return out;
}

export function num(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  const s = String(v ?? '').replace(/[₹,\s]/g, '').replace(/^rs\.?/i, '');
  return s === '' ? NaN : Number(s);
}

const str = (v: unknown) => String(v ?? '').trim();

/** Some price lists have title rows above the real header. Find the first row that looks like a header. */
export function findHeaderRow(grid: unknown[][], cols: Record<string, readonly string[]>, required: string[]): number {
  // Exact header names first: a data cell like "Nooka Raju Shop" contains "shop" and must not pass for the header row.
  for (const exactOnly of [true, false])
    for (let i = 0; i < Math.min(grid.length, 25); i++) {
      const m = mapHeaders(grid[i].map(str), cols, exactOnly) as Record<string, string | undefined>;
      if (required.every((f) => m[f])) return i;
    }
  return -1;
}

export function gridToRows(grid: unknown[][], headerIdx: number): Row[] {
  const headers = grid[headerIdx].map(str);
  return grid.slice(headerIdx + 1).map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i]])));
}

export type Parsed<T> = { items: T[]; skipped: number; error?: string };

/** group 'dairy' = GCMMF packaged dairy price list: every item gets a "Dairy · <kind>" category. Fresh sheets may have section rows
 *  ("MILK", "CURD & BUTTERMILK", "PANEER") that become the category of the rows below them. */
export function parseProducts(grid: unknown[][], group: ProductGroup = 'fresh'): Parsed<ProductIn> {
  const hi = findHeaderRow(grid, PRODUCT_COLS, ['name', 'price']);
  if (hi < 0) return { items: [], skipped: 0, error: 'Could not find a header row with a product name and a price/rate column.' };
  const rows = gridToRows(grid, hi);
  const m = mapHeaders(grid[hi].map(str), PRODUCT_COLS);
  const items: ProductIn[] = [];
  let skipped = 0, section = '';
  for (const r of rows) {
    const name = str(r[m.name!]);
    const price = num(r[m.price!]);
    const filled = Object.values(r).map(str).filter(Boolean);
    if (!name && filled.length === 1 && !Number.isFinite(num(filled[0]))) { section = sectionName(filled[0]); continue; } // "MILK" row
    if (!name || !(price >= 0)) { if (name || str(r[m.price!])) skipped++; continue; }
    // "Taaza 6L (per litre)": priced and counted in litres (said in the name, or in another cell of the row: remarks, short name)
    const perLitre = /\bper\s*lit(re|er)\b/i.test(name) || Object.values(r).some((v) => /\bper\s*lit(re|er)\b/i.test(str(v)));
    const stock = m.stock ? num(r[m.stock]) : NaN;
    items.push({
      code: m.code ? str(r[m.code]) : '',
      name,
      category: m.category && str(r[m.category]) ? str(r[m.category]) : group === 'dairy' ? dairyCategory(name, m.code ? str(r[m.code]) : '')
        : section || categoryOf(name),
      unit: m.unit ? str(r[m.unit]) : perLitre ? '1 L' : packOf(name), // no pack column: "Masti Dahi pouch 450g" -> "450 g"
      price: round2(price),
      mrp: m.mrp && num(r[m.mrp]) >= 0 ? round2(num(r[m.mrp])) : 0,
      stock: Number.isFinite(stock) ? stock : null,
      ...(m.cost && num(r[m.cost]) > 0 ? { cost: round2(num(r[m.cost])) } : {}),
      ...(m.perCrate && num(r[m.perCrate]) > 0 ? { perCrate: Math.round(num(r[m.perCrate])) } : {}),
      ...(m.alias && str(r[m.alias]) ? { alias: str(r[m.alias]) } : {}),
    });
  }
  return { items, skipped };
}

export function parseRetailers(grid: unknown[][]): Parsed<RetailerIn> {
  const hi = findHeaderRow(grid, RETAILER_COLS, ['name']);
  if (hi < 0) return { items: [], skipped: 0, error: 'Could not find a header row with a retailer/shop name column.' };
  const rows = gridToRows(grid, hi);
  const m = mapHeaders(grid[hi].map(str), RETAILER_COLS);
  const items: RetailerIn[] = [];
  let skipped = 0;
  const seq = new Map<string, number>();
  for (const r of rows) {
    const name = str(r[m.name!]);
    if (!name) { if (Object.values(r).some((v) => str(v))) skipped++; continue; }
    if (/^(grand\s*)?totals?$/i.test(name)) continue; // summary line at the bottom
    const due = m.openingDue ? num(r[m.openingDue]) : NaN;
    const route = m.route ? str(r[m.route]).replace(/^not\s*sure$/i, '') : '';
    if (route) seq.set(route, (seq.get(route) ?? 0) + 1); // stop order = order in the sheet, per route
    items.push({
      code: m.code ? str(r[m.code]) : '',
      name,
      phone: m.phone ? normalizePhone(str(r[m.phone])) : '',
      area: m.area ? str(r[m.area]) : '',
      openingDue: Number.isFinite(due) ? round2(due) : 0,
      route, routeSeq: route ? seq.get(route) : 0,
      usual: m.usual ? str(r[m.usual]) : '',
    });
  }
  return { items, skipped };
}

export type Existing = { id: number; code: string; name: string; unit: string; price: number; mrp: number; cost?: number; per_crate?: number; category?: string };
export type PriceChange = { id: number; name: string; code: string; oldPrice: number; newPrice: number; oldMrp: number; newMrp: number; stock: number | null;
  oldCost?: number; newCost?: number; perCrate?: number; newName?: string; newUnit?: string; newCode?: string };
export type PriceDiff = { changed: PriceChange[]; added: ProductIn[]; unchanged: number };

/**
 * Match incoming rows to existing products: by code, else by name + pack, else by name alone when that name is unique
 * (a partial sheet may lack the pack column). Same name in two packs without codes stays two products.
 * Then, for products still unmatched: the sheet's short name ("Taaza 500ml", the name the app used before), else the same pack with all
 * the words of the old name ("Gold 500 ml" -> "Amul Gold 24x500 ml Pouch"), one to one only. Such a match - and any code match - takes
 * the sheet's name (as on the GCMMF bill), pack and code, so the old product keeps its history instead of a duplicate being added.
 */
export function diffProducts(existing: Existing[], incoming: ProductIn[]): PriceDiff {
  const byCode = new Map<string, Existing>();
  const byNameUnit = new Map<string, Existing>();
  const byName = new Map<string, Existing[]>();
  // client 8-Dec-2026: "paneer in milk and curd is different to dairy": a packaged dairy row never matches a milk & curd product (or the
  // other way round), even with the same GCMMF code or name; it becomes its own product
  const sameGroup = (p: ProductIn, e: Existing) => e.category == null || !p.category || groupOf(p.category) === groupOf(e.category);
  for (const e of existing) {
    for (const c of codesOf(e.code)) byCode.set(norm(c), e);
    byNameUnit.set(norm(e.name) + '|' + norm(e.unit), e);
    byName.set(norm(e.name), [...(byName.get(norm(e.name)) ?? []), e]);
  }
  const pairs: [ProductIn, Existing, boolean][] = []; // incoming, existing, take the sheet's name/pack/code
  const left: ProductIn[] = [];
  const seen = new Set<string>(), used = new Set<number>();
  for (const p of incoming) {
    const k = p.code ? 'c:' + norm(p.code) : 'n:' + norm(p.name) + '|' + norm(p.unit);
    if (seen.has(k)) continue; // duplicate row in the sheet: first one wins
    seen.add(k);
    const sameName = byName.get(norm(p.name)) ?? [];
    const byC = p.code ? byCode.get(norm(p.code)) : undefined;
    const e0 = byC || byNameUnit.get(norm(p.name) + '|' + norm(p.unit))
      || (sameName.length === 1 && (!p.unit || !sameName[0].unit) ? sameName[0] : undefined);
    const e = e0 && sameGroup(p, e0) ? e0 : undefined;
    if (!e) { left.push(p); continue; }
    if (used.has(e.id)) continue;
    used.add(e.id); pairs.push([p, e, !!byC]);
  }
  // codes the sheet brings: an old product with another of these codes is not "the same" as an unmatched row
  const codes = new Set(incoming.map((p) => norm(p.code)).filter(Boolean));
  const free = () => existing.filter((e) => !used.has(e.id) && !codesOf(e.code).some((c) => codes.has(norm(c))));
  const added: ProductIn[] = [];
  const guess = new Map<ProductIn, Existing>();
  for (const p of left) { // short name column = the old name
    const hit = p.alias ? free().filter((e) => norm(e.name) === norm(p.alias!) && sameGroup(p, e)) : [];
    if (hit.length === 1) { used.add(hit[0].id); guess.set(p, hit[0]); }
  }
  const rest = left.filter((p) => !guess.has(p)).map((p, i) => ({ id: i, name: p.name, unit: p.unit, p }));
  const want = new Map<number, Existing[]>(); // incoming index -> old products whose words + pack point at it
  for (const e of free()) {
    const m = matchOrderItem(e.name + (sizeKey(e.name) ? '' : ' ' + e.unit), rest);
    if (m && sameGroup(m.p, e)) want.set(m.id, [...(want.get(m.id) ?? []), e]);
  }
  for (const r of rest) {
    const es = want.get(r.id) ?? [];
    if (es.length === 1 && !used.has(es[0].id)) { used.add(es[0].id); guess.set(r.p, es[0]); }
  }
  for (const p of left) { const e = guess.get(p); if (e) pairs.push([p, e, true]); else added.push(p); }

  const changed: PriceChange[] = [];
  let unchanged = 0;
  for (const [p0, e, take] of pairs.sort((x, y) => incoming.indexOf(x[0]) - incoming.indexOf(y[0]))) {
    // a price list "per litre" for an item the app keeps in packs of N litres (Taaza 2x6 L: packets of 6 L, client 6-Dec-2026):
    // the sheet's per-litre figures x N, and the pack stays
    const lit = (u: string) => { const m = String(u ?? '').trim().match(/^(\d+(?:\.\d+)?)\s*l$/i); return m ? +m[1] : 0; };
    const k = norm(p0.unit) === norm('1 L') && lit(e.unit) > 1 ? lit(e.unit) : 1;
    const p = k === 1 ? p0 : { ...p0, unit: e.unit, price: round2(p0.price * k), mrp: round2((p0.mrp || 0) * k), ...(p0.cost != null ? { cost: round2(p0.cost * k) } : {}),
      ...(p0.perCrate ? { perCrate: Math.max(1, Math.round(p0.perCrate / k)) } : {}) };
    const newMrp = p.mrp || e.mrp;
    const newCost = p.cost ?? e.cost ?? 0, perCrate = p.perCrate ?? e.per_crate ?? 0;
    const newName = take && p.name.trim() && p.name.trim() !== e.name ? p.name.trim() : undefined;
    const newUnit = take && p.unit && norm(p.unit) !== norm(e.unit) ? p.unit : undefined;
    const newCode = take && p.code && !hasCode(e, p.code) ? p.code : undefined;
    if (e.price !== p.price || e.mrp !== newMrp || newCost !== (e.cost ?? 0) || perCrate !== (e.per_crate ?? 0) || newName || newUnit || newCode) {
      changed.push({ id: e.id, name: e.name, code: e.code, oldPrice: e.price, newPrice: p.price, oldMrp: e.mrp, newMrp, stock: p.stock,
        oldCost: e.cost ?? 0, newCost, perCrate, ...(newName ? { newName } : {}), ...(newUnit ? { newUnit } : {}), ...(newCode ? { newCode } : {}) });
    } else unchanged++;
  }
  return { changed, added, unchanged };
}

export const round2 = (n: number) => Math.round(n * 100) / 100;

/** Returns/damages credited to the shop count like payments. */
export function due(openingDue: number, ordersTotal: number, paymentsTotal: number, returnsTotal = 0) {
  return round2(openingDue + ordersTotal - paymentsTotal - returnsTotal);
}

/** How far over the shop's credit limit this order would take its dues (0 = fine, or no limit set). */
export function creditOver(due: number, orderTotal: number, limit: number) {
  return limit > 0 && due + orderTotal > limit ? round2(due + orderTotal - limit) : 0;
}

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const EVERY_DAY = 127;
/** Route days are a bitmask: bit 0 = Sunday ... bit 6 = Saturday. */
export const onDay = (mask: number, t: number) => (mask & (1 << new Date(t).getDay())) !== 0;
export const daysText = (mask: number) => mask === EVERY_DAY ? 'Every day' : mask ? WEEKDAYS.filter((_, i) => mask & (1 << i)).join(' ') : 'No fixed day';

/** Shops to visit on `route` on the day of `t`, in visit order (shops without a stop number go last, by name). */
export function routeToday<T extends { route: string; route_days: number; route_seq: number; name: string }>(rs: T[], route: string, t: number) {
  const seq = (r: T) => r.route_seq > 0 ? r.route_seq : Infinity;
  return rs.filter((r) => r.route === route && onDay(r.route_days, t)).sort((a, b) => seq(a) - seq(b) || a.name.localeCompare(b.name));
}

/** Saved quantities (standing order / last order) -> order lines for products that still exist. */
export function linesFrom<P extends { id: number }>(saved: { product_id: number | null; qty: number }[], products: P[]) {
  const m = new Map(products.map((p) => [p.id, p]));
  return saved.filter((x) => x.qty > 0 && x.product_id != null && m.has(x.product_id)).map((x) => ({ product: m.get(x.product_id!)!, qty: x.qty }));
}

export const DAY = 86400000;
/** Local midnight of the day containing t. */
export const dayStart = (t: number) => new Date(t).setHours(0, 0, 0, 0);

/** Stock movements for one product over a time range. ret = good returns back into stock, dmg = godown damage. */
/** cnt = shelf count difference: what was found on the shelf minus what the app expected (negative = short). */
/** mcnt = morning stock check difference (physical - opening in the app), counted at the very start of the day. */
export type StockMoves = { recv: number; adj: number; ret: number; out: number; dmg: number; cnt: number; mcnt: number };
export const noMoves = (): StockMoves => ({ recv: 0, adj: 0, ret: 0, out: 0, dmg: 0, cnt: 0, mcnt: 0 });
const net = (m: StockMoves) => m.recv + m.adj + m.ret - m.out - m.dmg + m.cnt + m.mcnt;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
/** One day's stock line, worked back from today's stock: closing = now - all moves after that day, opening = closing - the day's moves. */
export function stockDay(stockNow: number, day: StockMoves, after: StockMoves) {
  const closing = r3(stockNow - net(after));
  return { ...day, opening: r3(closing - net(day)), closing };
}

/** Indian mobile -> 91XXXXXXXXXX (what wa.me wants). Returns '' if it isn't a usable number. */
export function normalizePhone(raw: string): string {
  let d = String(raw).replace(/\.0+$/, '').replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 10) d = '91' + d;
  return /^91[6-9]\d{9}$/.test(d) ? d : '';
}

/** Route (delivery) logins never see amounts (client 5-Dec-2026: "only ops and admin"): every amount the app shows goes through inr. */
// 1.46.4: a delivery login with a collection round (e.g. Satish) collects money, so it sees amounts: `h` can be a check, asked at most
// every 2 s (inr runs for every amount on a screen)
let moneyHidden: boolean | (() => boolean) = false, cache = { at: 0, v: false };
export const setMoneyHidden = (h: boolean | (() => boolean)) => { moneyHidden = h; cache = { at: 0, v: false }; };
export const isMoneyHidden = () => {
  if (typeof moneyHidden !== 'function') return moneyHidden;
  const now = Date.now(); if (now - cache.at > 2000) cache = { at: now, v: moneyHidden() };
  return cache.v;
};
export const inr = (n: number) => isMoneyHidden() ? '₹ —' :
  '₹' + (Math.round(n * 100) / 100).toLocaleString('en-IN', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });

export type Line = { name: string; unit: string; qty: number; price: number };

export function orderText(shop: string, biz: string, orderNo: number, date: string, lines: Line[], balance: number) {
  const total = round2(lines.reduce((s, l) => s + l.qty * l.price, 0));
  return [
    `*${biz}*`,
    `Order #${orderNo} · ${date}`,
    `Dear ${shop},`,
    '',
    ...lines.map((l) => `• ${l.name}${packTag(l) ? ' (' + packTag(l) + ')' : ''} × ${l.qty} = ${inr(l.qty * l.price)}`),
    '',
    `*Order total: ${inr(total)}*`,
    `Total balance due: ${inr(balance)}`,
    '',
    'Thank you!',
  ].join('\n');
}

export function reminderText(shop: string, biz: string, balance: number, lastPayment?: { amount: number; date: string }, vpa?: string) {
  return [
    `Dear ${shop},`,
    '',
    `This is a gentle reminder from *${biz}*.`,
    `Your outstanding balance is *${inr(balance)}*.`,
    lastPayment ? `Last payment received: ${inr(lastPayment.amount)} on ${lastPayment.date}.` : '',
    '',
    vpa ? `Pay by UPI (GPay / PhonePe / Paytm) to *${vpa}*` : '',
    vpa ? upiLink(vpa, biz, balance, `Dues ${shop}`) : '',
    '',
    'Kindly arrange the payment at the earliest. Thank you!',
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
}

/** UPI ID like name@okhdfcbank / 9876543210@ybl. */
export const isVpa = (v: string) => /^[\w.-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,63}$/.test(v);
/** NPCI deep link: opens any UPI app with payee, amount and note filled in. Amount left out when nothing is due. */
export function upiLink(vpa: string, payee: string, amount: number, note: string) {
  const q: [string, string][] = [['pa', vpa], ['pn', payee]];
  if (amount > 0) q.push(['am', amount.toFixed(2)]);
  q.push(['cu', 'INR'], ['tn', note.slice(0, 50)]);
  return 'upi://pay?' + q.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
}

export const AGE_BUCKETS = ['0-7 days', '8-15', '16-30', '30+'] as const;
/**
 * Unpaid amount by age: payments/returns (credits) clear the opening balance first, then orders oldest first (FIFO).
 * Unpaid opening balance has no date, so it counts as 30+.
 */
export function ageBuckets(orders: { total: number; at: number }[], openingDue: number, credits: number, now: number) {
  const b = [0, 0, 0, 0];
  let left = credits + Math.max(-openingDue, 0);
  for (const o of [{ total: Math.max(openingDue, 0), at: -Infinity }, ...[...orders].sort((x, y) => x.at - y.at)]) {
    const unpaid = o.total - Math.min(Math.max(left, 0), o.total);
    left -= o.total - unpaid;
    if (unpaid <= 0) continue;
    const days = (now - o.at) / DAY;
    b[days < 8 ? 0 : days < 16 ? 1 : days < 31 ? 2 : 3] += unpaid;
  }
  return b.map(round2);
}

export function waLink(phone: string, text: string) {
  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
}

/** Days since the oldest unpaid order (FIFO allocation of payments). Used for "overdue" badges. */
export function ageingDays(orders: { total: number; at: number }[], openingDue: number, paid: number, now: number): number {
  let left = paid - openingDue;
  if (left < 0) return openingDue > 0 ? Infinity : 0; // opening balance itself still unpaid
  for (const o of [...orders].sort((a, b) => a.at - b.at)) {
    if (left >= o.total) { left -= o.total; continue; }
    return Math.floor((now - o.at) / 86400000);
  }
  return 0;
}

/** Why this item can't be hard-deleted (null = no history, safe to delete). Financial history is never destroyed. */
export function deleteBlock(kind: 'product' | 'retailer', h: { orders: number; payments?: number; openingDue?: number; other?: number }): string | null {
  if (kind === 'product') return h.orders ? `It is on ${h.orders} past order${h.orders > 1 ? 's' : ''}. Cancel those orders first, or keep it and set stock to 0.` : null;
  const why = [h.orders && `${h.orders} order${h.orders > 1 ? 's' : ''}`, h.payments && `${h.payments} payment${h.payments > 1 ? 's' : ''}`, h.openingDue && 'an opening due', h.other && 'returns or crate entries'].filter(Boolean);
  return why.length ? `This shop has ${why.join(', ')}. Only a shop with no history can be deleted (cancel/delete those first, set opening due to 0).` : null;
}

export const isPin = (p: string) => /^\d{4,8}$/.test(p);

/** SHA-256 hex of an ASCII string (PIN + hex salt). Pure JS so it runs in Hermes and in Node checks without a native module. */
export function sha256(msg: string): string {
  const K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const bytes = [...msg].map((c) => c.charCodeAt(0) & 0xff);
  const bits = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 7; i >= 0; i--) bytes.push(i > 3 ? 0 : (bits >>> (i * 8)) & 0xff);
  const rot = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  const w = new Array<number>(64);
  for (let o = 0; o < bytes.length; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = (bytes[o + i * 4] << 24) | (bytes[o + i * 4 + 1] << 16) | (bytes[o + i * 4 + 2] << 8) | bytes[o + i * 4 + 3];
    for (let i = 16; i < 64; i++) {
      const s0 = rot(w[i - 15], 7) ^ rot(w[i - 15], 18) ^ (w[i - 15] >>> 3), s1 = rot(w[i - 2], 17) ^ rot(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, h].forEach((v, i) => { H[i] = (H[i] + v) | 0; });
  }
  return H.map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('');
}

/** Collections split the way the cash box is counted: Cash, UPI, everything else (cheque / bank). */
export function splitModes(rows: { mode: string; t: number }[]) {
  const sum = (f: (m: string) => boolean) => round2(rows.filter((r) => f(r.mode)).reduce((a, r) => a + r.t, 0));
  const cash = sum((m) => m === 'Cash'), upi = sum((m) => m === 'UPI'), other = sum((m) => m !== 'Cash' && m !== 'UPI');
  return { cash, upi, other, total: round2(cash + upi + other) };
}

export type DayBook = { orders: number; sales: number; modes: { mode: string; t: number }[]; returns: number; damaged: number; crates: { given: number; taken: number } };
export function dayBookText(biz: string, date: string, d: DayBook) {
  const m = splitModes(d.modes);
  return [
    `*${biz}* · Day book ${date}`,
    '',
    `Orders: ${d.orders} · Sales *${inr(d.sales)}*`,
    d.returns ? `Returns credited: ${inr(d.returns)}` : null,
    d.damaged ? `Godown damage: ${inr(d.damaged)}` : null,
    '',
    `Collected: *${inr(m.total)}*`,
    `• Cash ${inr(m.cash)}`,
    `• UPI ${inr(m.upi)}`,
    m.other ? `• Cheque/Bank ${inr(m.other)}` : null,
    '',
    `*Cash in hand (expected): ${inr(m.cash)}*`,
    d.crates.given || d.crates.taken ? `Crates: ${d.crates.given} given, ${d.crates.taken} back` : null,
  ].filter((l) => l !== null).join('\n');
}

export const PERIODS = ['Today', '7 days', 'This month', 'Last month'] as const;
export type Period = (typeof PERIODS)[number];
/** [from, to) in ms for a report period. */
export function periodRange(p: Period, now: number): [number, number] {
  const t0 = dayStart(now), d = new Date(now), y = d.getFullYear(), m = d.getMonth();
  if (p === 'Today') return [t0, t0 + DAY];
  if (p === '7 days') return [t0 - 6 * DAY, t0 + DAY];
  if (p === 'This month') return [new Date(y, m, 1).getTime(), new Date(y, m + 1, 1).getTime()];
  return [new Date(y, m - 1, 1).getTime(), new Date(y, m, 1).getTime()];
}

// ---- supplier bill -> stock received ----
export type BillLine = { code: string; name: string; units_per_case: number; qty: number; rate: number; amount: number; mrp?: number };
/** Packets received: cases x units per case (EA lines have units_per_case 1). */
export const billUnits = (l: BillLine) => round2((l.qty || 0) * (l.units_per_case || 1));
/** Pack size as "500ml" / "1l" / "200g" (bill says "24x500 ml", price list says "500 ml"). */
const sizeOf = (s: string) => {
  const m = s.toLowerCase().match(/(\d+(?:\.\d+)?)\s*(ml|ltrs?|lt|lit(?:re|er)?s?|l|kgs?|gms?|g)\b/); // "500gms", "1 Litre": other suppliers' bills
  if (!m) return '';
  const u = m[2].startsWith('l') ? 'l' : m[2].startsWith('kg') ? 'kg' : m[2].startsWith('g') ? 'g' : m[2];
  return +m[1] + u;
};
const NOISE = new Set(['amul', 'pouch', 'crate', 'carton', 'bucket', 'pack', 'tetra', 'tp', 'cup', 'box', 'ml', 'l', 'ltr', 'kg', 'g', 'gm', 'gms', 'kgs', 'ltrs', 'litre', 'liter']);
const words = (s: string) => s.toLowerCase().replace(/\d+(\.\d+)?\s*x\s*\d+(\.\d+)?/g, ' ').replace(/[^a-z]+/g, ' ').split(' ').filter((w) => w.length > 1 && !NOISE.has(w));

/** How well a bill line's MRP and landing price agree with a product (0 to 2). */
const priceFit = (l: BillLine, p: { mrp?: number; cost?: number }) => {
  const c = landingCost(l);
  return Number(!!l.mrp && !!p.mrp && Math.abs(l.mrp - p.mrp) < 0.01) + Number(c > 0 && !!p.cost && Math.abs(c - p.cost) <= p.cost * 0.08);
};
/** Product for a bill line: same material code first, else same pack size + most name words in common. null = ask the user. */
export function matchLine<P extends { id: number; code: string; name: string; unit: string; mrp?: number; cost?: number }>(l: BillLine, products: P[]): P | null {
  const code = l.code.trim().toLowerCase();
  // the very same name as on the bill: that product, even when GCMMF printed another material code for it this time
  const nm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const same = nm(l.name) ? products.filter((x) => nm(x.name) === nm(l.name)) : [], named = same.length === 1 ? same[0] : null;
  const coded = code ? products.find((x) => hasCode(x, code)) : undefined;
  // 26-Dec-2026: "Gold 24x500 ml" read with the 1 L code went into Gold 1 L. When the code and the name are two products, the MRP and
  // the landing price say which one it is; with nothing to tell them apart the code stays (billCheck asks to look at the paper either way)
  if (coded && named && coded.id !== named.id) return priceFit(l, named) > priceFit(l, coded) ? named : coded;
  if (coded) return coded;
  if (named) return named;
  const size = sizeOf(l.name), w = words(l.name);
  let best: P | null = null, bestScore = 0;
  for (const p of products) {
    if (size && sizeOf(`${p.name} ${p.unit}`) !== size) continue;
    // a product carrying ANOTHER GCMMF material code (letters then digits, e.g. FCLCP01) is another item; own short codes don't count
    if (code && isGcmmfCode(p.code) && !hasCode(p, code)) continue;
    const pw = words(p.name);
    if (!pw.length) continue;
    const hit = pw.filter((x) => w.includes(x)).length;
    const score = hit / Math.max(pw.length, w.length);
    if (hit === pw.length && score > bestScore) { best = p; bestScore = score; } // every product word must be on the bill line
  }
  return best;
}

/** New product from a bill line nobody has yet. Price starts at cost per packet: the owner sets the selling price. */
// ---- product groups: fresh (milk, curd, buttermilk, paneer from the daily list) vs packaged dairy (GCMMF price list) ----
export type ProductGroup = 'fresh' | 'dairy';
export const DAIRY = 'Dairy · ';
export const groupOf = (category: string): ProductGroup => (category.startsWith(DAIRY) ? 'dairy' : 'fresh');
/**
 * Products counted on the shelf as ONE item (client 9-Dec-2026: "count both paneer as one"): GCMMF sends fresh paneer 200 g in cartons
 * of 15 or 45, two products in the app but the same packet on the shelf. Same key = counted together; null = counted alone.
 */
export const countKey = (name: string): string | null => (/fresh\s+paneer/i.test(name) && /x\s*200\s*g/i.test(name) ? 'paneer 200 g' : null);
// ---- business lines (1.43.0, client 8-Dec-2026: "add Badam milk, taken from Uttamam; keep the collection of each apart, and in future
// packaged dairy too, as the banks will be different"). Each line has its own bills, dues, collections and bank. A product's line comes
// from its category; '' on an order / payment (older entries, older phones) = Amul.
export type BizLine = 'amul' | 'badam' | 'dairy';
export const BADAM = 'Badam milk';
export const LINES: Record<BizLine, { name: string; bank: string }> = {
  amul: { name: 'Amul milk & curd', bank: 'BOI' }, badam: { name: 'Badam milk', bank: 'Central Bank' }, dairy: { name: 'Amul dairy', bank: 'BOI' } };
export const lineOf = (category: string | null | undefined): BizLine => { const c = (category ?? '').trim(); return /^badam/i.test(c) ? 'badam' : c.startsWith(DAIRY) ? 'dairy' : 'amul'; };
/** The line saved on an order / payment: '' (older) = Amul. */
export const lineKey = (v: string | null | undefined): BizLine => (v === 'badam' || v === 'dairy' ? v : 'amul');
/** GCMMF supplies Amul lines only: Badam milk never goes on the GCMMF indent or bill. */
export const isGcmmfLine = (category: string | null | undefined) => lineOf(category) !== 'badam';
const sectionName = (s: string) => { const t = s.trim().toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
/** Kind of a packaged dairy item, from its GCMMF code and description. */
export function dairyCategory(name: string, code = '') {
  const n = name.toLowerCase(), c = code.toUpperCase();
  const kind = c.startsWith('IC') || /ice ?cream|kulfi|frostik|cassata|sundae/.test(n) ? 'Ice cream'
    : /cookie|cake|toast|rusk|nankhatai|biscuit|bread|wafer/.test(n) ? 'Bakery & snacks'
    : /chocolate|choco|\bdark\b|fruit ?n ?nut|bindaaz|compound|almondo|rejoice|truffle|eclair|tspecial|cocoa|cacao|mocha/.test(n) ? 'Chocolate'
    : /cheese|pizza/.test(n) ? 'Cheese'
    : /\bghee\b/.test(n) ? 'Ghee'
    : /butter(?!milk)|margarine|delicious/.test(n) ? 'Butter'
    : /paneer|tofu/.test(n) ? 'Paneer'
    : /powder|amulya|whitener|spray/.test(n) ? 'Milk powder'
    : /lassi|kool|shake|coffee|\btea\b|buttermilk|drink|smoothie|cafe|juice|water|nutramul|protein|whey|doodh|\bms\b|colada/.test(n) ? 'Beverages'
    : /dahi|curd|yogh?urt|shrikhand|amrakhand|raita|mishti/.test(n) ? 'Curd & yogurt'
    : /gulab|rasgull|basundi|peda|halwa|sweet|kaju|laddu|barfi|kalakand/.test(n) ? 'Sweets'
    : /milk|cream/.test(n) ? 'Milk & cream' : 'Other';
  return DAIRY + kind;
}

/** "Amul Gold 12x1 L Pouch" -> "1 L", "Masti Dahi pouch 450g" -> "450 g". */
export function packOf(name: string) {
  const m = name.match(/(\d+(?:\.\d+)?)\s*(ml|ltr|lt|l|kg|gm|g)\b/i);
  return m ? `${+m[1]} ${({ ml: 'ml', ltr: 'L', lt: 'L', l: 'L', kg: 'kg', gm: 'g', g: 'g' } as Record<string, string>)[m[2].toLowerCase()]}` : '';
}
export function categoryOf(name: string, hsn = '') {
  const h = hsn.slice(0, 4), n = name.toLowerCase();
  return h === '0401' ? 'Milk' : h === '0403' || /curd|dahi|buttermilk|lassi/.test(n) ? 'Curd & buttermilk'
    : h === '0406' || /paneer|cheese/.test(n) ? 'Paneer & cheese' : h === '0405' || /butter|ghee/.test(n) ? 'Butter & ghee' : /milk/.test(n) ? 'Milk' : 'Other';
}
export function productFromLine(l: BillLine & { hsn?: string }) {
  const m = l.name.match(/(\d+(?:\.\d+)?)\s*(ml|ltr|lt|l|kg|gm|g)\b/i);
  const u = m ? ({ ml: 'ml', ltr: 'L', lt: 'L', l: 'L', kg: 'kg', gm: 'g', g: 'g' } as Record<string, string>)[m[2].toLowerCase()] : '';
  const hsn = (l.hsn ?? '').slice(0, 4), n = l.name.toLowerCase();
  // cream and anything not milk / curd / paneer / butter is packaged dairy, wherever it was bought (Metro's Fresh Cream was shown with the milk)
  const fresh = hsn === '0401' ? 'Milk' : hsn === '0403' || /curd|dahi|buttermilk|lassi/.test(n) ? 'Curd & buttermilk'
    : hsn === '0406' || /paneer|cheese/.test(n) ? 'Paneer & cheese' : hsn === '0405' || /butter|ghee/.test(n) ? 'Butter & ghee' : /milk/.test(n) ? 'Milk' : 'Other';
  const category = fresh === 'Other' || /cream|cheese|ghee|butter(?!milk)/.test(n) ? dairyCategory(l.name, l.code) : fresh;
  return { name: l.name.trim(), code: l.code.trim(), unit: m ? `${+m[1]} ${u}` : '', category,
    price: round2((l.rate || 0) / (l.units_per_case || 1)), mrp: l.mrp || 0 };
}

// ---- dispatch loads: per delivery login, what went out, what shops kept, what came back ----
export type LoadLine = { product_id: number | null; name: string; unit: string; qty: number; returned: number };
export type LoadOrder = { assigned_to: number; delivered_at: number | null; lines: LoadLine[] };
export type LoadRow = { key: string; name: string; unit: string; loaded: number; kept: number; back: number };
/** Map of delivery user id (0 = not assigned) -> product rows. kept/back count only delivered orders. */
export function loads(orders: LoadOrder[]) {
  const by = new Map<number, Map<string, LoadRow>>();
  for (const o of orders) {
    const m = by.get(o.assigned_to) ?? new Map<string, LoadRow>();
    by.set(o.assigned_to, m);
    for (const l of o.lines) {
      const key = l.product_id != null ? `p${l.product_id}` : `n${l.name}|${l.unit}`;
      const r = m.get(key) ?? { key, name: l.name, unit: l.unit, loaded: 0, kept: 0, back: 0 };
      r.loaded = round2(r.loaded + l.qty);
      if (o.delivered_at) { r.kept = round2(r.kept + l.qty - l.returned); r.back = round2(r.back + l.returned); }
      m.set(key, r);
    }
  }
  return new Map([...by].map(([u, m]) => [u, [...m.values()].sort((a, b) => a.name.localeCompare(b.name))]));
}
export const sumOf = (rows: LoadRow[], k: 'loaded' | 'kept' | 'back') => round2(rows.reduce((s, r) => s + r[k], 0));

// ---- profit (landing price -> selling price) ----
/** Landing price of one packet from a supplier bill line: what the line really cost (amount + GST) / packets. */
export const landingCost = (l: BillLine & { tax?: number; line_total?: number }) => {
  const units = billUnits(l);
  const total = l.line_total && l.line_total > 0 ? l.line_total : (l.amount || 0) + (l.tax || 0);
  return units > 0 && total > 0 ? round2(total / units) : 0;
};

type CheckProduct = { id: number; code: string; name: string; unit: string; mrp?: number; cost?: number };
export type CheckBill = { items: (BillLine & { tax?: number; line_total?: number; qty_unit?: string | null })[]; total: number; items_sum?: number; tax_sum?: number; other?: boolean };
/**
 * A scanned bill against itself and the products it goes to (26-Dec-2026: "give me some check to check the scanned figures"). Every
 * problem is a line to compare with the paper before the bill goes into stock. `picks`: the product of each line (null = skipped).
 */
export function billCheck(b: CheckBill, picks: (CheckProduct | null | 'new')[], products: CheckProduct[], crates: number | null) {
  const issues: { line: number; text: string }[] = [], n2 = (v: number) => String(round2(v)), add = (line: number, text: string) => issues.push({ line, text });
  const crt = b.items.filter((i) => /CRT/i.test(i.qty_unit || '')).reduce((a, i) => a + (i.qty || 0), 0);
  const packets = round2(b.items.reduce((a, l) => a + billUnits(l), 0)), sum = round2(b.items.reduce((a, l) => a + (l.amount || 0), 0)), tax = round2(b.items.reduce((a, l) => a + (l.tax || 0), 0));
  const first = new Map<number, number>();
  b.items.forEach((l, i) => {
    // other suppliers print the rate before their discount
    if (!b.other && l.rate > 0 && l.amount > 0 && Math.abs((l.qty || 0) * l.rate - l.amount) > Math.max(1, l.amount * 0.002)) add(i, `${n2(l.qty)} × ${n2(l.rate)} is not ${n2(l.amount)}`);
    const per = l.name.match(/(?:^|[^\dx.])(\d+)\s*x\s*\d+(?:\.\d+)?\s*(?:ml|ltr|lt|l|kg|gm|g)\b/i);
    if (per && l.units_per_case > 1 && Number(per[1]) !== l.units_per_case) add(i, `name says ${per[1]} in a case, read as ${l.units_per_case}`);
    const p = picks[i];
    if (p === 'new') add(i, 'no product found: choose it below, else a new product is made');
    if (!p || p === 'new') return;
    const a = sizeOf(l.name), z = sizeOf(`${p.name} ${p.unit}`);
    if (!a && z && l.name.trim().toLowerCase() !== p.name.trim().toLowerCase()) add(i, `no pack size read, goes into ${p.name}`);
    if (a && z && a !== z) add(i, `pack on the bill ${a}, product ${z}`);
    const owner = l.code.trim() ? products.find((x) => hasCode(x, l.code)) : undefined;
    if (owner && owner.id !== p.id) add(i, `code ${l.code.trim()} is the code of ${owner.name}`);
    if (l.mrp && p.mrp && Math.abs(l.mrp - p.mrp) > 0.01) add(i, `MRP on the bill ${n2(l.mrp)}, product ${n2(p.mrp)}`);
    const c = landingCost(l);
    if (c > 0 && p.cost && Math.abs(c - p.cost) > p.cost * 0.1) add(i, `price ${n2(c)} a packet, last time ${n2(p.cost)}`);
    const f = first.get(p.id);
    if (f != null) add(i, `same product as line ${f + 1}: both go into ${p.name}`); else first.set(p.id, i);
  });
  const cratesOk = crates == null || !crt ? null : crates === crt, totalOk = b.total > 0 ? Math.abs(sum + tax - b.total) <= 2 : null;
  if (cratesOk === false) add(-1, `lines add up to ${n2(crt)} crates, the bill says ${n2(crates!)}`);
  if (totalOk === false) add(-1, `lines add up to ${n2(sum + tax)}, the bill total is ${n2(b.total)}`);
  return { issues, lines: b.items.length, packets, crates: crt, cratesOk, sum: round2(sum + tax), totalOk };
}
/**
 * What "Add to stock" is about to do, one row per product (26-Dec-2026: "while adding to stock show what we are adding"): two bill lines
 * into one product are one row, a new product starts at 0. Rows that add nothing are left out (see `skipped`).
 */
export function stockPlan(rows: { product: { id: number; name: string; stock: number } | null; newName?: string; line: string; units: number }[]) {
  const m = new Map<string, { key: string; name: string; isNew: boolean; before: number; add: number; after: number; from: string[] }>(), skipped: string[] = [];
  rows.forEach((r, i) => {
    if (!(r.units > 0) || (!r.product && !r.newName)) { skipped.push(r.line); return; }
    const key = r.product ? `p${r.product.id}` : `n${i}`, before = r.product?.stock ?? 0;
    const x = m.get(key) ?? { key, name: r.product?.name ?? r.newName!, isNew: !r.product, before, add: 0, after: before, from: [] };
    x.add = round2(x.add + r.units); x.after = round2(before + x.add); x.from.push(r.line); m.set(key, x);
  });
  const items = [...m.values()];
  return { items, skipped, packets: round2(items.reduce((a, x) => a + x.add, 0)) };
}
/** The HSN and GST % of a bill line, for GST invoices to shops: the nearest of 0 / 5 / 12 / 18 / 40; nothing when the line has none. */
export const billGst = (it: { hsn?: string; amount: number; tax?: number }) => it.hsn && it.amount > 0
  ? { hsn: String(it.hsn).replace(/\D/g, ''), gst: [0, 5, 12, 18, 40].reduce((g, x) => (Math.abs((it.tax || 0) / it.amount * 100 - x) < Math.abs((it.tax || 0) / it.amount * 100 - g) ? x : g), 0) } : {};
/** A bill already in stock: packets on the bill against the packets the app added, per product. Only the differences. */
export function billVsStock(b: CheckBill, received: { product_id: number; name: string; qty: number }[], products: CheckProduct[]) {
  const m = new Map<number, { name: string; bill: number; stock: number }>(), at = (id: number, name: string) => { const x = m.get(id) ?? { name, bill: 0, stock: 0 }; m.set(id, x); return x; };
  let lost = 0; const unknown: string[] = [];
  for (const l of b.items) { const p = matchLine(l, products); if (p) at(p.id, p.name).bill += billUnits(l); else { lost += billUnits(l); unknown.push(l.name); } }
  for (const r of received) at(r.product_id, r.name).stock += r.qty;
  return { diffs: [...m.values()].map((x) => ({ ...x, bill: round2(x.bill), stock: round2(x.stock) })).filter((x) => Math.abs(x.bill - x.stock) > 0.001)
    .concat(lost ? [{ name: unknown.join(', '), bill: round2(lost), stock: 0 }] : []), packets: round2(received.reduce((a, r) => a + r.qty, 0)) };
}

export type SaleLine = { product_id: number | null; name: string; unit: string; retailer_id: number; shop: string; qty: number; price: number; cost: number };
export type ReturnLine = { product_id: number | null; name: string; unit: string; retailer_id: number | null; shop: string | null; qty: number; price: number; cost: number; restock: number };
type Agg = { key: string; name: string; sub: string; id?: number; qty: number; sales: number; profit: number };

/** Profit = sales - landing cost, minus what returns and damage took back.
 *  - shop return put back in stock: we lose our margin on it (price - cost)
 *  - shop return thrown away: we credited the shop the price and the goods are gone (price)
 *  - damaged in the godown: the goods cost us (cost)
 *  Lines whose landing price is unknown (0) are NOT counted in profit (that would inflate it); they are reported as `uncosted`. */
export function profitReport(lines: SaleLine[], rets: ReturnLine[]) {
  const prod = new Map<string, Agg>(), shop = new Map<string, Agg>();
  const add = (m: Map<string, Agg>, key: string, base: Omit<Agg, 'qty' | 'sales' | 'profit'>, qty: number, sales: number, profit: number) => {
    const a = m.get(key) ?? { ...base, qty: 0, sales: 0, profit: 0 };
    a.qty += qty; a.sales += sales; a.profit += profit; m.set(key, a);
  };
  let sales = 0, cost = 0, uncosted = 0, uncostedLines = 0, returnsLoss = 0, damageLoss = 0, uncostedReturns = 0;
  for (const l of lines) {
    const v = l.qty * l.price;
    if (!(l.cost > 0)) { uncosted += v; uncostedLines++; continue; }
    const p = l.qty * (l.price - l.cost);
    sales += v; cost += l.qty * l.cost;
    add(prod, l.name + '|' + l.unit, { key: l.name + '|' + l.unit, name: l.name, sub: l.unit }, l.qty, v, p);
    add(shop, String(l.retailer_id), { key: String(l.retailer_id), name: l.shop, sub: '', id: l.retailer_id }, 0, v, p);
  }
  for (const x of rets) {
    const shopReturn = x.retailer_id != null;
    if (!(x.cost > 0) && !(shopReturn && !x.restock)) { uncostedReturns++; continue; } // the loss needs the landing price
    const loss = !shopReturn ? x.qty * x.cost : x.restock ? x.qty * (x.price - x.cost) : x.qty * x.price;
    if (shopReturn) { returnsLoss += loss; add(shop, String(x.retailer_id), { key: String(x.retailer_id), name: x.shop ?? '', sub: '', id: x.retailer_id! }, 0, 0, -loss); }
    else damageLoss += loss;
    add(prod, x.name + '|' + x.unit, { key: x.name + '|' + x.unit, name: x.name, sub: x.unit }, 0, 0, -loss);
  }
  const r2 = (n: number) => round2(n);
  const fix = (m: Map<string, Agg>) => [...m.values()].map((a) => ({ ...a, sales: r2(a.sales), profit: r2(a.profit) })).sort((a, b) => b.profit - a.profit);
  const profit = r2(sales - cost - returnsLoss - damageLoss);
  return {
    sales: r2(sales), cost: r2(cost), gross: r2(sales - cost), returnsLoss: r2(returnsLoss), damageLoss: r2(damageLoss), profit,
    margin: sales > 0 ? Math.round((profit / sales) * 1000) / 10 : 0, // % of costed sales
    uncosted: r2(uncosted), uncostedLines, uncostedReturns, products: fix(prod), shops: fix(shop),
  };
}

// ---- spreadsheet files that cannot be read ----
/** Why an uploaded "Excel" file cannot be read, or null. Takes the file as base64 (what the picker gives us). */
export function sheetFileProblem(b64: string): string | null {
  // "\0MSMAMARPCRY..." = Microsoft Intune app-protection encryption (saved/shared from a work-managed Office app)
  if (b64.startsWith('AE1TTUFNQVJQQ1JZ'))
    return 'This file is locked by a company (Microsoft Intune) Office account, so no other app can read it. Ask for a normal copy: open it in Excel on a personal account or Google Sheets and save/download it again, or send it from a personal email/WhatsApp.';
  return null;
}

// ---- "Usual order" text -> standing order lines ----
export type UsualProduct = { id: number; name: string; unit: string; category: string; per_crate?: number };
const SIZE_RE = /(\d+(?:\.\d+)?)\s*(ml|ltr|lt|l|kg|gm|g)\b/i;
const toMl = (s: string) => { const m = s.match(SIZE_RE); if (!m) return 0; const v = +m[1], u = m[2].toLowerCase(); return u === 'ml' || u === 'g' || u === 'gm' ? v : v * 1000; };
const WORD_SYN: Record<string, string[]> = { curd: ['curd', 'dahi'], dahi: ['curd', 'dahi'], spl: ['spl', 'special'], special: ['spl', 'special'] };

/** "Taaza 60, Gold 1L 12, Taaza 6L (crt) 3" -> [{ label, qty, crates }]. The last number on each part is the quantity. */
export function parseUsual(text: string) {
  return text.split(/[,;\n]+/).map((p) => p.trim()).filter(Boolean).flatMap((p) => {
    const m = p.match(/^(.*?)[\s:x×-]*(\d+(?:\.\d+)?)\s*$/i);
    if (!m || !m[1].trim()) return [];
    return [{ label: m[1].trim(), qty: +m[2], crates: /\(\s*crt?s?\s*\)|\bcrates?\b/i.test(m[1]) }];
  });
}

/** The product a short order name means, or null. Words must all appear in the product name (curd = dahi); a size must match the pack;
 *  "small X" = the smallest X; without a size or "bucket", a pouch beats a bucket and the commonest size (500 ml) wins; "old" products lose. */
export function matchUsual(label: string, products: UsualProduct[]): UsualProduct | null {
  const l = label.toLowerCase().replace(/\(.*?\)/g, ' ');
  const size = toMl(l);
  const small = /\bsmall\b/.test(l), bucket = /\bbucket\b/.test(l);
  const words = l.replace(SIZE_RE, ' ').split(/[^a-z]+/).filter((w) => w && !['small', 'bucket', 'pouch', 'pkt', 'crt', 'crate', 'crates'].includes(w));
  if (!words.length) return null;
  // whole words only: "milk" is not in "buttermilk"
  let c = products.filter((p) => { const n = p.name.toLowerCase(); return words.every((w) => (WORD_SYN[w] ?? [w]).some((s) => new RegExp(`\\b${s}\\b`).test(n))); });
  // "Gold" must not pick "Gold Spl" when a plain Gold exists
  if (!words.some((w) => WORD_SYN[w]?.includes('special'))) { const plain = c.filter((p) => !/\b(spl|special)\b/i.test(p.name)); if (plain.length) c = plain; }
  if (size) c = c.filter((p) => [toMl(p.unit), toMl(p.name)].some((v) => Math.abs(v - size) < 1e-6));
  const isBucket = (p: UsualProduct) => /bucket/i.test(p.name);
  if (bucket) c = c.filter(isBucket); else if (c.some((p) => !isBucket(p))) c = c.filter((p) => !isBucket(p));
  const fresh = c.filter((p) => !/\bold\b/i.test(p.name)); if (fresh.length) c = fresh;
  if (!c.length) return null;
  if (small) return [...c].sort((a, b) => toMl(a.unit || a.name) - toMl(b.unit || b.name))[0];
  if (c.length > 1 && !size) { const half = c.find((p) => toMl(p.unit || p.name) === 500); if (half) return half; }
  return c[0];
}

/** Usual-order text -> standing lines (packets) + labels that matched nothing. "(crt)" quantities are crates x packets per crate. */
export function usualToStanding(text: string, products: UsualProduct[]) {
  const lines: { productId: number; qty: number }[] = [], unmatched: string[] = [];
  for (const u of parseUsual(text)) {
    const p = matchUsual(u.label, products);
    if (!p) { unmatched.push(u.label); continue; }
    const qty = u.crates ? (p.per_crate ? u.qty * p.per_crate : NaN) : u.qty;
    if (!Number.isFinite(qty)) { unmatched.push(`${u.label} (packets per crate unknown)`); continue; }
    const same = lines.find((x) => x.productId === p.id);
    if (same) same.qty += qty; else lines.push({ productId: p.id, qty });
  }
  return { lines, unmatched };
}

// ---- stock points: the main stock point (godown) + one per van/route ----
export const MAIN_POINT = 'Uttamam stock point'; // display name of the main stock point (client 6-Dec-2026); never stored
/** Shops without a route (or on the route "Stock point") are served straight from the main stock point. */
export const pointOf = (route: string) => (route && !/^(uttamam\s*)?stock\s*point$/i.test(route.trim()) ? route.trim() : MAIN_POINT);
export type PointOrder = { route: string; counter?: number; total: number; delivered_at: number | null; lines: { product_id: number | null; name: string; unit: string; qty: number; returned: number }[] };
export type Point = { name: string; shops: number; orders: number; delivered: number; sales: number; collected: number; dues: number;
  loaded: number; kept: number; back: number; onVan: number; rows: LoadRow[] };
/** Per stock point: what went out, what shops kept, what came back to the stock point, what is still on the van; money in and owed.
 *  Main stock point first (its own direct/counter sales count as kept), then the vans by name, then `total` = all of them. */
export function stockPoints(orders: PointOrder[], shops: { route: string; due: number }[], pays: { route: string; amount: number }[]) {
  const m = new Map<string, Point & { _rows: Map<string, LoadRow> }>();
  const get = (route: string) => {
    const name = pointOf(route);
    if (!m.has(name)) m.set(name, { name, shops: 0, orders: 0, delivered: 0, sales: 0, collected: 0, dues: 0, loaded: 0, kept: 0, back: 0, onVan: 0, rows: [], _rows: new Map() });
    return m.get(name)!;
  };
  get(MAIN_POINT);
  for (const s of shops) { const p = get(s.route); p.shops++; if (s.due > 0) p.dues += s.due; }
  for (const x of pays) get(x.route).collected += x.amount;
  for (const o of orders) {
    // sold at the stock point (the shop came to collect): counts there even when the shop is on a van route
    const p = get(o.counter ? '' : o.route), main = p.name === MAIN_POINT, done = main || !!o.delivered_at;
    p.orders++; p.sales += o.total; if (done) p.delivered++;
    for (const l of o.lines) {
      const key = l.product_id != null ? `p${l.product_id}` : `n${l.name}|${l.unit}`;
      const r = p._rows.get(key) ?? { key, name: l.name, unit: l.unit, loaded: 0, kept: 0, back: 0 };
      r.loaded = round2(r.loaded + l.qty);
      if (done) { r.kept = round2(r.kept + l.qty - l.returned); r.back = round2(r.back + l.returned); }
      p._rows.set(key, r);
    }
  }
  const out = [...m.values()].map(({ _rows, ...p }) => {
    const rows = [..._rows.values()].sort((a, b) => a.name.localeCompare(b.name));
    const sum = (k: 'loaded' | 'kept' | 'back') => round2(rows.reduce((a, r) => a + r[k], 0));
    const loaded = sum('loaded'), kept = sum('kept'), back = sum('back');
    return { ...p, rows, loaded, kept, back, onVan: round2(loaded - kept - back), sales: round2(p.sales), collected: round2(p.collected), dues: round2(p.dues) };
  }).sort((a, b) => (a.name === MAIN_POINT ? -1 : b.name === MAIN_POINT ? 1 : a.name.localeCompare(b.name)));
  const t = (k: keyof Point) => round2(out.reduce((a, p) => a + (p[k] as number), 0));
  const total = { name: 'All stock points', shops: t('shops'), orders: t('orders'), delivered: t('delivered'), sales: t('sales'), collected: t('collected'),
    dues: t('dues'), loaded: t('loaded'), kept: t('kept'), back: t('back'), onVan: t('onVan'), rows: [] as LoadRow[] };
  return { points: out, total };
}

// ---- dates typed by hand (admin corrections) ----
/** "16-11-2026" (or 16/11/2026, 16.11.26) -> that day, keeping the time of day of `keep` (so the order of entries stays sensible). null if not a date. */
export function parseDay(text: string, keep: number): number | null {
  const m = text.trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/);
  if (!m) return null;
  const d = +m[1], mo = +m[2], y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
  const t = new Date(keep);
  const out = new Date(y, mo - 1, d, t.getHours(), t.getMinutes(), t.getSeconds(), t.getMilliseconds());
  return out.getFullYear() === y && out.getMonth() === mo - 1 && out.getDate() === d ? out.getTime() : null;
}
export const dayText = (ms: number) => { const t = new Date(ms); return `${String(t.getDate()).padStart(2, '0')}-${String(t.getMonth() + 1).padStart(2, '0')}-${t.getFullYear()}`; };

// ---- scanned bill pages -> one PDF (no library: each JPEG goes in as-is, DCTDecode) ----
/** Width, height and colour channels from a JPEG's SOF marker; null if it is not a JPEG. */
export function jpegSize(b: Uint8Array): { w: number; h: number; ch: number } | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    const len = (b[i + 2] << 8) | b[i + 3];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
      return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8], ch: b[i + 9] };
    i += 2 + len;
  }
  return null;
}

/** One page per JPEG, page = A4 width (595 pt), height from the photo's shape. */
export function jpegsToPdf(pages: Uint8Array[]): Uint8Array {
  if (!pages.length) throw new Error('No pages scanned.');
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let size = 0;
  const add = (x: string | Uint8Array) => { const u = typeof x === 'string' ? enc.encode(x) : x; parts.push(u); size += u.length; };
  const obj = (n: number, body: () => void) => { offsets[n] = size; add(`${n} 0 obj\n`); body(); add('\nendobj\n'); };
  add('%PDF-1.4\n');
  const n = pages.length; // objects: 1 catalog, 2 pages, then per page: page, image, content
  obj(1, () => add('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => add(`<< /Type /Pages /Count ${n} /Kids [${pages.map((_, k) => `${3 + k * 3} 0 R`).join(' ')}] >>`));
  pages.forEach((jpg, k) => {
    const d = jpegSize(jpg);
    if (!d || !d.w || !d.h) throw new Error(`Page ${k + 1} is not a JPEG photo.`);
    const W = 595, H = Math.round((595 * d.h) / d.w);
    const p = 3 + k * 3, im = p + 1, ct = p + 2;
    const cs = d.ch === 1 ? '/DeviceGray' : d.ch === 4 ? '/DeviceCMYK /Decode [1 0 1 0 1 0 1 0]' : '/DeviceRGB';
    const draw = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
    obj(p, () => add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${im} 0 R >> >> /Contents ${ct} 0 R >>`));
    obj(im, () => { add(`<< /Type /XObject /Subtype /Image /Width ${d.w} /Height ${d.h} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`); add(jpg); add('\nendstream'); });
    obj(ct, () => add(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`));
  });
  const total = 3 + n * 3, xref = size;
  add(`xref\n0 ${total}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`);
  add(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(size);
  let at = 0;
  for (const u of parts) { out.set(u, at); at += u.length; }
  return out;
}

export function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/[^A-Za-z0-9+/=]/g, ''));
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}
export function bytesToB64(u: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(bin);
}

// ---- the price list in the client's own layout ("Uttamam_Price_List_dd-mm-yyyy.xlsx"): download, change, upload back ----
export const PRICE_LIST_HEAD = ['S.No', 'GCMMF code', 'Product (as on GCMMF bill)', 'Units per crate', 'GCMMF rate per crate (₹)', 'GST %',
  'Cost per unit (₹)', 'Our sale price per unit (₹)', 'Our sale price per crate (₹)', 'Margin per unit (₹)', 'Margin per crate (₹)', 'Margin %',
  'MRP (₹)', 'Remarks', 'Short name used on route lists'];
type PriceListProduct = { code: string; name: string; unit: string; category: string; price: number; mrp: number; cost: number; per_crate: number };
/** GST on the GCMMF bill: 5% on curd and buttermilk, none on milk and paneer. */
export const gstOf = (p: { name: string; category: string }) => /curd|dahi|buttermilk|chaas|lassi/i.test(`${p.name} ${p.category}`) ? 5 : 0;
/**
 * Rows (array of arrays) for the price list sheet: title, note, header, then a section row per category ("MILK") and its products.
 * Exactly the layout of the client's list, so it reads back with parseProducts (fresh products only: packaged dairy is GCMMF's own list).
 */
export function priceListSheet(biz: string, date: string, products: PriceListProduct[]): unknown[][] {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const out: unknown[][] = [[`${biz} – Amul price list as on ${date}`], ['Cost = rate per crate ÷ units, + 5% GST on curd and buttermilk. Taaza 6L is priced per litre. Change the prices and upload the file back (Products → Import).'], [], PRICE_LIST_HEAD];
  // the client's order: milk, then curd & buttermilk, then paneer, then anything else
  const rank = (c: string) => { const i = ['milk', 'curd', 'buttermilk', 'paneer'].findIndex((w) => c.toLowerCase().startsWith(w)); return i < 0 ? 9 : i; };
  const cats = [...new Set(products.map((p) => p.category))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  let n = 0;
  for (const c of cats) {
    out.push([c.toUpperCase()]);
    for (const p of products.filter((x) => x.category === c)) {
      const per = p.per_crate || 0, gst = gstOf(p), m = r2(p.price - p.cost), perLitre = p.unit === '1 L' && !!packOf(p.name) && packOf(p.name) !== '1 L'; // "2x6 L Pouch" sold by the litre
      out.push([++n, p.code, p.name, per || '', per && p.cost ? r2((p.cost * per) / (1 + gst / 100)) : '', gst, p.cost || '', p.price, per ? r2(p.price * per) : '',
        m, per ? r2(m * per) : '', p.cost ? Math.round((m / p.cost) * 10000) / 100 + '%' : '', p.mrp || '', perLitre ? 'Priced per litre' : '', perLitre ? `${p.name} (per litre)` : '']);
    }
  }
  return out;
}

// ---- final stock on the shelf: the Excel template and reading it back ----
export const SHELF_COL = 'Final stock on shelf';
type ShelfProduct = { id: number; code: string; name: string; unit: string; category: string; stock: number };
/** One row per product for the template: the user only fills the last column. `ID` lets us match each row back exactly. */
export function shelfTemplate(products: ShelfProduct[]) {
  return products.map((p) => ({ ID: p.id, Code: p.code, Product: p.name, Pack: p.unit,
    Group: groupOf(p.category) === 'fresh' ? 'Milk & curd' : 'Packaged dairy', 'Stock in app': p.stock, [SHELF_COL]: '' }));
}
/**
 * Read a filled template back. Rows with the shelf column empty are skipped (not counted); a 0 is a real count.
 * Each row is matched by ID, else by code, else by product name + pack, so a sheet re-typed by hand still works.
 */
export function parseShelfSheet(grid: unknown[][], products: ShelfProduct[]) {
  const norm = (x: unknown) => String(x ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  // the header row: has the shelf column and other headings (a title like "Shelf count 30-11" above it is skipped)
  const hi = grid.findIndex((r) => r.filter((c) => norm(c)).length >= 2 && r.some((c) => /final|shelf|physical|counted/.test(norm(c))));
  if (hi < 0) return { error: `No "${SHELF_COL}" column found. Use the template from the app.`, lines: [] as { id: number; qty: number }[], unmatched: [] as string[], blank: 0 };
  const head = grid[hi].map(norm);
  const col = (re: RegExp) => head.findIndex((h) => re.test(h));
  const cQty = col(/final|shelf|physical|counted/), cId = col(/^id$/), cCode = col(/^code$|material/), cName = col(/^product$|^name$|description|item/), cPack = col(/^pack$|^unit$|size/);
  const byId = new Map(products.map((p) => [String(p.id), p]));
  const byCode = new Map(products.flatMap((p) => [p.code, ...codesOf(p.code)].filter(Boolean).map((c) => [norm(c), p] as const)));
  const byName = new Map(products.map((p) => [`${norm(p.name)}|${norm(p.unit)}`, p]));
  const byNameOnly = new Map<string, ShelfProduct | null>();
  for (const p of products) byNameOnly.set(norm(p.name), byNameOnly.has(norm(p.name)) ? null : p); // null = same name, several packs
  const out = new Map<number, number>(), unmatched: string[] = [];
  let blank = 0;
  for (const r of grid.slice(hi + 1)) {
    const raw = r[cQty];
    if (raw === '' || raw == null || String(raw).trim() === '') { blank++; continue; }
    const qty = typeof raw === 'number' ? raw : Number(String(raw).replace(/,/g, '').trim());
    const label = [cCode >= 0 ? r[cCode] : '', cName >= 0 ? r[cName] : '', cPack >= 0 ? r[cPack] : ''].map((x) => String(x ?? '').trim()).filter(Boolean).join(' ') || `row ${grid.indexOf(r) + 1}`;
    if (!Number.isFinite(qty) || qty < 0) { unmatched.push(`${label} (not a number: ${raw})`); continue; }
    const p = (cId >= 0 && byId.get(String(r[cId]).trim())) || (cCode >= 0 && byCode.get(norm(r[cCode])))
      || (cName >= 0 && (byName.get(`${norm(r[cName])}|${cPack >= 0 ? norm(r[cPack]) : ''}`) || byNameOnly.get(norm(r[cName])))) || null;
    if (!p) { unmatched.push(label); continue; }
    out.set(p.id, Math.round(qty * 1000) / 1000);
  }
  return { error: null, lines: [...out].map(([id, qty]) => ({ id, qty })), unmatched, blank };
}

// ---- shop locations, the fastest order of stops, and how well a rider followed it ----
export type LatLng = { lat: number; lng: number };
/** Straight-line distance in km. */
export function km(a: LatLng, b: LatLng) {
  const R = 6371, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
/** Length of a path in km (e.g. a rider's GPS trail). */
export const pathKm = (pts: LatLng[]) => pts.reduce((a, p, i) => (i ? a + km(pts[i - 1], p) : 0), 0);
/**
 * Offline fallback for the stop order (the server asks a road router first): from `start`, always the nearest shop next,
 * then 2-opt swaps while they shorten the trip. Open path (no return to start). Returns indexes into `stops`.
 */
export function planStops(start: LatLng | null, stops: LatLng[]): number[] {
  const n = stops.length;
  if (n < 2) return stops.map((_, i) => i);
  const left = new Set(stops.map((_, i) => i));
  let at: LatLng = start ?? stops[0];
  const order: number[] = [];
  if (!start) { order.push(0); left.delete(0); }
  while (left.size) {
    let best = -1, bd = Infinity;
    for (const i of left) { const d = km(at, stops[i]); if (d < bd) { bd = d; best = i; } }
    order.push(best); left.delete(best); at = stops[best];
  }
  const pt = (k: number) => (k < 0 ? start! : stops[order[k]]);
  const first = start ? 0 : 1; // the first stop is fixed when there is no start point
  for (let improved = true, guard = 0; improved && guard < 50; guard++) {
    improved = false;
    for (let i = first; i < n - 1; i++) for (let j = i + 1; j < n; j++) {
      const a = pt(i - 1), b = pt(i), c = pt(j), d = j + 1 < n ? pt(j + 1) : null;
      const before = km(a, b) + (d ? km(c, d) : 0), after = km(a, c) + (d ? km(b, d) : 0);
      if (after < before - 1e-9) { order.splice(i, j - i + 1, ...order.slice(i, j + 1).reverse()); improved = true; }
    }
  }
  return order;
}
/**
 * How closely the shops were visited in the planned order: of the shops delivered so far, how many were delivered in the same
 * position as in the plan (the plan narrowed to those shops). `planned` and `actual` are shop ids; actual = in delivery time order.
 */
export function followedPlan(planned: number[], actual: number[]) {
  const done = new Set(actual);
  const p = planned.filter((id) => done.has(id));
  const same = actual.filter((id, i) => p[i] === id).length;
  return { same, of: actual.length };
}
/** Google Maps turn-by-turn to a place (Android starts navigation directly; elsewhere the directions page). */
export const navUrl = (to: LatLng, android: boolean) =>
  android ? `google.navigation:q=${to.lat},${to.lng}&mode=d` : `https://www.google.com/maps/dir/?api=1&destination=${to.lat},${to.lng}&travelmode=driving`;
/** km driven along a GPS trail, ignoring jitter while standing still (a point counts once it is `step` km from the last one counted). */
export function trailKm(pts: LatLng[], step = 0.025) {
  let total = 0, last: LatLng | null = null;
  for (const p of pts) {
    if (!last) { last = p; continue; }
    const d = km(last, p);
    if (d >= step) { total += d; last = p; }
  }
  return Math.round(total * 10) / 10;
}

/**
 * Split what shops still owe into old dues and the day's bills. 1.46.51 (client 29-Dec-2026: "already paid today's amount, but still
 * showing", "it should show old amount"): what was paid / credited during the day clears the day's own bills first, the rest the old
 * dues. Only a payment of exactly the old dues (the "Old dues" button) clears those.
 * `start` / `end` = the shop's due at the start / end of the day (negative = advance), `billed` = the day's bills. prev + today = all positive dues at the end.
 */
export function splitDue(x: { start: number; billed: number; end: number }) {
  const credited = Math.max(0, x.start + x.billed - x.end);
  const owe = Math.max(0, x.end), bills = Math.max(0, x.billed + Math.min(0, x.start)); // an advance pays the day's bills
  const oldOnly = x.start > 0 && Math.abs(credited - x.start) < 0.005 && Math.abs(x.billed - x.start) >= 0.005;
  const today = oldOnly ? owe : Math.min(owe, Math.max(0, bills - credited));
  return { prev: round2(owe - today), today: round2(today) };
}
export function splitDues(shops: { start: number; billed: number; end: number }[]) {
  let prev = 0, today = 0;
  for (const x of shops) { const r = splitDue(x); prev += r.prev; today += r.today; }
  return { prev: round2(prev), today: round2(today) };
}

// ---- GCMMF crate account (only numbers printed on the GCMMF bills) ----
/** The supply date of a GCMMF bill as 'YYYY-MM-DD' (bill_date '2026-12-01' or '01.12.2026'), else null. */
export function billDateKey(billDate: string): string | null {
  const s = String(billDate ?? '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}
/**
 * One supply day's crate figures from its GCMMF bills: crates sent = all bills added; closing balance = ONE balance with GCMMF (milk
 * and curd bills print the same running account: 4-Dec-2026 milk 1166104659 and curd 1167155256 both say 348 = 201 + 111 + 36). It is
 * taken once: per series (first 4 digits) the latest bill number, then of those the bill added last (created_at), else the larger.
 * (Adding the closing balances doubled it: client 5-Dec-2026 "should be taken once like 348".)
 */
/** 1.46.49 (client: "mention time and date for balances"): "28-12, 9:34 pm". */
export const whenText = (ms: number) => { const t = new Date(ms), h = t.getHours(), p = (n: number) => String(n).padStart(2, '0'); return `${p(t.getDate())}-${p(t.getMonth() + 1)}, ${h % 12 || 12}:${p(t.getMinutes())} ${h < 12 ? 'am' : 'pm'}`; };
/** 1.46.49: is a GCMMF bill the milk one or the curd one? By most of its lines (curd, dahi, buttermilk, lassi = curd). */
export const billKind = (names: string[]): BillKind => (names.filter((n) => /curd|dahi|butter\s*milk|chaas|lassi/i.test(n)).length * 2 > names.length ? 'curd' : 'milk');
export type BillKind = 'milk' | 'curd';
/** Bills still to come this evening: the kinds that came on at least 3 of the last days with bills (and on more than half of them), less what is there. */
export function billsToCome(past: BillKind[][], now: BillKind[]): BillKind[] {
  return (['milk', 'curd'] as const).filter((k) => { const n = past.filter((d) => d.includes(k)).length; return n >= 3 && n * 2 > past.length && !now.includes(k); });
}
/** What a difference between the balance typed and the balance worked out looks like (typed − worked out). */
export function balanceGapWhy(diff: number, rate: number, bills: { no: string; total: number }[]): string {
  const b = bills.find((x) => Math.abs(Math.abs(diff) - x.total) < 1), n = Math.round(Math.abs(diff) / rate);
  if (b) return `same as bill ${b.no}: it was not in the figure typed, or is here twice`;
  if (n > 0 && Math.abs(Math.abs(diff) - n * rate) < 1) return `${n} crates × ₹${rate}: ${diff > 0 ? 'typed after the empties were credited, or before GCMMF added all the crates of the bill' : 'more crates with GCMMF than the bill says'}`;
  return 'a payment, bill or credit note that is not in the app, or a typing mistake';
}
export function dayCrates(bills: { bill_no: string; crates_sent: number | null; crate_closing: number | null; created_at?: number }[]) {
  const sentBills = bills.filter((b) => b.crates_sent != null);
  const last = new Map<string, { no: string; closing: number; at: number }>();
  for (const b of bills) {
    if (b.crate_closing == null) continue;
    const series = b.bill_no.slice(0, 4), cur = last.get(series);
    if (!cur || b.bill_no.localeCompare(cur.no, undefined, { numeric: true }) > 0) last.set(series, { no: b.bill_no, closing: b.crate_closing, at: b.created_at ?? 0 });
  }
  const pick = [...last.values()].sort((x, y) => y.at - x.at || y.closing - x.closing)[0];
  return { sent: sentBills.length ? sentBills.reduce((a, b) => a + b.crates_sent!, 0) : null, closing: pick ? pick.closing : null };
}
/** Comes in a GCMMF crate (deposit): fresh products packed more than one to a crate; paneer cartons and loose 5 / 10 kg buckets do not.
 * Checked 27-Dec-2026: the last 10 GCMMF bills give exactly the "Crate in Current Invoice" of the paper. */
export const inCrate = (p: { name: string; per_crate: number; category?: string | null }) => p.per_crate > 1 && !/carton/i.test(p.name) && groupOf(p.category ?? '') === 'fresh';
export const crateCount = (list: { name: string; per_crate: number; category?: string | null; qty: number }[]) => list.reduce((a, p) => a + (inCrate(p) && p.qty > 0 ? Math.ceil(p.qty / p.per_crate - 1e-9) : 0), 0);
export const CRATE_RATE = 150; // ₹ deposit per crate (settings 'crate_rate' overrides)
export type CrateDayIn = { k: string; sent: number | null; closing: number | null };
export type CrateDay = CrateDayIn & { prev: number | null; credited: number | null; zero: boolean };
/**
 * Per day, oldest first: crates credited = previous day's closing balance + crates sent today - today's closing balance.
 * A day with no closing balance (no bill) has nothing credited and does not break the chain: the next day uses the last known closing.
 * Averages: sent = total sent / days with bills; credited = total credited / days that had an earlier balance; held = mean closing.
 */
export function crateDays(days: CrateDayIn[]) {
  const sorted = [...days].sort((a, b) => a.k.localeCompare(b.k));
  let prev: number | null = null;
  const out: CrateDay[] = sorted.map((d) => {
    // only with all three numbers: an unknown 'sent' is not 0 (that would invent a 'zero credited' day)
    const credited = prev != null && d.closing != null && d.sent != null ? round2(prev + d.sent - d.closing) : null;
    const row = { ...d, prev, credited, zero: credited === 0 };
    if (d.closing != null) prev = d.closing;
    return row;
  });
  const withSent = out.filter((d) => d.sent != null), withCredit = out.filter((d) => d.credited != null), withClose = out.filter((d) => d.closing != null);
  const sum = (xs: (number | null)[]) => xs.reduce<number>((a, x) => a + (x ?? 0), 0);
  return {
    days: out,
    totalSent: sum(withSent.map((d) => d.sent)), totalCredited: sum(withCredit.map((d) => d.credited)),
    avgSent: withSent.length ? round2(sum(withSent.map((d) => d.sent)) / withSent.length) : 0,
    avgCredited: withCredit.length ? round2(sum(withCredit.map((d) => d.credited)) / withCredit.length) : 0,
    avgHeld: withClose.length ? round2(sum(withClose.map((d) => d.closing)) / withClose.length) : 0,
    zeroDays: withCredit.filter((d) => d.zero).length,
    sentDays: withSent.length, creditDays: withCredit.length,
  };
}

// ---- Business as on date (partners' check) ----
export type BizIn = {
  days: number;            // start date to as-on date, both counted
  opening: number;         // opening stock + crates on the start date
  topups: number;          // partners' top-ups up to the as-on date
  confirmedProfit: number; confirmedDays: number; // profit confirmed up to a date (before the app), and its days from the start
  appProfit: number; appDays: number;             // profit from bills in the app after that date, and the days that have bills
  missingDays: number;     // days after the confirmed date with no bills in the app: estimated at the average daily profit
  cratesHeld: number;      // closing crate balance x crate deposit
  expensePerMonth: number; investment: number; interestPerLakh: number; // per 30 days
};
/**
 * Should be in business = opening + top-ups + cumulative profit; less crates held = what should be in cash, pending, GCMMF balance
 * and stock. Expenses and interest (outside the profit) are per 30 days and come off "should be in business".
 */
export function businessCheck(x: BizIn) {
  const knownDays = x.confirmedDays + x.appDays;
  const avgProfit = knownDays ? (x.confirmedProfit + x.appProfit) / knownDays : 0;
  const estimate = avgProfit * x.missingDays;
  const profit = x.confirmedProfit + x.appProfit + estimate;
  const should = x.opening + x.topups + profit;
  const expenses = x.expensePerMonth * x.days / 30;
  const interest = (x.investment / 100000) * x.interestPerLakh * x.days / 30;
  return { avgProfit: round2(avgProfit), estimate: round2(estimate), profit: round2(profit), should: round2(should),
    balance: round2(should - x.cratesHeld), expenses: round2(expenses), interest: round2(interest),
    afterCosts: round2(should - expenses - interest), exact: x.missingDays === 0 };
}

// ---- bank messages from the WhatsApp group (Collections vs bank) ----
// Pujitha posts each Bank of India transfer in a WhatsApp group: a forwarded bank SMS / typed text, or a screenshot. Text is read
// here (a pasted message, several copied messages, or an exported chat .txt); screenshots go to the server's AI reader, which
// answers in TXN lines (parseBankAi). Every found transaction is shown to confirm before it is saved.
export type BankTxn = { at: number | null; dir: 'out' | 'in' | '?'; amount: number; to: string; utr: string; text: string };
const WA_HEAD = /^\[?(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?,?\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap]\.?\s?m\.?)?\]?\s*(?:-\s*)?(?:[^:\n]{1,40}:\s)?/i;
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function mkDate(d: number, m: number, y: number | null, now: number) {
  const yr = y == null ? new Date(now).getFullYear() : y < 100 ? 2000 + y : y;
  const t = new Date(yr, m - 1, d, 12).getTime(); // noon: inside that day whatever the time zone shifts
  return d >= 1 && d <= 31 && m >= 1 && m <= 12 && Number.isFinite(t) ? t : null;
}
/** Where the money went, from the text: GCMMF (also Amul / Gujarat Co-op / Kaira), HDFC, else ''. */
export function bankDest(text: string) {
  if (/gcmmf|gujarat\s*co[\s.-]*op|amul|kaira/i.test(text)) return 'GCMMF';
  if (/hdfc/i.test(text)) return 'HDFC';
  return '';
}
function oneTxn(text: string, at: number | null, now: number): BankTxn | null {
  const amt = text.match(/(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)/i) ?? text.match(/(?:amount|amt)\s*(?:of|:)?\s*([\d,]+(?:\.\d{1,2})?)/i);
  const amount = amt ? Number(amt[1].replace(/,/g, '')) : NaN;
  if (!(amount > 0)) return null;
  const dir = /debit|debited|\bdr\b|sent|paid|transferred|withdrawn|neft to|rtgs to|imps to/i.test(text) ? 'out'
    : /credit|credited|\bcr\b|received|deposited/i.test(text) ? 'in' : '?';
  const ref = text.match(/(?:utr|ref(?:erence)?|rrn|txn\s*id|transaction\s*id)\s*(?:no\.?|number|#)?\s*[:.\-]?\s*([A-Za-z0-9]{8,22})/i)
    ?? text.match(/\b(\d{12})\b/); // UPI / IMPS reference
  if (at == null) { // a date written in the bank text: 03-12-26, 03/12/2026, 03Dec26, 3 Dec 2026
    const d = text.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/);
    const w = text.match(/\b(\d{1,2})[\s-]?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s-]?(\d{2,4})?\b/i);
    at = d ? mkDate(+d[1], +d[2], +d[3], now) : w ? mkDate(+w[1], MON.indexOf(w[2].toLowerCase()) + 1, w[3] ? +w[3] : null, now) : null;
  }
  return { at, dir, amount: Math.round(amount * 100) / 100, to: bankDest(text), utr: ref?.[1] ?? '', text: text.trim().slice(0, 300) };
}
/** Pasted WhatsApp messages or an exported chat: one transaction per message that has an amount. */
export function parseBankText(raw: string, now = Date.now()): BankTxn[] {
  const msgs: { at: number | null; text: string }[] = [];
  for (const line of String(raw ?? '').replace(/\r/g, '').replace(/[‎‏]/g, '').split('\n')) {
    const h = line.match(WA_HEAD);
    if (h) msgs.push({ at: mkDate(+h[1], +h[2], h[3] ? +h[3] : null, now), text: line.slice(h[0].length) });
    else if (!msgs.length || (!line.trim() && msgs[msgs.length - 1].at == null)) msgs.push({ at: null, text: line });
    else msgs[msgs.length - 1].text += '\n' + line;
  }
  return msgs.map((m) => oneTxn(m.text, m.at, now)).filter((t): t is BankTxn => !!t);
}
/** One bank alert email (subject + body) is one transaction; date from the text, else when the mail came. */
export function parseBankMail(body: string, mailAt: number, now = Date.now()): BankTxn | null {
  const t = oneTxn(String(body ?? '').replace(/\s+/g, ' '), null, now);
  return t && { ...t, at: t.at ?? mailAt };
}
/** The AI reader's answer for screenshots: TXN|dd-mm-yyyy|DEBIT/CREDIT|amount|to or from|UTR */
export function parseBankAi(text: string, now = Date.now()): BankTxn[] {
  const out: BankTxn[] = [];
  for (const m of String(text ?? '').matchAll(/TXN\s*\|([^|\n]*)\|([^|\n]*)\|([^|\n]*)\|([^|\n]*)\|([^|\n]*)/gi)) {
    const amount = Number(m[3].replace(/[^\d.]/g, ''));
    if (!(amount > 0)) continue;
    const d = m[1].match(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
    const party = m[4].trim();
    out.push({ at: d ? mkDate(+d[1], +d[2], +d[3], now) : null, dir: /^d/i.test(m[2].trim()) ? 'out' : /^c/i.test(m[2].trim()) ? 'in' : '?',
      amount: Math.round(amount * 100) / 100, to: bankDest(party), utr: m[5].trim().replace(/[^A-Za-z0-9]/g, ''), text: party });
  }
  return out;
}
/** Already entered? Same UTR; else (no UTR on one side) the same amount on the same day. */
export function sameTransfer(t: { at: number | null; amount: number; utr: string }, x: { at: number; amount: number; note: string }) {
  if (t.utr && x.note.includes(t.utr)) return true;
  if (t.utr && /utr/i.test(x.note)) return false; // both have a UTR and they differ
  return t.at != null && Math.abs(t.amount - x.amount) < 0.005 && dayStart(t.at) === dayStart(x.at);
}


// ---- GCMMF indent ----
/** Packets -> what to order from GCMMF: whole crates when packets per crate is known (rounded up), else the packets. */
export function indentQty(packets: number, perCrate: number) {
  if (!(packets > 0)) return { packets: 0, crates: 0 };
  if (!(perCrate > 0)) return { packets: Math.ceil(packets), crates: 0 };
  const crates = Math.ceil(packets / perCrate - 1e-9);
  return { packets: crates * perCrate, crates };
}
/** Orders and indent side by side (1.46.40): `more` = packets being typed now, not saved yet (product id -> change). Short = the orders
 *  need more than the free stock + the indent; only told once an indent is typed. */
export function indentSums(rows: { id: number; per_crate: number; requested: number; free: number; indent: number }[], more: Map<number, number> = new Map()) {
  const r1 = (n: number) => Math.round(n * 10) / 10, typed = rows.some((r) => r.indent > 0), short: { id: number; packets: number }[] = [];
  let orders = 0, indent = 0;
  for (const r of rows) {
    const need = Math.max(0, r.requested + (more.get(r.id) ?? 0)), left = Math.round((need - r.free - r.indent) * 1000) / 1000;
    if (r.per_crate > 0) { orders += need / r.per_crate; indent += r.indent / r.per_crate; }
    if (typed && left > 0) short.push({ id: r.id, packets: left });
  }
  return { orders: r1(orders), indent: r1(indent), typed, short };
}
/** The indent as a WhatsApp message, in GCMMF's milk order form (26-Dec-2026: "product name as per app and quantity, that's all, no codes"):
 *  milk, then curd, then the rest; the number is crates (a product with no crate size says pkts). */
export function indentText(who: { name: string; no: string }, day: number, rows: { name: string; unit: string; category: string; per_crate: number; qty: number }[]) {
  const line = '-'.repeat(27), rank = (c: string) => { const i = ['Milk', 'Curd'].findIndex((x) => c.startsWith(x)); return i < 0 ? 2 : i; };
  const items = rows.filter((r) => r.qty > 0).sort((a, b) => rank(a.category) - rank(b.category) || a.name.localeCompare(b.name))
    .map((r) => `▪️ ${pname(r)}: ${r.per_crate > 0 ? Math.round((r.qty / r.per_crate) * 100) / 100 : `${r.qty} pkts`}`);
  return [`*MILK ORDER ${dayText(day)}*`, line, `👤 *AMD Name:* ${who.name}`, ...(who.no ? [`🆔 *Retailer No:* ${who.no}`] : []), line, '*Items Ordered:*', ...items].join('\n');
}

/**
 * The daily report for WhatsApp (1.46.59, client 1-Jan-2027: "alert messages in WhatsApp group regarding daily profit, differences"): one text for
 * the staff group (sales, collection, shortage and excess, what is pending) and one for the owners (the same, and profit, balances, the money
 * gap). Staff text never carries profit, a balance or who holds money. null = that figure is not known.
 */
export type ReportPerson = { who: string; counted: number; waiting: number; lines: { name: string; short: number }[] };
export type DailyReport = {
  day: number; final: boolean; bills: number; sales: number; collected: number; cash: number; upi: number; other: number; due: number;
  people: ReportPerson[]; gcmmf: { typed: boolean; extra: number; short: number }; staffCheck: string[];
  own: { ways: { label: string; amount: number }[]; billProfit: number; expected: number; realised: number; expenses: number; boi: number | null; central: number | null;
    gcmmf: number | null; gcmmfFinal: boolean; paidGcmmf: number; held: number; holders: { name: string; amount: number }[]; gap: number | null; check: string[] };
};
const reportRs = (n: number) => `${Math.round(n) < 0 ? '−' : ''}₹${Math.abs(Math.round(n)).toLocaleString('en-IN')}`;
export function dailyReportText(kind: 'staff' | 'owners', d: DailyReport) {
  const rs = reportRs, own = kind === 'owners', o = d.own, n3 = (n: number) => Math.round(Math.abs(n) * 1000) / 1000;
  const person = (p: ReportPerson) => {
    const off = p.lines.filter((x) => x.short).sort((a, b) => Math.abs(b.short) - Math.abs(a.short));
    if (!off.length) return [`*${p.who}*: ${!p.counted ? 'not counted yet' : p.waiting ? `OK so far, ${p.waiting} product${p.waiting > 1 ? 's' : ''} not counted` : 'OK ✅'}`];
    return [`*${p.who}*:${p.waiting ? ` (${p.waiting} product${p.waiting > 1 ? 's' : ''} not counted)` : ''}`, ...off.map((x) => `• ${x.name}: ${n3(x.short)} ${x.short > 0 ? 'short' : 'excess'}`)];
  };
  const g = d.gcmmf, paid = own ? o.ways.map((w) => `• ${w.label}: ${rs(w.amount)}`) : [d.cash ? `• Cash: ${rs(d.cash)}` : '', d.upi ? `• UPI: ${rs(d.upi)}` : '', d.other ? `• Cheque / bank: ${rs(d.other)}` : ''].filter(Boolean);
  const check = own ? [...d.staffCheck, ...o.check] : d.staffCheck;
  const out = [`*Daily report, ${dayText(d.day)}*${own ? ' (owners)' : ''}`];
  if (!d.final) out.push('⚠️ Final count not saved: figures can still change.');
  out.push('', `Sales: *${rs(d.sales)}* (${d.bills} bills)`, `Collected: *${rs(d.collected)}*`, ...paid, `Still to collect from shops: *${rs(d.due)}*`);
  if (own) out.push('', '*Profit*', `On the day's bills: *${rs(o.billProfit)}*`, `Expected on stock received: ${rs(o.expected)}`, `Realised: ${rs(o.realised)}`, `Expenses: ${o.expenses ? rs(o.expenses) : 'none entered'}`);
  out.push('', '*Shortage / excess (packets)*', ...(d.people.length ? d.people.flatMap(person) : ['Nothing counted yet']));
  if (g.typed && (g.extra || g.short)) out.push(`GCMMF sent: ${[g.short ? `${n3(g.short)} short` : '', g.extra ? `${n3(g.extra)} extra` : ''].filter(Boolean).join(', ')}`);
  if (own) out.push('', '*Money (as per app)*', `BOI: ${o.boi == null ? 'not known' : rs(o.boi)}`, `Central Bank: ${o.central == null ? 'not known' : rs(o.central)}`,
    `GCMMF${o.gcmmfFinal || o.gcmmf == null ? '' : ' (expected after tonight\'s bill)'}: ${o.gcmmf == null ? 'not known' : rs(o.gcmmf)}`, `Paid to GCMMF this day: ${o.paidGcmmf ? rs(o.paidGcmmf) : 'none entered'}`,
    `With people: ${rs(o.held)}`, ...o.holders.map((h) => `• ${h.name}: ${rs(h.amount)}`), o.gap == null ? 'Gap: none ✅' : o.gap > 0 ? `Gap, money not found: *${rs(o.gap)}*` : `Gap, bank has more than entered: *${rs(-o.gap)}*`);
  out.push('', ...(check.length ? ['*Please check*', ...check.map((x) => `• ${x}`)] : ['Nothing pending ✅']));
  return out.join('\n');
}

/**
 * Product name -> its name on the GCMMF bills: for every bill line matched to a product (by material code, else pack size + words),
 * the bill's exact description. The newest bill wins when a product appears on several. Only products whose name differs.
 */
export function billNameChanges<P extends { id: number; code: string; name: string; unit: string }>(products: P[], lines: BillLine[]) {
  // a product gets the CLOSEST bill line: same material code first, else the fewest extra words ("Gold" -> "Amul Gold 24x500 ml
  // Pouch", not "Amul Gold Special 24x500 ml Pouch"); among equals the newest bill (lines come newest first)
  const GENERIC = new Set(['amul', 'pouch', 'crate', 'carton', 'cup', 'tub', 'pack', 'ml', 'l', 'ltr', 'kg', 'gm', 'g', 'x']);
  const toks = (t: string) => t.toLowerCase().replace(/(\d)\s*x\s*(\d)/g, '$1 $2').split(/[^a-z]+/).filter((w) => w.length > 0 && !GENERIC.has(w));
  const best = new Map<number, { l: BillLine; score: number }>();
  for (const l of lines) {
    const p = matchLine(l, products);
    if (!p || !l.name.trim()) continue;
    const codeHit = hasCode(p, l.code);
    const mine = new Set(toks(`${p.name} ${p.unit}`));
    const score = codeHit ? -1 : toks(l.name).filter((w) => !mine.has(w)).length;
    const cur = best.get(p.id);
    if (!cur || score < cur.score) best.set(p.id, { l, score });
  }
  const out: { id: number; old: string; name: string; code: string }[] = [];
  for (const p of products) {
    const b = best.get(p.id);
    if (!b || p.name.trim() === b.l.name.trim()) continue;
    out.push({ id: p.id, old: `${p.name}${p.unit ? ' ' + p.unit : ''}`, name: b.l.name.trim(), code: b.l.code.trim() });
  }
  return out;
}

/** A GCMMF material code: letters then digits (FCLCP01, TONCP46, CUDCP113). The client's own short codes (G5, S001) are not. */
export const isGcmmfCode = (c: string) => { const cs = codesOf(c); return cs.length > 0 && cs.every((x) => /^[a-z]{4,6}\d{1,4}$/i.test(x)); };
/** A product's codes: GCMMF changes the material code of the same item now and then (CUDCP96 / CUDDP96), so one product keeps them all. */
export const codesOf = (c: string | null | undefined) => String(c ?? '').split(/[\s,/]+/).map((x) => x.trim()).filter(Boolean);
/** Does this product carry that code (any of its codes, any case)? */
export const hasCode = (p: { code: string }, code: string) => { const c = code.trim().toLowerCase(); return !!c && codesOf(p.code).some((x) => x.toLowerCase() === c); };
/** Codes joined back for storing: the old ones first, a new one added at the end once. */
export const addCode = (cur: string, code: string) => { const cs = codesOf(cur); const c = code.trim(); return !c || hasCode({ code: cur }, c) ? cs.join(' / ') : [...cs, c].join(' / '); };

// ---- shops' orders pasted from WhatsApp ("📦 MILK ORDER 2-12-2026 · Retailer No: 1034045 · ▪️ Gold 500ml: 21 ...") ----
/** Pack size in base units ("ml1000", "g450"): 500ml, 1L / 1 Lit / 1 Ltr, 6 Lit, 140g, 1kg; "24x500 ml" -> 500 ml. */
export function sizeKey(s: string): string | null {
  const t = String(s ?? '').toLowerCase().replace(/(\d+(?:\.\d+)?)\s*x\s*(?=\d)/g, '');
  const m = t.match(/(\d+(?:\.\d+)?)\s*(ml|litres?|liters?|lit|ltrs?|lt|l|kgs?|gms?|g)(?![a-z])/);
  if (!m) return null;
  const n = +m[1], u = m[2];
  return u === 'ml' ? `ml${n}` : /^l/.test(u) ? `ml${n * 1000}` : /^kg/.test(u) ? `g${n * 1000}` : `g${n}`;
}
const ORDER_NOISE = new Set(['amul', 'crate', 'crates', 'carton', 'pack', 'masti', 'ml', 'l', 'lit', 'litre', 'liter', 'ltr', 'lt', 'kg', 'kgs', 'g', 'gm', 'gms', 'x', 'per', 'litres']);
const SYN: Record<string, string> = { spl: 'special', dahi: 'curd', packet: 'pouch', pkt: 'pouch', ltr: 'l' };
const orderWords = (s: string) => String(s ?? '').toLowerCase().replace(/\d+(\.\d+)?\s*x\s*\d+(\.\d+)?/g, ' ').replace(/[^a-z]+/g, ' ').split(' ')
  .map((w) => SYN[w] ?? w).filter((w) => w.length > 1 && !ORDER_NOISE.has(w));
/**
 * Best product for an order line: same pack size (when both have one), every word of the line on the product (Gold Special needs
 * "special"; Curd 1kg Bucket needs "bucket"), fewest extra words ("Gold 500ml" -> Gold, not Gold Special). null = ask.
 */
export function matchOrderItem<P extends { id: number; name: string; unit: string }>(name: string, products: P[]): P | null {
  const ms = sizeKey(name), mw = orderWords(name.replace(/(\d+(?:\.\d+)?)\s*(ml|litres?|liters?|lit|ltrs?|lt|l|kgs?|gms?|g)(?![a-z])/i, ' '));
  if (!mw.length) return null;
  let best: P | null = null, bestScore = -Infinity;
  for (const p of products) {
    const ps = sizeKey(p.name) ?? sizeKey(p.unit);
    if (ms && ps && ms !== ps) continue;
    if (ms && !ps) continue;
    const pw = new Set(orderWords(p.name));
    if (!mw.every((w) => pw.has(w))) continue;
    const extra = [...pw].filter((w) => !mw.includes(w) && w !== 'pouch' && w !== 'small' && w !== 'milk').length;
    const score = -extra;
    if (score > bestScore) { best = p; bestScore = score; }
  }
  return best;
}
export type OrderMsg = { retailerNo: string; date: number | null; lines: { raw: string; name: string; qty: number; crates: boolean }[] };
/** One or many pasted WhatsApp messages -> orders. Plain numbers = packets, "crt" = crates. */
export function parseOrderMessages(text: string, now = Date.now()): OrderMsg[] {
  const out: OrderMsg[] = [];
  let cur: OrderMsg | null = null;
  const start = () => { cur = { retailerNo: '', date: null, lines: [] }; out.push(cur); return cur; };
  const lines = String(text ?? '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    let l = lines[i];
    const head = l.match(/^\s*\[?\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?,?\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:[ap]\.?\s?m\.?)?\]?\s*(?:-\s*)?[^:]{1,40}:\s*/i);
    if (head) { start(); l = l.slice(head[0].length); }                      // a new WhatsApp message
    if (/milk\s*order/i.test(l)) {
      const c: OrderMsg = cur && !(cur as OrderMsg).lines.length && !(cur as OrderMsg).retailerNo ? cur : start();
      const d = l.match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
      if (d) c.date = new Date(+d[3], +d[2] - 1, +d[1], 12).getTime();
      continue;
    }
    if (/retailer\s*no/i.test(l)) {
      const c = cur ?? start();
      const no = (l.match(/(\d{4,})/) ?? (lines[i + 1] ?? '').match(/^\s*(\d{4,})\s*$/))?.[1];
      if (no) { c.retailerNo = no; if (!l.match(/(\d{4,})/)) i++; }
      continue;
    }
    if (/amd\s*name|items\s*ordered|^\s*[-–—=_]{3,}\s*$/i.test(l)) continue;
    const t = l.replace(/[*_~▪️•●◦▫️🔹🔸📦👤🆔]/gu, ' ').replace(/^[\s\-–]+/, '').trim();
    const m = t.match(/^(.+?)[\s:.\-=]+(\d+(?:\.\d+)?)(?!\s*(?:ml|l|lit|litre|liter|ltr|lt|kgs?|gms?|g)\b)(?!\d)\s*(crts?|crates?|cr)?(?=[\s.,]|$)/i);
    if (!m || !/[a-z]/i.test(m[1])) continue;
    const c = cur ?? start();
    c.lines.push({ raw: t, name: m[1].replace(/[\s.:]+$/, '').trim(), qty: +m[2], crates: !!m[3] });
  }
  void now;
  return out.filter((o) => o.lines.length);
}

/** The pack to show after a product name: nothing when the (GCMMF bill) name already says that size ("Amul Taaza 24x500 ml Pouch" + "500 ml"). */
export const packTag = (p: { name: string; unit?: string | null }) => {
  const u = String(p.unit ?? '').trim(), n = sizeKey(p.name);
  return u && n && n === sizeKey(u) ? '' : u;
};
/** Product name as on the GCMMF bill, with the pack only when the name does not already say it. */
export const pname = (p: { name: string; unit?: string | null }) => { const u = packTag(p); return u ? `${p.name} ${u}` : p.name; };

/** The name for a tight list: no "Amul" in front, no "Crate" at the end. */
export const shortName = (p: { name: string; unit?: string | null }) => pname(p).replace(/^amul /i, '').replace(/ crate$/i, '');

// ---- GST tax invoice (1.44.0) ----
/**
 * HSN and GST % of a product for the GST tax invoice. From its last GCMMF bill when known; else from its name / category (dairy after
 * GST 2.0, as GCMMF bills them): plain milk, cream, paneer 0 %; curd, buttermilk, lassi, butter, ghee, cheese, flavoured milk, milk powder,
 * sweets, ice cream 5 %. `known` = it came from a bill.
 */
export function taxOf(p: { name: string; category?: string; hsn?: string; gst?: number | null }): { hsn: string; gst: number; known: boolean } {
  // the GCMMF bill told us (1.44.0): HSN + GST % saved on the product when its bill was received
  if (p.hsn && p.gst != null && p.gst >= 0) return { hsn: p.hsn, gst: p.gst, known: true };
  const n = p.name.toLowerCase(), c = (p.category ?? '').toLowerCase();
  const r = (hsn: string, gst: number) => ({ hsn: p.hsn || hsn, gst, known: false });
  if (/ice ?cream|\bic\b|frozen dessert|kulfi|\bcone\b|sundae|tricone|cassata|\bfp\b/.test(n) || /ice cream/.test(c)) return r('2105', 5);
  if (/chocolate|choco|\bchoc\b|wafer|compound|cocoa|milk minis|marzipan/.test(n) && !/kool|shake|drink|cookie|spread|lassi/.test(n) || /chocolate/.test(c) && !/\bmilk \d|\btp\b|pouch/.test(n)) return r('1806', 5);
  if (/cookie|rusk|toast|nankhatai|cake|bread|khakhra/.test(n) || /bakery/.test(c)) return r('1905', 5);
  if (/laddoo|laddu|burfi|barfi|peda|mysore pak|katri|rasmalai|ras malai|gulab|rosogolla|kheer|basundi|sweet/.test(n) || /sweets/.test(c)) return r('2106', 5);
  if (/paneer|chena/.test(n) && !/nugget|samosa|paratha|tikka/.test(n)) return r('0406', 0);
  if (/cheese|mozzarella|cheddar|gouda|emmental/.test(n)) return r('0406', 5);
  if (/ghee/.test(n)) return r('0405', 5);
  if (/margarine|delicious/.test(n)) return r('1517', 5);
  if (/butter(?!milk)|fat spread/.test(n) && !/cookie|toast|cake|buttery|choco/.test(n)) return r('0405', 5);
  if (/curd|dahi|yogurt|yoghurt|buttermilk|lassi|chaas|shrikhand|amrakhand|mishti/.test(n)) return r('0403', 5);
  if (/powder|\bsmp\b|whitener|creamer|amulya|sagar|spray|nutramul|\bscm\b|condensed|mithaimate/.test(n) || /powder/.test(c)) return r('0402', 5);
  if (/peanut|spread/.test(n)) return r('2008', 5);
  if (/cream/.test(n)) return r('0401', 0);
  if (/seltzer|\bcola\b|aerated/.test(n)) return r('2202', 40);
  if (/kool|badam|shake|flav|kesar|haldi|coffee|caf[eé]|smoothie|protein|fruit|seltzer/.test(n) || /badam|beverage/.test(c)) return r('2202', 5);
  if (/milk|taaza|gold|shakti|moti|toned|slim|buffalo/.test(n) || c === 'milk' || /milk & cream/.test(c)) return r('0401', 0);
  return { hsn: p.hsn || '', gst: 5, known: false };
}

/** One GST invoice line. Rates include GST (as on shop bills): taxable = amount / (1 + GST). */
export type GstLine = { name: string; hsn: string; gst: number; qty: number; unit: string; rate: number; amount: number; taxable: number };
export type GstSlab = { gst: number; taxable: number; cgst: number; sgst: number; igst: number };
export function gstInvoice(lines: { name: string; hsn: string; gst: number; qty: number; unit: string; rate: number }[], interstate = false) {
  const out: GstLine[] = lines.filter((l) => l.qty > 0).map((l) => { const amount = round2(l.qty * l.rate); return { ...l, amount, taxable: round2(amount / (1 + l.gst / 100)) }; });
  const by = new Map<number, number>();
  for (const l of out) by.set(l.gst, round2((by.get(l.gst) ?? 0) + l.taxable));
  const slabs: GstSlab[] = [...by].sort((a, b) => a[0] - b[0]).map(([gst, taxable]) => {
    const half = round2(taxable * gst / 200), all = round2(taxable * gst / 100);
    return interstate ? { gst, taxable, cgst: 0, sgst: 0, igst: all } : { gst, taxable, cgst: half, sgst: half, igst: 0 };
  });
  const taxable = round2(slabs.reduce((a, s) => a + s.taxable, 0));
  const cgst = round2(slabs.reduce((a, s) => a + s.cgst, 0)), sgst = round2(slabs.reduce((a, s) => a + s.sgst, 0)), igst = round2(slabs.reduce((a, s) => a + s.igst, 0));
  const exact = round2(taxable + cgst + sgst + igst), total = Math.round(exact);
  return { lines: out, slabs, taxable, cgst, sgst, igst, tax: round2(cgst + sgst + igst), round: round2(total - exact), total };
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const w99 = (n: number) => (n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : ''));
const w999 = (n: number) => (n >= 100 ? ONES[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' : '') : '') + w99(n % 100);
/** Indian words: 73015 -> "Seventy Three Thousand Fifteen", 241.66 -> "Two Hundred Forty One and Sixty Six paise". */
export function inWords(x: number) {
  let n = Math.floor(x + 1e-9); const paise = Math.round((x - n) * 100);
  const parts: string[] = [];
  for (const [d, t] of [[1e7, 'Crore'], [1e5, 'Lakh'], [1e3, 'Thousand']] as [number, string][]) if (n >= d) { parts.push(w999(Math.floor(n / d)) + ' ' + t); n %= d; }
  if (n) parts.push(w999(n));
  return (parts.join(' ') || 'Zero') + (paise ? ` and ${w99(paise)} paise` : '');
}

/** GST state code -> name (first 2 digits of a GSTIN). */
export const GST_STATES: Record<string, string> = { '37': 'Andhra Pradesh', '36': 'Telangana', '33': 'Tamil Nadu', '29': 'Karnataka', '32': 'Kerala', '21': 'Odisha', '27': 'Maharashtra', '24': 'Gujarat', '07': 'Delhi', '22': 'Chhattisgarh' };
export const gstinOk = (g: string) => /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g.trim().toUpperCase());
/** Indian financial year of a date: 16-Dec-2026 -> "26-27". */
export function finYear(t: number) { const d = new Date(t), y = d.getFullYear() - (d.getMonth() < 3 ? 1 : 0); return `${String(y % 100).padStart(2, '0')}-${String((y + 1) % 100).padStart(2, '0')}`; }
