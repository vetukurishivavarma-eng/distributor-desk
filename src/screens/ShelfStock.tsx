import React, { useMemo, useState } from 'react';
import { Alert, FlatList, Pressable, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn, Search, Pill, useData, ask } from '../ui';
import { whenText, DAY, groupOf, inr, pointOf, MAIN_POINT, parseShelfSheet, shelfTemplate, ProductGroup, packTag, countKey, lineOf, dayStart } from '../logic';
import { pickSheet, shareXlsx } from '../files';
import DateBar from './DateBar';
import FinalCountGap from './FinalCountGap';
import WrongDayCount from './WrongDayCount';

const r3 = (n: number) => Math.round(n * 1000) / 1000;
/** Packets as crates + loose packets: 40 with 12 a crate -> { crates: 3, loose: 4 }. */
const split = (n: number, per: number) => (per > 0 && n > 0 ? { crates: Math.floor(r3(n / per)), loose: r3(n - Math.floor(r3(n / per)) * per) } : { crates: 0, loose: n });
/**
 * Products counted as one (client 9-Dec-2026: "count both paneer as one": fresh paneer 200 g in cartons of 15 or 45): one row on the
 * screen, under the first product's id, with the members' stock, bill, opening, sales and saved counts added up. Saved as that one
 * line; db.saveShelfCount (joinCounted) shares the packets out between the cartons.
 */
function joinRows<P extends { id: number; name: string; stock: number; per_crate: number }>(d: { ps: P[]; parts: Map<number, any> | null; mc: Set<number>;
  counted: Map<number, { diff: number }>; saved: Map<number, db.SavedShelfCount>; held: Map<number, number>; dir: Map<number, number>; guess: Map<number, number> }) {
  const groups = new Map<string, P[]>();
  for (const p of d.ps) { const k = countKey(p.name); if (k) groups.set(k, [...(groups.get(k) ?? []), p]); }
  for (const [k, g] of groups) {
    if (g.length < 2) continue;
    g.sort((a, b) => a.id - b.id);
    const main = g[0], ids = g.map((p) => p.id), add = (f: (id: number) => number) => Math.round(ids.reduce((a, id) => a + f(id), 0) * 1000) / 1000;
    const one = { ...main, name: `Amul Fresh Paneer ${k.replace('paneer ', '')} (cartons of ${g.map((p) => (p.name.match(/(\d+)\s*x\s*200/i) ?? [])[1] ?? '?').join(' + ')})`,
      stock: add((id) => d.ps.find((p) => p.id === id)!.stock), per_crate: 0 };
    d.ps = d.ps.filter((p) => !ids.includes(p.id) || p.id === main.id).map((p) => (p.id === main.id ? one : p));
    if (d.parts) { const rows = ids.map((id) => d.parts!.get(id)).filter(Boolean); if (rows.length) {
      const m: any = { ...rows[0] }; for (const f of Object.keys(m)) if (typeof m[f] === 'number') m[f] = Math.round(rows.reduce((a, x) => a + (x[f] ?? 0), 0) * 1000) / 1000;
      d.parts.set(main.id, m); } }
    if (ids.some((id) => d.mc.has(id))) d.mc.add(main.id);
    const cs = ids.map((id) => d.counted.get(id)).filter(Boolean) as { diff: number }[];
    if (cs.length) d.counted.set(main.id, { ...cs[0], diff: add((id) => d.counted.get(id)?.diff ?? 0) });
    const sv = ids.flatMap((id) => { const saved = d.saved.get(id); return saved ? [saved] : []; });
    if (sv.length) d.saved.set(main.id, { ...sv[0], diff: add((id) => d.saved.get(id)?.diff ?? 0),
      counted: add((id) => d.saved.get(id)?.counted ?? 0),
      received_count: sv.some((r) => r.received_count != null) ? add((id) => d.saved.get(id)?.received_count ?? 0) : null });
    const h = add((id) => d.held.get(id) ?? 0); if (h) d.held.set(main.id, h);
    const dr = add((id) => d.dir.get(id) ?? 0); if (dr) d.dir.set(main.id, dr);
    const gs = add((id) => d.guess.get(id) ?? 0); if (gs) d.guess.set(main.id, gs);
  }
  return d;
}
const box = { textAlign: 'center' as const, fontSize: 18, fontWeight: '800' as const, color: C.ink, paddingVertical: 6, borderWidth: 1.5, borderRadius: 10 };

