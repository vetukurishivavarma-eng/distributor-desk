import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as db from '../db';
import { C, s, Btn, Sheet, useData } from '../ui';
import { DAY, dayStart } from '../logic';

const long = (ms: number) => new Date(ms).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

/** The working date (like Tally's F2): every entry is made on it. Ops/admin tap to pick another date. Shows if the day is closed. */
export default function DateBar() {
  const [d] = useData(() => ({ day: db.workDay(), today: db.isWorkToday(), closed: db.dayClosed(db.workDay()), frozen: db.isFrozen(db.workDay()), past: !db.isWorkToday() }));
  const [open, setOpen] = useState(false);
  const can = db.canChangeDay(); // a partner picks a date to look at, never enters; the stock point too (1.43.10)
  const go = (ms: number) => { try { db.setWorkDay(ms); } catch { /* future / not allowed */ } };
  const bg = d.closed ? C.redSoft : d.today ? C.blueSoft : C.butterSoft;
  const fg = d.closed ? C.red : d.today ? C.blue : '#8A5A0B';
  return (
    <>
      <Pressable onPress={() => can && setOpen(true)} accessibilityRole="button" accessibilityLabel={`Working date ${long(d.day)}${d.closed ? ', closed' : ''}`}
        style={[s.row, { backgroundColor: bg, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 14 }]}>
        <Ionicons name={d.closed ? 'lock-closed' : 'calendar'} size={20} color={fg} />
        <View style={{ flex: 1 }}>
          <Text style={{ color: fg, fontSize: 13, fontWeight: '700' }}>{d.today ? 'TODAY' : 'WORKING DATE (not today)'}{d.closed ? ' · CLOSED' : d.frozen ? ' · FROZEN' : d.past ? ' · UNFROZEN' : ''}</Text>
          <Text style={{ color: C.ink, fontSize: 18, fontWeight: '800' }}>{long(d.day)}</Text>
        </View>
        {can && <Text style={{ color: fg, fontWeight: '700' }}>Change</Text>}
      </Pressable>
      <Sheet visible={open} onClose={() => setOpen(false)} title="Working date">
        <Text style={s.sub}>New orders, payments, returns and bills are entered on this date. Each day's entries stay on that day.</Text>
        <View style={[s.row, { justifyContent: 'space-between' }]}>
          <Btn kind="ghost" icon="chevron-back" title="Day before" onPress={() => go(dayStart(d.day - DAY / 2))} />
          <Btn kind="ghost" icon="chevron-forward" title="Next day" disabled={d.today} onPress={() => go(dayStart(d.day + DAY * 1.5))} />
        </View>
        <Text style={[s.h2, { textAlign: 'center' }]}>{long(d.day)}{d.closed ? '  🔒' : ''}</Text>
        {d.closed ? <Text style={[s.sub, { color: C.red, textAlign: 'center' }]}>This day is closed by {d.closed.by_name || 'admin'}{db.isAdmin() ? '. As admin you can still correct it or reopen it in Day closing.' : '. Only an admin can change it.'}</Text> : null}
        {!d.closed && d.past && <Text style={[s.sub, { textAlign: 'center', color: d.frozen ? C.red : '#8A5A0B' }]}>
          {d.frozen ? `A previous day is frozen: ${db.isAdmin() ? 'only you (admin) can enter or change things on it.' : 'look only. Ask an admin to unfreeze it to enter or change anything.'}` : 'Unfrozen by admin: ops can enter on this day.'}
        </Text>}
        {!d.closed && d.past && db.isAdmin() && <Btn kind="ghost" icon={d.frozen ? 'lock-open-outline' : 'snow-outline'} title={d.frozen ? 'Unfreeze this day (admin)' : 'Freeze this day again'}
          onPress={() => { try { db.setDayFrozen(d.day, !d.frozen); } catch { /* admin only */ } }} />}
        <Btn icon="today-outline" title="Back to today" disabled={d.today} onPress={() => { go(Date.now()); setOpen(false); }} />
        <Btn kind="ghost" title="Done" onPress={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
