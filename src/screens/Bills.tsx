import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import { s, C, Btn, Empty, Pill, Sheet, Search, ask, useData } from '../ui';
import { billCheck, billGst, billVsStock, isGcmmfLine, inr, matchLine, billUnits, productFromLine, landingCost, packTag, pname, stockPlan } from '../logic';
import { Bill, Invoice, billFile, bills, deleteBill, retryBill, session, uploadBill } from '../cloud';
import * as db from '../db';
import { openPdf, pdfTab, readBase64 } from '../files';
import { scanBill } from '../scan';
import { Chip } from './Retailers';

export default function Bills({ navigation }: any) {
  const [list, setList] = useState<Bill[]>([]);
  const [busy, setBusy] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [err, setErr] = useState('');
  const [receiving, setReceiving] = useState<Invoice | null>(null);
  const [other, setOther] = useState(false); // 1.46.11: another supplier's bill (not GCMMF)
  const [inStock] = useData(db.receivedBillNos);
  // just added by the server (1.46.53): in stock although this phone gets the rows a moment later
  const received = useMemo(() => new Set([...inStock, ...list.filter((b) => Date.now() - new Date(b.at).getTime() < 10 * 60e3).flatMap((b) => Object.entries(b.summary?.auto ?? {}).filter(([, why]) => !why).map(([no]) => no))]), [inStock, list]);
  // bills in stock from the last 10 days: does the stock added match the bill's own lines? (26-Dec-2026)
  const [stockOf] = useData(() => ({ lines: db.receivedLines(Date.now() - 10 * 864e5), products: db.products() }));
  const matches = useMemo(() => {
    const m = new Map<string, ReturnType<typeof billVsStock>>();
    for (const b of list) for (const i of b.summary?.invoices ?? []) { const l = stockOf.lines.get(i.bill_no); if (l && !m.has(i.bill_no)) m.set(i.bill_no, billVsStock(i, l, stockOf.products)); }
    return m;
  }, [list, stockOf]);
  const ready = !!session();

  const load = useCallback(async (quiet = false) => {
    if (!session()) return;
    if (!quiet) setBusy('load');
    setErr('');
    try { setList(await bills()); } catch (e: any) { if (!quiet) setErr(e.message); } finally { if (!quiet) setBusy(''); }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  // While a bill is being read on the server, refresh every 4 s.
  const reading = list.some((b) => b.status === 'reading');
  useEffect(() => {
    if (!reading) return;
    const t = setInterval(() => load(true), 4000);
    return () => clearInterval(t);
  }, [reading, load]);

  const upload = async () => {
    const res = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true });
    const a = res.assets?.[0];
    if (res.canceled || !a) return;
    if ((a.size ?? 0) > 12e6) return Alert.alert('File too big', 'Pick a PDF under 12 MB.');
    setBusy('up');
    try { await send(a.name, await readBase64(a.uri)); } catch (e: any) { Alert.alert('Could not read the file', e.message); setBusy(''); }
  };

  const send = async (name: string, pdf: string) => {
    setBusy('up');
    try {
      const b = await uploadBill(name, pdf, other);
      setList((l) => [b, ...l]); setOpen(b.id);
    } catch (e: any) { Alert.alert('Could not upload the bill', e.message); } finally { setBusy(''); }
  };

  /** Camera scan: the scanner crops + straightens each page; pages become one PDF and go up like a picked PDF. */
  const scan = async () => {
    setBusy('scan');
    try {
      const r = await scanBill();
      if (!r) return setBusy('');
      if (r.bytes > 12e6) { setBusy(''); return Alert.alert('Scan too big', `${r.pages} pages came to ${(r.bytes / 1e6).toFixed(1)} MB. Scan fewer pages at a time (under 12 MB).`); }
      await send(r.name, r.pdf);
    } catch (e: any) { Alert.alert('Could not scan', e.message); setBusy(''); }
  };

  const retry = async (b: Bill) => {
    try { await retryBill(b.id); setList((l) => l.map((x) => x.id === b.id ? { ...x, status: 'reading', error: null } : x)); }
    catch (e: any) { Alert.alert('Could not retry', e.message); }
  };

  /** 1.46.2 (client 18-Dec-2026: "show the scanned bill in view to see the original bill"): the PDF as uploaded / scanned. */
  const view = async (b: Bill) => {
    const tab = pdfTab();
    setBusy(`view${b.id}`);
    try { const f = await billFile(b.id); await openPdf(f.name || b.file_name, f.pdf, tab); }
    catch (e: any) { tab?.close(); Alert.alert('Could not open the bill', e.message); } finally { setBusy(''); }
  };
  const viewBtn = (b: Bill) => <Btn small kind="ghost" icon="document-text-outline" title="View original bill" busy={busy === `view${b.id}`} onPress={() => view(b)} />;

  const remove = async (b: Bill) => {
    if (!(await ask('Delete this bill?', `${b.file_name}\n\nThis removes the uploaded PDF and its summary from the server, for everyone. Stock already added from it stays.`, 'Delete'))) return;
    try { await deleteBill(b.id); setList((l) => l.filter((x) => x.id !== b.id)); } catch (e: any) { Alert.alert('Could not delete', e.message); }
  };

  const month = new Date().toISOString().slice(0, 7);
  const thisMonth = list.filter((b) => b.at.slice(0, 7) === month && b.summary);

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} refreshControl={<RefreshControl refreshing={busy === 'load'} onRefresh={load} />}>
      {!ready ? (
        <Empty icon="cloud-offline-outline" title="Not logged in" hint="Bills are read on the cloud server. Log in first.">
          <Btn icon="settings-outline" title="Open More" onPress={() => navigation.navigate('Tabs', { screen: 'More' })} />
        </Empty>
      ) : <>
        <View style={[s.card, { gap: 10 }]}>
          <Text style={s.h2}>Upload a bill</Text>
          <View style={[s.row, { gap: 8, flexWrap: 'wrap' }]}>
            <Chip on={!other} text="GCMMF bill" onPress={() => setOther(false)} />
            <Chip on={other} text="Other supplier's bill" onPress={() => setOther(true)} />
          </View>
          {other && <Text style={[s.sub, { color: C.blue }]}>Stock bought from anyone other than GCMMF (another distributor, a dairy…). It adds stock and expected profit; the GCMMF balance, crates and indent are not touched. What is owed to the supplier shows in Suppliers (More) until paid (Bank → out, sent to the supplier).</Text>}
          {!db.canReceiveBills() && <Text style={[s.sub, { color: C.ink }]}>Scan or upload the GCMMF bill. When everything on it agrees it goes into stock by itself; else the office checks it.</Text>}
          {db.canReceiveBills() && <Text style={s.sub}>Scan the paper bill with the camera (all its pages in one go; the edges are found and straightened for you), or pick a PDF (scanned or sideways is fine; one PDF can hold several bills). It is read in about 30 seconds (up to a minute if the server was asleep); you can leave this screen meanwhile. Then "Add to stock" puts the packets into stock, ready to sell from New order.</Text>}
          <Btn icon="scan-outline" kind="butter" title="Scan bill with camera" busy={busy === 'scan' || busy === 'up'} onPress={scan} />
          <Btn icon="document-attach-outline" kind="ghost" title="Choose PDF bill" disabled={busy === 'scan' || busy === 'up'} onPress={upload} />
          {thisMonth.length > 0 && <Text style={s.sub}>This month: {thisMonth.length} upload{thisMonth.length === 1 ? '' : 's'}, {inr(thisMonth.reduce((a, b) => a + (b.summary!.total || 0), 0))}</Text>}
        </View>
        {db.canStock() && <ExtraCard navigation={navigation} />}
        {err ? <Text style={{ color: C.red }}>{err}</Text> : null}
        {list.length === 0 && busy !== 'load' && !err && <Empty icon="receipt-outline" title="No bills yet" hint="Uploaded bills and their summaries show here." />}
        {list.map((b) => {
          if (b.status !== 'done' || !b.summary) return (
            <View key={b.id} style={[s.card, { gap: 8 }]}>
              <View style={s.row}>
                {b.status === 'reading' ? <ActivityIndicator color={C.blue} /> : null}
                <View style={{ flex: 1 }}>
                  <Text style={s.h2} numberOfLines={1}>{b.file_name}</Text>
                  <Text style={[s.sub, b.status === 'failed' && { color: C.red }]}>
                    {b.status === 'reading' ? 'Reading the bill... usually about 30 seconds' : b.error || 'Could not read this bill.'}
                  </Text>
                </View>
              </View>
              <View style={s.row}>
                {b.status === 'failed' && db.isOps() && <Btn small style={{ flex: 1 }} icon="refresh" title="Retry" onPress={() => retry(b)} />}
                {viewBtn(b)}
                {db.isAdmin() && <Btn small kind="danger" icon="trash-outline" title="Delete" onPress={() => remove(b)} />}
              </View>
            </View>
          );
          const x = b.summary, isOpen = open === b.id;
          return (
            <Pressable key={b.id} onPress={() => setOpen(isOpen ? null : b.id)} style={[s.card, { gap: 8 }]}>
              <View style={[s.row, { justifyContent: 'space-between' }]}>
                <View style={{ flex: 1 }}>
                  <Text style={s.h2} numberOfLines={1}>{x.invoices.map((i) => i.bill_no).filter(Boolean).join(', ') || b.file_name}</Text>
                  {b.other && <Text style={[s.sub, { color: C.blue }]}>Other supplier{x.invoices[0]?.supplier ? `: ${x.invoices[0].supplier}` : ''}</Text>}
                  <Text style={s.sub}>{x.invoices.length} bill{x.invoices.length === 1 ? '' : 's'} · scanned {new Date(b.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</Text>
                </View>
                <Text style={[s.h2, s.num]}>{inr(x.total || 0)}</Text>
              </View>
              <View style={[s.row, { flexWrap: 'wrap', gap: 6 }]}>
                {x.warnings?.length > 0 && <Pill tone="red" text={`${x.warnings.length} to check`} />}
                {x.invoices.some((i) => matches.get(i.bill_no)?.diffs.length) && <Pill tone="red" text="Stock differs from the bill" />}
                {x.invoices.every((i) => received.has(i.bill_no)) ? <Pill tone="green" text="All in stock" />
                  : <Pill tone="butter" text={`${x.invoices.filter((i) => !received.has(i.bill_no)).length} to add to stock`} />}
              </View>
              <Text style={s.t}>{x.summary}</Text>
              {!isOpen && x.invoices.some((i) => !received.has(i.bill_no) && x.auto?.[i.bill_no]) && <Text style={{ color: C.red, fontWeight: '700' }}>Not in stock yet: tap to check it against the paper and add it.</Text>}
              {viewBtn(b)}
              {isOpen && <>
                {x.warnings?.map((w, i) => <Text key={i} style={{ color: C.red, fontSize: 13 }}>• {w}</Text>)}
                {x.invoices.map((inv) => (
                  <View key={inv.bill_no} style={{ borderTopWidth: 1, borderColor: C.line, paddingTop: 8, gap: 4 }}>
                    <View style={[s.row, { justifyContent: 'space-between' }]}>
                      <Text style={[s.t, { fontWeight: '700' }]}>Bill {inv.bill_no}</Text>
                      {received.has(inv.bill_no) ? <Pill tone="green" text="In stock" /> : null}
                    </View>
                    {matches.has(inv.bill_no) && (() => {
                      const c = matches.get(inv.bill_no)!;
                      return c.diffs.length ? <View style={{ backgroundColor: C.redSoft, borderRadius: 10, padding: 10, gap: 4 }}>
                        <Text style={{ color: C.red, fontWeight: '800' }}>Stock differs from the bill</Text>
                        {c.diffs.map((d, i) => <Text key={i} style={[s.t, s.num, { fontSize: 14 }]}>{d.name}: bill {d.bill}, added to stock {d.stock}</Text>)}
                        <Text style={s.sub}>Right if different packets really came. If not, correct it.</Text>
                      </View> : <Text style={{ color: C.green, fontWeight: '700' }}>✓ Stock matches the bill: {c.packets} packets</Text>;
                    })()}
                    {matches.has(inv.bill_no) && billCheck({ ...inv, other: inv.other || !db.isGcmmfBill(inv.supplier) }, inv.items.map((it) => matchLine(it, stockOf.products)), stockOf.products, inv.crates_in_invoice ?? null).issues.map((c, i) => (
                      <Text key={`c${i}`} style={{ color: C.red, fontSize: 13 }}>• {c.line >= 0 ? `Line ${c.line + 1}, ${inv.items[c.line].name}: ` : ''}{c.text}</Text>))}
                    {inv.items.map((it, i) => (
                      <View key={i} style={[s.row, { justifyContent: 'space-between' }]}>
                        <Text style={[s.t, { flex: 1, fontSize: 14 }]}>{it.name}</Text>
                        <Text style={[s.sub, s.num]}>{it.qty} {it.qty_unit || ''}</Text>
                        <Text style={[s.t, s.num, { width: 86, textAlign: 'right', fontSize: 14 }]}>{inr(it.amount)}</Text>
                      </View>
                    ))}
                    <Text style={[s.sub, s.num]}>Items {inr(inv.items_sum)}{inv.tax_sum ? ` · GST ${inr(inv.tax_sum)}` : ''} · Bill total {inr(inv.total || 0)}</Text>
                    {(inv.crates_in_invoice || inv.crate_closing != null) ? (() => {
                      // cross-check: the printed crate count should equal the CRT lines (cartons, CAR, are not crates)
                      const crt = inv.items.filter((i) => /CRT/i.test(i.qty_unit || '')).reduce((a, i) => a + (i.qty || 0), 0);
                      const off = inv.crates_in_invoice != null && inv.crates_in_invoice !== crt;
                      return <>
                        <Text style={[s.sub, s.num]}>Crates in this invoice {inv.crates_in_invoice ?? '?'}{inv.crates_in_invoice ? ` (deposit ${inr(inv.crates_in_invoice * db.crateRate())})` : ''} · closing crate balance {inv.crate_closing ?? '?'}</Text>
                        {off && <Text style={{ color: C.red, fontSize: 13 }}>Bill lines add up to {crt} crates (CRT): check "Crate in Current Invoice" on the paper.</Text>}
                      </>;
                    })() : null}
                    {!received.has(inv.bill_no) && !!x.auto?.[inv.bill_no] && <Text style={{ color: C.red, fontWeight: '700' }}>Not added by itself: {x.auto[inv.bill_no]}</Text>}
                    {!received.has(inv.bill_no) && db.canReceiveBills() && <Btn small icon="cube-outline" title="Add to stock" onPress={() => setReceiving(inv)} />}
                    {!received.has(inv.bill_no) && !db.canReceiveBills() && <Text style={s.sub}>Waiting for the office to add it to stock.</Text>}
                  </View>
                ))}
              </>}
              {db.isAdmin() && <Btn small kind="danger" icon="trash-outline" title="Delete bill" style={{ alignSelf: 'flex-start' }} onPress={() => remove(b)} />}
            </Pressable>
          );
        })}
      </>}
      {receiving && <Receive inv={receiving} onClose={() => setReceiving(null)} onDone={() => navigation.navigate('Tabs', { screen: 'Products' })} />}
    </ScrollView>
  );
}

