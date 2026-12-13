import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, BookOpen, CalendarX, ChevronRight, Clock, CreditCard, GraduationCap, Megaphone, Pin, School } from 'lucide-react';
import { cachedGet } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useChildren } from '../lib/children';
import { fmtDate, fmtMoney, fmtNum, gradeColor, ink } from '../lib/format';
import type { ChildSummary, Dashboard } from '../lib/types';
import { ChildAvatar, CHILD_COLORS } from '../components/Layout';
import { Spinner } from '../components/ui';

/** Espace élève : activité de l'enfant (leçons suivies, derniers exercices), si l'établissement la partage. */
function LearningStrip({ childId }: { childId: string }) {
  const q = useQuery({ queryKey: ['child-learning', childId], queryFn: () => cachedGet<{ label: { space: string }; hasAccount: boolean; lastLoginAt: string | null; lessonsDone: number; recent: { title: string; subject: string; color: string; percent: number; at: string }[] }>(`/parent/children/${childId}/learning`), retry: false });
  if (!q.data?.hasAccount) return null;
  const d = q.data;
  return (
    <div className="mt-4 rounded-xl border border-brand-100 bg-brand-50/50 p-3">
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-brand-800"><GraduationCap className="size-3.5" />{d.label.space}</div>
      <div className="mt-1 text-xs text-slate-600">{d.lessonsDone} leçon(s) suivie(s){d.lastLoginAt ? ` · dernière connexion le ${fmtDate(d.lastLoginAt, { day: 'numeric', month: 'short' })}` : ''}</div>
      {d.recent.slice(0, 2).map((r, i) => <div key={i} className="mt-1.5 flex items-center gap-2 text-sm"><span className="size-2 rounded-full" style={{ background: r.color }} /><span className="min-w-0 flex-1 truncate">{r.title}</span><b className={r.percent >= 50 ? 'text-emerald-700' : 'text-red-600'}>{r.percent}%</b></div>)}
    </div>
  );
}

