import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRightLeft, FileDown, Plus, Trash2, Users } from 'lucide-react';
import { api, openFile } from '../lib/api';
import { isAdmin, useAuth } from '../lib/auth';
import { k, useClasses, useCurrentYear, useSubjects, useTeachers, useYears } from '../lib/hooks';
import { DAYS } from '../lib/format';
import type { ClassSubject, Student } from '../lib/types';
import { Badge, Card, ErrorBox, Field, Modal, PageHeader, Spinner, Table, Tabs, useToast } from '../components/ui';

export function ClassesPage() {
  const { user } = useAuth();
  const years = useYears();
  const { year } = useCurrentYear();
  const [yearId, setYearId] = useState<string>('');
  const yid = yearId || year?.id;
  const { data, isLoading } = useClasses(yid);
  const [creating, setCreating] = useState(false);
  const levels = [...new Set(data?.map((c) => c.level))];

  return (
    <>
      <PageHeader title="Classes" subtitle={`${data?.length ?? 0} classe(s)`}
        actions={<>
          <select aria-label="Année scolaire" className="input w-40" value={yid ?? ''} onChange={(e) => setYearId(e.target.value)}>
            {years.data?.map((y) => <option key={y.id} value={y.id}>{y.label}{y.isCurrent ? ' (en cours)' : ''}</option>)}
          </select>
          {isAdmin(user) && <button className="btn-primary" onClick={() => setCreating(true)}><Plus className="size-4" />Nouvelle classe</button>}
        </>} />
      {isLoading ? <Spinner /> : levels.map((lv) => (
        <div key={lv} className="mb-6">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">Niveau {lv}</h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {data?.filter((c) => c.level === lv).map((c) => (
              <Link key={c.id} to={`/classes/${c.id}`} className="card p-5 transition hover:border-brand-500">
                <div className="text-lg font-semibold">{c.name}</div>
                <div className="mt-1 flex items-center gap-1 text-sm text-slate-500"><Users className="size-3.5" />{c.studentCount} élèves · {c.room ?? 'salle —'}</div>
                <div className="mt-3 text-xs text-slate-500">Prof. principal : <span className="font-medium text-slate-700">{c.mainTeacherName ?? '—'}</span></div>
              </Link>
            ))}
          </div>
        </div>
      ))}
      {yid && <ClassForm open={creating} onClose={() => setCreating(false)} yearId={yid} />}
    </>
  );
}

function ClassForm({ open, onClose, yearId, cls }: { open: boolean; onClose: () => void; yearId: string; cls?: { id: string; name: string; level: string; room: string | null; mainTeacherId: string | null } }) {
  const qc = useQueryClient();
  const teachers = useTeachers();
  const [f, setF] = useState({ name: cls?.name ?? '', level: cls?.level ?? '', room: cls?.room ?? '', mainTeacherId: cls?.mainTeacherId ?? '' });
  const m = useMutation({
    mutationFn: () => {
      const body = { ...f, room: f.room || null, mainTeacherId: f.mainTeacherId || null };
      return cls ? api.patch(`/classes/${cls.id}`, body) : api.post('/classes', { ...body, yearId });
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: k('classes') }); qc.invalidateQueries({ queryKey: k('class') }); onClose(); },
  });
  return (
    <Modal open={open} onClose={onClose} title={cls ? 'Modifier la classe' : 'Nouvelle classe'}
      footer={<><button className="btn-secondary" onClick={onClose}>Annuler</button><button className="btn-primary" disabled={m.isPending} onClick={() => m.mutate()}>Enregistrer</button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><ErrorBox error={m.error} /></div>
        <Field label="Nom" hint="ex. 6e A"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Niveau" hint="ex. 6e"><input className="input" value={f.level} onChange={(e) => setF({ ...f, level: e.target.value })} /></Field>
        <Field label="Salle"><input className="input" value={f.room} onChange={(e) => setF({ ...f, room: e.target.value })} /></Field>
        <Field label="Professeur principal">
          <select className="input" value={f.mainTeacherId} onChange={(e) => setF({ ...f, mainTeacherId: e.target.value })}>
            <option value="">—</option>{teachers.data?.map((t) => <option key={t.id} value={t.id}>{t.lastName} {t.firstName}</option>)}
          </select>
        </Field>
      </div>
    </Modal>
  );
}

