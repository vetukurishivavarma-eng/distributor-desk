// "Ask the data" chatbot (admin, client 6-Dec-2026). Free open-source model (Groq / OpenRouter, via the server's /ai/chat).
// The model never sees the database: it asks for look-ups (a READ-ONLY query on this phone's copy, or the app's own Day / Week /
// Month tally and shop dues, so its numbers match the screens), this file runs them here and sends back only the small result.
// No Expo / React Native import: db-check runs it in Node.
import * as db from './db';
import { round2 } from './logic';

export type Msg = { role: 'system' | 'user' | 'assistant' | 'tool'; content: string; tool_calls?: Call[]; tool_call_id?: string };
export type Call = { id: string; type: 'function'; function: { name: string; arguments: string } };
export type Send = (body: { messages: Msg[]; tools: unknown[] }) => Promise<{ model?: string; message: Msg }>;
export type Step = { tool: string; args: string; rows?: number; error?: string };

const MAX_CHARS = 6000; // one look-up's result sent to the model (free models have small daily token limits)
const MAX_ROWS = 200;
const HIDDEN = new Set(['outbox', 'syncflag', 'sync_state', 'sqlite_sequence']);

/** Only a single SELECT / WITH ... SELECT. The query also runs with SQLite's query_only switched on, so it can never write. */
export function checkSql(sql: string): string {
  const s = sql.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ').trim().replace(/;\s*$/, '');
  if (!/^(select|with)\b/i.test(s)) throw new Error('Only SELECT queries are allowed.');
  if (s.includes(';')) throw new Error('One query at a time.');
  if (/\b(insert|update|delete|drop|alter|create|attach|detach|pragma|vacuum|reindex|savepoint|release|begin|commit|rollback)\b/i.test(s.replace(/'[^']*'/g, "''")))
    throw new Error('Only reading is allowed.');
  if (/\b(outbox|syncflag|sync_state)\b/i.test(s)) throw new Error('That table is internal.');
  return s;
}

export function runSql(sql: string) {
  const q = checkSql(sql);
  db.db.execSync('PRAGMA query_only = 1');
  try {
    const rows = db.db.getAllSync<Record<string, unknown>>(`SELECT * FROM (${q}) LIMIT ${MAX_ROWS + 1}`);
    return { rows: rows.slice(0, MAX_ROWS), more: rows.length > MAX_ROWS };
  } finally { db.db.execSync('PRAGMA query_only = 0'); }
}

/** 'YYYY-MM-DD' -> local midnight (the app's day). */
export function dayOf(s: unknown): number {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(s ?? '').trim());
  if (!m) throw new Error(`Give the date as YYYY-MM-DD (got "${s}").`);
  return new Date(+m[1], +m[2] - 1, +m[3]).getTime();
}

/** Tables and columns, compact, for the model. */
export function schemaText() {
  const tables = db.db.getAllSync<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").map((r) => r.name).filter((t) => !HIDDEN.has(t));
  return tables.map((t) => `${t}(${db.db.getAllSync<{ name: string }>('SELECT name FROM pragma_table_info(?)', t).map((c) => c.name).join(', ')})`).join('\n');
}

const NOTES = `Notes on the data (Amul / GCMMF milk distributor; money in Indian rupees; quantities in packets):
- All times (created_at, at, updated_at, saved_at) are milliseconds since 1970. For a date use date(x/1000,'unixepoch','localtime'); for a day range compare x with day-start milliseconds. Text keys k are 'YYYY-MM-DD' (requests.k can be 'YYYY-MM-DD#2' for a second order).
- retailers = shops (route = which van route, opening_due = old due). orders = bills to shops (total = bill value; counter=1 means a stock point counter sale; assigned_name = rider). order_items: qty, price = selling rate per packet, cost = landing cost per packet then; profit of a line = (price - cost) * qty.
- returns: packets that came back from a shop (credit = qty * price; reason e.g. Unsold, Leak, Damaged; restock=1 put back on the shelf).
- payments: money collected from shops (mode Cash / UPI / Bank / Cheque...). A shop's due = opening_due + SUM(orders.total) - SUM(payments.amount) - SUM(returns.qty*price); prefer the shop_dues tool.
- products: price = selling rate, cost = landing cost, stock = packets in stock now, per_crate = packets per crate.
- stock_moves: kind recv = received from GCMMF, or urgent stock from another distributor when reason = 'Other supplier receipt' (extra = Rs per packet paid above GCMMF's price, negative = below; total extra = SUM(qty * extra), it lowers the realised profit), mcount = morning check, count = closing count (qty = counted - expected, counted = what was counted; reason Extra / Not traceable / Leak / Extra from GCMMF / Leaked packets return = good packets GCMMF sent for leaked ones, found extra in the morning check), adj = correction, leak = leaked packets (qty 0, counted = packets out with reason Sent to GCMMF / Destroyed / Replaced by GCMMF (old), counted < 0 = found leaked; reason Received from GCMMF = good packets GCMMF gave back for leaked ones: counted 0, qty = packets added to the good stock).
- Leaked packets held (kept apart, not for sale, still in the physical stock) = returns with a leak reason and restock=0 + shelf counts short with reason Leak - stock_moves kind leak; use the leaked_held tool.
- purchases = GCMMF bills received. indent = what was ordered from GCMMF per day. requests = shops' orders for a delivery date. days: k = a date (YYYY-MM-DD) means that day was closed; k = 'orders YYYY-MM-DD' means the orders for that delivery date were confirmed (closed_at = when, by_name = who).
- gcmmf (one row per day k): balance = money in the GCMMF account, cash = cash in hand, bank = money in bank, expenses = that day's expense total (typed at day end).
- expenses: type (Diesel, Salary, Rent, Loading, ...), paid_from Cash / Bank. transfers: money sent from the collection account (kind out: to_acct GCMMF / HDFC...; kind deposit: cash put into a bank). topups: money partners put into the business.
- settings: k/v pairs; route_user:<route> and point_user hold who runs a route / the stock point (JSON).
For profit / loss, sales, collection, stock loss or money differences of a day, week or month ALWAYS use day_tally or period_tally (the same numbers as the Tally screen), not your own query.`;

export const TOOLS = [
  { type: 'function', function: { name: 'run_sql', description: 'Run ONE read-only SQLite SELECT on the app data. Returns up to 200 rows as JSON. Use aggregates (SUM, COUNT, GROUP BY) and LIMIT; join retailers / products for names.',
    parameters: { type: 'object', properties: { sql: { type: 'string', description: 'A single SELECT (or WITH ... SELECT) statement' } }, required: ['sql'] } } },
  { type: 'function', function: { name: 'day_tally', description: "One day's tally exactly as the Tally screen: orders, loading, deliveries & returns, sales booked, collection and where it went, book profit, stock extra / short, money differences, expenses, realised profit, business position.",
    parameters: { type: 'object', properties: { date: { type: 'string', description: 'YYYY-MM-DD' } }, required: ['date'] } } },
  { type: 'function', function: { name: 'period_tally', description: 'Tally of a date range (a week, a month): the days added up, plus a day-by-day list and the investment / returns. to is inclusive.',
    parameters: { type: 'object', properties: { from: { type: 'string', description: 'YYYY-MM-DD' }, to: { type: 'string', description: 'YYYY-MM-DD (inclusive)' } }, required: ['from', 'to'] } } },
  { type: 'function', function: { name: 'leaked_held', description: 'Leaked packets held now per product (kept apart at the stock point, not for sale, until sent to GCMMF or destroyed), leaked packets with GCMMF still waiting for replacement, and the last 30 days in / out.',
    parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'shop_dues', description: 'Every shop with money still due now (largest first): name, route, due, credit limit, crates with the shop, last bill date. Also the total due.',
    parameters: { type: 'object', properties: { route: { type: 'string', description: 'Only this route (optional)' } } } } },
];

const fit = (o: unknown) => {
  const s = JSON.stringify(o, (_k, v) => (typeof v === 'number' ? round2(v) : v));
  return s.length > MAX_CHARS ? s.slice(0, MAX_CHARS) + '... (cut: ask a narrower question / use GROUP BY or LIMIT)' : s;
};

/** Run one tool call here, on this phone's data. Returns the text sent back to the model. */
export function runTool(name: string, args: Record<string, unknown>): { text: string; rows?: number } {
  if (name === 'run_sql') {
    const r = runSql(String(args.sql ?? ''));
    return { text: fit(r.more ? { rows: r.rows, note: `only the first ${MAX_ROWS} rows` } : r.rows), rows: r.rows.length };
  }
  if (name === 'day_tally') {
    const t = db.dayTally(dayOf(args.date));
    return { text: fit({ date: t.k, flow: t.flow, money: t.money, profit_loss: t.pl, position: t.pos, investment: t.inv }) };
  }
  if (name === 'period_tally') {
    const from = dayOf(args.from), to = dayOf(args.to) + 86400e3;
    if (to <= from) throw new Error('to must be on or after from');
    if (to - from > 93 * 86400e3) throw new Error('At most about 3 months at a time.');
    const t = db.periodTally(from, to);
    return { text: fit({ days: t.n, flow: t.flow, money: t.money, profit_loss: t.pl, position: t.pos, investment: t.inv, by_day: t.list }) };
  }
  if (name === 'shop_dues') {
    const route = String(args.route ?? '').trim().toLowerCase();
    const list = db.retailers().filter((r) => r.due > 0.5 && (!route || r.route.toLowerCase() === route)).sort((a, b) => b.due - a.due);
    return { text: fit({ shops: list.length, total_due: round2(list.reduce((a, r) => a + r.due, 0)),
      list: list.slice(0, 80).map((r) => ({ shop: r.name, route: r.route, due: r.due, credit_limit: r.credit_limit || null, crates: r.crates || 0,
        last_bill: r.last_order ? db.dayKey(r.last_order) : null })) }), rows: list.length };
  }
  if (name === 'leaked_held') {
    const day = db.workDay(), list = db.leakedList(day);
    return { text: fit({ total_held: round2(list.reduce((a, x) => a + x.held, 0)), products: list.map((x) => ({ product: x.name, unit: x.unit, held: x.held })),
      with_gcmmf_waiting: db.withGcmmf().map((x) => ({ product: x.name, unit: x.unit, waiting: x.waiting })),
      last_30_days: db.leakLog(day - 30 * 86400e3, day + 86400e3).slice(0, 60).map((e) => ({ date: db.dayKey(e.at), product: e.name, packets: e.kind === 'out' ? -e.qty : e.qty, how: e.how })) }), rows: list.length };
  }
  throw new Error(`Unknown tool ${name}`);
}

export function systemPrompt() {
  const now = new Date();
  const biz = db.getBiz().name || 'the business';
  return `You answer the owner's questions about ${biz}, using ONLY the app's data through the tools. Today is ${db.dayKey(now.getTime())} (${now.toLocaleDateString('en-IN', { weekday: 'long' })}); the app's working date is ${db.dayKey(db.workDay())}.
Rules: look the numbers up with the tools before answering; never guess or invent figures. If the data does not have the answer, say so. Answer in short, plain English (Indian rupees as ₹1,23,456.78), with a small table or list when it helps. If a figure needs typed data that is missing (e.g. cash / bank not typed), say what is missing. Do not show SQL unless asked.

Tables:
${schemaText()}

${NOTES}`;
}

/**
 * One question: the model may ask for up to 6 rounds of look-ups, then answers. history = the earlier questions and answers
 * (text only, so the conversation stays small).
 */
export async function ask(question: string, history: { q: string; a: string }[], send: Send, onStep?: (s: Step) => void) {
  const messages: Msg[] = [{ role: 'system', content: systemPrompt() }];
  for (const h of history.slice(-4)) messages.push({ role: 'user', content: h.q }, { role: 'assistant', content: h.a.slice(0, 2000) });
  messages.push({ role: 'user', content: question });
  const steps: Step[] = [];
  let model = '';
  for (let round = 0; round < 7; round++) {
    const last = round === 6;
    const r = await send({ messages, tools: last ? [] : TOOLS });
    model = r.model ?? model;
    const m = r.message;
    if (!m.tool_calls?.length || last) return { answer: (m.content || '').trim() || 'I could not find an answer.', steps, model };
    messages.push({ role: 'assistant', content: m.content || '', tool_calls: m.tool_calls });
    for (const c of m.tool_calls.slice(0, 4)) {
      const step: Step = { tool: c.function.name, args: c.function.arguments };
      let content: string;
      try {
        const args = JSON.parse(c.function.arguments || '{}');
        const out = runTool(c.function.name, args);
        content = out.text; step.rows = out.rows;
      } catch (e: any) { content = `ERROR: ${e?.message ?? e}`; step.error = String(e?.message ?? e); }
      steps.push(step); onStep?.(step);
      messages.push({ role: 'tool', tool_call_id: c.id, content });
    }
  }
  return { answer: 'I could not find an answer.', steps, model };
}
