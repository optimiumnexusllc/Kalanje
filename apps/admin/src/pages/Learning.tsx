/** Espace élève côté établissement : cours et leçons, exercices (éditeur de questions, résultats), auto-évaluations, comptes élèves, réglages. */
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown, ArrowUp, BarChart3, BookOpen, CheckCircle2, Copy, Eye, FileDown, GraduationCap, KeyRound, ListChecks, Plus, Printer, Settings2, Target, Trash2, UserCheck, Users,
} from 'lucide-react';
import { api } from '../lib/api';
import { useAuth, isAdmin } from '../lib/auth';
import { fmtDateTime } from '../lib/format';
import { useClasses, useCurrentYear } from '../lib/hooks';
import { downloadCsv } from '../lib/csv';
import { Badge, Card, Confirm, Empty, ErrorBox, Field, Modal, PageHeader, Spinner, Stat, Tabs, useToast } from '../components/ui';

type CS = { id: string; classId: string; className: string; level: string; subjectName: string; subjectCode: string; color: string };
type Course = { id: string; classSubjectId: string; title: string; description: string; color: string | null; status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED'; lessons: number; learners: number; className: string; subjectName: string; subjectColor: string; updatedAt: string };
type Lesson = { id: string; title: string; content: string; videoUrl: string | null; durationMin: number | null; position: number; published: boolean };
type Quiz = { id: string; classSubjectId: string; courseId: string | null; title: string; description: string; kind: 'PRACTICE' | 'ASSESSED' | 'SELF_EVAL'; status: 'DRAFT' | 'PUBLISHED' | 'CLOSED'; settings: QSettings;
  className: string; subjectName: string; subjectColor: string; questions: number; points: number; participants: number; avgPercent: number | null };
type QSettings = { maxAttempts?: number; timeLimitMin?: number; shuffleQuestions?: boolean; showCorrection?: string; scoring?: string; passPercent?: number; opensAt?: string | null; closesAt?: string | null };
type QType = 'SINGLE' | 'MULTIPLE' | 'TRUE_FALSE' | 'NUMERIC' | 'SHORT_TEXT';
type QDraft = { id?: string; type: QType; prompt: string; choices: string[]; answer: unknown; points: number; explanation: string; competency: string | null };
type Overview = { courses: number; lessons: number; quizzes: number; attempts: number; avgPercent: number | null; activeStudents: number; accounts: number; space: { label: { space: string; many: string } } };

const STATUS = { DRAFT: { l: 'Brouillon', t: 'gray' }, PUBLISHED: { l: 'Publié', t: 'green' }, ARCHIVED: { l: 'Archivé', t: 'gray' }, CLOSED: { l: 'Fermé', t: 'amber' } } as const;
const KIND = { PRACTICE: 'Entraînement', ASSESSED: 'Évalué', SELF_EVAL: 'Auto-évaluation' };
const QTYPE: Record<QType, string> = { SINGLE: 'Choix unique', MULTIPLE: 'Choix multiples', TRUE_FALSE: 'Vrai / faux', NUMERIC: 'Numérique', SHORT_TEXT: 'Réponse courte' };

export function LearningPage() {
  const { user } = useAuth();
  const admin = isAdmin(user);
  const [tab, setTab] = useState<'courses' | 'quizzes' | 'self' | 'accounts' | 'settings'>('courses');
  const ov = useQuery({ queryKey: ['learn-ov'], queryFn: () => api.get<Overview>('/learning/overview') });
  const label = ov.data?.space.label.space ?? 'Espace élève';
  return (
    <>
      <PageHeader title={label} subtitle="Cours en ligne, exercices corrigés automatiquement et auto-évaluation : les élèves révisent à leur rythme, vous suivez leurs progrès." />
      <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Cours publiés" value={ov.data?.courses ?? '—'} hint={`${ov.data?.lessons ?? 0} leçons`} icon={<BookOpen className="size-5" />} />
        <Stat label="Exercices" value={ov.data?.quizzes ?? '—'} hint={`${ov.data?.attempts ?? 0} copies corrigées`} icon={<ListChecks className="size-5" />} tone="amber" />
        <Stat label="Réussite moyenne" value={ov.data?.avgPercent != null ? `${ov.data.avgPercent} %` : '—'} icon={<BarChart3 className="size-5" />} tone="green" />
        <Stat label="Comptes actifs" value={ov.data?.accounts ?? '—'} hint={`${ov.data?.activeStudents ?? 0} actif(s) cette semaine`} icon={<UserCheck className="size-5" />} />
      </div>
      <div className="mb-4"><Tabs value={tab} onChange={setTab} items={[
        { value: 'courses', label: 'Cours' }, { value: 'quizzes', label: 'Exercices' }, { value: 'self', label: 'Auto-évaluations' },
        ...(admin ? [{ value: 'accounts' as const, label: 'Comptes' }, { value: 'settings' as const, label: 'Réglages' }] : []),
      ]} /></div>
      {tab === 'courses' && <CoursesTab />}
      {tab === 'quizzes' && <QuizzesTab />}
      {tab === 'self' && <SelfTab />}
      {tab === 'accounts' && <AccountsTab />}
      {tab === 'settings' && <SettingsTab />}
    </>
  );
}

function useCS() { return useQuery({ queryKey: ['learn-cs'], queryFn: () => api.get<CS[]>('/learning/class-subjects') }); }
function CSSelect({ value, onChange, all }: { value: string; onChange: (v: string) => void; all?: boolean }) {
  const cs = useCS();
  const groups = useMemo(() => [...new Set((cs.data ?? []).map((c) => c.className))], [cs.data]);
  return <select aria-label="Matière et classe" className="input w-72" value={value} onChange={(e) => onChange(e.target.value)}>
    {all && <option value="">Toutes mes matières</option>}
    {groups.map((g) => <optgroup key={g} label={g}>{cs.data!.filter((c) => c.className === g).map((c) => <option key={c.id} value={c.id}>{c.subjectName} — {c.className}</option>)}</optgroup>)}
  </select>;
}

// ─── Cours ───
function CoursesTab() {
  const qc = useQueryClient();
  const [cs, setCs] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [create, setCreate] = useState(false);
  const q = useQuery({ queryKey: ['learn-courses', cs], queryFn: () => api.get<Course[]>(`/learning/courses${cs ? `?classSubjectId=${cs}` : ''}`) });
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3"><CSSelect value={cs} onChange={setCs} all /><button className="btn-primary ml-auto" onClick={() => setCreate(true)}><Plus className="size-4" />Nouveau cours</button></div>
      {q.isLoading ? <Spinner /> : !q.data?.length ? <Card><Empty icon={<BookOpen className="size-8 text-slate-300" />}>Aucun cours. Créez un chapitre, puis ajoutez ses leçons (texte, vidéo, documents).</Empty></Card> : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{q.data.map((c) => (
          <button key={c.id} onClick={() => setOpen(c.id)} className="card overflow-hidden text-left transition hover:shadow-md">
            <div className="h-2" style={{ background: c.color ?? c.subjectColor }} />
            <div className="p-4">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500"><span>{c.subjectName} · {c.className}</span><Badge tone={STATUS[c.status].t}>{STATUS[c.status].l}</Badge></div>
              <div className="mt-1 font-semibold text-slate-900">{c.title}</div>
              <p className="mt-1 line-clamp-2 text-sm text-slate-500">{c.description}</p>
              <div className="mt-3 flex gap-4 text-xs text-slate-500"><span>{c.lessons} leçon(s)</span><span>{c.learners} élève(s) l’ont suivi</span></div>
            </div>
          </button>))}</div>
      )}
      {create && <CourseCreate defaultCs={cs} onClose={(id) => { setCreate(false); qc.invalidateQueries({ queryKey: ['learn-courses'] }); if (id) setOpen(id); }} />}
      {open && <CourseEditor id={open} onClose={() => { setOpen(null); qc.invalidateQueries({ queryKey: ['learn-courses'] }); qc.invalidateQueries({ queryKey: ['learn-ov'] }); }} />}
    </>
  );
}