interface ClassDetail { id: string; name: string; level: string; room: string | null; yearId: string; mainTeacherId: string | null; students: Student[]; subjects: ClassSubject[] }
interface Slot { id: string; classSubjectId: string; dayOfWeek: number; startTime: string; endTime: string; room: string | null; subjectName: string; color: string; teacherName: string | null }

export function ClassDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const admin = isAdmin(user);
  const toast = useToast();
  const [tab, setTab] = useState<'students' | 'subjects' | 'timetable'>('students');
  const [editing, setEditing] = useState(false);
  const { data: c, isLoading } = useQuery({ queryKey: k('class', id), queryFn: () => api.get<ClassDetail>(`/classes/${id}`) });
  if (isLoading || !c) return <Spinner />;
  const coefTotal = c.subjects.reduce((s, x) => s + x.coefficient, 0);
  return (
    <>
      <Link to="/classes" className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="size-4" />Classes</Link>
      <PageHeader title={c.name} subtitle={`Niveau ${c.level} · ${c.students.length} élèves · ${c.room ?? 'salle non définie'}`}
        actions={<>
          <button className="btn-secondary" onClick={() => openFile(`/classes/${c.id}/timetable.pdf`).catch((e) => toast('error', e.message))}><FileDown className="size-4" />Emploi du temps PDF</button>
          {admin && <button className="btn-secondary" onClick={() => setEditing(true)}>Modifier</button>}
        </>} />
      <Tabs value={tab} onChange={setTab} items={[{ value: 'students', label: `Élèves (${c.students.length})` }, { value: 'subjects', label: `Matières (${c.subjects.length})` }, { value: 'timetable', label: 'Emploi du temps' }]} />
      {tab === 'students' && <RosterTab c={c} admin={admin} />}
      {tab === 'subjects' && <SubjectsTab c={c} admin={admin} coefTotal={coefTotal} />}
      {tab === 'timetable' && <TimetableTab c={c} admin={admin} />}
      {editing && <ClassForm open onClose={() => setEditing(false)} yearId={c.yearId} cls={c} />}
    </>
  );
}

