// In-app updates from our own server (APK kept in Postgres, behind the login, never a public link).
// Fully automatic: the app checks on launch, on return to the app and every 10 minutes while open; a newer version is
// downloaded in the background and Android's own "Install" screen is opened straight away. Android always needs that one tap:
// no ordinary app can install itself silently. Dismissed? It comes back at the next check (the download is kept).
// Publish: scripts/publish.sh (see PROGRESS.md). Installs over the old app only if signed with the same key.
import { AppState, Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Application from 'expo-application';
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import { SERVER_URL, session } from './cloud';

const EVERY_MS = 10 * 60e3;
let last = 0, busy = false;
let progress: (s: string) => void = () => {};
// The INSTALLED app's version code as Android knows it (1.23.0 shipped with app.json still saying 43: comparing that with the server's 45
// asked to update forever). app.json is only the fallback.
const mine = () => Number(Application.nativeBuildVersion) || Constants.expoConfig?.android?.versionCode || 0;
export const appVersion = () => `${Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? '?'} (${mine() || '?'})`;
type Latest = { version_code: number; version: string; bytes: number };

/** The APK for this version, downloaded once and reused (a dismissed install does not download 30 MB again). */
async function download(r: Latest, token: string) {
  const dir = FileSystem.cacheDirectory!;
  const target = `${dir}update-${r.version_code}.apk`;
  // old downloads (other versions) are just clutter
  for (const f of await FileSystem.readDirectoryAsync(dir).catch(() => [] as string[]))
    if (/^(update-\d+|distributor-desk-update)\.apk$/.test(f) && f !== `update-${r.version_code}.apk`) await FileSystem.deleteAsync(dir + f, { idempotent: true });
  const have = await FileSystem.getInfoAsync(target);
  if (have.exists && have.size === r.bytes) return target;
  await FileSystem.deleteAsync(target, { idempotent: true });
  const dl = FileSystem.createDownloadResumable(`${SERVER_URL}/app/apk`, target, { headers: { authorization: `Bearer ${token}` } }, (e) =>
    progress(e.totalBytesExpectedToWrite ? `Downloading update ${r.version}... ${Math.round((e.totalBytesWritten / e.totalBytesExpectedToWrite) * 100)}%` : `Downloading update ${r.version}...`));
  const res = await dl.downloadAsync();
  if (!res || res.status !== 200) { await FileSystem.deleteAsync(target, { idempotent: true }); throw new Error(`Download failed (${res?.status ?? 'cancelled'})`); }
  return target;
}

/** Ask the server for the newest version; if newer, download it and open Android's installer. Returns a status line (for the button in More). */
export async function checkForUpdate(force = false): Promise<string> {
  const token = session()?.token;
  if (!token) return 'Log in first.';
  if (busy) return 'Getting the update...';
  if (!force && Date.now() - last < EVERY_MS) return '';
  busy = true;
  try {
    const r: Latest = await (await fetch(`${SERVER_URL}/app/latest`, { headers: { authorization: `Bearer ${token}` } })).json();
    last = Date.now(); // only after the server answered: a sleeping server is retried on the next check
    if (!(r.version_code > mine())) return `You have the latest version, ${appVersion()}.`;
    const file = await download(r, token);
    progress('');
    if (AppState.currentState !== 'active') { last = 0; return `Version ${r.version} is ready to install.`; } // show it when the app is back in front
    await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
      data: await FileSystem.getContentUriAsync(file), type: 'application/vnd.android.package-archive', flags: 1, // grant read
    });
    return `Version ${r.version} is ready: tap Install.`;
  } finally { busy = false; progress(''); }
}

/** Check on launch, whenever the app comes back to the front, and every 10 minutes while it is open. */
export function startAutoUpdate(onProgress: (s: string) => void) {
  if (Platform.OS !== 'android') return () => {};
  progress = onProgress;
  const check = () => { checkForUpdate().catch(() => { /* offline or server asleep: next time */ }); };
  check();
  const every = setInterval(() => { if (AppState.currentState === 'active') check(); }, 60e3); // checkForUpdate itself waits 10 min between checks
  const sub = AppState.addEventListener('change', (st) => { if (st === 'active') check(); });
  return () => { clearInterval(every); sub.remove(); };
}