function CourseCreate({ defaultCs, onClose }: { defaultCs: string; onClose: (id?: string) => void }) {
  const cs = useCS();
  const [f, setF] = useState({ classSubjectId: defaultCs, title: '', description: '' });
  useEffect(() => { if (!f.classSubjectId && cs.data?.[0]) setF((x) => ({ ...x, classSubjectId: cs.data![0].id })); }, [cs.data, f.classSubjectId]);
  const m = useMutation({ mutationFn: () => api.post<{ id: string }>('/learning/courses', f), onSuccess: (r) => onClose(r.id) });
  return (
    <Modal open onClose={() => onClose()} title="Nouveau cours" footer={<><button className="btn-secondary" onClick={() => onClose()}>Annuler</button><button className="btn-primary" disabled={!f.title || m.isPending} onClick={() => m.mutate()}>Créer</button></>}>
      <div className="space-y-4">
        <Field label="Matière et classe"><CSSelect value={f.classSubjectId} onChange={(v) => setF({ ...f, classSubjectId: v })} /></Field>
        <Field label="Titre du chapitre"><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="ex. Fonctions affines" /></Field>
        <Field label="Présentation"><textarea className="input" rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <ErrorBox error={m.error} />
      </div>
    </Modal>
  );
}

function CourseEditor({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['learn-course', id], queryFn: () => api.get<Course & { lessons: Lesson[]; quizzes: { id: string; title: string; status: string }[] }>(`/learning/courses/${id}`) });
  const [sel, setSel] = useState<string | 'new' | null>(null);
  const [del, setDel] = useState(false);
  const inv = () => qc.invalidateQueries({ queryKey: ['learn-course', id] });
  const patch = useMutation({ mutationFn: (b: Partial<Course>) => api.patch(`/learning/courses/${id}`, b), onSuccess: () => { inv(); toast('success', 'Cours mis à jour'); } });
  const remove = useMutation({ mutationFn: () => api.del(`/learning/courses/${id}`), onSuccess: onClose });
  const move = useMutation({ mutationFn: async ({ a, b }: { a: Lesson; b: Lesson }) => { await api.patch(`/learning/lessons/${a.id}`, { position: b.position }); await api.patch(`/learning/lessons/${b.id}`, { position: a.position }); }, onSuccess: inv });
  if (!q.data) return <Modal open onClose={onClose} title="Cours" wide><Spinner /></Modal>;
  const c = q.data;
  const lessons = [...c.lessons].sort((a, b) => a.position - b.position).map((l, i) => ({ ...l, position: l.position === i ? l.position : i }));
  const cur = sel === 'new' ? null : lessons.find((l) => l.id === sel) ?? null;
  return (
    <Modal open onClose={onClose} wide title={c.title}
      footer={<><button className="btn-ghost mr-auto text-red-600" onClick={() => setDel(true)}><Trash2 className="size-4" />Supprimer</button>
        {c.status !== 'PUBLISHED' ? <button className="btn-primary" onClick={() => patch.mutate({ status: 'PUBLISHED' })}><CheckCircle2 className="size-4" />Publier pour les élèves</button>
          : <button className="btn-secondary" onClick={() => patch.mutate({ status: 'DRAFT' })}>Repasser en brouillon</button>}</>}>
      <div className="grid gap-5 lg:grid-cols-[240px_1fr]">
        <div>
          <div className="mb-2 flex items-center justify-between"><span className="text-xs font-semibold uppercase text-slate-500">Leçons</span><Badge tone={STATUS[c.status].t}>{STATUS[c.status].l}</Badge></div>
          <ol className="space-y-1">{lessons.map((l, i) => (
            <li key={l.id} className={`group flex items-center gap-1 rounded-lg px-2 py-2 text-sm ${sel === l.id ? 'bg-brand-50 font-semibold text-brand-800' : 'hover:bg-slate-50'}`}>
              <button className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => setSel(l.id)}><span className="text-xs text-slate-500">{i + 1}.</span><span className="truncate">{l.title}</span>{!l.published && <Eye className="size-3 text-slate-300" />}</button>
              <button className="invisible p-0.5 group-hover:visible" disabled={i === 0} onClick={() => move.mutate({ a: l, b: lessons[i - 1] })} aria-label="Monter"><ArrowUp className="size-3" /></button>
              <button className="invisible p-0.5 group-hover:visible" disabled={i === lessons.length - 1} onClick={() => move.mutate({ a: l, b: lessons[i + 1] })} aria-label="Descendre"><ArrowDown className="size-3" /></button>
            </li>))}</ol>
          <button className="btn-secondary mt-2 w-full" onClick={() => setSel('new')}><Plus className="size-4" />Ajouter une leçon</button>
          {!!c.quizzes.length && <div className="mt-4"><div className="mb-1 text-xs font-semibold uppercase text-slate-500">Exercices liés</div>{c.quizzes.map((z) => <div key={z.id} className="truncate px-2 py-1 text-sm text-slate-600">• {z.title}</div>)}</div>}
        </div>
        <div>{sel ? <LessonForm key={sel} courseId={id} lesson={cur} position={lessons.length} onSaved={(lid) => { inv(); setSel(lid); }} onDeleted={() => { inv(); setSel(null); }} />
          : <div className="space-y-4">
            <Field label="Titre"><input className="input" defaultValue={c.title} onBlur={(e) => e.target.value !== c.title && patch.mutate({ title: e.target.value })} /></Field>
            <Field label="Présentation"><textarea className="input" rows={3} defaultValue={c.description} onBlur={(e) => e.target.value !== c.description && patch.mutate({ description: e.target.value })} /></Field>
            <Field label="Couleur"><input type="color" className="h-9 w-20 rounded" defaultValue={c.color ?? c.subjectColor} onBlur={(e) => patch.mutate({ color: e.target.value })} /></Field>
            <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-600">Sélectionnez une leçon à gauche pour la modifier. À la publication, les élèves de la classe reçoivent une notification.</p>
          </div>}</div>
      </div>
      <Confirm open={del} danger title="Supprimer ce cours ?" message="Ses leçons et la progression des élèves seront supprimées." busy={remove.isPending} onClose={() => setDel(false)} onConfirm={() => remove.mutate()} />
    </Modal>
  );
}

