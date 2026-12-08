import React, { useMemo, useState } from 'react';
import { FlatList, Text, View, Pressable, Alert, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, useData, Btn, Search, Empty, Sheet, Field, Pill } from '../ui';
import { inr, round2, groupOf, DAIRY, ProductGroup, billNameChanges, lineOf, BADAM } from '../logic';
import * as cloud from '../cloud';
import { Ionicons } from '@expo/vector-icons';
import { Chip } from './Retailers';

export default function Products({ navigation }: any) {
  const [ps] = useData(() => db.products());
  const [admin] = useData(() => db.isAdmin());
  const [q, setQ] = useState('');
  const [low, setLow] = useState(false);
  const [edit, setEdit] = useState<Partial<db.Product> | null>(null);
  const [f, setF] = useState<Record<string, string>>({});
  const [grp, setGrp] = useState<ProductGroup>('fresh');
  const [cat, setCat] = useState('');
  const ql = q.trim().toLowerCase();
  const inGroup = useMemo(() => ps.filter((p) => groupOf(p.category) === grp), [ps, grp]);
  const cats = useMemo(() => [...new Set(inGroup.map((p) => p.category))].sort(), [inGroup]);
  const list = useMemo(() => inGroup.filter((p) => (!cat || p.category === cat) && (!low || p.stock <= p.low_at)
    && (!ql || p.name.toLowerCase().includes(ql) || p.code.toLowerCase().includes(ql) || p.category.toLowerCase().includes(ql))), [inGroup, cat, ql, low]);
  const count = (g: ProductGroup) => ps.filter((p) => groupOf(p.category) === g).length;

  const open = (p: Partial<db.Product>) => {
    setEdit(p);
    setF({ name: p.name ?? '', code: p.code ?? '', unit: p.unit ?? '', category: p.category ?? '', price: p.price != null ? String(p.price) : '', mrp: p.mrp ? String(p.mrp) : '', cost: p.cost ? String(p.cost) : '', stock: String(p.stock ?? 0), add: '', dmg: '', low: String(p.low_at ?? 5) });
  };
  const save = () => {
    const price = Number(f.price), mrp = Number(f.mrp || 0), cost = Number(f.cost || 0), stock = Number(f.stock || 0), add = Number(f.add || 0), dmg = Number(f.dmg || 0), low_at = Number(f.low || 0);
    if (!f.name.trim()) return Alert.alert('Product name is required');
    if (!(price >= 0) || !(cost >= 0) || ![mrp, stock, add, dmg, low_at].every(Number.isFinite)) return Alert.alert('Landing price, rate, MRP and stock must be numbers');
    if (add < 0 || dmg < 0) return Alert.alert('Received and damaged must be 0 or more');
    try {
      const id = db.saveProduct({ id: edit?.id, name: f.name.trim(), code: f.code.trim(), unit: f.unit.trim(), category: f.category.trim(), price, mrp, stock, low_at, cost }, add);
      if (dmg > 0) db.addReturn({ retailerId: null, product: db.products().find((x) => x.id === id)!, qty: dmg, price, reason: 'Damaged in godown', restock: false });
      setEdit(null);
    } catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  const remove = () => {
    const why = db.productDeleteBlock(edit!.id!);
    if (why) return Alert.alert(`Can't delete ${edit!.name}`, why);
    Alert.alert(`Delete "${edit!.name}"?`, 'It has never been ordered. This cannot be undone.', [
      { text: 'Keep', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => { db.deleteProduct(edit!.id!); setEdit(null); } },
    ]);
  };

  return (
    <SafeAreaView style={s.screen} edges={['top']}>
      <View style={[s.pad, { paddingBottom: 6 }]}>
        <View style={[s.row, { justifyContent: 'space-between' }]}>
          <Text style={s.h1}>Products</Text>
          <View style={s.row}>
            <Btn small kind="ghost" icon="add" title="Add" onPress={() => open({})} />
            <Btn small icon="cloud-upload-outline" title="Import" onPress={() => navigation.navigate('Import', { kind: 'products', group: grp })} />
          </View>
        </View>
        {db.isOps() && <BillNames />}
        {/* Fresh = the daily milk / curd / paneer list; Packaged dairy = the GCMMF price list (ice cream, cheese, ghee, ...) */}
        <View style={[s.row, { gap: 8 }]}>
          {(['fresh', 'dairy'] as const).map((g) => (
            <Pressable key={g} onPress={() => { setGrp(g); setCat(''); }} accessibilityRole="tab" accessibilityState={{ selected: grp === g }}
              style={{ flex: 1, paddingVertical: 10, borderRadius: 12, alignItems: 'center', backgroundColor: grp === g ? C.blue : C.card, borderWidth: 1, borderColor: grp === g ? C.blue : C.line }}>
              <Text style={{ fontWeight: '800', color: grp === g ? '#fff' : C.ink }}>{g === 'fresh' ? 'Fresh milk & curd' : 'Packaged dairy'}</Text>
              <Text style={{ fontSize: 12, color: grp === g ? '#BFD3E6' : C.sub }}>{count(g)} items</Text>
            </Pressable>
          ))}
        </View>
        <Search value={q} onChangeText={setQ} placeholder={grp === 'fresh' ? 'Search milk, curd, paneer' : 'Search ice cream, cheese, ghee, code'} />
        {cats.length > 1 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            <Chip on={!cat} text="All" onPress={() => setCat('')} />
            {cats.map((c) => <Chip key={c} on={cat === c} text={c.replace(DAIRY, '')} onPress={() => setCat(cat === c ? '' : c)} />)}
          </ScrollView>
        )}
        <View style={[s.row, { justifyContent: 'space-between' }]}>
          <Text style={s.sub}>{list.length} products</Text>
          <Pressable onPress={() => setLow(!low)}><Pill tone={low ? 'red' : 'blue'} text={low ? 'Showing low stock' : 'Low stock only'} /></Pressable>
        </View>
      </View>
      <FlatList data={list} keyExtractor={(p) => String(p.id)} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24, gap: 8 }}
        initialNumToRender={20} windowSize={7}
        ListEmptyComponent={<Empty icon="pricetags-outline" title={inGroup.length ? 'No match' : grp === 'fresh' ? 'No fresh products yet' : 'No packaged dairy yet'}
          hint={inGroup.length ? 'Try another search.' : grp === 'fresh' ? 'Import your daily milk & curd list.' : 'Import the GCMMF price list (.xls / .xlsx).'}>
          {!inGroup.length && <Btn icon="document-outline" title="Import list" onPress={() => navigation.navigate('Import', { kind: 'products', group: grp })} />}
        </Empty>}
        renderItem={({ item: p }) => (
          <Pressable onPress={() => open(p)} style={[s.card, s.row, { paddingVertical: 11 }]}>
            <View style={{ flex: 1 }}>
              <Text style={s.t} numberOfLines={2}>{p.name}</Text>
              <Text style={s.sub} numberOfLines={1}>{[p.code, p.unit, p.category].filter(Boolean).join(' · ')}</Text>
            </View>
            <View style={{ alignItems: 'flex-end', gap: 4 }}>
              <Text style={[s.t, s.num, { fontWeight: '700' }]}>{inr(p.price)}</Text>
              <Text style={[s.sub, s.num, { color: p.cost > 0 ? (p.price > p.cost ? C.green : C.red) : '#8A5A0B' }]}>{p.cost > 0 ? `Profit ${inr(round2(p.price - p.cost))}` : 'No landing price'}</Text>
              <Text style={[s.sub, { color: p.stock <= 0 ? C.red : p.stock <= p.low_at ? '#8A5A0B' : C.sub }]}>Stock {p.stock}</Text>
            </View>
          </Pressable>
        )} />
      <Sheet visible={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit product' : 'New product'}>
        <Field label="Name" value={f.name} onChangeText={(t) => setF({ ...f, name: t })} />
        {/* 1.43.0: Badam milk comes from Uttamam, not GCMMF: its own bills, dues and bank (Central Bank), never on the GCMMF indent */}
        <View style={[s.row, { flexWrap: 'wrap' }]}>
          <Chip on={lineOf(f.category) === 'badam'} text="Badam milk (from Uttamam, own bills)" onPress={() => setF({ ...f, category: lineOf(f.category) === 'badam' ? '' : BADAM })} />
        </View>
        <View style={s.row}>
          <View style={{ flex: 1 }}><Field label="Code" value={f.code} onChangeText={(t) => setF({ ...f, code: t })} /></View>
          <View style={{ flex: 1 }}><Field label="Pack" value={f.unit} onChangeText={(t) => setF({ ...f, unit: t })} placeholder="500 ml" /></View>
        </View>
        <View style={s.row}>
          <View style={{ flex: 1 }}><Field label="Landing price ₹" value={f.cost} onChangeText={(t) => setF({ ...f, cost: t })} keyboardType="decimal-pad" placeholder="from bill" /></View>
          <View style={{ flex: 1, justifyContent: 'flex-end', paddingBottom: 12 }}>
            <Text style={[s.sub, s.num]}>{Number(f.cost) > 0 && Number(f.price) > 0 ? `Profit ${inr(round2(Number(f.price) - Number(f.cost)))} per packet` : 'What one packet costs you'}</Text>
          </View>
        </View>
        <View style={s.row}>
          <View style={{ flex: 1 }}><Field label="Rate to shops ₹" value={f.price} onChangeText={(t) => setF({ ...f, price: t })} keyboardType="decimal-pad" /></View>
          <View style={{ flex: 1 }}><Field label="MRP ₹" value={f.mrp} onChangeText={(t) => setF({ ...f, mrp: t })} keyboardType="decimal-pad" /></View>
        </View>
        <View style={s.row}>
          {/* correcting stock on an existing product is admin-only; anyone can record stock received or damaged */}
          <View style={{ flex: 1 }}><Field label={edit?.id && !admin ? 'Stock now (admin)' : 'Stock now'} value={f.stock} editable={!edit?.id || admin}
            onChangeText={(t) => setF({ ...f, stock: t })} keyboardType="numbers-and-punctuation" style={edit?.id && !admin ? { color: C.sub } : undefined} /></View>
          <View style={{ flex: 1 }}><Field label="Low stock at" value={f.low} onChangeText={(t) => setF({ ...f, low: t })} keyboardType="decimal-pad" /></View>
        </View>
        <View style={s.row}>
          <View style={{ flex: 1 }}><Field label="+ Received" value={f.add} onChangeText={(t) => setF({ ...f, add: t })} keyboardType="decimal-pad" placeholder="0" /></View>
          {edit?.id ? <View style={{ flex: 1 }}><Field label="- Damaged (godown)" value={f.dmg} onChangeText={(t) => setF({ ...f, dmg: t })} keyboardType="decimal-pad" placeholder="0" /></View> : null}
        </View>
        {edit?.id ? <Btn kind="ghost" icon="time-outline" title="Stock history: who changed what"
          onPress={() => { const p = edit; setEdit(null); navigation.navigate('StockHistory', { id: p.id, name: p.name }); }} /> : null}
        <View style={s.row}>
          {edit?.id && admin ? <Btn kind="danger" icon="trash-outline" title="Delete" onPress={remove} /> : null}
          <Btn style={{ flex: 1 }} icon="checkmark" title="Save" onPress={save} />
        </View>
      </Sheet>
    </SafeAreaView>
  );
}

