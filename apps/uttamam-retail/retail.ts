// The shop's rules. Every entry is one small record ("op") that is never changed: the server keeps them all in order, and each phone
// works out stock, bills and cash by going through them. So two phones agree, a phone can sell without internet, and nothing is lost with a phone.
export type Payment = 'Cash' | 'UPI';
export type SaleLine = { pid: string; name: string; qty: number; mrp: number; rate: number }; // money in paise
export type BillLine = { pid: string; name: string; code: string; mrp: number; rate: number; billed: number; got: number };
type Base = { id: string; at: number };
export type Op = Base & (
  | { type: 'bill'; billId: number; lines: BillLine[] } // a stock point bill taken into the shop's stock, as counted
  | { type: 'sale'; payment: Payment; reference: string; lines: SaleLine[] }
  | { type: 'return'; saleId: string; pid: string; qty: number; restock: boolean }
  | { type: 'product'; pid: string; name: string; code: string; mrp: number; rate: number }
  | { type: 'count'; pid: string; was: number; counted: number }
  | { type: 'close'; day: string; opening: number; counted: number; expected: number }
  | { type: 'reopen'; day: string });
type OpOf<T extends Op['type']> = Extract<Op, { type: T }>;
export type Product = { id: string; name: string; code: string; mrp: number; rate: number; stock: number };
export type Sale = { id: string; no: number; day: string; at: number; payment: Payment; reference: string; lines: SaleLine[] };
export type Return = { saleId: string; day: string; pid: string; qty: number; restock: boolean };
export type Close = { day: string; opening: number; counted: number; expected: number; at: number };
export type Received = { billId: number; at: number; lines: BillLine[] };
export type Retail = { nextNo: number; products: Product[]; sales: Sale[]; returns: Return[]; received: Received[]; closes: Close[] };
/** A bill the stock point made for this shop, as Distributor Desk has it now. */
export type DeskBill = { id: number; at: number; total: number; lines: { pid: string; name: string; code: string; mrp: number; rate: number; qty: number }[] };

export const initialRetail = (): Retail => ({ nextNo: 1, products: [], sales: [], returns: [], received: [], closes: [] });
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
  const day = dayKey(op.at), p = (pid: string) => s.products.find((x) => x.id === pid);
  const put = (x: { pid: string; name: string; code: string; mrp: number; rate: number }) => {
    const cur = p(x.pid);
    if (cur) Object.assign(cur, { name: x.name, code: x.code, mrp: x.mrp || cur.mrp, rate: x.rate });
    else s.products.push({ id: x.pid, name: x.name, code: x.code, mrp: x.mrp, rate: x.rate, stock: 0 });
    return p(x.pid)!;
  };
  if (op.type === 'product') put(op);
  else if (op.type === 'bill') {
    if (s.received.some((r) => r.billId === op.billId)) return;
    for (const l of op.lines) put(l).stock += l.got;
    s.received.push({ billId: op.billId, at: op.at, lines: op.lines });
  } else if (op.type === 'sale') {
    s.sales.push({ id: op.id, no: s.nextNo++, day, at: op.at, payment: op.payment, reference: op.reference, lines: op.lines });
    for (const l of op.lines) { const x = p(l.pid); if (x) x.stock -= l.qty; }
  } else if (op.type === 'return') {
    s.returns.push({ saleId: op.saleId, day, pid: op.pid, qty: op.qty, restock: op.restock });
    const x = p(op.pid); if (x && op.restock) x.stock += op.qty;
  } else if (op.type === 'count') { const x = p(op.pid); if (x) x.stock += op.counted - op.was; } // the difference: a sale on another phone meanwhile still counts
  else if (op.type === 'close') { if (!s.closes.some((c) => c.day === op.day)) s.closes.push({ day: op.day, opening: op.opening, counted: op.counted, expected: op.expected, at: op.at }); }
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
  return { ...s, sales: s.sales.filter((x) => x.day >= from), returns: s.returns.filter((x) => x.day >= from), received: s.received.filter((x) => dayKey(x.at) >= from), closes: s.closes.filter((x) => x.day >= from) };
}

// ---- making an entry: checked here, against what this phone knows ----
export const closedOn = (s: Retail, at: number) => s.closes.find((c) => c.day === dayKey(at));
function open(s: Retail, at: number) { if (closedOn(s, at)) throw new Error('This day is closed.'); }
const product = (s: Retail, pid: string) => { const p = s.products.find((x) => x.id === pid); if (!p) throw new Error('That product is not in this shop.'); return p; };
const base = (at: number): Base => ({ id: newId(), at });

export function sale(s: Retail, at: number, cart: Record<string, string>, payment: Payment, reference = ''): OpOf<'sale'> {
  open(s, at);
  const lines = Object.entries(cart).filter(([, q]) => q.trim() !== '' && Number(q) !== 0).map(([pid, q]) => {
    const p = product(s, pid), qty = packets(q);
    if (!p.mrp) throw new Error(`${p.name} has no MRP yet: type it in Stock → Edit.`);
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
/** Take a stock point bill into stock with the packets counted (`got` per product; not typed = as billed). */
export function takeBill(s: Retail, at: number, bill: DeskBill, got: Record<string, string>): OpOf<'bill'> {
  open(s, at);
  if (s.received.some((r) => r.billId === bill.id)) throw new Error('This bill is already in stock.');
  return { ...base(at), type: 'bill', billId: bill.id, lines: bill.lines.map(({ qty, ...l }) => ({ ...l, billed: qty, got: got[l.pid] == null || got[l.pid].trim() === '' ? qty : packets(got[l.pid], true) })) };
}
export function editProduct(s: Retail, at: number, f: { id?: string; name: string; code: string; mrp: string; rate: string }): OpOf<'product'> {
  open(s, at);
  const name = f.name.trim(), code = f.code.trim().toUpperCase();
  if (!name || !code) throw new Error('Enter the product name and code.');
  if (s.products.some((p) => p.code === code && p.id !== f.id)) throw new Error('That product code is already in use.');
  const mrp = paise(f.mrp), rate = paise(f.rate), b = base(at);
  if (!mrp) throw new Error('Enter the printed MRP.');
  return { ...b, type: 'product', pid: f.id ?? `own-${b.id}`, name, code, mrp, rate };
}
export function count(s: Retail, at: number, pid: string, input: string): OpOf<'count'> {
  open(s, at);
  return { ...base(at), type: 'count', pid, was: product(s, pid).stock, counted: packets(input, true) };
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
/** Received bills that no longer agree with the stock point's bill: packets short, the bill changed later, or cancelled. */
export function differences(s: Retail, bills: DeskBill[], from: number) {
  return s.received.filter((r) => r.at >= from).flatMap((r) => {
    const b = bills.find((x) => x.id === r.billId);
    if (!b) return [{ billId: r.billId, text: 'cancelled at the stock point after you received it' }];
    const now = new Map(b.lines.map((l) => [l.pid, l])), had = new Map(r.lines.map((l) => [l.pid, l]));
    return [...new Set([...now.keys(), ...had.keys()])].flatMap((pid) => {
      const n = now.get(pid)?.qty ?? 0, g = had.get(pid)?.got ?? 0;
      return n === g ? [] : [{ billId: r.billId, text: `${(now.get(pid) ?? had.get(pid))!.name}: billed ${n}, you received ${g}` }];
    });
  });
}
