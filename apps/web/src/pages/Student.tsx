/** Espace élève / étudiant / apprenant : tableau de bord, cours, exercices corrigés, auto-évaluation, notes, emploi du temps. */
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft, ArrowRight, BookOpen, CalendarDays, Check, CheckCircle2, ChevronRight, CircleX, Clock, Download, Flame, GraduationCap, Home, Lightbulb, ListChecks,
  LogOut, NotebookPen, PlayCircle, RotateCcw, Target, Timer, Trophy, User, Video, WifiOff,
} from 'lucide-react';
import { api, openFile } from '../lib/api';
import { useAuth } from '../lib/auth';
import { DAYS, fmtDate, fmtNum, fmtSize, gradeColor, ink } from '../lib/format';
import { BrandMark, useBrand } from '../lib/brand';
import { Markdown } from '../components/Markdown';
import { Empty, ErrorBox, Modal, Spinner, useToast } from '../components/ui';
import { ChangePasswordPage } from './Account';

type Subject = { id: string; name: string; nameAr: string | null; code: string; color: string; teacher?: string | null };
type Features = Record<'courses' | 'exercises' | 'selfAssessment' | 'grades' | 'timetable' | 'homework' | 'attendance' | 'announcements' | 'leaderboard' | 'reportCard', boolean>;
type Me = { id: string; firstName: string; lastName: string; matricule: string; className: string | null; level: string | null; school: { name: string; gradeScale: number };
  space: { audience: string; label: { one: string; many: string; space: string }; features: Features; selfScale: string[]; welcomeMessage: string }; subjects: Subject[] };
type Question = { id: string; type: 'SINGLE' | 'MULTIPLE' | 'TRUE_FALSE' | 'NUMERIC' | 'SHORT_TEXT'; prompt: string; choices: string[]; points: number; competency: string | null };
type Review = { attemptId: string; quizId: string; title: string; score: number; maxScore: number; percent: number; passed: boolean; attemptsUsed: number; maxAttempts: number; canRetry: boolean; correctionShown: boolean; correctionPolicy: string;
  questions: (Question & { given: unknown; correct: boolean; earned: number; answer?: unknown; explanation?: string })[] };

const MeCtx = createContext<Me | null>(null);
const useMe = () => useContext(MeCtx)!;
const KIND = { PRACTICE: 'Entraînement', ASSESSED: 'Évalué', SELF_EVAL: 'Auto-évaluation' } as Record<string, string>;

function Ring({ value, size = 64, stroke = 7, color = 'var(--color-brand-600)', children }: { value: number; size?: number; stroke?: number; color?: string; children?: ReactNode }) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  return (
    <div className="relative grid shrink-0 place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90"><circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#e2e8f0" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(100, Math.max(0, value)) / 100)} className="transition-all duration-700" /></svg>
      <div className="absolute inset-0 grid place-items-center text-center">{children}</div>
    </div>
  );
}
const SubjectDot = ({ s }: { s?: Subject }) => s ? <span className="inline-flex items-center gap-1.5 text-xs font-medium" style={{ color: ink(s.color) }}><span className="size-2 rounded-full" style={{ background: s.color }} />{s.name}</span> : null;

export function StudentLayout() {
  const { logout } = useAuth();
  const brand = useBrand();
  const nav = useNavigate();
  const me = useQuery({ queryKey: ['student-me'], queryFn: () => api.get<Me>('/student/me'), retry: false });
  const [offline, setOffline] = useState(!navigator.onLine);
  useEffect(() => { const on = () => setOffline(false), off = () => setOffline(true); addEventListener('online', on); addEventListener('offline', off); return () => { removeEventListener('online', on); removeEventListener('offline', off); }; }, []);
  if (me.error) return (
    <div className="grid min-h-full place-items-center p-6"><div className="card max-w-md p-6 text-center"><GraduationCap className="mx-auto size-10 text-slate-300" /><p className="mt-3 text-slate-700">{(me.error as Error).message}</p>
      <button className="btn-secondary mt-4" onClick={() => { logout(); nav('/connexion'); }}><LogOut className="size-4" />Se déconnecter</button></div></div>
  );
  if (!me.data) return <Spinner />;
  const f = me.data.space.features;
  const tabs = [
    { to: '/', label: 'Accueil', icon: Home, end: true, on: true },
    { to: '/cours', label: 'Cours', icon: BookOpen, on: f.courses },
    { to: '/exercices', label: 'Exercices', icon: ListChecks, on: f.exercises },
    { to: '/progression', label: 'Je m’évalue', short: 'Progrès', icon: Target, on: f.selfAssessment },
    { to: '/notes', label: 'Notes', icon: NotebookPen, on: f.grades },
    { to: '/emploi-du-temps', label: 'Emploi du temps', short: 'Horaires', icon: CalendarDays, on: f.timetable || f.homework },
  ].filter((t) => t.on);
  const mobile = tabs.slice(0, 5);
  return (
    <MeCtx.Provider value={me.data}>
      <div className="flex min-h-full flex-col pb-20 md:pb-0">
        <a href="#contenu" className="sr-only z-[70] rounded-lg bg-white px-4 py-2 font-medium text-brand-800 shadow focus:not-sr-only focus:fixed focus:left-3 focus:top-3">Aller au contenu</a>
        <header className="sticky top-0 z-30 bg-sidebar text-sidebar-fg shadow">
          <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-3">
            <NavLink to="/" className="flex min-w-0 items-center gap-2"><BrandMark onDark={brand.sidebar.foreground === '#ffffff'} /><span className="truncate text-lg font-semibold font-heading">{me.data.space.label.space}</span></NavLink>
            <nav className="ml-6 hidden gap-1 lg:flex">
              {tabs.map((t) => <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => `rounded-lg px-3 py-1.5 text-sm ${isActive ? 'bg-sidebar-active font-medium text-sidebar-active-fg' : 'text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-fg'}`}>{t.label}</NavLink>)}
            </nav>
            <div className="ml-auto flex items-center gap-1">
              <NavLink to="/compte" className="flex items-center gap-2 rounded-lg p-1.5 pr-2 hover:bg-sidebar-hover" aria-label="Mon compte">
                <span className="grid size-8 place-items-center rounded-full bg-accent text-sm font-bold text-on-accent">{me.data.firstName[0]}</span>
                <span className="hidden text-left text-xs leading-tight sm:block"><span className="block font-semibold">{me.data.firstName}</span><span className="text-sidebar-muted">{me.data.className}</span></span>
              </NavLink>
            </div>
          </div>
          {offline && <div className="flex items-center justify-center gap-2 bg-amber-500 px-3 py-1 text-xs font-medium text-amber-950"><WifiOff className="size-3.5" />Hors connexion</div>}
        </header>
        <main id="contenu" tabIndex={-1} className="mx-auto w-full max-w-5xl flex-1 px-4 py-5 animate-page outline-none"><Outlet /></main>
        <nav style={{ gridTemplateColumns: `repeat(${mobile.length}, minmax(0, 1fr))` }} className="fixed inset-x-0 bottom-0 z-30 grid border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden">
          {mobile.map((t) => <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => `flex flex-col items-center gap-0.5 py-2 text-[11px] ${isActive ? 'font-semibold text-brand-700' : 'text-slate-500'}`}><t.icon className="size-5" />{t.short ?? t.label}</NavLink>)}
        </nav>
      </div>
    </MeCtx.Provider>
  );
}