function RosterTab({ c, admin }: { c: ClassDetail; admin: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [sel, setSel] = useState<string[]>([]);
  const [moving, setMoving] = useState(false);
  const years = useYears();
  const [targetYear, setTargetYear] = useState('');
  const target = useClasses(targetYear || undefined);
  const [toClass, setToClass] = useState('');
  const m = useMutation({
    mutationFn: () => api.post<{ updated: number }>('/students/promote', toClass === 'ARCHIVE' ? { studentIds: sel, toClassId: null, archive: true } : { studentIds: sel, toClassId: toClass }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: k('class') }); qc.invalidateQueries({ queryKey: k('classes') }); setSel([]); setMoving(false); toast('success', `${r.updated} élève(s) déplacé(s)`); },
  });
  return (
    <Card padded={false} actions={admin && sel.length > 0 && <button className="btn-secondary text-xs" onClick={() => setMoving(true)}><ArrowRightLeft className="size-3.5" />Changer de classe ({sel.length})</button>} title="Liste de la classe">
      <Table head={[admin ? <input type="checkbox" checked={sel.length === c.students.length && c.students.length > 0} onChange={(e) => setSel(e.target.checked ? c.students.map((s) => s.id) : [])} /> : '', 'N°', 'Matricule', 'Nom', 'Sexe']}>
        {c.students.map((s, i) => (
          <tr key={s.id} className="hover:bg-slate-50">
            <td className="td w-8">{admin && <input aria-label="Sélectionner l’élève" type="checkbox" checked={sel.includes(s.id)} onChange={(e) => setSel(e.target.checked ? [...sel, s.id] : sel.filter((x) => x !== s.id))} />}</td>
            <td className="td w-12 text-slate-500">{i + 1}</td>
            <td className="td font-mono text-xs">{s.matricule}</td>
            <td className="td font-medium"><Link to={`/eleves/${s.id}`} className="hover:text-brand-600">{s.lastName} {s.firstName}</Link></td>
            <td className="td">{s.gender}</td>
          </tr>
        ))}
      </Table>
      <Modal open={moving} onClose={() => setMoving(false)} title="Passage / changement de classe"
        footer={<><button className="btn-secondary" onClick={() => setMoving(false)}>Annuler</button><button className="btn-primary" disabled={!toClass || m.isPending} onClick={() => m.mutate()}>Valider</button></>}>
        <div className="space-y-3">
          <ErrorBox error={m.error} />
          <p className="text-sm text-slate-600">{sel.length} élève(s) sélectionné(s). Les notes déjà saisies restent dans l’historique de la classe d’origine.</p>
          <Field label="Année scolaire"><select className="input" value={targetYear} onChange={(e) => { setTargetYear(e.target.value); setToClass(''); }}>
            <option value="">Année en cours</option>{years.data?.map((y) => <option key={y.id} value={y.id}>{y.label}</option>)}</select></Field>
          <Field label="Nouvelle classe"><select className="input" value={toClass} onChange={(e) => setToClass(e.target.value)}>
            <option value="">—</option>{target.data?.filter((x) => x.id !== c.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            <option value="ARCHIVE">Fin de scolarité (archiver)</option></select></Field>
        </div>
      </Modal>
    </Card>
  );
}

function SubjectsTab({ c, admin, coefTotal }: { c: ClassDetail; admin: boolean; coefTotal: number }) {
  const qc = useQueryClient();
  const toast = useToast();
  const subjects = useSubjects();
  const teachers = useTeachers(admin);
  const [adding, setAdding] = useState({ subjectId: '', coefficient: 1, teacherId: '' });
  const inv = () => qc.invalidateQueries({ queryKey: k('class', c.id) });
  const add = useMutation({ mutationFn: () => api.post(`/classes/${c.id}/subjects`, { ...adding, teacherId: adding.teacherId || null }), onSuccess: () => { inv(); setAdding({ subjectId: '', coefficient: 1, teacherId: '' }); }, onError: (e) => toast('error', (e as Error).message) });
  const upd = useMutation({ mutationFn: (p: { id: string; body: object }) => api.patch(`/class-subjects/${p.id}`, p.body), onSuccess: () => { inv(); toast('success', 'Enregistré'); }, onError: (e) => toast('error', (e as Error).message) });
  const del = useMutation({ mutationFn: (id: string) => api.del(`/class-subjects/${id}`), onSuccess: inv, onError: (e) => toast('error', (e as Error).message) });
  const free = subjects.data?.filter((s) => !c.subjects.some((x) => x.subjectId === s.id)) ?? [];
  return (
    <Card padded={false} title={<>Matières et coefficients <span className="font-normal text-slate-500">· total des coefficients : {coefTotal}</span></>}>
      <Table head={['Matière', 'Coefficient', 'Enseignant', '']}>
        {c.subjects.map((s) => (
          <tr key={s.id}>
            <td className="td"><span className="mr-2 inline-block size-2.5 rounded-full" style={{ background: s.color }} />{s.subjectName}</td>
            <td className="td w-32">{admin ? <input type="number" min={0.5} max={10} step={0.5} className="input w-20" defaultValue={s.coefficient} onBlur={(e) => Number(e.target.value) !== s.coefficient && upd.mutate({ id: s.id, body: { coefficient: Number(e.target.value) } })} /> : s.coefficient}</td>
            <td className="td">{admin ? (
              <select className="input w-56" value={s.teacherId ?? ''} onChange={(e) => upd.mutate({ id: s.id, body: { teacherId: e.target.value || null } })}>
                <option value="">— Non affecté —</option>{teachers.data?.map((t) => <option key={t.id} value={t.id}>{t.lastName} {t.firstName}</option>)}
              </select>) : s.teacherName ?? '—'}</td>
            <td className="td text-right">{admin && <button className="btn-ghost p-1.5 text-red-600" onClick={() => del.mutate(s.id)} aria-label="Retirer"><Trash2 className="size-4" /></button>}</td>
          </tr>
        ))}
      </Table>
      {admin && free.length > 0 && (
        <div className="flex flex-wrap items-end gap-3 border-t border-slate-100 p-4">
          <Field label="Ajouter une matière"><select className="input w-56" value={adding.subjectId} onChange={(e) => setAdding({ ...adding, subjectId: e.target.value })}><option value="">—</option>{free.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
          <Field label="Coef."><input type="number" className="input w-20" min={0.5} step={0.5} value={adding.coefficient} onChange={(e) => setAdding({ ...adding, coefficient: Number(e.target.value) })} /></Field>
          <Field label="Enseignant"><select className="input w-56" value={adding.teacherId} onChange={(e) => setAdding({ ...adding, teacherId: e.target.value })}><option value="">—</option>{teachers.data?.map((t) => <option key={t.id} value={t.id}>{t.lastName} {t.firstName}</option>)}</select></Field>
          <button className="btn-primary" disabled={!adding.subjectId} onClick={() => add.mutate()}><Plus className="size-4" />Ajouter</button>
        </div>
      )}
    </Card>
  );
}

function TimetableTab({ c, admin }: { c: ClassDetail; admin: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading } = useQuery({ queryKey: k('timetable', c.id), queryFn: () => api.get<Slot[]>(`/timetable?classId=${c.id}`) });
  const [f, setF] = useState({ classSubjectId: '', dayOfWeek: 1, startTime: '07:30', endTime: '09:30', room: '' });
  const inv = () => qc.invalidateQueries({ queryKey: k('timetable', c.id) });
  const add = useMutation({ mutationFn: () => api.post('/timetable', { ...f, room: f.room || null }), onSuccess: () => { inv(); toast('success', 'Créneau ajouté'); }, onError: (e) => toast('error', (e as Error).message) });
  const del = useMutation({ mutationFn: (id: string) => api.del(`/timetable/${id}`), onSuccess: inv });
  if (isLoading) return <Spinner />;
  const times = [...new Set(data?.map((s) => `${s.startTime}-${s.endTime}`))].sort();
  return (
    <Card padded={false} title="Emploi du temps hebdomadaire">
      <div className="overflow-x-auto p-4">
        <table className="w-full min-w-[720px] border-separate border-spacing-1 text-sm">
          <thead><tr><th className="w-24" />{DAYS.slice(1).map((d) => <th key={d} className="pb-1 text-xs font-semibold uppercase text-slate-500">{d}</th>)}</tr></thead>
          <tbody>
            {times.map((t) => (
              <tr key={t}>
                <td className="text-center text-xs font-medium text-slate-500">{t.replace('-', ' – ')}</td>
                {[1, 2, 3, 4, 5, 6].map((d) => {
                  const s = data?.find((x) => x.dayOfWeek === d && `${x.startTime}-${x.endTime}` === t);
                  return (
                    <td key={d} className="h-16 align-top">
                      {s ? (
                        <div className="group relative h-full rounded-lg p-2" style={{ background: `${s.color}1a`, borderLeft: `3px solid ${s.color}` }}>
                          <div className="text-xs font-semibold">{s.subjectName}</div>
                          <div className="text-[11px] text-slate-500">{s.teacherName}{s.room ? ` · ${s.room}` : ''}</div>
                          {admin && <button className="absolute right-1 top-1 hidden rounded p-0.5 text-red-600 hover:bg-white group-hover:block" onClick={() => del.mutate(s.id)} aria-label="Supprimer"><Trash2 className="size-3" /></button>}
                        </div>
                      ) : <div className="h-full rounded-lg bg-slate-50" />}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {!times.length && <p className="py-6 text-center text-sm text-slate-500">Aucun créneau.</p>}
      </div>
      {admin && (
        <div className="flex flex-wrap items-end gap-3 border-t border-slate-100 p-4">
          <Field label="Matière"><select className="input w-52" value={f.classSubjectId} onChange={(e) => setF({ ...f, classSubjectId: e.target.value })}><option value="">—</option>{c.subjects.map((s) => <option key={s.id} value={s.id}>{s.subjectName}</option>)}</select></Field>
          <Field label="Jour"><select className="input w-32" value={f.dayOfWeek} onChange={(e) => setF({ ...f, dayOfWeek: Number(e.target.value) })}>{DAYS.slice(1).map((d, i) => <option key={d} value={i + 1}>{d}</option>)}</select></Field>
          <Field label="Début"><input type="time" className="input w-28" value={f.startTime} onChange={(e) => setF({ ...f, startTime: e.target.value })} /></Field>
          <Field label="Fin"><input type="time" className="input w-28" value={f.endTime} onChange={(e) => setF({ ...f, endTime: e.target.value })} /></Field>
          <Field label="Salle"><input className="input w-28" value={f.room} onChange={(e) => setF({ ...f, room: e.target.value })} /></Field>
          <button className="btn-primary" disabled={!f.classSubjectId} onClick={() => add.mutate()}><Plus className="size-4" />Ajouter</button>
        </div>
      )}
      {!admin && <div className="px-4 pb-4"><Badge>Lecture seule</Badge></div>}
    </Card>
  );
}
