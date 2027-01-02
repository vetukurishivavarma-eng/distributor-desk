// Distributor Desk cloud: keeps phone backups in Postgres and reads supplier bills (PDF).
// Bills are read by CODE first (PDF text layer, else OCR + a GCMMF parser that must prove every number);
// free AI models are only called when the code cannot prove the bill.
// Env: DATABASE_URL, OPENROUTER_API_KEY, GEMINI_API_KEY, GROQ_API_KEY (admin chatbot, chat.mjs), PORT. Optional APP_KEY: only lets old (login-less) app versions
// download the update; remove it once every phone is on the login version.
import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import * as auth from './auth.mjs';
import { addToStock } from './autostock.mjs';
import * as sync from './sync.mjs';
import * as track from './track.mjs';
import * as bankmail from './bankmail.mjs';
import * as route from './route.mjs';
import * as admin from './admin.mjs';
import * as aichat from './chat.mjs';
import * as migrate from './migrate.mjs';
import { initRetail, retailBill, retailSync, shopReturns, acceptReturn } from './retail.mjs';
import { stockHistory } from './history.mjs';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { pdfText, ocrPdf, pagesForAi } from './pages.mjs';
import { gridOf, parseStmt, pdfItems, proved, STMT_PROMPT } from './stmtread.mjs';
import { parseBills, parseRows, parseOther, summarize, crateSense, fixBillYear } from './parse.mjs';

// the business runs on Indian time: day boundaries (tally, today's rider trails) are IST days
process.env.TZ ||= 'Asia/Kolkata';
const { DATABASE_URL, APP_KEY, GEMINI_API_KEY, OPENROUTER_API_KEY, PORT = 8080 } = process.env;
if (!DATABASE_URL) throw new Error('DATABASE_URL must be set');
// Free models only. Speed comes from (1) a compact row answer instead of JSON (6-14 s instead of 60-110 s per model,
// measured on the real bill) and (2) racing: several requests at once, the first answer that PROVES out wins.
// Phase A: Gemini Flash-Lite (~5 s, own free quota) on the raw PDF and on the pages turned 0 / 270 / 90 degrees
// (orientation is not guessed; the wrong turn simply fails the checks). Phase B, only if nothing proved:
// OpenRouter free models + Gemini Flash on the best-looking turn.
const FAST = (process.env.AI_FAST || 'gemini:gemini-flash-lite-latest').split(',');
const BACKUP = (process.env.AI_BACKUP || [
  'or:nvidia/nemotron-3.5-super-vl:free', 'or:dots-studio/dots-3-note-preview:free', 'gemini:gemini-flash-latest',
  'or:inclusionai/ling-3.2-flash:free',
].join(',')).split(',');
const KEEP = 60; // backup history kept, so a wiped phone uploading an empty copy can never erase the good one

// node-pg does not understand Neon's channel_binding / sslmode params: dropped, TLS turned on directly (migrate.poolFor).
// Moving databases, either way round: MOVE_TO_URL = the NEW one (DATABASE_URL still the old one: nobody has to copy the old address),
// or DATABASE_URL = the new one and MIGRATE_FROM_URL = the old one. The server runs on the new one; see migrate.mjs.
const TARGET = process.env.MOVE_TO_URL || DATABASE_URL;
const SOURCE = process.env.MOVE_TO_URL ? DATABASE_URL : process.env.MIGRATE_FROM_URL;
const pool = migrate.poolFor(TARGET);
await auth.initAuth(pool);
await sync.initSync(pool);
await track.initTrack(pool);
await bankmail.initBankMail(pool);
await admin.initAdmin(pool);
await initRetail(pool);
// The admin web page (backups, publish a new app version). Static files; every action on it needs an admin login.
const PAGE = { '/admin': ['text/html; charset=utf-8', readFileSync(new URL('./public/admin.html', import.meta.url))],
  '/admin.js': ['text/javascript; charset=utf-8', readFileSync(new URL('./public/admin.js', import.meta.url))] };

await pool.query(`
CREATE TABLE IF NOT EXISTS desk_snapshots(id SERIAL PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now(), bytes INT NOT NULL, data JSONB NOT NULL);
CREATE TABLE IF NOT EXISTS desk_bills(id SERIAL PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now(), file_name TEXT NOT NULL,
  pdf BYTEA NOT NULL, summary JSONB NOT NULL);
ALTER TABLE desk_bills ALTER COLUMN summary DROP NOT NULL;
ALTER TABLE desk_bills ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'done';
ALTER TABLE desk_bills ADD COLUMN IF NOT EXISTS error TEXT;
ALTER TABLE desk_bills ADD COLUMN IF NOT EXISTS by_user INT;
ALTER TABLE desk_bills ADD COLUMN IF NOT EXISTS other BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS desk_app(id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1), version_code INT NOT NULL, version TEXT NOT NULL,
  apk BYTEA NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT now());`);

