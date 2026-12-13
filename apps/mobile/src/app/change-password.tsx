import { useState } from 'react';
import { ScrollView, TextInput } from 'react-native';
import { api, getSession, setSession } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Button, C, ErrorText, s, T } from '../components/ui';
import { BRAND, useBrand } from '../lib/brand';

export function PasswordForm({ forced, onDone }: { forced?: boolean; onDone?: () => void }) {
  const { refreshUser } = useAuth();
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setError(null);
    if (next !== confirm) return setError(new Error('Les deux mots de passe ne correspondent pas'));
    setBusy(true);
    try {
      const r = await api.post<{ accessToken: string; refreshToken: string }>('/auth/change-password', { currentPassword: cur, newPassword: next });
      const ss = getSession(); if (ss) await setSession({ ...ss, ...r });
      await refreshUser();
      setCur(''); setNext(''); setConfirm(''); onDone?.();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <>
      <ErrorText error={error} />
      <TextInput accessibilityLabel={forced ? 'Mot de passe provisoire' : 'Mot de passe actuel'} style={s.input} placeholder={forced ? 'Mot de passe provisoire' : 'Mot de passe actuel'} secureTextEntry value={cur} onChangeText={setCur} />
      <TextInput accessibilityLabel="Nouveau mot de passe (10 caractères, lettres et chiffres)" style={s.input} placeholder="Nouveau mot de passe (10 caractères, lettres et chiffres)" secureTextEntry value={next} onChangeText={setNext} />
      <TextInput accessibilityLabel="Confirmez le mot de passe" style={s.input} placeholder="Confirmez le mot de passe" secureTextEntry value={confirm} onChangeText={setConfirm} />
      <Button title="Enregistrer" onPress={submit} loading={busy} disabled={next.length < 10} />
    </>
  );
}

export default function ChangePassword() {
  useBrand();
  const { logout } = useAuth();
  return (
    <ScrollView style={{ backgroundColor: C.bg }} contentContainerStyle={{ padding: 20, gap: 14 }}>
      <T size={20} bold>Bienvenue sur {BRAND.productName} !</T>
      <T muted>Le mot de passe reçu de l’école est provisoire. Choisissez-en un nouveau, facile à retenir pour vous.</T>
      <PasswordForm forced />
      <Button title="Se déconnecter" variant="secondary" onPress={logout} />
    </ScrollView>
  );
}
