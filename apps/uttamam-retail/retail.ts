// The shop's rules. Every entry is one small record ("op") that is never changed: the server keeps them all in order, and each phone
// works out stock, bills and cash by going through them. So two phones agree, a phone can sell without internet, and nothing is lost with a phone.
export type Payment = 'Cash' | 'UPI';
export type SaleLine = { pid: string; name: string; qty: number; mrp: number; rate: number }; // money in paise
import { billCheck, billUnits, matchLine } from '../../src/logic.ts';

/** What a product is. Pid "d…" = from Distributor Desk's list (name, MRP and rate always as they are there); "own-…" = added in the shop. */
export type Item = { pid: string; name: string; code: string; group: string; mrp: number; rate: number };
type Base = { id: string; at: number };
export type Op = Base & (
  | { type: 'receive'; lines: (Item & { qty: number })[]; bill?: { supplier: string; no: string; total: number; desk?: string }; names?: Record<string, string> } // `names`: what a supplier's bill calls a product -> pid; packets that came to the shop, whoever they were bought from
  | { type: 'sale'; payment: Payment; reference: string; lines: SaleLine[] }
  | { type: 'return'; saleId: string; pid: string; qty: number; restock: boolean }
  | ({ type: 'product' } & Item) // a product of the shop's own, new or changed
  | { type: 'count'; lines: (Item & { was: number; counted: number })[] }
  | { type: 'close'; day: string; opening: number; counted: number; expected: number }
  | { type: 'reopen'; day: string }
  | { type: 'sendback'; why: Why; lines: (Item & { qty: number })[] } // packets sent back to the stock point: off the shelf at once
  | { type: 'taken'; ref: string; got: Record<string, number>; cancel?: boolean }); // what the stock point counted (written by the server), or the shop cancelled it: the rest is the shop's again
type OpOf<T extends Op['type']> = Extract<Op, { type: T }>;
export type Product = Item & { stock: number };
export type Sale = { id: string; no: number; day: string; at: number; payment: Payment; reference: string; lines: SaleLine[] };
export type Return = { saleId: string; day: string; pid: string; qty: number; restock: boolean };
export const WHYS = ['Returned good', 'Leaked', 'Spoiled / expired'] as const;
export type Why = typeof WHYS[number];
export type Sent = { id: string; at: number; day: string; why: Why; lines: (Item & { qty: number })[]; got?: Record<string, number>; cancel?: boolean };
export type Close = { day: string; opening: number; counted: number; expected: number; at: number };
export type Retail = { nextNo: number; products: Product[]; sales: Sale[]; bills: { supplier: string; no: string; total: number; day: string; at: number }[]; names: Record<string, string>; returns: Return[]; closes: Close[]; sent: Sent[] };

export const initialRetail = (): Retail => ({ nextNo: 1, products: [], sales: [], bills: [], names: {}, returns: [], closes: [], sent: [] });
export const newId = () => `${Date.now().toString(36)}-${[0, 1, 2].map(() => Math.random().toString(36).slice(2, 10)).join('')}`;
// India has one time zone and no summer time: worked out by hand, so it never depends on the phone's setting
export const dayKey = (at = Date.now()) => new Date(at + 5.5 * 3600e3).toISOString().slice(0, 10);

export function paise(input: string) {
  const value = input.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(value)) throw new Error('Enter a rupee amount with up to two decimal places.');
  const [whole, fraction = ''] = value.split('.');
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(amount) || amount > 100_000_000) throw new Error('Enter an amount up to ₹10,00,000.');
  return amount;
}
export function packets(input: string, allowZero = false) {
  const qty = Number(input.trim());
  if (!/^\d+$/.test(input.trim()) || qty > 100_000 || (!allowZero && qty === 0)) throw new Error(`Enter a whole quantity from ${allowZero ? 0 : 1} to 1,00,000.`);
  return qty;
}

