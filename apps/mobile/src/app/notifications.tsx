import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useChildren } from '../lib/children';
import { fmtDateTime } from '../lib/format';
import type { Notification } from '../lib/types';
import { C, Card, Empty, ListScreen, Loader, T } from '../components/ui';
import { useBrand } from '../lib/brand';

const ICON: Record<string, string> = { GRADE: '📝', HOMEWORK: '📚', RESOURCE: '📄', ATTENDANCE: '⏰', ANNOUNCEMENT: '📢', MESSAGE: '💬', PAYMENT: '💳' };
const LINK: Record<string, string> = { GRADE: '/notes', HOMEWORK: '/devoirs', RESOURCE: '/devoirs', ATTENDANCE: '/absences', ANNOUNCEMENT: '/annonces', MESSAGE: '/messages', PAYMENT: '/frais' };

export default function Notifications() {
  useBrand();
  const qc = useQueryClient();
  const { children, select } = useChildren();
  const q = useQuery({ queryKey: ['notifications'], queryFn: () => api.get<{ unread: number; items: Notification[] }>('/notifications') });
  const readAll = useMutation({ mutationFn: () => api.post('/notifications/read-all'), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
  const open = async (n: Notification) => {
    if (!n.readAt) await api.post(`/notifications/${n.id}/read`).catch(() => undefined);
    qc.invalidateQueries({ queryKey: ['notifications'] });
    if (n.studentId) select(n.studentId);
    if (LINK[n.type]) router.push(LINK[n.type] as never);
  };
  const renderItem = (n: Notification) => {
    const child = children.find((c) => c.id === n.studentId);
    return (
      <Card onPress={() => open(n)} style={{ flexDirection: 'row', gap: 10, ...(n.readAt ? {} : { backgroundColor: C.brand50, borderColor: C.highlightBorder }) }}>
        <T size={20}>{ICON[n.type] ?? '🔔'}</T>
        <View style={{ flex: 1 }}>
          <T bold={!n.readAt}>{n.title}</T>
          <T muted>{n.body}</T>
          <T size={11} style={{ color: C.muted, marginTop: 2 }}>{fmtDateTime(n.createdAt)}{child ? ` · ${child.firstName}` : ''}</T>
        </View>
      </Card>
    );
  };
  return (
    <ListScreen switcher={false} onRefresh={() => q.refetch()} refreshing={q.isRefetching}
      data={q.data?.items ?? []} keyExtractor={(n) => n.id} renderItem={renderItem}
      header={q.data?.unread ? <Pressable accessibilityRole="button" hitSlop={10} style={{ minHeight: 32, justifyContent: 'center' }} onPress={() => readAll.mutate()}><T bold style={{ color: C.brand600, textAlign: 'right' }}>Tout marquer comme lu</T></Pressable> : null}
      empty={q.isLoading ? <Loader /> : <Empty text="Aucune notification." icon="notifications-outline" />} />
  );
}
