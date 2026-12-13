import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { cachedGet, openFile } from '../../lib/api';
import { useChildren } from '../../lib/children';
import { fmtDate } from '../../lib/format';
import type { Attachment, Homework, Resource } from '../../lib/types';
import { Badge, C, Card, Empty, Loader, Screen, Segmented, T } from '../../components/ui';
import { useBrand } from '../../lib/brand';

export function Files({ items }: { items: Attachment[] }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
      {items.map((f) => (
        <Pressable key={f.id} accessibilityRole="link" accessibilityLabel={`Ouvrir la pièce jointe ${f.filename}`} onPress={() => openFile(`/files/${f.id}`, f.filename).catch(() => undefined)} style={{ flexDirection: 'row', gap: 4, alignItems: 'center', backgroundColor: C.brand50, paddingHorizontal: 8, paddingVertical: 5, borderRadius: 6 }}>
          <Ionicons name="attach" size={14} color={C.brand600} /><T size={12} style={{ color: C.brand600 }} numberOfLines={1}>{f.filename}</T>
        </Pressable>
      ))}
    </View>
  );
}

export default function Devoirs() {
  useBrand();
  const { current } = useChildren();
  const [tab, setTab] = useState<'week' | 'all' | 'res'>('week');
  const hw = useQuery({ queryKey: ['homework', current?.id, tab], queryFn: () => cachedGet<Homework[]>(`/parent/children/${current!.id}/homework?range=${tab === 'week' ? 'week' : 'all'}`), enabled: !!current && tab !== 'res' });
  const res = useQuery({ queryKey: ['resources', current?.id], queryFn: () => cachedGet<Resource[]>(`/parent/children/${current!.id}/resources`), enabled: !!current && tab === 'res' });
  const days = new Map<string, Homework[]>();
  hw.data?.forEach((h) => days.set(h.dueDate, [...(days.get(h.dueDate) ?? []), h]));
  const today = new Date().toISOString().slice(0, 10);
  const KIND = { EXERCICE: ['Exercice', 'blue'], CORRIGE: ['Corrigé', 'green'], COURS: ['Cours', 'violet'] } as const;
  return (
    <Screen onRefresh={() => (tab === 'res' ? res.refetch() : hw.refetch())} refreshing={hw.isRefetching || res.isRefetching}>
      <Segmented value={tab} onChange={setTab} items={[{ value: 'week', label: '7 jours' }, { value: 'all', label: 'Historique' }, { value: 'res', label: 'Exercices' }]} />
      {tab !== 'res' ? (hw.isLoading ? <Loader /> : !days.size ? <Empty text="Aucun devoir pour le moment." /> : [...days.entries()].map(([d, items]) => (
        <View key={d} style={{ gap: 8 }}>
          <T bold style={{ color: d === today ? C.red : C.text, marginTop: 6 }}>{fmtDate(d, { weekday: 'long', day: 'numeric', month: 'long' })}{d === today ? ' — aujourd’hui' : ''}</T>
          {items.map((h) => (
            <Card key={h.id} style={{ flexDirection: 'row', gap: 10 }}>
              <View style={{ width: 4, borderRadius: 2, backgroundColor: h.color }} />
              <View style={{ flex: 1 }}>
                <T size={11} bold style={{ color: h.color, textTransform: 'uppercase' }}>{h.subjectName}</T>
                <T bold>{h.title}</T>
                {h.description && <T muted style={{ marginTop: 2 }}>{h.description}</T>}
                <Files items={h.attachments} />
              </View>
            </Card>
          ))}
        </View>
      ))) : (res.isLoading ? <Loader /> : !res.data?.length ? <Empty text="Aucun document publié." icon="document-outline" /> : res.data.map((r) => (
        <Card key={r.id}>
          <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}><Badge tone={KIND[r.kind][1]}>{KIND[r.kind][0]}</Badge><T size={12} bold style={{ color: r.color }}>{r.subjectName}</T></View>
          <T bold style={{ marginTop: 4 }}>{r.title}</T>
          {r.description && <T muted>{r.description}</T>}
          <Files items={r.attachments} />
        </Card>
      )))}
    </Screen>
  );
}
