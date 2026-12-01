// Fastest order of a van's stops on real roads, via the public OSRM router (OpenStreetMap data, no key). Answers are cached (shops
// do not move), and if the router is down the app falls back to its own straight-line plan. OSRM_URL (env) can point at another
// OSRM server (e.g. a paid or self-hosted one) without touching the app.
const httpErr = (status, message) => Object.assign(new Error(message), { status });
const OSRM = (process.env.OSRM_URL || 'https://router.project-osrm.org').replace(/\/+$/, '');
const MAX = 60;
const cache = new Map();

/** body.points = [[lat, lng], ...], the first one is where the trip starts. Returns the visiting order of the OTHER points. */
export async function trip(body) {
  const pts = Array.isArray(body?.points) ? body.points : [];
  if (pts.length < 2 || pts.length > MAX) throw httpErr(400, `Send 2 to ${MAX} points.`);
  if (!pts.every((p) => Array.isArray(p) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180)) throw httpErr(400, 'Bad point.');
  const key = pts.map((p) => `${(+p[0]).toFixed(5)},${(+p[1]).toFixed(5)}`).join(';');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 6 * 3600e3) return hit.v;
  const coords = pts.map((p) => `${(+p[1]).toFixed(6)},${(+p[0]).toFixed(6)}`).join(';');
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 15000);
  let j;
  try {
    const r = await fetch(`${OSRM}/trip/v1/driving/${coords}?source=first&destination=any&roundtrip=false&overview=full&geometries=geojson`,
      { signal: ac.signal, headers: { 'user-agent': 'DistributorDesk/1.15 (route planning for a dairy distributor)' } });
    j = await r.json();
  } catch { throw httpErr(502, 'Road router not reachable.'); } finally { clearTimeout(t); }
  if (j?.code !== 'Ok' || !j.trips?.[0]) throw httpErr(502, `Road router: ${j?.message || j?.code || 'no answer'}`);
  const tr = j.trips[0];
  // waypoints[i].waypoint_index = position of input point i in the trip; point 0 (the start) is position 0
  const pos = j.waypoints.map((w, i) => [w.waypoint_index, i]).sort((a, b) => a[0] - b[0]).map(([, i]) => i);
  const v = {
    order: pos.filter((i) => i !== 0).map((i) => i - 1), // indexes into the stops (points without the start)
    legs: tr.legs.map((l) => ({ km: Math.round(l.distance / 100) / 10, min: Math.round(l.duration / 60) })),
    km: Math.round(tr.distance / 100) / 10, min: Math.round(tr.duration / 60),
    line: tr.geometry.coordinates.map(([lng, lat]) => [Math.round(lat * 1e5) / 1e5, Math.round(lng * 1e5) / 1e5]),
  };
  if (cache.size > 300) cache.delete(cache.keys().next().value);
  cache.set(key, { at: Date.now(), v });
  return v;
}