/**
 * Product names as on the GCMMF bill: looks at the bills on the server, matches their lines to products (material code, else pack size
 * + words) and offers to rename each product to the bill's exact name. Untick a wrong match before renaming.
 */
function BillNames() {
  const [rows, setRows] = useState<(ReturnType<typeof billNameChanges>[number] & { on: boolean })[] | null>(null);
  const [busy, setBusy] = useState(false);
  const look = async () => {
    setBusy(true);
    try {
      const bills = await cloud.bills();
      const lines = bills.filter((b) => b.status === 'done' && b.summary).flatMap((b) => b.summary!.invoices.flatMap((i) => i.items)); // newest bill first
      const ch = billNameChanges(db.products(), lines);
      if (!ch.length) Alert.alert('Names already match', 'Every product found on the GCMMF bills already has the bill\'s name.');
      setRows(ch.length ? ch.map((c) => ({ ...c, on: true })) : null);
    } catch (e: any) { Alert.alert('Could not read the bills', e.message ?? String(e)); } finally { setBusy(false); }
  };
  const apply = () => {
    const on = (rows ?? []).filter((r) => r.on);
    try { db.applyBillNames(on); Alert.alert('Renamed', `${on.length} product${on.length === 1 ? '' : 's'} now have the GCMMF bill names.`); setRows(null); }
    catch (e: any) { Alert.alert('Not renamed', e.message); }
  };
  return <>
    <Btn small kind="ghost" icon="text-outline" title="Use GCMMF bill names" busy={busy} onPress={look} />
    {rows && (
      <Sheet visible onClose={() => setRows(null)} title={`Rename ${rows.filter((r) => r.on).length} to the bill names`}>
        <Text style={s.sub}>Each product takes its exact name from the GCMMF bill. Untick any that are matched to the wrong product.</Text>
        <ScrollView style={{ maxHeight: 380 }}>
          {rows.map((r, i) => (
            <Pressable key={r.id} onPress={() => setRows(rows.map((x, j) => (j === i ? { ...x, on: !x.on } : x)))} style={[s.row, { paddingVertical: 7, borderBottomWidth: 1, borderColor: C.line }]}
              accessibilityRole="checkbox" accessibilityState={{ checked: r.on }}>
              <Ionicons name={r.on ? 'checkbox' : 'square-outline'} size={22} color={r.on ? C.blue : C.sub} />
              <View style={{ flex: 1 }}>
                <Text style={[s.sub, { textDecorationLine: r.on ? 'line-through' : 'none' }]}>{r.old}</Text>
                <Text style={[s.t, { fontWeight: '700' }]}>{r.name}{r.code ? <Text style={s.sub}>  {r.code}</Text> : null}</Text>
              </View>
            </Pressable>
          ))}
        </ScrollView>
        <Btn icon="checkmark-circle" title="Rename" disabled={!rows.some((r) => r.on)} onPress={apply} />
      </Sheet>
    )}
  </>;
}
