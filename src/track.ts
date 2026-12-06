// Live GPS for delivery logins, only while ON DUTY = they have undelivered orders today. Android shows a
// "Sharing location for deliveries" notification while it runs; it stops by itself when the last shop is done or on log out.
// Points queue in SQLite (no signal on the road is normal) and go to the server's /track, not into the shared sync.
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { AppState, Platform } from 'react-native';
const WEB = Platform.OS === 'web'; // the website does not track location (phones only)
import { call, onSession, session } from './cloud';
import * as db from './db';
import { dayStart } from './logic';

const TASK = 'desk-delivery-location';
db.db.execSync('CREATE TABLE IF NOT EXISTS track_queue(at INTEGER PRIMARY KEY, lat REAL NOT NULL, lng REAL NOT NULL, acc REAL)');

type Loc = { timestamp: number; coords: { latitude: number; longitude: number; accuracy: number | null } };
function queue(locs: Loc[]) {
  for (const l of locs) db.db.runSync('INSERT OR IGNORE INTO track_queue(at, lat, lng, acc) VALUES (?,?,?,?)',
    Math.round(l.timestamp), l.coords.latitude, l.coords.longitude, l.coords.accuracy ?? null);
}

// Must be defined when the JS starts (this file is imported by App.tsx), so Android can wake it in the background.
if (!WEB) TaskManager.defineTask(TASK, async ({ data, error }) => {
  if (error) return;
  queue(((data as any)?.locations ?? []) as Loc[]);
  // battery: send in batches (every ~3 min or 20 points), not one network call per point
  const n = db.db.getFirstSync<{ n: number }>('SELECT COUNT(*) n FROM track_queue')!.n;
  if (n >= 20 || Date.now() - lastFlush > 180_000) await flush().catch(() => { /* offline: stays queued */ });
  // off duty now (9 pm, or every shop done on another phone): stop the GPS from here, without waiting for the app to be opened
  if (!onDuty()) { await flush().catch(() => {}); await Location.stopLocationUpdatesAsync(TASK).catch(() => {}); }
});
let lastFlush = 0;

let flushing = false;
/** Send queued points (max 200 per call). */
export async function flush() {
  if (flushing || session()?.user.role !== 'delivery') return;
  flushing = true;
  lastFlush = Date.now();
  try {
    for (;;) {
      const pts = db.db.getAllSync<{ at: number; lat: number; lng: number; acc: number | null }>('SELECT * FROM track_queue ORDER BY at LIMIT 200');
      if (!pts.length) return;
      await call('POST', '/track', { points: pts.map((p) => ({ at: p.at, lat: p.lat, lng: p.lng, acc: p.acc ?? undefined })) });
      db.db.runSync('DELETE FROM track_queue WHERE at <= ?', pts[pts.length - 1].at);
    }
  } finally { flushing = false; }
}

/** A delivery login with at least one undelivered order today (or older, still assigned). */
export function onDuty() {
  // working hours only (05:00-21:00): a delivery left unmarked does not keep the GPS on all night
  const h = new Date().getHours();
  if (h < 5 || h >= 21) return false;
  const u = session()?.user;
  if (!u || u.role !== 'delivery') return false;
  return db.dispatchOrders(dayStart(Date.now()), u.id).some((o) => !o.delivered_at);
}

export type TrackState = 'on' | 'off-duty' | 'needs-permission';
export async function trackState(): Promise<TrackState> {
  if (WEB) return 'off-duty';
  const bg = await Location.getBackgroundPermissionsAsync();
  if (!bg.granted) return 'needs-permission';
  return (await TaskManager.isTaskRegisteredAsync(TASK)) ? 'on' : 'off-duty';
}

/** Ask for location "all the time" (Android sends the rider to Settings for that step). True when granted. */
export async function askPermission() {
  if (WEB) return false;
  const fg = await Location.requestForegroundPermissionsAsync();
  if (!fg.granted) return false;
  const bg = await Location.requestBackgroundPermissionsAsync();
  await syncTracking();
  return bg.granted;
}

/** Shops of my orders not marked delivered yet (for the reminder in the location notification and on Home). */
export function notMarked() {
  const u = session()?.user;
  if (!u || u.role !== 'delivery') return [];
  return [...new Set(db.dispatchOrders(dayStart(Date.now()), u.id).filter((o) => !o.delivered_at).map((o) => o.shop))];
}
let shownN = -1; // the count the location notification shows now

/** Start or stop to match duty. Safe to call often. */
export async function syncTracking() {
  if (WEB) return;
  try {
    const running = await TaskManager.isTaskRegisteredAsync(TASK);
    const want = onDuty() && (await Location.getBackgroundPermissionsAsync()).granted;
    const left = notMarked();
    // reminder (client 6-Dec-2026): the notification says how many shops are still not marked delivered; started again when it changes
    if (want && (!running || left.length !== shownN)) {
      shownN = left.length;
      const body = left.length ? `${left.length} shop${left.length === 1 ? '' : 's'} not marked delivered: ${left.slice(0, 3).join(', ')}${left.length > 3 ? '…' : ''}. Mark each shop so location stops.`
        : 'Stops by itself when all your shops are done.';
      await Location.startLocationUpdatesAsync(TASK, {
        // battery first (1.21.1): balanced accuracy (network + GPS when needed), a point every 60 s or 50 m moved, delivered in batches.
        // (1.14.0 had High / 30 s / 25 m: GPS on all day.) "Delivered" still takes one precise fix (stampPosition).
        accuracy: Location.Accuracy.Balanced, timeInterval: 60_000, distanceInterval: 50, deferredUpdatesInterval: 120_000, deferredUpdatesDistance: 100,
        pausesUpdatesAutomatically: false, showsBackgroundLocationIndicator: true,
        foregroundService: { notificationTitle: 'Sharing location for deliveries', notificationBody: body, notificationColor: '#1F4E79' },
      });
    } else if (!want && running) {
      shownN = -1;
      await Location.stopLocationUpdatesAsync(TASK);
      await flush().catch(() => {});
    }
  } catch { /* permission revoked or service not allowed right now: next call retries */ }
}

/** Where "delivered" is marked (proof of delivery). Null if no permission or no fix within a few seconds. */
export async function stampPosition(): Promise<{ lat: number; lng: number } | null> {
  if (WEB) return null;
  try {
    if (!(await Location.getForegroundPermissionsAsync()).granted) return null;
    const last = await Location.getLastKnownPositionAsync({ maxAge: 60_000, requiredAccuracy: 50 });
    const p = last ?? await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      new Promise<null>((r) => setTimeout(() => r(null), 8000)),
    ]);
    return p ? { lat: p.coords.latitude, lng: p.coords.longitude } : null;
  } catch { return null; }
}

/** Keep tracking matched to duty: after data changes (orders assigned / delivered), on app foreground, on log in / out. */
export function startDutyWatch() {
  let t: ReturnType<typeof setTimeout> | undefined;
  const soon = () => { clearTimeout(t); t = setTimeout(() => { syncTracking(); flush().catch(() => {}); }, 2000); };
  const offs = [
    db.subscribe(soon),
    onSession(soon),
    (() => { const s = AppState.addEventListener('change', (st) => { if (st === 'active') soon(); }); return () => s.remove(); })(),
  ];
  soon();
  return () => { clearTimeout(t); offs.forEach((f) => f()); };
}