// ─── Accueil ───
type Dash = { progress: number; lessonsDone: number; lessonsTotal: number; quizzesDone: number; quizzesTotal: number; streak: number;
  todo: { id: string; title: string; kind: string; subject?: Subject; closesAt: string | null }[]; recent: { quizId: string; title: string; percent: number | null; at: string; subject?: Subject }[];
  homework: { id: string; title: string; dueDate: string; subjectName: string; color: string }[]; today: { id: string; startTime: string; endTime: string; subjectName: string; color: string; room: string | null }[] };
export function StudentHome() {
  const me = useMe();
  const d = useQuery({ queryKey: ['student-dash'], queryFn: () => api.get<Dash>('/student/dashboard') });
  const lb = useQuery({ queryKey: ['student-lb'], queryFn: () => api.get<{ rank: number; name: string; points: number; me: boolean }[]>('/student/leaderboard'), enabled: me.space.features.leaderboard });
  const hour = new Date().getHours();
  return (
    <div className="space-y-5">
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-brand-700 via-brand-600 to-brand-500 p-6 text-white shadow-lg">
        <div className="absolute -right-10 -top-10 size-48 rounded-full bg-white/10" /><div className="absolute -bottom-16 right-24 size-40 rounded-full bg-accent/30" />
        <div className="relative flex flex-wrap items-center gap-6">
          <div className="min-w-0 flex-1 basis-64">
            <p className="text-sm text-white/90">{hour < 12 ? 'Bonjour' : hour < 18 ? 'Bon après-midi' : 'Bonsoir'},</p>
            <h1 className="text-2xl font-bold font-heading">{me.firstName} 👋</h1>
            <p className="mt-1 text-sm text-white/90">{me.className} · {me.school.name}</p>
            {me.space.welcomeMessage && <p className="mt-3 max-w-lg text-sm text-white/90">{me.space.welcomeMessage}</p>}
          </div>
          {d.data && <div className="flex items-center gap-5">
            <Ring value={d.data.progress} size={92} stroke={9} color="#fde68a"><div><div className="text-xl font-bold">{d.data.progress}%</div><div className="text-[10px] text-white/90">des leçons</div></div></Ring>
            <div className="space-y-2 text-sm">
              <div className="flex items-center gap-2"><Flame className="size-4 text-amber-300" /><b>{d.data.streak}</b> jour{d.data.streak > 1 ? 's' : ''} d’affilée</div>
              <div className="flex items-center gap-2"><BookOpen className="size-4 text-white/90" />{d.data.lessonsDone}/{d.data.lessonsTotal} leçons</div>
              <div className="flex items-center gap-2"><ListChecks className="size-4 text-white/90" />{d.data.quizzesDone}/{d.data.quizzesTotal} exercices</div>
            </div>
          </div>}
        </div>
      </section>
      {!d.data ? <Spinner /> : (
        <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
          <div className="min-w-0 space-y-5">
            <section className="card p-5">
              <div className="mb-3 flex items-center justify-between"><h2 className="font-semibold">À faire</h2><Link to="/exercices" className="text-sm font-medium text-brand-700">Tous les exercices</Link></div>
              {!d.data.todo.length ? <p className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800">Bravo, tu es à jour ! Révise un cours ou refais un exercice pour t’entraîner.</p> : (
                <ul className="space-y-2">{d.data.todo.map((t) => (
                  <li key={t.id}><Link to={`/exercices/${t.id}`} className="flex items-center gap-3 rounded-xl border border-slate-200 p-3 transition hover:border-brand-300 hover:bg-brand-50/40">
                    <span className="grid size-10 place-items-center rounded-xl text-white" style={{ background: t.subject?.color ?? '#64748b' }}><PlayCircle className="size-5" /></span>
                    <span className="min-w-0 flex-1"><span className="block truncate font-medium">{t.title}</span><span className="flex flex-wrap gap-x-2 text-xs text-slate-500"><SubjectDot s={t.subject} />{KIND[t.kind]}{t.closesAt && <span className="text-amber-700">· avant le {fmtDate(t.closesAt, { day: 'numeric', month: 'short' })}</span>}</span></span>
                    <ChevronRight className="size-4 text-slate-500" /></Link></li>))}</ul>)}
            </section>
            {!!d.data.recent.length && <section className="card p-5">
              <h2 className="mb-3 font-semibold">Mes derniers résultats</h2>
              <ul className="divide-y divide-slate-100">{d.data.recent.map((r, i) => (
                <li key={i} className="flex items-center gap-3 py-2.5"><Ring value={r.percent ?? 0} size={42} stroke={5} color={(r.percent ?? 0) >= 50 ? '#059669' : '#dc2626'}><span className="text-[11px] font-bold">{r.percent}%</span></Ring>
                  <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{r.title}</span><SubjectDot s={r.subject} /></span><span className="text-xs text-slate-500">{fmtDate(r.at, { day: 'numeric', month: 'short' })}</span></li>))}</ul>
            </section>}
          </div>
          <div className="min-w-0 space-y-5">
            {me.space.features.timetable && <section className="card p-5">
              <h2 className="mb-3 font-semibold">Aujourd’hui</h2>
              {!d.data.today.length ? <p className="text-sm text-slate-500">Pas de cours aujourd’hui.</p> : <ol className="space-y-2">{d.data.today.map((t) => (
                <li key={t.id} className="flex items-center gap-3"><span className="w-14 text-xs tabular-nums text-slate-500">{t.startTime.slice(0, 5)}</span><span className="h-8 w-1 rounded-full" style={{ background: t.color }} /><span className="text-sm font-medium">{t.subjectName}</span>{t.room && <span className="ml-auto text-xs text-slate-500">{t.room}</span>}</li>))}</ol>}
            </section>}
            {me.space.features.homework && !!d.data.homework.length && <section className="card p-5">
              <h2 className="mb-3 font-semibold">Devoirs à rendre</h2>
              <ul className="space-y-2">{d.data.homework.map((h) => (
                <li key={h.id} className="flex items-start gap-3 text-sm"><span className="mt-1.5 size-2 shrink-0 rounded-full" style={{ background: h.color }} /><span className="min-w-0 flex-1"><span className="block font-medium">{h.title}</span><span className="text-xs text-slate-500">{h.subjectName} · pour le {fmtDate(h.dueDate, { weekday: 'short', day: 'numeric', month: 'short' })}</span></span></li>))}</ul>
            </section>}
            {lb.data && !!lb.data.length && <section className="card p-5">
              <h2 className="mb-3 flex items-center gap-2 font-semibold"><Trophy className="size-4 text-amber-500" />Classement de la classe <span className="text-xs font-normal text-slate-500">· 30 jours</span></h2>
              <ol className="space-y-1.5">{lb.data.map((r) => (
                <li key={r.rank} className={`flex items-center gap-3 rounded-lg px-2 py-1.5 text-sm ${r.me ? 'bg-brand-50 font-semibold text-brand-800' : ''}`}><span className={`grid size-6 place-items-center rounded-full text-xs font-bold ${r.rank <= 3 ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'}`}>{r.rank}</span><span className="flex-1">{r.name}{r.me && ' (toi)'}</span><span className="tabular-nums text-slate-600">{r.points} pts</span></li>))}</ol>
            </section>}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Cours ───
type CourseCard = { id: string; title: string; description: string; color: string | null; subject?: Subject; lessons: number; done: number; minutes: number; progress: number };
export function StudentCourses() {
  const q = useQuery({ queryKey: ['student-courses'], queryFn: () => api.get<CourseCard[]>('/student/courses') });
  const [filter, setFilter] = useState('');
  const subjects = useMemo(() => [...new Map((q.data ?? []).filter((c) => c.subject).map((c) => [c.subject!.id, c.subject!])).values()], [q.data]);
  const list = (q.data ?? []).filter((c) => !filter || c.subject?.id === filter);
  return (
    <>
      <h1 className="mb-1 text-xl font-semibold">Mes cours</h1>
      <p className="mb-4 text-sm text-slate-500">Les leçons publiées par tes professeurs, à ton rythme.</p>
      <div className="mb-4 flex gap-2 overflow-x-auto pb-1">
        <button className={`shrink-0 rounded-full px-3.5 py-1.5 text-sm ${!filter ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`} onClick={() => setFilter('')}>Toutes les matières</button>
        {subjects.map((s) => <button key={s.id} className={`shrink-0 rounded-full px-3.5 py-1.5 text-sm ${filter === s.id ? 'text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`} style={filter === s.id ? { background: s.color } : undefined} onClick={() => setFilter(s.id)}>{s.name}</button>)}
      </div>
      {q.isLoading ? <Spinner /> : !list.length ? <div className="card"><Empty icon={<BookOpen className="size-8 text-slate-300" />}>Aucun cours publié pour l’instant.</Empty></div> : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((c) => (
            <Link key={c.id} to={`/cours/${c.id}`} className="card group flex flex-col overflow-hidden transition hover:-translate-y-0.5 hover:shadow-md">
              <div className="relative h-24 p-4 text-white" style={{ background: `linear-gradient(135deg, ${ink(c.color ?? c.subject?.color)}, ${ink(c.color ?? c.subject?.color)}e6)` }}>
                <BookOpen className="absolute right-3 top-3 size-16 opacity-15" />
                <div className="text-xs font-medium uppercase tracking-wide text-white/90">{c.subject?.name}</div>
                <div className="mt-1 line-clamp-2 text-lg font-semibold leading-snug">{c.title}</div>
              </div>
              <div className="flex flex-1 flex-col p-4">
                <p className="line-clamp-2 flex-1 text-sm text-slate-600">{c.description}</p>
                <div className="mt-3 flex items-center justify-between text-xs text-slate-500"><span>{c.done}/{c.lessons} leçons{c.minutes ? ` · ${c.minutes} min` : ''}</span><span className="font-semibold text-slate-700">{c.progress}%</span></div>
                <div className="mt-1.5 h-2 rounded-full bg-slate-100"><div className="h-2 rounded-full transition-all" style={{ width: `${c.progress}%`, background: c.color ?? c.subject?.color }} /></div>
              </div>
            </Link>))}
        </div>
      )}
    </>
  );
}

type Lesson = { id: string; title: string; content: string; videoUrl: string | null; durationMin: number | null; done: boolean; attachments: { id: string; filename: string; size: number }[]; quizzes: { id: string; title: string }[] };
export function StudentCourse() {
  const { id } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['student-course', id], queryFn: () => api.get<{ id: string; title: string; description: string; color: string | null; subject?: Subject; lessons: Lesson[]; quizzes: { id: string; title: string }[] }>(`/student/courses/${id}`) });
  const [idx, setIdx] = useState<number | null>(null);
  const lessons = q.data?.lessons ?? [];
  const cur = idx ?? Math.max(0, lessons.findIndex((l) => !l.done));
  const l = lessons[cur];
  const done = useMutation({ mutationFn: (v: boolean) => api.post(`/student/lessons/${l.id}/complete`, { done: v }),
    onSuccess: (_r, v) => { qc.invalidateQueries({ queryKey: ['student-course', id] }); qc.invalidateQueries({ queryKey: ['student-courses'] }); qc.invalidateQueries({ queryKey: ['student-dash'] }); if (v && cur < lessons.length - 1) { setIdx(cur + 1); window.scrollTo(0, 0); } } });
  if (!q.data) return <Spinner />;
  const color = ink(q.data.color ?? q.data.subject?.color, '#047857');
  const pct = lessons.length ? Math.round((lessons.filter((x) => x.done).length / lessons.length) * 100) : 0;
  return (
    <div>
      <Link to="/cours" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="size-4" />Mes cours</Link>
      <div className="mb-5 rounded-2xl p-5 text-white" style={{ background: `linear-gradient(135deg, ${color}, ${color}e6)` }}>
        <div className="text-xs font-medium uppercase tracking-wide text-white/90">{q.data.subject?.name}{q.data.subject?.teacher ? ` · ${q.data.subject.teacher}` : ''}</div>
        <h1 className="mt-1 text-2xl font-bold font-heading">{q.data.title}</h1>
        <p className="mt-1 text-sm text-white/90">{q.data.description}</p>
        <div className="mt-3 flex items-center gap-3"><div className="h-2 flex-1 rounded-full bg-white/25"><div className="h-2 rounded-full bg-white" style={{ width: `${pct}%` }} /></div><span className="text-sm font-semibold">{pct}%</span></div>
      </div>
      <div className="grid gap-5 lg:grid-cols-[260px_1fr]">
        <aside className="card h-fit p-2 lg:sticky lg:top-20">
          <ol>{lessons.map((x, i) => (
            <li key={x.id}><button onClick={() => setIdx(i)} className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm ${i === cur ? 'bg-brand-50 font-semibold text-brand-800' : 'hover:bg-slate-50'}`}>
              <span className={`grid size-6 shrink-0 place-items-center rounded-full text-xs ${x.done ? 'bg-emerald-500 text-white' : i === cur ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-500'}`}>{x.done ? <Check className="size-3.5" /> : i + 1}</span>
              <span className="min-w-0 flex-1"><span className="block truncate">{x.title}</span>{x.durationMin && <span className="text-xs font-normal text-slate-500">{x.durationMin} min</span>}</span></button></li>))}</ol>
          {!!q.data.quizzes.length && <div className="mt-2 border-t border-slate-100 p-2"><div className="mb-1 px-1 text-xs font-semibold uppercase text-slate-500">Exercices du chapitre</div>
            {q.data.quizzes.map((z) => <Link key={z.id} to={`/exercices/${z.id}`} className="flex items-center gap-2 rounded-lg px-2 py-2 text-sm text-brand-700 hover:bg-brand-50"><PlayCircle className="size-4" />{z.title}</Link>)}</div>}
        </aside>
        {l ? <article className="card p-6">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Leçon {cur + 1} sur {lessons.length}</div>
          <h2 className="mt-1 text-2xl font-bold text-slate-900 font-heading">{l.title}</h2>
          {l.videoUrl && <a href={l.videoUrl} target="_blank" rel="noreferrer" className="mt-4 flex items-center gap-3 rounded-xl bg-slate-900 p-4 text-white hover:bg-slate-800"><Video className="size-8 text-red-400" /><span><span className="block font-semibold">Regarder la vidéo de la leçon</span><span className="text-xs text-white/90">S’ouvre dans un nouvel onglet</span></span></a>}
          <div className="mt-2"><Markdown source={l.content} /></div>
          {!!l.attachments.length && <div className="mt-5 space-y-2">{l.attachments.map((a) => <button key={a.id} onClick={() => openFile(`/files/${a.id}`).catch((e) => toast('error', e.message))} className="flex w-full items-center gap-3 rounded-xl border border-slate-200 p-3 text-left text-sm hover:bg-slate-50"><Download className="size-4 text-brand-600" /><span className="flex-1 truncate">{a.filename}</span><span className="text-xs text-slate-500">{fmtSize(a.size)}</span></button>)}</div>}
          {!!l.quizzes.length && <div className="mt-5 rounded-xl bg-amber-50 p-4"><div className="flex items-center gap-2 text-sm font-semibold text-amber-900"><Lightbulb className="size-4" />Vérifie ce que tu as compris</div>
            <div className="mt-2 flex flex-wrap gap-2">{l.quizzes.map((z) => <Link key={z.id} to={`/exercices/${z.id}`} className="btn-secondary py-1.5 text-sm">{z.title}</Link>)}</div></div>}
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-5">
            <button className="btn-ghost" disabled={cur === 0} onClick={() => { setIdx(cur - 1); window.scrollTo(0, 0); }}><ArrowLeft className="size-4" />Précédente</button>
            {l.done ? <button className="btn-secondary" onClick={() => done.mutate(false)}><CheckCircle2 className="size-4 text-emerald-700" />Leçon terminée</button>
              : <button className="btn-primary" disabled={done.isPending} onClick={() => done.mutate(true)}><Check className="size-4" />J’ai terminé cette leçon</button>}
            <button className="btn-ghost" disabled={cur >= lessons.length - 1} onClick={() => { setIdx(cur + 1); window.scrollTo(0, 0); }}>Suivante<ArrowRight className="size-4" /></button>
          </div>
        </article> : <div className="card"><Empty>Ce cours ne contient pas encore de leçon.</Empty></div>}
      </div>
    </div>
  );
}

