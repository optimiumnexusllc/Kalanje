import { View } from 'react-native';
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { cachedGet } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useChildren } from '../../lib/children';
import { CHILD_COLORS, fmtDate, fmtMoney, fmtNum, gradeColor } from '../../lib/format';
import type { ChildSummary, Dashboard } from '../../lib/types';
import { Avatar, Badge, C, Card, ErrorText, Loader, Screen, Section, T } from '../../components/ui';
import { useBrand } from '../../lib/brand';

function Stat({ value, label, color }: { value: string; label: string; color?: string }) {
  return <View style={{ flex: 1, alignItems: 'center' }}><T size={22} bold style={{ color: color ?? C.text }}>{value}</T><T muted size={11}>{label}</T></View>;
}

function ChildCard({ s, index }: { s: ChildSummary; index: number }) {
  const { select } = useChildren();
  const go = (p: string) => { select(s.child.id); router.push(p as never); };
  const c = s.child;
  return (
    <Card style={{ padding: 0, overflow: 'hidden' }}>
      <View style={{ height: 5, backgroundColor: CHILD_COLORS[index % CHILD_COLORS.length] }} />
      <View style={{ padding: 14, gap: 10 }}>
        <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
          <Avatar name={c.firstName} index={index} size={48} />
          <View style={{ flex: 1 }}>
            <T size={17} bold>{c.firstName} {c.lastName}</T>
            <T muted>{c.className}</T>
            <T muted size={12} numberOfLines={1}>{c.school.name}</T>
          </View>
        </View>
        {s.alerts.map((a, i) => (
          <View key={i} style={{ flexDirection: 'row', gap: 6, alignItems: 'center', backgroundColor: a.level === 'danger' ? '#fef2f2' : '#fffbeb', padding: 8, borderRadius: 8 }}>
            <Ionicons name="warning-outline" size={14} color={a.level === 'danger' ? C.red : C.amber} />
            <T size={12} style={{ color: a.level === 'danger' ? C.red : C.amber, fontWeight: '600' }}>{a.message}</T>
          </View>
        ))}
        <Card onPress={() => go('/notes')} style={{ backgroundColor: C.bg, flexDirection: 'row', borderWidth: 0 }}>
          <Stat value={fmtNum(s.generalAverage)} label={`Moyenne /${s.scale}`} color={gradeColor(s.generalAverage, s.scale)} />
          <Stat value={s.rank ? `${s.rank}/${s.classSize}` : '—'} label="Rang" />
          <Stat value={fmtNum(s.classAverage)} label="Moy. classe" color={C.muted} />
        </Card>
        {s.lastGrades.slice(0, 3).map((g, i) => (
          <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: g.color }} />
            <T style={{ flex: 1 }} numberOfLines={1}><T bold>{g.subject}</T> · {g.title}</T>
            <T bold style={{ color: g.absent ? C.faint : gradeColor(g.score !== null ? (g.score / g.maxScore) * 20 : null) }}>{g.absent ? 'abs.' : `${fmtNum(g.score, g.score! % 1 ? 2 : 0)}/${g.maxScore}`}</T>
          </View>
        ))}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {[
            { icon: 'book-outline' as const, v: `${s.homeworkCount} devoir(s)`, l: '7 jours', p: '/devoirs', c: C.brand600 },
            { icon: 'time-outline' as const, v: `${s.absences30d} abs. · ${s.lates30d} ret.`, l: '30 jours', p: '/absences', c: C.amber },
            { icon: 'card-outline' as const, v: s.fees.balance > 0 ? fmtMoney(s.fees.balance, '') : 'À jour', l: s.fees.balance > 0 ? `${s.fees.currency} restants` : 'frais', p: '/frais', c: s.fees.overdue ? C.red : C.green },
          ].map((x) => (
            <Card key={x.p} onPress={() => go(x.p)} style={{ flex: 1, alignItems: 'center', padding: 8, gap: 2 }}>
              <Ionicons name={x.icon} size={18} color={x.c} /><T size={12} bold style={{ textAlign: 'center' }}>{x.v}</T><T size={10} muted>{x.l}</T>
            </Card>
          ))}
        </View>
        {s.upcomingHomework.slice(0, 3).map((h) => (
          <View key={h.id} style={{ flexDirection: 'row', gap: 8 }}>
            <T size={12} muted style={{ width: 52 }}>{fmtDate(h.dueDate, { weekday: 'short', day: 'numeric' })}</T>
            <T size={13} style={{ flex: 1 }} numberOfLines={1}><T size={13} bold style={{ color: h.color }}>{h.subjectName}</T> — {h.title}</T>
          </View>
        ))}
      </View>
    </Card>
  );
}

export default function Home() {
  useBrand();
  const { user } = useAuth();
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => cachedGet<Dashboard>('/parent/dashboard'), enabled: !!user });
  return (
    <Screen switcher={false} onRefresh={() => q.refetch()} refreshing={q.isRefetching}>
      <T size={22} bold>Bonjour {user?.firstName} 👋</T>
      <T muted>{fmtDate(new Date(), { weekday: 'long', day: 'numeric', month: 'long' })}</T>
      {q.isLoading ? <Loader /> : <ErrorText error={q.error} />}
      {q.data?.children.map((s, i) => <ChildCard key={s.child.id} s={s} index={i} />)}
      {!!q.data?.announcements.length && (
        <>
          <Section>Annonces {q.data.unreadAnnouncements > 0 ? `· ${q.data.unreadAnnouncements} nouvelle(s)` : ''}</Section>
          {q.data.announcements.slice(0, 3).map((a) => (
            <Card key={a.id} onPress={() => router.push('/annonces')} style={!a.isRead ? { borderLeftWidth: 4, borderLeftColor: C.brand600 } : undefined}>
              <View style={{ flexDirection: 'row', gap: 6 }}>{a.pinned && <Badge tone="amber">Épinglée</Badge>}<T muted size={12}>{fmtDate(a.publishedAt, { day: 'numeric', month: 'long' })}</T></View>
              <T bold style={{ marginTop: 4 }}>{a.title}</T>
              <T muted numberOfLines={2}>{a.body}</T>
            </Card>
          ))}
        </>
      )}
    </Screen>
  );
}
