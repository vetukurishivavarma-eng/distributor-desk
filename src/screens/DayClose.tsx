import React, { useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn, Field, Sheet, useData, Grid } from '../ui';
import { DAY, inr, MAIN_POINT, round2, splitModes } from '../logic';
import DateBar from './DateBar';
import FinalCountGap from './FinalCountGap';
import { confirmGcmmfBalance } from '../gcmmf';

/** Everything that matters for closing one day, computed live from that day's entries. */
function daySummary(day: number) {
  const book = db.dayBook(day), sp = db.stockPointsDay(day), pr = db.profit(day, day + DAY);
  const m = splitModes(book.modes);
  const collected = round2(book.modes.reduce((a, x) => a + x.t, 0));
  return {
    orders: book.orders, sales: book.sales, returns: book.returns, damaged: book.damaged, collected, cash: m.cash, upi: m.upi, bank: m.other,
    shortWhy: db.shortByReason(day), profit: pr.profit, duesEnd: db.duesAsOf(day + DAY), stock: sp.godown, shelf: db.shelfCountsOn(day).length, points: sp.points.filter((p) => p.name !== MAIN_POINT || p.orders > 0),
  };
}
type Summary = ReturnType<typeof daySummary>;

/** Like closing the books in Tally: check the day's stock and money, then close it. A closed day is locked (admin can still fix/reopen). */
export default function DayClose({ navigation }: any) {
  const go = () => navigation.navigate('ShelfStock');
  const [d] = useData(() => { const day = db.workDay(); return { day, s: daySummary(day), pos: db.dayPosition(day), closed: db.dayClosed(day) }; });
  const [enter, setEnter] = useState(false);
  const P = d.pos, T = P.today;
  const x = d.s, g = x.stock;
  const snap: Partial<Summary> | null = d.closed ? (() => { try { return JSON.parse(d.closed!.summary); } catch { return null; } })() : null;
  const changed = !!snap && (snap.sales !== x.sales || snap.collected !== x.collected);
  const close = () => Alert.alert('Close this day?', `Sales ${inr(x.sales)}, collected ${inr(x.collected)} (cash ${inr(x.cash)}). After closing, only an admin can change this day.`, [
    { text: 'Not yet', style: 'cancel' },
    { text: 'Close day', onPress: () => { try { const { stock, points, ...rest } = x; db.closeDay(d.day, { ...rest, closing: stock.closing, stockValue: stock.value, counted: stock.counted, money: { cash: T.cash, bank: T.bank, gcmmf: T.gcmmf, dues: T.dues, crates: T.crates, stock: T.stock, total: T.total, expenses: P.expenses, net: P.net } }); } catch (e: any) { Alert.alert('Not closed', e.message); } } },
  ]);
  const reopen = () => Alert.alert('Reopen this day?', 'Ops and delivery logins can then add or change entries on it again.', [
    { text: 'Keep closed', style: 'cancel' }, { text: 'Reopen', onPress: () => { try { db.reopenDay(d.day); } catch (e: any) { Alert.alert('Not reopened', e.message); } } },
  ]);

  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad}>
        <DateBar />
        <FinalCountGap day={d.day} label="closing" />

        <Grid>
        <Section icon="wallet-outline" title="1. Money: where it is at day end">
          <Pos k="Cash in hand" v={T.cash} from={T.from.cash} k0={T.k} />
          <Pos k="In bank (all accounts)" v={T.bank} from={T.from.bank} k0={T.k} />
          <Pos k="GCMMF balance" v={T.gcmmf} from={T.from.gcmmf} k0={T.k} />
          <Row k="With shops (dues)" v={inr(T.dues)} />
          <Row k={`Crates with GCMMF (${T.crateBal ?? 0} × ${inr(T.rate)})`} v={inr(T.crates)} />
          <Row k="Stock (landing price)" v={inr(T.stock)} />
          {T.suppliers ? <Row k="− Owed to other suppliers" v={inr(-T.suppliers)} tone={C.red} /> : null}
          <Row k="= Total in the business" v={inr(T.total)} big />
          <View style={{ borderTopWidth: 1, borderColor: C.line, marginTop: 4, paddingTop: 6, gap: 4 }}>
            <Row k="Total at the end of the day before" v={inr(P.prev.total)} />
            <Row k="Change today" v={(P.change >= 0 ? '+' : '−') + inr(Math.abs(P.change))} tone={P.change < 0 ? C.red : C.green} />
            <Row k="Profit on sales (costed)" v={inr(P.profit)} tone={P.profit < 0 ? C.red : C.green} />
            <Row k={`− Expenses paid today${P.row?.exp_note ? ` (${P.row.exp_note})` : P.row?.expenses == null ? ' (not entered)' : ''}`} v={inr(P.expenses)} tone={P.row?.expenses == null ? '#8A5A0B' : C.red} />
            {!!P.urgent && <Row k={P.urgent > 0 ? '− Extra paid for urgent stock' : '+ Saved on urgent stock'} v={inr(Math.abs(P.urgent))} tone={P.urgent > 0 ? C.red : C.green} />}
            <Row k={P.net < 0 ? '= Net loss today' : '= Net profit today'} v={inr(P.net)} big tone={P.net < 0 ? C.red : C.green} />
            {P.topups ? <Row k="Partners' top-ups today" v={inr(P.topups)} /> : null}
            {P.checked ? <Row k="Not explained by net profit" v={inr(P.unexplained)} big tone={Math.abs(P.unexplained) < 1 ? C.green : C.red} /> : null}
            <Text style={s.sub}>{!P.checked
              ? 'Cash, bank and GCMMF balance are needed for both days to check the change against the profit: type them at every day end.'
              : Math.abs(P.unexplained) < 1
              ? 'The money moved exactly by the day\'s net profit.'
              : 'Change today should equal the net profit. A difference means cash missing, stock short on the shelf, an expense not entered, a figure not typed for today, or an entry not made (a payment, a GCMMF bill, a transfer).'}</Text>
          </View>
          {db.isOps() && <View style={s.row}>
            <Btn small kind="ghost" icon="create-outline" title="Cash, bank, GCMMF balance" onPress={() => setEnter(true)} style={{ flex: 1 }} />
            <Btn small kind="ghost" icon="receipt-outline" title="Expenses" onPress={() => navigation.navigate('Expenses')} style={{ flex: 1 }} />
          </View>}
        </Section>

        <Section icon="cube-outline" title="2. Stock (packets)">
          <Row k="Opening stock" v={`${g.opening}`} />
          <Row k="+ GCMMF bill (purchase)" v={`${g.received}`} tone={C.green} />
          {g.adjusted ? <Row k={g.adjusted < 0 ? '− Stock corrections (admin)' : '+ Stock corrections (admin)'} v={`${Math.abs(g.adjusted)}`} tone={g.adjusted < 0 ? C.red : C.green} /> : null}
          {g.morning ? <Row k={g.morning < 0 ? `− ${db.returnStock()}: short` : `+ ${db.returnStock()}: extra`} v={`${Math.abs(g.morning)}`} tone={g.morning < 0 ? C.red : C.green} /> : null}
          <Row k="+ Came back (unsold / returns)" v={`${g.back}`} tone={C.green} />
          <Row k="− Sold / sent out" v={`${g.out}`} tone={C.red} />
          {g.damaged ? <Row k="− Damaged" v={`${g.damaged}`} tone={C.red} /> : null}
          {g.counted ? <Row k={g.counted < 0 ? '− Short on shelf count' : '+ Extra on shelf count'} v={`${Math.abs(g.counted)}`} tone={g.counted < 0 ? C.red : C.green} /> : null}
          {x.shortWhy.length > 0 && <Text style={[s.sub, { color: C.red }]}>Short on shelf: {x.shortWhy.map((r) => `${r.reason} ${r.qty}`).join(' · ')}</Text>}
          <Row k="= Closing stock" v={`${g.closing}`} big />
          {g.countValue < 0 ? <Text style={[s.sub, { color: C.red }]}>Shelf count short by {inr(-g.countValue)} at landing price.</Text> : null}
          <Text style={s.sub}>Closing stock value (landing price): {inr(g.value)}</Text>
          {!x.shelf && <Text style={[s.sub, { color: '#8A5A0B' }]} onPress={go}>Shelf not counted today. Count it first: Final stock on shelf ›</Text>}
        </Section>

        <Section icon="file-tray-stacked-outline" title="3. Crates">
          <Text style={s.label}>With GCMMF (from the bills)</Text>
          {T.crateDay ? <>
            <Row k="Balance the day before" v={T.crateDay.prev != null ? `${T.crateDay.prev}` : '—'} />
            <Row k="+ Sent with today's bills" v={T.crateDay.sent != null ? `${T.crateDay.sent}` : '—'} />
            <Row k="− Credited back (empties returned)" v={T.crateDay.credited != null ? `${T.crateDay.credited}` : '—'} tone={T.crateDay.credited != null && T.crateDay.credited < 0 ? C.red : undefined} />
          </> : <Text style={s.sub}>No GCMMF bill with crate figures for this day{T.from.crates ? `: last balance from ${T.from.crates.split('-').reverse().join('-')}` : ''}.</Text>}
          <Row k="= Crates we hold (GCMMF balance)" v={T.crateBal != null ? `${T.crateBal}` : '—'} big />
          <Text style={[s.label, { marginTop: 6 }]}>Where they are</Text>
          <Row k={`With shops (given ${P.shopMoves.given}, back ${P.shopMoves.taken} today)`} v={`${T.shopCrates}`} />
          {T.crateBal != null && <Row k="In godown / vans / at GCMMF to return" v={`${T.crateBal - T.shopCrates}`} tone={T.crateBal - T.shopCrates < 0 ? C.red : undefined} />}
          {T.crateBal != null && T.crateBal - T.shopCrates < 0 && <Text style={[s.sub, { color: C.red }]}>More crates with shops than GCMMF says we hold: check crate entries at the shops.</Text>}
          <Row k={`Deposit value (× ${inr(T.rate)})`} v={inr(T.crates)} />
        </Section>

        <Section icon="cash-outline" title="Today's sales and collections">
          <Row k={`Sales (${x.orders} bill${x.orders === 1 ? "" : "s"})`} v={inr(x.sales)} />
          {x.returns ? <Row k="− Returns credited" v={inr(x.returns)} tone={C.red} /> : null}
          <Row k="Collected: Cash" v={inr(x.cash)} tone={C.green} />
          <Row k="Collected: UPI" v={inr(x.upi)} tone={C.green} />
          {x.bank ? <Row k="Collected: Cheque / bank" v={inr(x.bank)} tone={C.green} /> : null}
          <Row k="Total collected" v={inr(x.collected)} big />
          <Row k="Cash to hand over" v={inr(x.cash)} big />
          <Row k="All dues at end of day" v={inr(x.duesEnd)} tone={C.red} />
          <Row k="Profit (costed sales)" v={inr(x.profit)} tone={x.profit < 0 ? C.red : C.green} />
        </Section>

        {x.points.length > 0 && (
          <Section icon="bus-outline" title="Uttamam stock point &amp; vans">
            {x.points.map((p) => (
              <View key={p.name} style={{ paddingVertical: 6, borderTopWidth: 1, borderTopColor: C.line }}>
                <Row k={p.name} v={inr(p.sales)} big />
                <Text style={s.sub}>out {p.loaded} · kept {p.kept} · back {p.back}{p.onVan ? ` · still on van ${p.onVan}` : ''} · {p.delivered}/{p.orders} delivered · collected {inr(p.collected)}</Text>
              </View>
            ))}
          </Section>
        )}
        </Grid>

        <Btn kind="ghost" icon="business-outline" title="GCMMF account & crate details ›" onPress={() => navigation.navigate('GcmmfAccount')} />
        {db.isOps() && <Btn kind="butter" icon="logo-whatsapp" title="Send daily report" onPress={() => navigation.navigate('SendReport')} />}
        {enter && <EnterMoney day={d.day} row={P.row} onClose={() => setEnter(false)} />}
        {d.closed ? (
          <View style={[s.card, { backgroundColor: C.greenSoft, borderColor: '#BFE0CB', gap: 6 }]}>
            <View style={s.row}><Ionicons name="lock-closed" size={20} color={C.green} /><Text style={[s.h2, { color: C.green }]}>Day closed</Text></View>
            <Text style={s.t}>by {d.closed.by_name || 'admin'} on {new Date(d.closed.closed_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</Text>
            {changed && <Text style={{ color: C.red, fontWeight: '700' }}>Changed after closing (admin correction): at closing sales were {inr(snap!.sales ?? 0)}, collected {inr(snap!.collected ?? 0)}.</Text>}
            {db.isAdmin() && <Btn kind="ghost" icon="lock-open-outline" title="Reopen this day (admin)" onPress={reopen} />}
          </View>
        ) : db.isOps() ? (
          <Btn icon="lock-closed-outline" title="Close this day" onPress={close} />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

export function Section({ icon, title, children }: { icon: keyof typeof Ionicons.glyphMap; title: string; children: React.ReactNode }) {
  return (
    <View style={[s.card, { gap: 6 }]}>
      <View style={s.row}><Ionicons name={icon} size={20} color={C.blue} /><Text style={s.h2}>{title}</Text></View>
      {children}
    </View>
  );
}
export const Row = ({ k, v, tone, big }: { k: string; v: string; tone?: string; big?: boolean }) => (
  <View style={[s.row, { justifyContent: 'space-between' }]}>
    <Text style={[s.t, big && { fontWeight: '800' }]}>{k}</Text>
    <Text style={[s.t, s.num, { fontWeight: big ? '800' : '600', color: tone ?? C.ink }]}>{v}</Text>
  </View>
);

/** A typed day-end figure: shows when it is not today's own entry. */
function Pos({ k, v, from, k0 }: { k: string; v: number; from: string | null; k0: string }) {
  const note = from == null ? ' (not entered)' : from !== k0 ? ` (from ${from.split('-').reverse().join('-').slice(0, 5)})` : '';
  return <Row k={k + note} v={inr(v)} tone={from == null || from !== k0 ? '#8A5A0B' : undefined} />;
}

/** Cash in hand, bank balance and GCMMF balance at the end of the day (saved with that day's GCMMF entry). */
function EnterMoney({ day, row, onClose }: { day: number; row: db.GcmmfRow | null; onClose: () => void }) {
  const str = (v: number | null | undefined) => (v != null ? String(v) : '');
  const [cash, setCash] = useState(str(row?.cash)), [bal, setBal] = useState(str(row?.balance));
  // one figure per bank (1.42.2); empty = that bank's last figure is kept
  const banks = db.bankBalancesAsOf(day), today = db.dayKey(day);
  const [bk, setBk] = useState<Record<string, string>>(Object.fromEntries(banks.map((b) => [b.bank, b.k === today && b.typed != null ? String(b.typed) : ''])));
  const num = (t: string) => (t.trim() === '' ? null : Number(t.replace(/,/g, '')));
  const clean = (v: string) => v.replace(/[^0-9.,-]/g, '');
  const save = async () => {
    const x = { cash: num(cash), balance: num(bal) }, perBank = Object.fromEntries(Object.entries(bk).map(([k, v]) => [k, num(v)]));
    if ([...Object.values(x), ...Object.values(perBank)].some((v) => v != null && !Number.isFinite(v))) return Alert.alert('Check the numbers', 'Only numbers, please.');
    if (!(await confirmGcmmfBalance(day, x.balance))) return;
    try { db.saveGcmmf(day, x); db.saveBankBalances(day, perBank); onClose(); } catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  return (
    <Sheet visible onClose={onClose} title="Day-end money">
      <ScrollView style={{ maxHeight: 460 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }}>
      <Field label="Cash in hand (₹)" value={cash} onChangeText={(v) => setCash(clean(v))} keyboardType="numbers-and-punctuation" placeholder="counted cash with the business" />
      {banks.map((b) => (
        <Field key={b.bank} label={`${b.bank} balance (₹)`} value={bk[b.bank] ?? ''} onChangeText={(v) => setBk((m) => ({ ...m, [b.bank]: clean(v) }))} keyboardType="numbers-and-punctuation"
          placeholder={b.k ? `last ${inr(b.typed ?? 0)} on ${b.k.slice(8, 10)}-${b.k.slice(5, 7)}` : 'from the bank app / passbook'} />
      ))}
      <Text style={s.sub}>Bank total: {inr(banks.reduce((a, b) => a + (bk[b.bank]?.trim() ? Number(bk[b.bank].replace(/,/g, '')) || 0 : b.typed ?? 0), 0))}</Text>
      <Field label="GCMMF balance (₹)" value={bal} onChangeText={(v) => setBal(clean(v))} keyboardType="numbers-and-punctuation" placeholder="Available Amt in the GCMMF app after tonight's bill" />
      <Text style={s.sub}>Leave cash, bank or GCMMF empty if you do not know it: the last figure typed is used. Expenses are added by type on the Expenses screen.</Text>
      </ScrollView>
      <Btn icon="checkmark-circle" title="Save" onPress={save} />
    </Sheet>
  );
}
