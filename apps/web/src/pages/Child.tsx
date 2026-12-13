import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, CheckCircle2, ChevronDown, Download, FileText, Paperclip, Receipt, Smartphone, Wallet } from 'lucide-react';
import { PaymentReturn, PayOnlineDialog, safeUrl, type OnlinePayment } from '../components/PayOnline';
import { api, cachedGet, openFile } from '../lib/api';
import { useChildren } from '../lib/children';
import { DAYS, fmtDate, fmtMoney, fmtNum, fmtSize, gradeColor, METHOD_LABEL, TYPE_LABEL, ink } from '../lib/format';
import type { AttendanceItem, Attachment, ChildDetail, Fees, Grades, Homework, Resource, Slot } from '../lib/types';
import { Badge, Empty, ErrorBox, Modal, Spinner, Tabs, useToast } from '../components/ui';

function Title({ children, actions }: { children: React.ReactNode; actions?: React.ReactNode }) {
  const { current } = useChildren();
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">{children}</h1>
        {current && <p className="text-sm text-slate-500">{current.firstName} · {current.className} · {current.school.name}</p>}
      </div>
      {actions}
    </div>
  );
}

function Files({ items }: { items: Attachment[] }) {
  const toast = useToast();
  if (!items.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {items.map((f) => (
        <button key={f.id} onClick={() => openFile(`/files/${f.id}`).catch((e) => toast('error', e.message))} className="inline-flex items-center gap-1 rounded-md bg-brand-50 px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-100">
          <Paperclip className="size-3" />{f.filename}<span className="font-normal text-brand-700/60">({fmtSize(f.size)})</span>
        </button>
      ))}
    </div>
  );
}

