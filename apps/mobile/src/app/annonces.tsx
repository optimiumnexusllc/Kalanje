import { useEffect } from 'react';
import { View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, cachedGet } from '../lib/api';
import { fmtDate } from '../lib/format';
import type { Announcement } from '../lib/types';
import { Badge, C, Card, Empty, Loader, Screen, T } from '../components/ui';
import { useBrand } from '../lib/brand';

export default function Annonces() {
  useBrand();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['announcements'], queryFn: () => cachedGet<Announcement[]>('/announcements') });
  useEffect(() => {
    const unread = q.data?.filter((a) => !a.isRead) ?? [];
    if (unread.length) Promise.all(unread.map((a) => api.post(`/announcements/${a.id}/read`))).then(() => qc.invalidateQueries({ queryKey: ['dashboard'] })).catch(() => undefined);
  }, [q.data, qc]);
  return (
    <Screen switcher={false} onRefresh={() => q.refetch()} refreshing={q.isRefetching}>
      {q.isLoading ? <Loader /> : !q.data?.length ? <Empty text="Aucune annonce." icon="megaphone-outline" /> : q.data.map((a) => (
        <Card key={a.id} style={a.pinned ? { borderColor: C.warnBorder, backgroundColor: C.warnBg } : undefined}>
          <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
            {a.pinned && <Badge tone="amber">Épinglée</Badge>}{!a.isRead && <Badge tone="blue">Nouveau</Badge>}
            <T muted size={12}>{fmtDate(a.publishedAt, { day: 'numeric', month: 'long', year: 'numeric' })}</T>
          </View>
          <T size={17} bold style={{ marginTop: 6 }}>{a.title}</T>
          <T style={{ marginTop: 4, lineHeight: 21, color: C.text }}>{a.body}</T>
        </Card>
      ))}
    </Screen>
  );
}
