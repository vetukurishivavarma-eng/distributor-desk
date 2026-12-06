import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, s } from '../ui';
import { packTag } from '../logic';
import type { autoPackLists } from '../db';

const crt = (n: number, per: number) => {
  if (!(per > 1)) return '';
  const c = Math.floor(n / per), l = Math.round((n - c * per) * 1000) / 1000;
  return c ? `${c} cr${l ? ` + ${l}` : ''}` : `${l} loose`;
};

/** Stock point Home: what to pack for each auto before it comes in (client 6-Dec-2026). Tap an auto to open its list. */
export default function AutoPack({ lists }: { lists: ReturnType<typeof autoPackLists> }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!lists.length) return null;
  return (
    <View style={{ gap: 8 }}>
      {lists.map((a) => (
        <View key={a.route} style={[s.card, { gap: 6 }]}>
          <Pressable onPress={() => setOpen(open === a.route ? null : a.route)} style={s.row} accessibilityRole="button" accessibilityLabel={`Pack for ${a.route}`}>
            <Ionicons name="cube" size={22} color={C.blue} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 17, fontWeight: '800', color: C.ink }}>Pack for {a.route}{a.rider ? <Text style={s.sub}>  {a.rider}</Text> : null}</Text>
              <Text style={s.sub}>{a.lines.length ? `${a.packets} packets · ${a.lines.length} products · ${a.shops} shop${a.shops === 1 ? '' : 's'}` : 'No orders yet for this day'}
                {a.bills && a.orders ? ` · ${a.bills} billed + ${a.orders} orders not billed yet` : a.bills ? ' · from the bills' : a.orders ? ' · from shop orders (bills not made yet)' : ''}</Text>
            </View>
            {a.lines.length > 0 && <Ionicons name={open === a.route ? 'chevron-up' : 'chevron-down'} size={22} color={C.sub} />}
          </Pressable>
          {open === a.route && <>
            <View style={[s.row, { borderBottomWidth: 1, borderColor: C.line, paddingBottom: 4 }]}>
              <Text style={[s.label, { flex: 1 }]}>Product</Text>
              <Text style={[s.label, { width: 84, textAlign: 'right' }]}>Crates</Text>
              <Text style={[s.label, { width: 64, textAlign: 'right' }]}>Packets</Text>
            </View>
            {a.lines.map((x) => (
              <View key={`${x.id ?? x.name}`} style={[s.row, { paddingVertical: 4 }]}>
                <Text style={[s.t, { flex: 1, fontSize: 15 }]} numberOfLines={2}>{x.name}{packTag(x) ? <Text style={s.sub}> {packTag(x)}</Text> : null}</Text>
                <Text style={[s.t, s.num, { width: 84, textAlign: 'right', fontWeight: '800', color: C.blue }]}>{crt(x.qty, x.per_crate)}</Text>
                <Text style={[s.t, s.num, { width: 64, textAlign: 'right', fontWeight: '700' }]}>{x.qty}</Text>
              </View>
            ))}
            <View style={[s.row, { borderTopWidth: 1, borderColor: C.line, paddingTop: 6 }]}>
              <Text style={[s.t, { flex: 1, fontWeight: '800' }]}>Total</Text>
              <Text style={[s.t, s.num, { fontWeight: '800' }]}>{a.packets} packets</Text>
            </View>
          </>}
        </View>
      ))}
    </View>
  );
}
