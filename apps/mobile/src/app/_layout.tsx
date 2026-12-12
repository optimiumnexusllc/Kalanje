import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Stack, router, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as Notifications from 'expo-notifications';
import { AuthProvider, useAuth } from '../lib/auth';
import { ChildrenProvider, useChildren } from '../lib/children';
import { registerForPush } from '../lib/push';
import { C, Loader } from '../components/ui';
import { loadTheme, refreshTheme } from '../lib/brand';

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000, retry: 1 } } });
const LINKS: Record<string, string> = { GRADE: '/notes', HOMEWORK: '/devoirs', RESOURCE: '/devoirs', ATTENDANCE: '/absences', ANNOUNCEMENT: '/annonces', MESSAGE: '/messages', PAYMENT: '/frais' };

function Gate() {
  const { user, ready } = useAuth();
  const { select, children } = useChildren();
  const segments = useSegments();
  const [themed, setThemed] = useState(false);
  useEffect(() => { loadTheme().finally(() => setThemed(true)); }, []);
  // Marque : actualisée en arrière-plan dès que l'on connaît les établissements des enfants
  const schoolKey = children.map((c) => c.school.id).sort().join(',');
  useEffect(() => { if (themed) refreshTheme(schoolKey ? schoolKey.split(',') : []); }, [themed, schoolKey]);
  useEffect(() => {
    if (!ready) return;
    const onAuth = segments[0] === 'login';
    if (!user && !onAuth) router.replace('/login');
    else if (user?.mustChangePassword && segments[0] !== 'change-password') router.replace('/change-password');
    else if (user && !user.mustChangePassword && (onAuth || segments[0] === 'change-password')) router.replace('/');
  }, [user, ready, segments]);
  // Notifications push : enregistrement du jeton et ouverture de l'écran concerné au toucher
  useEffect(() => {
    if (!user || user.mustChangePassword) return;
    registerForPush().catch(() => undefined);
    const sub = Notifications.addNotificationResponseReceivedListener((r) => {
      const d = r.notification.request.content.data as { type?: string; studentId?: string };
      if (d.studentId) select(d.studentId);
      queryClient.invalidateQueries();
      if (d.type && LINKS[d.type]) router.push(LINKS[d.type] as never);
    });
    return () => sub.remove();
  }, [user]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ready || !themed) return <View style={{ flex: 1, justifyContent: 'center' }}><Loader /></View>;
  return (
    <>
    <StatusBar style={C.onBrand === '#ffffff' ? 'light' : 'dark'} />
    <Stack screenOptions={{ headerStyle: { backgroundColor: C.brand }, headerTintColor: C.onBrand, headerTitleStyle: { fontWeight: '600' }, headerBackTitle: 'Retour' }}>
      <Stack.Screen name="login" options={{ headerShown: false }} />
      <Stack.Screen name="change-password" options={{ title: 'Nouveau mot de passe', headerBackVisible: false }} />
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="absences" options={{ title: 'Absences et retards' }} />
      <Stack.Screen name="frais" options={{ title: 'Frais de scolarité' }} />
      <Stack.Screen name="annonces" options={{ title: 'Annonces' }} />
      <Stack.Screen name="notifications" options={{ title: 'Notifications' }} />
      <Stack.Screen name="profil" options={{ title: 'Mon compte' }} />
      <Stack.Screen name="messages/index" options={{ title: 'Messagerie' }} />
      <Stack.Screen name="messages/[id]" options={{ title: 'Conversation' }} />
      <Stack.Screen name="messages/new" options={{ title: 'Nouveau message', presentation: 'modal' }} />
    </Stack>
    </>
  );
}

export default function RootLayout() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ChildrenProvider>
          <Gate />
        </ChildrenProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