function ChildCard({ s, index }: { s: ChildSummary; index: number }) {
  const { select } = useChildren();
  const nav = useNavigate();
  const go = (path: string) => { select(s.child.id); nav(path); };
  const c = s.child;
  const mod = c.school.modules ?? {};
  return (
    <article className="card overflow-hidden">
      <div className="h-1.5" style={{ background: CHILD_COLORS[index % CHILD_COLORS.length] }} />
      <div className="p-5">
        <div className="flex items-center gap-3">
          <ChildAvatar child={c} index={index} size="lg" />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-semibold">{c.firstName} {c.lastName}</h2>
            <div className="text-sm text-slate-500">{c.className}</div>
            <div className="flex items-center gap-1 truncate text-xs text-slate-500"><School className="size-3" />{c.school.name}</div>
          </div>
        </div>

        {s.alerts.length > 0 && (
          <div className="mt-4 space-y-1.5">
            {s.alerts.map((a, i) => (
              <div key={i} className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium ${a.level === 'danger' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800'}`}>
                <AlertTriangle className="size-3.5 shrink-0" />{a.message}
              </div>
            ))}
          </div>
        )}

        <button onClick={() => go('/notes')} className="mt-4 grid w-full grid-cols-3 gap-2 rounded-xl bg-slate-50 p-3 text-center transition hover:bg-slate-100">
          <div><div className={`text-2xl font-bold tabular-nums ${gradeColor(s.generalAverage, s.scale)}`}>{fmtNum(s.generalAverage)}</div><div className="text-[11px] text-slate-500">Moyenne /{s.scale}</div></div>
          <div><div className="text-2xl font-bold tabular-nums text-slate-800">{s.rank ? <>{s.rank}<span className="text-sm font-medium text-slate-500">/{s.classSize}</span></> : '—'}</div><div className="text-[11px] text-slate-500">Rang</div></div>
          <div><div className="text-2xl font-bold tabular-nums text-slate-500">{fmtNum(s.classAverage)}</div><div className="text-[11px] text-slate-500">Moy. classe</div></div>
        </button>
        {s.period && <div className="mt-1 text-center text-[11px] text-slate-500">{s.period.name}</div>}

        {s.lastGrades.length > 0 && (
          <div className="mt-4">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Dernières notes</h3>
            <ul className="space-y-1.5">
              {s.lastGrades.slice(0, 3).map((g, i) => (
                <li key={i} className="flex items-center gap-2 text-sm">
                  <span className="size-2 shrink-0 rounded-full" style={{ background: g.color }} />
                  <span className="min-w-0 flex-1 truncate"><span className="font-medium">{g.subject}</span> <span className="text-slate-500">· {g.title}</span></span>
                  <span className={`font-semibold tabular-nums ${g.absent ? 'text-slate-500' : gradeColor(g.score !== null ? (g.score / g.maxScore) * 20 : null)}`}>{g.absent ? 'abs.' : `${fmtNum(g.score, g.score! % 1 ? 2 : 0)}/${g.maxScore}`}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-4 grid grid-flow-col auto-cols-fr gap-2 text-center text-xs">
          {mod.homework !== false && <button onClick={() => go('/devoirs')} className="rounded-lg border border-slate-200 p-2 hover:bg-slate-50"><BookOpen className="mx-auto mb-1 size-4 text-brand-600" /><strong className="text-sm">{s.homeworkCount}</strong> devoir(s)<div className="text-slate-500">cette semaine</div></button>}
          {mod.attendance !== false && <button onClick={() => go('/absences')} className="rounded-lg border border-slate-200 p-2 hover:bg-slate-50"><CalendarX className="mx-auto mb-1 size-4 text-amber-700" /><strong className="text-sm">{s.absences30d}</strong> abs. · {s.lates30d} ret.<div className="text-slate-500">30 jours</div></button>}
          {mod.fees !== false && <button onClick={() => go('/frais')} className="rounded-lg border border-slate-200 p-2 hover:bg-slate-50"><CreditCard className={`mx-auto mb-1 size-4 ${s.fees.overdue ? 'text-red-600' : 'text-emerald-700'}`} /><strong className="text-sm">{s.fees.balance > 0 ? fmtMoney(s.fees.balance, '') : 'À jour'}</strong><div className="text-slate-500">{s.fees.balance > 0 ? `${s.fees.currency} restants` : 'frais'}</div></button>}
        </div>

        {mod.studentSpace !== false && <LearningStrip childId={c.id} />}

        {s.upcomingHomework.length > 0 && (
          <div className="mt-4">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Prochains devoirs</h3>
            <ul className="space-y-1.5">
              {s.upcomingHomework.slice(0, 3).map((h) => (
                <li key={h.id} className="flex items-start gap-2 text-sm">
                  <span className="w-14 shrink-0 text-xs font-medium text-slate-500">{fmtDate(h.dueDate, { weekday: 'short', day: 'numeric' })}</span>
                  <span className="min-w-0 truncate"><span className="font-medium" style={{ color: ink(h.color) }}>{h.subjectName}</span> — {h.title}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {s.todayTimetable.length > 0 && (
          <div className="mt-4">
            <h3 className="mb-2 flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-slate-500"><Clock className="size-3" />Aujourd’hui</h3>
            <div className="flex flex-wrap gap-1.5">
              {s.todayTimetable.map((t) => <span key={t.id} className="rounded-md px-2 py-1 text-xs" style={{ background: `${t.color}1a`, color: t.color }}>{t.startTime} {t.subjectName}</span>)}
            </div>
          </div>
        )}
      </div>
    </article>
  );
}

export function HomePage() {
  const { user } = useAuth();
  const { data, isLoading, error } = useQuery({ queryKey: ['dashboard'], queryFn: () => cachedGet<Dashboard>('/parent/dashboard'), refetchInterval: 5 * 60_000 });
  if (isLoading) return <Spinner />;
  if (error || !data) return <div className="card p-6 text-sm text-red-600">{(error as Error)?.message ?? 'Erreur de chargement'}</div>;
  const hour = new Date().getHours();
  return (
    <>
      <h1 className="text-2xl font-semibold text-slate-900">{hour < 18 ? 'Bonjour' : 'Bonsoir'} {user?.firstName} 👋</h1>
      <p className="mb-5 text-sm text-slate-500">{data.children.length > 1 ? `Vue d’ensemble de vos ${data.children.length} enfants` : 'Vue d’ensemble de la scolarité'} · {fmtDate(new Date(), { weekday: 'long', day: 'numeric', month: 'long' })}</p>
      {!data.children.length ? <div className="card p-6 text-sm text-slate-600">Aucun enfant n’est encore rattaché à votre compte. Contactez le secrétariat de l’établissement.</div> : (
        <div className="grid gap-5 lg:grid-cols-2">{data.children.map((s, i) => <ChildCard key={s.child.id} s={s} index={i} />)}</div>
      )}
      <section className="mt-8">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-2 font-semibold"><Megaphone className="size-4 text-brand-600" />Annonces {data.unreadAnnouncements > 0 && <span className="whitespace-nowrap rounded-full bg-accent px-2 text-xs text-on-accent">{data.unreadAnnouncements} nouvelle(s)</span>}</h2>
          <Link to="/annonces" className="flex shrink-0 items-center text-sm font-medium text-brand-600">Tout voir<ChevronRight className="size-4" /></Link>
        </div>
        <div className="space-y-2">
          {data.announcements.map((a) => (
            <Link key={a.id} to="/annonces" className={`card block p-4 transition hover:border-brand-500 ${!a.isRead ? 'border-l-4 border-l-brand-600' : ''}`}>
              <div className="flex items-center gap-2 text-xs text-slate-500">{a.pinned && <Pin className="size-3 text-amber-700" />}{fmtDate(a.publishedAt, { day: 'numeric', month: 'long' })}</div>
              <div className="mt-0.5 font-medium">{a.title}</div>
              <p className="line-clamp-2 text-sm text-slate-600">{a.body}</p>
            </Link>
          ))}
        </div>
      </section>
    </>
  );
}
