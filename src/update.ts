// In-app updates from our own server (APK kept in Postgres, behind the login, never a public link).
// Publish: cd server && node --env-file=.env publish-apk.mjs <apk> <versionCode> <version>
// Installs over the old app only if signed with the same key (~/distributor-desk-keystore).
import { Alert, AppState, Platform } from 'react-native';
import Constants from 'expo-constants';
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import { SERVER_URL, session } from './cloud';

const EVERY_MS = 10 * 60e3; // on launch, on return to the app (at most every 10 min), after saving cloud settings, or by button
let last = 0, asking = false;
let progress: (s: string) => void = () => {};
export const appVersion = () => `${Constants.expoConfig?.version ?? '?'} (${Constants.expoConfig?.android?.versionCode ?? '?'})`;

async function install(onProgress: (s: string) => void) {
  const url = SERVER_URL, token = session()?.token ?? '';
  const target = `${FileSystem.cacheDirectory}distributor-desk-update.apk`;
  await FileSystem.deleteAsync(target, { idempotent: true });
  const dl = FileSystem.createDownloadResumable(`${url}/app/apk`, target, { headers: { authorization: `Bearer ${token}` } }, (e) =>
    onProgress(e.totalBytesExpectedToWrite ? `Downloading update... ${Math.round((e.totalBytesWritten / e.totalBytesExpectedToWrite) * 100)}%` : 'Downloading update...'));
  const res = await dl.downloadAsync();
  if (!res || res.status !== 200) throw new Error(`Download failed (${res?.status ?? 'cancelled'})`);
  await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
    data: await FileSystem.getContentUriAsync(res.uri), type: 'application/vnd.android.package-archive', flags: 1, // grant read
  });
}

/** Ask the server for the newest version; offers it if newer. Returns a status line (used by the "Check for updates" button). */
export async function checkForUpdate(force = false): Promise<string> {
  const url = SERVER_URL, token = session()?.token;
  if (!token) return 'Log in first.';
  if (asking) return 'An update is already on screen.';
  if (!force && Date.now() - last < EVERY_MS) return '';
  const r = await (await fetch(`${url}/app/latest`, { headers: { authorization: `Bearer ${token}` } })).json();
  last = Date.now(); // only after the server answered: a sleeping server is retried on the next open
  const mine = Constants.expoConfig?.android?.versionCode ?? 0;
  if (!(r.version_code > mine)) return `You have the latest version, ${appVersion()}.`;
  asking = true;
  Alert.alert(`Update available: ${r.version}`, `You have ${Constants.expoConfig?.version}. Your data stays as it is.`, [
    { text: 'Later', style: 'cancel', onPress: () => { asking = false; } },
    { text: 'Update', onPress: () => install(progress)
        .catch((e) => Alert.alert('Update failed', String(e?.message ?? e)))
        .finally(() => { asking = false; progress(''); }) },
  ], { cancelable: false });
  return `Version ${r.version} is available.`;
}

/** Check on launch and whenever the app comes back to the front. */
export function startAutoUpdate(onProgress: (s: string) => void) {
  if (Platform.OS !== 'android') return () => {};
  progress = onProgress;
  const check = () => { checkForUpdate().catch(() => { /* offline or server asleep: next time */ }); };
  check();
  const sub = AppState.addEventListener('change', (st) => { if (st === 'active') check(); });
  return () => sub.remove();
}
