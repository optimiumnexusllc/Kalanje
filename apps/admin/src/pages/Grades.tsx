import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, FileDown, FileUp, Plus, Save, Send, Trash2 } from 'lucide-react';
import { api, openFile, qs } from '../lib/api';
import { currentPeriodOf, k, useClasses, useCurrentYear, useSchool, useTeaching } from '../lib/hooks';
import { fmtDate, fmtNum, gradeColor, today, TYPE_LABEL } from '../lib/format';
import type { Assessment, ClassReport } from '../lib/types';
import { Badge, Card, Confirm, Empty, ErrorBox, Field, Modal, PageHeader, Spinner, Table, useToast } from '../components/ui';

interface SheetRow { studentId: string; matricule: string; firstName: string; lastName: string; score: number | null; absent: boolean; comment: string | null }

export function GradesPage() {
  const [params, setParams] = useSearchParams();
  const teaching = useTeaching();
  const { year } = useCurrentYear();
  const cs = params.get('cs') ?? '';
  const [periodId, setPeriodId] = useState('');
  const pid = periodId || currentPeriodOf(year)?.id || '';
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading } = useQuery({ queryKey: k('assessments', cs, pid), queryFn: () => api.get<Assessment[]>(`/assessments${qs({ classSubjectId: cs, periodId: pid })}`), enabled: !!cs && !!pid });
  const del = useMutation({ mutationFn: (id: string) => api.del(`/assessments/${id}`), onSuccess: () => { qc.invalidateQueries({ queryKey: k('assessments') }); toast('success', 'Évaluation supprimée'); }, onError: (e) => toast('error', (e as Error).message) });
  const sel = teaching.data?.find((t) => t.id === cs);
  const byClass = useMemo(() => {
    const m = new Map<string, typeof teaching.data>();
    teaching.data?.forEach((t) => m.set(t.className, [...(m.get(t.className) ?? []), t]));
    return [...m.entries()];
  }, [teaching.data]);
  useEffect(() => { if (!cs && teaching.data?.length) setParams({ cs: teaching.data[0].id }, { replace: true }); }, [cs, teaching.data, setParams]);

  return (
    <>
      <PageHeader title="Notes & évaluations" subtitle="Saisie des notes, publication aux familles"
        actions={<button className="btn-primary" disabled={!cs} onClick={() => setCreating(true)}><Plus className="size-4" />Nouvelle évaluation</button>} />
      <div className="mb-4 flex flex-wrap gap-3">
        <select aria-label="Classe et matière" className="input w-72" value={cs} onChange={(e) => setParams({ cs: e.target.value })}>
          {byClass.map(([cls, items]) => <optgroup key={cls} label={cls}>{items!.map((t) => <option key={t.id} value={t.id}>{t.className} — {t.subjectName}</option>)}</optgroup>)}
        </select>
        <select aria-label="Période" className="input w-44" value={pid} onChange={(e) => setPeriodId(e.target.value)}>
          {year?.periods.map((p) => <option key={p.id} value={p.id}>{p.name}{p.isClosed ? ' (clôturé)' : ''}</option>)}
        </select>
      </div>
      {sel && <div className="mb-4 flex items-center gap-2 text-sm text-slate-600"><span className="size-3 rounded-full" style={{ background: sel.color }} /><strong>{sel.subjectName}</strong> en {sel.className} · coefficient {sel.coefficient}</div>}
      <Card padded={false}>
        {isLoading ? <Spinner /> : !data?.length ? <Empty>Aucune évaluation sur cette période. Créez-en une pour saisir des notes.</Empty> : (
          <Table head={['Date', 'Évaluation', 'Type', 'Barème', 'Poids', 'Statut', '']}>
            {data.map((a) => (
              <tr key={a.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setOpenId(a.id)}>
                <td className="td">{fmtDate(a.date)}</td>
                <td className="td font-medium"><button type="button" className="text-left hover:underline" onClick={(e) => { e.stopPropagation(); setOpenId(a.id); }}>{a.title}</button></td>
                <td className="td">{TYPE_LABEL[a.type]}</td>
                <td className="td">/{a.maxScore}</td>
                <td className="td">×{a.weight}</td>
                <td className="td">{a.status === 'PUBLISHED' ? <Badge tone="green">Publiée</Badge> : <Badge tone="amber">Brouillon</Badge>}</td>
                <td className="td text-right" onClick={(e) => e.stopPropagation()}>
                  <button className="btn-ghost p-1.5 text-red-600" onClick={() => confirm('Supprimer cette évaluation et ses notes ?') && del.mutate(a.id)} aria-label="Supprimer"><Trash2 className="size-4" /></button>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      {creating && <AssessmentForm onClose={() => setCreating(false)} classSubjectId={cs} periodId={pid} onCreated={setOpenId} />}
      {openId && <GradeSheet id={openId} onClose={() => setOpenId(null)} />}
    </>
  );
}

function AssessmentForm({ onClose, classSubjectId, periodId, onCreated }: { onClose: () => void; classSubjectId: string; periodId: string; onCreated: (id: string) => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ title: '', type: 'DEVOIR', date: today(), maxScore: 20, weight: 1 });
  const m = useMutation({
    mutationFn: () => api.post<Assessment>('/assessments', { ...f, classSubjectId, periodId }),
    onSuccess: (a) => { qc.invalidateQueries({ queryKey: k('assessments') }); onClose(); onCreated(a.id); },
  });
  return (
    <Modal open onClose={onClose} title="Nouvelle évaluation"
      footer={<><button className="btn-secondary" onClick={onClose}>Annuler</button><button className="btn-primary" disabled={m.isPending || !f.title} onClick={() => m.mutate()}>Créer et saisir les notes</button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><ErrorBox error={m.error} /></div>
        <Field label="Intitulé" className="sm:col-span-2"><input className="input" autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="ex. Devoir surveillé n°2" /></Field>
        <Field label="Type"><select className="input" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{Object.entries(TYPE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <Field label="Date"><input type="date" className="input" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Noté sur"><input type="number" className="input" min={1} max={100} value={f.maxScore} onChange={(e) => setF({ ...f, maxScore: Number(e.target.value) })} /></Field>
        <Field label="Poids dans la moyenne" hint="ex. 1 pour une interrogation, 3 pour une composition"><input type="number" step={0.5} min={0.5} className="input" value={f.weight} onChange={(e) => setF({ ...f, weight: Number(e.target.value) })} /></Field>
      </div>
    </Modal>
  );
}

function GradeSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading } = useQuery({ queryKey: k('sheet', id), queryFn: () => api.get<{ assessment: Assessment; rows: SheetRow[] }>(`/assessments/${id}/grades`) });
  const [rows, setRows] = useState<SheetRow[]>([]);
  const [dirty, setDirty] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [csv, setCsv] = useState<string | null>(null);
  useEffect(() => { if (data) { setRows(data.rows); setDirty(false); } }, [data]);
  const a = data?.assessment;
  const scale = useSchool().data?.settings.gradeScale ?? 20;
  const save = useMutation({
    mutationFn: () => api.put<{ changed: number }>(`/assessments/${id}/grades`, rows.filter((r) => r.score !== null || r.absent).map((r) => ({ studentId: r.studentId, score: r.absent ? null : r.score, absent: r.absent, comment: r.comment }))),
    onSuccess: () => { setDirty(false); qc.invalidateQueries({ queryKey: k('sheet', id) }); toast('success', 'Notes enregistrées'); },
    onError: (e) => toast('error', (e as Error).message),
  });
  const publish = useMutation({
    mutationFn: async () => { if (dirty) await save.mutateAsync(); return api.post(`/assessments/${id}/publish`); },
    onSuccess: () => { qc.invalidateQueries({ queryKey: k('sheet', id) }); qc.invalidateQueries({ queryKey: k('assessments') }); setPublishing(false); toast('success', 'Notes publiées : les parents sont notifiés'); },
  });
  const imp = useMutation({
    mutationFn: () => api.post<{ imported: number; errors: { line: number; error: string }[] }>(`/assessments/${id}/grades/import`, { csv }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: k('sheet', id) }); setCsv(null); toast(r.errors.length ? 'error' : 'success', `${r.imported} note(s) importée(s)${r.errors.length ? `, ${r.errors.length} erreur(s) : ${r.errors.map((e) => `ligne ${e.line}`).join(', ')}` : ''}`); },
  });
  const update = (i: number, patch: Partial<SheetRow>) => { setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r))); setDirty(true); };
  const graded = rows.filter((r) => r.score !== null && !r.absent);
  const avg = graded.length && a ? graded.reduce((s, r) => s + (r.score! / a.maxScore) * scale, 0) / graded.length : null;

  return (
    <Modal open onClose={() => (!dirty || confirm('Des modifications ne sont pas enregistrées. Fermer quand même ?')) && onClose()} title={a ? `${a.title} — /${a.maxScore}` : 'Notes'} wide
      footer={a && <>
        <label className="btn-secondary mr-auto cursor-pointer"><FileUp className="size-4" />Importer CSV<input type="file" accept=".csv" className="hidden" onChange={async (e) => e.target.files?.[0] && setCsv(await e.target.files[0].text())} /></label>
        <button className="btn-secondary" disabled={!dirty || save.isPending} onClick={() => save.mutate()}><Save className="size-4" />Enregistrer</button>
        {a.status === 'DRAFT' ? <button className="btn-primary" onClick={() => setPublishing(true)}><Send className="size-4" />Publier</button> : <Badge tone="green"><CheckCircle2 className="mr-1 size-3" />Publiée</Badge>}
      </>}>
      {isLoading || !a ? <Spinner /> : (
        <>
          <div className="mb-3 flex flex-wrap gap-4 text-sm text-slate-600">
            <span>{graded.length}/{rows.length} notes saisies</span>
            <span>Moyenne : <strong className={gradeColor(avg, scale)}>{fmtNum(avg)}</strong>/{scale}</span>
            {a.status === 'PUBLISHED' && <span className="text-amber-700">Toute modification sera tracée dans le journal d’audit et signalée aux parents.</span>}
          </div>
          <table className="min-w-full text-sm">
            <thead><tr className="border-b text-left text-xs uppercase text-slate-500"><th className="py-2">Élève</th><th className="w-28">Note</th><th className="w-20">Absent</th><th>Observation</th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.studentId} className="border-b border-slate-100">
                  <td className="py-1.5 pr-2"><div className="font-medium">{r.lastName} {r.firstName}</div><div className="font-mono text-[11px] text-slate-500">{r.matricule}</div></td>
                  <td><input aria-label="Note" type="number" step="0.25" min={0} max={a.maxScore} disabled={r.absent} className={`input w-24 ${r.score !== null && r.score > a.maxScore ? 'border-red-500' : ''}`}
                    value={r.score ?? ''} onChange={(e) => update(i, { score: e.target.value === '' ? null : Number(e.target.value) })}
                    onKeyDown={(e) => { if (e.key === 'Enter') (document.querySelectorAll<HTMLInputElement>('input[type=number]')[i + 1])?.focus(); }} /></td>
                  <td><input aria-label="Absent" type="checkbox" checked={r.absent} onChange={(e) => update(i, { absent: e.target.checked, score: e.target.checked ? null : r.score })} /></td>
                  <td><input aria-label="Commentaire" className="input" value={r.comment ?? ''} onChange={(e) => update(i, { comment: e.target.value || null })} placeholder="facultatif" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <Confirm open={publishing} onClose={() => setPublishing(false)} onConfirm={() => publish.mutate()} busy={publish.isPending} title="Publier les notes"
        message="Les notes deviendront visibles par les parents, qui recevront une notification (application et SMS). Les modifications ultérieures seront tracées." />
      <Confirm open={csv !== null} onClose={() => setCsv(null)} onConfirm={() => imp.mutate()} busy={imp.isPending} title="Importer les notes"
        message={<>Format attendu : <code>matricule;note;appreciation</code> (note vide ou « abs » = absent). {csv && `${csv.trim().split('\n').length - 1} ligne(s) détectée(s).`}</>} />
    </Modal>
  );
}

