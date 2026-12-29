// "Ask the data" chatbot (admin only, client 6-Dec-2026). Free open-source models only.
// The phone / website does the looking up in its own copy of the data (read-only); the server only holds the API keys and
// forwards the conversation (OpenAI-style messages + tools) to the model. Groq first (fast, free daily quota); when Groq is
// out of quota or down, the next engine in the list is tried (OpenRouter free open-source models).
// Env: GROQ_API_KEY, OPENROUTER_API_KEY (already used for bills), optional AI_CHAT = comma list of engines "groq:<model>" / "or:<model>".
const ENGINES = (process.env.AI_CHAT || [
  'groq:openai/gpt-oss-120b', 'groq:llama-3.3-70b-versatile', 'groq:qwen/qwen3.8-27b',
  'or:nvidia/nemotron-3-ultra-550b-a55b:free', 'or:google/gemma-4-31b-it:free', 'or:nvidia/nemotron-3.5-super-vl:free',
].join(',')).split(',').map((s) => s.trim()).filter(Boolean);

const URLS = { groq: 'https://api.groq.com/openai/v1/chat/completions', or: 'https://openrouter.ai/api/v1/chat/completions' };
const keyFor = (kind) => (kind === 'groq' ? process.env.GROQ_API_KEY : process.env.OPENROUTER_API_KEY);
const err = (status, message) => Object.assign(new Error(message), { status });

// a model that failed for quota / being down is skipped for a while, so every question does not wait on it again
const resting = new Map();
const REST_MS = 10 * 60e3;

/** Keep only what a chat needs; a bad or huge body never reaches the model. */
export function clean(b) {
  if (!b || !Array.isArray(b.messages) || !b.messages.length) throw err(400, 'No question');
  if (b.messages.length > 40) throw err(400, 'Too long a conversation; start a new one.');
  const messages = b.messages.map((m) => {
    if (!['system', 'user', 'assistant', 'tool'].includes(m?.role)) throw err(400, 'Bad message');
    const o = { role: m.role, content: typeof m.content === 'string' ? m.content.slice(0, 20000) : '' };
    if (m.role === 'assistant' && Array.isArray(m.tool_calls)) o.tool_calls = m.tool_calls.slice(0, 8).map((t) => ({
      id: String(t.id).slice(0, 100), type: 'function', function: { name: String(t.function?.name).slice(0, 64), arguments: String(t.function?.arguments ?? '{}').slice(0, 8000) } }));
    if (m.role === 'tool') o.tool_call_id = String(m.tool_call_id).slice(0, 100);
    return o;
  });
  const tools = Array.isArray(b.tools) && b.tools.length ? b.tools.slice(0, 12) : undefined;
  return { messages, tools };
}

async function callEngine(engine, { messages, tools }, signal) {
  const i = engine.indexOf(':'), kind = engine.slice(0, i), model = engine.slice(i + 1);
  const key = keyFor(kind);
  if (!URLS[kind] || !key) throw err(503, `${kind}: no key`);
  const r = await fetch(URLS[kind], {
    method: 'POST', signal, headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({ model, messages, ...(tools ? { tools, tool_choice: 'auto' } : {}), temperature: 0.1, max_tokens: 1500 }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw err(r.status || 502, `${engine}: ${r.status} ${String(j.error?.message ?? j.error?.metadata?.raw ?? '').slice(0, 160)}`);
  const m = j.choices?.[0]?.message;
  if (!m) throw err(502, `${engine}: empty answer`);
  return { model, message: { role: 'assistant', content: String(m.content ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim(), ...(m.tool_calls?.length ? { tool_calls: m.tool_calls } : {}) } };
}

/** One model turn: the first engine that answers. Errors that are about the request itself (400) also try the next one. */
export async function chat(body, { fetchTimeout = 60_000 } = {}) {
  const req = clean(body);
  const now = Date.now(), tried = [];
  const list = ENGINES.filter((e) => keyFor(e.split(':')[0]));
  if (!list.length) throw err(503, 'The chatbot is not set up yet: add GROQ_API_KEY on the server (free key from console.groq.com).');
  const order = [...list.filter((e) => !(resting.get(e) > now)), ...list.filter((e) => resting.get(e) > now)];
  for (const e of order) {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), fetchTimeout);
    try { return await callEngine(e, req, ac.signal); }
    catch (x) {
      tried.push(x.name === 'AbortError' ? `${e}: too slow` : x.message);
      if (x.name === 'AbortError' || x.status === 429 || x.status >= 500 || x.status === 401 || x.status === 404) resting.set(e, Date.now() + REST_MS);
    } finally { clearTimeout(t); }
  }
  console.error('chat: every model failed', tried);
  throw err(503, 'The free AI models are busy or out of today\'s quota. Try again in a few minutes.');
}

// ---- the chatbot on LIVE data (1.36.0): the server keeps an in-memory copy of desk_rows (the app's own tables and logic,
// server/askcore.mjs built from src/), brought up to date from the database before every question. Nothing comes from a phone.
let core = null, loading = null;
const loadCore = () => (loading ??= import('./askcore.mjs').then((m) => (core = m)));
let refreshing = null;
async function refresh(pool) {
  await loadCore();
  // one refresh at a time; questions that arrive meanwhile wait for it
  return (refreshing ??= (async () => {
    try {
      for (;;) {
        const { rows } = await pool.query('SELECT t, k, d, ts, deleted, seq FROM desk_rows WHERE seq > $1 AND t = ANY($2::text[]) ORDER BY seq LIMIT 5000', [core.at(), core.TABLES]);
        core.apply(rows.map((r) => ({ t: r.t, k: r.k, d: r.deleted ? null : r.d, ts: Number(r.ts), seq: Number(r.seq) })));
        if (rows.length < 5000) break;
      }
      return core.at();
    } finally { refreshing = null; }
  })());
}

/** The app's own logic on the live data, up to date (also used by autostock.mjs). */
export const liveCore = async (pool) => { await refresh(pool); return core; };

/** POST /ai/ask {question, history:[{q,a}]}: refresh from the database, then the question loop (look-ups run here). */
export async function askLive(pool, b) {
  const question = String(b?.question ?? '').trim().slice(0, 1000);
  if (!question) throw err(400, 'Type a question.');
  const history = (Array.isArray(b?.history) ? b.history : []).slice(-4).map((h) => ({ q: String(h?.q ?? '').slice(0, 1000), a: String(h?.a ?? '').slice(0, 2000) }));
  const seq = await refresh(pool);
  const r = await core.ask(question, history, (body) => chat(body));
  return { ...r, asOf: seq, at: Date.now() };
}