/** Shown once a GCMMF bill is in today's stock: extra or short crates are typed right after the bill (client 2-Jan-2027). */
function ExtraCard({ navigation }: any) {
  const [l] = useData(() => db.gcmmfExtraList(db.workDay())), on = l.filter((r) => r.x), typed = l.some((r) => r.x != null);
  if (!l.length) return null;
  return (
    <View style={[s.card, { gap: 6 }]}>
      <Text style={s.h2}>Did GCMMF send extra or short?</Text>
      {on.map((r) => <View key={r.id} style={s.row}><Text style={[s.t, { flex: 1 }]} numberOfLines={1}>{r.name}</Text><Text style={[s.t, s.num, { fontWeight: '800', color: r.x! < 0 ? C.red : C.green }]}>{Math.abs(r.x!)} {r.x! < 0 ? 'short' : 'extra'}</Text></View>)}
      {!on.length && <Text style={s.sub}>{typed ? 'Saved: everything came as billed.' : 'Type it now, before the bills are made. The stock changes at once.'}</Text>}
      <Btn kind={typed ? 'ghost' : 'primary'} icon="swap-vertical-outline" title={typed ? 'Change extra or short crates' : 'Extra or short crates'} onPress={() => navigation.navigate('GcmmfExtra')} />
    </View>
  );
}

