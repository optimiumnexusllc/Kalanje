import { useState } from 'react';
import { Image, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Button, C, ErrorText, s, T } from '../components/ui';
import { BRAND, useBrand } from '../lib/brand';

export default function Login() {
  useBrand();
  const { login, verifyMfa } = useAuth();
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [mode, setMode] = useState<'login' | 'forgot' | 'reset'>('login');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true); setError(null);
    try {
      if (mfaToken) await verifyMfa(mfaToken, code);
      else if (mode === 'login') { const t = await login(identifier, password); if (t) { setMfaToken(t); setCode(''); } }
      else if (mode === 'forgot') { await api.post('/auth/forgot-password', { identifier }); setInfo('Code envoyé par SMS si le numéro est enregistré.'); setMode('reset'); }
      else { await api.post('/auth/reset-password', { identifier, code, newPassword: password }); setInfo('Mot de passe modifié, connectez-vous.'); setMode('login'); setPassword(''); }
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.brand }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled">
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 56 }}>
          <View style={{ width: 72, height: 72, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' }}>
            {BRAND.logo ? <Image source={{ uri: BRAND.logo }} accessibilityIgnoresInvertColors accessible accessibilityRole="image" accessibilityLabel={`Logo ${BRAND.schoolName ?? BRAND.productName}`} style={{ width: 52, height: 52 }} resizeMode="contain" /> : <Ionicons name="school" size={40} color={C.accent} />}
          </View>
          <Text style={{ color: C.onBrand, fontSize: 28, fontWeight: '700', marginTop: 12, textAlign: 'center', paddingHorizontal: 24 }}>{BRAND.schoolName ?? BRAND.productName}</Text>
          {!!BRAND.schoolName && <Text style={{ color: C.onBrand, opacity: 0.8, marginTop: 2 }}>{BRAND.productName}</Text>}
          <Text style={{ color: C.onBrand, opacity: 0.75, marginTop: 4, textAlign: 'center', paddingHorizontal: 32 }}>{BRAND.welcome}</Text>
        </View>
        <View style={{ backgroundColor: 'white', borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 24, gap: 14, paddingBottom: 40 }}>
          <T size={20} bold>{mode === 'login' ? 'Connexion parent' : 'Mot de passe oublié'}</T>
          {!!info && <Text accessibilityLiveRegion="polite" style={{ color: C.green }}>{info}</Text>}
          <ErrorText error={error} />
          <TextInput accessibilityLabel="Téléphone (ex. +223 76 00 00 00)" style={s.input} placeholder="Téléphone (ex. +223 76 00 00 00)" keyboardType="phone-pad" autoComplete="tel" value={identifier} onChangeText={setIdentifier} autoCapitalize="none" />
          {!!mfaToken && <TextInput accessibilityLabel="Code d’authentification" style={[s.input, { letterSpacing: 8, textAlign: 'center' }]} placeholder="Code d’authentification" keyboardType="number-pad" maxLength={6} value={code} onChangeText={setCode} autoComplete="one-time-code" />}
          {mode === 'reset' && <TextInput accessibilityLabel="Code à 6 chiffres" style={[s.input, { letterSpacing: 8, textAlign: 'center' }]} placeholder="Code à 6 chiffres" keyboardType="number-pad" maxLength={6} value={code} onChangeText={setCode} />}
          {mode !== 'forgot' && <TextInput accessibilityLabel={mode === 'reset' ? 'Nouveau mot de passe (10 caractères min.)' : 'Mot de passe'} style={s.input} placeholder={mode === 'reset' ? 'Nouveau mot de passe (10 caractères min.)' : 'Mot de passe'} secureTextEntry value={password} onChangeText={setPassword} />}
          <Button title={mode === 'login' ? 'Se connecter' : mode === 'forgot' ? 'Recevoir un code' : 'Valider'} icon={mode === 'login' ? 'log-in-outline' : undefined} onPress={submit} loading={busy} disabled={!identifier} />
          <Pressable accessibilityRole="button" hitSlop={10} style={{ minHeight: 32, justifyContent: 'center' }} onPress={() => { setMode(mode === 'login' ? 'forgot' : 'login'); setError(null); setInfo(''); }}><Text style={{ color: C.brand600, textAlign: 'center', fontWeight: '500' }}>{mode === 'login' ? 'Mot de passe oublié ?' : 'Retour'}</Text></Pressable>
          <T muted size={12} style={{ textAlign: 'center' }}>Vos identifiants vous sont remis par l’école de votre enfant.</T>
          {!!BRAND.supportPhone && <Pressable accessibilityRole="link" accessibilityLabel={`Appeler l’assistance au ${BRAND.supportPhone}`} hitSlop={10} onPress={() => Linking.openURL(`tel:${BRAND.supportPhone!.replace(/\s/g, '')}`)}><T muted size={12} style={{ textAlign: 'center' }}>Assistance : {BRAND.supportPhone}</T></Pressable>}
          {BRAND.showPoweredBy && BRAND.productName !== 'Kalanjɛ' && <T muted size={11} style={{ textAlign: 'center' }}>Propulsé par Kalanjɛ</T>}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