// ---- going through the entries ----
function step(s: Retail, op: Op) {
  const day = dayKey(op.at), p = (pid: string) => s.products.find((x) => x.pid === pid);
  const put = ({ pid, name, code, group, mrp, rate }: Item) => {
    const cur = p(pid);
    if (cur) return Object.assign(cur, { name, code, group, mrp, rate });
    s.products.push({ pid, name, code, group, mrp, rate, stock: 0 });
    return s.products[s.products.length - 1];
  };
  if (op.type === 'product') put(op);
  else if (op.type === 'receive') {
    for (const l of op.lines) put(l).stock += l.qty;
    if (op.bill) s.bills.push({ ...op.bill, day, at: op.at });
    Object.assign(s.names, op.names);
  }
  if (op.type === 'sale') {
    s.sales.push({ id: op.id, no: s.nextNo++, day, at: op.at, payment: op.payment, reference: op.reference, lines: op.lines });
    for (const l of op.lines) { const x = p(l.pid); if (x) x.stock -= l.qty; }
  } else if (op.type === 'return') {
    s.returns.push({ saleId: op.saleId, day, pid: op.pid, qty: op.qty, restock: op.restock });
    const x = p(op.pid); if (x && op.restock) x.stock += op.qty;
  } else if (op.type === 'count') for (const l of op.lines) put(l).stock += l.counted - l.was; // the difference: a sale on another phone meanwhile still counts
  else if (op.type === 'close') { if (!s.closes.some((c) => c.day === op.day)) s.closes.push({ day: op.day, opening: op.opening, counted: op.counted, expected: op.expected, at: op.at }); }
  else if (op.type === 'sendback') { for (const l of op.lines) put(l).stock -= l.qty; s.sent.push({ id: op.id, at: op.at, day, why: op.why, lines: op.lines }); }
  else if (op.type === 'taken') {
    const x = s.sent.find((y) => y.id === op.ref && !y.got);
    if (x) { x.got = op.got; x.cancel = op.cancel; for (const l of x.lines) put(l).stock += l.qty - (op.got[l.pid] ?? 0); }
  }
  else if (op.type === 'reopen') s.closes = s.closes.filter((c) => c.day !== op.day);
}
/** The shop after these entries (the given state is not changed). */
export function after(state: Retail, ops: Op[]): Retail {
  if (!ops.length) return state;
  const s = JSON.parse(JSON.stringify(state)) as Retail;
  for (const op of ops) step(s, op);
  return s;
}
/** What a phone keeps: two months of bills (the server keeps everything). */
export function trim(s: Retail, at = Date.now()): Retail {
  const from = dayKey(at - 62 * 864e5);
  return { ...s, sales: s.sales.filter((x) => x.day >= from), bills: s.bills.filter((x) => x.day >= from), returns: s.returns.filter((x) => x.day >= from), closes: s.closes.filter((x) => x.day >= from), sent: s.sent.filter((x) => !x.got || x.day >= from) };
}

/** The shop with Distributor Desk's list on top: names, MRP and rates as they are there now, stock and own products from the shop. */
export function withList(s: Retail, list: Item[]): Retail {
  const here = new Map(s.products.map((p) => [p.pid, p])), listed = new Set(list.map((i) => i.pid));
  return { ...s, products: [...list.map((i) => ({ ...i, stock: here.get(i.pid)?.stock ?? 0 })), ...s.products.filter((p) => !listed.has(p.pid))] };
}

// ---- making an entry: checked here, against what this phone knows ----
export const closedOn = (s: Retail, at: number) => s.closes.find((c) => c.day === dayKey(at));
function open(s: Retail, at: number) { if (closedOn(s, at)) throw new Error('This day is closed.'); }
const product = (s: Retail, pid: string) => { const p = s.products.find((x) => x.pid === pid); if (!p) throw new Error('That product is not in this shop.'); return p; };
export const isOwn = (p: { pid: string }) => p.pid.startsWith('own-');
const itemOf = ({ pid, name, code, group, mrp, rate }: Item): Item => ({ pid, name, code, group, mrp, rate });
const typed = (q: Record<string, string>) => Object.entries(q).filter(([, v]) => v.trim() !== '');
const base = (at: number): Base => ({ id: newId(), at });