function LessonForm({ courseId, lesson, position, onSaved, onDeleted }: { courseId: string; lesson: Lesson | null; position: number; onSaved: (id: string) => void; onDeleted: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ title: lesson?.title ?? '', content: lesson?.content ?? '', videoUrl: lesson?.videoUrl ?? '', durationMin: lesson?.durationMin ?? 15, published: lesson?.published ?? true });
  const [preview, setPreview] = useState(false);
  const save = useMutation({ mutationFn: () => { const b = { ...f, videoUrl: f.videoUrl || null, durationMin: f.durationMin || null }; return lesson ? api.patch<Lesson>(`/learning/lessons/${lesson.id}`, b) : api.post<Lesson>(`/learning/courses/${courseId}/lessons`, { ...b, position }); },
    onSuccess: (l) => { toast('success', 'Leçon enregistrée'); onSaved(l.id); } });
  const del = useMutation({ mutationFn: () => api.del(`/learning/lessons/${lesson!.id}`), onSuccess: onDeleted });
  const insert = (s: string) => setF({ ...f, content: `${f.content}${f.content.endsWith('\n') || !f.content ? '' : '\n'}${s}` });
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-[1fr_120px]"><Field label="Titre de la leçon"><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label="Durée (min)"><input className="input" type="number" min={1} value={f.durationMin ?? ''} onChange={(e) => setF({ ...f, durationMin: Number(e.target.value) })} /></Field></div>
      <div>
        <div className="mb-1 flex items-center gap-1">
          <span className="label mb-0 mr-auto">Contenu</span>
          {[['Titre', '## Titre\n'], ['Gras', '**texte important**'], ['Liste', '- point 1\n- point 2\n'], ['Encadré', '> À retenir : …\n'], ['Lien', '[texte](https://…)']].map(([l, s]) => <button key={l} type="button" className="btn-ghost px-2 py-0.5 text-xs" onClick={() => insert(s)}>{l}</button>)}
          <button type="button" className={`btn-ghost px-2 py-0.5 text-xs ${preview ? 'bg-slate-100' : ''}`} onClick={() => setPreview(!preview)}><Eye className="size-3.5" />Aperçu</button>
        </div>
        {preview ? <div className="min-h-64 rounded-lg border border-slate-200 p-4 text-sm"><MarkdownLite source={f.content} /></div>
          : <textarea aria-label="Contenu de la leçon (Markdown)" className="input min-h-64 font-mono text-[13px]" value={f.content} onChange={(e) => setF({ ...f, content: e.target.value })} placeholder={'## Introduction\n\nTexte de la leçon. **Gras**, *italique*, listes avec « - ».'} />}
      </div>
      <Field label="Vidéo (lien HTTPS, facultatif)" hint="YouTube, Vimeo ou serveur de l’établissement"><input className="input" value={f.videoUrl} onChange={(e) => setF({ ...f, videoUrl: e.target.value })} placeholder="https://…" /></Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.published} onChange={(e) => setF({ ...f, published: e.target.checked })} />Visible par les élèves (une fois le cours publié)</label>
      {lesson && <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-slate-300 p-3 text-sm text-slate-600 hover:bg-slate-50">
        <FileDown className="size-4 rotate-180" /><span className="flex-1">Joindre des documents à la leçon (PDF, images, audio — 5 max.)</span>
        <input type="file" multiple className="hidden" onChange={async (e) => {
          const files = [...(e.target.files ?? [])].slice(0, 5);
          if (!files.length) return;
          const fd = new FormData(); fd.append('ownerType', 'lesson'); fd.append('ownerId', lesson.id); files.forEach((x) => fd.append('files', x));
          try { await api.post('/files', fd); toast('success', `${files.length} document(s) joint(s)`); } catch (err) { toast('error', (err as Error).message); }
          e.target.value = '';
        }} /></label>}
      <ErrorBox error={save.error} />
      <div className="flex gap-2">{lesson && <button className="btn-ghost text-red-600" onClick={() => del.mutate()}><Trash2 className="size-4" />Supprimer</button>}<button className="btn-primary ml-auto" disabled={!f.title || save.isPending} onClick={() => save.mutate()}>Enregistrer la leçon</button></div>
    </div>
  );
}

/** Aperçu simplifié (titres, gras, listes, citations) — identique au rendu élève pour l'essentiel. */
function MarkdownLite({ source }: { source: string }) {
  return <div className="space-y-2">{source.split(/\n{2,}/).map((b, i) => {
    const t = b.trim();
    const fmt = (s: string) => s.split(/(\*\*[^*]+\*\*)/).map((p, j) => p.startsWith('**') ? <strong key={j}>{p.slice(2, -2)}</strong> : <span key={j}>{p}</span>);
    if (t.startsWith('## ')) return <h3 key={i} className="text-base font-semibold">{t.slice(3)}</h3>;
    if (t.startsWith('# ')) return <h2 key={i} className="text-lg font-semibold">{t.slice(2)}</h2>;
    if (t.startsWith('>')) return <blockquote key={i} className="border-l-4 border-brand-300 bg-brand-50 px-3 py-1">{fmt(t.replace(/^>\s?/gm, ''))}</blockquote>;
    if (/^[-*]\s/.test(t)) return <ul key={i} className="list-disc pl-5">{t.split('\n').map((l, j) => <li key={j}>{fmt(l.replace(/^[-*]\s+/, ''))}</li>)}</ul>;
    return <p key={i} className="whitespace-pre-line">{fmt(t)}</p>;
  })}</div>;
}

