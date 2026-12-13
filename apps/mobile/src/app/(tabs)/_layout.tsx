import { Pressable, View, type ColorValue } from 'react-native';
import { Tabs, router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useChildren } from '../../lib/children';
import { C } from '../../components/ui';
import { BRAND, useBrand } from '../../lib/brand';

function HeaderActions() {
  useBrand();
  const n = useQuery({ queryKey: ['notifications'], queryFn: () => api.get<{ unread: number }>('/notifications'), refetchInterval: 60_000 });
  return (
    <View style={{ flexDirection: 'row', gap: 16, marginRight: 14 }}>
      <Pressable onPress={() => router.push('/annonces')} accessibilityRole="button" accessibilityLabel="Annonces" hitSlop={10}><Ionicons name="megaphone-outline" size={22} color={C.onBrand} /></Pressable>
      <Pressable onPress={() => router.push('/notifications')} accessibilityRole="button" accessibilityLabel={n.data?.unread ? `Notifications, ${n.data.unread} non lues` : 'Notifications'} hitSlop={10}>
        <Ionicons name="notifications-outline" size={22} color={C.onBrand} />
        {!!n.data?.unread && <View style={{ position: 'absolute', right: -3, top: -2, width: 10, height: 10, borderRadius: 5, backgroundColor: C.accent }} />}
      </Pressable>
    </View>
  );
}

export default function TabsLayout() {
  useBrand();
  const mod = useChildren().current?.school.modules ?? {};
  const off = (m: string) => (mod[m] === false ? { href: null } : {});
  const conv = useQuery({ queryKey: ['conversations'], queryFn: () => api.get<{ unread: number }[]>('/conversations'), refetchInterval: 60_000 });
  const unread = conv.data?.reduce((s, c) => s + c.unread, 0) ?? 0;
  const icon = (name: keyof typeof Ionicons.glyphMap) => ({ color, size }: { color: ColorValue; size: number }) => <Ionicons name={name} size={size} color={color as string} />;
  return (
    <Tabs screenOptions={{
      headerStyle: { backgroundColor: C.brand }, headerTintColor: C.onBrand, headerTitleStyle: { fontWeight: '600' }, headerRight: () => <HeaderActions />,
      tabBarActiveTintColor: C.brand600, tabBarInactiveTintColor: C.muted, tabBarLabelStyle: { fontSize: 11 },
    }}>
      <Tabs.Screen name="index" options={{ title: 'Accueil', headerTitle: BRAND.shortName, tabBarIcon: icon('home-outline') }} />
      <Tabs.Screen name="notes" options={{ title: 'Notes', headerTitle: 'Résultats', tabBarIcon: icon('school-outline'), ...off('grades') }} />
      <Tabs.Screen name="devoirs" options={{ title: 'Devoirs', tabBarIcon: icon('book-outline'), ...off('homework') }} />
      <Tabs.Screen name="horaires" options={{ title: 'Horaires', headerTitle: 'Emploi du temps', tabBarIcon: icon('calendar-outline'), ...off('timetable') }} />
      <Tabs.Screen name="plus" options={{ title: 'Plus', headerTitle: 'Plus', tabBarIcon: icon('grid-outline'), tabBarBadge: unread || undefined }} />
    </Tabs>
  );
}