// Moving databases: MIGRATE_FROM_URL = the old one. Copied once into this (empty) database before anything else runs. If the copy
// fails the server stops: it must never run on an empty database while the data is elsewhere (phones would see nothing).
if (SOURCE && SOURCE !== TARGET) {
  const from = migrate.poolFor(SOURCE, 2);
  try { await migrate.copyAll(from, pool); } catch (e) { console.error('migrate FAILED, not starting:', e.message); process.exit(1); } finally { await from.end().catch(() => {}); }
}
bankmail.startPolling(pool);

// The APK (~33 MB) is read from the database once per version and kept in memory: every phone downloading it straight from Postgres
// used up the database's monthly network transfer (Neon, 4-Dec-2026).
let apkCache = null; // { version_code, version, apk }
async function latestApk() {
  const cur = (await pool.query('SELECT version_code, version FROM desk_app')).rows[0];
  if (!cur) return null;
  if (apkCache?.version_code !== cur.version_code) {
    const r = (await pool.query('SELECT version_code, version, apk FROM desk_app')).rows[0];
    apkCache = r ?? null;
  }
  return apkCache;
}

const PROMPT = `Scanned GCMMF (Amul) tax invoices; each page may be a separate invoice with its own Bill No.
Copy every number exactly as printed. Output ONLY these text lines, no JSON, no commentary, no markdown:
BILL|<bill no>|<bill date dd.mm.yyyy>|<Net Invoice Amount>|<No.of Cases>/<Packs>
CRATES|<Crate in Current Invoice>|<Closing Crate Balance>   (both whole numbers of crates; never the Crate Account number or a weight in KG; leave a field empty if it is not printed)
then one line per item row of that invoice:
<HSN> - <material code> - <description>|<MRP>|<Unit/Case>|<quantity number>|<quantity unit CRT/CAR/EA>|<Basic Rate>|<Amount>|<CGST amount + SGST amount, 0 if none>`;

async function ask(engine, input, signal, prompt = PROMPT) {
  const i = engine.indexOf(':'), kind = engine.slice(0, i), model = engine.slice(i + 1);
  if (kind === 'gemini') {
    if (!GEMINI_API_KEY) throw new Error('no GEMINI_API_KEY');
    const parts = input.pdf ? [{ inline_data: { mime_type: 'application/pdf', data: input.pdf } }]
      : input.imgs.map((d, i) => ({ inline_data: { mime_type: input.mimes?.[i] ?? 'image/jpeg', data: d } }));
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST', signal, headers: { 'content-type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY },
      body: JSON.stringify({ contents: [{ parts: [...parts, { text: prompt }] }], generationConfig: { temperature: 0 } }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`${r.status} ${j.error?.message ?? ''}`.slice(0, 160));
    return j.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
  }
  if (!OPENROUTER_API_KEY) throw new Error('no OPENROUTER_API_KEY');
  if (!input.imgs) throw new Error('needs images');
  const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST', signal, headers: { 'content-type': 'application/json', authorization: `Bearer ${OPENROUTER_API_KEY}` },
    body: JSON.stringify({ model, temperature: 0, reasoning: { enabled: false }, messages: [{ role: 'user', content: [
      ...input.imgs.map((d, i) => ({ type: 'image_url', image_url: { url: `data:${input.mimes?.[i] ?? 'image/jpeg'};base64,${d}` } })), { type: 'text', text: prompt }] }] }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(`${r.status} ${j.error?.metadata?.raw ?? j.error?.message ?? ''}`.slice(0, 160));
  return j.choices?.[0]?.message?.content ?? '';
}

/** Run attempts at once; resolve with the first answer that proves out (others are cancelled), else the closest one. */
function race(attempts, timeoutMs = 90_000, parse = parseRows) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  const tried = [];
  return new Promise((resolve) => {
    let left = attempts.length;
    if (!left) resolve({ best: null, tried });
    for (const { label, run } of attempts) {
      const t0 = Date.now();
      run(ac.signal).then((text) => {
        const r = parse(text);
        r.label = label;
        tried.push(r);
        console.log('bill try', label, `${((Date.now() - t0) / 1000).toFixed(0)}s`, r.ok ? 'PROVED' : r.problems.slice(0, 2).join(' | '));
        if (r.ok) { ac.abort(); resolve({ best: r, tried }); }
      }, (e) => { if (!ac.signal.aborted) console.log('bill try', label, 'failed', e.message); })
        .finally(() => { if (--left === 0) { clearTimeout(timer); resolve({ best: null, tried }); } });
    }
  });
}
const closest = (rs) => rs.filter((r) => r.invoices.some((i) => i.items.length))
  .sort((a, b) => a.problems.length - b.problems.length || b.invoices.reduce((s, i) => s + i.items.length, 0) - a.invoices.reduce((s, i) => s + i.items.length, 0))[0] ?? null;