// ─── Exercices ───
function QuizzesTab() {
  const qc = useQueryClient();
  const [cs, setCs] = useState('');
  const [edit, setEdit] = useState<string | 'new' | null>(null);
  const [results, setResults] = useState<Quiz | null>(null);
  const q = useQuery({ queryKey: ['learn-quizzes', cs], queryFn: () => api.get<Quiz[]>(`/learning/quizzes${cs ? `?classSubjectId=${cs}` : ''}`) });
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3"><CSSelect value={cs} onChange={setCs} all /><button className="btn-primary ml-auto" onClick={() => setEdit('new')}><Plus className="size-4" />Nouvel exercice</button></div>
      <Card padded={false}>
        {q.isLoading ? <Spinner /> : !q.data?.length ? <Empty icon={<ListChecks className="size-8 text-slate-300" />}>Aucun exercice. QCM, vrai/faux, réponses numériques ou courtes : la correction est automatique.</Empty> : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50/60"><tr><th className="th">Exercice</th><th className="th">Classe</th><th className="th">Type</th><th className="th text-center">Questions</th><th className="th text-center">Participants</th><th className="th text-center">Réussite</th><th className="th">Statut</th><th className="th" /></tr></thead>
            <tbody className="divide-y divide-slate-100">{q.data.map((z) => (
              <tr key={z.id} className="hover:bg-slate-50">
                <td className="td"><div className="flex items-center gap-2"><span className="size-2.5 rounded-full" style={{ background: z.subjectColor }} /><span className="font-medium">{z.title}</span></div><div className="text-xs text-slate-500">{z.subjectName}</div></td>
                <td className="td text-slate-600">{z.className}</td><td className="td">{KIND[z.kind]}</td>
                <td className="td text-center tabular-nums">{z.questions}</td><td className="td text-center tabular-nums">{z.participants}</td>
                <td className="td text-center">{z.avgPercent != null ? <span className={`font-semibold ${z.avgPercent >= 50 ? 'text-emerald-700' : 'text-red-600'}`}>{z.avgPercent} %</span> : '—'}</td>
                <td className="td"><Badge tone={STATUS[z.status].t}>{STATUS[z.status].l}</Badge></td>
                <td className="td"><div className="flex justify-end gap-1"><button className="btn-ghost px-2 py-1 text-xs" onClick={() => setResults(z)}><BarChart3 className="size-3.5" />Résultats</button><button className="btn-ghost px-2 py-1 text-xs" onClick={() => setEdit(z.id)}>Modifier</button></div></td>
              </tr>))}</tbody>
          </table>
        )}
      </Card>
      {edit && <QuizEditor id={edit === 'new' ? null : edit} defaultCs={cs} onClose={() => { setEdit(null); qc.invalidateQueries({ queryKey: ['learn-quizzes'] }); qc.invalidateQueries({ queryKey: ['learn-ov'] }); }} />}
      {results && <QuizResults quiz={results} onClose={() => setResults(null)} />}
    </>
  );
}

