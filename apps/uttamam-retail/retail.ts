export type Payment = 'Cash' | 'UPI';
export type Product = {
  id: number;
  storeId: number;
  name: string;
  code: string;
  mrp: number;
  wdRate: number;
  stock: number;
};
export type SaleLine = {
  productId: number;
  name: string;
  qty: number;
  mrp: number;
  wdRate: number;
};
export type Sale = {
  id: number;
  storeId: number;
  day: string;
  at: number;
  payment: Payment;
  reference: string;
  lines: SaleLine[];
};
export type Return = {
  id: number;
  storeId: number;
  saleId: number;
  day: string;
  productId: number;
  qty: number;
  restock: boolean;
};
export type Receipt = { storeId: number; productId: number; qty: number; at: number };
export type Close = { storeId: number; day: string; opening: number; counted: number; expected: number; at: number };
export type Retail = {
  version: 1;
  stores: { id: number; name: string }[];
  nextId: number;
  products: Product[];
  sales: Sale[];
  returns: Return[];
  receipts: Receipt[];
  closes: Close[];
};

export const STORE = 1;
export const initialRetail = (): Retail => ({
  version: 1,
  stores: [{ id: STORE, name: 'Uttamam Retail' }],
  nextId: 1,
  products: [],
  sales: [],
  returns: [],
  receipts: [],
  closes: [],
});

export function dayKey(at = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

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
  if (!/^\d+$/.test(input.trim()) || !Number.isSafeInteger(qty) || qty > 100_000 || (!allowZero && qty === 0)) {
    throw new Error(allowZero ? 'Enter a whole quantity from 0 to 1,00,000.' : 'Enter a whole quantity from 1 to 1,00,000.');
  }
  return qty;
}

function openDay(state: Retail, storeId: number, day: string) {
  if (!state.stores.some((store) => store.id === storeId)) throw new Error('Store unavailable.');
  if (state.closes.some((close) => close.storeId === storeId && close.day === day)) throw new Error('This store day is closed.');
}

function productOf(state: Retail, storeId: number, id: number) {
  const product = state.products.find((row) => row.id === id && row.storeId === storeId);
  if (!product) throw new Error('Product unavailable at this store.');
  return product;
}

export function saveProduct(state: Retail, storeId: number, at: number, fields: { id?: number; name: string; code: string; mrp: string; wdRate: string }) {
  openDay(state, storeId, dayKey(at));
  const name = fields.name.trim(), code = fields.code.trim().toUpperCase();
  if (!name || !code) throw new Error('Enter the product name and code.');
  if (state.products.some((row) => row.storeId === storeId && row.code === code && row.id !== fields.id)) throw new Error('That product code is already in use.');
  const current = fields.id == null ? undefined : productOf(state, storeId, fields.id);
  const product = { id: current?.id ?? state.nextId, storeId, name, code, mrp: paise(fields.mrp), wdRate: paise(fields.wdRate), stock: current?.stock ?? 0 };
  if (!product.mrp) throw new Error('Enter the printed MRP.');
  return current
    ? { ...state, products: state.products.map((row) => row.id === current.id ? product : row) }
    : { ...state, nextId: state.nextId + 1, products: [...state.products, product] };
}

export function receive(state: Retail, storeId: number, at: number, id: number, input: string) {
  openDay(state, storeId, dayKey(at));
  const product = productOf(state, storeId, id), qty = packets(input);
  return { ...state, products: state.products.map((row) => row.id === id ? { ...row, stock: product.stock + qty } : row),
    receipts: [...state.receipts, { storeId, productId: id, qty, at }] };
}

export const saleTotal = (sale: Sale) => sale.lines.reduce((total, line) => total + line.qty * line.mrp, 0);

export function recordSale(state: Retail, storeId: number, at: number, cart: Record<number, number>, payment: Payment, reference: string) {
  const day = dayKey(at);
  openDay(state, storeId, day);
  const lines = Object.entries(cart).filter(([, qty]) => qty !== 0).map(([id, qty]) => {
    const product = productOf(state, storeId, Number(id));
    packets(String(qty));
    if (qty > product.stock) throw new Error(`Only ${product.stock} available for ${product.name}.`);
    return { productId: product.id, name: product.name, qty, mrp: product.mrp, wdRate: product.wdRate };
  });
  if (!lines.length) throw new Error('Add a product to the bill first.');
  const sale: Sale = { id: state.nextId, storeId, day, at, payment, reference: payment === 'UPI' ? reference.trim() : '', lines };
  return { ...state, nextId: state.nextId + 1, sales: [...state.sales, sale],
    products: state.products.map((product) => product.storeId === storeId ? { ...product, stock: product.stock - (cart[product.id] ?? 0) } : product) };
}

export const returnedQty = (state: Retail, storeId: number, saleId: number, productId: number) =>
  state.returns.filter((row) => row.storeId === storeId && row.saleId === saleId && row.productId === productId).reduce((total, row) => total + row.qty, 0);

export function recordReturn(state: Retail, storeId: number, at: number, saleId: number, productId: number, input: string, restock: boolean) {
  const day = dayKey(at);
  openDay(state, storeId, day);
  const qty = packets(input);
  const sale = state.sales.find((row) => row.storeId === storeId && row.id === saleId);
  const line = sale?.lines.find((row) => row.productId === productId);
  if (!sale || !line) throw new Error('This product is missing from the bill.');
  if (qty > line.qty - returnedQty(state, storeId, saleId, productId)) throw new Error('The return exceeds the remaining quantity on the bill.');
  return { ...state, nextId: state.nextId + 1,
    returns: [...state.returns, { id: state.nextId, storeId, saleId, day, productId, qty, restock }],
    products: restock ? state.products.map((row) => row.storeId === storeId && row.id === productId ? { ...row, stock: row.stock + qty } : row) : state.products };
}

export function summary(state: Retail, storeId: number, day: string) {
  let cash = 0, upi = 0, margin = 0, refunds = 0, bills = 0;
  const sales = new Map(state.sales.filter((row) => row.storeId === storeId).map((sale) => [sale.id, sale]));
  for (const sale of sales.values()) {
    if (sale.day !== day) continue;
    bills++;
    const total = saleTotal(sale);
    if (sale.payment === 'Cash') cash += total; else upi += total;
    margin += sale.lines.reduce((sum, line) => sum + line.qty * (line.mrp - line.wdRate), 0);
  }
  for (const row of state.returns) {
    if (row.storeId !== storeId || row.day !== day) continue;
    const sale = sales.get(row.saleId);
    const line = sale?.lines.find((item) => item.productId === row.productId);
    if (!sale || !line) continue;
    const refund = row.qty * line.mrp;
    refunds += refund;
    if (sale.payment === 'Cash') cash -= refund; else upi -= refund;
    margin -= refund - (row.restock ? row.qty * line.wdRate : 0);
  }
  return { bills, cash, upi, margin, refunds, net: cash + upi };
}

export function closeStore(state: Retail, storeId: number, at: number, openingInput: string, countedInput: string) {
  const day = dayKey(at);
  openDay(state, storeId, day);
  const opening = paise(openingInput), counted = paise(countedInput);
  return { ...state, closes: [...state.closes, { storeId, day, opening, counted, expected: opening + summary(state, storeId, day).cash, at }] };
}
