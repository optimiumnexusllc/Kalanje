import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { cachedGet } from '../../lib/api';
import { useChildren } from '../../lib/children';
import { DAYS } from '../../lib/format';
import type { Slot } from '../../lib/types';
import { C, Card, Empty, Loader, Screen, T } from '../../components/ui';
import { useBrand } from '../../lib/brand';

export default function Horaires() {
  useBrand();
  const { current } = useChildren();
  const dow = new Date().getDay();
  const [day, setDay] = useState(dow >= 1 && dow <= 6 ? dow : 1);
  const q = useQuery({ queryKey: ['timetable', current?.id], queryFn: () => cachedGet<Slot[]>(`/parent/children/${current!.id}/timetable`), enabled: !!current });
  const slots = q.data?.filter((s) => s.dayOfWeek === day) ?? [];
  return (
    <Screen onRefresh={() => q.refetch()} refreshing={q.isRefetching}>
      <View style={{ flexDirection: 'row', gap: 4 }}>
        {[1, 2, 3, 4, 5, 6].map((d) => (
          <Pressable key={d} onPress={() => setDay(d)} accessibilityRole="tab" accessibilityState={{ selected: day === d }} style={{ flex: 1, paddingVertical: 9, borderRadius: 10, alignItems: 'center', backgroundColor: day === d ? C.brand600 : d === dow ? C.brand50 : 'white', borderWidth: 1, borderColor: day === d ? C.brand600 : C.border }}>
            <Text style={{ fontSize: 12, fontWeight: '700', color: day === d ? 'white' : C.text }}>{DAYS[d].slice(0, 3)}</Text>
          </Pressable>
        ))}
      </View>
      <T bold size={16}>{DAYS[day]}{day === dow ? ' — aujourd’hui' : ''}</T>
      {q.isLoading ? <Loader /> : !slots.length ? <Empty text="Pas de cours ce jour." icon="sunny-outline" /> : slots.map((s) => (
        <Card key={s.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ width: 56, alignItems: 'center' }}><T bold>{s.startTime}</T><T muted size={12}>{s.endTime}</T></View>
          <View style={{ width: 4, height: 40, borderRadius: 2, backgroundColor: s.color }} />
          <View style={{ flex: 1 }}><T bold>{s.subjectName}</T><T muted size={12}>{[s.teacherName, s.room].filter(Boolean).join(' · ')}</T></View>
        </Card>
      ))}
    </Screen>
  );
}
