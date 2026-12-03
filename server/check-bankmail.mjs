// Bank alert emails: store/dedupe/mark with a fake mailbox (no IMAP), and mailparser on an HTML-only alert. THROWAWAY Postgres only.
import assert from 'node:assert/strict';
import pg from 'pg';
import { simpleParser } from 'mailparser';
import * as bm from './bankmail.mjs';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
await pool.query('DROP TABLE IF EXISTS desk_bank_mail');
await bm.initBankMail(pool);

// not set up: says so, reads nothing
assert.deepEqual(await bm.poll(pool), { configured: false, added: 0 });

const mails = [
  { id: '<a@boi>', at: Date.parse('2026-12-03T10:15:00+05:30'), sender: 'alerts@bankofindia.co.in', subject: 'Debit alert', body: 'Debit alert\nRs.50,000.00 debited ... UTR BKID1' },
  { id: '<b@boi>', at: Date.parse('2026-12-03T11:00:00+05:30'), sender: 'alerts@bankofindia.co.in', subject: 'Credit alert', body: 'Credit alert\nRs 3,450 credited' },
];
let calls = 0;
const fetcher = async (since) => { calls++; assert.ok(since > 0); return mails; };
assert.deepEqual(await bm.poll(pool, { force: true, fetcher }), { configured: true, added: 2 });
assert.deepEqual(await bm.poll(pool, { force: true, fetcher }), { configured: true, added: 0 }, 'same mails again: no duplicates');
const p = await bm.pending(pool, { force: true, fetcher });
assert.deepEqual(p.mails.map((m) => m.id), ['<b@boi>', '<a@boi>'], 'newest first'); assert.equal(typeof p.mails[0].at, 'number');
await assert.rejects(bm.mark(pool, { id: 1 }, { ids: ['<a@boi>'], status: 'deleted' }), /done \/ ignored/);
assert.deepEqual(await bm.mark(pool, { id: 1, name: 'Pujitha' }, { ids: ['<a@boi>'], status: 'done' }), { updated: 1 });
assert.deepEqual(await bm.mark(pool, { id: 1, name: 'Pujitha' }, { ids: ['<b@boi>'], status: 'ignored' }), { updated: 1 });
assert.equal((await bm.pending(pool, { force: true, fetcher })).mails.length, 0, 'handled mails stop showing');
// a failing mailbox is reported, not thrown
const bad = await bm.poll(pool, { force: true, fetcher: async () => { throw new Error('Invalid credentials'); } });
assert.equal(bad.error, 'Invalid credentials');

// an HTML-only alert (what banks send): mailparser gives readable text
const raw = ['From: Bank of India <alerts@bankofindia.co.in>', 'To: desk@gmail.com', 'Subject: Transaction Alert', 'Message-ID: <x1@boi>',
  'Date: Thu, 03 Dec 2026 10:15:00 +0530', 'MIME-Version: 1.0', 'Content-Type: text/html; charset=utf-8', '',
  '<html><body><p>Dear Customer,</p><table><tr><td>Your A/c XX1234 is debited for <b>Rs.50,000.00</b> on 03-12-2026</td></tr>',
  '<tr><td>NEFT to GCMMF ANAND, UTR: BKIDN26337123456</td></tr></table></body></html>'].join('\r\n');
const m = await simpleParser(raw);
assert.match(m.text, /debited for Rs\.50,000\.00 on 03-12-2026/); assert.match(m.text, /UTR: BKIDN26337123456/);
assert.equal(m.messageId, '<x1@boi>'); assert.equal(m.date.toISOString(), '2026-12-03T04:45:00.000Z');
await pool.query('DROP TABLE desk_bank_mail');
await pool.end();
console.log('bank mail ok', calls);
