// Live GPS of delivery logins while they are on duty. Kept out of the shared sync (desk_rows) so it never slows anyone's pull.
// Only the last 7 days are kept. Riders post their own points; ops/admin read the latest point per rider.
const httpErr = (status, message) => Object.assign(new Error(message), { status });
const KEEP_DAYS = 7;
const MAX_POINTS = 200;

export async function initTrack(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS desk_track(user_id INT NOT NULL, at BIGINT NOT NULL, lat DOUBLE PRECISION NOT NULL,
    lng DOUBLE PRECISION NOT NULL, acc REAL, PRIMARY KEY(user_id, at));`);
}

/** A delivery phone sends a batch of points (queued while offline). Bad points are dropped, not fatal. */
export async function addPoints(pool, me, body) {
  if (me.role !== 'delivery') throw httpErr(403, 'Only delivery logins share location.');
  const pts = Array.isArray(body?.points) ? body.points.slice(0, MAX_POINTS) : [];
  const now = Date.now();
  const ok = pts.filter((p) => Number.isFinite(p?.at) && p.at > now - KEEP_DAYS * 864e5 && p.at < now + 120e3
    && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180 && !(p.lat === 0 && p.lng === 0));
  for (const p of ok) await pool.query(`INSERT INTO desk_track(user_id, at, lat, lng, acc) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
    [me.id, Math.round(p.at), p.lat, p.lng, Number.isFinite(p.acc) ? p.acc : null]);
  if (Math.random() < 0.05) await pool.query('DELETE FROM desk_track WHERE at < $1', [now - KEEP_DAYS * 864e5]);
  return { saved: ok.length };
}

/** Latest point per delivery login + how many points today (0 = not shared today). */
export async function latest(pool) {
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const { rows } = await pool.query(`SELECT DISTINCT ON (t.user_id) t.user_id, t.at, t.lat, t.lng, t.acc, u.name,
      (SELECT COUNT(*) FROM desk_track x WHERE x.user_id = t.user_id AND x.at >= $1)::int today
    FROM desk_track t JOIN desk_users u ON u.id = t.user_id ORDER BY t.user_id, t.at DESC`, [day.getTime()]);
  return rows.map((r) => ({ ...r, at: Number(r.at) }));
}

/** Each delivery login's points since `from` (ms; the phone sends its own start of day, the server may run in UTC). Oldest first. */
export async function today(pool, from) {
  const since = Number.isFinite(Number(from)) && Number(from) > 0 ? Number(from) : Date.now() - 864e5;
  const { rows } = await pool.query(`SELECT t.user_id, u.name, t.at, t.lat, t.lng, t.acc FROM desk_track t JOIN desk_users u ON u.id = t.user_id
    WHERE t.at >= $1 ORDER BY t.user_id, t.at LIMIT 20000`, [since]);
  const by = new Map();
  for (const r of rows) {
    if (!by.has(r.user_id)) by.set(r.user_id, { user_id: r.user_id, name: r.name, points: [] });
    by.get(r.user_id).points.push([Number(r.at), r.lat, r.lng, r.acc]);
  }
  return [...by.values()];
}
