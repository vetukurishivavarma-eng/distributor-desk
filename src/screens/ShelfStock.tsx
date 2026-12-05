import React, { useMemo, useState } from 'react';
import { Alert, FlatList, Pressable, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn, Search, Pill, useData, ask } from '../ui';
import { DAY, groupOf, inr, pointOf, MAIN_POINT, parseShelfSheet, shelfTemplate, ProductGroup } from '../logic';
import { pickSheet, shareXlsx } from '../files';
import DateBar from './DateBar';
import FinalCountGap from './FinalCountGap';
import WrongDayCount from './WrongDayCount';

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Final stock on the shelf (physical count) at the stock point, at the end of the day.
 * Type what is really on the shelf for each product, or download the Excel template, fill the last column and upload it.
 * Saving makes the app's stock = the count; the differences (short / extra) show here and in Close the day.
 */
export default function ShelfStock({ route }: any) {
  // morning = the morning stock check after the GCMMF bill: physical count vs yesterday's closing + the bill (- already sold)
  const morning = !!route?.params?.morning;
  const [d] = useData(() => {
    const day = db.workDay();
    const vanOpen = db.dispatchOrders(day).filter((o) => !o.counter && pointOf(o.route) !== MAIN_POINT && !o.delivered_at).length;
    // "In app" = the app's stock on the working date (a past date shows that day's stock, not today's)
    // morning: "should be on shelf" = yesterday's closing + today's GCMMF bill, nothing else; once counted, the count is the stock
    const at = db.appStockAt(morning ? db.stamp() : db.dayEnd());
    // morning: how "expected" is made up, per product: yesterday's closing, + GCMMF bill, - sold so far, ± earlier checks
    const parts = morning ? new Map(db.stockReport(day).map((r) => [r.p.id, r])) : null;
    // products whose closing yesterday was the final shelf count (that count IS yesterday's closing stock)
    const finalYday = morning ? new Set(db.shelfCountsOn(day - DAY).map((c) => c.product_id)) : new Set<number>();
    const billIn = morning ? db.stockPointsDay(day).godown.received : 0;
    const mc = morning ? new Set(db.shelfCountsOn(day, true).map((c) => c.product_id)) : new Set<number>();
    const shelf = (id: number, fallback: number) => {
      if (!morning) return at.get(id) ?? fallback;
      if (mc.has(id)) return at.get(id) ?? fallback; // counted this morning: the stock now (= the count, less bills made after it)
      const r = parts?.get(id);
      return r ? Math.round((r.opening + r.recv) * 1000) / 1000 : at.get(id) ?? fallback;
    };
    return { day, today: db.isWorkToday(), parts, billIn, finalYday, mc, ps: db.products().map((p) => ({ ...p, stock: shelf(p.id, p.stock) })),
      counted: new Map(db.shelfCountsOn(day, morning).map((c) => [c.product_id, c])), vanOpen: morning ? 0 : vanOpen };
  }, [morning]);
  const countWord = morning ? 'Morning check' : 'Shelf count';
  const [grp, setGrp] = useState<ProductGroup>('fresh');
  const [q, setQ] = useState('');
  const [typed, setTyped] = useState<Record<number, string>>({});
  const [why, setWhy] = useState<Record<number, string>>({}); // short rows: Leak / Not traceable
  const [from, setFrom] = useState<{ file: string; n: number; unmatched: string[] } | null>(null);
  const [busy, setBusy] = useState(false);

  const entered = useMemo(() => d.ps.flatMap((p) => {
    const t = typed[p.id];
    if (t == null || t.trim() === '') return [];
    const qty = Number(t);
    return Number.isFinite(qty) && qty >= 0 ? [{ p, qty: r3(qty), diff: r3(qty - p.stock) }] : [];
  }), [d.ps, typed]);
  const short = r3(entered.reduce((a, x) => a + Math.min(x.diff, 0), 0));
  const extra = r3(entered.reduce((a, x) => a + Math.max(x.diff, 0), 0));
  const shortValue = entered.reduce((a, x) => a + Math.min(x.diff, 0) * (x.p.cost || 0), 0);

  const ql = q.trim().toLowerCase();
  const list = useMemo(() => d.ps.filter((p) => {
    if (ql) return p.name.toLowerCase().includes(ql) || p.code.toLowerCase().includes(ql) || p.unit.toLowerCase().includes(ql);
    // packaged dairy is a long list (1,400+): show what is in stock, counted or typed; search finds the rest
    return groupOf(p.category) === grp && (grp === 'fresh' || p.stock !== 0 || typed[p.id] != null || d.counted.has(p.id));
  }), [d, ql, grp, typed]);

  const template = async () => {
    try {
      const rows = shelfTemplate(d.ps.filter((p) => groupOf(p.category) === 'fresh' || p.stock !== 0));
      await shareXlsx(`${morning ? 'Morning' : 'Shelf'}-stock-${db.dayKey(d.day)}.xlsx`, { 'Shelf stock': rows }, 'Shelf stock template');
    } catch (e: any) { Alert.alert('Could not make the template', e.message ?? String(e)); }
  };
  const upload = async () => {
    setBusy(true);
    try {
      const sheet = await pickSheet();
      if (!sheet) return;
      const r = parseShelfSheet(sheet.grid, d.ps);
      if (r.error) return Alert.alert('Could not read this file', r.error);
      if (!r.lines.length) return Alert.alert('Nothing filled in', `No numbers found in the "Final stock on shelf" column of ${sheet.name}.`);
      setTyped((m) => ({ ...m, ...Object.fromEntries(r.lines.map((l) => [l.id, String(l.qty)])) }));
      setFrom({ file: sheet.name, n: r.lines.length, unmatched: r.unmatched });
    } catch (e: any) { Alert.alert('Could not open file', e.message ?? String(e)); } finally { setBusy(false); }
  };
  const save = async () => {
    const msg = `${entered.length} product${entered.length === 1 ? '' : 's'} counted.` +
      (short ? `\nShort: ${-short} packets${shortValue ? ` (${inr(-shortValue)} at landing price)` : ''}.` : '') +
      (short ? '\n' + db.SHORT_REASONS.map((r) => `${r}: ${-r3(entered.filter((x) => x.diff < 0 && (why[x.p.id] || 'Not traceable') === r).reduce((a, x) => a + x.diff, 0))}`).join(' · ') : '') +
      (extra ? `\nExtra: ${extra} packets.` : '') + (!short && !extra ? '\nEverything matches the app.' : '') +
      '\n\nThe shelf is right: the app\'s stock will be set to these numbers.';
    if (!(await ask(morning ? 'Save morning stock?' : 'Save shelf stock?', msg, 'Save'))) return;
    try {
      db.saveShelfCount(entered.map((x) => ({ id: x.p.id, qty: x.qty, reason: why[x.p.id] })), morning);
      setTyped({}); setWhy({}); setFrom(null);
      Alert.alert(morning ? 'Morning stock saved' : 'Shelf stock saved', morning ? 'Stock now matches the shelf. Next: sales.' : 'Stock now matches the shelf. Next: Close the day.');
    } catch (e: any) { Alert.alert('Not saved', e.message); }
  };

  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <FlatList data={list} keyExtractor={(p) => String(p.id)} keyboardShouldPersistTaps="handled" initialNumToRender={20} windowSize={7}
        contentContainerStyle={{ padding: 16, gap: 8 }}
        ListHeaderComponent={<View style={{ gap: 10, marginBottom: 4 }}>
          <DateBar />
          {morning ? <FinalCountGap day={d.day - DAY} label="opening" /> : <FinalCountGap day={d.day} label="closing" />}
          <WrongDayCount />
          {!morning && d.today && Date.now() < d.day + 6 * 3600e3 && (
            <View style={[s.card, { backgroundColor: C.butterSoft, borderColor: '#F0D9A8', gap: 6 }]}>
              <Text style={[s.t, { fontWeight: '700', color: '#8A5A0B' }]}>It is after midnight</Text>
              <Text style={s.sub}>A count saved now is TODAY's closing. Counting last night's stock (yesterday's closing)? Switch to yesterday first (allowed until 6 am).</Text>
              <Btn small icon="calendar-outline" title="Count for yesterday" onPress={() => { try { db.setWorkDay(d.day - DAY); } catch (e: any) { Alert.alert('Not changed', e.message); } }} />
            </View>
          )}
          {d.vanOpen > 0 && (
            <View style={[s.row, { backgroundColor: C.redSoft, borderRadius: 12, padding: 10, alignItems: 'flex-start' }]}>
              <Ionicons name="warning-outline" size={20} color={C.red} />
              <Text style={[s.t, { flex: 1, color: C.red, fontSize: 14 }]}>
                {d.vanOpen} van bill{d.vanOpen === 1 ? ' is' : 's are'} not marked delivered yet, so unsold packets from the vans are not back in stock.
                Count after the vans are back and every delivery is marked, or the count will be off.
              </Text>
            </View>
          )}
          {morning && d.billIn === 0 && (
            <View style={[s.row, { backgroundColor: C.butterSoft, borderRadius: 12, padding: 10, alignItems: 'flex-start' }]}>
              <Ionicons name="document-text-outline" size={20} color="#8A5A0B" />
              <Text style={[s.t, { flex: 1, color: '#8A5A0B', fontSize: 14 }]}>No GCMMF bill entered for today yet. Enter it first (GCMMF bills → Add to stock) to compare the bill with the shelf. Entered later, it does not change the counted stock: the count is the stock.</Text>
            </View>
          )}
          <Text style={s.sub}>{morning
            ? 'Each product shows what came in today\'s GCMMF bill and what should be on the shelf (yesterday\'s closing + the bill). Count the shelf and type it under Physical stock count. What you type becomes the stock, exactly; differences are highlighted. Leave a product empty if you did not count it. Or use Excel:'
            : 'Count what is on the shelf now and type it in. Leave a product empty if you did not count it. Or use Excel:'}</Text>
          <View style={s.row}>
            <Btn small kind="ghost" icon="download-outline" title="Get Excel template" onPress={template} style={{ flex: 1 }} />
            <Btn small kind="ghost" icon="cloud-upload-outline" title="Upload filled Excel" busy={busy} onPress={upload} style={{ flex: 1 }} />
          </View>
          {from && (
            <View style={{ backgroundColor: C.butterSoft, borderRadius: 10, padding: 8, gap: 2 }}>
              <Text style={[s.sub, { color: '#8A5A0B' }]}>Filled {from.n} product{from.n === 1 ? '' : 's'} from {from.file}. Check the numbers, then Save.</Text>
              {from.unmatched.length > 0 && <Text style={[s.sub, { color: C.red }]}>Not matched ({from.unmatched.length}): {from.unmatched.slice(0, 6).join(', ')}{from.unmatched.length > 6 ? ', ...' : ''}</Text>}
            </View>
          )}
          <View style={[s.row, { gap: 8 }]}>
            {(['fresh', 'dairy'] as const).map((g) => (
              <Pressable key={g} onPress={() => setGrp(g)} accessibilityRole="tab" accessibilityState={{ selected: grp === g }}
                style={{ flex: 1, paddingVertical: 8, borderRadius: 10, alignItems: 'center', backgroundColor: grp === g ? C.blue : C.card, borderWidth: 1, borderColor: grp === g ? C.blue : C.line }}>
                <Text style={{ fontWeight: '700', color: grp === g ? '#fff' : C.ink }}>{g === 'fresh' ? 'Milk & curd' : 'Packaged dairy'}</Text>
              </Pressable>
            ))}
          </View>
          <Search value={q} onChangeText={setQ} placeholder="Search any product" />
          {grp === 'dairy' && !ql && <Text style={s.sub}>Showing packaged products that have stock. Search to count any other one.</Text>}
          <View style={[s.row, { paddingHorizontal: 12, paddingTop: 4, borderBottomWidth: 1, borderColor: C.line, paddingBottom: 6 }]}>
            <Text style={[s.label, { flex: 1 }]}>{morning ? "Product · today's GCMMF bill" : 'Product'}</Text>
            <Text style={[s.label, { width: 92, textAlign: 'center' }]}>Physical stock count</Text>
          </View>
        </View>}
        ListEmptyComponent={<Text style={s.sub}>No products here.</Text>}
        renderItem={({ item: p }) => {
          const t = typed[p.id] ?? '';
          const has = t.trim() !== '' && Number.isFinite(Number(t));
          const diff = has ? r3(Number(t) - p.stock) : 0;
          const c = d.counted.get(p.id);
          return (
            <View style={[s.card, s.row, { paddingVertical: 10, borderColor: has ? (diff ? C.red : C.green) : C.line, borderWidth: has && diff ? 2 : 1,
              backgroundColor: has && diff ? C.redSoft : C.card }]}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={s.t} numberOfLines={2}>{p.name} <Text style={s.sub}>{p.unit}</Text></Text>
                {morning && (() => {
                  const inBill = d.parts?.get(p.id)?.recv || 0;
                  return inBill
                    ? <Text style={[s.sub, { color: C.green }]}>Today's GCMMF bill: <Text style={{ fontWeight: '800', color: C.green }}>+{inBill}</Text></Text>
                    : <Text style={s.sub}>Not in today's GCMMF bill</Text>;
                })()}
                {morning && d.mc.has(p.id)
                  ? <Text style={s.sub}>Counted this morning · stock now: <Text style={{ fontWeight: '700', color: C.ink }}>{p.stock}</Text></Text>
                  : <Text style={s.sub}>{morning ? 'Should be on shelf' : `In app${d.today ? '' : ' that day'}`}: <Text style={{ fontWeight: '700', color: p.stock < 0 ? C.red : C.ink }}>{p.stock}</Text></Text>}
                {morning && !d.mc.has(p.id) && (() => {
                  const r = d.parts?.get(p.id);
                  if (!r) return null;
                  return <Text style={s.sub}>= {d.finalYday.has(p.id) ? "yesterday's final stock" : 'yesterday closing'} {r.opening}{r.recv ? ` + bill ${r.recv}` : ''}</Text>;
                })()}
                {!morning && c ? <Text style={s.sub}>{c.diff ? `${countWord} ${d.today ? 'today' : 'that day'}: app was ${c.diff > 0 ? `${c.diff} short of` : `${-c.diff} over`} the shelf, corrected` : `${countWord} ${d.today ? 'today' : 'that day'}: matched ✓`}</Text> : null}
                {p.stock < 0 && !has && <Text style={[s.sub, { color: C.red }]}>Below zero: more was billed than the app knows came in. Is a GCMMF bill not added to stock?</Text>}
                {has && <Pill tone={diff < 0 ? 'red' : diff > 0 ? 'butter' : 'green'} text={diff < 0 ? `${-diff} short` : diff > 0 ? `${diff} extra` : 'Matches'} />}
                {has && diff < 0 && <View style={[s.row, { gap: 6, flexWrap: 'wrap' }]}>
                  {db.SHORT_REASONS.map((r) => { const on = (why[p.id] || 'Not traceable') === r; return (
                    <Pressable key={r} onPress={() => setWhy((m) => ({ ...m, [p.id]: r }))} accessibilityRole="radio" accessibilityState={{ selected: on }}
                      style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 99, borderWidth: 1, borderColor: on ? C.red : C.line, backgroundColor: on ? C.red : '#fff' }}>
                      <Text style={{ fontSize: 13, fontWeight: '700', color: on ? '#fff' : C.ink }}>{r}</Text>
                    </Pressable>); })}
                </View>}
              </View>
              <View style={{ width: 92, alignItems: 'center', gap: 2 }}>
              <Text style={{ fontSize: 11, fontWeight: '700', color: C.sub }}>Physical count</Text>
              <TextInput value={t} placeholder="—" placeholderTextColor="#B8BEC1" keyboardType="decimal-pad" selectTextOnFocus
                accessibilityLabel={'Physical stock count: ' + p.name} onChangeText={(v) => setTyped((m) => ({ ...m, [p.id]: v.replace(/[^0-9.]/g, '') }))}
                style={{ width: 76, textAlign: 'center', fontSize: 19, fontWeight: '800', color: C.ink, paddingVertical: 6, borderWidth: 1.5,
                  borderRadius: 10, borderColor: has ? C.butter : C.line, backgroundColor: has ? C.butterSoft : '#fff' }} />
              </View>
            </View>
          );
        }} />
      <View style={{ backgroundColor: C.card, borderTopWidth: 1, borderColor: C.line, padding: 14, gap: 8 }}>
        <View style={s.row}>
          <View style={{ flex: 1 }}>
            <Text style={s.sub}>{entered.length} counted{short ? ` · ${-short} short` : ''}{extra ? ` · ${extra} extra` : ''}</Text>
            {shortValue < 0 && <Text style={[s.t, { color: C.red, fontWeight: '700' }]}>Short {inr(-shortValue)}</Text>}
          </View>
          <Btn icon="checkmark-circle" title={morning ? 'Save morning stock' : 'Save shelf stock'} disabled={!entered.length} onPress={save} />
        </View>
      </View>
    </SafeAreaView>
  );
}
