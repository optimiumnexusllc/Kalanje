import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Clock, Save, UserX, X } from 'lucide-react';
import { api, qs } from '../lib/api';
import { isAdmin, useAuth } from '../lib/auth';
import { k, useClasses } from '../lib/hooks';
import { fmtDate, today } from '../lib/format';
import type { AttendanceRow, Student } from '../lib/types';
import { Badge, Card, Empty, PageHeader, Spinner, Table, Tabs, useToast } from '../components/ui';
import { JustBadge } from './Students';

type Mark = { type: 'PRESENT' | 'ABSENCE' | 'RETARD'; minutesLate?: number };
const SESSIONS = ['07:30-09:30', '09:45-11:45', '15:00-17:00', 'Journée'];

export function AttendancePage() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const [tab, setTab] = useState<'call' | 'history' | 'pending'>(isAdmin(user) && !params.get('classId') ? 'pending' : 'call');
  return (
    <>
      <PageHeader title="Absences & retards" subtitle="Les parents sont prévenus immédiatement (application et SMS)" />
      <Tabs value={tab} onChange={setTab} items={[
        ...(isAdmin(user) ? [{ value: 'pending' as const, label: 'Justificatifs à valider' }] : []),
        { value: 'call', label: 'Faire l’appel' }, { value: 'history', label: 'Historique' },
      ]} />
      {tab === 'call' && <RollCall initialClass={params.get('classId') ?? ''} />}
      {tab === 'history' && <History />}
      {tab === 'pending' && <Pending />}
    </>
  );
}