/** Code first (PDF text layer), then the free-model race. Summary + warnings always by code. */
// 1.46.11 (client 20-Dec-2026: "Stock might be taken from other than GCMMF also which will be sent to scan"): any other supplier's
// invoice (another distributor, a dairy, Uttamam…). No fixed layout, so the AI reads it and code checks the sums (parseOther).
const PROMPT_OTHER = `A scanned purchase invoice from a supplier (not GCMMF). Copy every number exactly as printed. Output ONLY these text lines, no JSON, no commentary, no markdown:
SUPPLIER|<the seller's business name as printed at the top>
BILL|<invoice / bill number>|<invoice date dd.mm.yyyy>|<grand total / net amount payable>
then one line per item row:
ITEM|<item description>|<MRP, empty if not printed>|<packets per case: ONLY when the quantity is counted in cases / boxes / crates, else 1 (quantity in PCS, NOS, EA, units, packets, KG, L → 1). Never multiply the quantity yourself>|<quantity>|<quantity unit as printed, e.g. PCS CRT BOX KG>|<rate>|<taxable amount>|<GST amount on that row (CGST+SGST or IGST), 0 if none>`;

/** Another supplier's bill: AI only (any layout), first answer whose sums prove out, else the closest. */
export async function readOtherBill(pdfB64) {
  const t0 = Date.now(), pages = pagesForAi(Buffer.from(pdfB64, 'base64'));
  const A = [];
  for (const e of FAST) {
    A.push({ label: `${e} pdf`, run: (s) => ask(e, { pdf: pdfB64 }, s, PROMPT_OTHER) });
    for (const a of [0, 270, 90]) A.push({ label: `${e} ${a}`, run: async (s) => ask(e, { imgs: await (await pages).at(a) }, s, PROMPT_OTHER) });
  }
  for (const e of BACKUP) A.push({ label: `${e} 0`, run: async (s) => ask(e, { imgs: await (await pages).at(0) }, s, PROMPT_OTHER) });
  const a = await race(A, 150_000, parseOther);
  const r = a.best ?? closest(a.tried);
  if (!r) throw new Error('Could not read this bill (all free AI models busy). Tap Retry in a minute.');
  for (const inv of r.invoices) fixBillYear(inv);
  const b = { invoices: r.invoices, other: true }; checkTotals(b);
  b.warnings = r.ok ? [] : r.problems; b.source = r.label; b.summary = summarize(b);
  console.log('other bill read by', r.label, `in ${((Date.now() - t0) / 1000).toFixed(0)}s`, r.ok ? 'proved' : `${r.problems.length} problems`);
  return b;
}

export async function readBill(pdfB64) {
  const pdf = Buffer.from(pdfB64, 'base64');
  const t0 = Date.now();
  const done = (r, source) => {
    for (const inv of r.invoices) fixBillYear(inv);
    const b = { invoices: r.invoices }; checkTotals(b);
    b.warnings = r.ok ? [] : r.problems; b.source = source; b.summary = summarize(b);
    console.log('bill read by', source, `in ${((Date.now() - t0) / 1000).toFixed(0)}s`, r.ok ? 'proved' : `${r.problems.length} problems`);
    return b;
  };
  const text = await pdfText(pdf).catch(() => '');
  if (text.trim()) {
    const r = parseBills(text);
    if (r.ok) return done(r, 'pdf-text');
    console.log('bill text layer not proved', r.problems.slice(0, 2).join(' | '));
  }
  if (process.env.USE_OCR) { // off by default: ~3 min on the free server and phone scans rarely prove out
    const r = parseBills((await ocrPdf(pdf)).text);
    if (r.ok) return done(r, 'ocr');
  }
  const pages = pagesForAi(pdf);
  const A = [];
  for (const e of FAST) {
    A.push({ label: `${e} pdf`, run: (s) => ask(e, { pdf: pdfB64 }, s) });
    for (const a of [0, 270, 90]) A.push({ label: `${e} ${a}`, angle: a, run: async (s) => ask(e, { imgs: await (await pages).at(a) }, s) });
  }
  const a = await race(A, 60_000);
  if (a.best) return done(a.best, a.best.label);
  // Best-looking turn from phase A (most lines, fewest problems), else the usual phone-scanner turn.
  const near = closest(a.tried);
  const angle = A.find((x) => x.label === near?.label)?.angle ?? 270;
  const b = await race(BACKUP.map((e) => ({ label: `${e} ${angle}`, run: async (s) => ask(e, { imgs: await (await pages).at(angle) }, s) })), 150_000);
  if (b.best) return done(b.best, b.best.label);
  const best = closest([...a.tried, ...b.tried]);
  if (best) return done(best, best.label);
  throw new Error('Could not read this bill (all free AI models busy). Tap Retry in a minute.');
}