export function sale(s: Retail, at: number, cart: Record<string, string>, payment: Payment, reference = ''): OpOf<'sale'> {
  open(s, at);
  const lines = Object.entries(cart).filter(([, q]) => q.trim() !== '' && Number(q) !== 0).map(([pid, q]) => {
    const p = product(s, pid), qty = packets(q);
    if (!p.mrp) throw new Error(`${p.name} has no MRP yet: ${isOwn(p) ? 'type it in Stock → Edit' : 'add it in Distributor Desk'}.`);
    if (qty > p.stock) throw new Error(`Only ${Math.max(0, p.stock)} in stock: ${p.name}.`);
    return { pid, name: p.name, qty, mrp: p.mrp, rate: p.rate };
  });
  if (!lines.length) throw new Error('Type the packets first.');
  return { ...base(at), type: 'sale', payment, reference: payment === 'UPI' ? reference.trim().slice(0, 60) : '', lines };
}
export const returnedQty = (s: Retail, saleId: string, pid: string) => s.returns.reduce((n, r) => n + (r.saleId === saleId && r.pid === pid ? r.qty : 0), 0);
export function giveBack(s: Retail, at: number, saleId: string, pid: string, input: string, restock: boolean): OpOf<'return'> {
  open(s, at);
  const qty = packets(input), line = s.sales.find((x) => x.id === saleId)?.lines.find((l) => l.pid === pid);
  if (!line) throw new Error('This product is not on the bill.');
  if (qty > line.qty - returnedQty(s, saleId, pid)) throw new Error('The return is more than what is left on the bill.');
  return { ...base(at), type: 'return', saleId, pid, qty, restock };
}
/** Packets that came to the shop, all typed in one go. */
export function receive(s: Retail, at: number, got: Record<string, string>): OpOf<'receive'> {
  open(s, at);
  const lines = typed(got).filter(([, v]) => Number(v) !== 0).map(([pid, v]) => ({ ...itemOf(product(s, pid)), qty: packets(v) }));
  if (!lines.length) throw new Error('Type the packets that came first.');
  return { ...base(at), type: 'receive', lines };
}
/** Packets of Distributor Desk's list sent back to the stock point. They wait there until it counts and accepts them. */
export function sendBack(s: Retail, at: number, back: Record<string, string>, why: Why): OpOf<'sendback'> {
  open(s, at);
  const lines = typed(back).filter(([, v]) => Number(v) !== 0).map(([pid, v]) => {
    const p = product(s, pid), qty = packets(v);
    if (isOwn(p)) throw new Error(`${p.name} did not come from the stock point.`);
    if (qty > p.stock) throw new Error(`Only ${Math.max(0, p.stock)} in stock: ${p.name}.`);
    return { ...itemOf(p), qty };
  });
  if (!lines.length) throw new Error('Type the packets going back first.');
  return { ...base(at), type: 'sendback', why, lines };
}
export function cancelBack(s: Retail, at: number, id: string): OpOf<'taken'> {
  open(s, at);
  if (!s.sent.some((x) => x.id === id && !x.got)) throw new Error('The stock point already accepted this return.');
  return { ...base(at), type: 'taken', ref: id, got: {}, cancel: true };
}
/** The shelf counted: only the products typed change. */
export function count(s: Retail, at: number, shelf: Record<string, string>): OpOf<'count'> {
  open(s, at);
  const lines = typed(shelf).map(([pid, v]) => { const p = product(s, pid); return { ...itemOf(p), was: p.stock, counted: packets(v, true) }; });
  if (!lines.length) throw new Error('Type the counted packets first.');
  return { ...base(at), type: 'count', lines };
}
/** A product that is not in Distributor Desk's list. */
export function ownProduct(s: Retail, at: number, f: { pid?: string; name: string; code: string; group: string; mrp: string; rate: string }): OpOf<'product'> {
  open(s, at);
  const name = f.name.trim(), code = f.code.trim().toUpperCase(), low = name.toLowerCase();
  if (name.length < 2) throw new Error('Enter the product name.');
  const same = s.products.find((p) => p.pid !== f.pid && (p.name.toLowerCase() === low || (code && p.code.toUpperCase() === code)));
  if (same) throw new Error(`${same.name} is already in the list${isOwn(same) ? '' : ' from Distributor Desk'}.`);
  const mrp = paise(f.mrp), rate = paise(f.rate), b = base(at);
  if (!mrp) throw new Error('Enter the printed MRP.');
  return { ...b, type: 'product', pid: f.pid ?? `own-${b.id}`, name, code, group: f.group.trim() || 'Other', mrp, rate };
}
export function closeDay(s: Retail, at: number, openingInput: string, countedInput: string): OpOf<'close'> {
  open(s, at);
  const day = dayKey(at), opening = paise(openingInput), counted = paise(countedInput);
  return { ...base(at), type: 'close', day, opening, counted, expected: opening + summary(s, day).cash };
}
export const reopen = (at: number): OpOf<'reopen'> => ({ ...base(at), type: 'reopen', day: dayKey(at) });

