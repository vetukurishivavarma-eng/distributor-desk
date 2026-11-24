// Distributor Desk cloud: keeps phone backups in Postgres and reads supplier bills (PDF) with a free Gemini model.
// Env: DATABASE_URL, APP_KEY (the phone sends it as x-key), GEMINI_API_KEY, PORT.
import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import pg from 'pg';

const { DATABASE_URL, APP_KEY, GEMINI_API_KEY, PORT = 8080 } = process.env;
if (!DATABASE_URL || !APP_KEY) throw new Error('DATABASE_URL and APP_KEY must be set');
const MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash'; // free tier: plenty for ~100 bills a month
const KEEP = 60; // backup history kept, so a wiped phone uploading an empty copy can never erase the good one

// node-pg does not understand Neon's channel_binding / sslmode params: drop them and turn TLS on directly.
const u = new URL(DATABASE_URL);
u.searchParams.delete('channel_binding'); u.searchParams.delete('sslmode');
const pool = new pg.Pool({ connectionString: u.toString(), ssl: true, max: 3 });

await pool.query(`
CREATE TABLE IF NOT EXISTS desk_snapshots(id SERIAL PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now(), bytes INT NOT NULL, data JSONB NOT NULL);
CREATE TABLE IF NOT EXISTS desk_bills(id SERIAL PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now(), file_name TEXT NOT NULL,
  pdf BYTEA NOT NULL, summary JSONB NOT NULL);`);

const PROMPT = `You are reading a supplier bill / tax invoice (usually 2 pages) received by a dairy (Amul / GCMMF) wholesale distributor in India.
Read every page. Return JSON only. Use numbers without currency symbols or commas. If a value is not on the bill use "" or 0; never guess.
"summary" = 2-4 short plain-English lines a busy shop owner can read: who billed, for what, total, anything unusual
(price changes, missing items, tax mismatch, totals that do not add up). Put such problems in "warnings".`;
const SCHEMA = {
  type: 'OBJECT',
  properties: {
    supplier: { type: 'STRING' }, bill_no: { type: 'STRING' }, bill_date: { type: 'STRING', description: 'YYYY-MM-DD' },
    buyer: { type: 'STRING' }, gstin_supplier: { type: 'STRING' },
    items: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
      name: { type: 'STRING' }, qty: { type: 'NUMBER' }, unit: { type: 'STRING' }, rate: { type: 'NUMBER' }, amount: { type: 'NUMBER' } },
      required: ['name', 'qty', 'amount'] } },
    taxable: { type: 'NUMBER' }, tax: { type: 'NUMBER' }, total: { type: 'NUMBER' },
    summary: { type: 'STRING' }, warnings: { type: 'ARRAY', items: { type: 'STRING' } },
  },
  required: ['supplier', 'bill_no', 'bill_date', 'items', 'total', 'summary', 'warnings'],
};

export async function readBill(pdfB64) {
  if (!GEMINI_API_KEY) throw httpErr(503, 'GEMINI_API_KEY is not set on the server');
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY },
    body: JSON.stringify({
      contents: [{ parts: [{ inline_data: { mime_type: 'application/pdf', data: pdfB64 } }, { text: PROMPT }] }],
      generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: SCHEMA },
    }),
  });
  const j = await res.json().catch(() => ({}));
  if (res.status === 429) throw httpErr(429, 'The free AI limit is used up for now. Try again in a minute.');
  if (!res.ok) throw httpErr(502, `AI error: ${j.error?.message ?? res.status}`);
  const text = j.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('');
  if (!text) throw httpErr(502, 'The AI could not read this PDF.');
  return checkTotals(JSON.parse(text));
}

/** Do our own arithmetic so a misread number shows up as a warning instead of being trusted. */
export function checkTotals(b) {
  b.items ??= []; b.warnings ??= [];
  const sum = Math.round(b.items.reduce((a, it) => a + (Number(it.amount) || 0), 0) * 100) / 100;
  b.items_sum = sum;
  const base = b.taxable || sum;
  if (b.total && Math.abs(base + (b.tax || 0) - b.total) > Math.max(2, b.total * 0.01))
    b.warnings.push(`Check totals: items ${sum} + tax ${b.tax || 0} does not match bill total ${b.total}.`);
  for (const it of b.items) if (it.rate && it.qty && Math.abs(it.rate * it.qty - it.amount) > Math.max(1, it.amount * 0.02))
    b.warnings.push(`${it.name}: ${it.qty} x ${it.rate} is not ${it.amount}.`);
  return b;
}

const httpErr = (status, message) => Object.assign(new Error(message), { status });
const okKey = (k) => typeof k === 'string' && k.length === APP_KEY.length && timingSafeEqual(Buffer.from(k), Buffer.from(APP_KEY));

async function body(req, limit) {
  const chunks = []; let n = 0;
  for await (const c of req) { if ((n += c.length) > limit) throw httpErr(413, 'File is too big'); chunks.push(c); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

const routes = {
  'GET /health': async () => ({ ok: true }),
  'PUT /backup': async (req) => {
    const b = await body(req, 50e6);
    if (b?.app !== 'distributor-desk' || !b.data) throw httpErr(400, 'Not a Distributor Desk backup');
    const json = JSON.stringify(b);
    const { rows } = await pool.query('INSERT INTO desk_snapshots(bytes, data) VALUES ($1, $2) RETURNING id, at', [json.length, json]);
    await pool.query('DELETE FROM desk_snapshots WHERE id <= $1', [rows[0].id - KEEP]);
    return rows[0];
  },
  'GET /backup': async () => {
    const { rows } = await pool.query('SELECT id, at, data FROM desk_snapshots ORDER BY id DESC LIMIT 1');
    if (!rows[0]) throw httpErr(404, 'No cloud backup yet');
    return rows[0];
  },
  'POST /bills': async (req) => {
    const { name, pdf } = await body(req, 20e6);
    if (typeof pdf !== 'string' || !Buffer.from(pdf.slice(0, 8), 'base64').toString('latin1').startsWith('%PDF')) throw httpErr(400, 'That is not a PDF file');
    const summary = await readBill(pdf);
    const { rows } = await pool.query('INSERT INTO desk_bills(file_name, pdf, summary) VALUES ($1, $2, $3) RETURNING id, at, file_name, summary',
      [String(name || 'bill.pdf').slice(0, 200), Buffer.from(pdf, 'base64'), summary]);
    return rows[0];
  },
  'GET /bills': async () => (await pool.query('SELECT id, at, file_name, summary FROM desk_bills ORDER BY id DESC LIMIT 200')).rows,
};

const server = http.createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname.replace(/\/+$/, '');
  const del = req.method === 'DELETE' && path.match(/^\/bills\/(\d+)$/);
  const fn = routes[`${req.method} ${path}`];
  let status = 200, out;
  try {
    if (!fn && !del) throw httpErr(404, 'Not found');
    if (path !== '/health' && !okKey(req.headers['x-key'])) throw httpErr(401, 'Wrong access key');
    out = del ? (await pool.query('DELETE FROM desk_bills WHERE id = $1', [del[1]]), { ok: true }) : await fn(req);
  } catch (e) {
    status = e.status ?? 500; out = { error: e.status ? e.message : 'Server error' };
    if (!e.status) console.error(e);
  }
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(out));
});
server.listen(PORT, () => console.log(`desk cloud on :${PORT}`));
export { server, pool };