// ---- crate figures only (bills read before 1.18.0 have none): text layer first, then a short AI question ----
const CRATE_PROMPT = `Scanned GCMMF (Amul) tax invoices; each page may be a separate invoice with its own Bill No.
For each invoice output exactly one line, nothing else:
CRATES|<Bill No. 10 digits>|<Crate in Current Invoice>|<Closing Crate Balance>
Copy the numbers exactly as printed near "Crate Account": both are whole numbers of crates, never the Crate Account number itself or a weight in KG. Leave a field empty if it is not printed.`;
/** "CRATES|bill|sent|closing" lines -> { bill_no: { sent, closing } } (numbers or null). */
export function parseCrateLines(text) {
  const out = {};
  for (const m of String(text ?? '').matchAll(/CRATES\s*\|\s*(\d{10})\s*\|\s*([\d.,]*)\s*\|\s*([\d.,]*)/gi)) {
    const v = (x) => (x.trim() === '' ? null : Number(x.replace(/,/g, '')));
    out[m[1]] = { sent: v(m[2]), closing: v(m[3]) };
  }
  return out;
}
async function readCrates(pdfB64, want) {
  const pdf = Buffer.from(pdfB64, 'base64');
  const found = {};
  const complete = () => want.every((no) => found[no]?.closing != null && found[no]?.sent != null);
  const text = await pdfText(pdf).catch(() => '');
  if (text.trim()) for (const inv of parseBills(text).invoices) found[inv.bill_no] = { sent: inv.crates_in_invoice || null, closing: inv.crate_closing ?? null };
  if (complete()) return found;
  const pages = pagesForAi(pdf);
  const tries = [...FAST.map((e) => (s) => ask(e, { pdf: pdfB64 }, s, CRATE_PROMPT)),
    ...[0, 270, 90].flatMap((a) => [...FAST, ...BACKUP.slice(0, 2)].map((e) => async (s) => ask(e, { imgs: await (await pages).at(a) }, s, CRATE_PROMPT)))];
  const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), 90_000);
  try {
    for (const t of tries) { // one at a time: stop as soon as every invoice has both numbers
      if (ac.signal.aborted) break;
      const r = parseCrateLines(await t(ac.signal).catch(() => ''));
      for (const [no, v] of Object.entries(r)) if (want.includes(no)) found[no] = { sent: v.sent ?? found[no]?.sent ?? null, closing: v.closing ?? found[no]?.closing ?? null };
      if (complete()) break;
    }
  } finally { clearTimeout(timer); }
  return found;
}
/** Ops/admin: read the crate figures of a stored bill and keep them in its summary. */
async function billCrates(id) {
  const { rows } = await pool.query("SELECT pdf, summary FROM desk_bills WHERE id = $1 AND status = 'done'", [id]);
  if (!rows[0]?.summary) throw httpErr(404, 'Bill not found or not read yet.');
  const sum = rows[0].summary, want = sum.invoices.map((i) => i.bill_no);
  const f = await readCrates(rows[0].pdf.toString('base64'), want);
  for (const inv of sum.invoices) {
    const v = f[inv.bill_no];
    if (v?.sent != null) inv.crates_in_invoice = v.sent;
    if (v?.closing != null) inv.crate_closing = v.closing;
    crateSense(inv);
  }
  await pool.query('UPDATE desk_bills SET summary = $2 WHERE id = $1', [id, sum]);
  return { invoices: sum.invoices.map((i) => ({ bill_no: i.bill_no, crates_in_invoice: i.crates_in_invoice ?? null, crate_closing: i.crate_closing ?? null })) };
}

// Bank screenshots posted in the client's WhatsApp group (Collections vs bank): the AI copies each transaction as a TXN line;
// the phone parses it (logic.parseBankAi) and shows every line to confirm. Nothing is stored on the server.
const BANK_PROMPT = `Screenshots of bank app screens, bank SMS or statements (Indian bank, usually Bank of India).
For every money transaction you can see output exactly one line, nothing else, no markdown:
TXN|<date dd-mm-yyyy>|<DEBIT if money went out of the account, CREDIT if it came in>|<amount in rupees, digits only>|<the other party: to whom / from whom>|<UTR / reference / RRN number, empty if none>
Copy numbers exactly as shown. If there is no transaction, output NONE.`;
async function readBank(b) {
  const imgs = Array.isArray(b?.imgs) ? b.imgs : [];
  if (!imgs.length || imgs.length > 8 || imgs.some((x) => typeof x?.data !== 'string' || !/^image\/(jpeg|png|webp)$/.test(x?.mime ?? ''))) throw httpErr(400, 'Send 1 to 8 images (JPEG/PNG).');
  const input = { imgs: imgs.map((x) => x.data), mimes: imgs.map((x) => x.mime) };
  const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), 90_000);
  const errors = [];
  try {
    for (const e of [...FAST, ...BACKUP]) { // one model at a time: the first answer with TXN lines (or a clear NONE) wins
      if (ac.signal.aborted) break;
      try {
        const text = await ask(e, input, ac.signal, BANK_PROMPT);
        if (/TXN\s*\|/i.test(text) || /^\s*NONE\s*$/i.test(text)) return { text: text.slice(0, 20000), model: e };
        errors.push(`${e}: no TXN lines`);
      } catch (x) { errors.push(`${e}: ${x.message}`); }
    }
  } finally { clearTimeout(timer); }
  throw httpErr(502, 'Could not read the screenshots: ' + (errors.slice(-2).join('; ') || 'timed out'));
}

