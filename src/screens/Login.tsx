import React, { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Btn, Field, C, s } from '../ui';
import { needsSetup, signIn } from '../cloud';

/** First ever person to open the app (no accounts on the server yet) creates the admin; everyone else logs in. */
export default function Login() {
  const [setup, setSetup] = useState<boolean | null>(null);
  const [name, setName] = useState('');
  const [user, setUser] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const check = () => { setErr(''); needsSetup().then(setSetup).catch((e) => setErr(e.message)); };
  useEffect(check, []);

  const go = async () => {
    setErr('');
    if (setup && pw !== pw2) return setErr('The two passwords do not match.');
    setBusy(true);
    try { await signIn(!!setup, user, pw, name); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  return (
    <SafeAreaView style={s.screen}>
      <ScrollView contentContainerStyle={[s.pad, { paddingTop: 60 }]} keyboardShouldPersistTaps="handled">
        <Text style={s.h1}>Distributor Desk</Text>
        {setup === null && !err ? <Text style={s.sub}>Connecting to the server (it may take up to a minute to wake up)...</Text> : null}
        {setup !== null && (
          <View style={[s.card, { gap: 10 }]}>
            <Text style={s.h2}>{setup ? 'Create the admin account' : 'Log in'}</Text>
            {setup ? <Text style={s.sub}>Nobody has an account yet. You are creating the first one: the admin. Later you add ops and delivery logins from More.</Text> : null}
            {setup ? <Field label="Your name" value={name} onChangeText={setName} /> : null}
            <Field label="Username" value={user} onChangeText={setUser} autoCapitalize="none" autoCorrect={false} />
            <Field label="Password" value={pw} onChangeText={setPw} autoCapitalize="none" secureTextEntry />
            {setup ? <Field label="Repeat password" value={pw2} onChangeText={setPw2} autoCapitalize="none" secureTextEntry /> : null}
            <Btn icon="log-in-outline" title={setup ? 'Create admin & start' : 'Log in'} busy={busy} onPress={go} />
          </View>
        )}
        {err ? <Text style={{ color: C.red, fontWeight: '600' }}>{err}</Text> : null}
        {setup === null && err ? <Btn kind="ghost" icon="refresh" title="Try again" onPress={check} /> : null}
      </ScrollView>
    </SafeAreaView>
  );
}
