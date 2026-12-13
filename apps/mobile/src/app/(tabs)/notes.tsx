import { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { cachedGet, openFile } from '../../lib/api';
import { useChildren } from '../../lib/children';
import { fmtDate, fmtNum, gradeColor, TYPE_LABEL } from '../../lib/format';
import type { ChildDetail, Grades } from '../../lib/types';
import { Button, C, Card, Empty, ErrorText, Loader, Screen, T } from '../../components/ui';
import { useBrand } from '../../lib/brand';

export default function Notes() {
  useBrand();
  const { current } = useChildren();
  const detail = useQuery({ queryKey: ['child', current?.id], queryFn: () => cachedGet<ChildDetail>(`/parent/children/${current!.id}`), enabled: !!current });
  const [periodId, setPeriodId] = useState('');
  useEffect(() => setPeriodId(''), [current?.id]);
  const pid = periodId || detail.data?.currentPeriodId || '';
  const q = useQuery({ queryKey: ['grades', current?.id, pid], queryFn: () => cachedGet<Grades | null>(`/parent/children/${current!.id}/grades?periodId=${pid}`), enabled: !!current && !!pid });
  const [open, setOpen] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [dl, setDl] = useState(false);
  const periods = detail.data?.years.flatMap((y) => y.periods.map((p) => ({ ...p, label: `${p.name.replace('Trimestre', 'T')} ${y.label}` }))) ?? [];
  const g = q.data;
  return (
    <Screen onRefresh={() => q.refetch()} refreshing={q.isRefetching}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
        {periods.map((p) => (
          <Pressable key={p.id} onPress={() => setPeriodId(p.id)} accessibilityRole="tab" accessibilityState={{ selected: p.id === pid }} style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: p.id === pid ? C.brand600 : 'white', borderWidth: 1, borderColor: p.id === pid ? C.brand600 : C.border }}>
            <Text style={{ color: p.id === pid ? 'white' : C.text, fontSize: 13, fontWeight: '600' }}>{p.label}</Text>
          </Pressable>
        ))}
      </ScrollView>
      <ErrorText error={err ?? q.error} />
      {q.isLoading || detail.isLoading ? <Loader /> : !g ? <Empty text="Aucune note publiée pour cette période." icon="document-text-outline" /> : (
        <>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {[[fmtNum(g.generalAverage), `Moyenne /${g.scale}`, gradeColor(g.generalAverage, g.scale)], [g.rank ? `${g.rank}/${g.studentCount}` : '—', 'Rang', C.text], [fmtNum(g.classAverage), 'Moy. classe', C.muted]].map(([v, l, c]) => (
              <Card key={l} style={{ flex: 1, alignItems: 'center' }}><T size={24} bold style={{ color: c }}>{v}</T><T muted size={11}>{l}</T></Card>
            ))}
          </View>
          {g.generalComment && <Card style={{ borderLeftWidth: 4, borderLeftColor: C.brand600 }}><T muted size={11} bold>APPRÉCIATION</T><T style={{ fontStyle: 'italic', marginTop: 2 }}>« {g.generalComment} »</T></Card>}
          <Button title="Télécharger le bulletin (PDF)" icon="download-outline" variant="secondary" loading={dl}
            onPress={async () => { setDl(true); setErr(null); try { await openFile(`/students/${current!.id}/report-card.pdf?periodId=${pid}`, `bulletin-${current!.firstName}.pdf`); } catch (e) { setErr(e); } finally { setDl(false); } }} />
          {g.subjects.map((s) => {
            const isOpen = open === s.classSubjectId;
            return (
              <Card key={s.classSubjectId} style={{ padding: 0 }}>
                <Pressable onPress={() => setOpen(isOpen ? null : s.classSubjectId)} accessibilityRole="button" accessibilityState={{ expanded: isOpen }} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14 }}>
                  <View style={{ width: 5, height: 38, borderRadius: 3, backgroundColor: s.color }} />
                  <View style={{ flex: 1 }}>
                    <T bold numberOfLines={1}>{s.subjectName}</T>
                    {s.subjectNameAr && <T muted size={13} style={{ writingDirection: 'rtl' }}>{s.subjectNameAr}</T>}
                    <View style={{ height: 5, backgroundColor: '#f1f5f9', borderRadius: 3, marginTop: 6 }}><View style={{ height: 5, borderRadius: 3, width: `${((s.average ?? 0) / g.scale) * 100}%`, backgroundColor: s.color }} /></View>
                    <T muted size={11} style={{ marginTop: 3 }}>coef {s.coefficient} · classe {fmtNum(s.classAverage)}</T>
                  </View>
                  <T size={18} bold style={{ color: gradeColor(s.average, g.scale) }}>{fmtNum(s.average)}</T>
                  <Ionicons name={isOpen ? 'chevron-up' : 'chevron-down'} size={16} color={C.faint} />
                </Pressable>
                {isOpen && (
                  <View style={{ borderTopWidth: 1, borderColor: C.border, backgroundColor: C.bg, padding: 12, gap: 8 }}>
                    {s.teacherName && <T muted size={12}>Enseignant : {s.teacherName}</T>}
                    {s.assessments.map((a) => (
                      <View key={a.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <T muted size={12} style={{ width: 50 }}>{fmtDate(a.date, { day: 'numeric', month: 'short' })}</T>
                        <View style={{ flex: 1 }}><T numberOfLines={1}>{a.title}</T><T muted size={11}>{TYPE_LABEL[a.type]} · poids {a.weight}</T></View>
                        <T bold style={{ color: a.absent ? C.faint : gradeColor(a.score !== null ? (a.score / a.maxScore) * 20 : null) }}>{a.absent ? 'Absent' : a.score === null ? '—' : `${fmtNum(a.score, a.score % 1 ? 2 : 0)}/${a.maxScore}`}</T>
                      </View>
                    ))}
                    {!s.assessments.length && <T muted>Pas encore d’évaluation.</T>}
                  </View>
                )}
              </Card>
            );
          })}
        </>
      )}
    </Screen>
  );
}