// 1.46.63: a bank statement or the GCMMF ledger as PDF or photos. Its own text first; a scan goes to the bill-reading AI. Nothing is stored,
// and nothing is given back unless the running balance proves every line.
async function readStatementDoc(b) {
  const imgs = Array.isArray(b?.imgs) ? b.imgs : [], isPdf = typeof b?.pdf === 'string' && b.pdf.startsWith('JVBER');
  if (!isPdf && (!imgs.length || imgs.length > 4 || imgs.some((x) => typeof x?.data !== 'string' || !/^image\/(jpeg|png)$/.test(x?.mime ?? '')))) throw httpErr(400, 'Send a PDF, or 1 to 4 photos.');
  const out = (t, scan) => ({ grid: t.grid, printed: t.printed, scan });
  if (isPdf) {
    const buf = Buffer.from(b.pdf, 'base64'), pages = await pdfItems(buf, typeof b.password === 'string' ? b.password : '');
    if (pages.reduce((a, p) => a + p.length, 0) > 20) {
      const t = gridOf(pages);
      if (proved(t)) return out(t, false);
      throw httpErr(422, t ? 'The lines in this PDF do not agree with its balances. Download it again from the bank: a page may be missing.' : 'This PDF is not a bank statement or GCMMF ledger I know. Send it as Excel, or show it to whoever looks after the app.');
    }
    if (pages.length > 4) throw httpErr(422, 'Scan at most 4 pages at a time.');
  }
  const pages = isPdf ? pagesForAi(Buffer.from(b.pdf, 'base64')) : { at: async () => imgs.map((x) => x.data) }, mimes = isPdf ? undefined : imgs.map((x) => x.mime);
  const go = (es, angles) => es.flatMap((e) => angles.map((a) => ({ label: `statement ${e} ${a}`, run: async (s) => ask(e, { imgs: await (await pages).at(a), mimes }, s, STMT_PROMPT) })));
  const a = await race(go(FAST, isPdf ? [0, 270, 90] : [0]), 55_000, parseStmt), r = a.best ?? (await race(go(BACKUP, [0]), 50_000, parseStmt)).best; // the phone waits 2 minutes
  if (!r) throw httpErr(422, 'This scan could not be read for sure: the figures did not agree with the balances. Use the PDF from the bank (best), or a straighter, closer photo in good light.');
  return out(r.t, true);
}

