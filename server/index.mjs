// Distributor Desk cloud: keeps phone backups in Postgres and reads supplier bills (PDF).
// Bills are read by CODE first (PDF text layer, else OCR + a GCMMF parser that must prove every number);
// free AI models are only called when the code cannot prove the bill.
// Env: DATABASE_URL, APP_KEY (the phone sends it as x-key), OPENROUTER_API_KEY, GEMINI_API_KEY, PORT.
import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import pg from 'pg';
import { pdfText, ocrPdf, uprightPages } from './pages.mjs';
import { parseBills, summarize } from './parse.mjs';

const { DATABASE_URL, APP_KEY, GEMINI_API_KEY, OPENROUTER_API_KEY, PORT = 8080 } = process.env;
if (!DATABASE_URL || !APP_KEY) throw new Error('DATABASE_URL and APP_KEY must be set');
// Free models only, tried in order until one gives an answer whose arithmetic checks out. Order = scores on the real
// GCMMF bill (2026-11-24, 15 lines): dots + ling 15/15 lines and 15/15 codes; Gemini 15/15 lines, 9/15 codes;
// nemotron 12/15; openrouter/free (random free model) 15/15, 9/15. Free models are often rate-limited, hence the chain.
const ENGINES = (process.env.AI_ENGINES || [
  'or:dots-studio/dots-3-note-preview:free', 'or:inclusionai/ling-3.2-flash:free', 'gemini:gemini-flash-latest',
  'or:nvidia/nemotron-3.5-super-vl:free', 'or:openrouter/free',
].join(',')).split(',');
const KEEP = 60; // backup history kept, so a wiped phone uploading an empty copy can never erase the good one

// node-pg does not understand Neon's channel_binding / sslmode params: drop them and turn TLS on directly.
const u = new URL(DATABASE_URL);
u.searchParams.delete('channel_binding'); u.searchParams.delete('sslmode');
const pool = new pg.Pool({ connectionString: u.toString(), ssl: true, max: 3 });

await pool.query(`
CREATE TABLE IF NOT EXISTS desk_snapshots(id SERIAL PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now(), bytes INT NOT NULL, data JSONB NOT NULL);
CREATE TABLE IF NOT EXISTS desk_bills(id SERIAL PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now(), file_name TEXT NOT NULL,
  pdf BYTEA NOT NULL, summary JSONB NOT NULL);
ALTER TABLE desk_bills ALTER COLUMN summary DROP NOT NULL;
ALTER TABLE desk_bills ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'done';
ALTER TABLE desk_bills ADD COLUMN IF NOT EXISTS error TEXT;
CREATE TABLE IF NOT EXISTS desk_app(id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1), version_code INT NOT NULL, version TEXT NOT NULL,
  apk BYTEA NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT now());`);

const PROMPT = `These are scanned supplier tax invoices (GCMMF / Amul) received by a dairy wholesale distributor in India.
A PDF can hold several separate invoices (each page often has its own Bill No): return one entry in "invoices" per Bill No.
Pages may be rotated or photographed at an angle: read them anyway. Copy numbers exactly as printed, without commas or
currency symbols. If a value is not printed use "" or 0; never guess.
For each line: "code" = the material code inside the description (e.g. "040120 - STDCP01 - Amul Shakti 24x500 ml Pouch"
gives hsn "040120", code "STDCP01", name "Amul Shakti 24x500 ml Pouch"). "units_per_case" = the Unit/Case column,
"qty" = the number in Quantity (CS/CR) and "qty_unit" its unit (CRT, CAR, EA...), "rate" = Basic Rate per case,
"amount" = Amount (INR) before tax, "tax" = CGST amount + SGST amount (0 if none), "line_total" = Total Amount.
Return only the data; no summary or comments.`;
const N = { type: 'NUMBER' }, S = { type: 'STRING' };
const SCHEMA = {
  type: 'OBJECT',
  properties: {
    invoices: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
      supplier: S, bill_no: S, bill_date: { type: 'STRING', description: 'YYYY-MM-DD' }, buyer: S, po_no: S,
      items: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
        hsn: S, code: S, name: S, batch: S, mrp: N, units_per_case: N, qty: N, qty_unit: S, rate: N, amount: N, tax: N, line_total: N },
        required: ['code', 'name', 'units_per_case', 'qty', 'rate', 'amount'] } },
      crates_in_invoice: N, taxable: N, tax: N, total: N },
      required: ['bill_no', 'bill_date', 'items', 'total'] } },
  },
  required: ['invoices'],
};

