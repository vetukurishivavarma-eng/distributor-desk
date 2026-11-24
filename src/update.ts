// In-app updates from our own server (APK kept in Postgres, behind the access key, never a public link).
// Publish: cd server && node --env-file=.env publish-apk.mjs <apk> <versionCode> <version>
// Installs over the old app only if signed with the same key (~/distributor-desk-keystore).
import { Alert, AppState, Platform } from 'react-native';
import Constants from 'expo-constants';
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import { cloudConfig } from './cloud';

const EVERY_MS = 6 * 3600e3;
let last = 0, asking = false;

async function install(onProgress: (s: string) => void) {
  const { url, key } = cloudConfig();
  const target = `${FileSystem.cacheDirectory}distributor-desk-update.apk`;
  await FileSystem.deleteAsync(target, { idempotent: true });
  const dl = FileSystem.createDownloadResumable(`${url}/app/apk`, target, { headers: { 'x-key': key } }, (e) =>
    onProgress(e.totalBytesExpectedToWrite ? `Downloading update... ${Math.round((e.totalBytesWritten / e.totalBytesExpectedToWrite) * 100)}%` : 'Downloading update...'));
  const res = await dl.downloadAsync();
  if (!res || res.status !== 200) throw new Error(`Download failed (${res?.status ?? 'cancelled'})`);
  await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
    data: await FileSystem.getContentUriAsync(res.uri), type: 'application/vnd.android.package-archive', flags: 1, // grant read
  });
}

async function check(onProgress: (s: string) => void) {
  const { url, key } = cloudConfig();
  if (!url || !key || asking || Date.now() - last < EVERY_MS) return;
  last = Date.now();
  try {
    const r = await (await fetch(`${url}/app/latest`, { headers: { 'x-key': key } })).json();
    const mine = Constants.expoConfig?.android?.versionCode ?? 0;
    if (!(r.version_code > mine)) return;
    asking = true;
    Alert.alert(`Update available: ${r.version}`, `You have ${Constants.expoConfig?.version}. Your data stays as it is.`, [
      { text: 'Later', style: 'cancel', onPress: () => { asking = false; } },
      { text: 'Update', onPress: () => install(onProgress)
          .catch((e) => Alert.alert('Update failed', String(e?.message ?? e)))
          .finally(() => { asking = false; onProgress(''); }) },
    ], { cancelable: false });
  } catch { /* offline or server asleep: try next time */ }
}

/** Check on launch and whenever the app comes back to the front (at most every 6 hours). */
export function startAutoUpdate(onProgress: (s: string) => void) {
  if (Platform.OS !== 'android') return () => {};
  check(onProgress);
  const sub = AppState.addEventListener('change', (st) => { if (st === 'active') check(onProgress); });
  return () => sub.remove();
}
