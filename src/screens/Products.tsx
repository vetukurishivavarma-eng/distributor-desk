import React, { useMemo, useState } from 'react';
import { FlatList, Text, View, Pressable, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, useData, Btn, Search, Empty, Sheet, Field, Pill } from '../ui';
import { inr } from '../logic';

export default function Products({ navigation }: any) {
  const [ps] = useData(() => db.products());
  const [admin] = useData(() => db.isAdmin());
  const [q, setQ] = useState('');
  const [low, setLow] = useState(false);
  const [edit, setEdit] = useState<Partial<db.Product> | null>(null);
  const [f, setF] = useState<Record<string, string>>({});
  const ql = q.trim().toLowerCase();
  const list = useMemo(() => ps.filter((p) => (!low || p.stock <= 5) && (!ql || p.name.toLowerCase().includes(ql) || p.code.toLowerCase().includes(ql) || p.category.toLowerCase().includes(ql))), [ps, ql, low]);

  const open = (p: Partial<db.Product>) => {
    setEdit(p);
    setF({ name: p.name ?? '', code: p.code ?? '', unit: p.unit ?? '', category: p.category ?? '', price: p.price != null ? String(p.price) : '', mrp: p.mrp ? String(p.mrp) : '', stock: String(p.stock ?? 0), add: '' });
  };
  const save = () => {
    const price = Number(f.price), mrp = Number(f.mrp || 0), stock = Number(f.stock || 0) + Number(f.add || 0);
    if (!f.name.trim()) return Alert.alert('Product name is required');
    if (!(price >= 0) || !Number.isFinite(mrp) || !Number.isFinite(stock)) return Alert.alert('Price, MRP and stock must be numbers');
    db.saveProduct({ id: edit?.id, name: f.name.trim(), code: f.code.trim(), unit: f.unit.trim(), category: f.category.trim(), price, mrp, stock });
    setEdit(null);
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
            <Btn small icon="cloud-upload-outline" title="Price list" onPress={() => navigation.navigate('Import', { kind: 'products' })} />
          </View>
        </View>
        <Search value={q} onChangeText={setQ} placeholder="Search name, code, category" />
        <View style={[s.row, { justifyContent: 'space-between' }]}>
          <Text style={s.sub}>{list.length} products</Text>
          <Pressable onPress={() => setLow(!low)}><Pill tone={low ? 'red' : 'blue'} text={low ? 'Showing low stock' : 'Low stock only'} /></Pressable>
        </View>
      </View>
      <FlatList data={list} keyExtractor={(p) => String(p.id)} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24, gap: 8 }}
        ListEmptyComponent={<Empty icon="pricetags-outline" title={ps.length ? 'No match' : 'No price list yet'} hint={ps.length ? 'Try another search.' : 'Import the GCMMF price list (.xlsx or .xls).'}>
          {!ps.length && <Btn icon="document-outline" title="Import price list" onPress={() => navigation.navigate('Import', { kind: 'products' })} />}
        </Empty>}
        renderItem={({ item: p }) => (
          <Pressable onPress={() => open(p)} style={[s.card, s.row, { paddingVertical: 11 }]}>
            <View style={{ flex: 1 }}>
              <Text style={s.t} numberOfLines={2}>{p.name}</Text>
              <Text style={s.sub} numberOfLines={1}>{[p.code, p.unit, p.category].filter(Boolean).join(' · ')}</Text>
            </View>
            <View style={{ alignItems: 'flex-end', gap: 4 }}>
              <Text style={[s.t, s.num, { fontWeight: '700' }]}>{inr(p.price)}</Text>
              <Text style={[s.sub, { color: p.stock <= 0 ? C.red : p.stock <= 5 ? '#8A5A0B' : C.sub }]}>Stock {p.stock}</Text>
            </View>
          </Pressable>
        )} />
      <Sheet visible={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit product' : 'New product'}>
        <Field label="Name" value={f.name} onChangeText={(t) => setF({ ...f, name: t })} />
        <View style={s.row}>
          <View style={{ flex: 1 }}><Field label="Code" value={f.code} onChangeText={(t) => setF({ ...f, code: t })} /></View>
          <View style={{ flex: 1 }}><Field label="Pack" value={f.unit} onChangeText={(t) => setF({ ...f, unit: t })} placeholder="500 ml" /></View>
        </View>
        <View style={s.row}>
          <View style={{ flex: 1 }}><Field label="Rate ₹" value={f.price} onChangeText={(t) => setF({ ...f, price: t })} keyboardType="decimal-pad" /></View>
          <View style={{ flex: 1 }}><Field label="MRP ₹" value={f.mrp} onChangeText={(t) => setF({ ...f, mrp: t })} keyboardType="decimal-pad" /></View>
        </View>
        <View style={s.row}>
          <View style={{ flex: 1 }}><Field label="Stock now" value={f.stock} onChangeText={(t) => setF({ ...f, stock: t })} keyboardType="numbers-and-punctuation" /></View>
          <View style={{ flex: 1 }}><Field label="+ Received" value={f.add} onChangeText={(t) => setF({ ...f, add: t })} keyboardType="decimal-pad" placeholder="0" /></View>
        </View>
        <View style={s.row}>
          {edit?.id && admin ? <Btn kind="danger" icon="trash-outline" title="Delete" onPress={remove} /> : null}
          <Btn style={{ flex: 1 }} icon="checkmark" title="Save" onPress={save} />
        </View>
      </Sheet>
    </SafeAreaView>
  );
}