// ─── Résultats ──────────────────────────────────────────────────
export function GradesPage() {
  const { current } = useChildren();
  const toast = useToast();
  const detail = useQuery({ queryKey: ['child', current?.id], queryFn: () => cachedGet<ChildDetail>(`/parent/children/${current!.id}`), enabled: !!current });
  const [periodId, setPeriodId] = useState('');
  useEffect(() => setPeriodId(''), [current?.id]);
  const pid = periodId || detail.data?.currentPeriodId || '';
  const grades = useQuery({ queryKey: ['grades', current?.id, pid], queryFn: () => cachedGet<Grades | null>(`/parent/children/${current!.id}/grades?periodId=${pid}`), enabled: !!current && !!pid });
  const [open, setOpen] = useState<string | null>(null);
  const g = grades.data;
  return (
    <>
      <Title actions={pid && <button className="btn-secondary" onClick={() => openFile(`/students/${current!.id}/report-card.pdf?periodId=${pid}`).catch((e) => toast('error', e.message))}><Download className="size-4" />Bulletin PDF</button>}>Résultats scolaires</Title>
      <select aria-label="Période" className="input mb-4 max-w-xs" value={pid} onChange={(e) => setPeriodId(e.target.value)}>
        {detail.data?.years.map((y) => <optgroup key={y.id} label={`Année ${y.label}`}>{y.periods.map((p) => <option key={p.id} value={p.id}>{p.name} — {y.label}</option>)}</optgroup>)}
      </select>
      {grades.isLoading || detail.isLoading ? <Spinner /> : !g ? <div className="card"><Empty>Aucune note publiée pour cette période.</Empty></div> : (
        <>
          <div className="mb-4 grid grid-cols-3 gap-3">
            <div className="card p-4 text-center"><div className={`text-3xl font-bold tabular-nums ${gradeColor(g.generalAverage, g.scale)}`}>{fmtNum(g.generalAverage)}</div><div className="text-xs text-slate-500">Moyenne générale /{g.scale}</div></div>
            <div className="card p-4 text-center"><div className="text-3xl font-bold tabular-nums">{g.rank ?? '—'}{g.rank && <span className="text-base text-slate-500">/{g.studentCount}</span>}</div><div className="text-xs text-slate-500">Rang</div></div>
            <div className="card p-4 text-center"><div className="text-3xl font-bold tabular-nums text-slate-500">{fmtNum(g.classAverage)}</div><div className="text-xs text-slate-500">Moyenne de la classe</div></div>
          </div>
          {g.generalComment && <div className="card mb-4 border-l-4 border-l-brand-600 p-4 text-sm"><div className="text-xs font-semibold uppercase text-slate-500">Appréciation générale</div><p className="mt-1 italic">« {g.generalComment} »</p></div>}
          <div className="space-y-2">
            {g.subjects.map((s) => {
              const isOpen = open === s.classSubjectId;
              const pct = s.average !== null ? (s.average / g.scale) * 100 : 0;
              return (
                <div key={s.classSubjectId} className="card overflow-hidden">
                  <button className="flex w-full items-center gap-3 p-4 text-left" onClick={() => setOpen(isOpen ? null : s.classSubjectId)} aria-expanded={isOpen}>
                    <span className="h-10 w-1.5 shrink-0 rounded-full" style={{ background: s.color }} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="truncate font-medium">{s.subjectName}{s.subjectNameAr && <span className="ml-2 font-normal text-slate-500" dir="rtl" lang="ar">{s.subjectNameAr}</span>}</span>
                        <span className={`text-lg font-semibold tabular-nums ${gradeColor(s.average, g.scale)}`}>{fmtNum(s.average)}</span>
                      </div>
                      <div className="mt-1 flex items-center gap-2">
                        <div className="relative h-1.5 flex-1 rounded-full bg-slate-100">
                          <div className="h-1.5 rounded-full" style={{ width: `${pct}%`, background: s.color }} />
                          {s.classAverage !== null && <div className="absolute -top-1 h-3.5 w-0.5 bg-slate-500" style={{ left: `${(s.classAverage / g.scale) * 100}%` }} title="Moyenne de la classe" />}
                        </div>
                        <span className="w-28 text-right text-[11px] text-slate-500">coef {s.coefficient} · classe {fmtNum(s.classAverage)}</span>
                      </div>
                    </div>
                    <ChevronDown className={`size-4 shrink-0 text-slate-500 transition ${isOpen ? 'rotate-180' : ''}`} />
                  </button>
                  {isOpen && (
                    <div className="border-t border-slate-100 bg-slate-50 px-4 py-3">
                      <div className="mb-2 text-xs text-slate-500">{s.teacherName && <>Enseignant : {s.teacherName} · </>}min {fmtNum(s.min)} · max {fmtNum(s.max)}{s.rank && <> · rang {s.rank}</>}</div>
                      <ul className="divide-y divide-slate-200">
                        {s.assessments.map((a) => (
                          <li key={a.id} className="flex items-center gap-3 py-2 text-sm">
                            <span className="w-16 shrink-0 text-xs text-slate-500">{fmtDate(a.date, { day: 'numeric', month: 'short' })}</span>
                            <span className="min-w-0 flex-1"><span className="block truncate">{a.title}</span><span className="text-[11px] text-slate-500">{TYPE_LABEL[a.type]} · poids {a.weight}{a.comment && ` · ${a.comment}`}</span></span>
                            <span className={`font-semibold tabular-nums ${a.absent ? 'text-slate-500' : gradeColor(a.score !== null ? (a.score / a.maxScore) * 20 : null)}`}>{a.absent ? 'Absent' : a.score === null ? '—' : `${fmtNum(a.score, a.score % 1 ? 2 : 0)}/${a.maxScore}`}</span>
                          </li>
                        ))}
                        {!s.assessments.length && <li className="py-2 text-sm text-slate-500">Pas encore d’évaluation.</li>}
                      </ul>
                      {s.comment && <p className="mt-2 text-sm italic text-slate-600">« {s.comment} »</p>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}

// ─── Devoirs, exercices, corrigés ───────────────────────────────
export function HomeworkPage() {
  const { current } = useChildren();
  const [tab, setTab] = useState<'week' | 'all' | 'resources'>('week');
  const hw = useQuery({ queryKey: ['homework', current?.id, tab], queryFn: () => cachedGet<Homework[]>(`/parent/children/${current!.id}/homework?range=${tab === 'week' ? 'week' : 'all'}`), enabled: !!current && tab !== 'resources' });
  const res = useQuery({ queryKey: ['resources', current?.id], queryFn: () => cachedGet<Resource[]>(`/parent/children/${current!.id}/resources`), enabled: !!current && tab === 'resources' });
  const byDay = useMemo(() => {
    const m = new Map<string, Homework[]>();
    hw.data?.forEach((h) => m.set(h.dueDate, [...(m.get(h.dueDate) ?? []), h]));
    return [...m.entries()];
  }, [hw.data]);
  const todayIso = new Date().toISOString().slice(0, 10);
  const kindTone = { EXERCICE: 'blue', CORRIGE: 'green', COURS: 'violet' } as const;
  const kindLabel = { EXERCICE: 'Exercice', CORRIGE: 'Corrigé', COURS: 'Cours' };
  return (
    <>
      <Title>Devoirs et travail à la maison</Title>
      <Tabs value={tab} onChange={setTab} items={[{ value: 'week', label: 'Les 7 prochains jours' }, { value: 'all', label: 'Historique' }, { value: 'resources', label: 'Exercices & corrigés' }]} />
      {tab !== 'resources' ? (hw.isLoading ? <Spinner /> : !byDay.length ? <div className="card"><Empty icon={<CheckCircle2 className="size-8 text-emerald-400" />}>Aucun devoir {tab === 'week' ? 'pour les 7 prochains jours' : ''}.</Empty></div> : (
        <div className="space-y-5">
          {byDay.map(([day, items]) => (
            <section key={day}>
              <h2 className={`mb-2 text-sm font-semibold ${day === todayIso ? 'text-red-600' : 'text-slate-700'}`}>
                {fmtDate(day, { weekday: 'long', day: 'numeric', month: 'long' })}{day === todayIso && ' — aujourd’hui'}
              </h2>
              <div className="space-y-2">
                {items.map((h) => (
                  <div key={h.id} className="card flex gap-3 p-4">
                    <span className="w-1.5 shrink-0 rounded-full" style={{ background: h.color }} />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold uppercase tracking-wide" style={{ color: ink(h.color) }}>{h.subjectName}</div>
                      <div className="font-medium">{h.title}</div>
                      {h.description && <p className="mt-1 whitespace-pre-line text-sm text-slate-600">{h.description}</p>}
                      <Files items={h.attachments} />
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )) : (res.isLoading ? <Spinner /> : !res.data?.length ? <div className="card"><Empty>Aucun document publié.</Empty></div> : (
        <div className="grid gap-3 sm:grid-cols-2">
          {res.data.map((r) => (
            <div key={r.id} className="card p-4">
              <div className="flex items-center gap-2 text-xs"><Badge tone={kindTone[r.kind]}>{kindLabel[r.kind]}</Badge><span className="font-medium" style={{ color: ink(r.color) }}>{r.subjectName}</span><span className="ml-auto text-slate-500">{fmtDate(r.publishAt, { day: 'numeric', month: 'short' })}</span></div>
              <div className="mt-1.5 flex items-start gap-2 font-medium"><FileText className="mt-0.5 size-4 shrink-0 text-slate-500" />{r.title}</div>
              {r.description && <p className="mt-1 text-sm text-slate-600">{r.description}</p>}
              <Files items={r.attachments} />
            </div>
          ))}
        </div>
      ))}
    </>
  );
}

// ─── Emploi du temps ────────────────────────────────────────────
export function TimetablePage() {
  const { current } = useChildren();
  const toast = useToast();
  const { data, isLoading } = useQuery({ queryKey: ['timetable', current?.id], queryFn: () => cachedGet<Slot[]>(`/parent/children/${current!.id}/timetable`), enabled: !!current });
  const todayDow = new Date().getDay();
  const [day, setDay] = useState(todayDow >= 1 && todayDow <= 6 ? todayDow : 1);
  const times = [...new Set(data?.map((s) => `${s.startTime}-${s.endTime}`))].sort();
  return (
    <>
      <Title actions={current?.classId && <button className="btn-secondary" onClick={() => openFile(`/classes/${current.classId}/timetable.pdf`).catch((e) => toast('error', e.message))}><Download className="size-4" />PDF</button>}>Emploi du temps</Title>
      {isLoading ? <Spinner /> : !data?.length ? <div className="card"><Empty icon={<CalendarDays className="size-8 text-slate-300" />}>Emploi du temps non encore publié.</Empty></div> : (
        <>
          {/* Vue jour (mobile) */}
          <div className="md:hidden">
            <div className="mb-3 grid grid-cols-6 gap-1">
              {[1, 2, 3, 4, 5, 6].map((d) => (
                <button key={d} onClick={() => setDay(d)} className={`rounded-lg py-2 text-xs font-medium ${day === d ? 'bg-brand-600 text-white' : d === todayDow ? 'bg-brand-50 text-brand-700' : 'bg-white text-slate-600'}`}>{DAYS[d].slice(0, 3)}</button>
              ))}
            </div>
            <div className="space-y-2">
              {data.filter((s) => s.dayOfWeek === day).map((s) => (
                <div key={s.id} className="card flex items-center gap-3 p-3">
                  <div className="w-16 text-center text-xs font-semibold text-slate-500">{s.startTime}<br /><span className="font-normal">{s.endTime}</span></div>
                  <span className="h-10 w-1 rounded-full" style={{ background: s.color }} />
                  <div><div className="font-medium">{s.subjectName}</div><div className="text-xs text-slate-500">{[s.teacherName, s.room].filter(Boolean).join(' · ')}</div></div>
                </div>
              ))}
              {!data.some((s) => s.dayOfWeek === day) && <div className="card"><Empty>Pas de cours ce jour.</Empty></div>}
            </div>
          </div>
          {/* Vue semaine */}
          <div className="card hidden overflow-x-auto p-3 md:block">
            <table className="w-full border-separate border-spacing-1 text-sm">
              <thead><tr><th className="w-24" />{[1, 2, 3, 4, 5, 6].map((d) => <th key={d} className={`pb-1 text-xs font-semibold uppercase ${d === todayDow ? 'text-brand-600' : 'text-slate-500'}`}>{DAYS[d]}</th>)}</tr></thead>
              <tbody>
                {times.map((t) => (
                  <tr key={t}>
                    <td className="text-center text-xs font-medium text-slate-500">{t.replace('-', ' – ')}</td>
                    {[1, 2, 3, 4, 5, 6].map((d) => {
                      const s = data.find((x) => x.dayOfWeek === d && `${x.startTime}-${x.endTime}` === t);
                      return <td key={d} className="h-16 align-top">{s ? (
                        <div className="h-full rounded-lg p-2" style={{ background: `${s.color}1a`, borderLeft: `3px solid ${s.color}` }}>
                          <div className="text-xs font-semibold">{s.subjectName}</div><div className="text-[11px] text-slate-500">{s.teacherName}</div>
                        </div>) : <div className="h-full rounded-lg bg-slate-50" />}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

// ─── Absences ───────────────────────────────────────────────────
export function AttendancePage() {
  const { current } = useChildren();
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading } = useQuery({ queryKey: ['attendance', current?.id], queryFn: () => cachedGet<{ items: AttendanceItem[]; summary: { absences: number; lates: number; toJustify: number } }>(`/parent/children/${current!.id}/attendance`), enabled: !!current });
  const [justify, setJustify] = useState<AttendanceItem | null>(null);
  const [reason, setReason] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const m = useMutation({
    mutationFn: async () => {
      await api.post(`/attendance/${justify!.id}/justify`, { reason });
      if (file) { const fd = new FormData(); fd.append('ownerType', 'attendance'); fd.append('ownerId', justify!.id); fd.append('files', file); await api.post('/files', fd); }
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['attendance'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); setJustify(null); setReason(''); setFile(null); toast('success', 'Justificatif envoyé à l’établissement'); },
  });
  const status = (a: AttendanceItem) => a.type === 'RETARD' ? null
    : a.justificationStatus === 'ACCEPTED' ? <Badge tone="green">Justifiée</Badge>
    : a.justificationStatus === 'PENDING' ? <Badge tone="amber">Justificatif en examen</Badge>
    : <button className="btn-primary px-2.5 py-1 text-xs" onClick={() => setJustify(a)}>{a.justificationStatus === 'REJECTED' ? 'Refusée — renvoyer' : 'Justifier'}</button>;
  return (
    <>
      <Title>Absences et retards</Title>
      {isLoading || !data ? <Spinner /> : (
        <>
          <div className="mb-4 grid grid-cols-3 gap-3 text-center">
            <div className="card p-3"><div className="text-2xl font-bold">{data.summary.absences}</div><div className="text-xs text-slate-500">absences</div></div>
            <div className="card p-3"><div className="text-2xl font-bold">{data.summary.lates}</div><div className="text-xs text-slate-500">retards</div></div>
            <div className={`card p-3 ${data.summary.toJustify ? 'border-amber-300 bg-amber-50' : ''}`}><div className="text-2xl font-bold">{data.summary.toJustify}</div><div className="text-xs text-slate-500">à justifier</div></div>
          </div>
          {!data.items.length ? <div className="card"><Empty icon={<CheckCircle2 className="size-8 text-emerald-400" />}>Aucune absence ni retard. Bravo !</Empty></div> : (
            <ul className="card divide-y divide-slate-100">
              {data.items.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-3 p-4">
                  <div className={`rounded-lg px-2 py-1 text-xs font-semibold ${a.type === 'ABSENCE' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'}`}>{a.type === 'ABSENCE' ? 'Absence' : `Retard ${a.minutesLate ?? ''} min`}</div>
                  <div className="min-w-[10rem] flex-1"><div className="font-medium">{fmtDate(a.date, { weekday: 'long', day: 'numeric', month: 'long' })}</div><div className="text-xs text-slate-500">{a.session}{a.justificationReason && ` · « ${a.justificationReason} »`}</div></div>
                  <div className="ml-auto">{status(a)}</div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <Modal open={!!justify} onClose={() => setJustify(null)} title="Justifier l’absence"
        footer={<><button className="btn-secondary" onClick={() => setJustify(null)}>Annuler</button><button className="btn-primary" disabled={reason.length < 3 || m.isPending} onClick={() => m.mutate()}>Envoyer</button></>}>
        <div className="space-y-3">
          <ErrorBox error={m.error} />
          <p className="text-sm text-slate-600">Absence du {justify && fmtDate(justify.date, { weekday: 'long', day: 'numeric', month: 'long' })} ({justify?.session}).</p>
          <div className="flex flex-wrap gap-1.5">{['Maladie', 'Rendez-vous médical', 'Événement familial', 'Problème de transport'].map((r) => <button key={r} className="rounded-full bg-slate-100 px-3 py-1 text-xs hover:bg-slate-200" onClick={() => setReason(r)}>{r}</button>)}</div>
          <textarea aria-label="Motif de l’absence" className="input h-24" placeholder="Motif de l’absence…" value={reason} onChange={(e) => setReason(e.target.value)} />
          <label className="block text-sm"><span className="label">Pièce justificative (photo du certificat, facultatif)</span><input type="file" accept="image/*,.pdf" capture="environment" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm" /></label>
        </div>
      </Modal>
    </>
  );
}

// ─── Frais de scolarité ─────────────────────────────────────────
export function FeesPage() {
  const { current } = useChildren();
  const toast = useToast();
  const { data, isLoading } = useQuery({ queryKey: ['fees', current?.id], queryFn: () => cachedGet<Fees>(`/parent/children/${current!.id}/fees`), enabled: !!current });
  const STATUS = { PAYE: <Badge tone="green">Payé</Badge>, EN_RETARD: <Badge tone="red">En retard</Badge>, PARTIEL: <Badge tone="amber">Partiel</Badge>, A_VENIR: <Badge>À venir</Badge> };
  const qc = useQueryClient();
  const [paying, setPaying] = useState(false);
  const returned = new URLSearchParams(location.search).get('paiement');
  const online = current?.school.modules?.onlinePayments !== false;
  const recent = useQuery({ queryKey: ['online-payments', current?.id], queryFn: () => api.get<OnlinePayment[]>(`/parent/children/${current!.id}/online-payments`), enabled: !!current && online });
  const pendingOps = (recent.data ?? []).filter((o) => o.status === 'PENDING' && safeUrl(o.checkoutUrl));
  return (
    <>
      <Title actions={online && data && data.balance > 0 ? <button className="btn-primary" onClick={() => setPaying(true)}><Wallet className="size-4" />Payer en ligne</button> : undefined}>Frais de scolarité</Title>
      {returned && <PaymentReturn reference={returned} onSettled={() => { qc.invalidateQueries({ queryKey: ['fees'] }); qc.invalidateQueries({ queryKey: ['online-payments'] }); }} />}
      {current && <PayOnlineDialog open={paying} onClose={() => setPaying(false)} childId={current.id} childName={current.firstName} />}
      {isLoading || !data ? <Spinner /> : (
        <>
          {online && data.balance > 0 && (
            <button onClick={() => setPaying(true)} className="mb-4 flex w-full items-center gap-4 rounded-2xl bg-gradient-to-r from-brand-700 to-brand-500 p-4 text-left text-white shadow-sm">
              <span className="grid size-11 place-items-center rounded-xl bg-white/15"><Smartphone className="size-6" /></span>
              <span className="flex-1"><span className="block font-semibold">Réglez depuis votre téléphone</span><span className="text-sm text-white/90">Orange Money · Moov Money · Wave · carte — reçu immédiat</span></span>
              <span className="rounded-lg bg-white px-3 py-1.5 text-sm font-semibold text-brand-800">Payer</span>
            </button>
          )}
          {pendingOps.map((o) => (
            <div key={o.id} className="card mb-3 flex items-center gap-3 p-4 text-sm"><span className="size-2 animate-pulse rounded-full bg-amber-500" />
              <span className="flex-1">Paiement de {fmtMoney(o.total)} en attente de confirmation <span className="font-mono text-xs text-slate-500">({o.reference})</span></span>
              <a className="btn-secondary px-3 py-1 text-xs" href={o.checkoutUrl!}>Reprendre</a></div>
          ))}
          <div className="card mb-4 p-5">
            <div className="flex items-end justify-between">
              <div><div className="text-xs uppercase text-slate-500">Reste à payer</div><div className={`text-3xl font-bold ${data.overdue ? 'text-red-600' : 'text-slate-900'}`}>{fmtMoney(Math.max(data.balance, 0), data.currency)}</div></div>
              <div className="text-right text-sm text-slate-500">Payé {fmtMoney(data.totalPaid, data.currency)}<br />sur {fmtMoney(data.totalDue, data.currency)}</div>
            </div>
            <div className="mt-3 h-2.5 rounded-full bg-slate-100"><div className="h-2.5 rounded-full bg-emerald-500" style={{ width: `${data.totalDue ? Math.min(100, (data.totalPaid / data.totalDue) * 100) : 0}%` }} /></div>
            {data.overdue > 0 && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{fmtMoney(data.overdue, data.currency)} sont échus. Merci de vous rapprocher de l’économat de l’établissement.</p>}
          </div>
          <h2 className="mb-2 text-sm font-semibold text-slate-700">Échéancier</h2>
          <ul className="card mb-6 divide-y divide-slate-100">
            {data.items.map((i) => (
              <li key={i.id} className="flex items-center gap-3 p-4">
                <div className="min-w-0 flex-1"><div className="font-medium">{i.label}</div><div className="text-xs text-slate-500">Échéance : {fmtDate(i.dueDate, { day: 'numeric', month: 'long', year: 'numeric' })}</div></div>
                <div className="text-right"><div className="text-sm font-semibold tabular-nums">{fmtMoney(i.amount, data.currency)}</div>{i.remaining > 0 && i.paid > 0 && <div className="text-xs text-slate-500">reste {fmtMoney(i.remaining)}</div>}</div>
                <div className="w-24 text-right">{STATUS[i.status]}</div>
              </li>
            ))}
          </ul>
          <h2 className="mb-2 text-sm font-semibold text-slate-700">Paiements effectués</h2>
          {!data.payments.length ? <div className="card"><Empty>Aucun paiement enregistré.</Empty></div> : (
            <ul className="card divide-y divide-slate-100">
              {data.payments.map((p) => (
                <li key={p.id} className="flex items-center gap-3 p-4">
                  <Receipt className="size-5 text-emerald-700" />
                  <div className="min-w-0 flex-1"><div className="font-medium tabular-nums">{fmtMoney(p.amount, data.currency)}</div><div className="text-xs text-slate-500">{fmtDate(p.paidAt)} · {METHOD_LABEL[p.method]} · reçu {p.receiptNumber}</div></div>
                  <button className="btn-ghost p-2" title="Télécharger le reçu" onClick={() => openFile(`/payments/${p.id}/receipt.pdf`).catch((e) => toast('error', e.message))}><Download className="size-4" /></button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}
