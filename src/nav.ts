import { Linking, Platform } from 'react-native';
import { navUrl, LatLng } from './logic';

/** Turn-by-turn driving directions in Google Maps (voice navigation on the phone; the directions page on the website). */
export async function openNav(to: LatLng) {
  const android = Platform.OS === 'android';
  try { await Linking.openURL(navUrl(to, android)); }
  catch { await Linking.openURL(navUrl(to, false)); } // no Google Maps app: the browser shows the directions
}