// ---- figures ----
export const saleTotal = (x: { lines: SaleLine[] }) => x.lines.reduce((t, l) => t + l.qty * l.mrp, 0);
export function summary(s: Retail, day: string) {
  let cash = 0, upi = 0, margin = 0, refunds = 0, bills = 0;
  const sales = new Map(s.sales.map((x) => [x.id, x]));
  for (const x of s.sales) {
    if (x.day !== day) continue;
    bills++;
    if (x.payment === 'Cash') cash += saleTotal(x); else upi += saleTotal(x);
    margin += x.lines.reduce((t, l) => t + l.qty * (l.mrp - l.rate), 0);
  }
  for (const r of s.returns) {
    const x = r.day === day ? sales.get(r.saleId) : undefined, l = x?.lines.find((i) => i.pid === r.pid);
    if (!x || !l) continue;
    const back = r.qty * l.mrp;
    refunds += back;
    if (x.payment === 'Cash') cash -= back; else upi -= back;
    margin -= back - (r.restock ? r.qty * l.rate : 0);
  }
  return { bills, cash, upi, margin, refunds, net: cash + upi };
}

// ---- a bill Distributor Desk made to this shop: waits here until the counter counted the packets and accepted it ----
export type DeskBill = { id: string; at: number; total: number; lines: (Item & { qty: number })[] };
/** The packets counted against the bill (`got` per product, not typed = as billed) go into the shop's stock, once. More than billed is not taken. */
export function acceptBill(s: Retail, at: number, b: DeskBill, got: Record<string, string>): OpOf<'receive'> {
  open(s, at);
  if (s.bills.some((x) => x.no === b.id && x.total === b.total)) throw new Error(`Bill ${b.id} is already in stock.`);
  const lines = b.lines.map((l) => {
    const qty = packets(got[l.pid] ?? String(l.qty), true);
    if (qty > l.qty) throw new Error(`${l.name}: the bill says ${l.qty}. Ask the stock point to correct the bill if more came.`);
    return { ...itemOf(l), qty };
  }).filter((l) => l.qty > 0);
  if (!lines.length) throw new Error('Nothing came on this bill: ask the stock point to delete it.');
  return { ...base(at), type: 'receive', lines, bill: { supplier: 'Distributor Desk', no: b.id, total: b.total, desk: b.id } };
}
/** Packets billed but not counted. */
export const billShort = (b: DeskBill, got: Record<string, string>) => b.lines.reduce((a, l) => a + Math.max(0, l.qty - (Number(got[l.pid] ?? l.qty) || 0)), 0);