// ─── Exercices ───
type QuizCard = { id: string; title: string; description: string; kind: string; subject?: Subject; questions: number; timeLimitMin: number; maxAttempts: number; attemptsUsed: number; inProgress: string | null; best: number | null; passPercent: number; open: boolean; reason: string | null; closesAt: string | null };
export function StudentQuizzes() {
  const q = useQuery({ queryKey: ['student-quizzes'], queryFn: () => api.get<QuizCard[]>('/student/quizzes') });
  const [tab, setTab] = useState<'todo' | 'done'>('todo');
  const todo = (q.data ?? []).filter((x) => x.open && x.best === null);
  const done = (q.data ?? []).filter((x) => !(x.open && x.best === null));
  const list = tab === 'todo' ? todo : done;
  return (
    <>
      <h1 className="mb-1 text-xl font-semibold">Exercices</h1>
      <p className="mb-4 text-sm text-slate-500">Entraîne-toi : la correction est immédiate et tu peux souvent recommencer.</p>
      <div className="mb-4 inline-flex rounded-xl bg-slate-100 p-1 text-sm">
        {([['todo', `À faire (${todo.length})`], ['done', `Faits et fermés (${done.length})`]] as const).map(([v, l]) => <button key={v} onClick={() => setTab(v)} className={`rounded-lg px-4 py-1.5 ${tab === v ? 'bg-white font-semibold shadow-sm' : 'text-slate-600'}`}>{l}</button>)}
      </div>
      {q.isLoading ? <Spinner /> : !list.length ? <div className="card"><Empty icon={<ListChecks className="size-8 text-slate-300" />}>{tab === 'todo' ? 'Rien à faire pour le moment.' : 'Aucun exercice terminé.'}</Empty></div> : (
        <div className="grid gap-3 sm:grid-cols-2">
          {list.map((x) => (
            <Link key={x.id} to={`/exercices/${x.id}`} className="card flex gap-4 p-4 transition hover:shadow-md">
              {x.best !== null ? <Ring value={x.best} size={56} stroke={6} color={x.best >= x.passPercent ? '#059669' : '#dc2626'}><span className="text-sm font-bold">{x.best}%</span></Ring>
                : <span className="grid size-14 shrink-0 place-items-center rounded-2xl text-white" style={{ background: x.subject?.color ?? '#64748b' }}><PlayCircle className="size-7" /></span>}
              <div className="min-w-0 flex-1">
                <SubjectDot s={x.subject} />
                <div className="mt-0.5 font-semibold leading-snug">{x.title}</div>
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-500">
                  <span>{KIND[x.kind]}</span><span>{x.questions} question{x.questions > 1 ? 's' : ''}</span>
                  {x.timeLimitMin > 0 && <span className="flex items-center gap-1"><Timer className="size-3" />{x.timeLimitMin} min</span>}
                  {x.maxAttempts > 0 && <span>{x.attemptsUsed}/{x.maxAttempts} tentative{x.maxAttempts > 1 ? 's' : ''}</span>}
                </div>
                {x.inProgress && <div className="mt-1 text-xs font-medium text-amber-700">En cours — reprendre</div>}
                {!x.open && x.reason && <div className="mt-1 text-xs text-slate-500">{x.reason}</div>}
              </div>
            </Link>))}
        </div>
      )}
    </>
  );
}

