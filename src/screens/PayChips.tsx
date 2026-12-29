import React, { useState } from 'react';
import { Text, View } from 'react-native';
import * as db from '../db';
import { cashRecipients, session } from '../cloud';
import { C, s } from '../ui';
import { Chip } from './Retailers';

let users: string[] = []; // the app's active users, kept for the next payment (and when there is no internet)
type Way = { mode: string; to: string };
/**
 * How a shop paid, the same choices everywhere (1.46.41, client 26-Dec-2026: "cash, UPI to bank, UPI to Prasad, UPI to any other user"):
 * Cash / UPI to the usual person / UPI to BOI / UPI to another user, picked from the list. `all` = "All ..." buttons, UPI only.
 */
export default function PayChips({ value, onPick, extra = [], all, upi }: { value: Way | null; onPick: (w: db.PayWay) => void; extra?: db.PayWay[]; all?: boolean; upi?: boolean }) {
  const [open, setOpen] = useState(false), [names, setNames] = useState<string[]>([]);
  const base = db.payWays().filter((w) => !(all || upi) || w.mode === 'UPI'), is = (w: Way) => !!value && value.mode === w.mode && (w.mode !== 'UPI' || value.to === w.to);
  const other = value?.mode === 'UPI' && value.to && !base.some(is) ? value.to : '';
  const list = (more: string[]) => { const usual = base.map((w) => w.to); setNames([...new Set([...more, session()?.user.name ?? '', ...db.cashPeople()])].filter((n) => n && n !== db.CASH_OFFICE && !usual.includes(n)).sort((a, b) => a.localeCompare(b))); };
  const toggle = () => {
    setOpen(!open); if (open) return;
    list(users); cashRecipients().then((u) => { users = u; list(u); }).catch(() => {}); // no internet: the names already known on this phone
  };
  const pick = (w: db.PayWay) => { setOpen(false); onPick(w); };
  return (
    <View style={{ gap: 6 }}>
      <View style={[s.row, { flexWrap: 'wrap', gap: 6 }]}>
        {base.map((w) => <Chip key={w.label} on={is(w)} text={all ? `All ${w.label}` : w.label} onPress={() => pick(w)} />)}
        <Chip on={!!other} text={other ? `UPI to ${other} ›` : all ? 'All UPI to other ›' : 'UPI to other ›'} onPress={toggle} />
        {extra.map((w) => <Chip key={w.label} on={is(w)} text={w.label} onPress={() => pick(w)} />)}
      </View>
      {open && <View style={{ gap: 6, backgroundColor: C.butterSoft, borderRadius: 10, padding: 8 }}>
        <Text style={s.sub}>{names.length ? 'Whose UPI did the shop pay to?' : 'No other user found. Check the internet and tap again.'}</Text>
        <View style={[s.row, { flexWrap: 'wrap', gap: 6 }]}>{names.map((n) => <Chip key={n} on={n === other} text={n} onPress={() => pick({ mode: 'UPI', to: n, label: db.payText({ mode: 'UPI', upi_to: n }) })} />)}</View>
      </View>}
    </View>
  );
}
