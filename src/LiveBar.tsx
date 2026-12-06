import React, { useEffect, useState } from 'react';
import { Platform, Text } from 'react-native';
import { liveState, onSyncStatus, syncNow } from './sync';
import { subscribe } from './db';
import { C } from './ui';

const clock = (t: number) => new Date(t).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

/**
 * Shown on every screen, for every login, ONLY when this phone is not live with the server (1.36.0):
 * red = cannot reach the server (what is on screen is from the last update; entries typed now are not seen by others yet);
 * amber = entries typed here are taking long to reach the server. Tap to try again.
 */
export default function LiveBar() {
  const [s, set] = useState(liveState);
  useEffect(() => {
    const up = () => set(liveState());
    const a = onSyncStatus(up), b = subscribe(up), t = setInterval(up, 5000);
    return () => { a(); b(); clearInterval(t); };
  }, []);
  const slow = s.unsent > 0 && s.oldestUnsent > 0 && Date.now() - s.oldestUnsent > 15_000;
  if (s.online && !slow) return null;
  const top = Platform.OS === 'web' ? 6 : 36;
  const text = !s.online
    ? `No connection to the server. Showing data from ${s.lastAt ? clock(s.lastAt) : 'the last update'}.${s.unsent ? ` ${s.unsent} entr${s.unsent === 1 ? 'y' : 'ies'} not sent yet: others cannot see ${s.unsent === 1 ? 'it' : 'them'}.` : ''} Tap to retry.`
    : `${s.unsent} entr${s.unsent === 1 ? 'y' : 'ies'} still going to the server… Tap to retry.`;
  return (
    <Text onPress={() => { syncNow().catch(() => {}); }} accessibilityRole="alert"
      style={{ backgroundColor: s.online ? '#8A5A0B' : C.red, color: '#fff', textAlign: 'center', paddingTop: top, paddingBottom: 8, paddingHorizontal: 12, fontWeight: '700' }}>
      {text}
    </Text>
  );
}
