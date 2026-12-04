// This phone's own position while a screen is open (saving a shop's location, the route map). Asks for location "while using the app".
import * as Location from 'expo-location';
import { Platform } from 'react-native';

export type Fix = { lat: number; lng: number; acc: number | null; at: number };
/** Calls `cb` with each new fix (GPS, about every second / 2 m). Returns a stop function. `onError` gets a message to show. */
/** `precise`: best GPS every second (saving a shop's location, a short time); else a fix every 5 s / 10 m (route map, kept open while driving). */
export function watchHere(cb: (f: Fix) => void, onError: (msg: string) => void, precise = true) {
  // website: the browser's own geolocation (expo-location's web watcher crashes when it is stopped)
  if (Platform.OS === 'web') {
    if (typeof navigator === 'undefined' || !navigator.geolocation) { onError('This browser cannot give a location.'); return () => {}; }
    const w = navigator.geolocation.watchPosition((l) => cb({ lat: l.coords.latitude, lng: l.coords.longitude, acc: l.coords.accuracy ?? null, at: l.timestamp }),
      (e) => onError(e.code === 1 ? 'Location is not allowed for this website. Allow it in the browser.' : 'No location from the browser.'),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
    return () => navigator.geolocation.clearWatch(w);
  }
  let sub: Location.LocationSubscription | null = null, stopped = false;
  (async () => {
    try {
      const p = await Location.requestForegroundPermissionsAsync();
      if (!p.granted) return onError('Location is not allowed. Allow location for this app in the phone settings.');
      const s = await Location.watchPositionAsync(precise ? { accuracy: Location.Accuracy.BestForNavigation, timeInterval: 1000, distanceInterval: 2 }
        : { accuracy: Location.Accuracy.High, timeInterval: 5000, distanceInterval: 10 },
        (l) => cb({ lat: l.coords.latitude, lng: l.coords.longitude, acc: l.coords.accuracy ?? null, at: l.timestamp }));
      if (stopped) s.remove(); else sub = s;
    } catch (e: any) { onError(e?.message ?? 'Location is off. Turn on location (GPS).'); }
  })();
  return () => { stopped = true; sub?.remove(); };
}
