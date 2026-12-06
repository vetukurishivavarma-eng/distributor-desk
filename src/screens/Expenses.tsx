import React, { useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn, Field, useData, Grid } from '../ui';
import { inr } from '../logic';

const clock = (t: number) => new Date(t).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
import DateBar from './DateBar';
import { Chip } from './Retailers';

const monthStart = (day: number) => { const t = new Date(day); return new Date(t.getFullYear(), t.getMonth(), 1).getTime(); };
const nextMonth = (m: number) => { const t = new Date(m); return new Date(t.getFullYear(), t.getMonth() + 1, 1).getTime(); };

/**
 * Expenses by type (client 6-Dec-2026): diesel, salary, rent, loading... each paid from cash or bank, on the working date.
 * The day's total feeds Close the day, the Day tally (realised profit; cash / bank expected) and Business as on date.
 */
export default function Expenses() {
  const [d] = useData(() => {
    const day = db.workDay(), m = monthStart(day);
    return { day, list: db.expensesOn(day), row: db.gcmmfRow(day), month: db.expensesByType(m, nextMonth(m)), m, others: db.otherExpenseNames() };
  });
  const [type, setType] = useState<string>('Diesel');
  const [amt, setAmt] = useState('');
  const [note, setNote] = useState('');
  const [other, setOther] = useState('');
  const isOther = type === 'Any other';
  const name = isOther ? other.trim() : type;
  const [from, setFrom] = useState<string>('Cash');
  const ops = db.isOps();
  const total = d.list.reduce((a, x) => a + x.amount, 0);
  const add = () => {
    if (isOther && !name) return Alert.alert('Name the expense', 'Type what the expense is, e.g. Tea, Stationery, Police, Bank charges.');
    try { db.addExpense(d.day, name, Number(amt.replace(/,/g, '')), note, from); setAmt(''); setNote(''); }
    catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  const del = (x: db.Expense) => Alert.alert('Delete this expense?', `${x.type} ${inr(x.amount)}${x.note ? ` · ${x.note}` : ''}`, [
    { text: 'Keep', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => { try { db.deleteExpense(x.id); } catch (e: any) { Alert.alert('Not deleted', e.message); } } },
  ]);
  const mName = new Date(d.m).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        <DateBar />
        <Grid>
        {ops && (
          <View style={[s.card, { gap: 8 }]}>
            <Text style={s.h2}>Add an expense</Text>
            <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}>
              {db.EXPENSE_TYPES.map((t) => <Chip key={t} on={type === t} text={t} onPress={() => setType(t)} />)}
            </View>
            {isOther && <>
              <Field label="Expense name" value={other} onChangeText={setOther} placeholder="e.g. Tea, Stationery, Bank charges" />
              {d.others.length > 0 && <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}>
                {d.others.map((t) => <Chip key={t} on={other === t} text={t} onPress={() => setOther(t)} />)}
              </View>}
            </>}
            <View style={s.row}>
              <View style={{ flex: 1 }}><Field label="Amount (₹)" value={amt} onChangeText={(v) => setAmt(v.replace(/[^0-9.,]/g, ''))} keyboardType="decimal-pad" placeholder="0" /></View>
              <View style={{ flex: 1.4 }}><Field label="Note" value={note} onChangeText={setNote} placeholder={type === 'Salary' ? 'whose salary' : type === 'Diesel' ? 'which van' : 'what for'} /></View>
            </View>
            <View style={[s.row, { gap: 8 }]}>
              <Text style={s.label}>Paid from</Text>
              {db.PAID_FROM.map((t) => <Chip key={t} on={from === t} text={t} onPress={() => setFrom(t)} />)}
            </View>
            <Btn icon="add-circle" title={`Add ${name || 'expense'}${amt ? ` ${inr(Number(amt.replace(/,/g, '')) || 0)}` : ''}`} disabled={!amt.trim()} onPress={add} />
          </View>
        )}

        <View style={[s.card, { gap: 6 }]}>
          <View style={[s.row, { justifyContent: 'space-between' }]}>
            <Text style={s.h2}>This day</Text>
            <Text style={[s.t, s.num, { fontWeight: '800' }]}>{inr(total)}</Text>
          </View>
          {!d.list.length && <Text style={s.sub}>{d.row?.expenses != null ? `Typed as one total before: ${inr(d.row.expenses)}${d.row.exp_note ? ` (${d.row.exp_note})` : ''}. Adding entries here replaces it.` : 'No expenses yet on this day.'}</Text>}
          {d.list.map((x) => (
            <Pressable key={x.id} onLongPress={ops ? () => del(x) : undefined} style={[s.row, { paddingVertical: 6, borderTopWidth: 1, borderColor: C.line }]}>
              <View style={{ flex: 1 }}>
                <Text style={[s.t, { fontWeight: '700' }]}>{x.type}{x.note ? <Text style={s.sub}>  {x.note}</Text> : null}</Text>
                <Text style={s.sub}>{x.paid_from} · {clock(x.at)}{x.by_name ? ` · ${x.by_name}` : ''}</Text>
              </View>
              <Text style={[s.t, s.num, { fontWeight: '700' }]}>{inr(x.amount)}</Text>
            </Pressable>
          ))}
          {d.list.length > 0 && ops && <Text style={s.sub}>Long-press an expense to delete it.</Text>}
        </View>

        <View style={[s.card, { gap: 6 }]}>
          <View style={[s.row, { justifyContent: 'space-between' }]}>
            <Text style={s.h2}>{mName} by type</Text>
            <Text style={[s.t, s.num, { fontWeight: '800' }]}>{inr(d.month.total)}</Text>
          </View>
          {!d.month.list.length && <Text style={s.sub}>Nothing this month yet.</Text>}
          {d.month.list.map((r) => (
            <View key={r.type} style={[s.row, { justifyContent: 'space-between', paddingVertical: 3 }]}>
              <Text style={[s.t, { flex: 1 }]}>{r.type} <Text style={s.sub}>· {r.n} {r.n === 1 ? 'entry' : 'entries'}</Text></Text>
              <Text style={[s.t, s.num, { fontWeight: '700' }]}>{inr(r.t)}</Text>
              <Text style={[s.sub, s.num, { width: 48, textAlign: 'right' }]}>{d.month.total ? Math.round((r.t / d.month.total) * 100) : 0}%</Text>
            </View>
          ))}
        </View>
        </Grid>
      </ScrollView>
    </SafeAreaView>
  );
}