function RollCall({ initialClass }: { initialClass: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const classes = useClasses();
  const [classId, setClassId] = useState(initialClass);
  const [date, setDate] = useState(today());
  const [session, setSession] = useState(SESSIONS[0]);
  const cid = classId || classes.data?.[0]?.id || '';
  const roster = useQuery({ queryKey: k('class', cid), queryFn: () => api.get<{ students: Student[] }>(`/classes/${cid}`), enabled: !!cid });
  const existing = useQuery({ queryKey: k('attendance', cid, date), queryFn: () => api.get<AttendanceRow[]>(`/attendance${qs({ classId: cid, date })}`), enabled: !!cid });
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  useEffect(() => {
    const m: Record<string, Mark> = {};
    existing.data?.filter((a) => a.session === session).forEach((a) => (m[a.studentId] = { type: a.type, minutesLate: a.minutesLate ?? undefined }));
    setMarks(m);
  }, [existing.data, session]);
  const save = useMutation({
    mutationFn: () => api.post<{ recorded: number; notified: number }>('/attendance/roll-call', {
      classId: cid, date, session,
      entries: Object.entries(marks).filter(([, m]) => m.type !== 'PRESENT').map(([studentId, m]) => ({ studentId, type: m.type, minutesLate: m.type === 'RETARD' ? m.minutesLate || 10 : undefined })),
    }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: k('attendance') }); toast('success', `Appel enregistré : ${r.recorded} absent(s)/retard(s), ${r.notified} parent(s) prévenu(s)`); },
    onError: (e) => toast('error', (e as Error).message),
  });
  const students = roster.data?.students ?? [];
  const absent = Object.values(marks).filter((m) => m.type === 'ABSENCE').length;
  const late = Object.values(marks).filter((m) => m.type === 'RETARD').length;
  const btn = (active: boolean, tone: string) => `rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${active ? tone : 'bg-slate-100 text-slate-500 hover:bg-slate-200'}`;

  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 p-4">
        <select aria-label="Classe" className="input w-44" value={cid} onChange={(e) => setClassId(e.target.value)}>{classes.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <input aria-label="Date de l’appel" type="date" className="input w-44" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
        <select aria-label="Séance" className="input w-40" value={session} onChange={(e) => setSession(e.target.value)}>{SESSIONS.map((s) => <option key={s}>{s}</option>)}</select>
        <div className="ml-auto flex items-center gap-3 text-sm">
          <span><strong>{students.length - absent - late}</strong> présents</span><span className="text-red-600"><strong>{absent}</strong> absents</span><span className="text-amber-700"><strong>{late}</strong> retards</span>
          <button className="btn-primary" disabled={save.isPending || !students.length} onClick={() => save.mutate()}><Save className="size-4" />Valider l’appel</button>
        </div>
      </div>
      {roster.isLoading ? <Spinner /> : (
        <ul className="divide-y divide-slate-100">
          {students.map((s, i) => {
            const m = marks[s.id]?.type ?? 'PRESENT';
            const set = (mk: Mark) => setMarks({ ...marks, [s.id]: mk });
            return (
              <li key={s.id} className={`flex flex-wrap items-center gap-3 px-4 py-2.5 ${m === 'ABSENCE' ? 'bg-red-50/50' : m === 'RETARD' ? 'bg-amber-50/50' : ''}`}>
                <span className="w-6 text-right text-xs text-slate-500">{i + 1}</span>
                <span className="flex-1 font-medium">{s.lastName} {s.firstName}</span>
                <div className="flex items-center gap-1.5">
                  <button className={btn(m === 'PRESENT', 'bg-emerald-600 text-white')} onClick={() => set({ type: 'PRESENT' })}><Check className="inline size-3.5" /> Présent</button>
                  <button className={btn(m === 'ABSENCE', 'bg-red-600 text-white')} onClick={() => set({ type: 'ABSENCE' })}><UserX className="inline size-3.5" /> Absent</button>
                  <button className={btn(m === 'RETARD', 'bg-amber-500 text-white')} onClick={() => set({ type: 'RETARD', minutesLate: 10 })}><Clock className="inline size-3.5" /> Retard</button>
                  {m === 'RETARD' && <input type="number" min={1} max={300} className="input w-20 py-1" value={marks[s.id]?.minutesLate ?? 10} onChange={(e) => set({ type: 'RETARD', minutesLate: Number(e.target.value) })} aria-label="Minutes de retard" />}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function History() {
  const classes = useClasses();
  const [classId, setClassId] = useState('');
  const [from, setFrom] = useState(() => { const d = new Date(); d.setDate(d.getDate() - 30); return d.toISOString().slice(0, 10); });
  const cid = classId || classes.data?.[0]?.id || '';
  const { data, isLoading } = useQuery({ queryKey: k('attendance', 'hist', cid, from), queryFn: () => api.get<AttendanceRow[]>(`/attendance${qs({ classId: cid, from })}`), enabled: !!cid });
  return (
    <Card padded={false}>
      <div className="flex flex-wrap gap-3 border-b border-slate-100 p-4">
        <select aria-label="Classe" className="input w-44" value={cid} onChange={(e) => setClassId(e.target.value)}>{classes.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <label className="flex items-center gap-2 text-sm text-slate-500">Depuis le <input type="date" className="input w-44" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
      </div>
      {isLoading ? <Spinner /> : (
        <Table head={['Date', 'Élève', 'Type', 'Séance', 'Justification']} empty="Aucune absence sur la période">
          {data?.map((a) => (
            <tr key={a.id}>
              <td className="td">{fmtDate(a.date)}</td>
              <td className="td font-medium">{a.studentName}</td>
              <td className="td">{a.type === 'ABSENCE' ? <Badge tone="red">Absence</Badge> : <Badge tone="amber">Retard {a.minutesLate} min</Badge>}</td>
              <td className="td text-slate-500">{a.session}</td>
              <td className="td">{a.type === 'ABSENCE' && <JustBadge s={a.justificationStatus} />}</td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}

function Pending() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading } = useQuery({ queryKey: k('attendance', 'pending'), queryFn: () => api.get<AttendanceRow[]>('/attendance?justification=PENDING') });
  const decide = useMutation({
    mutationFn: (p: { id: string; status: 'ACCEPTED' | 'REJECTED' }) => api.patch(`/attendance/${p.id}/justification`, { status: p.status }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: k('attendance') }); qc.invalidateQueries({ queryKey: k('overview') }); toast('success', 'Décision enregistrée, le parent est informé'); },
  });
  if (isLoading) return <Spinner />;
  if (!data?.length) return <Card><Empty>Aucun justificatif en attente.</Empty></Card>;
  return (
    <div className="space-y-3">
      {data.map((a) => (
        <div key={a.id} className="card flex flex-wrap items-center gap-4 p-4">
          <div className="flex-1">
            <div className="font-medium">{a.studentName} <span className="font-normal text-slate-500">· {a.className}</span></div>
            <div className="text-sm text-slate-500">Absence du {fmtDate(a.date, { weekday: 'long', day: 'numeric', month: 'long' })} ({a.session})</div>
            <div className="mt-1 rounded-md bg-slate-50 px-3 py-2 text-sm italic text-slate-700">« {a.justificationReason} »</div>
          </div>
          <div className="flex gap-2">
            <button className="btn-secondary text-red-600" onClick={() => decide.mutate({ id: a.id, status: 'REJECTED' })}><X className="size-4" />Refuser</button>
            <button className="btn-primary" onClick={() => decide.mutate({ id: a.id, status: 'ACCEPTED' })}><Check className="size-4" />Accepter</button>
          </div>
        </div>
      ))}
    </div>
  );
}
