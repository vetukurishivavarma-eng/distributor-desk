// Pure logic, no React / no native imports, so scripts/check.ts can run it in Node.

export type Row = Record<string, unknown>;

export type ProductIn = { code: string; name: string; category: string; unit: string; price: number; mrp: number; stock: number | null };
export type RetailerIn = { code: string; name: string; phone: string; area: string; openingDue: number };

const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Header aliases seen on GCMMF / distributor sheets. First alias that matches a column wins.
const PRODUCT_COLS = {
  code: ['materialcode', 'material', 'itemcode', 'productcode', 'sku', 'code', 'matcode'],
  name: ['materialdescription', 'description', 'productname', 'itemname', 'product', 'item', 'name', 'particulars'],
  category: ['category', 'group', 'productgroup', 'brand', 'segment'],
  unit: ['pack', 'packsize', 'unit', 'uom', 'size'],
  price: ['distributorprice', 'dbprice', 'dp', 'rate', 'netrate', 'retailerprice', 'rlp', 'price', 'sellingprice', 'billingrate'],
  mrp: ['mrp', 'maxretailprice'],
  stock: ['stock', 'qty', 'quantity', 'openingstock', 'closingstock'],
} as const;

const RETAILER_COLS = {
  code: ['retailercode', 'customercode', 'partycode', 'code'],
  name: ['retailername', 'shopname', 'customername', 'partyname', 'shop', 'customer', 'party', 'name'],
  phone: ['whatsapp', 'whatsappno', 'mobile', 'mobileno', 'phone', 'phoneno', 'contact', 'contactno'],
  area: ['area', 'route', 'beat', 'locality', 'address', 'location'],
  openingDue: ['openingdue', 'opening', 'openingbalance', 'balance', 'due', 'outstanding', 'pending'],
} as const;

/** Map our field -> the sheet's actual header key. Exact alias match beats substring match. */
export function mapHeaders<K extends string>(headers: string[], cols: Record<K, readonly string[]>): Partial<Record<K, string>> {
  const out: Partial<Record<K, string>> = {};
  const used = new Set<string>();
  const hs = headers.map((h) => ({ h, n: norm(h) }));
  for (const pass of ['exact', 'contains'] as const) {
    for (const field of Object.keys(cols) as K[]) {
      if (out[field]) continue;
      for (const alias of cols[field]) {
        const hit = hs.find(({ h, n }) => !used.has(h) && (pass === 'exact' ? n === alias : n.includes(alias)));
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
  for (let i = 0; i < Math.min(grid.length, 25); i++) {
    const m = mapHeaders(grid[i].map(str), cols) as Record<string, string | undefined>;
    if (required.every((f) => m[f])) return i;
  }
  return -1;
}

export function gridToRows(grid: unknown[][], headerIdx: number): Row[] {
  const headers = grid[headerIdx].map(str);
  return grid.slice(headerIdx + 1).map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i]])));
}

export type Parsed<T> = { items: T[]; skipped: number; error?: string };

