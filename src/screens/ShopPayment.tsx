import React, { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import * as db from '../db';
import { C, s, Btn, Field, Sheet, useData } from '../ui';
import { inr, LINES, type BizLine } from '../logic';
import { Chip } from './Retailers';
import PayChips from './PayChips';

const when = (t: number) => new Date(t).toLocaleString('en-IN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** The stock point login enters what a shop paid: cash it takes, or UPI from the shop's WhatsApp message (29-Dec-2026). Add only: ops / admin correct it. */
export default function ShopPayment({ shop, onClose }: { shop: number; onClose: () => void }) {
  const [d] = useData(() => { const r = db.retailer(shop); return { r, pays: db.recentPays(shop), lines: r ? db.duesByLine(shop, r.due) : [] }; }, [shop]);
  const [amt, setAmt] = useState(''), [way, setWay] = useState<db.PayWay | null>(null), [line, setLine] = useState<BizLine | ''>('');
  if (!d.r) return null;
  const r = d.r, badam = d.lines.some((x) => x.line === 'badam' && x.due > 0);
  const put = () => {
    try { db.addShopPay(r.id, Number(amt), way!, badam ? line || 'amul' : 'amul'); onClose(); Alert.alert('Payment saved', `${r.name}: ${inr(Number(amt))}, ${way!.label}.`); }
    catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  const save = () => {
    const a = Number(amt);
    if (!(a > 0)) return Alert.alert('Type the amount received');
    if (!way) return Alert.alert('How was it paid?', 'Tap Cash, or the account the UPI went to.');
    if (badam && !line) return Alert.alert('Which business?', 'Tap what this money is for: Amul milk & curd, or Badam milk.');
    const same = d.pays.find((p) => Math.abs(p.amount - a) < 0.5);
    if (same) return Alert.alert('Already entered?', `${inr(same.amount)} (${db.payText(same)}) is already there for ${r.name}: ${when(same.at)}${same.by ? `, by ${same.by}` : ''}.`,
      [{ text: 'Do not add', style: 'cancel' }, { text: 'Another payment: add', onPress: put }]);
    put();
  };
  return (
    <Sheet visible onClose={onClose} title={r.name}>
      <Text style={s.t}>{r.due >= 1 ? `Owes ${inr(r.due)}` : 'Nothing due'}</Text>
      <View style={{ gap: 4, backgroundColor: C.bg, borderRadius: 10, padding: 10 }}>
        <Text style={s.label}>Already entered, today and yesterday</Text>
        {!d.pays.length && <Text style={s.sub}>Nothing</Text>}
        {d.pays.map((p) => <Text key={p.id} style={s.sub}>{when(p.at)} · {inr(p.amount)} · {db.payText(p)}{p.by ? ` · by ${p.by}` : ''}</Text>)}
      </View>
      <Field label="Amount received (₹)" value={amt} onChangeText={setAmt} keyboardType="decimal-pad" />
      <Text style={s.label}>Paid by</Text>
      <PayChips value={way} onPick={setWay} />
      {badam && <><Text style={s.label}>For</Text><View style={[s.row, { flexWrap: 'wrap' }]}>{(['amul', 'badam'] as BizLine[]).map((k) => <Chip key={k} on={line === k} text={LINES[k].name} onPress={() => setLine(k)} />)}</View></>}
      <Btn icon="checkmark" title="Save payment" onPress={save} />
      <Text style={s.sub}>{way?.mode === 'Cash' ? 'This cash will be counted with you. Do not enter cash a rider took: the rider enters it and hands it over to you. ' : ''}A wrong entry is corrected by ops or admin.</Text>
    </Sheet>
  );
}
