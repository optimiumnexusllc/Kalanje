import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { cachedGet } from '../../lib/api';
import { fmtDate } from '../../lib/format';
import type { Conversation } from '../../lib/types';
import { Button, C, Card, Empty, Loader, Screen, T } from '../../components/ui';
import { useBrand } from '../../lib/brand';

export default function Messages() {
  useBrand();
  const q = useQuery({ queryKey: ['conversations'], queryFn: () => cachedGet<Conversation[]>('/conversations'), refetchInterval: 30_000 });
  return (
    <Screen switcher={false} onRefresh={() => q.refetch()} refreshing={q.isRefetching}>
      <Button title="Nouveau message" icon="create-outline" onPress={() => router.push('/messages/new')} />
      {q.isLoading ? <Loader /> : !q.data?.length ? <Empty text="Écrivez aux enseignants ou à l’administration de l’école de vos enfants." icon="chatbubbles-outline" /> : q.data.map((c) => (
        <Card key={c.id} onPress={() => router.push(`/messages/${c.id}`)} style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
          <View style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: C.brand50, alignItems: 'center', justifyContent: 'center' }}><T bold style={{ color: C.brand600 }}>{c.staffName?.[0]}</T></View>
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><T bold={c.unread > 0} numberOfLines={1}>{c.staffName}</T><T muted size={11}>{fmtDate(c.lastMessageAt, { day: 'numeric', month: 'short' })}</T></View>
            <T muted size={12} numberOfLines={1}>{c.subject} · {c.studentName}</T>
            <T size={13} numberOfLines={1}>{c.lastMessage}</T>
          </View>
          {c.unread > 0 && <View accessibilityLabel={`${c.unread} non lu${c.unread > 1 ? 's' : ''}`} style={{ backgroundColor: C.brand600, borderRadius: 10, paddingHorizontal: 7 }}><T size={12} bold style={{ color: 'white' }}>{c.unread}</T></View>}
        </Card>
      ))}
    </Screen>
  );
}
