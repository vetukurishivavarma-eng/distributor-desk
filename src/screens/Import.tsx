import React, { useState } from 'react';
import { ScrollView, Text, View, Switch, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn, Pill } from '../ui';
import { diffProducts, groupOf, inr, parseProducts, parseRetailers, priceListSheet, PriceDiff, ProductGroup, RetailerIn } from '../logic';
import { Chip } from './Retailers';
import { pickSheet, shareSheetRows } from '../files';

const MAX_SHOWN = 150; // preview list cap; the save applies everything

export default function Import({ navigation, route }: any) {
  const kind: 'products' | 'retailers' = route.params.kind;
  const [group, setGroup] = useState<ProductGroup>(route.params.group ?? 'fresh');
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState('');
  const [skipped, setSkipped] = useState(0);
  const [diff, setDiff] = useState<PriceDiff | null>(null);
  const [hasStock, setHasStock] = useState(false);
  const [addNew, setAddNew] = useState(true);
  const [useStock, setUseStock] = useState(false);
  const [rets, setRets] = useState<RetailerIn[] | null>(null);

  const pick = async () => {
    setBusy(true);
    try {
      const sheet = await pickSheet();
      if (!sheet) return;
      if (kind === 'products') {
        const p = parseProducts(sheet.grid, group);
        if (p.error || !p.items.length) return Alert.alert('Could not read this file', p.error ?? 'No product rows found.');
        setDiff(diffProducts(db.existingForDiff(), p.items));
        setHasStock(p.items.some((i) => i.stock != null));
        setSkipped(p.skipped);
      } else {
        const r = parseRetailers(sheet.grid);
        if (r.error || !r.items.length) return Alert.alert('Could not read this file', r.error ?? 'No retailer rows found.');
        setRets(r.items);
        setSkipped(r.skipped);
      }
      setFile(sheet.name);
    } catch (e: any) {
      Alert.alert('Could not open file', e.message ?? String(e));
    } finally { setBusy(false); }
  };

  const save = () => {
    try {
      if (diff) {
        db.applyPriceImport(diff.changed, addNew ? diff.added : [], useStock);
        Alert.alert('Price list updated', `${diff.changed.length} product${diff.changed.length === 1 ? "" : "s"} changed${addNew && diff.added.length ? `, ${diff.added.length} new products added` : ''}.`);
      } else if (rets) {
        const res = db.importRetailers(rets);
        const um = res.unmatched.slice(0, 8).map(([l, n]) => `${l} (${n} shop${n === 1 ? '' : 's'})`).join(', ');
        Alert.alert('Retailers imported', `${res.added} added, ${res.updated} updated.` +
          (res.standing ? `\n${res.standing} standing orders set from "Usual order".` : '') +
          (um ? `\n\nNot matched to a product (import those products, then import this file again): ${um}${res.unmatched.length > 8 ? ', ...' : ''}` : ''));
      }
      navigation.goBack();
    } catch (e: any) { Alert.alert('Import failed, nothing was changed', e.message); }
  };

  const nothing = diff && !diff.changed.length && !(addNew && diff.added.length);
  // the app's milk & curd products in the client's own price list layout: change prices in Excel and upload it back here
  const download = async () => {
    try {
      const ps = db.activeProducts().filter((p) => groupOf(p.category) === 'fresh');
      if (!ps.length) return Alert.alert('No milk & curd products yet', 'Import your price list first.');
      const date = new Date().toLocaleDateString('en-GB').replace(/\//g, '-');
      const biz = db.getBiz().name;
      await shareSheetRows(`${biz.replace(/[^\w]+/g, '_')}_Price_List_${date}.xlsx`, 'Price List', priceListSheet(biz, date, ps), 'Price list',
        [6, 12, 42, 9, 13, 7, 10, 12, 12, 10, 11, 9, 9, 28, 26]);
    } catch (e: any) { Alert.alert('Could not make the price list', e.message ?? String(e)); }
  };

  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad}>
        {!file && (
          <View style={[s.card, { gap: 10 }]}>
            <Ionicons name={kind === 'products' ? 'pricetags-outline' : 'people-outline'} size={30} color={C.blue} />
            <Text style={s.h2}>{kind === 'products' ? 'Import a product list' : 'Import your retailer list'}</Text>
            {kind === 'products' && <>
              <Text style={s.label}>Which list is it?</Text>
              <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}>
                <Chip on={group === 'fresh'} text="Fresh milk & curd (daily list)" onPress={() => setGroup('fresh')} />
                <Chip on={group === 'dairy'} text="Packaged dairy (GCMMF price list)" onPress={() => setGroup('dairy')} />
              </View>
              <Text style={s.sub}>{group === 'fresh'
                ? 'Your own list (Uttamam price list layout): GCMMF code, Product (as on GCMMF bill), Units per crate, Cost per unit, Our sale price per unit, MRP. Section rows like MILK / CURD / PANEER become the categories. A product with the same GCMMF code takes the name from the list.'
                : 'The GCMMF list: Material, Description, Quantity per CRT/CAR, MRP, Retailer Price (= your rate to shops), Price to WD (= your landing price). Items are grouped as Ice cream, Cheese, Ghee, ...'}</Text>
            </>}
            <Text style={s.sub}>
              {kind === 'products' ? 'Pick an .xlsx, .xls or .csv. Only the products in the file are added or updated; nothing else is touched.'
                : 'Pick an .xlsx, .xls or .csv with columns like Shop Name, Mobile, Area/Route and Opening Balance. Existing shops (same code or name) get their phone/area updated; their dues are never touched.'}
            </Text>
            <Btn icon="folder-open-outline" title="Choose Excel file" busy={busy} onPress={pick} />
            {kind === 'products' && group === 'fresh' && <Btn kind="ghost" icon="download-outline" title="Download our price list (Excel, to change and upload)" onPress={download} />}
          </View>
        )}

        {diff && (
          <>
            <View style={[s.card, { gap: 8 }]}>
              <Text style={s.label}>{file}</Text>
              <View style={[s.row, { flexWrap: 'wrap' }]}>
                <Pill tone="butter" text={`${diff.changed.length} changed`} />
                <Pill tone="blue" text={`${diff.added.length} new`} />
                <Pill tone="green" text={`${diff.unchanged} unchanged`} />
                {skipped > 0 && <Pill tone="red" text={`${skipped} rows skipped`} />}
              </View>
              {hasStock && !db.isAdmin() && <Text style={s.sub}>The sheet has stock numbers. Only an admin login can also set stock from it.</Text>}
              {diff.added.length > 0 && <Toggle text={`Add the ${diff.added.length} new products`} value={addNew} onChange={setAddNew} />}
              {hasStock && db.isAdmin() && <Toggle text="Also set stock from the sheet (changed products)" value={useStock} onChange={setUseStock} />}
            </View>
            {diff.changed.length > 0 && <Text style={s.label}>Changes (price, name or pack)</Text>}
            {diff.changed.slice(0, MAX_SHOWN).map((c) => {
              const up = c.newPrice > c.oldPrice;
              return (
                <View key={c.id} style={[s.card, s.row, { paddingVertical: 10 }]}>
                  <View style={{ flex: 1 }}><Text style={s.t} numberOfLines={2}>{c.newName ?? c.name}</Text>
                    {c.newName && <Text style={s.sub} numberOfLines={2}>Renamed from "{c.name}"</Text>}
                    {c.newUnit && <Text style={s.sub}>Pack → {c.newUnit}</Text>}
                    {c.newCode && <Text style={s.sub}>GCMMF code {c.code ? `${c.code} → ` : ""}{c.newCode}</Text>}
                    {c.oldMrp !== c.newMrp && <Text style={s.sub}>MRP {inr(c.oldMrp)} → {inr(c.newMrp)}</Text>}</View>
                  <Text style={[s.sub, { textDecorationLine: 'line-through' }]}>{inr(c.oldPrice)}</Text>
                  <Ionicons name={up ? 'arrow-up' : c.newPrice < c.oldPrice ? 'arrow-down' : 'remove'} size={16} color={up ? C.red : C.green} />
                  <Text style={[s.t, s.num, { fontWeight: '800' }]}>{inr(c.newPrice)}</Text>
                </View>
              );
            })}
            {addNew && diff.added.length > 0 && <Text style={s.label}>New products</Text>}
            {addNew && diff.added.slice(0, MAX_SHOWN).map((p, i) => (
              <View key={i} style={[s.card, s.row, { paddingVertical: 10 }]}>
                <View style={{ flex: 1 }}><Text style={s.t}>{p.name}</Text><Text style={s.sub}>{[p.code, p.unit].filter(Boolean).join(' · ')}</Text></View>
                <Text style={[s.t, { fontWeight: '700' }]}>{inr(p.price)}</Text>
              </View>
            ))}
            {(diff.changed.length > MAX_SHOWN || diff.added.length > MAX_SHOWN) && <Text style={s.sub}>Showing the first {MAX_SHOWN} of each; all will be saved.</Text>}
          </>
        )}

        {rets && (
          <>
            <View style={[s.card, { gap: 8 }]}>
              <Text style={s.label}>{file}</Text>
              <View style={[s.row, { flexWrap: 'wrap' }]}>
                <Pill tone="blue" text={`${rets.length} retailers`} />
                {rets.some((r) => r.route) && <Pill tone="green" text={`${new Set(rets.map((r) => r.route).filter(Boolean)).size} routes`} />}
                {rets.some((r) => r.usual) && <Pill tone="butter" text={`${rets.filter((r) => r.usual).length} usual orders`} />}
                {rets.some((r) => r.openingDue) && <Pill tone="red" text={`${inr(rets.reduce((a, r) => a + r.openingDue, 0))} pending`} />}
                <Pill tone="butter" text={`${rets.filter((r) => !r.phone).length} without valid mobile`} />
                {skipped > 0 && <Pill tone="red" text={`${skipped} rows skipped`} />}
              </View>
            </View>
            {rets.slice(0, MAX_SHOWN).map((r, i) => (
              <View key={i} style={[s.card, s.row, { paddingVertical: 10 }]}>
                <View style={{ flex: 1 }}><Text style={s.t}>{r.name}</Text><Text style={s.sub}>{[r.route ? `${r.route} #${r.routeSeq}` : '', r.area, r.phone ? '+' + r.phone : 'no mobile'].filter(Boolean).join(' · ')}</Text></View>
                {r.openingDue ? <Text style={[s.t, { color: C.red }]}>{inr(r.openingDue)}</Text> : null}
              </View>
            ))}
          </>
        )}
      </ScrollView>
      {file ? (
        <View style={[s.row, { padding: 14, backgroundColor: C.card, borderTopWidth: 1, borderColor: C.line }]}>
          <Btn kind="ghost" title="Other file" onPress={pick} busy={busy} />
          <Btn style={{ flex: 1 }} icon="checkmark-done" title={nothing ? 'Nothing to change' : 'Save changes'} disabled={!!nothing} onPress={save} />
        </View>
      ) : null}
    </SafeAreaView>
  );
}

function Toggle({ text, value, onChange }: { text: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={[s.row, { justifyContent: 'space-between' }]}>
      <Text style={[s.t, { flex: 1 }]}>{text}</Text>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: C.blue }} thumbColor="#fff" />
    </View>
  );
}