const blank = (type: QType): QDraft => ({ type, prompt: '', choices: type === 'SINGLE' || type === 'MULTIPLE' ? ['', ''] : [], answer: type === 'SINGLE' ? 0 : type === 'MULTIPLE' ? [0] : type === 'TRUE_FALSE' ? true : type === 'NUMERIC' ? { value: 0, tolerance: 0 } : [''], points: 1, explanation: '', competency: null });
function QuizEditor({ id, defaultCs, onClose }: { id: string | null; defaultCs: string; onClose: () => void }) {
  const toast = useToast();
  const cs = useCS();
  const q = useQuery({ queryKey: ['learn-quiz', id], queryFn: () => api.get<Quiz & { questions: QDraft[] }>(`/learning/quizzes/${id}`), enabled: !!id });
  const courses = useQuery({ queryKey: ['learn-courses', ''], queryFn: () => api.get<Course[]>('/learning/courses') });
  const [meta, setMeta] = useState<{ classSubjectId: string; courseId: string | null; title: string; description: string; kind: Quiz['kind']; settings: QSettings } | null>(null);
  const [qs, setQs] = useState<QDraft[]>([]);
  useEffect(() => {
    if (id && q.data && !meta) { setMeta({ classSubjectId: q.data.classSubjectId, courseId: q.data.courseId, title: q.data.title, description: q.data.description, kind: q.data.kind, settings: q.data.settings }); setQs(q.data.questions); }
    if (!id && !meta && cs.data) setMeta({ classSubjectId: defaultCs || cs.data[0]?.id || '', courseId: null, title: '', description: '', kind: 'PRACTICE', settings: { maxAttempts: 3, timeLimitMin: 0, showCorrection: 'IMMEDIATE', scoring: 'BEST', passPercent: 50, shuffleQuestions: true } });
  }, [id, q.data, cs.data, meta, defaultCs]);
  const save = useMutation({
    mutationFn: async (publish: boolean) => {
      const m = meta!;
      const body = { title: m.title, description: m.description, kind: m.kind, courseId: m.courseId, settings: m.settings };
      const quiz = id ? await api.patch<Quiz>(`/learning/quizzes/${id}`, body) : await api.post<Quiz>('/learning/quizzes', { ...body, classSubjectId: m.classSubjectId });
      await api.put(`/learning/quizzes/${quiz.id}/questions`, qs.map((x) => ({ ...x, competency: x.competency || null, ...(x.type === 'SINGLE' || x.type === 'MULTIPLE' ? {} : { choices: undefined }) })));
      if (publish) await api.patch(`/learning/quizzes/${quiz.id}`, { status: 'PUBLISHED' });
      return quiz;
    },
    onSuccess: (_r, publish) => { toast('success', publish ? 'Exercice publié' : 'Exercice enregistré'); onClose(); },
  });
  if (!meta) return <Modal open onClose={onClose} title="Exercice" wide><Spinner /></Modal>;
  const set = (i: number, p: Partial<QDraft>) => setQs(qs.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const s = meta.settings;
  const total = qs.reduce((t, x) => t + (x.points || 0), 0);
  return (
    <Modal open onClose={onClose} wide title={id ? `Modifier « ${meta.title} »` : 'Nouvel exercice'}
      footer={<><span className="mr-auto text-sm text-slate-500">{qs.length} question(s) · {total} point(s)</span><button className="btn-secondary" disabled={save.isPending} onClick={() => save.mutate(false)}>Enregistrer</button>
        {q.data?.status !== 'PUBLISHED' && <button className="btn-primary" disabled={save.isPending || !qs.length || !meta.title} onClick={() => save.mutate(true)}>Enregistrer et publier</button>}</>}>
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          {!id && <Field label="Matière et classe"><CSSelect value={meta.classSubjectId} onChange={(v) => setMeta({ ...meta, classSubjectId: v, courseId: null })} /></Field>}
          <Field label="Titre"><input className="input" value={meta.title} onChange={(e) => setMeta({ ...meta, title: e.target.value })} /></Field>
          <Field label="Chapitre (facultatif)"><select className="input" value={meta.courseId ?? ''} onChange={(e) => setMeta({ ...meta, courseId: e.target.value || null })}><option value="">—</option>{courses.data?.filter((c) => c.classSubjectId === meta.classSubjectId).map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</select></Field>
          <Field label="Type"><select className="input" value={meta.kind} onChange={(e) => setMeta({ ...meta, kind: e.target.value as Quiz['kind'] })}>{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Consigne" className="sm:col-span-2"><textarea className="input" rows={2} value={meta.description} onChange={(e) => setMeta({ ...meta, description: e.target.value })} /></Field>
        </div>
        <details className="rounded-xl border border-slate-200 p-4" open={!id}>
          <summary className="cursor-pointer text-sm font-semibold"><Settings2 className="mr-1 inline size-4" />Règles de l’exercice</summary>
          <div className="mt-3 grid gap-4 sm:grid-cols-3">
            <Field label="Tentatives (0 = illimité)"><input className="input" type="number" min={0} max={20} value={s.maxAttempts ?? 3} onChange={(e) => setMeta({ ...meta, settings: { ...s, maxAttempts: Number(e.target.value) } })} /></Field>
            <Field label="Durée en minutes (0 = libre)"><input className="input" type="number" min={0} max={300} value={s.timeLimitMin ?? 0} onChange={(e) => setMeta({ ...meta, settings: { ...s, timeLimitMin: Number(e.target.value) } })} /></Field>
            <Field label="Seuil de réussite (%)"><input className="input" type="number" min={0} max={100} value={s.passPercent ?? 50} onChange={(e) => setMeta({ ...meta, settings: { ...s, passPercent: Number(e.target.value) } })} /></Field>
            <Field label="Corrigé visible"><select className="input" value={s.showCorrection ?? 'IMMEDIATE'} onChange={(e) => setMeta({ ...meta, settings: { ...s, showCorrection: e.target.value } })}><option value="IMMEDIATE">Immédiatement</option><option value="AFTER_LAST_ATTEMPT">Après la dernière tentative</option><option value="AFTER_CLOSE">À la fermeture</option><option value="NEVER">Jamais</option></select></Field>
            <Field label="Note retenue"><select className="input" value={s.scoring ?? 'BEST'} onChange={(e) => setMeta({ ...meta, settings: { ...s, scoring: e.target.value } })}><option value="BEST">Meilleure tentative</option><option value="LAST">Dernière tentative</option><option value="AVERAGE">Moyenne</option></select></Field>
            <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={s.shuffleQuestions ?? true} onChange={(e) => setMeta({ ...meta, settings: { ...s, shuffleQuestions: e.target.checked } })} />Questions dans le désordre</label>
            <Field label="Ouverture"><input className="input" type="datetime-local" value={s.opensAt ? s.opensAt.slice(0, 16) : ''} onChange={(e) => setMeta({ ...meta, settings: { ...s, opensAt: e.target.value ? new Date(e.target.value).toISOString() : null } })} /></Field>
            <Field label="Fermeture"><input className="input" type="datetime-local" value={s.closesAt ? s.closesAt.slice(0, 16) : ''} onChange={(e) => setMeta({ ...meta, settings: { ...s, closesAt: e.target.value ? new Date(e.target.value).toISOString() : null } })} /></Field>
          </div>
        </details>
        <ol className="space-y-3">{qs.map((x, i) => (
          <li key={i} className="rounded-xl border border-slate-200 p-4">
            <div className="mb-2 flex items-center gap-2"><span className="grid size-6 place-items-center rounded-full bg-slate-900 text-xs font-bold text-white">{i + 1}</span><Badge tone="blue">{QTYPE[x.type]}</Badge>
              <input className="input ml-auto w-20" type="number" step="0.5" min={0.25} value={x.points} onChange={(e) => set(i, { points: Number(e.target.value) })} aria-label="Points" /><span className="text-xs text-slate-500">pt</span>
              <button className="btn-ghost p-1" disabled={i === 0} onClick={() => { const a = [...qs]; [a[i - 1], a[i]] = [a[i], a[i - 1]]; setQs(a); }} aria-label="Monter"><ArrowUp className="size-4" /></button>
              <button className="btn-ghost p-1 text-red-600" onClick={() => setQs(qs.filter((_, j) => j !== i))} aria-label="Supprimer"><Trash2 className="size-4" /></button></div>
            <textarea aria-label="Énoncé de la question" className="input" rows={2} placeholder="Énoncé de la question" value={x.prompt} onChange={(e) => set(i, { prompt: e.target.value })} />
            {(x.type === 'SINGLE' || x.type === 'MULTIPLE') && <div className="mt-2 space-y-1.5">{x.choices.map((c, k) => {
              const good = x.type === 'SINGLE' ? x.answer === k : (x.answer as number[]).includes(k);
              return <div key={k} className="flex items-center gap-2">
                <input type={x.type === 'SINGLE' ? 'radio' : 'checkbox'} checked={good} onChange={() => set(i, { answer: x.type === 'SINGLE' ? k : good ? (x.answer as number[]).filter((v) => v !== k) : [...(x.answer as number[]), k] })} aria-label="Bonne réponse" />
                <input aria-label="Texte du choix" className={`input ${good ? 'border-emerald-400 bg-emerald-50/50' : ''}`} value={c} placeholder={`Choix ${String.fromCharCode(65 + k)}`} onChange={(e) => set(i, { choices: x.choices.map((v, j) => (j === k ? e.target.value : v)) })} />
                {x.choices.length > 2 && <button className="btn-ghost p-1" aria-label="Supprimer ce choix" onClick={() => set(i, { choices: x.choices.filter((_, j) => j !== k), answer: x.type === 'SINGLE' ? 0 : (x.answer as number[]).filter((v) => v !== k).map((v) => (v > k ? v - 1 : v)) })}><Trash2 className="size-3.5" /></button>}</div>;
            })}{x.choices.length < 8 && <button className="text-xs font-medium text-brand-700" onClick={() => set(i, { choices: [...x.choices, ''] })}>+ Ajouter un choix</button>}<p className="text-xs text-slate-500">Cochez la ou les bonnes réponses.</p></div>}
            {x.type === 'TRUE_FALSE' && <div className="mt-2 flex gap-2">{[true, false].map((v) => <button key={String(v)} className={`rounded-lg border px-4 py-1.5 text-sm ${x.answer === v ? 'border-emerald-500 bg-emerald-50 font-semibold' : 'border-slate-200'}`} onClick={() => set(i, { answer: v })}>{v ? 'Vrai' : 'Faux'}</button>)}</div>}
            {x.type === 'NUMERIC' && <div className="mt-2 flex gap-3"><Field label="Réponse"><input className="input w-36" type="number" step="any" value={(x.answer as { value: number }).value} onChange={(e) => set(i, { answer: { ...(x.answer as object), value: Number(e.target.value) } })} /></Field>
              <Field label="Tolérance ±"><input className="input w-28" type="number" step="any" min={0} value={(x.answer as { tolerance?: number }).tolerance ?? 0} onChange={(e) => set(i, { answer: { ...(x.answer as object), tolerance: Number(e.target.value) } })} /></Field></div>}
            {x.type === 'SHORT_TEXT' && <Field label="Réponses acceptées (une par ligne ; majuscules et accents ignorés)" className="mt-2"><textarea className="input" rows={2} value={(x.answer as string[]).join('\n')} onChange={(e) => set(i, { answer: e.target.value.split('\n') })} /></Field>}
            <div className="mt-2 grid gap-2 sm:grid-cols-2"><input aria-label="Explication du corrigé" className="input" placeholder="Explication du corrigé (facultatif)" value={x.explanation} onChange={(e) => set(i, { explanation: e.target.value })} />
              <input aria-label="Compétence visée" className="input" placeholder="Compétence visée (ex. Calculer une image)" value={x.competency ?? ''} onChange={(e) => set(i, { competency: e.target.value })} /></div>
          </li>))}</ol>
        <div className="flex flex-wrap gap-2">{(Object.keys(QTYPE) as QType[]).map((t) => <button key={t} className="btn-secondary py-1.5 text-sm" onClick={() => setQs([...qs, blank(t)])}><Plus className="size-4" />{QTYPE[t]}</button>)}</div>
        <ErrorBox error={save.error} />
      </div>
    </Modal>
  );
}

function QuizResults({ quiz, onClose }: { quiz: Quiz; onClose: () => void }) {
  const toast = useToast();
  const { year } = useCurrentYear();
  const r = useQuery({ queryKey: ['learn-results', quiz.id], queryFn: () => api.get<{ students: { studentId: string; name: string; matricule: string; attempts: number; percent: number | null; lastAt: string | null; inProgress: boolean }[]; questions: { id: string; prompt: string; competency: string | null; answered: number; successRate: number | null }[] }>(`/learning/quizzes/${quiz.id}/results`) });
  const [period, setPeriod] = useState('');
  const toGrades = useMutation({ mutationFn: () => api.post<{ graded: number; missing: number }>(`/learning/quizzes/${quiz.id}/to-assessment`, { periodId: period || year?.periods.find((p) => !p.isClosed)?.id }),
    onSuccess: (x) => toast('success', `Évaluation créée en brouillon dans « Notes » : ${x.graded} note(s), ${x.missing} absent(s)`), onError: (e) => toast('error', (e as Error).message) });
  const data = r.data;
  return (
    <Modal open onClose={onClose} wide title={`Résultats — ${quiz.title}`}
      footer={<><select aria-label="Période du carnet de notes" className="input mr-auto w-48" value={period} onChange={(e) => setPeriod(e.target.value)}><option value="">Période en cours</option>{year?.periods.filter((p) => !p.isClosed).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <button className="btn-secondary" onClick={() => data && downloadCsv(`resultats-${quiz.title}.csv`, ['Élève', 'Matricule', 'Tentatives', 'Note retenue (%)'], data.students.map((s) => [s.name, s.matricule, s.attempts, s.percent ?? '']))}><FileDown className="size-4" />CSV</button>
        <button className="btn-primary" disabled={toGrades.isPending} onClick={() => toGrades.mutate()}>Reporter dans le carnet de notes (/20)</button></>}>
      {!data ? <Spinner /> : (
        <div className="grid gap-5 lg:grid-cols-2">
          <div><h3 className="mb-2 text-sm font-semibold">Par élève</h3>
            <div className="max-h-96 overflow-y-auto rounded-lg border border-slate-200"><table className="w-full text-sm"><tbody className="divide-y divide-slate-100">{data.students.map((s) => (
              <tr key={s.studentId}><td className="td">{s.name}{s.inProgress && <span className="ml-1 text-xs text-amber-700">(en cours)</span>}</td><td className="td text-center text-xs text-slate-500">{s.attempts} essai(s)</td>
                <td className="td text-right font-semibold tabular-nums">{s.percent == null ? <span className="text-slate-300">—</span> : <span className={s.percent >= (quiz.settings.passPercent ?? 50) ? 'text-emerald-700' : 'text-red-600'}>{s.percent} %</span>}</td></tr>))}</tbody></table></div></div>
          <div><h3 className="mb-2 text-sm font-semibold">Par question — repérez les notions à retravailler</h3>
            <ol className="space-y-2">{data.questions.map((x, i) => (
              <li key={x.id} className="rounded-lg border border-slate-200 p-3"><div className="flex items-center justify-between gap-2 text-sm"><span className="truncate"><b>{i + 1}.</b> {x.prompt}</span><b className={x.successRate == null ? 'text-slate-500' : x.successRate >= 50 ? 'text-emerald-700' : 'text-red-600'}>{x.successRate == null ? '—' : `${x.successRate} %`}</b></div>
                <div className="mt-1.5 h-1.5 rounded-full bg-slate-100"><div className={`h-1.5 rounded-full ${(x.successRate ?? 0) >= 50 ? 'bg-emerald-500' : 'bg-red-500'}`} style={{ width: `${x.successRate ?? 0}%` }} /></div>
                {x.competency && <div className="mt-1 text-xs text-slate-500">{x.competency}</div>}</li>))}</ol></div>
        </div>
      )}
    </Modal>
  );
}

// ─── Auto-évaluations ───
function SelfTab() {
  const cs = useCS();
  const [sel, setSel] = useState('');
  const id = sel || cs.data?.[0]?.id || '';
  const q = useQuery({ queryKey: ['learn-self', id], queryFn: () => api.get<{ competency: string; avg: number; n: number; struggling: number }[]>(`/learning/self-assessments?classSubjectId=${id}`), enabled: !!id });
  const colors = ['#ef4444', '#f59e0b', '#22c55e', '#0ea5e9'];
  return (
    <>
      <div className="mb-4"><CSSelect value={id} onChange={setSel} /></div>
      <Card title="Comment les élèves se situent" padded={false}>
        {!q.data ? <Spinner /> : !q.data.length ? <Empty icon={<Target className="size-8 text-slate-300" />}>Aucune auto-évaluation pour cette classe.</Empty> : (
          <ul className="divide-y divide-slate-100">{q.data.map((r) => (
            <li key={r.competency} className="flex items-center gap-4 px-5 py-3">
              <span className="min-w-0 flex-1 text-sm font-medium">{r.competency}<span className="block text-xs font-normal text-slate-500">{r.n} élève(s){r.struggling ? ` · ${r.struggling} se disent en difficulté` : ''}</span></span>
              <div className="h-2.5 w-48 rounded-full bg-slate-100"><div className="h-2.5 rounded-full" style={{ width: `${(r.avg / 4) * 100}%`, background: colors[Math.min(3, Math.max(0, Math.round(r.avg) - 1))] }} /></div>
              <span className="w-10 text-right text-sm font-semibold tabular-nums">{r.avg.toFixed(1)}</span>
            </li>))}</ul>
        )}
      </Card>
      <p className="mt-3 text-xs text-slate-500">Échelle : 1 je découvre · 2 je progresse · 3 je maîtrise · 4 je peux l’expliquer. Les compétences en bas de la liste méritent une remédiation.</p>
    </>
  );
}

// ─── Comptes élèves ───
type Acc = { studentId: string; name: string; matricule: string; className: string | null; account: { id: string; username: string; isActive: boolean; lastLoginAt: string | null; mustChangePassword: boolean } | null };
type Cred = { studentId: string; name: string; className: string | null; username: string; password: string | null; created: boolean };
function AccountsTab() {
  const qc = useQueryClient();
  const toast = useToast();
  const classes = useClasses();
  const [classId, setClassId] = useState('');
  const cid = classId || classes.data?.[0]?.id || '';
  const q = useQuery({ queryKey: ['student-accounts', cid], queryFn: () => api.get<Acc[]>(`/student-accounts?classId=${cid}`), enabled: !!cid });
  const [creds, setCreds] = useState<Cred[] | null>(null);
  const gen = useMutation({ mutationFn: (b: { studentIds: string[]; reset?: boolean }) => api.post<Cred[]>('/student-accounts', b), onSuccess: (r) => { setCreds(r.filter((x) => x.password)); qc.invalidateQueries({ queryKey: ['student-accounts'] }); } });
  const toggle = useMutation({ mutationFn: (a: { id: string; isActive: boolean }) => api.patch(`/student-accounts/${a.id}`, { isActive: a.isActive }), onSuccess: () => qc.invalidateQueries({ queryKey: ['student-accounts'] }) });
  const without = (q.data ?? []).filter((x) => !x.account);
  const print = () => {
    if (!creds) return;
    // Fenêtre vide de même origine : tout est construit par le DOM (textContent), jamais par HTML interpolé,
    // pour qu'un nom d'élève piégé ne puisse pas exécuter de script avec la session de l'administration.
    const w = window.open('', '_blank');
    if (!w) return;
    const d = w.document;
    d.title = 'Accès élèves';
    const style = d.createElement('style');
    style.textContent = 'body{font-family:system-ui;margin:24px}.g{display:grid;grid-template-columns:1fr 1fr;gap:12px}.c{border:1px dashed #94a3b8;border-radius:10px;padding:12px}b{font-family:monospace;font-size:15px}small{color:#475569}';
    d.head.appendChild(style);
    const h = d.createElement('h2'); h.textContent = 'Accès à l’espace élève'; d.body.appendChild(h);
    const grid = d.createElement('div'); grid.className = 'g'; d.body.appendChild(grid);
    const line = (parent: HTMLElement, label: string, value: string, bold = false) => {
      const div = d.createElement('div'); div.append(label);
      const v = d.createElement(bold ? 'b' : 'small'); v.textContent = value; div.append(v); parent.append(div);
    };
    for (const c of creds) {
      const card = d.createElement('div'); card.className = 'c';
      line(card, '', c.name); line(card, '', c.className ?? '');
      line(card, 'Identifiant : ', c.username, true); line(card, 'Mot de passe : ', c.password ?? '', true);
      line(card, '', 'À changer à la première connexion.');
      grid.append(card);
    }
    w.print();
  };
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <select aria-label="Classe" className="input w-56" value={cid} onChange={(e) => setClassId(e.target.value)}>{classes.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <button className="btn-primary ml-auto" disabled={!without.length || gen.isPending} onClick={() => gen.mutate({ studentIds: without.map((x) => x.studentId) })}><KeyRound className="size-4" />Créer les accès manquants ({without.length})</button>
      </div>
      <Card padded={false}>
        {q.isLoading ? <Spinner /> : !q.data?.length ? <Empty icon={<Users className="size-8 text-slate-300" />}>Aucun élève dans cette classe.</Empty> : (
          <table className="w-full text-sm"><thead className="bg-slate-50/60"><tr><th className="th">Élève</th><th className="th">Identifiant</th><th className="th">Dernière connexion</th><th className="th">État</th><th className="th" /></tr></thead>
            <tbody className="divide-y divide-slate-100">{q.data.map((s) => (
              <tr key={s.studentId}><td className="td font-medium">{s.name}<div className="text-xs font-normal text-slate-500">{s.matricule}</div></td>
                <td className="td font-mono text-xs">{s.account?.username ?? <span className="font-sans text-slate-500">—</span>}</td>
                <td className="td text-slate-500">{s.account ? (s.account.lastLoginAt ? fmtDateTime(s.account.lastLoginAt) : <Badge tone="amber">jamais</Badge>) : ''}</td>
                <td className="td">{s.account ? (s.account.isActive ? <Badge tone="green">Actif</Badge> : <Badge tone="red">Suspendu</Badge>) : <Badge>Sans accès</Badge>}</td>
                <td className="td"><div className="flex justify-end gap-1">{s.account ? <>
                  <button className="btn-ghost px-2 py-1 text-xs" onClick={() => gen.mutate({ studentIds: [s.studentId], reset: true })}>Nouveau mot de passe</button>
                  <button className="btn-ghost px-2 py-1 text-xs" onClick={() => toggle.mutate({ id: s.account!.id, isActive: !s.account!.isActive })}>{s.account.isActive ? 'Suspendre' : 'Réactiver'}</button></>
                  : <button className="btn-secondary px-2 py-1 text-xs" onClick={() => gen.mutate({ studentIds: [s.studentId] })}>Créer l’accès</button>}</div></td></tr>))}</tbody></table>
        )}
      </Card>
      <ErrorBox error={gen.error} />
      <Modal open={!!creds} onClose={() => setCreds(null)} title="Accès à remettre aux élèves" wide footer={<><button className="btn-secondary" onClick={() => { navigator.clipboard?.writeText(creds!.map((c) => `${c.name}\t${c.username}\t${c.password}`).join('\n')); toast('success', 'Copié'); }}><Copy className="size-4" />Copier</button><button className="btn-primary" onClick={print}><Printer className="size-4" />Imprimer les cartes</button></>}>
        <p className="mb-3 text-sm text-slate-600">Ces mots de passe provisoires ne seront plus affichés. Imprimez les cartes et remettez-les en main propre ; chaque élève choisit son mot de passe à la première connexion sur le portail.</p>
        <div className="grid gap-2 sm:grid-cols-2">{creds?.map((c) => <div key={c.studentId} className="rounded-lg border border-dashed border-slate-300 p-3 text-sm"><div className="font-medium">{c.name}</div><div className="text-xs text-slate-500">{c.className}</div>
          <div className="mt-1">Identifiant : <code className="font-semibold">{c.username}</code></div><div>Mot de passe : <code className="font-semibold">{c.password}</code></div></div>)}</div>
      </Modal>
    </>
  );
}

// ─── Réglages ───
type SpaceCfg = { audience?: string; features?: Record<string, boolean>; levels?: string[]; usernameFormat?: string; quizDefaults?: QSettings; selfScale?: string[]; shareWithParents?: boolean; accessHours?: { from: string; to: string } | null; welcomeMessage?: string };
const FEATURES: [string, string, string][] = [
  ['courses', 'Cours en ligne', 'Leçons, vidéos et documents publiés par les enseignants'], ['exercises', 'Exercices corrigés', 'QCM, vrai/faux, numériques, réponses courtes'],
  ['selfAssessment', 'Auto-évaluation', 'L’élève situe son niveau par compétence'], ['grades', 'Notes', 'Moyennes publiées, sans les brouillons'], ['timetable', 'Emploi du temps', ''], ['homework', 'Devoirs', 'Cahier de textes et ressources'],
  ['leaderboard', 'Classement de la classe', 'Désactivé par défaut (prénoms seulement)'],
];
function SettingsTab() {
  const qc = useQueryClient();
  const toast = useToast();
  const school = useQuery({ queryKey: ['school-cur-learn'], queryFn: () => api.get<{ id: string; settings: { studentSpace?: SpaceCfg; labels?: { student: string } } }>('/schools/current') });
  const classes = useClasses();
  const [f, setF] = useState<SpaceCfg | null>(null);
  useEffect(() => { if (school.data && !f) setF(school.data.settings.studentSpace ?? {}); }, [school.data, f]);
  const save = useMutation({ mutationFn: () => api.patch(`/schools/${school.data!.id}`, { settings: { studentSpace: f } }), onSuccess: () => { toast('success', 'Réglages enregistrés'); qc.invalidateQueries({ queryKey: ['learn-ov'] }); } });
  if (!f) return <Spinner />;
  const features = { courses: true, exercises: true, selfAssessment: true, grades: true, timetable: true, homework: true, leaderboard: false, ...(f.features ?? {}) };
  const levels = [...new Set((classes.data ?? []).map((c) => c.level))];
  const qd = { maxAttempts: 3, timeLimitMin: 0, showCorrection: 'AFTER_LAST_ATTEMPT', scoring: 'BEST', passPercent: 50, shuffleQuestions: true, ...(f.quizDefaults ?? {}) };
  const scale = f.selfScale ?? ['Je découvre', 'Je progresse', 'Je maîtrise', 'Je peux l’expliquer'];
  return (
    <div className="space-y-5">
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Public et accès">
          <div className="space-y-4">
            <Field label="Appellation"><div className="grid grid-cols-3 gap-2">{[['ELEVE', 'Élève'], ['ETUDIANT', 'Étudiant'], ['APPRENANT', 'Apprenant']].map(([v, l]) => (
              <button key={v} className={`rounded-lg border px-3 py-2 text-sm ${(f.audience ?? 'ELEVE') === v ? 'border-brand-500 bg-brand-50 font-semibold text-brand-800' : 'border-slate-200'}`} onClick={() => setF({ ...f, audience: v })}><GraduationCap className="mx-auto mb-1 size-4" />Espace {l.toLowerCase()}</button>))}</div></Field>
            <Field label="Niveaux ouverts" hint="Aucun coché = tous les niveaux"><div className="flex flex-wrap gap-2">{levels.map((l) => {
              const on = (f.levels ?? []).includes(l);
              return <button key={l} className={`rounded-full border px-3 py-1 text-xs ${on ? 'border-brand-500 bg-brand-50 font-semibold text-brand-800' : 'border-slate-200'}`} onClick={() => setF({ ...f, levels: on ? (f.levels ?? []).filter((x) => x !== l) : [...(f.levels ?? []), l] })}>{l}</button>;
            })}</div></Field>
            <Field label="Identifiant de connexion"><select className="input" value={f.usernameFormat ?? 'MATRICULE'} onChange={(e) => setF({ ...f, usernameFormat: e.target.value })}><option value="MATRICULE">Matricule (ex. lpe20260042)</option><option value="PRENOM_NOM">prénom.nom.école (ex. awa.traore.lpe)</option></select></Field>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!f.accessHours} onChange={(e) => setF({ ...f, accessHours: e.target.checked ? { from: '06:00', to: '22:00' } : null })} />Limiter l’accès à une plage horaire (heure de Bamako)</label>
            {f.accessHours && <div className="flex items-center gap-2 pl-6 text-sm">de <input type="time" className="input w-28" value={f.accessHours.from} onChange={(e) => setF({ ...f, accessHours: { ...f.accessHours!, from: e.target.value } })} /> à <input type="time" className="input w-28" value={f.accessHours.to} onChange={(e) => setF({ ...f, accessHours: { ...f.accessHours!, to: e.target.value } })} /></div>}
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.shareWithParents ?? true} onChange={(e) => setF({ ...f, shareWithParents: e.target.checked })} />Les parents voient la progression et les résultats aux exercices</label>
            <Field label="Message d’accueil"><textarea className="input" rows={2} value={f.welcomeMessage ?? ''} onChange={(e) => setF({ ...f, welcomeMessage: e.target.value })} placeholder="Bienvenue dans ton espace…" /></Field>
          </div>
        </Card>
        <Card title="Rubriques">
          <ul className="divide-y divide-slate-100">{FEATURES.map(([k, l, d]) => (
            <li key={k} className="flex items-center gap-3 py-2.5"><div className="min-w-0 flex-1"><div className="text-sm font-medium">{l}</div>{d && <div className="text-xs text-slate-500">{d}</div>}</div>
              <button type="button" role="switch" aria-checked={features[k as keyof typeof features]} aria-label={l} onClick={() => setF({ ...f, features: { ...features, [k]: !features[k as keyof typeof features] } })} className={`relative h-6 w-11 rounded-full transition ${features[k as keyof typeof features] ? 'bg-brand-600' : 'bg-slate-300'}`}><span className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition ${features[k as keyof typeof features] ? 'left-[22px]' : 'left-0.5'}`} /></button></li>))}</ul>
        </Card>
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Exercices : réglages par défaut">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Tentatives (0 = illimité)"><input className="input" type="number" min={0} max={20} value={qd.maxAttempts} onChange={(e) => setF({ ...f, quizDefaults: { ...qd, maxAttempts: Number(e.target.value) } })} /></Field>
            <Field label="Seuil de réussite (%)"><input className="input" type="number" min={0} max={100} value={qd.passPercent} onChange={(e) => setF({ ...f, quizDefaults: { ...qd, passPercent: Number(e.target.value) } })} /></Field>
            <Field label="Corrigé visible"><select className="input" value={qd.showCorrection} onChange={(e) => setF({ ...f, quizDefaults: { ...qd, showCorrection: e.target.value } })}><option value="IMMEDIATE">Immédiatement</option><option value="AFTER_LAST_ATTEMPT">Après la dernière tentative</option><option value="AFTER_CLOSE">À la fermeture</option><option value="NEVER">Jamais</option></select></Field>
            <Field label="Note retenue"><select className="input" value={qd.scoring} onChange={(e) => setF({ ...f, quizDefaults: { ...qd, scoring: e.target.value } })}><option value="BEST">Meilleure</option><option value="LAST">Dernière</option><option value="AVERAGE">Moyenne</option></select></Field>
          </div>
        </Card>
        <Card title="Échelle d’auto-évaluation">
          <div className="space-y-2">{scale.map((s, i) => <div key={i} className="flex items-center gap-2"><span className="grid size-7 place-items-center rounded-lg text-sm font-bold text-white" style={{ background: ['#ef4444', '#f59e0b', '#22c55e', '#0ea5e9'][i] }}>{i + 1}</span>
            <input aria-label="Libellé du niveau" className="input" value={s} onChange={(e) => setF({ ...f, selfScale: scale.map((x, j) => (j === i ? e.target.value : x)) })} /></div>)}</div>
        </Card>
      </div>
      <ErrorBox error={save.error} />
      <div className="flex justify-end"><button className="btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>Enregistrer les réglages</button></div>
    </div>
  );
}