const FORMAT = `Return ONLY JSON, no other text: {"invoices":[{"supplier":"","bill_no":"","bill_date":"YYYY-MM-DD","po_no":"",
"items":[{"hsn":"","code":"","name":"","batch":"","mrp":0,"units_per_case":0,"qty":0,"qty_unit":"","rate":0,"amount":0,"tax":0,"line_total":0}],
"crates_in_invoice":0,"tax":0,"total":0}]}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function askEngine(engine, pdfB64, pages) {
  const i = engine.indexOf(':'), kind = engine.slice(0, i), model = engine.slice(i + 1);
  const signal = AbortSignal.timeout(240_000);
  if (kind === 'gemini') {
    if (!GEMINI_API_KEY) throw new Error('no GEMINI_API_KEY');
    // Gemini reads the PDF itself, sideways pages included.
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST', signal, headers: { 'content-type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY },
      body: JSON.stringify({ contents: [{ parts: [{ inline_data: { mime_type: 'application/pdf', data: pdfB64 } }, { text: PROMPT }] }],
        generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: SCHEMA } }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`${r.status} ${j.error?.message ?? ''}`.slice(0, 200));
    return j.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('');
  }
  if (!OPENROUTER_API_KEY) throw new Error('no OPENROUTER_API_KEY');
  const imgs = await pages();
  const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST', signal, headers: { 'content-type': 'application/json', authorization: `Bearer ${OPENROUTER_API_KEY}` },
    body: JSON.stringify({ model, temperature: 0, messages: [{ role: 'user', content: [
      ...imgs.map((d) => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${d}` } })),
      { type: 'text', text: `${PROMPT}\n${FORMAT}` }] }] }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(`${r.status} ${j.error?.metadata?.raw ?? j.error?.message ?? ''}`.slice(0, 200));
  return j.choices?.[0]?.message?.content;
}

const parseJson = (txt) => { const s = String(txt ?? ''); return JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1)); };
const usable = (b) => Array.isArray(b?.invoices) && b.invoices.length > 0 && b.invoices.every((i) => i.items?.length && i.bill_no);

/** Code first (text layer, then OCR), AI only if code cannot prove the bill. Summary + warnings always by code. */
export async function readBill(pdfB64, engines = ENGINES) {
  const pdf = Buffer.from(pdfB64, 'base64');
  const done = (b, source) => { b.warnings = []; checkTotals(b); b.source = source; b.summary = summarize(b); return b; };
  const text = await pdfText(pdf).catch(() => '');
  if (text.trim()) {
    const r = parseBills(text);
    console.log('bill text layer', r.ok ? 'proved' : r.problems.slice(0, 3).join(' | '));
    if (r.ok) return done(r, 'pdf-text');
  }
  let angle = 0;
  try {
    const o = await ocrPdf(pdf); angle = o.angle;
    const r = parseBills(o.text);
    console.log('bill ocr, rotated', angle, r.ok ? 'proved' : r.problems.slice(0, 3).join(' | '));
    if (r.ok) return done(r, 'ocr');
  } catch (e) { console.log('bill ocr failed', e.message); }

  let rendered;
  const pages = () => (rendered ??= uprightPages(pdf, angle));
  let best = null;
  for (const engine of engines) {
    try {
      const b = parseJson(await askEngine(engine, pdfB64, pages));
      if (!usable(b)) throw new Error('answer had no bill lines');
      done(b, engine);
      console.log('bill engine answered', engine, `${b.warnings.length} warnings`, b.warnings.slice(0, 3).join(' | '));
      if (!b.warnings.length) return b;
      if (!best || b.warnings.length < best.warnings.length) best = b;
    } catch (e) {
      console.log('bill engine failed', engine, e.message);
      await wait(1500);
    }
  }
  if (best) return best;
  throw new Error('Could not read this bill (scan unclear and all free AI models busy). Tap Retry in a few minutes.');
}

// Bills are read in the background, one at a time (free models take 1-2 min each and the server is small).
let queue = Promise.resolve();
const readLater = (id) => (queue = queue.then(async () => {
  const { rows } = await pool.query('SELECT pdf FROM desk_bills WHERE id = $1', [id]);
  if (!rows[0]) return;
  try {
    const summary = await readBill(rows[0].pdf.toString('base64'));
    await pool.query("UPDATE desk_bills SET status = 'done', summary = $2, error = NULL WHERE id = $1", [id, summary]);
  } catch (e) {
    await pool.query("UPDATE desk_bills SET status = 'failed', error = $2 WHERE id = $1", [id, e.message]);
  }
}).catch((e) => console.error('bill queue', e)));