type Attempt = { attemptId: string; quiz: { id: string; title: string; description: string; kind: string }; deadline: string | null; savedAnswers: Record<string, unknown>; attemptNumber: number; maxAttempts: number; questions: Question[] };
export function StudentQuiz() {
  const { id } = useParams();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['student-quizzes'], queryFn: () => api.get<QuizCard[]>('/student/quizzes') });
  const info = list.data?.find((x) => x.id === id);
  const history = useQuery({ queryKey: ['student-quiz-history', id], queryFn: () => api.get<{ id: string; submittedAt: string; percent: number }[]>(`/student/quizzes/${id}/history`) });
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [result, setResult] = useState<Review | null>(null);
  const start = useMutation({ mutationFn: () => api.post<Attempt>(`/student/quizzes/${id}/attempts`), onSuccess: (a) => { setAttempt(a); setResult(null); } });
  if (result) return <QuizResult r={result} onRetry={() => { setResult(null); start.mutate(); }} />;
  if (attempt) return <QuizPlayer a={attempt} onDone={(r) => { setAttempt(null); setResult(r); qc.invalidateQueries({ queryKey: ['student-quizzes'] }); qc.invalidateQueries({ queryKey: ['student-dash'] }); qc.invalidateQueries({ queryKey: ['student-quiz-history', id] }); }} />;
  if (!info) return list.isLoading ? <Spinner /> : <div className="card"><Empty>Exercice introuvable.</Empty></div>;
  return (
    <div className="mx-auto max-w-2xl">
      <Link to="/exercices" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500"><ArrowLeft className="size-4" />Exercices</Link>
      <div className="card overflow-hidden">
        <div className="p-6 text-white" style={{ background: `linear-gradient(135deg, ${ink(info.subject?.color, '#047857')}, ${ink(info.subject?.color, '#047857')}e6)` }}>
          <div className="text-xs font-medium uppercase tracking-wide text-white/90">{info.subject?.name} · {KIND[info.kind]}</div>
          <h1 className="mt-1 text-2xl font-bold font-heading">{info.title}</h1>
          {info.description && <p className="mt-2 text-sm text-white/90">{info.description}</p>}
        </div>
        <div className="grid grid-cols-3 divide-x divide-slate-100 border-b border-slate-100 text-center">
          <div className="p-4"><div className="text-xl font-bold">{info.questions}</div><div className="text-xs text-slate-500">questions</div></div>
          <div className="p-4"><div className="text-xl font-bold">{info.timeLimitMin ? `${info.timeLimitMin} min` : '—'}</div><div className="text-xs text-slate-500">durée</div></div>
          <div className="p-4"><div className="text-xl font-bold">{info.maxAttempts ? `${info.maxAttempts - info.attemptsUsed}` : '∞'}</div><div className="text-xs text-slate-500">tentative(s) restante(s)</div></div>
        </div>
        <div className="p-6">
          {info.best !== null && <div className="mb-4 flex items-center gap-3 rounded-xl bg-slate-50 p-3"><Ring value={info.best} size={48} stroke={5} color={info.best >= info.passPercent ? '#059669' : '#dc2626'}><span className="text-xs font-bold">{info.best}%</span></Ring><div className="text-sm">Ton meilleur résultat. Objectif : {info.passPercent} %.</div></div>}
          {!!history.data?.length && <div className="mb-4 flex flex-wrap gap-2">{history.data.map((h, i) => <Link key={h.id} to={`/exercices/resultat/${h.id}`} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs hover:bg-slate-50">Tentative {i + 1} : <b>{h.percent}%</b></Link>)}</div>}
          <ErrorBox error={start.error} />
          {info.open ? <button className="btn-primary w-full py-3 text-base" disabled={start.isPending} onClick={() => start.mutate()}><PlayCircle className="size-5" />{info.inProgress ? 'Reprendre' : info.attemptsUsed ? 'Recommencer' : 'Commencer'}</button>
            : <p className="rounded-xl bg-slate-50 p-4 text-center text-sm text-slate-600">{info.reason ?? 'Exercice fermé'}</p>}
          {info.timeLimitMin > 0 && info.open && <p className="mt-3 flex items-center justify-center gap-1.5 text-xs text-slate-500"><Clock className="size-3.5" />Le chronomètre démarre dès que tu commences ; tes réponses sont enregistrées au fur et à mesure.</p>}
        </div>
      </div>
    </div>
  );
}

function QuizPlayer({ a, onDone }: { a: Attempt; onDone: (r: Review) => void }) {
  const [i, setI] = useState(0);
  const [answers, setAnswers] = useState<Record<string, unknown>>(a.savedAnswers ?? {});
  const [confirm, setConfirm] = useState(false);
  const [left, setLeft] = useState<number | null>(a.deadline ? Math.max(0, Math.round((new Date(a.deadline).getTime() - Date.now()) / 1000)) : null);
  const save = useRef<ReturnType<typeof setTimeout>>(undefined);
  const submit = useMutation({ mutationFn: () => api.post<Review>(`/student/attempts/${a.attemptId}/submit`, { answers }), onSuccess: onDone });
  useEffect(() => {
    if (left === null) return;
    if (left <= 0) { if (!submit.isPending && !submit.isSuccess) submit.mutate(); return; }
    const t = setTimeout(() => setLeft((x) => (x ?? 1) - 1), 1000);
    return () => clearTimeout(t);
  });
  const set = (qid: string, v: unknown) => {
    const next = { ...answers, [qid]: v };
    setAnswers(next);
    clearTimeout(save.current);
    // Sauvegarde automatique (connexion instable) : la copie n'est pas perdue en cas de coupure
    save.current = setTimeout(() => api.patch(`/student/attempts/${a.attemptId}`, { answers: next }).catch(() => undefined), 800);
  };
  const q = a.questions[i];
  const answered = a.questions.filter((x) => answers[x.id] !== undefined && answers[x.id] !== '' && !(Array.isArray(answers[x.id]) && !(answers[x.id] as unknown[]).length)).length;
  const v = answers[q.id];
  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-4 flex items-center gap-3">
        <div className="min-w-0 flex-1"><div className="truncate text-sm font-semibold">{a.quiz.title}</div><div className="text-xs text-slate-500">Question {i + 1} sur {a.questions.length} · {answered} répondue{answered > 1 ? 's' : ''}</div></div>
        {left !== null && <span className={`flex items-center gap-1.5 rounded-full px-3 py-1 font-mono text-sm font-semibold ${left < 60 ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-700'}`}><Timer className="size-4" />{String(Math.floor(left / 60)).padStart(2, '0')}:{String(left % 60).padStart(2, '0')}</span>}
      </div>
      <div className="mb-5 flex gap-1">{a.questions.map((x, j) => <button key={x.id} onClick={() => setI(j)} aria-label={`Question ${j + 1}`} className={`h-1.5 flex-1 rounded-full transition ${j === i ? 'bg-brand-600' : answers[x.id] !== undefined ? 'bg-brand-300' : 'bg-slate-200'}`} />)}</div>
      <div key={q.id} className="card animate-in p-6">
        <div className="mb-1 flex items-center justify-between text-xs text-slate-500"><span>{{ SINGLE: 'Une seule réponse', MULTIPLE: 'Plusieurs réponses possibles', TRUE_FALSE: 'Vrai ou faux', NUMERIC: 'Réponse numérique', SHORT_TEXT: 'Réponse courte' }[q.type]}</span><span>{q.points} pt{q.points > 1 ? 's' : ''}</span></div>
        <div className="text-lg font-semibold leading-snug text-slate-900"><Markdown source={q.prompt} /></div>
        <div className="mt-4 space-y-2">
          {(q.type === 'SINGLE' || q.type === 'TRUE_FALSE') && (q.type === 'TRUE_FALSE' ? ['Vrai', 'Faux'] : q.choices).map((c, k) => {
            const val = q.type === 'TRUE_FALSE' ? k === 0 : k;
            const on = v === val;
            return <button key={k} aria-pressed={on} onClick={() => set(q.id, val)} className={`flex w-full items-center gap-3 rounded-xl border-2 p-3.5 text-left transition ${on ? 'border-brand-500 bg-brand-50' : 'border-slate-200 hover:border-slate-300'}`}>
              <span className={`grid size-7 shrink-0 place-items-center rounded-full text-sm font-semibold ${on ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-600'}`}>{q.type === 'TRUE_FALSE' ? (k === 0 ? 'V' : 'F') : String.fromCharCode(65 + k)}</span><span>{c}</span></button>;
          })}
          {q.type === 'MULTIPLE' && q.choices.map((c, k) => {
            const arr = (Array.isArray(v) ? v : []) as number[];
            const on = arr.includes(k);
            return <button key={k} role="checkbox" aria-checked={on} onClick={() => set(q.id, on ? arr.filter((x) => x !== k) : [...arr, k])} className={`flex w-full items-center gap-3 rounded-xl border-2 p-3.5 text-left transition ${on ? 'border-brand-500 bg-brand-50' : 'border-slate-200 hover:border-slate-300'}`}>
              <span className={`grid size-6 shrink-0 place-items-center rounded-md border-2 ${on ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300'}`}>{on && <Check className="size-4" />}</span><span>{c}</span></button>;
          })}
          {(q.type === 'NUMERIC' || q.type === 'SHORT_TEXT') && <input aria-label="Ta réponse" autoFocus className="input py-3 text-lg" inputMode={q.type === 'NUMERIC' ? 'decimal' : 'text'} placeholder={q.type === 'NUMERIC' ? 'Ta réponse (ex. 12,5)' : 'Ta réponse'} value={String(v ?? '')} onChange={(e) => set(q.id, e.target.value)} />}
        </div>
      </div>
      <div className="mt-5 flex items-center justify-between gap-3">
        <button className="btn-ghost" disabled={i === 0} onClick={() => setI(i - 1)}><ArrowLeft className="size-4" />Précédente</button>
        {i < a.questions.length - 1 ? <button className="btn-primary" onClick={() => setI(i + 1)}>Suivante<ArrowRight className="size-4" /></button>
          : <button className="btn-primary" onClick={() => setConfirm(true)}><Check className="size-4" />Rendre ma copie</button>}
      </div>
      <Modal open={confirm} onClose={() => setConfirm(false)} title="Rendre ta copie ?" footer={<><button className="btn-secondary" onClick={() => setConfirm(false)}>Continuer</button><button className="btn-primary" disabled={submit.isPending} onClick={() => submit.mutate()}>Rendre</button></>}>
        <p className="text-sm text-slate-600">{answered < a.questions.length ? `Attention : ${a.questions.length - answered} question(s) sans réponse.` : 'Toutes les questions ont une réponse.'} Une fois rendue, ta copie est corrigée automatiquement.</p>
        <ErrorBox error={submit.error} />
      </Modal>
    </div>
  );
}

function showAnswer(q: Review['questions'][number]) {
  if (q.answer === undefined) return null;
  if (q.type === 'SINGLE') return q.choices[Number(q.answer)];
  if (q.type === 'MULTIPLE') return (q.answer as number[]).map((k) => q.choices[k]).join(' · ');
  if (q.type === 'TRUE_FALSE') return q.answer ? 'Vrai' : 'Faux';
  if (q.type === 'NUMERIC') return String((q.answer as { value: number }).value).replace('.', ',');
  return (q.answer as string[])[0];
}
function showGiven(q: Review['questions'][number]) {
  const g = q.given;
  if (g === null || g === undefined || g === '') return 'Sans réponse';
  if (q.type === 'SINGLE') return q.choices[Number(g)] ?? String(g);
  if (q.type === 'MULTIPLE') return ((g as number[]) ?? []).map((k) => q.choices[k]).join(' · ') || 'Sans réponse';
  if (q.type === 'TRUE_FALSE') return g === true || g === 'true' ? 'Vrai' : 'Faux';
  return String(g);
}
function QuizResult({ r, onRetry }: { r: Review; onRetry?: () => void }) {
  const msg = r.percent >= 90 ? 'Excellent !' : r.percent >= 70 ? 'Très bien !' : r.percent >= 50 ? 'C’est réussi.' : 'Continue tes efforts !';
  return (
    <div className="mx-auto max-w-2xl">
      <Link to="/exercices" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500"><ArrowLeft className="size-4" />Exercices</Link>
      <div className="card p-6 text-center">
        <Ring value={r.percent} size={128} stroke={12} color={r.passed ? '#059669' : '#dc2626'}><div><div className="text-3xl font-bold">{r.percent}%</div><div className="text-xs text-slate-500">{fmtNum(r.score, r.score % 1 ? 2 : 0)} / {r.maxScore}</div></div></Ring>
        <h1 className="mt-4 text-2xl font-bold font-heading">{msg}</h1>
        <p className="text-sm text-slate-500">{r.title} · tentative {r.attemptsUsed}{r.maxAttempts ? ` sur ${r.maxAttempts}` : ''}</p>
        {r.canRetry && onRetry && <button className="btn-secondary mt-4" onClick={onRetry}><RotateCcw className="size-4" />Recommencer</button>}
      </div>
      {!r.correctionShown && <p className="mt-4 rounded-xl bg-amber-50 p-4 text-sm text-amber-900">{r.correctionPolicy === 'AFTER_LAST_ATTEMPT' ? 'Le corrigé détaillé s’affichera après ta dernière tentative.' : r.correctionPolicy === 'AFTER_CLOSE' ? 'Le corrigé sera disponible à la fermeture de l’exercice.' : 'Ton professeur n’affiche pas le corrigé pour cet exercice.'}</p>}
      <ol className="mt-4 space-y-3">{r.questions.map((q, k) => (
        <li key={q.id} className={`card border-l-4 p-4 ${q.correct ? 'border-l-emerald-500' : q.earned > 0 ? 'border-l-amber-500' : 'border-l-red-500'}`}>
          <div className="flex items-start gap-3">
            {q.correct ? <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-700" /> : <CircleX className={`mt-0.5 size-5 shrink-0 ${q.earned > 0 ? 'text-amber-500' : 'text-red-600'}`} />}
            <div className="min-w-0 flex-1">
              <div className="text-xs text-slate-500">Question {k + 1} · {fmtNum(q.earned, q.earned % 1 ? 2 : 0)}/{q.points} pt{q.competency ? ` · ${q.competency}` : ''}</div>
              <div className="font-medium text-slate-900"><Markdown source={q.prompt} /></div>
              <div className="text-sm">Ta réponse : <span className={q.correct ? 'font-medium text-emerald-700' : 'font-medium text-red-700'}>{showGiven(q)}</span></div>
              {q.answer !== undefined && !q.correct && <div className="text-sm">Bonne réponse : <span className="font-semibold text-emerald-700">{showAnswer(q)}</span></div>}
              {q.explanation && <div className="mt-2 flex gap-2 rounded-lg bg-sky-50 p-3 text-sm text-sky-900"><Lightbulb className="mt-0.5 size-4 shrink-0" />{q.explanation}</div>}
            </div>
          </div>
        </li>))}</ol>
    </div>
  );
}
export function StudentAttempt() {
  const { id } = useParams();
  const q = useQuery({ queryKey: ['student-attempt', id], queryFn: () => api.get<Review>(`/student/attempts/${id}`) });
  return q.data ? <QuizResult r={q.data} /> : q.error ? <ErrorBox error={q.error} /> : <Spinner />;
}

// ─── Auto-évaluation ───
type SelfData = { scale: string[]; subjects: (Subject & { competencies: { name: string; level: number | null; note: string; history: { level: number; at: string }[]; measured: number | null }[] })[] };
const LEVEL_COLORS = ['#ef4444', '#f59e0b', '#22c55e', '#0ea5e9'];
export function StudentSelfAssessment() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['student-self'], queryFn: () => api.get<SelfData>('/student/self-assessment') });
  const save = useMutation({ mutationFn: (b: { classSubjectId: string; competency: string; level: number }) => api.post('/student/self-assessment', b),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['student-self'] }); toast('success', 'Niveau enregistré'); } });
  if (!q.data) return <Spinner />;
  return (
    <>
      <h1 className="mb-1 text-xl font-semibold">Je m’évalue</h1>
      <p className="mb-2 text-sm text-slate-500">Pour chaque compétence, situe-toi honnêtement. Ton professeur voit la synthèse de la classe pour t’aider là où c’est nécessaire.</p>
      <div className="mb-5 flex flex-wrap gap-3 text-xs">{q.data.scale.map((s, i) => <span key={i} className="flex items-center gap-1.5"><span className="size-3 rounded" style={{ background: LEVEL_COLORS[i] }} />{i + 1}. {s}</span>)}</div>
      {!q.data.subjects.length ? <div className="card"><Empty icon={<Target className="size-8 text-slate-300" />}>Les compétences apparaîtront quand tes professeurs publieront des cours.</Empty></div> : (
        <div className="space-y-5">{q.data.subjects.map((s) => (
          <section key={s.id} className="card overflow-hidden">
            <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-3"><span className="size-3 rounded-full" style={{ background: s.color }} /><h2 className="font-semibold">{s.name}</h2></div>
            <ul className="divide-y divide-slate-100">{s.competencies.map((c) => (
              <li key={c.name} className="flex flex-wrap items-center gap-3 px-5 py-3.5">
                <div className="min-w-0 flex-1"><div className="text-sm font-medium">{c.name}</div>
                  <div className="flex flex-wrap gap-x-3 text-xs text-slate-500">{c.measured !== null && <span>Réussite aux exercices : <b className={c.measured >= 50 ? 'text-emerald-700' : 'text-red-600'}>{c.measured}%</b></span>}
                    {c.history.length > 1 && <span>Évolution : {c.history.slice(-4).map((h) => h.level).join(' → ')}</span>}{c.note && <span className="italic">« {c.note} »</span>}</div></div>
                <div className="flex gap-1" role="radiogroup" aria-label={c.name}>{q.data!.scale.map((label, i) => (
                  <button key={i} role="radio" aria-checked={c.level === i + 1} title={label} onClick={() => save.mutate({ classSubjectId: s.id, competency: c.name, level: i + 1 })}
                    className={`grid size-9 place-items-center rounded-lg text-sm font-bold transition ${c.level === i + 1 ? 'text-white shadow' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'}`} style={c.level === i + 1 ? { background: LEVEL_COLORS[i] } : undefined}>{i + 1}</button>))}</div>
              </li>))}</ul>
          </section>))}</div>
      )}
    </>
  );
}