/**
 * Final stock on the shelf (physical count) at the Uttamam stock point, at the end of the day.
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
    const loadAdjustments = morning ? null : new Map(db.stockPointBoard(day).rows
      .filter((r) => !r.finalCounted && r.loadAdjustment !== 0).map((r) => [r.id, r.loadAdjustment]));
    // morning: how "expected" is made up, per product: yesterday's closing, + GCMMF bill, - sold so far, ± earlier checks
    const parts = morning ? new Map(db.stockReport(day).map((r) => [r.p.id, r])) : null;
    // products whose closing yesterday was the final shelf count (that count IS yesterday's closing stock)
    const billIn = morning ? db.stockPointsDay(day).godown.received : 0;
    // 1.46.0: riders loading at the GCMMF godown: their packets are on the bill but never reach this shelf
    const direct = morning ? db.directLoads(day) : null;
    const mc = morning ? new Set(db.shelfCountsOn(day, true).map((c) => c.product_id)) : new Set<number>();
    const shelf = (id: number, fallback: number) => {
      if (!morning) return r3((at.get(id) ?? fallback) + (loadAdjustments?.get(id) ?? 0));
      if (mc.has(id)) return at.get(id) ?? fallback; // counted this morning: the stock now (= the count, less bills made after it)
      const r = parts?.get(id);
      return r ? Math.round((r.opening + r.recv) * 1000) / 1000 : at.get(id) ?? fallback;
    };
    const counted = new Map(db.shelfCountsOn(day, morning).map((c) => [c.product_id, c]));
    // Keep any residual stock or recorded count available for reconciliation.
    const ps = db.products().map((p) => ({ ...p, stock: shelf(p.id, p.stock) }))
      .filter((p) => day < dayStart(Date.now()) || lineOf(p.category) !== 'badam' || p.stock !== 0 || counted.has(p.id));
    const j = joinRows({ ps, parts, mc, counted, saved: db.countsSaved(day, morning),
      held: db.leakHeld(morning ? db.stamp() + 1 : db.dayEnd() + 1), dir: new Map(direct?.total ?? []), guess: new Map(direct?.guess ?? []) });
    return { day, today: db.isWorkToday(), final: morning ? db.ownFinal(day) : null, billIn, vanOpen: morning ? 0 : vanOpen, godown: direct?.riders ?? [], sent: morning ? db.gcmmfSent(day) : new Map<number, db.GcmmfSent>(), ...j };
  }, [morning]);
  const countWord = morning ? db.returnStock() : 'Shelf count';
  const [grp, setGrp] = useState<ProductGroup>('fresh');
  const [q, setQ] = useState('');
  const [typed, setTyped] = useState<Record<number, string>>({}); // loose packets
  const [crt, setCrt] = useState<Record<number, string>>({}); // full crates
  const [xtra, setXtra] = useState<Record<number, { c?: string; p?: string }>>({}); // morning: extra crates / packets GCMMF really sent
  const [why, setWhy] = useState<Record<number, string>>({}); // short rows: Leak / Not traceable
  const [from, setFrom] = useState<{ file: string; n: number; unmatched: string[] } | null>(null);
  const [busy, setBusy] = useState(false);

  // the count = full crates x packets a crate + loose packets; empty both = not counted. 1.40.2 (client photo 7-Dec-2026: grey hint "8"
  // looked typed, only the loose "1" counted -> 1 packet, "95 less than bill"): typing one box fills the other with the number it shows
  const countOf = (p: { id: number; per_crate: number }) => {
    const t = (typed[p.id] ?? '').trim(), c = p.per_crate > 1 ? (crt[p.id] ?? '').trim() : '';
    if (t === '' && c === '') return null;
    const qty = (Number(c) || 0) * (p.per_crate || 0) + (Number(t) || 0);
    return Number.isFinite(qty) && qty >= 0 ? r3(qty) : null;
  };
  // morning (client 6-Dec-2026): what is typed = the packets RECEIVED from the GCMMF van, checked against the bill; the difference
  // needs a reason. Morning stock = opening (last night's closing) + received (less anything billed / returned before the check).
  const morningStock = (p: { id: number }, received: number) => {
    const r = d.parts?.get(p.id);
    return r3((r?.opening ?? 0) + received + (r?.adj ?? 0) - (r?.dmg ?? 0)); // 1.40.1: the shelf before the day's bills (8 cr + 1 = 97)
  };
  // what the app's stock becomes: the shelf less what today's bills already took out (plus shop returns). A count is saved as the stock
  // at that moment, so this is what is saved; the screen shows the shelf (97) and the bills apart, never just the net (0 / 96).
  const billedOut = (id: number) => { const r = d.parts?.get(id); return r3((r?.out ?? 0) - (r?.ret ?? 0)); };
  const billOf = (id: number) => d.parts?.get(id)?.recv || 0;
  // packets the godown riders took at GCMMF (on the bill, not on this shelf): received = shelf + these
  const dirOf = (id: number) => (morning ? d.dir.get(id) ?? 0 : 0);
  // 27-Dec-2026: extra crates that really came are typed (stock = opening + bill + extra - sales, as the client works it out by hand);
  // the rider's orders cannot tell them from a mistake. Not typed: what was saved for it before.
  const extraOf = (id: number) => {
    const x = xtra[id], per = d.ps.find((p) => p.id === id)?.per_crate ?? 0;
    return x && ((x.c ?? '') !== '' || (x.p ?? '') !== '') ? r3((Number(x.c) || 0) * per + (Number(x.p) || 0)) : null;
  };
  // shelf + the godown riders' orders against the bill: over = extra from GCMMF, under = short from GCMMF (or with the rider)
  const gapOf = (id: number, shelf: number) => (morning && d.godown.length > 0 && billOf(id) > 0 ? r3(shelf + dirOf(id) - billOf(id)) : 0);
  // what GCMMF sent extra (+) or short (−): typed; else as saved; else the whole gap when "Short from GCMMF" is chosen
  // typed with the bill (1.46.62): that figure stands; it is changed on the bill page, not here
  const withBill = (id: number) => (morning && d.sent.get(id)?.b ? d.sent.get(id)!.x : null);
  const sentOf = (id: number, shelf: number) => {
    const w = withBill(id); if (w != null) return w;
    const g = gapOf(id, shelf), t = extraOf(id), sv = d.sent.get(id)?.x ?? (d.saved.has(id) ? Math.max(0, d.saved.get(id)!.diff) : 0);
    if (t != null) return g < 0 ? -t : t;
    if (sv && Math.sign(sv) === Math.sign(g)) return sv;
    return g < 0 && why[id] === 'Short from GCMMF' ? g : 0;
  };
  // the same seen from the shelf: a guess from the orders never makes more than the bill and the extra typed
  const tookOf = (id: number, shelf: number) => db.godownTook(dirOf(id), d.guess.get(id) ?? 0, billOf(id) ? r3(billOf(id) + sentOf(id, shelf)) : 0, shelf);
  const entered = useMemo(() => d.ps.flatMap((p) => {
    const qty = countOf(p);
    if (qty == null) return [];
    return morning ? [{ p, qty, diff: r3(qty + tookOf(p.id, qty) - billOf(p.id)), stock: r3(morningStock(p, qty + tookOf(p.id, qty)) - billedOut(p.id)) }] : [{ p, qty, diff: r3(qty - p.stock), stock: qty }];
  }), [d.ps, typed, crt, xtra, why]); // eslint-disable-line react-hooks/exhaustive-deps
  const reasonsFor = (diff: number) => (diff < 0 ? (morning ? [...db.SHORT_REASONS, 'Short from GCMMF'] : [...db.SHORT_REASONS]) : morning ? ['Extra from GCMMF', db.LEAK_RETURN] : []);
  const reasonOf = (id: number, diff: number): string => { const w = withBill(id), rest = w == null ? 0 : r3(diff - w);
    return w == null ? plainReason(id, diff) : rest < 0 ? why[id] || 'Not traceable' : rest > 0 ? why[id] || 'Extra from GCMMF' : w < 0 ? 'Short from GCMMF' : w > 0 ? 'Extra from GCMMF' : ''; };
  const plainReason = (id: number, diff: number) => why[id] || (morning ? (diff > 0 ? 'Extra from GCMMF' : extraOf(id) != null ? (extraOf(id)! > 0 ? 'Short from GCMMF' : 'Not traceable') : '') : diff < 0 ? 'Not traceable' : '');
  const short = r3(entered.reduce((a, x) => a + Math.min(x.diff, 0), 0));
  const extra = r3(entered.reduce((a, x) => a + Math.max(x.diff, 0), 0));
  const shortValue = entered.reduce((a, x) => a + Math.min(x.diff, 0) * (x.p.cost || 0), 0);

  const ql = q.trim().toLowerCase();
  const list = useMemo(() => d.ps.filter((p) => {
    if (ql) return p.name.toLowerCase().includes(ql) || p.code.toLowerCase().includes(ql) || p.unit.toLowerCase().includes(ql);
    // packaged dairy is a long list (1,400+): show what is in stock, counted or typed; search finds the rest
    return groupOf(p.category) === grp && (grp === 'fresh' || p.stock !== 0 || typed[p.id] != null || crt[p.id] != null || d.counted.has(p.id));
  }), [d, ql, grp, typed, crt]);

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
      const per = new Map(d.ps.map((p) => [p.id, p.per_crate > 1 ? p.per_crate : 0]));
      const parts = r.lines.map((l) => ({ id: l.id, ...split(l.qty, per.get(l.id) ?? 0) }));
      setTyped((m) => ({ ...m, ...Object.fromEntries(parts.map((x) => [x.id, String(x.loose)])) }));
      setCrt((m) => ({ ...m, ...Object.fromEntries(parts.map((x) => [x.id, x.crates ? String(x.crates) : ''])) }));
      setFrom({ file: sheet.name, n: r.lines.length, unmatched: r.unmatched });
    } catch (e: any) { Alert.alert('Could not open file', e.message ?? String(e)); } finally { setBusy(false); }
  };
  const save = async () => {
    if (morning) {
      // 1.46.3 (client 19-Dec-2026, "correct the morning check and add the warning"): the morning check typed the FULL bill, Ajay's
      // 1,809 packets included, although he takes them at the GCMMF godown: each showed as "Extra from GCMMF" (+₹65,083 profit).
      // A product received at least the whole bill while a godown rider took some of it is not saved: those packets are not here.
      const theirs = entered.filter((x) => dirOf(x.p.id) > 0 && x.qty >= billOf(x.p.id) + (withBill(x.p.id) ?? 0) - 1e-9);
      if (theirs.length) {
        const who = d.godown.map((g: { name: string }) => g.name).join(', ') || 'the godown rider';
        const pk = r3(theirs.reduce((a, x) => a + dirOf(x.p.id), 0));
        const off = await new Promise<boolean>((res) => Alert.alert(`These look like ${who}'s packets`,
          `${theirs.length} product${theirs.length > 1 ? 's' : ''} received the whole GCMMF bill or more: ${theirs.slice(0, 3).map((x) => `${x.p.name} ${x.qty} (bill ${billOf(x.p.id)}, ${who} ${dirOf(x.p.id)})`).join('; ')}${theirs.length > 3 ? '…' : ''}.\n\n` +
          `${who} takes ${pk} of these packets at the GCMMF godown: they never reach this shelf. Type only what reached here (the grey numbers).\n\n` +
          `If ${who}'s packets really came here today, ask ops to switch off "loads at GCMMF godown" for ${who} first.`,
          [{ text: 'Cancel', style: 'cancel', onPress: () => res(false) }, { text: `Take ${who}'s packets off`, onPress: () => res(true) }], { cancelable: true, onDismiss: () => res(false) }));
        if (off) {
          const parts = theirs.map((x) => ({ id: x.p.id, ...split(Math.max(0, r3(x.qty - dirOf(x.p.id))), x.p.per_crate > 1 ? x.p.per_crate : 0) }));
          setTyped((m) => ({ ...m, ...Object.fromEntries(parts.map((x) => [x.id, String(x.loose)])) }));
          setCrt((m) => ({ ...m, ...Object.fromEntries(parts.map((x) => [x.id, x.crates ? String(x.crates) : ''])) }));
          Alert.alert('Taken off', `${pk} packets taken off ${theirs.length} product${theirs.length > 1 ? 's' : ''}. Check the numbers, then tap Save again.`);
        }
        return;
      }
      const no = entered.filter((x) => x.diff < 0 && !reasonOf(x.p.id, x.diff));
      if (no.length) return Alert.alert('Reason needed', `Received less than the bill: choose why for ${no.map((x) => x.p.name).slice(0, 3).join(', ')}${no.length > 3 ? '…' : ''}.`);
      const over = entered.filter((x) => x.stock < 0), overText = over.map((x) => `${x.p.name} ${r3(-x.stock)}`).join(', ');
      // about a crate over the bill: a crate more from GCMMF, or the rider's orders are wrong. Only the person at the van knows.
      const say = entered.filter((x) => withBill(x.p.id) == null && extraOf(x.p.id) == null && !d.saved.has(x.p.id) && gapOf(x.p.id, x.qty) > 0 && gapOf(x.p.id, x.qty) >= (x.p.per_crate || 0) / 2);
      if (say.length) return Alert.alert('Did GCMMF send extra?', `${say.slice(0, 5).map((x) => `${x.p.name}: ${gapOf(x.p.id, x.qty)} over the bill`).join('\n')}${say.length > 5 ? `\nand ${say.length - 5} more` : ''}\n\nIn the yellow box of each, type the extra crates that really came. Type 0 if none came.`);
      const cut = entered.filter((x) => tookOf(x.p.id, x.qty) < dirOf(x.p.id) - 1e-9);
      const m = `${entered.length} product${entered.length === 1 ? '' : 's'} received.` +
        (short ? `\nLess than the bill: ${-short} packets${shortValue && !db.isStockUser() ? ` (${inr(-shortValue)})` : ''}.` : '') + (extra ? `\nMore than the bill: ${extra} packets.` : '') +
        (!short && !extra ? '\nEverything as on the bill.' : '') + (over.length ? `\n\nBilled more than there is: ${overText}. Reduce a shop's order or bill for these.` : '') +
        (cut.length ? `\n\nGodown riders' orders are more than GCMMF sent, so the bill (and the extra typed) is used: ${cut.slice(0, 3).map((x) => x.p.name).join(', ')}${cut.length > 3 ? ` and ${cut.length - 3} more` : ''}.` : '') + '\n\nStock = last night\'s stock + what is typed here.';
      if (!(await ask(`Save ${db.returnStock()}?`, m, 'Save'))) return;
      try {
        db.saveShelfCount(entered.map((x) => ({ id: x.p.id, qty: x.stock, receivedCount: x.qty, reason: reasonOf(x.p.id, x.diff) })), true);
        if (d.godown.length) db.saveGcmmfSent(d.day, entered.filter((x) => billOf(x.p.id) > 0).map((x) => ({ id: x.p.id, x: sentOf(x.p.id, x.qty), g: dirOf(x.p.id), t: tookOf(x.p.id, x.qty) })));
        setTyped({}); setCrt({}); setWhy({}); setXtra({}); setFrom(null);
        Alert.alert(`${db.returnStock()} saved`, over.length ? `Tell ops: more packets are billed than there are: ${overText}. Reduce a shop's order or bill before the vans leave.` : 'Stock = last night\'s stock + what was typed. Next: load the riders.');
      } catch (e: any) { Alert.alert('Not saved', e.message); }
      return;
    }
    const msg = `${entered.length} product${entered.length === 1 ? '' : 's'} counted.` +
      (short ? `\nShort: ${-short} packets${shortValue && !db.isStockUser() ? ` (${inr(-shortValue)} at landing price)` : ''}.` : '') +
      (short ? '\n' + db.SHORT_REASONS.map((r) => `${r}: ${-r3(entered.filter((x) => x.diff < 0 && (why[x.p.id] || 'Not traceable') === r).reduce((a, x) => a + x.diff, 0))}`).join(' · ') : '') +
      (extra ? `\nExtra: ${extra} packets.` : '') + (!short && !extra ? '\nEverything matches the app.' : '') +
      '\n\nThe shelf is right: the app\'s stock will be set to these numbers.';
    if (!(await ask(morning ? `Save ${db.returnStock()}?` : 'Save shelf stock?', msg, 'Save'))) return;
    try {
      db.saveShelfCount(entered.map((x) => ({ id: x.p.id, qty: x.qty, reason: why[x.p.id] })), morning);
      setTyped({}); setCrt({}); setWhy({}); setFrom(null);
      Alert.alert(morning ? `${db.returnStock()} saved` : 'Shelf stock saved', morning ? 'Stock now matches the shelf. Next: sales.' : 'Stock now matches the shelf. Next: Close the day.');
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
          {morning && d.final?.at != null && <View style={[s.card, { backgroundColor: C.blueSoft, gap: 4 }]} accessibilityRole="alert">
            <Text style={[s.t, { fontWeight: '700' }]}>Final count already saved: {d.final.products.size} product{d.final.products.size === 1 ? '' : 's'} ({whenText(d.final.at)})</Text>
            <Text style={s.sub}>The stock is right as counted then: {db.returnStock()} is not needed for them. To correct a product, use Final stock.</Text>
          </View>}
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
          {!morning && <Text style={s.sub}>Count what is on the shelf now: full crates and loose packets. Leave a product empty if you did not count it.</Text>}
          {morning && d.godown.length > 0 && (
            <View style={{ backgroundColor: '#EEF4FB', borderRadius: 12, padding: 10, gap: 2 }}>
              <Text style={[s.t, { fontWeight: '800', color: C.blue }]}>Loaded at the GCMMF godown (not on this shelf)</Text>
              {d.godown.map((g) => <Text key={g.uid} style={s.sub}>{g.name}: {g.packets} packets · {g.from === 'counted' ? `${g.name}'s count at the godown` : g.from === 'typed' ? 'load typed by ops' : g.from === 'loaded' ? `load saved by ops, ${g.name} has not counted yet` : g.from === 'bills' ? `from the bills, ${g.name} has not counted yet` : 'from the orders (bills not made yet)'}</Text>)}
              <Text style={s.sub}>Count only what reached this shelf: the GCMMF bill column shows what should be here after these vans.</Text>
            </View>
          )}
          {morning && <Text style={s.sub}>Type the packets {db.godownName()} gave the stock point after the direct shops. Do not add last night's stock: the app adds it. If it differs from the bill, choose the reason.</Text>}
          {!morning && <View style={s.row}>
            <Btn small kind="ghost" icon="download-outline" title="Get Excel template" onPress={template} style={{ flex: 1 }} />
            <Btn small kind="ghost" icon="cloud-upload-outline" title="Upload filled Excel" busy={busy} onPress={upload} style={{ flex: 1 }} />
          </View>}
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
          <View style={[s.row, { paddingHorizontal: 10, paddingTop: 4, borderBottomWidth: 1, borderColor: C.line, paddingBottom: 6, gap: 6, alignItems: 'flex-end' }]}>
            <Text style={[s.label, { flex: 1 }]}>Product</Text>
            {morning && <Text style={[s.label, { width: 62, textAlign: 'center' }]}>GCMMF bill</Text>}
            <View style={{ width: 132, alignItems: 'flex-end' }}>
              <Text style={[s.label, { textAlign: 'center', width: 112 }]}>{morning ? 'Received (physical)' : 'Physical stock'}</Text>
              <View style={[s.row, { gap: 6 }]}><Text style={[s.sub, { width: 53, textAlign: 'center', fontSize: 11 }]}>Crates</Text><Text style={[s.sub, { width: 53, textAlign: 'center', fontSize: 11 }]}>Packets</Text></View>
            </View>
          </View>
        </View>}
        ListEmptyComponent={<Text style={s.sub}>No products here.</Text>}
        renderItem={({ item: p }) => {
          const qty = countOf(p), has = qty != null;
          const ordered = dirOf(p.id), dir = morning ? tookOf(p.id, qty ?? d.saved.get(p.id)?.received_count ?? 0) : 0, gap = has ? gapOf(p.id, qty) : 0, sent = has ? sentOf(p.id, qty) : 0;
          const diff = has ? (morning ? r3(qty + dir - billOf(p.id)) : r3(qty - p.stock)) : 0;
          const w = withBill(p.id), off = has && w != null ? r3(diff - w) : diff; // against what came, when that was typed with the bill
          const op = d.parts?.get(p.id)?.opening ?? 0;
          const c = d.counted.get(p.id), per = p.per_crate > 1 ? p.per_crate : 0, sentNow = split(Math.abs(sent), per);
          const inBill = morning ? d.parts?.get(p.id)?.recv || 0 : 0, bill = split(inBill, per);
          const crates = crt[p.id] ?? '', loose = typed[p.id] ?? '';
          // what should be there, as a light grey hint in the boxes (not saved until typed)
          // saved already today: the boxes show what was SAVED (morning: received = bill + difference; closing: the count), in green
          const sv = d.saved.get(p.id);
          const savedQty = sv ? (morning ? sv.received_count : sv.counted) : null;
          const savedBillDiff = savedQty == null ? null : r3(savedQty + dir - inBill);
          const hintQty = savedQty ?? Math.max(0, morning ? r3(inBill + (withBill(p.id) ?? 0) - dir) : p.stock), hint = split(hintQty, per);
          const hintColor = savedQty != null ? C.green : '#C4C9CC';
          return (
            <View style={[s.card, { paddingVertical: 10, paddingHorizontal: 10, gap: 6, borderColor: has ? (off ? C.red : C.green) : savedQty != null ? C.green : C.line, borderWidth: has && off ? 2 : 1,
              backgroundColor: has && off ? C.redSoft : C.card }]}>
              <View style={[s.row, { gap: 6 }]}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={[s.t, { fontSize: 15 }]} numberOfLines={3}>{p.name}{packTag(p) ? <Text style={s.sub}> {packTag(p)}</Text> : null}</Text>
                  {!morning && <Text style={s.sub}>In app{d.today ? '' : ' that day'}: <Text style={{ fontWeight: '700', color: p.stock < 0 ? C.red : C.ink }}>{p.stock}</Text></Text>}
                  {!morning && c ? <Text style={s.sub}>{c.diff ? `${countWord} ${d.today ? 'today' : 'that day'}: app was ${c.diff > 0 ? `${c.diff} short of` : `${-c.diff} over`} the shelf, corrected` : `${countWord} ${d.today ? 'today' : 'that day'}: matched ✓`}</Text> : null}
                  {(d.held.get(p.id) ?? 0) > 0 && <Text style={[s.sub, { color: C.red }]}>+ {d.held.get(p.id)} leaked held (kept apart: do not count here)</Text>}
                  {morning && <Text style={s.sub}>Opening <Text style={{ fontWeight: '700', color: C.ink }}>{op}</Text>{has ? <> · on shelf <Text style={{ fontWeight: '800', color: C.ink }}>{morningStock(p, qty)}</Text>{dir ? ` · godown riders ${dir}` : ''}{billedOut(p.id) ? ` · today's bills ${billedOut(p.id)} · left ${r3(morningStock(p, qty + dir) - billedOut(p.id))}` : ''}</> : d.mc.has(p.id) ? `${dir ? ` · godown riders ${dir}` : ''}${billedOut(p.id) ? ` · today's bills ${billedOut(p.id)} · left ${p.stock}` : ''}` : ''}</Text>}
                </View>
                {morning && (
                  <View style={{ width: 62, alignItems: 'center' }} accessibilityLabel={`GCMMF bill: ${inBill} packets`}>
                    {inBill ? <>
                      {per > 0 && <Text style={{ fontSize: 16, fontWeight: '800', color: C.green }}>{bill.crates} cr{bill.loose ? ` +${bill.loose}` : ''}</Text>}
                      <Text style={[s.sub, per > 0 ? { fontSize: 12 } : { fontSize: 16, fontWeight: '800', color: C.green }]}>{inBill} pkts</Text>
                      {dir > 0 && <Text style={[s.sub, { fontSize: 11, color: C.blue, textAlign: 'center' }]}>−{dir} van · {r3(Math.max(0, inBill - dir))} here</Text>}
                    </> : <Text style={[s.sub, { fontSize: 16 }]}>—</Text>}
                  </View>
                )}
                <View style={{ width: 132 }}>
                  <View style={[s.row, { gap: 6 }]}>
                    <Ionicons name={has ? 'checkmark-circle' : savedQty != null ? 'checkmark-done-circle' : 'create-outline'} size={18} color={has || savedQty != null ? C.green : C.blue} accessibilityLabel={has ? 'Entered' : savedQty != null ? 'Saved' : 'Type the count'} />
                    {per > 0 ? <TextInput value={crates} placeholder={String(hint.crates)} placeholderTextColor={hintColor} keyboardType="number-pad" selectTextOnFocus
                      accessibilityLabel={'Crates counted: ' + p.name} onChangeText={(v) => { setCrt((m) => ({ ...m, [p.id]: v.replace(/[^0-9]/g, '') })); if (!(typed[p.id] ?? '').trim()) setTyped((m) => ({ ...m, [p.id]: String(hint.loose) })); }}
                      style={[box, { width: 53, borderColor: crates ? C.butter : C.line, backgroundColor: crates ? C.butterSoft : '#fff' }]} />
                      : <View style={{ width: 53 }} />}
                    <TextInput value={loose} placeholder={String(per > 0 ? hint.loose : hintQty)} placeholderTextColor={hintColor} keyboardType="decimal-pad" selectTextOnFocus
                      accessibilityLabel={'Packets counted: ' + p.name} onChangeText={(v) => { setTyped((m) => ({ ...m, [p.id]: v.replace(/[^0-9.]/g, '') })); if (per > 0 && !(crt[p.id] ?? '').trim()) setCrt((m) => ({ ...m, [p.id]: String(hint.crates) })); }}
                      style={[box, { width: 53, borderColor: loose ? C.butter : C.line, backgroundColor: loose ? C.butterSoft : '#fff' }]} />
                  </View>
                  {has && per > 0 && <Text style={[s.sub, { textAlign: 'right', fontSize: 12 }]}>= {qty} pkts</Text>}
                </View>
              </View>
              {morning && !!withBill(p.id) && <Text style={[s.sub, { color: '#8A5A0B', fontWeight: '700' }]}>GCMMF sent {Math.abs(withBill(p.id)!)} {withBill(p.id)! > 0 ? 'extra' : 'short'} (typed with the bill){has && r3(gap - withBill(p.id)!) !== 0 && d.godown.length > 0 ? ` · ${Math.abs(r3(gap - withBill(p.id)!))} ${gap < withBill(p.id)! ? `short with ${db.godownName()}` : 'more than that'}` : ''}</Text>}
              {gap !== 0 && qty != null && withBill(p.id) == null && <View style={{ backgroundColor: C.butterSoft, borderRadius: 10, padding: 8, gap: 6 }}>
                <Text style={[s.sub, { color: '#8A5A0B' }]}>Here {qty}{ordered ? ` + godown riders' orders ${ordered} = ${r3(qty + ordered)}` : ''}: {Math.abs(gap)} {gap > 0 ? 'over' : 'under'} the bill. {gap > 0 ? 'Extra GCMMF really sent (0 if none):' : 'Short from GCMMF (0 if all came):'}</Text>
                <View style={[s.row, { gap: 6, alignItems: 'center' }]}>
                  {(per > 0 ? (['c', 'p'] as const) : (['p'] as const)).map((f) => <View key={f} style={[s.row, { gap: 4, alignItems: 'center' }]}>
                    <TextInput value={xtra[p.id]?.[f] ?? ''} placeholder={extraOf(p.id) == null && sent ? String(f === 'c' ? sentNow.crates : sentNow.loose) : ''} placeholderTextColor={C.green}
                      keyboardType="number-pad" selectTextOnFocus accessibilityLabel={`${gap > 0 ? 'Extra' : 'Short'} ${f === 'c' ? 'crates' : 'packets'}: ${p.name}`} onChangeText={(v) => setXtra((m) => ({ ...m, [p.id]: { ...m[p.id], [f]: v.replace(/[^0-9]/g, '') } }))}
                      style={[box, { width: 53, borderColor: C.butter, backgroundColor: '#fff' }]} />
                    <Text style={s.sub}>{f === 'c' ? 'crates' : 'packets'}</Text></View>)}
                </View>
                {ordered > 0 && r3(gap - sent) !== 0 && <Text style={[s.sub, { color: '#8A5A0B' }]}>{(() => { const n = r3(sent - gap); return n > 0 ? `${n} short with the godown rider` : `${-n} more than GCMMF sent: the rider's orders may still change`; })()}</Text>}
              </View>}
              {has && <View style={[s.row, { gap: 6, flexWrap: 'wrap' }]}>
                <Pill tone={off < 0 ? 'red' : off > 0 ? 'butter' : 'green'} text={w ? (off < 0 ? `${-off} less than came` : off > 0 ? `${off} more than came` : 'All that came ✓') : morning ? (diff < 0 ? `${-diff} less than bill` : diff > 0 ? `${diff} more than bill` : 'As on bill ✓') : diff < 0 ? `${-diff} short` : diff > 0 ? `${diff} extra` : 'Matches'} />
                {diff !== 0 && !morning && <Text style={[s.sub, { fontSize: 12 }]}>app {p.stock}</Text>}
                {off !== 0 && morning && !reasonOf(p.id, diff) && <Text style={[s.sub, { fontSize: 12, color: C.red, fontWeight: '700' }]}>Reason?</Text>}
                {off !== 0 && reasonsFor(off).filter((x) => w == null || off > 0 || x !== 'Short from GCMMF').map((r) => { const on = reasonOf(p.id, diff) === r; return (
                  <Pressable key={r} onPress={() => setWhy((m) => ({ ...m, [p.id]: r }))} accessibilityRole="radio" accessibilityState={{ selected: on }}
                    style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 99, borderWidth: 1, borderColor: on ? C.red : C.line, backgroundColor: on ? C.red : '#fff' }}>
                    <Text style={{ fontSize: 13, fontWeight: '700', color: on ? '#fff' : C.ink }}>{r}</Text>
                  </Pressable>); })}
              </View>}
              {!has && morning && sv && savedQty == null && <Text style={s.sub}>Saved. The original received quantity is unavailable for this older entry.</Text>}
              {!has && sv && savedQty != null && (
                <View style={[s.row, { gap: 6, flexWrap: 'wrap' }]}>
                  <Pill tone="green" text="Saved ✓" />
                  <Text style={[s.sub, { fontSize: 12, color: C.green, fontWeight: '700' }]}>
                    {morning ? `Received ${savedQty}${per ? ` (${hint.crates} cr${hint.loose ? ` + ${hint.loose}` : ''})` : ''}${savedBillDiff ? ` · ${savedBillDiff > 0 ? `${savedBillDiff} more` : `${-savedBillDiff} less`} than current bill` : ' · matches current bill'}` : `Counted ${savedQty}`}{sv.reason ? ` · ${sv.reason}` : ''}
                  </Text>
                  <Text style={[s.sub, { fontSize: 12 }]}>Type to change</Text>
                </View>
              )}
              {p.stock < 0 && !has && !morning && <Text style={[s.sub, { color: C.red }]}>Below zero: more was billed than the app knows came in. Is a GCMMF bill not added to stock?</Text>}
            </View>
          );
        }} />
      <View style={{ backgroundColor: C.card, borderTopWidth: 1, borderColor: C.line, padding: 14, gap: 8 }}>
        <View style={s.row}>
          <View style={{ flex: 1 }}>
            <Text style={s.sub}>{entered.length} {morning ? 'received' : 'counted'}{short ? ` · ${-short} ${morning ? 'less than bill' : 'short'}` : ''}{extra ? ` · ${extra} ${morning ? 'more than bill' : 'extra'}` : ''}</Text>
            {shortValue < 0 && !db.isStockUser() && <Text style={[s.t, { color: C.red, fontWeight: '700' }]}>Short {inr(-shortValue)}</Text>}
          </View>
          <Btn icon="checkmark-circle" title={morning ? `Save ${db.returnStock()}` : 'Save shelf stock'} disabled={!entered.length} onPress={save} />
        </View>
      </View>
    </SafeAreaView>
  );
}
