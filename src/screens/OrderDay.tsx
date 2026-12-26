import React from 'react';
import { View } from 'react-native';
import { s } from '../ui';
import { DAY, dayStart } from '../logic';
import { Chip } from './Retailers';

export const dayLabel = (ms: number) => new Date(ms).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
/** Today / Tomorrow / Day after chips for a delivery date (requests are taken the day before). */
export function DeliveryDay({ day, setDay }: { day: number; setDay: (d: number) => void }) {
  const t0 = dayStart(Date.now());
  return (
    <View style={[s.row, { gap: 8, flexWrap: 'wrap' }]}>
      {[['Today', t0], ['Tomorrow', t0 + DAY], ['Day after', t0 + 2 * DAY]].map(([l, ms]) => (
        <Chip key={l as string} on={day === ms} text={`${l} · ${dayLabel(ms as number)}`} onPress={() => setDay(ms as number)} />
      ))}
    </View>
  );
}