export function parseProducts(grid: unknown[][]): Parsed<ProductIn> {
  const hi = findHeaderRow(grid, PRODUCT_COLS, ['name', 'price']);
  if (hi < 0) return { items: [], skipped: 0, error: 'Could not find a header row with a product name and a price/rate column.' };
  const rows = gridToRows(grid, hi);
  const m = mapHeaders(grid[hi].map(str), PRODUCT_COLS);
  const items: ProductIn[] = [];
  let skipped = 0;
  for (const r of rows) {
    const name = str(r[m.name!]);
    const price = num(r[m.price!]);
    if (!name || !(price >= 0)) { if (name || str(r[m.price!])) skipped++; continue; }
    const stock = m.stock ? num(r[m.stock]) : NaN;
    items.push({
      code: m.code ? str(r[m.code]) : '',
      name,
      category: m.category ? str(r[m.category]) : '',
      unit: m.unit ? str(r[m.unit]) : '',
      price: round2(price),
      mrp: m.mrp && num(r[m.mrp]) >= 0 ? round2(num(r[m.mrp])) : 0,
      stock: Number.isFinite(stock) ? stock : null,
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
  for (const r of rows) {
    const name = str(r[m.name!]);
    if (!name) { if (Object.values(r).some((v) => str(v))) skipped++; continue; }
    const due = m.openingDue ? num(r[m.openingDue]) : NaN;
    items.push({
      code: m.code ? str(r[m.code]) : '',
      name,
      phone: m.phone ? normalizePhone(str(r[m.phone])) : '',
      area: m.area ? str(r[m.area]) : '',
      openingDue: Number.isFinite(due) ? round2(due) : 0,
    });
  }
  return { items, skipped };
}

export type Existing = { id: number; code: string; name: string; unit: string; price: number; mrp: number };
export type PriceChange = { id: number; name: string; code: string; oldPrice: number; newPrice: number; oldMrp: number; newMrp: number; stock: number | null };
export type PriceDiff = { changed: PriceChange[]; added: ProductIn[]; unchanged: number };

/**
 * Match incoming rows to existing products: by code, else by name + pack, else by name alone when that name is unique
 * (a partial sheet may lack the pack column). Same name in two packs without codes stays two products.
 */
export function diffProducts(existing: Existing[], incoming: ProductIn[]): PriceDiff {
  const byCode = new Map<string, Existing>();
  const byNameUnit = new Map<string, Existing>();
  const byName = new Map<string, Existing[]>();
  for (const e of existing) {
    if (e.code) byCode.set(norm(e.code), e);
    byNameUnit.set(norm(e.name) + '|' + norm(e.unit), e);
    byName.set(norm(e.name), [...(byName.get(norm(e.name)) ?? []), e]);
  }
  const changed: PriceChange[] = [];
  const added: ProductIn[] = [];
  const seen = new Set<string>();
  let unchanged = 0;
  for (const p of incoming) {
    const k = p.code ? 'c:' + norm(p.code) : 'n:' + norm(p.name) + '|' + norm(p.unit);
    if (seen.has(k)) continue; // duplicate row in the sheet: first one wins
    seen.add(k);
    const sameName = byName.get(norm(p.name)) ?? [];
    const e = (p.code && byCode.get(norm(p.code))) || byNameUnit.get(norm(p.name) + '|' + norm(p.unit))
      || (sameName.length === 1 && (!p.unit || !sameName[0].unit) ? sameName[0] : undefined);
    if (!e || seen.has('id:' + e.id)) { if (!e) added.push(p); continue; }
    seen.add('id:' + e.id);
    const newMrp = p.mrp || e.mrp;
    if (e.price !== p.price || e.mrp !== newMrp) {
      changed.push({ id: e.id, name: e.name, code: e.code, oldPrice: e.price, newPrice: p.price, oldMrp: e.mrp, newMrp, stock: p.stock });
    } else unchanged++;
  }
  return { changed, added, unchanged };
}

export const round2 = (n: number) => Math.round(n * 100) / 100;

export function due(openingDue: number, ordersTotal: number, paymentsTotal: number) {
  return round2(openingDue + ordersTotal - paymentsTotal);
}

/** Indian mobile -> 91XXXXXXXXXX (what wa.me wants). Returns '' if it isn't a usable number. */
export function normalizePhone(raw: string): string {
  let d = String(raw).replace(/\.0+$/, '').replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 10) d = '91' + d;
  return /^91[6-9]\d{9}$/.test(d) ? d : '';
}

export const inr = (n: number) =>
  '₹' + (Math.round(n * 100) / 100).toLocaleString('en-IN', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });

export type Line = { name: string; unit: string; qty: number; price: number };

export function orderText(shop: string, biz: string, orderNo: number, date: string, lines: Line[], balance: number) {
  const total = round2(lines.reduce((s, l) => s + l.qty * l.price, 0));
  return [
    `*${biz}*`,
    `Order #${orderNo} · ${date}`,
    `Dear ${shop},`,
    '',
    ...lines.map((l) => `• ${l.name}${l.unit ? ' (' + l.unit + ')' : ''} × ${l.qty} = ${inr(l.qty * l.price)}`),
    '',
    `*Order total: ${inr(total)}*`,
    `Total balance due: ${inr(balance)}`,
    '',
    'Thank you!',
  ].join('\n');
}

export function reminderText(shop: string, biz: string, balance: number, lastPayment?: { amount: number; date: string }) {
  return [
    `Dear ${shop},`,
    '',
    `This is a gentle reminder from *${biz}*.`,
    `Your outstanding balance is *${inr(balance)}*.`,
    lastPayment ? `Last payment received: ${inr(lastPayment.amount)} on ${lastPayment.date}.` : '',
    '',
    'Kindly arrange the payment at the earliest. Thank you!',
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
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
