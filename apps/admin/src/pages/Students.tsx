import { useState } from 'react';
import { downloadCsv } from '../lib/csv';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArrowLeft, Camera, FileDown, FileUp, Link2, Plus, Search, UserPlus } from 'lucide-react';
import { api, fetchBlobUrl, openFile, qs } from '../lib/api';
import { isAdmin, useAuth } from '../lib/auth';
import { k, useClasses, useCurrentYear } from '../lib/hooks';
import { fmtDate, fmtDateTime, fmtMoney, REL_LABEL } from '../lib/format';
import type { AttendanceRow, Student } from '../lib/types';
import { Badge, Card, Confirm, CredentialNotice, ErrorBox, Field, Modal, PageHeader, Spinner, Table, useToast } from '../components/ui';

export function StudentsPage() {
  const { user } = useAuth();
  const nav = useNavigate();
  const [classId, setClassId] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'ACTIVE' | 'ARCHIVED'>('ACTIVE');
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const classes = useClasses();
  const { data, isLoading } = useQuery({ queryKey: k('students', classId, q, status), queryFn: () => api.get<Student[]>(`/students${qs({ classId, q, status })}`) });

  return (
    <>
      <PageHeader title="Élèves" subtitle={data ? `${data.length} élève(s)` : undefined}
        actions={isAdmin(user) && <>
          <button className="btn-secondary" onClick={() => setImporting(true)}><FileUp className="size-4" />Importer (CSV)</button>
          <button className="btn-primary" onClick={() => setCreating(true)}><Plus className="size-4" />Nouvel élève</button>
        </>} />
      <Card padded={false}>
        <div className="flex flex-wrap gap-3 border-b border-slate-100 p-4">
          <div className="relative min-w-60 flex-1">
            <Search className="absolute left-3 top-2.5 size-4 text-slate-500" />
            <input aria-label="Rechercher un élève" className="input pl-9" placeholder="Nom, prénom ou matricule…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <select aria-label="Classe" className="input w-48" value={classId} onChange={(e) => setClassId(e.target.value)}>
            <option value="">Toutes les classes</option>
            {classes.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          {isAdmin(user) && <select aria-label="Statut" className="input w-40" value={status} onChange={(e) => setStatus(e.target.value as 'ACTIVE')}>
            <option value="ACTIVE">Actifs</option><option value="ARCHIVED">Archivés</option>
          </select>}
        </div>
        {isLoading ? <Spinner /> : (
          <Table head={['Matricule', 'Nom', 'Classe', 'Sexe', 'Naissance', 'Tuteurs']} empty="Aucun élève trouvé">
            {data?.map((s) => (
              <tr key={s.id} className="cursor-pointer hover:bg-slate-50" onClick={() => nav(`/eleves/${s.id}`)}>
                <td className="td font-mono text-xs text-slate-500">{s.matricule}</td>
                <td className="td font-medium"><Link to={`/eleves/${s.id}`} className="hover:underline" onClick={(e) => e.stopPropagation()}>{s.lastName} {s.firstName}</Link></td>
                <td className="td">{s.className ?? <span className="text-slate-500">—</span>}</td>
                <td className="td">{s.gender ?? '—'}</td>
                <td className="td">{fmtDate(s.birthDate)}</td>
                <td className="td">{s.guardianCount ? <Badge tone="green">{s.guardianCount}</Badge> : <Badge tone="amber">aucun</Badge>}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <StudentForm open={creating} onClose={() => setCreating(false)} />
      <ImportModal open={importing} onClose={() => setImporting(false)} />
    </>
  );
}

function StudentForm({ open, onClose, student }: { open: boolean; onClose: () => void; student?: Student }) {
  const qc = useQueryClient();
  const toast = useToast();
  const classes = useClasses();
  const [f, setF] = useState(() => ({ matricule: student?.matricule ?? '', lastName: student?.lastName ?? '', firstName: student?.firstName ?? '', gender: student?.gender ?? '', birthDate: student?.birthDate ?? '', classId: student?.classId ?? '' }));
  const [g, setG] = useState({ enabled: !student, lastName: '', firstName: '', phone: '', relationship: 'PERE' });
  const [created, setCreated] = useState<{ name: string; phone: string; password: string } | null>(null);
  const m = useMutation({
    mutationFn: () => {
      const body = { ...f, gender: f.gender || null, birthDate: f.birthDate || null, classId: f.classId || null,
        guardian: !student && g.enabled && g.phone ? { lastName: g.lastName, firstName: g.firstName, phone: g.phone, relationship: g.relationship } : undefined };
      return student ? api.patch<Student>(`/students/${student.id}`, body) : api.post<Student & { temporaryPassword?: string }>('/students', body);
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: k('students') }); qc.invalidateQueries({ queryKey: k('student') });
      toast('success', student ? 'Élève mis à jour' : 'Élève inscrit');
      const tp = (r as { temporaryPassword?: string }).temporaryPassword;
      if (tp) setCreated({ name: `${g.firstName} ${g.lastName}`, phone: g.phone, password: tp }); else onClose();
    },
  });
  const set = (key: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [key]: e.target.value });
  return (
    <Modal open={open} onClose={() => { setCreated(null); onClose(); }} title={student ? 'Modifier l’élève' : 'Inscrire un élève'} wide
      footer={created ? <button className="btn-primary" onClick={() => { setCreated(null); onClose(); }}>Terminé</button> : <><button className="btn-secondary" onClick={onClose}>Annuler</button><button className="btn-primary" disabled={m.isPending} onClick={() => m.mutate()}>Enregistrer</button></>}>
      {created ? <CredentialNotice name={created.name} identifier={created.phone} password={created.password} /> : (
        <div className="space-y-4">
          <ErrorBox error={m.error} />
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Matricule"><input className="input" value={f.matricule} onChange={set('matricule')} /></Field>
            <Field label="Nom"><input className="input" value={f.lastName} onChange={set('lastName')} /></Field>
            <Field label="Prénom(s)"><input className="input" value={f.firstName} onChange={set('firstName')} /></Field>
            <Field label="Sexe"><select className="input" value={f.gender} onChange={set('gender')}><option value="">—</option><option value="F">Féminin</option><option value="M">Masculin</option></select></Field>
            <Field label="Date de naissance"><input type="date" className="input" value={f.birthDate} onChange={set('birthDate')} /></Field>
            <Field label="Classe"><select className="input" value={f.classId} onChange={set('classId')}><option value="">— Non affecté —</option>{classes.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          </div>
          {!student && (
            <div className="rounded-lg border border-slate-200 p-4">
              <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={g.enabled} onChange={(e) => setG({ ...g, enabled: e.target.checked })} />Rattacher un parent / tuteur</label>
              {g.enabled && (
                <>
                  <p className="mt-1 text-xs text-slate-500">Si ce numéro correspond déjà à un parent (frère, sœur, autre école), l’élève est ajouté à son compte existant.</p>
                  <div className="mt-3 grid gap-3 sm:grid-cols-4">
                    <Field label="Téléphone"><input className="input" placeholder="+223…" value={g.phone} onChange={(e) => setG({ ...g, phone: e.target.value })} /></Field>
                    <Field label="Nom"><input className="input" value={g.lastName} onChange={(e) => setG({ ...g, lastName: e.target.value })} /></Field>
                    <Field label="Prénom"><input className="input" value={g.firstName} onChange={(e) => setG({ ...g, firstName: e.target.value })} /></Field>
                    <Field label="Lien"><select className="input" value={g.relationship} onChange={(e) => setG({ ...g, relationship: e.target.value })}>{Object.entries(REL_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

const CSV_TEMPLATE = 'matricule;nom;prenom;sexe;date_naissance;classe;parent_nom;parent_prenom;parent_telephone;lien\nLPE20260500;KEÏTA;Mariam;F;14/02/2014;6e A;KEÏTA;Bakary;+22376000000;père\n';

function ImportModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [csv, setCsv] = useState('');
  type Report = { total: number; created: number; updated: number; parentsCreated: number; errors: { line: number; error: string }[]; credentials: { phone: string; name: string; password: string }[] };
  const m = useMutation({ mutationFn: () => api.post<Report>('/students/import', { csv }), onSuccess: () => qc.invalidateQueries({ queryKey: k('students') }) });
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + CSV_TEMPLATE], { type: 'text/csv' })); a.download = 'modele-import-eleves.csv'; a.click();
  };
  const exportCredentials = (r: Report) => {
    downloadCsv('identifiants-parents.csv', ['parent', 'telephone', 'mot_de_passe'], r.credentials.map((c) => [c.name, c.phone, c.password]));
  };
  return (
    <Modal open={open} onClose={() => { m.reset(); setCsv(''); onClose(); }} title="Importer des élèves" wide
      footer={m.data ? <button className="btn-primary" onClick={() => { m.reset(); setCsv(''); onClose(); }}>Fermer</button> : <><button className="btn-secondary" onClick={onClose}>Annuler</button><button className="btn-primary" disabled={!csv || m.isPending} onClick={() => m.mutate()}>Importer</button></>}>
      {m.data ? (
        <div className="space-y-3 text-sm">
          <div className="grid grid-cols-4 gap-3 text-center">
            {[['Lignes', m.data.total], ['Créés', m.data.created], ['Mis à jour', m.data.updated], ['Comptes parents', m.data.parentsCreated]].map(([l, v]) => (
              <div key={l} className="rounded-lg bg-slate-50 p-3"><div className="text-xl font-semibold">{v}</div><div className="text-xs text-slate-500">{l}</div></div>))}
          </div>
          {m.data.errors.length > 0 && <div className="rounded-lg bg-red-50 p-3 text-red-700"><div className="font-medium">{m.data.errors.length} ligne(s) en erreur</div><ul className="mt-1 list-disc pl-5 text-xs">{m.data.errors.map((e) => <li key={e.line}>Ligne {e.line} : {e.error}</li>)}</ul></div>}
          {m.data.credentials.length > 0 && <button className="btn-secondary" onClick={() => exportCredentials(m.data!)}><FileDown className="size-4" />Télécharger les identifiants des nouveaux parents</button>}
        </div>
      ) : (
        <div className="space-y-3">
          <ErrorBox error={m.error} />
          <p className="text-sm text-slate-600">Colonnes attendues (séparateur « ; ») : matricule, nom, prenom, sexe, date_naissance, classe, parent_nom, parent_prenom, parent_telephone, lien. Les élèves déjà connus (même matricule) sont mis à jour ; les parents déjà inscrits (même téléphone) sont réutilisés.</p>
          <div className="flex gap-2">
            <button className="btn-secondary" onClick={download}><FileDown className="size-4" />Modèle CSV</button>
            <label className="btn-secondary cursor-pointer"><FileUp className="size-4" />Choisir un fichier<input type="file" accept=".csv,text/csv" className="hidden" onChange={async (e) => { const file = e.target.files?.[0]; if (file) setCsv(await file.text()); }} /></label>
          </div>
          <textarea aria-label="Contenu CSV" className="input h-48 font-mono text-xs" placeholder="… ou collez le contenu CSV ici" value={csv} onChange={(e) => setCsv(e.target.value)} />
        </div>
      )}
    </Modal>
  );
}

// ─── Fiche élève ────────────────────────────────────────────────
interface StudentDetail extends Student {
  guardians: { guardianshipId: string; relationship: string; isPrimary: boolean; isActive: boolean; parent: { id: string; firstName: string; lastName: string; phone: string | null; email: string | null; lastLoginAt: string | null } }[];
}
interface Balance { totalDue: number; totalPaid: number; balance: number; overdue: number; currency: string; items: { id: string; label: string; amount: number; paid: number; remaining: number; dueDate: string; status: string }[] }

export function StudentDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const admin = isAdmin(user);
  const { year } = useCurrentYear();
  const [lang, setLang] = useState("");
  const [editing, setEditing] = useState(false);
  const [linking, setLinking] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const { data: s, isLoading } = useQuery({ queryKey: k('student', id), queryFn: () => api.get<StudentDetail>(`/students/${id}`) });
  const att = useQuery({ queryKey: k('student-att', id), queryFn: () => api.get<AttendanceRow[]>(`/attendance?studentId=${id}`) });
  const fees = useQuery({ queryKey: k('student-fees', id), queryFn: () => api.get<Balance>(`/fees/students/${id}`), enabled: admin });
  const toggle = useMutation({
    mutationFn: (g: { id: string; isActive: boolean }) => api.patch(`/guardianships/${g.id}`, { isActive: g.isActive }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: k('student', id) }); toast('success', 'Rattachement mis à jour'); },
  });
  const archive = useMutation({
    mutationFn: () => api.patch(`/students/${id}`, { status: s?.status === 'ARCHIVED' ? 'ACTIVE' : 'ARCHIVED' }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: k('student', id) }); setArchiving(false); toast('success', 'Statut modifié'); },
  });
  const photo = useMutation({
    mutationFn: (file: File) => { const fd = new FormData(); fd.append('ownerType', 'student'); fd.append('ownerId', id!); fd.append('files', file); return api.post('/files', fd); },
    onSuccess: () => { qc.invalidateQueries({ queryKey: k('student', id) }); toast('success', 'Photo enregistrée'); },
    onError: (e) => toast('error', (e as Error).message),
  });
  const photoUrl = useQuery({
    queryKey: ['photo', s?.photoFileId], enabled: !!s?.photoFileId,
    queryFn: () => fetchBlobUrl(`/files/${s!.photoFileId}`),
  });

  if (isLoading || !s) return <Spinner />;
  return (
    <>
      <Link to="/eleves" className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="size-4" />Élèves</Link>
      <div className="mb-6 flex flex-wrap items-center gap-4">
        <label className={`relative size-16 overflow-hidden rounded-full bg-brand-100 ${admin ? 'cursor-pointer' : ''}`}>
          {photoUrl.data ? <img src={photoUrl.data} className="size-full object-cover" alt="" /> : <span className="flex size-full items-center justify-center text-xl font-semibold text-brand-700">{s.firstName[0]}{s.lastName[0]}</span>}
          {admin && <><span className="absolute inset-x-0 bottom-0 flex justify-center bg-black/40 py-0.5"><Camera className="size-3 text-white" /></span>
            <input type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && photo.mutate(e.target.files[0])} /></>}
        </label>
        <div className="flex-1">
          <h1 className="text-2xl font-semibold">{s.lastName} {s.firstName} {s.status === 'ARCHIVED' && <Badge tone="gray">Archivé</Badge>}</h1>
          <div className="text-sm text-slate-500">Matricule {s.matricule} · {s.className ?? 'Sans classe'} · né(e) le {fmtDate(s.birthDate)}</div>
        </div>
        {admin && <div className="flex gap-2">
          <button className="btn-secondary" onClick={() => setEditing(true)}>Modifier</button>
          <button className="btn-secondary" onClick={() => setArchiving(true)}><Archive className="size-4" />{s.status === 'ARCHIVED' ? 'Réactiver' : 'Archiver'}</button>
        </div>}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Parents et tuteurs" className="lg:col-span-2" actions={admin && <button className="btn-secondary text-xs" onClick={() => setLinking(true)}><UserPlus className="size-3.5" />Rattacher</button>} padded={false}>
          <Table head={['Nom', 'Lien', 'Contact', 'Dernière connexion', '']} empty="Aucun parent rattaché">
            {s.guardians.map((g) => (
              <tr key={g.guardianshipId} className={g.isActive ? '' : 'opacity-50'}>
                <td className="td font-medium">{g.parent.lastName} {g.parent.firstName} {g.isPrimary && <Badge tone="blue">principal</Badge>}</td>
                <td className="td">{REL_LABEL[g.relationship]}</td>
                <td className="td text-xs">{g.parent.phone}<br />{g.parent.email}</td>
                <td className="td text-xs">{g.parent.lastLoginAt ? fmtDateTime(g.parent.lastLoginAt) : <Badge tone="amber">jamais</Badge>}</td>
                <td className="td text-right">{admin && <button className="text-xs font-medium text-brand-600 hover:underline" onClick={() => toggle.mutate({ id: g.guardianshipId, isActive: !g.isActive })}>{g.isActive ? 'Désactiver' : 'Réactiver'}</button>}</td>
              </tr>
            ))}
          </Table>
        </Card>
        <Card title="Bulletins" actions={<select className="input h-8 w-36 py-0 text-xs" value={lang} onChange={(e) => setLang(e.target.value)} aria-label="Langue du bulletin">
          <option value="">Langue par défaut</option><option value="fr">Français</option><option value="bilingue">Français / arabe</option><option value="ar">Arabe</option></select>}>
          <div className="space-y-2">
            {year?.periods.map((p) => (
              <button key={p.id} className="btn-secondary w-full justify-between" onClick={() => openFile(`/students/${s.id}/report-card.pdf?periodId=${p.id}${lang ? `&lang=${lang}` : ''}`).catch((e) => toast('error', e.message))}>
                {p.name}<FileDown className="size-4" />
              </button>
            ))}
          </div>
        </Card>
        <Card title="Absences et retards" className="lg:col-span-2" padded={false}>
          <Table head={['Date', 'Type', 'Séance', 'Justification']} empty="Aucune absence">
            {att.data?.slice(0, 15).map((a) => (
              <tr key={a.id}>
                <td className="td">{fmtDate(a.date)}</td>
                <td className="td">{a.type === 'ABSENCE' ? <Badge tone="red">Absence</Badge> : <Badge tone="amber">Retard {a.minutesLate ? `${a.minutesLate} min` : ''}</Badge>}</td>
                <td className="td text-slate-500">{a.session ?? '—'}</td>
                <td className="td"><JustBadge s={a.justificationStatus} /> <span className="text-xs text-slate-500">{a.justificationReason}</span></td>
              </tr>
            ))}
          </Table>
        </Card>
        {admin && fees.data && (
          <Card title="Frais de scolarité">
            <div className="text-sm">
              <div className="flex justify-between"><span className="text-slate-500">Total dû</span><span>{fmtMoney(fees.data.totalDue, fees.data.currency)}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Payé</span><span className="text-emerald-700">{fmtMoney(fees.data.totalPaid, fees.data.currency)}</span></div>
              <div className="mt-2 flex justify-between border-t pt-2 font-semibold"><span>Reste</span><span className={fees.data.overdue > 0 ? 'text-red-600' : ''}>{fmtMoney(Math.max(fees.data.balance, 0), fees.data.currency)}</span></div>
              {fees.data.overdue > 0 && <div className="mt-2 text-xs text-red-600">Dont {fmtMoney(fees.data.overdue, fees.data.currency)} en retard</div>}
              <Link to={`/frais?studentId=${s.id}`} className="btn-secondary mt-4 w-full text-xs">Enregistrer un paiement</Link>
            </div>
          </Card>
        )}
      </div>
      {editing && <StudentForm open onClose={() => setEditing(false)} student={s} />}
      <LinkGuardian open={linking} onClose={() => setLinking(false)} studentId={s.id} />
      <Confirm open={archiving} onClose={() => setArchiving(false)} onConfirm={() => archive.mutate()} busy={archive.isPending}
        title={s.status === 'ARCHIVED' ? 'Réactiver l’élève' : 'Archiver l’élève'} message={s.status === 'ARCHIVED' ? 'L’élève redeviendra actif.' : 'L’élève n’apparaîtra plus dans les listes actives. Son historique est conservé.'} />
    </>
  );
}

export function JustBadge({ s }: { s: string }) {
  return s === 'ACCEPTED' ? <Badge tone="green">Justifiée</Badge> : s === 'PENDING' ? <Badge tone="amber">En attente</Badge> : s === 'REJECTED' ? <Badge tone="red">Refusée</Badge> : <Badge>Non justifiée</Badge>;
}

function LinkGuardian({ open, onClose, studentId }: { open: boolean; onClose: () => void; studentId: string }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ phone: '', lastName: '', firstName: '', email: '', relationship: 'MERE' });
  const [found, setFound] = useState<{ id: string; firstName: string; lastName: string } | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const lookup = async () => setFound(f.phone.length >= 8 ? await api.get(`/parents/lookup?q=${encodeURIComponent(f.phone)}`) : null);
  const m = useMutation({
    mutationFn: () => api.post<{ temporaryPassword?: string }>(`/students/${studentId}/guardians`, found ? { parentId: found.id, relationship: f.relationship }
      : { phone: f.phone, lastName: f.lastName, firstName: f.firstName, email: f.email || undefined, relationship: f.relationship }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: k('student', studentId) }); if (r.temporaryPassword) setCreated(r.temporaryPassword); else close(); },
  });
  const close = () => { setF({ phone: '', lastName: '', firstName: '', email: '', relationship: 'MERE' }); setFound(null); setCreated(null); m.reset(); onClose(); };
  return (
    <Modal open={open} onClose={close} title="Rattacher un parent ou tuteur"
      footer={created ? <button className="btn-primary" onClick={close}>Terminé</button> : <><button className="btn-secondary" onClick={close}>Annuler</button><button className="btn-primary" disabled={m.isPending} onClick={() => m.mutate()}><Link2 className="size-4" />Rattacher</button></>}>
      {created ? <CredentialNotice name={`${f.firstName} ${f.lastName}`} identifier={f.phone} password={created} /> : (
        <div className="space-y-3">
          <ErrorBox error={m.error} />
          <Field label="Téléphone du parent" hint="Nous vérifions si un compte existe déjà (fratrie, autre établissement)."><input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} onBlur={lookup} placeholder="+223…" /></Field>
          {found ? <div className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Compte existant : <strong>{found.firstName} {found.lastName}</strong>. L’élève sera ajouté à ce compte.</div> : (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Nom"><input className="input" value={f.lastName} onChange={(e) => setF({ ...f, lastName: e.target.value })} /></Field>
              <Field label="Prénom"><input className="input" value={f.firstName} onChange={(e) => setF({ ...f, firstName: e.target.value })} /></Field>
              <Field label="E-mail (facultatif)" className="sm:col-span-2"><input className="input" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
            </div>
          )}
          <Field label="Lien de parenté"><select className="input" value={f.relationship} onChange={(e) => setF({ ...f, relationship: e.target.value })}>{Object.entries(REL_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        </div>
      )}
    </Modal>
  );
}