// ─── Résultats & bulletins ──────────────────────────────────────
export function ReportsPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const classes = useClasses();
  const { year } = useCurrentYear();
  const [classId, setClassId] = useState('');
  const [periodId, setPeriodId] = useState('');
  const [drafts, setDrafts] = useState(false);
  const cid = classId || classes.data?.[0]?.id || '';
  const pid = periodId || currentPeriodOf(year)?.id || '';
  const { data, isLoading } = useQuery({ queryKey: k('report', cid, pid, drafts), queryFn: () => api.get<ClassReport>(`/classes/${cid}/report${qs({ periodId: pid, includeDrafts: drafts })}`), enabled: !!cid && !!pid });
  const [comment, setComment] = useState<{ studentId: string; name: string; text: string } | null>(null);
  const saveComment = useMutation({
    mutationFn: () => api.put('/report-comments', { studentId: comment!.studentId, periodId: pid, classSubjectId: null, comment: comment!.text }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: k('report') }); setComment(null); toast('success', 'Appréciation enregistrée'); },
    onError: (e) => toast('error', (e as Error).message),
  });
  const subjects = data?.students[0]?.subjects ?? [];
  const [lang, setLang] = useState('');
  const sorted = [...(data?.students ?? [])].sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999));
  return (
    <>
      <PageHeader title="Résultats & bulletins" subtitle={`Moyennes pondérées par coefficient (sur ${data?.scale ?? 20}), rangs et bulletins PDF`} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <select aria-label="Classe" className="input w-48" value={cid} onChange={(e) => setClassId(e.target.value)}>{classes.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <select aria-label="Période" className="input w-44" value={pid} onChange={(e) => setPeriodId(e.target.value)}>{year?.periods.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={drafts} onChange={(e) => setDrafts(e.target.checked)} />Inclure les brouillons (simulation)</label>
        <label className="ml-auto flex items-center gap-2 text-sm text-slate-600">Langue des bulletins
          <select className="input w-52" value={lang} onChange={(e) => setLang(e.target.value)}>
            <option value="">Réglage de l’établissement</option><option value="fr">Français</option><option value="bilingue">Bilingue français / arabe</option><option value="ar">Arabe (العربية)</option>
          </select></label>
      </div>
      {isLoading || !data ? <Spinner /> : (
        <>
          <div className="mb-4 grid gap-4 sm:grid-cols-4">
            {[['Effectif', data.studentCount], ['Moyenne de classe', fmtNum(data.classAverage)], ['Plus forte', fmtNum(data.maxAverage)], ['Plus faible', fmtNum(data.minAverage)]].map(([l, v]) => (
              <div key={l} className="card p-4"><div className="text-xs uppercase text-slate-500">{l}</div><div className="mt-1 text-xl font-semibold">{v}</div></div>
            ))}
          </div>
          <Card padded={false}>
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="th sticky left-0 bg-slate-50">Rang</th><th className="th sticky left-12 bg-slate-50">Élève</th>
                    {subjects.map((s) => <th key={s.classSubjectId} className="th text-center" title={s.subjectName}>{s.subjectCode}<div className="font-normal normal-case">coef {s.coefficient}</div></th>)}
                    <th className="th text-center">Moy. gén.</th><th className="th">Bulletin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sorted.map((st) => (
                    <tr key={st.studentId} className="hover:bg-slate-50">
                      <td className="td sticky left-0 bg-white font-semibold">{st.rank ?? '—'}</td>
                      <td className="td sticky left-12 whitespace-nowrap bg-white font-medium">{st.lastName} {st.firstName}</td>
                      {st.subjects.map((s) => <td key={s.classSubjectId} className={`td text-center tabular-nums ${gradeColor(s.average, data.scale)}`}>{fmtNum(s.average)}</td>)}
                      <td className={`td text-center font-semibold tabular-nums ${gradeColor(st.generalAverage, data.scale)}`}>{fmtNum(st.generalAverage)}</td>
                      <td className="td whitespace-nowrap">
                        <button className="btn-ghost p-1.5" title="Bulletin PDF" onClick={() => openFile(`/students/${st.studentId}/report-card.pdf?periodId=${pid}${lang ? `&lang=${lang}` : ''}`).catch((e) => toast('error', e.message))}><FileDown className="size-4" /></button>
                        <button className="text-xs font-medium text-brand-600 hover:underline" onClick={() => setComment({ studentId: st.studentId, name: `${st.firstName} ${st.lastName}`, text: st.generalComment ?? '' })}>{st.generalComment ? 'Appréciation ✓' : 'Appréciation'}</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
      <Modal open={!!comment} onClose={() => setComment(null)} title={`Appréciation générale — ${comment?.name}`}
        footer={<><button className="btn-secondary" onClick={() => setComment(null)}>Annuler</button><button className="btn-primary" onClick={() => saveComment.mutate()} disabled={saveComment.isPending}>Enregistrer</button></>}>
        <textarea aria-label="Appréciation générale" className="input h-28" maxLength={500} value={comment?.text ?? ''} onChange={(e) => setComment(comment && { ...comment, text: e.target.value })} placeholder="ex. Trimestre satisfaisant, continuez vos efforts." />
        <div className="mt-2 flex flex-wrap gap-1">
          {['Excellent trimestre, félicitations.', 'Bon travail, continuez ainsi.', 'Résultats satisfaisants.', 'Peut mieux faire, plus de régularité attendue.', 'Trimestre insuffisant : un sursaut est nécessaire.'].map((t) => (
            <button key={t} className="rounded-full bg-slate-100 px-2 py-1 text-xs hover:bg-slate-200" onClick={() => setComment(comment && { ...comment, text: t })}>{t}</button>
          ))}
        </div>
      </Modal>
    </>
  );
}