type Pick = number | 'new' | null; // product id, create a new product, or skip

/**
 * Review before stock goes in: each bill line -> existing product (matched by code / name + pack size) or a new product, packets =
 * cases x units per case. Every line shows the product it goes into and its packets, both open to change (0 = not received). When the
 * product is changed the user says why: the app picked wrong (the bill's price and name belong to the new choice), or another item came
 * than billed (they do not). Items that came but are not on the bill can be added too. Then a last list shows each product's stock
 * before and after; only its button saves (26-Dec-2026: "show what we are adding and also give modification").
 */
function Receive({ inv, onClose, onDone }: { inv: Invoice; onClose: () => void; onDone: () => void }) {
  const products = useMemo(db.products, []);
  const other = !!inv.other || !db.isGcmmfBill(inv.supplier); // 1.46.11: another supplier: no indent, no crates, product names kept
  const matched = useMemo<Pick[]>(() => inv.items.map((it) => matchLine(it, other ? products : products.filter((p) => isGcmmfLine(p.category ?? '')))?.id ?? 'new'), [inv, products]);
  // the indent sent to GCMMF for this bill's supply date: each line is checked against it (to keep bill and indent close)
  const indent = useMemo(() => (other ? new Map<number, number>() : db.indentOf(db.workDay())), [inv]); // the indent of the day it is added (= the day distributed), not the printed date
  const [pick, setPick] = useState<Pick[]>(matched);
  const [cameOther, setCameOther] = useState<boolean[]>(() => inv.items.map(() => false)); // another item came than the bill says
  const [review, setReview] = useState(false);
  const [got, setGot] = useState<string[]>(() => inv.items.map((it) => String(billUnits(it))));
  const [extra, setExtra] = useState<{ id: number; qty: string }[]>([]);
  // crate figures printed on the bill (read by the server; check them against the paper)
  const [crSent, setCrSent] = useState(inv.crates_in_invoice ? String(inv.crates_in_invoice) : '');
  const [crClose, setCrClose] = useState(inv.crate_closing != null ? String(inv.crate_closing) : '');
  const rate = db.crateRate();
  const [choosing, setChoosing] = useState<number | 'extra' | null>(null);
  const [q, setQ] = useState('');
  const setAt = (i: number | 'extra', v: Pick) => {
    if (i === 'extra') { if (typeof v === 'number') setExtra((x) => [...x.filter((e) => e.id !== v), { id: v, qty: '' }]); }
    else { setPick((x) => x.map((p, j) => j === i ? v : p)); if (v === matched[i] || typeof v !== 'number') setCameOther((x) => x.map((c, j) => j === i ? false : c)); }
    setChoosing(null); setQ('');
  };
  const unitsAt = (i: number) => Math.max(0, Number(got[i]) || 0);
  const same = inv.items.map((it, i) => !cameOther[i] && Math.abs(unitsAt(i) - billUnits(it)) < 0.001); // received as billed
  const created = pick.filter((p, i) => p === 'new' && unitsAt(i) > 0).length;
  const changed = same.filter((x) => !x).length + extra.filter((e) => Number(e.qty) > 0).length;
  const own = useMemo(() => new Map(other ? pick.filter((p): p is number => typeof p === 'number').map((id) => [id, db.ownCost(id)]) : []), [pick]); // eslint-disable-line react-hooks/exhaustive-deps
  const nameOf = (id: number) => { const p = products.find((x) => x.id === id); return p ? `${pname(p)}` : '?'; };

  // 26-Dec-2026: the scanned figures checked by the app; whatever does not agree must be looked at on the paper before adding
  const check = useMemo(() => billCheck({ ...inv, other }, pick.map((p) => (typeof p === 'number' ? products.find((x) => x.id === p) ?? null : p === 'new' ? 'new' : null)), products, crSent.trim() ? Number(crSent) : null), [inv, pick, products, crSent]);
  const key = check.issues.map((x) => `${x.line}${x.text}`).join('|');
  const [seen, setSeen] = useState('');
  const blocked = check.issues.length > 0 && seen !== key;
  const plan = stockPlan([
    ...inv.items.map((it, i) => { const p = typeof pick[i] === 'number' ? products.find((x) => x.id === pick[i]) : undefined;
      return { product: p ? { id: p.id, name: pname(p), stock: p.stock } : null, newName: pick[i] === 'new' ? it.name : undefined, line: `${i + 1}. ${it.name}`, units: unitsAt(i) }; }),
    ...extra.filter((e) => Number(e.qty) > 0).map((e) => ({ product: { id: e.id, name: nameOf(e.id), stock: products.find((x) => x.id === e.id)?.stock ?? 0 }, line: 'not on the bill', units: Number(e.qty) })),
  ]);
  const save = () => {
    if (blocked) return;
    try {
      const lines = inv.items.flatMap((it, i) => {
        if (pick[i] == null || !(unitsAt(i) > 0)) return [];
        return [{
          productId: pick[i] === 'new' ? null : pick[i] as number,
          newProduct: pick[i] === 'new' ? productFromLine(it) : undefined,
          units: unitsAt(i),
          cost: cameOther[i] ? undefined : landingCost(it), // the bill sets the product's landing price, unless another item came than billed
          // received as billed: the product takes the bill's exact name (not when a different item came)
          billName: same[i] && !other ? it.name : undefined, billCode: same[i] && !other ? it.code : undefined, // another supplier's wording never renames a product
          // the bill's HSN and GST % (5 / 12 / 18 / 40 or 0): used on GST tax invoices to shops (1.44.0)
          ...(same[i] && !other ? billGst(it) : {}),
        }];
      });
      for (const e of extra) if (Number(e.qty) > 0) lines.push({ productId: e.id, newProduct: undefined, units: Number(e.qty), cost: undefined, billName: undefined, billCode: undefined });
      const num = (t: string) => (t.trim() === '' ? null : Number(t));
      db.receiveBill(other ? { ...inv, supplier: inv.supplier || 'Other supplier', crates_sent: null, crate_closing: null } : { ...inv, crates_sent: num(crSent), crate_closing: num(crClose) }, lines);
      onClose();
      const diffs = changed ? `\n${changed} line${changed === 1 ? '' : 's'} received differently from the bill: stock follows what really came. Take it up with ${other ? inv.supplier || 'the supplier' : 'GCMMF'}.` : '';
      Alert.alert('Added to stock', (created
        ? `Bill ${inv.bill_no} is in stock${other ? '' : ' and landing prices are updated from it'}. ${created} new product${created === 1 ? '' : 's'} added at landing price: set the rate to shops in Products before billing.`
        : `Bill ${inv.bill_no} is in stock${other ? '' : ' and landing prices are updated from it'}. Sell it from New bill.`) + diffs
        + `\n\nAdded on ${new Date(db.workDay()).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}: the stock${other ? '' : ' and crates'} count on this day.`
        + (other ? `\n\n${inr(inv.total || 0)} is owed to ${inv.supplier || 'the supplier'} until paid (Bank → out, sent to ${inv.supplier || 'the supplier'}).` : ''),
        created ? [{ text: 'Later' }, { text: 'Open Products', onPress: onDone }] : undefined);
    } catch (e: any) { Alert.alert('Could not add', e.message); }
  };

  if (choosing != null) {
    const it = choosing === 'extra' ? null : inv.items[choosing];
    const t = q.trim().toLowerCase();
    const shown = products.filter((p) => !t || `${pname(p)} ${p.code}`.toLowerCase().includes(t)).slice(0, 40);
    return (
      <Sheet visible onClose={() => setChoosing(null)} title={it ? 'Which product does this go into?' : 'Item received (not on the bill)'}>
        {it && <Text style={s.sub}>Bill says: {it.code} · {it.name}</Text>}
        <Search value={q} onChangeText={setQ} placeholder="Search your products" />
        <ScrollView style={{ maxHeight: 340 }} keyboardShouldPersistTaps="handled">
          {it && <Pressable onPress={() => setAt(choosing, 'new')} style={{ paddingVertical: 12, borderBottomWidth: 1, borderColor: C.line }}>
            <Text style={{ color: C.blue, fontWeight: '700' }}>+ New product from the bill</Text>
          </Pressable>}
          {shown.map((p) => (
            <Pressable key={p.id} onPress={() => setAt(choosing, p.id)} style={{ paddingVertical: 11, borderBottomWidth: 1, borderColor: C.line }}>
              <Text style={s.t}>{p.name} <Text style={s.sub}>{packTag(p)}{p.code ? ` · ${p.code}` : ''}</Text></Text>
            </Pressable>
          ))}
          {it && <Pressable onPress={() => setAt(choosing, null)} style={{ paddingVertical: 12 }}>
            <Text style={{ color: C.red, fontWeight: '700' }}>Skip this line (do not add to stock)</Text>
          </Pressable>}
        </ScrollView>
      </Sheet>
    );
  }

  const qtyBox = { width: 72, textAlign: 'center', fontSize: 17, fontWeight: '800', color: C.ink, paddingVertical: 5, borderWidth: 1.5, borderRadius: 9, borderColor: C.butter, backgroundColor: '#fff' } as const;
  const day = new Date(db.workDay()).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  if (review) return (
    <Sheet visible onClose={() => setReview(false)} title="This will be added to stock">
      <Text style={s.sub}>Bill {inv.bill_no} · {plan.items.length} product{plan.items.length === 1 ? '' : 's'} · {plan.packets} packets · on {day}</Text>
      <View style={[s.row, { borderBottomWidth: 1, borderColor: C.line, paddingBottom: 4 }]}>
        <Text style={[s.label, { flex: 1 }]}>Product</Text>
        {['Now', 'Adding', 'After'].map((h) => <Text key={h} style={[s.label, { width: 62, textAlign: 'right' }]}>{h}</Text>)}
      </View>
      <ScrollView style={{ maxHeight: 420 }}>
        {plan.items.map((x) => (
          <View key={x.key} style={[s.row, { paddingVertical: 9, borderBottomWidth: 1, borderColor: C.line }]}>
            <View style={{ flex: 1 }}>
              <Text style={[s.t, { fontSize: 15, fontWeight: '700' }]}>{x.name}</Text>
              {x.isNew ? <Text style={[s.sub, { color: C.blue }]}>New product</Text> : <Text style={s.sub}>Bill: {x.from.join(' + ')}</Text>}
            </View>
            <Text style={[s.t, s.num, { width: 62, textAlign: 'right' }]}>{x.before}</Text>
            <Text style={[s.t, s.num, { width: 62, textAlign: 'right', color: C.green, fontWeight: '800' }]}>+{x.add}</Text>
            <Text style={[s.t, s.num, { width: 62, textAlign: 'right', fontWeight: '800' }]}>{x.after}</Text>
          </View>
        ))}
        {plan.skipped.length > 0 && <Text style={{ color: C.red, fontWeight: '700', paddingTop: 10 }}>Not added: {plan.skipped.join(', ')}</Text>}
      </ScrollView>
      <View style={s.row}>
        <Btn kind="ghost" icon="create-outline" title="Change" style={{ flex: 1 }} onPress={() => setReview(false)} />
        <Btn icon="checkmark" title="Yes, add" style={{ flex: 1 }} disabled={blocked || !plan.items.length} onPress={save} />
      </View>
    </Sheet>
  );
  return (
    <Sheet visible onClose={onClose} title={`Add bill ${inv.bill_no} to stock`}>
      <View style={{ backgroundColor: check.issues.length ? C.redSoft : C.greenSoft, borderRadius: 10, padding: 10, gap: 4 }}>
        <Text style={{ fontWeight: '800', color: check.issues.length ? C.red : C.green }}>{check.issues.length ? check.issues.length === 1 ? 'Check this on the paper bill' : `Check these ${check.issues.length} on the paper bill` : '✓ Scanned figures agree'}</Text>
        <Text style={[s.t, s.num, { fontSize: 14 }]}>{check.lines} lines · {check.packets} packets{check.crates ? ` · ${check.crates} crates${check.cratesOk ? ' ✓' : ''}` : ''} · {inr(check.sum)}{check.totalOk ? ' ✓' : ''}</Text>
        {check.issues.map((x, i) => <Text key={i} style={[s.t, s.num, { fontSize: 14 }]}>{x.line >= 0 ? `Line ${x.line + 1}, ${inv.items[x.line].name}: ` : ''}{x.text}</Text>)}
        {check.issues.length > 0 && <Pressable onPress={() => setSeen(blocked ? key : '')} style={[s.row, { paddingTop: 4 }]} accessibilityRole="checkbox" accessibilityState={{ checked: !blocked }}>
          <Ionicons name={blocked ? 'square-outline' : 'checkbox'} size={24} color={C.red} />
          <Text style={[s.t, { flex: 1, fontWeight: '700' }]}>I checked the paper: the products and packets below are right</Text>
        </Pressable>}
      </View>
      <Text style={s.sub}>Each line shows the product it goes into. Wrong product: tap Change. Different quantity: type what came (0 = did not come).</Text>
      <ScrollView style={{ maxHeight: 440 }} keyboardShouldPersistTaps="handled">
        {inv.items.map((it, i) => {
          const p = typeof pick[i] === 'number' ? products.find((x) => x.id === pick[i]) : undefined;
          const np = pick[i] === 'new' ? productFromLine(it) : undefined;
          const ok = same[i];
          return (
            <View key={i} style={{ paddingVertical: 9, borderBottomWidth: 1, borderColor: C.line, gap: 4, backgroundColor: ok && pick[i] === matched[i] ? 'transparent' : C.butterSoft }}>
              <View style={[s.row, { justifyContent: 'space-between' }]}>
                <Text style={[s.t, { flex: 1, fontSize: 14 }, check.issues.some((x) => x.line === i) && { color: C.red, fontWeight: '700' }]}>{i + 1}. {it.name}</Text>
                <Text style={[s.sub, s.num]}>bill: {billUnits(it)} pkts</Text>
              </View>
              {indent.size > 0 && typeof pick[i] === 'number' && (() => {
                const want = indent.get(pick[i] as number) ?? 0, got = unitsAt(i);
                return <Text style={[s.sub, s.num, want !== got && { color: C.red, fontWeight: '700' }]}>{want ? `indent ${want} pkts` : 'not in the indent'}{want !== got ? ` · ${got - want > 0 ? '+' : ''}${Math.round((got - want) * 1000) / 1000} vs indent` : ' ✓'}</Text>;
              })()}
              <View style={s.row}>
                <Pressable onPress={() => setChoosing(i)} accessibilityRole="button" accessibilityLabel={`Change product for ${it.name}`}
                  style={[s.row, { flex: 1, borderWidth: 1.5, borderColor: p ? C.line : np ? C.blue : C.red, borderRadius: 10, padding: 9, backgroundColor: '#fff' }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.label}>Goes into</Text>
                    <Text style={[s.t, { fontSize: 15, fontWeight: '700', color: p ? C.ink : np ? C.blue : C.red }]}>{p ? pname(p) : np ? `New product: ${np.category}, ${np.unit || 'unit'}` : 'Skipped: not added'}</Text>
                    {p && <Text style={[s.sub, s.num]}>stock {p.stock} → {Math.round((p.stock + unitsAt(i)) * 1000) / 1000}</Text>}
                  </View>
                  <Text style={{ color: C.blue, fontWeight: '700' }}>Change</Text>
                </Pressable>
                {pick[i] != null && <View style={{ alignItems: 'center' }}>
                  <Text style={s.label}>Packets</Text>
                  <TextInput value={got[i]} onChangeText={(v) => setGot((x) => x.map((g, j) => (j === i ? v.replace(/[^0-9.]/g, '') : g)))} keyboardType="decimal-pad" selectTextOnFocus
                    accessibilityLabel={`Packets received for ${it.name}`} style={qtyBox} />
                </View>}
              </View>
              <Text style={[s.sub, s.num]}>{it.qty} × {it.units_per_case || 1}{landingCost(it) ? ` · landing ${inr(landingCost(it))}/pkt` : ''}</Text>
              {p && pick[i] !== matched[i] && <View style={[s.row, { flexWrap: 'wrap', gap: 6 }]}>
                <Chip on={!cameOther[i]} text="App picked the wrong product" onPress={() => setCameOther((x) => x.map((c, j) => (j === i ? false : c)))} />
                <Chip on={cameOther[i]} text="A different item came" onPress={() => setCameOther((x) => x.map((c, j) => (j === i ? true : c)))} />
              </View>}
              {pick[i] != null && Math.abs(unitsAt(i) - billUnits(it)) > 0.001 && <Text style={{ color: '#8A5A0B', fontWeight: '700', fontSize: 13 }}>Bill says {billUnits(it)}, adding {unitsAt(i)}</Text>}
              {p && !cameOther[i] && landingCost(it) > 0 && (() => { // urgent stock from another distributor: what it costs above GCMMF, and a warning when it is above the rate to shops
                const c = landingCost(it), o = own.get(p.id), up = o != null ? Math.round((c - o) * 100) / 100 : 0;
                return <>
                  {!!up && <Text style={[s.sub, s.num]}>{inr(Math.abs(up))} a packet {up > 0 ? 'above' : 'below'} your GCMMF cost {inr(o!)}: shown as {up > 0 ? 'extra paid' : 'saved'} on urgent stock.</Text>}
                  {p.price > 0 && c > p.price && <Text style={[s.sub, s.num, { color: C.red, fontWeight: '700' }]}>Costs more than your rate to shops ({inr(p.price)}): selling at that rate loses {inr(Math.round((c - p.price) * 100) / 100)} a packet.</Text>}
                </>;
              })()}
            </View>
          );
        })}
        {extra.map((e) => (
          <View key={e.id} style={[s.row, { paddingVertical: 9, borderBottomWidth: 1, borderColor: C.line, backgroundColor: C.butterSoft }]}>
            <Ionicons name="add-circle" size={20} color="#8A5A0B" />
            <Text style={[s.t, { flex: 1, fontSize: 14 }]}>{nameOf(e.id)} <Text style={s.sub}>(not on bill)</Text></Text>
            <TextInput value={e.qty} placeholder="pkts" onChangeText={(v) => setExtra((x) => x.map((y) => (y.id === e.id ? { ...y, qty: v.replace(/[^0-9.]/g, '') } : y)))}
              keyboardType="decimal-pad" accessibilityLabel={`Packets received of ${nameOf(e.id)}`} style={qtyBox} />
            <Pressable onPress={() => setExtra((x) => x.filter((y) => y.id !== e.id))} hitSlop={8} accessibilityLabel="Remove"><Ionicons name="close-circle-outline" size={22} color={C.sub} /></Pressable>
          </View>
        ))}
        <Pressable onPress={() => setChoosing('extra')} style={{ paddingVertical: 12 }}>
          <Text style={{ color: C.blue, fontWeight: '700' }}>+ Item received that is not on the bill</Text>
        </Pressable>
      </ScrollView>
      {other ? <Text style={[s.sub, { color: C.blue }]}>From {inv.supplier || 'another supplier'}: no crates or indent for this bill. Bill total {inr(inv.total || 0)} is owed to them until paid.</Text> : <View style={{ gap: 6, borderTopWidth: 1, borderColor: C.line, paddingTop: 8 }}>
        <Text style={[s.t, { fontWeight: '700' }]}>Crates on this bill</Text>
        <View style={s.row}>
          <Text style={[s.sub, { flex: 1 }]}>Crate in Current Invoice</Text>
          <TextInput value={crSent} onChangeText={(v) => setCrSent(v.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" placeholder="—" accessibilityLabel="Crates in this invoice" style={qtyBox} />
        </View>
        <View style={s.row}>
          <Text style={[s.sub, { flex: 1 }]}>Closing Crate Balance</Text>
          <TextInput value={crClose} onChangeText={(v) => setCrClose(v.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" placeholder="—" accessibilityLabel="Closing crate balance" style={qtyBox} />
        </View>
        {Number(crSent) > 0 && <Text style={[s.sub, s.num]}>Crate deposit (separate from the goods): {crSent} × {inr(rate)} = {inr(Number(crSent) * rate)}</Text>}
        <Text style={s.sub}>Read from the bill: check them against the paper. Empty if not printed.</Text>
      </View>}
      {indent.size > 0 && (() => { // indented products that are not on this bill at all
        const onBill = new Set(pick.filter((p): p is number => typeof p === 'number'));
        const missingP = [...indent.keys()].filter((id) => !onBill.has(id)).map((id) => products.find((p) => p.id === id)).filter(Boolean) as db.Product[];
        return missingP.length ? <Text style={{ color: C.red, fontSize: 13 }}>Indented but not on this bill: {missingP.map((p) => `${pname(p)} (${indent.get(p.id)})`).join(', ')} (maybe on the other bill of the day)</Text> : null;
      })()}
      {changed > 0 && <Text style={{ color: '#8A5A0B', fontWeight: '700' }}>{changed} line{changed === 1 ? '' : 's'} not as billed: stock will follow what really came.</Text>}
      <Text style={[s.sub, { color: C.blue, fontWeight: '700' }]}>Adds to stock on {new Date(db.workDay()).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' })} (today's working date). The date printed on the bill does not matter.</Text>
      <Btn icon="checkmark" title={`See what will be added · ${plan.packets} packets`} disabled={blocked || !plan.items.length} onPress={() => setReview(true)} />
    </Sheet>
  );
}