// Bills are read in the background, one at a time (free models take 1-2 min each and the server is small).
let queue = Promise.resolve();
const readLater = (id) => (queue = queue.then(async () => {
  const { rows } = await pool.query('SELECT b.pdf, b.other, u.id uid, u.name FROM desk_bills b LEFT JOIN desk_users u ON u.id = b.by_user WHERE b.id = $1', [id]);
  if (!rows[0]) return;
  try {
    const summary = await (rows[0].other ? readOtherBill : readBill)(rows[0].pdf.toString('base64'));
    if (!rows[0].other) await addToStock(pool, { id: rows[0].uid, name: rows[0].name ?? 'Scanned bill' }, summary); // before 'done': nobody can tap Add meanwhile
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
// PUBLISH_KEY (env, optional): lets the build machine upload a new APK and NOTHING else (no data access).
const okPublish = (k) => { const P = process.env.PUBLISH_KEY; return !!P && P.length >= 32 && typeof k === 'string' && k.length === P.length && timingSafeEqual(Buffer.from(k), Buffer.from(P)); };
const okKey = (k) => !!APP_KEY && typeof k === 'string' && k.length === APP_KEY.length && timingSafeEqual(Buffer.from(k), Buffer.from(APP_KEY));
// Who may call what. The old access key still opens the two update routes (so 1.3.x phones can fetch the login version).
const ACCESS = { backup: ['admin'], bills: ['admin', 'ops'], users: ['admin'], staff: ['admin', 'ops'], deliverers: ['admin', 'ops', 'stock'], admin: ['admin'], app: ['admin', 'ops', 'delivery', 'stock', 'partner', 'checker', 'retail'], history: ['admin', 'ops', 'stock'], ai: ['admin'], back: ['admin', 'ops', 'stock'] }; // /sync/*: any role, checked per table
const area = (path) => path === '/shop-returns' ? 'back' : path === '/users/deliverers' ? 'deliverers' : path === '/users/delivery' || path === '/users/staff' || path === '/track/latest' || path === '/track/today' ? 'staff' : path.startsWith('/bills') || path.startsWith('/bank/') ? 'bills' : path.startsWith('/backup') ? 'backup' : path.startsWith('/users') ? 'users' : path.startsWith('/admin/') ? 'admin' : path.startsWith('/history/') ? 'history' : path.startsWith('/ai/') ? 'ai' : 'app';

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
  'POST /bills': async (req, me) => {
    const { name, pdf, other } = await body(req, 20e6);
    if (typeof pdf !== 'string' || !Buffer.from(pdf.slice(0, 8), 'base64').toString('latin1').startsWith('%PDF')) throw httpErr(400, 'That is not a PDF file');
    const { rows } = await pool.query("INSERT INTO desk_bills(file_name, pdf, status, other, by_user) VALUES ($1, $2, 'reading', $3, $4) RETURNING id, at, file_name, summary, status, error, other",
      [String(name || 'bill.pdf').slice(0, 200), Buffer.from(pdf, 'base64'), other === true, me?.id ?? null]);
    readLater(rows[0].id);
    return rows[0];
  },
  'POST /bills/bank': async (req) => readBank(await body(req, 25e6)),
  'POST /bills/statement': async (req) => readStatementDoc(await body(req, 25e6)),
  'GET /app/latest': async () => (await pool.query('SELECT version_code, version, length(apk) bytes, at FROM desk_app')).rows[0] ?? { version_code: 0 },
  'GET /bills': async () => (await pool.query('SELECT id, at, file_name, summary, status, error, other FROM desk_bills ORDER BY id DESC LIMIT 200')).rows
    .map((r) => (r.summary?.invoices ? { ...r, summary: { ...r.summary, summary: summarize(r.summary) } } : r)), // current wording for old bills too
};

// ---- the website: the same app built for the browser (scripts/build-web.sh -> server/web), served at /web ----
// SQLite runs in the browser (WebAssembly + SharedArrayBuffer), which needs a cross-origin isolated page: COOP + COEP headers.
const WEB_DIR = new URL('./web/', import.meta.url).pathname;
const RETAIL_DIR = new URL('./retail-web/', import.meta.url).pathname; // the Uttamam Retail app (scripts/build-retail-web.sh), at /retail
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.css': 'text/css' };
function serveWeb(path, res, dir = WEB_DIR, at = '/web') {
  const rel = normalize(decodeURIComponent(path.slice(at.length) || '/')).replace(/^([/\\])+/, '');
  let file = join(dir, rel);
  if (!file.startsWith(dir)) return res.writeHead(404).end();
  const asset = rel !== '' && existsSync(file) && statSync(file).isFile();
  if (!asset) file = join(dir, 'index.html'); // app routes all load the app
  if (!existsSync(file)) return res.writeHead(404, { 'content-type': 'text/plain' }).end('Website not built yet');
  res.writeHead(200, {
    'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
    'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp', 'cross-origin-resource-policy': 'same-origin',
    'cache-control': asset && /\/_expo\/static\/|\/assets\//.test('/' + rel) ? 'public, max-age=31536000, immutable' : 'no-cache',
    'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
  }).end(readFileSync(file));
}

const server = http.createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname.replace(/\/+$/, '');
  const del = req.method === 'DELETE' && path.match(/^\/bills\/(\d+)$/);
  const retry = req.method === 'POST' && path.match(/^\/bills\/(\d+)\/retry$/);
  const crates = req.method === 'POST' && path.match(/^\/bills\/(\d+)\/crates$/);
  const billFile = req.method === 'GET' && path.match(/^\/bills\/(\d+)\/file$/); // 1.46.2: the original scanned / uploaded bill
  const fn = routes[`${req.method} ${path}`];
  let status = 200, out, me = null;
  const json = (r, st, o) => r.writeHead(st, { 'content-type': 'application/json' }).end(JSON.stringify(o));
  try {
    admin.maybeDailyBackup(pool);
    if ((req.method === 'GET' || req.method === 'HEAD') && (path === '/web' || path.startsWith('/web/'))) return serveWeb(path, res);
    if ((req.method === 'GET' || req.method === 'HEAD') && (path === '/retail' || path.startsWith('/retail/'))) return serveWeb(path, res, RETAIL_DIR, '/retail');
    if (req.method === 'GET' && PAGE[path]) {
      return res.writeHead(200, { 'content-type': PAGE[path][0], 'cache-control': 'no-store', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer',
        'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'" }).end(PAGE[path][1]);
    }
    const known = fn || del || retry || crates || billFile || (req.method === 'GET' && (path === '/app/apk' || path === '/cash/recipients')) || path.startsWith('/auth/') || path.startsWith('/users') || path.startsWith('/sync/') || path.startsWith('/admin/') || path.startsWith('/track') || path === '/route/trip' || path.startsWith('/bank/') || path === '/history/stock' || path === '/ai/ask' || path === '/shop-returns' || path.startsWith('/retail-api/');
    if (!known) throw httpErr(404, 'Not found');
    const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress).split(',')[0].trim();
    const authBody = async () => await body(req, 20e3);
    if (path === '/auth/status' && req.method === 'GET') return json(res, 200, await auth.status(pool));
    if (path === '/auth/setup' && req.method === 'POST') return json(res, 200, await auth.setup(pool, await authBody()));
    if (path === '/auth/login' && req.method === 'POST') return json(res, 200, await auth.login(pool, await authBody(), ip));
    if (path !== '/health') {
      me = await auth.userFor(pool, req.headers.authorization);
      const legacy = !me && okKey(req.headers['x-key']) && (path === '/app/latest' || path === '/app/apk');
      const publisher = !me && req.method === 'POST' && path === '/admin/app' && okPublish(req.headers['x-publish-key']);
      if (publisher) return json(res, 200, await admin.uploadApk(pool, req));
      if (!me && !legacy) throw httpErr(401, 'Please log in.');
      // a login with "can upload GCMMF bills" (admin switch): upload a bill and see the list, nothing else in /bills
      const billUploader = (me?.can_bills || (me?.role === 'stock' && me.can_receive_bills)) && ((req.method === 'POST' && path === '/bills') || (req.method === 'GET' && path === '/bills') || billFile);
      if (path.startsWith('/retail-api/') ? !['retail', 'admin', 'ops'].includes(me?.role) : me?.role === 'retail' && !['/auth/me', '/auth/logout'].includes(path)) throw httpErr(403, 'Your role cannot do this.');
      if (me && !ACCESS[area(path)].includes(me.role) && !billUploader) throw httpErr(403, 'Your role cannot do this.');
    }
    if (path === '/auth/me') return json(res, 200, me);
    if (path === '/auth/open' && req.method === 'GET') return json(res, 200, await auth.openable(pool, me));
    if (path === '/auth/open' && req.method === 'POST') return json(res, 200, await auth.openLogin(pool, me, Number((await authBody())?.id) || 0));
    if (path === '/cash/recipients' && req.method === 'GET') {
      if (me.role !== 'admin' && me.role !== 'ops') {
        const { rowCount } = await pool.query("SELECT 1 FROM desk_rows WHERE t='settings' AND k=$1 AND NOT deleted AND d->>'v'='1'", [`cash_handover:${me.id}`]);
        if ((me.role !== 'delivery' && me.role !== 'stock') || !rowCount) throw httpErr(403, 'Cash handovers are not enabled for your login.');
      }
      const { rows } = await pool.query('SELECT DISTINCT name FROM desk_users WHERE active AND deleted_at IS NULL AND name <> $1 ORDER BY name', [me.name]);
      return json(res, 200, rows.map((u) => u.name));
    }
    if (path === '/shop-returns' && req.method === 'GET') return json(res, 200, await shopReturns(pool));
    if (path === '/shop-returns' && req.method === 'POST') return json(res, 200, await acceptReturn(pool, me, await body(req, 1e6)));
    if (path === '/retail-api/sync' && req.method === 'POST') return json(res, 200, await retailSync(pool, me, await body(req, 5e6)));
    if (path === '/retail-api/bill' && req.method === 'POST') return json(res, 200, await retailBill(me, await body(req, 17e6), readOtherBill));
    if (path === '/auth/logout' && req.method === 'POST') { await auth.logout(pool, req.headers.authorization); return json(res, 200, { ok: true }); }
    // bank alert emails (Collections vs bank): ops/admin
    if (path === '/bank/mail' && req.method === 'GET') return json(res, 200, await bankmail.pending(pool, { force: new URL(req.url, 'http://x').searchParams.get('check') === '1' }));
    if (path === '/bank/mail/done' && req.method === 'POST') return json(res, 200, await bankmail.mark(pool, me, await body(req, 50e3)));
    if (path === '/track' && req.method === 'POST') return json(res, 200, await track.addPoints(pool, me, await body(req, 100e3)));
    if (path === '/track/latest' && req.method === 'GET') return json(res, 200, await track.latest(pool));
    if (path === '/route/trip' && req.method === 'POST') return json(res, 200, await route.trip(await body(req, 20e3)));
    if (path === '/track/today' && req.method === 'GET') return json(res, 200, await track.today(pool, new URL(req.url, 'http://x').searchParams.get('from')));
    // Ops needs the delivery logins (id + name only) to assign orders.
    if (path === '/users/delivery' && req.method === 'GET') return json(res, 200, (await auth.listUsers(pool)).filter((u) => u.role === 'delivery' && u.active).map(({ id, name }) => ({ id, name })));
    // Anyone who can take a new order to a shop (1.46.27): riders first, then ops and admin.
    if (path === '/users/deliverers' && req.method === 'GET') { const rank = ['delivery', 'ops', 'admin'];
      return json(res, 200, (await auth.listUsers(pool)).filter((u) => rank.includes(u.role) && u.active).map(({ id, name, role }) => ({ id, name, role })).sort((a, b) => rank.indexOf(a.role) - rank.indexOf(b.role) || a.name.localeCompare(b.name))); }
    // Riders and stock point logins (id, name, role): who has which route and who runs the stock point.
    if (path === '/users/staff' && req.method === 'GET') return json(res, 200, (await auth.listUsers(pool)).filter((u) => (u.role === 'delivery' || u.role === 'stock') && u.active).map(({ id, name, role }) => ({ id, name, role })));
    if (path === '/users' && req.method === 'GET') return json(res, 200, await auth.listUsers(pool));
    if (path === '/users' && req.method === 'POST') return json(res, 200, await auth.addUser(pool, await authBody()));
    const upd = path.match(/^\/users\/(\d+)$/);
    if (upd && req.method === 'PATCH') return json(res, 200, await auth.updateUser(pool, +upd[1], await authBody(), me));
    if (upd && req.method === 'DELETE') return json(res, 200, await auth.deleteUser(pool, +upd[1], me));
    if (path === '/sync/device' && req.method === 'POST') return json(res, 200, await sync.newDevice(pool, me));
    if (path === '/sync/push' && req.method === 'POST') return json(res, 200, await sync.push(pool, me, await body(req, 10e6)));
    if (path === '/sync/wait' && req.method === 'GET') {
      const since = new URL(req.url, 'http://x').searchParams.get('since');
      let gone = false; req.on('close', () => { gone = true; });
      const r = await sync.wait(since);
      return gone ? undefined : json(res, 200, r);
    }
    if (path === '/sync/pull' && req.method === 'GET') { const q = new URL(req.url, 'http://x').searchParams; return json(res, 200, await sync.pull(pool, q.get('since'), q.get('limit'), q.get('v'))); }
    if (path === '/history/stock' && req.method === 'GET') { const q = new URL(req.url, 'http://x').searchParams;
      return json(res, 200, await stockHistory(pool, q.get('product'), Math.min(60, Math.max(1, Number(q.get('days')) || 7)))); }
    // admin chatbot: answered on the server from the LIVE database (look-ups and model calls both here)
    if (path === '/ai/ask' && req.method === 'POST') return json(res, 200, await aichat.askLive(pool, await body(req, 50e3)));
    if (path === '/admin/backups' && req.method === 'GET') return json(res, 200, await admin.listBackups(pool));
    if (path === '/admin/backups' && req.method === 'POST') return json(res, 200, await admin.backupNow(pool, 'manual'));
    // everything the server keeps, as one file to save (admin page: "Download full backup")
    if (path === '/admin/export' && req.method === 'GET') {
      const body = JSON.stringify(await migrate.exportAll(pool));
      return res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body),
        'content-disposition': `attachment; filename="distributor-desk-full-backup-${new Date().toISOString().slice(0, 10)}.json"` }).end(body);
    }
    const rst = req.method === 'POST' && path.match(/^\/admin\/backups\/(\d+)\/restore$/);
    if (rst) { const r = await admin.restore(pool, +rst[1]); await sync.bump(pool); return json(res, 200, r); }
    if (path === '/admin/app' && req.method === 'POST') return json(res, 200, await admin.uploadApk(pool, req));
    if (path === '/admin/clear' && req.method === 'POST') { const r = await admin.clearAll(pool); await sync.bump(pool); return json(res, 200, r); }
    if (crates) return json(res, 200, await billCrates(+crates[1]));
    if (billFile) {
      const { rows } = await pool.query('SELECT file_name, pdf FROM desk_bills WHERE id = $1', [billFile[1]]);
      if (!rows[0]) throw httpErr(404, 'That bill is no longer on the server.');
      return json(res, 200, { name: rows[0].file_name, pdf: Buffer.from(rows[0].pdf).toString('base64') });
    }
    if (!fn && !del && !retry && path !== '/app/apk') throw httpErr(404, 'Not found');
    if (path === '/app/apk') {
      const a = await latestApk(); // from memory after the first download of a version
      if (!a) throw httpErr(404, 'No app uploaded yet');
      return res.writeHead(200, { 'content-type': 'application/vnd.android.package-archive', 'content-length': a.apk.length,
        'content-disposition': `attachment; filename="distributor-desk-${a.version}.apk"` }).end(a.apk);
    }
    if (retry) {
      const { rowCount } = await pool.query("UPDATE desk_bills SET status = 'reading', error = NULL WHERE id = $1 AND status = 'failed'", [retry[1]]);
      if (rowCount) readLater(+retry[1]);
      out = { ok: true };
    } else if (del) {
      if (me?.role !== 'admin') throw httpErr(403, 'Only an admin can delete bills.');
      const { rowCount } = await pool.query('DELETE FROM desk_bills WHERE id = $1', [del[1]]);
      if (!rowCount) throw httpErr(404, 'That bill is already gone.');
      out = { ok: true };
    } else out = await fn(req, me);
  } catch (e) {
    status = e.status ?? 500; out = { error: e.status ? e.message : 'Server error' };
    if (!e.status) console.error(e);
  }
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(out));
});
server.listen(PORT, () => console.log(`desk cloud on :${PORT}`));
if (!process.env.NO_RESUME) admin.maybeDailyBackup(pool); // also checked on every request (the free server sleeps)
// A restart (deploy, free-tier sleep) mid-read leaves bills at 'reading': pick them up again.
if (!process.env.NO_RESUME) for (const r of (await pool.query("SELECT id FROM desk_bills WHERE status = 'reading' ORDER BY id")).rows) readLater(r.id);
export { server, pool };