/** Do our own arithmetic so a misread number shows up as a warning instead of being trusted. */
export function checkTotals(b) {
  b.invoices ??= []; b.warnings = [];
  const near = (x, y, tol) => Math.abs(x - y) <= tol;
  for (const inv of b.invoices) {
    inv.items ??= [];
    const r2 = (n) => Math.round(n * 100) / 100;
    inv.items_sum = r2(inv.items.reduce((a, it) => a + (Number(it.amount) || 0), 0));
    inv.tax_sum = r2(inv.items.reduce((a, it) => a + (Number(it.tax) || 0), 0));
    const tag = `Bill ${inv.bill_no || '?'}`;
    for (const it of inv.items) if (it.rate && it.qty && !near(it.rate * it.qty, it.amount, Math.max(1, it.amount * 0.01)))
      b.warnings.push(`${tag}, ${it.name}: ${it.qty} x ${it.rate} is not ${it.amount}.`);
    // Net invoice amount is printed rounded to the rupee, hence the tolerance.
    if (inv.total && !near(inv.items_sum + inv.tax_sum, inv.total, 2))
      b.warnings.push(`${tag}: items ${inv.items_sum} + tax ${inv.tax_sum} does not match bill total ${inv.total}.`);
  }
  b.total = Math.round(b.invoices.reduce((a, i) => a + (Number(i.total) || 0), 0) * 100) / 100;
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
    const { rows } = await pool.query("INSERT INTO desk_bills(file_name, pdf, status) VALUES ($1, $2, 'reading') RETURNING id, at, file_name, summary, status, error",
      [String(name || 'bill.pdf').slice(0, 200), Buffer.from(pdf, 'base64')]);
    readLater(rows[0].id);
    return rows[0];
  },
  'GET /app/latest': async () => (await pool.query('SELECT version_code, version, length(apk) bytes, at FROM desk_app')).rows[0] ?? { version_code: 0 },
  'GET /bills': async () => (await pool.query('SELECT id, at, file_name, summary, status, error FROM desk_bills ORDER BY id DESC LIMIT 200')).rows,
};

const server = http.createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname.replace(/\/+$/, '');
  const del = req.method === 'DELETE' && path.match(/^\/bills\/(\d+)$/);
  const retry = req.method === 'POST' && path.match(/^\/bills\/(\d+)\/retry$/);
  const fn = routes[`${req.method} ${path}`];
  let status = 200, out;
  try {
    if (!fn && !del && !retry && !(req.method === 'GET' && path === '/app/apk')) throw httpErr(404, 'Not found');
    if (path !== '/health' && !okKey(req.headers['x-key'])) throw httpErr(401, 'Wrong access key');
    if (path === '/app/apk') {
      // ponytail: whole APK (~30 MB) loaded in memory per download; fine for a handful of phones.
      const { rows } = await pool.query('SELECT version, apk FROM desk_app');
      if (!rows[0]) throw httpErr(404, 'No app uploaded yet');
      return res.writeHead(200, { 'content-type': 'application/vnd.android.package-archive', 'content-length': rows[0].apk.length,
        'content-disposition': `attachment; filename="distributor-desk-${rows[0].version}.apk"` }).end(rows[0].apk);
    }
    if (retry) {
      const { rowCount } = await pool.query("UPDATE desk_bills SET status = 'reading', error = NULL WHERE id = $1 AND status = 'failed'", [retry[1]]);
      if (rowCount) readLater(+retry[1]);
      out = { ok: true };
    } else out = del ? (await pool.query('DELETE FROM desk_bills WHERE id = $1', [del[1]]), { ok: true }) : await fn(req);
  } catch (e) {
    status = e.status ?? 500; out = { error: e.status ? e.message : 'Server error' };
    if (!e.status) console.error(e);
  }
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(out));
});
server.listen(PORT, () => console.log(`desk cloud on :${PORT}`));
// A restart (deploy, free-tier sleep) mid-read leaves bills at 'reading': pick them up again.
if (!process.env.NO_RESUME) for (const r of (await pool.query("SELECT id FROM desk_bills WHERE status = 'reading' ORDER BY id")).rows) readLater(r.id);
export { server, pool };
