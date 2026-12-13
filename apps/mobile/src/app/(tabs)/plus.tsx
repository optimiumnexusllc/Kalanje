import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { C, Card, Screen, T } from '../../components/ui';
import { useBrand } from '../../lib/brand';

const ITEMS = [
  { href: '/absences', icon: 'time-outline', label: 'Absences et retards', hint: 'Consulter et justifier' },
  { href: '/frais', icon: 'card-outline', label: 'Frais de scolarité', hint: 'Échéancier, paiements, reçus' },
  { href: '/messages', icon: 'chatbubbles-outline', label: 'Messagerie', hint: 'Écrire aux enseignants' },
  { href: '/annonces', icon: 'megaphone-outline', label: 'Annonces', hint: 'Informations des écoles' },
  { href: '/notifications', icon: 'notifications-outline', label: 'Notifications', hint: 'Historique des alertes' },
  { href: '/profil', icon: 'person-circle-outline', label: 'Mon compte', hint: 'Préférences, mot de passe' },
] as const;

export default function Plus() {
  useBrand();
  const { user, logout } = useAuth();
  const conv = useQuery({ queryKey: ['conversations'], queryFn: () => api.get<{ unread: number }[]>('/conversations') });
  const unread = conv.data?.reduce((s, c) => s + c.unread, 0) ?? 0;
  return (
    <Screen switcher={false}>
      <T muted>Connecté en tant que {user?.firstName} {user?.lastName}</T>
      <Card style={{ padding: 0 }}>
        {ITEMS.map((i, idx) => (
          <Pressable key={i.href} onPress={() => router.push(i.href)} accessibilityRole="link" style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderTopWidth: idx ? 1 : 0, borderColor: C.border }}>
            <View style={{ width: 38, height: 38, borderRadius: 10, backgroundColor: C.brand50, alignItems: 'center', justifyContent: 'center' }}><Ionicons name={i.icon} size={20} color={C.brand600} /></View>
            <View style={{ flex: 1 }}><T bold>{i.label}</T><T muted size={12}>{i.hint}</T></View>
            {i.href === '/messages' && unread > 0 && <View style={{ backgroundColor: C.brand600, borderRadius: 10, paddingHorizontal: 7 }}><T size={12} bold style={{ color: 'white' }}>{unread}</T></View>}
            <Ionicons name="chevron-forward" size={18} color={C.faint} />
          </Pressable>
        ))}
      </Card>
      <Pressable onPress={logout} accessibilityRole="button" style={{ flexDirection: 'row', justifyContent: 'center', gap: 6, padding: 14 }}>
        <Ionicons name="log-out-outline" size={18} color={C.red} /><T bold style={{ color: C.red }}>Se déconnecter</T>
      </Pressable>
    </Screen>
  );
}