// ─── Notes, emploi du temps et devoirs ───
type Grades = { periods: { id: string; name: string }[]; periodId: string; report: { scale: number; classAverage: number | null; generalAverage: number | null; rank: number | null; studentCount: number; subjects: { classSubjectId: string; subjectName: string; color: string; coefficient: number; average: number | null; classAverage: number | null }[] } | null };
export function StudentGrades() {
  const [pid, setPid] = useState('');
  const q = useQuery({ queryKey: ['student-grades', pid], queryFn: () => api.get<Grades>(`/student/grades${pid ? `?periodId=${pid}` : ''}`) });
  const r = q.data?.report;
  return (
    <>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-2"><h1 className="text-xl font-semibold">Mes notes</h1>
        {q.data && <select aria-label="Période" className="input w-44" value={q.data.periodId} onChange={(e) => setPid(e.target.value)}>{q.data.periods.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}</div>
      {!q.data ? <Spinner /> : !r ? <div className="card"><Empty>Pas encore de note publiée pour cette période.</Empty></div> : (
        <>
          <div className="mb-4 grid gap-3 sm:grid-cols-3">
            <div className="card p-4"><div className="text-xs uppercase text-slate-500">Moyenne générale</div><div className={`text-3xl font-bold ${gradeColor(r.generalAverage, r.scale)}`}>{fmtNum(r.generalAverage)}<span className="text-base text-slate-500"> / {r.scale}</span></div></div>
            <div className="card p-4"><div className="text-xs uppercase text-slate-500">Moyenne de la classe</div><div className="text-3xl font-bold text-slate-700">{fmtNum(r.classAverage)}</div></div>
            {r.rank && <div className="card p-4"><div className="text-xs uppercase text-slate-500">Rang</div><div className="text-3xl font-bold text-slate-700">{r.rank}<span className="text-base text-slate-500"> / {r.studentCount}</span></div></div>}
          </div>
          <ul className="card divide-y divide-slate-100">{r.subjects.map((s) => (
            <li key={s.classSubjectId} className="flex items-center gap-3 p-4"><span className="h-8 w-1 rounded-full" style={{ background: s.color }} /><span className="min-w-0 flex-1"><span className="block font-medium">{s.subjectName}</span><span className="text-xs text-slate-500">coef. {s.coefficient} · classe {fmtNum(s.classAverage)}</span></span>
              <span className={`text-lg font-bold tabular-nums ${gradeColor(s.average, r.scale)}`}>{fmtNum(s.average)}</span></li>))}</ul>
        </>
      )}
    </>
  );
}

export function StudentSchedule() {
  const me = useMe();
  const tt = useQuery({ queryKey: ['student-tt'], queryFn: () => api.get<{ id: string; dayOfWeek: number; startTime: string; endTime: string; subjectName: string; color: string; room: string | null; teacherName?: string }[]>('/student/timetable'), enabled: me.space.features.timetable });
  const hw = useQuery({ queryKey: ['student-hw'], queryFn: () => api.get<{ homework: { id: string; title: string; description: string | null; dueDate: string; subjectName: string; color: string; attachments: { id: string; filename: string }[] }[] }>('/student/homework'), enabled: me.space.features.homework });
  const toast = useToast();
  return (
    <div className="space-y-6">
      {me.space.features.homework && <section>
        <h1 className="mb-3 text-xl font-semibold">Devoirs</h1>
        {!hw.data ? <Spinner /> : !hw.data.homework.length ? <div className="card"><Empty>Aucun devoir.</Empty></div> : <ul className="space-y-2">{hw.data.homework.map((h) => (
          <li key={h.id} className="card p-4"><div className="flex items-start gap-3"><span className="mt-1 size-2.5 shrink-0 rounded-full" style={{ background: h.color }} /><div className="min-w-0 flex-1">
            <div className="text-xs text-slate-500">{h.subjectName} · pour le {fmtDate(h.dueDate, { weekday: 'long', day: 'numeric', month: 'long' })}</div><div className="font-medium">{h.title}</div>
            {h.description && <p className="mt-1 whitespace-pre-line text-sm text-slate-600">{h.description}</p>}
            {h.attachments.map((a) => <button key={a.id} className="mt-2 inline-flex items-center gap-1.5 text-sm text-brand-700" onClick={() => openFile(`/files/${a.id}`).catch((e) => toast('error', e.message))}><Download className="size-4" />{a.filename}</button>)}</div></div></li>))}</ul>}
      </section>}
      {me.space.features.timetable && <section>
        <h2 className="mb-3 text-xl font-semibold">Emploi du temps</h2>
        {!tt.data ? <Spinner /> : <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{[1, 2, 3, 4, 5, 6].map((d) => {
          const slots = tt.data!.filter((t) => t.dayOfWeek === d);
          if (!slots.length) return null;
          return <div key={d} className="card p-4"><div className="mb-2 font-semibold">{DAYS[d]}</div><ol className="space-y-1.5">{slots.map((t) => (
            <li key={t.id} className="flex items-center gap-2 text-sm"><span className="w-24 text-xs tabular-nums text-slate-500">{t.startTime.slice(0, 5)}–{t.endTime.slice(0, 5)}</span><span className="h-5 w-1 rounded-full" style={{ background: t.color }} /><span className="truncate">{t.subjectName}</span></li>))}</ol></div>;
        })}</div>}
      </section>}
    </div>
  );
}

export function StudentAccount() {
  const me = useMe();
  const { logout } = useAuth();
  const nav = useNavigate();
  return (
    <div className="mx-auto max-w-lg space-y-5">
      <div className="card flex items-center gap-4 p-5"><span className="grid size-14 place-items-center rounded-full bg-brand-600 text-xl font-bold text-white">{me.firstName[0]}</span>
        <div><div className="text-lg font-semibold">{me.firstName} {me.lastName}</div><div className="text-sm text-slate-500">{me.className} · matricule {me.matricule}</div><div className="text-xs text-slate-500">{me.school.name}</div></div></div>
      <ChangePasswordPage />
      <button className="btn-secondary w-full text-red-600" onClick={() => { logout(); nav('/connexion'); }}><LogOut className="size-4" />Se déconnecter</button>
      <p className="text-center text-xs text-slate-500"><User className="mr-1 inline size-3" />Ton compte est personnel : ne communique jamais ton mot de passe.</p>
    </div>
  );
}
