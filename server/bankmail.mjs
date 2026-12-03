// Bank alert emails -> Collections vs bank. The server reads ONE mailbox over IMAP (best: a Gmail made for this, that gets the
// Bank of India alert emails forwarded by a filter), keeps each alert's text, and the app parses and confirms them
// (src/logic.ts parseBankMail). Only mails whose sender contains BANK_MAIL_FROM are read. Nothing is sent anywhere.
// Env: BANK_IMAP_USER, BANK_IMAP_PASS (Gmail: an App password), BANK_IMAP_HOST (default imap.gmail.com),
//      BANK_MAIL_FROM (parts of the sender addresses, comma separated; default "bankofindia,centralbank" = BOI + Central Bank).
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';

const httpErr = (status, message) => Object.assign(new Error(message), { status });
const env = () => ({ user: process.env.BANK_IMAP_USER, pass: process.env.BANK_IMAP_PASS,
  host: process.env.BANK_IMAP_HOST || 'imap.gmail.com', from: process.env.BANK_MAIL_FROM || 'bankofindia,centralbank' });
export const configured = () => !!(env().user && env().pass);

export async function initBankMail(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS desk_bank_mail(id TEXT PRIMARY KEY, at BIGINT NOT NULL, sender TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL DEFAULT '', body TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'new', done_at BIGINT, done_by TEXT);`);
}

/** New alert mails since `since` (ms): [{ id, at, sender, subject, body }]. */
async function imapFetch(since) {
  const e = env();
  const c = new ImapFlow({ host: e.host, port: 993, secure: true, auth: { user: e.user, pass: e.pass }, logger: false });
  await c.connect();
  const lock = await c.getMailboxLock('INBOX');
  try {
    const froms = e.from.split(',').map((x) => x.trim()).filter(Boolean);
    const q = froms.length > 1 ? { since: new Date(since), or: froms.map((f) => ({ from: f })) } : { since: new Date(since), from: froms[0] };
    const uids = (await c.search(q, { uid: true })) || [];
    const out = [];
    if (!uids.length) return out;
    for await (const m of c.fetch(uids.slice(-200), { source: true, uid: true }, { uid: true })) {
      const p = await simpleParser(m.source);
      const text = (p.text || String(p.html || '').replace(/<[^>]+>/g, ' ')).replace(/[ \t]+/g, ' ').trim();
      out.push({ id: p.messageId || `${c.mailbox.uidValidity}:${m.uid}`, at: (p.date ?? new Date()).getTime(),
        sender: p.from?.text ?? '', subject: p.subject ?? '', body: `${p.subject ?? ''}\n${text}`.slice(0, 4000) });
    }
    return out;
  } finally { lock.release(); await c.logout().catch(() => {}); }
}

let last = 0, running = null, lastError = '';
/** Read new alerts into desk_bank_mail; at most every 3 minutes unless forced. `fetcher` is swapped in tests. */
export function poll(pool, { force = false, fetcher = null } = {}) {
  if (!fetcher && !configured()) return Promise.resolve({ configured: false, added: 0 });
  if (running) return running;
  if (!force && Date.now() - last < 3 * 60e3) return Promise.resolve({ configured: true, added: 0 });
  running = (async () => {
    try {
      const top = (await pool.query('SELECT MAX(at) t FROM desk_bank_mail')).rows[0].t;
      const since = top ? Number(top) - 2 * 864e5 : Date.now() - 30 * 864e5; // IMAP SINCE is per day: overlap, the id dedupes
      const mails = await (fetcher ?? imapFetch)(since);
      let added = 0;
      for (const m of mails) added += (await pool.query(`INSERT INTO desk_bank_mail(id, at, sender, subject, body) VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT (id) DO NOTHING`, [String(m.id).slice(0, 300), Math.round(m.at), m.sender ?? '', m.subject ?? '', m.body])).rowCount;
      last = Date.now(); lastError = '';
      if (!fetcher) console.log(`bank mail: ${mails.length} alert(s) found, ${added} new`);
      return { configured: true, added };
    } catch (e) { lastError = String(e?.message ?? e).slice(0, 200); if (!fetcher) console.log('bank mail: mailbox error:', lastError); return { configured: true, added: 0, error: lastError }; }
    finally { running = null; }
  })();
  return running;
}

/** For the app: check the mailbox, then every alert not handled yet (oldest first). */
export async function pending(pool, opts) {
  const r = await poll(pool, opts);
  const { rows } = await pool.query("SELECT id, at, sender, subject, body FROM desk_bank_mail WHERE status = 'new' ORDER BY at DESC LIMIT 300"); // newest first
  return { configured: r.configured, error: r.error ?? lastError ?? '', mails: rows.map((x) => ({ ...x, at: Number(x.at) })) };
}

/** The app added them as transfers ('done') or left them out ('ignored'): they stop showing. */
export async function mark(pool, me, b) {
  const ids = Array.isArray(b?.ids) ? b.ids.filter((x) => typeof x === 'string').slice(0, 300) : [];
  if (!['done', 'ignored'].includes(b?.status) || !ids.length) throw httpErr(400, 'Send ids and status done / ignored.');
  const r = await pool.query("UPDATE desk_bank_mail SET status = $2, done_at = $3, done_by = $4 WHERE id = ANY($1) AND status = 'new'",
    [ids, b.status, Date.now(), me.name || me.username || String(me.id)]);
  return { updated: r.rowCount };
}

/** While the server is awake: look every 10 minutes (Render's free server sleeps; the app also checks when the screen opens). */
export function startPolling(pool) {
  if (!configured()) return;
  setInterval(() => poll(pool, { force: true }), 10 * 60e3).unref();
  poll(pool, { force: true });
}
