import { useState } from 'react';
import { Switch, View } from 'react-native';
import { useMutation } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useChildren } from '../lib/children';
import { REL_LABEL } from '../lib/format';
import { Avatar, Button, C, Card, Screen, Section, T } from '../components/ui';
import { PasswordForm } from './change-password';
import { BRAND, useBrand } from '../lib/brand';

export default function Profil() {
  useBrand();
  const { user, logout } = useAuth();
  const { children } = useChildren();
  const [prefs, setPrefs] = useState(user?.notifyPrefs ?? { push: true, sms: true, email: true });
  const [saved, setSaved] = useState(false);
  const save = useMutation({ mutationFn: (p: typeof prefs) => api.patch('/auth/me/preferences', { notifyPrefs: p }) });
  const toggle = (k: keyof typeof prefs) => { const p = { ...prefs, [k]: !prefs[k] }; setPrefs(p); save.mutate(p); };
  return (
    <Screen switcher={false}>
      <Card>
        <T size={18} bold>{user?.firstName} {user?.lastName}</T>
        <T muted>{user?.phone}{user?.email ? ` · ${user.email}` : ''}</T>
        <View style={{ gap: 8, marginTop: 12 }}>
          {children.map((c, i) => (
            <View key={c.id} style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
              <Avatar name={c.firstName} index={i} />
              <View style={{ flex: 1 }}><T bold>{c.firstName} <T muted>· {REL_LABEL[c.relationship]}</T></T><T muted size={12} numberOfLines={1}>{c.className} · {c.school.name}</T></View>
            </View>
          ))}
        </View>
      </Card>
      <Section>Recevoir les alertes</Section>
      <Card style={{ gap: 6 }}>
        {([['push', 'Notifications sur le téléphone'], ['sms', 'SMS (absences, notes, urgences)'], ['email', 'E-mail']] as const).map(([k, l]) => (
          <View key={k} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <T>{l}</T><Switch value={prefs[k]} onValueChange={() => toggle(k)} trackColor={{ true: C.brand600 }} />
          </View>
        ))}
      </Card>
      <Section>Mot de passe</Section>
      <Card style={{ gap: 10 }}>
        {saved && <T style={{ color: C.green }} >Mot de passe modifié.</T>}
        <PasswordForm onDone={() => setSaved(true)} />
      </Card>
      <Button title="Se déconnecter" variant="danger" icon="log-out-outline" onPress={logout} />
      <T muted size={11} style={{ textAlign: 'center' }}>{BRAND.productName} 1.0.0</T>
    </Screen>
  );
}