// ---- a supplier's bill, scanned or as a PDF ----
type Line = { code: string; name: string; mrp: number; units_per_case: number; qty: number; qty_unit: string; rate: number; amount: number; tax: number };
export type ReadBill = { exact: boolean; warnings: string[]; invoices: { supplier: string; bill_no: string; bill_date: string; total: number; items: Line[] }[] };
export type DraftRow = { line: Line; qty: string; pid: string | null; skip: boolean };
export type Draft = { supplier: string; no: string; date: string; total: number; warnings: string[]; rows: DraftRow[] };
const plain = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, '');
const asDesk = (ps: Product[]) => ps.map((p, id) => ({ id, pid: p.pid, code: p.code, name: p.name, unit: '', mrp: p.mrp / 100, cost: p.rate / 100 }));
/** What was read, each line with the product it goes to (null = the person chooses). */
export function drafts(s: Retail, b: ReadBill): Draft[] {
  const ps = asDesk(s.products), known = new Set(s.products.map((p) => p.pid));
  return b.invoices.map((v) => ({
    supplier: v.supplier, no: v.bill_no, date: v.bill_date, total: Math.round(v.total * 100), warnings: b.warnings,
    rows: v.items.map((line) => {
      const said = s.names[plain(line.name)];
      return { line, qty: String(billUnits(line)), pid: said && known.has(said) ? said : matchLine({ ...line, code: line.code ?? '' }, ps)?.pid ?? null, skip: false };
    }),
  }));
}
/** Everything to compare with the paper before adding: `line` -1 = the whole bill. */
export function draftIssues(s: Retail, d: Draft): { line: number; text: string }[] {
  const ps = asDesk(s.products), at = new Map(ps.map((p) => [p.pid, p])), out: { line: number; text: string }[] = [];
  const c = billCheck({ items: d.rows.map((r) => r.line), total: d.total / 100, other: true }, d.rows.map((r) => (r.skip || !r.pid ? null : at.get(r.pid) ?? null)), ps, null);
  for (const i of c.issues) if (i.line >= 0) out.push({ ...i, text: i.text.replace('last time', 'in the list') });
  d.rows.forEach((r, line) => { if (!r.skip && !/^\d+$/.test(r.qty.trim())) out.push({ line, text: 'type whole packets' }); });
  if (d.warnings.length) for (const w of d.warnings) out.push({ line: -1, text: w.replace(/!=/g, 'is not') });
  else if (c.totalOk === false) out.push({ line: -1, text: `the lines add up to ${c.sum}, the bill total is ${d.total / 100}` });
  const like = s.bills.find((b) => b.total === d.total || b.no === d.no);
  if (like) out.push({ line: -1, text: `a bill ${like.no} of ₹${like.total / 100} was already added on ${like.day.split('-').reverse().join('-')}: is this the same one?` });
  return out;
}
/** The checked bill into the shop's stock. */
export function receiveBill(s: Retail, at: number, d: Draft): OpOf<'receive'> {
  if (s.bills.some((b) => b.no === d.no && b.total === d.total)) throw new Error(`Bill ${d.no} is already in stock.`);
  const got: Record<string, string> = {}, names: Record<string, string> = {};
  for (const r of d.rows) {
    if (r.skip) continue;
    if (!r.pid) throw new Error(`Choose the product for ${r.line.name}, or leave it out.`);
    const p = product(s, r.pid);
    got[r.pid] = String(Number(got[r.pid] ?? 0) + packets(r.qty, true));
    if (plain(p.name) !== plain(r.line.name) && plain(r.line.name)) names[plain(r.line.name)] = r.pid;
  }
  return { ...receive(s, at, got), bill: { supplier: d.supplier, no: d.no, total: d.total }, ...(Object.keys(names).length ? { names } : {}) };
}
