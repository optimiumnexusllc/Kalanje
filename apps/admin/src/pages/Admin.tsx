import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { api, qs, setActiveSchool } from '../lib/api';
import { k, useSubjects, useYears } from '../lib/hooks';
import { fmtDate, fmtDateTime, ROLE_LABEL } from '../lib/format';
import type { School } from '../lib/types';
import { Badge, Card, ErrorBox, Field, Modal, PageHeader, Spinner, Table, Tabs, useToast } from '../components/ui';

export const TYPE_LABEL: Record<string, string> = { PRESCOLAIRE: 'Préscolaire', FONDAMENTAL: 'Fondamental', LYCEE: 'Lycée', FRANCO_ARABE: 'Franco-arabe / Médersa', CENTRE_FORMATION: 'Centre de formation', SUPERIEUR: 'Supérieur', COMPLEXE: 'Complexe scolaire' };
const LBL = { student: 'Élève', students: 'Élèves', class: 'Classe', classes: 'Classes', teacher: 'Enseignant' };
const MODULES: Record<string, string> = { grades: 'Notes et bulletins', homework: 'Devoirs', timetable: 'Emploi du temps', attendance: 'Absences', fees: 'Frais de scolarité', messaging: 'Messagerie', announcements: 'Annonces', onlinePayments: 'Paiement en ligne', studentSpace: 'Espace élève' };

// ─── Journal d'audit ────────────────────────────────────────────
interface AuditRow { id: string; action: string; entity: string; entityId: string | null; before: unknown; after: unknown; ip: string | null; createdAt: string; userName: string; userRole: string | null }
const ACTIONS: Record<string, string> = {
  LOGIN_FAILED: 'Échec de connexion', SECURITY_TOKEN_REUSE: 'Réutilisation de jeton (alerte)', MFA_ENABLE: 'Activation double authentification', MFA_DISABLE: 'Désactivation double authentification',
  SYNC_NODE_CREATE: 'Enrôlement instance locale', SYNC_NODE_REVOKE: 'Révocation instance locale', SYNC_CONFLICT_RESOLVE: 'Arbitrage de conflit',
  LOGIN: 'Connexion', CREATE: 'Création', UPDATE: 'Modification', DELETE: 'Suppression', GRADE_CHANGE: 'Note modifiée après publication', PUBLISH: 'Publication des notes',
  IMPORT: 'Import CSV', LINK_GUARDIAN: 'Rattachement parent', PASSWORD_RESET_BY_ADMIN: 'Réinit. mot de passe', PASSWORD_CHANGE: 'Changement mot de passe',
  PASSWORD_RESET: 'Réinit. par code', JUSTIFICATION: 'Décision justificatif', PROMOTE: 'Changement de classe', ARCHIVE: 'Archivage',
};

export function AuditPage() {
  const [action, setAction] = useState('');
  const [open, setOpen] = useState<AuditRow | null>(null);
  const { data, isLoading } = useQuery({ queryKey: k('audit', action), queryFn: () => api.get<AuditRow[]>(`/admin/audit${qs({ action })}`) });
  const verify = useMutation({ mutationFn: () => api.get<{ intact: boolean; verifiedAt: string; nodes: { node: string; checked: number; intact: boolean; brokenAt: number | null }[] }>('/admin/audit/verify') });
  return (
    <>
      <PageHeader title="Journal d’audit" subtitle="Traçabilité des actions sensibles, chaînée cryptographiquement (SHA-256)"
        actions={<button className="btn-secondary" onClick={() => verify.mutate()} disabled={verify.isPending}><ShieldCheck className="size-4" />Vérifier l’intégrité</button>} />
      {verify.data && (
        <div className={`mb-4 rounded-lg border p-4 text-sm ${verify.data.intact ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-300 bg-red-50 text-red-800'}`}>
          <div className="font-semibold">{verify.data.intact ? 'Journal intègre : aucune entrée n’a été modifiée ni supprimée.' : 'ALERTE : le journal a été altéré.'}</div>
          <ul className="mt-1 text-xs">{verify.data.nodes.map((n) => <li key={n.node}>{n.node === 'central' ? 'Serveur central' : `Instance locale ${n.node.slice(0, 8)}`} : {n.checked} entrées vérifiées {n.intact ? '✓' : `— rupture à l’entrée n°${n.brokenAt}`}</li>)}</ul>
        </div>
      )}
      <Card padded={false}>
        <div className="border-b border-slate-100 p-4">
          <select aria-label="Filtrer par action" className="input w-72" value={action} onChange={(e) => setAction(e.target.value)}>
            <option value="">Toutes les actions</option>{Object.entries(ACTIONS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
        {isLoading ? <Spinner /> : (
          <Table head={['Date', 'Utilisateur', 'Action', 'Objet', 'Détail']}>
            {data?.map((a) => (
              <tr key={a.id} className="hover:bg-slate-50">
                <td className="td whitespace-nowrap text-xs">{fmtDateTime(a.createdAt)}</td>
                <td className="td">{a.userName}<div className="text-xs text-slate-500">{a.userRole ? ROLE_LABEL[a.userRole] : ''}</div></td>
                <td className="td"><Badge tone={a.action.startsWith('SECURITY') ? 'red' : a.action === 'GRADE_CHANGE' || a.action === 'DELETE' || a.action === 'LOGIN_FAILED' ? 'amber' : 'gray'}>{ACTIONS[a.action] ?? a.action}</Badge></td>
                <td className="td text-xs text-slate-500">{a.entity}</td>
                <td className="td">{(a.before !== null || a.after !== null) && <button className="text-xs text-brand-600 hover:underline" onClick={() => setOpen(a)}>Voir</button>}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Modal open={!!open} onClose={() => setOpen(null)} title={open ? ACTIONS[open.action] ?? open.action : ''} wide>
        {open && <div className="grid gap-4 sm:grid-cols-2 text-xs">
          <div><div className="label">Avant</div><pre className="overflow-auto rounded bg-slate-50 p-3">{JSON.stringify(open.before, null, 2)}</pre></div>
          <div><div className="label">Après</div><pre className="overflow-auto rounded bg-slate-50 p-3">{JSON.stringify(open.after, null, 2)}</pre></div>
          <div className="text-slate-500">Adresse IP : {open.ip ?? '—'}</div>
        </div>}
      </Modal>
    </>
  );
}

// ─── Paramètres de l'établissement ──────────────────────────────
export function SettingsPage() {
  const [tab, setTab] = useState<'school' | 'years' | 'subjects'>('school');
  return (
    <>
      <PageHeader title="Paramètres" subtitle="Établissement, années scolaires, périodes et matières" />
      <Tabs value={tab} onChange={setTab} items={[{ value: 'school', label: 'Établissement' }, { value: 'years', label: 'Années & périodes' }, { value: 'subjects', label: 'Matières' }]} />
      {tab === 'school' && <SchoolSettings />}
      {tab === 'years' && <YearsSettings />}
      {tab === 'subjects' && <SubjectsSettings />}
    </>
  );
}

function SchoolSettings() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data } = useQuery({ queryKey: k('school'), queryFn: () => api.get<School>('/schools/current') });
  const [f, setF] = useState<School | null>(null);
  const s = f ?? data;
  const m = useMutation({ mutationFn: () => api.patch(`/schools/${s!.id}`, { name: s!.name, city: s!.city ?? undefined, address: s!.address ?? undefined, phone: s!.phone ?? undefined, email: s!.email ?? '', motto: s!.motto ?? undefined, settings: s!.settings }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: k('school') }); toast('success', 'Paramètres enregistrés'); } });
  if (!s) return <Spinner />;
  const set = (patch: Partial<School>) => setF({ ...s, ...patch });
  return (
    <Card>
      <ErrorBox error={m.error} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Nom de l’établissement"><input className="input" value={s.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="Code"><input className="input" value={s.code} disabled /></Field>
        <Field label="Ville / quartier"><input className="input" value={s.city ?? ''} onChange={(e) => set({ city: e.target.value })} /></Field>
        <Field label="Adresse"><input className="input" value={s.address ?? ''} onChange={(e) => set({ address: e.target.value })} /></Field>
        <Field label="Téléphone"><input className="input" value={s.phone ?? ''} onChange={(e) => set({ phone: e.target.value })} /></Field>
        <Field label="E-mail"><input className="input" value={s.email ?? ''} onChange={(e) => set({ email: e.target.value })} /></Field>
        <Field label="Devise (bulletin)" className="sm:col-span-2"><input className="input" value={s.motto ?? ''} onChange={(e) => set({ motto: e.target.value })} /></Field>
        <div className="rounded-lg bg-slate-50 p-3 text-sm sm:col-span-2">Type : <strong>{TYPE_LABEL[s.type]}</strong> · adresse : <code>{s.slug}.kalanje.com</code></div>
        <Field label="Notation sur"><select className="input" value={s.settings.gradeScale} onChange={(e) => set({ settings: { ...s.settings, gradeScale: Number(e.target.value) } })}><option value={10}>10 (1er cycle fondamental)</option><option value={20}>20</option><option value={100}>100</option></select></Field>
        <Field label="Découpage de l’année"><select className="input" value={s.settings.periodType ?? 'TRIMESTRE'} onChange={(e) => set({ settings: { ...s.settings, periodType: e.target.value as 'TRIMESTRE', periodLabel: e.target.value === 'SEMESTRE' ? 'Semestre' : 'Trimestre' } })}><option value="TRIMESTRE">Trimestres</option><option value="SEMESTRE">Semestres</option></select></Field>
        <Field label="Désignation des élèves (singulier / pluriel)"><div className="flex gap-2">
          <input className="input" value={s.settings.labels?.student ?? 'Élève'} onChange={(e) => set({ settings: { ...s.settings, labels: { ...LBL, ...s.settings.labels, student: e.target.value } } })} />
          <input className="input" value={s.settings.labels?.students ?? 'Élèves'} onChange={(e) => set({ settings: { ...s.settings, labels: { ...LBL, ...s.settings.labels, students: e.target.value } } })} /></div></Field>
        <Field label="Désignation des classes (singulier / pluriel)"><div className="flex gap-2">
          <input className="input" value={s.settings.labels?.class ?? 'Classe'} onChange={(e) => set({ settings: { ...s.settings, labels: { ...LBL, ...s.settings.labels, class: e.target.value } } })} />
          <input className="input" value={s.settings.labels?.classes ?? 'Classes'} onChange={(e) => set({ settings: { ...s.settings, labels: { ...LBL, ...s.settings.labels, classes: e.target.value } } })} /></div></Field>
        <Field label="Langues des documents" className="sm:col-span-2"><div className="flex flex-wrap gap-3 text-sm">
          {[['fr', 'Français'], ['ar', 'Arabe (العربية)'], ['bm', 'Bambara'], ['en', 'Anglais']].map(([v, l]) => (
            <label key={v} className="flex items-center gap-1.5"><input type="checkbox" checked={(s.settings.languages ?? ['fr']).includes(v)}
              onChange={(e) => set({ settings: { ...s.settings, languages: e.target.checked ? [...(s.settings.languages ?? ['fr']), v] : (s.settings.languages ?? ['fr']).filter((x) => x !== v) } })} />{l}</label>))}
        </div></Field>
        <Field label="Nom de l’établissement en arabe" hint="Affiché sur les bulletins bilingues et arabes"><input className="input text-right" dir="rtl" lang="ar" value={s.settings.nameAr ?? ''} placeholder="مدرسة …" onChange={(e) => set({ settings: { ...s.settings, nameAr: e.target.value } })} /></Field>
        <Field label="Langue des bulletins PDF"><select className="input" value={s.settings.reportCardLanguage ?? ((s.settings.languages ?? []).includes('ar') ? 'bilingue' : 'fr')} onChange={(e) => set({ settings: { ...s.settings, reportCardLanguage: e.target.value as 'fr' } })}>
          <option value="fr">Français</option><option value="bilingue">Bilingue français / arabe (deux écritures)</option><option value="ar">Arabe — mise en page de droite à gauche</option></select></Field>
        <Field label="Modules actifs" className="sm:col-span-2"><div className="flex flex-wrap gap-3 text-sm">
          {Object.entries(MODULES).map(([v, l]) => (
            <label key={v} className="flex items-center gap-1.5"><input type="checkbox" checked={s.settings.modules?.[v] !== false}
              onChange={(e) => set({ settings: { ...s.settings, modules: { ...s.settings.modules, [v]: e.target.checked } } })} />{l}</label>))}
        </div></Field>
        <Field label="Couleur"><input type="color" className="h-9 w-20 rounded" value={s.settings.primaryColor ?? '#047857'} onChange={(e) => set({ settings: { ...s.settings, primaryColor: e.target.value } })} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={s.settings.showRank} onChange={(e) => set({ settings: { ...s.settings, showRank: e.target.checked } })} />Afficher le rang de l’élève aux parents et sur le bulletin</label>
        <Field label="Monnaie"><input className="input w-32" value={s.settings.currency} onChange={(e) => set({ settings: { ...s.settings, currency: e.target.value } })} /></Field>
      </div>
      <div className="mt-6 flex justify-end"><button className="btn-primary" disabled={!f || m.isPending} onClick={() => m.mutate()}>Enregistrer</button></div>
    </Card>
  );
}

function YearsSettings() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading } = useYears();
  const [creating, setCreating] = useState(false);
  const inv = () => qc.invalidateQueries({ queryKey: k('years') });
  const setCurrent = useMutation({ mutationFn: (id: string) => api.patch(`/years/${id}`, { isCurrent: true }), onSuccess: () => { inv(); qc.invalidateQueries(); toast('success', 'Année en cours modifiée'); } });
  const close = useMutation({ mutationFn: (p: { id: string; isClosed: boolean }) => api.patch(`/periods/${p.id}`, { isClosed: p.isClosed }), onSuccess: inv });
  const [f, setF] = useState({ label: '', startDate: '', endDate: '', isCurrent: false });
  const create = useMutation({
    mutationFn: () => {
      const y = Number(f.startDate.slice(0, 4));
      return api.post('/years', { ...f, periods: [
        { name: 'Trimestre 1', startDate: f.startDate, endDate: `${y}-12-20` },
        { name: 'Trimestre 2', startDate: `${y + 1}-01-05`, endDate: `${y + 1}-03-28` },
        { name: 'Trimestre 3', startDate: `${y + 1}-04-06`, endDate: f.endDate },
      ] });
    },
    onSuccess: () => { inv(); setCreating(false); toast('success', 'Année créée avec 3 trimestres'); },
  });
  if (isLoading) return <Spinner />;
  return (
    <div className="space-y-4">
      <div className="flex justify-end"><button className="btn-primary" onClick={() => setCreating(true)}><Plus className="size-4" />Nouvelle année scolaire</button></div>
      {data?.map((y) => (
        <Card key={y.id} title={<>{y.label} {y.isCurrent && <Badge tone="green">en cours</Badge>}</>} actions={!y.isCurrent && <button className="btn-secondary text-xs" onClick={() => setCurrent.mutate(y.id)}>Définir comme année en cours</button>} padded={false}>
          <Table head={['Période', 'Du', 'Au', 'Statut', '']}>
            {y.periods.map((p) => (
              <tr key={p.id}>
                <td className="td font-medium">{p.name}</td><td className="td">{fmtDate(p.startDate)}</td><td className="td">{fmtDate(p.endDate)}</td>
                <td className="td">{p.isClosed ? <Badge>Clôturée</Badge> : <Badge tone="green">Ouverte</Badge>}</td>
                <td className="td text-right"><button className="text-xs font-medium text-brand-600 hover:underline" onClick={() => close.mutate({ id: p.id, isClosed: !p.isClosed })}>{p.isClosed ? 'Rouvrir' : 'Clôturer'}</button></td>
              </tr>
            ))}
          </Table>
        </Card>
      ))}
      <Modal open={creating} onClose={() => setCreating(false)} title="Nouvelle année scolaire"
        footer={<><button className="btn-secondary" onClick={() => setCreating(false)}>Annuler</button><button className="btn-primary" disabled={!f.label || !f.startDate || !f.endDate} onClick={() => create.mutate()}>Créer</button></>}>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2"><ErrorBox error={create.error} /></div>
          <Field label="Libellé" className="sm:col-span-2"><input className="input" placeholder="2027-2028" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} /></Field>
          <Field label="Rentrée"><input type="date" className="input" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} /></Field>
          <Field label="Fin d’année"><input type="date" className="input" value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></Field>
          <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={f.isCurrent} onChange={(e) => setF({ ...f, isCurrent: e.target.checked })} />Définir comme année en cours</label>
          <p className="text-xs text-slate-500 sm:col-span-2">Trois trimestres sont créés automatiquement ; leurs dates sont modifiables ensuite.</p>
        </div>
      </Modal>
    </div>
  );
}

function SubjectsSettings() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading } = useSubjects();
  const [f, setF] = useState({ name: '', nameAr: '', code: '', color: '#2563eb' });
  const inv = () => qc.invalidateQueries({ queryKey: k('subjects') });
  const add = useMutation({ mutationFn: () => api.post('/subjects', { ...f, nameAr: f.nameAr || null }), onSuccess: () => { inv(); setF({ name: '', nameAr: '', code: '', color: '#2563eb' }); }, onError: (e) => toast('error', (e as Error).message) });
  const upd = useMutation({ mutationFn: (p: { id: string; color: string }) => api.patch(`/subjects/${p.id}`, { color: p.color }), onSuccess: inv });
  const del = useMutation({ mutationFn: (id: string) => api.del(`/subjects/${id}`), onSuccess: inv, onError: (e) => toast('error', (e as Error).message) });
  if (isLoading) return <Spinner />;
  return (
    <Card padded={false}>
      <Table head={['Couleur', 'Matière', 'Intitulé arabe', 'Code', '']}>
        {data?.map((s) => (
          <tr key={s.id}>
            <td className="td w-20"><input aria-label="Couleur de la matière" type="color" value={s.color} onChange={(e) => upd.mutate({ id: s.id, color: e.target.value })} className="h-7 w-10 cursor-pointer rounded border-0" /></td>
            <td className="td font-medium">{s.name}</td><td className="td" dir="rtl" lang="ar">{s.nameAr}</td><td className="td font-mono text-xs">{s.code}</td>
            <td className="td text-right"><button className="btn-ghost p-1.5 text-red-600" onClick={() => confirm('Supprimer cette matière ?') && del.mutate(s.id)} aria-label="Supprimer"><Trash2 className="size-4" /></button></td>
          </tr>
        ))}
      </Table>
      <div className="flex flex-wrap items-end gap-3 border-t border-slate-100 p-4">
        <Field label="Nom"><input className="input w-64" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Intitulé arabe"><input className="input w-48" dir="rtl" lang="ar" value={f.nameAr} onChange={(e) => setF({ ...f, nameAr: e.target.value })} /></Field>
        <Field label="Code"><input className="input w-24" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field>
        <Field label="Couleur"><input type="color" className="h-9 w-14 rounded" value={f.color} onChange={(e) => setF({ ...f, color: e.target.value })} /></Field>
        <button className="btn-primary" disabled={!f.name || !f.code} onClick={() => add.mutate()}><Plus className="size-4" />Ajouter</button>
      </div>
    </Card>
  );
}

// ─── Établissements (super-admin) ───────────────────────────────
export function SchoolsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading } = useQuery({ queryKey: ['schools'], queryFn: () => api.get<School[]>('/schools') });
  const [creating, setCreating] = useState(false);
  const [f, setF] = useState({ name: '', code: '', type: 'LYCEE', slug: '', city: '', phone: '', email: '', primaryColor: '#047857' });
  const types = useQuery({ queryKey: ['school-types'], queryFn: () => api.get<{ value: string; label: string; levels: string[]; gradeScale: number; periodType: string; subjects: number }[]>('/school-types') });
  const tpl = types.data?.find((t) => t.value === f.type);
  const [admin, setAdmin] = useState({ firstName: '', lastName: '', email: '', phone: '' });
  const [result, setResult] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: async () => {
      const s = await api.post<School>('/schools', { ...f, email: f.email || undefined, slug: f.slug || undefined });
      setActiveSchool(s.id);
      const u = await api.post<{ temporaryPassword: string }>('/users', { role: 'SCHOOL_ADMIN', ...admin, email: admin.email || null, phone: admin.phone || null });
      return u.temporaryPassword;
    },
    onSuccess: (pw) => { qc.invalidateQueries({ queryKey: ['schools'] }); setResult(pw); toast('success', 'Établissement créé'); },
  });
  return (
    <>
      <PageHeader title="Établissements" subtitle="Écoles partenaires de la plateforme" actions={<button className="btn-primary" onClick={() => setCreating(true)}><Plus className="size-4" />Nouvel établissement</button>} />
      <Card padded={false}>
        {isLoading ? <Spinner /> : (
          <Table head={['Établissement', 'Type', 'Ville', 'Effectif', 'Statut', '']}>
            {data?.map((s) => (
              <tr key={s.id}>
                <td className="td font-medium">{s.name}<div className="font-mono text-[11px] text-slate-500">{s.slug}</div></td><td className="td"><Badge tone="blue">{TYPE_LABEL[s.type]}</Badge></td><td className="td">{s.city}</td><td className="td">{s.studentCount}</td>
                <td className="td">{s.isActive ? <Badge tone="green">Actif</Badge> : <Badge>Suspendu</Badge>}</td>
                <td className="td text-right"><button className="text-xs font-medium text-brand-600 hover:underline" onClick={() => { setActiveSchool(s.id); qc.clear(); location.assign('/'); }}>Ouvrir</button></td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Modal open={creating} onClose={() => { setCreating(false); setResult(null); m.reset(); }} title="Nouvel établissement" wide
        footer={result ? <button className="btn-primary" onClick={() => { setCreating(false); setResult(null); location.assign('/parametres'); }}>Configurer l’établissement</button> : <><button className="btn-secondary" onClick={() => setCreating(false)}>Annuler</button><button className="btn-primary" disabled={m.isPending} onClick={() => m.mutate()}>Créer</button></>}>
        {result ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            Compte du chef d’établissement créé. Identifiant : <strong>{admin.email || admin.phone}</strong> — mot de passe provisoire : <code className="font-mono font-semibold">{result}</code>
          </div>
        ) : (
          <div className="space-y-4">
            <ErrorBox error={m.error} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Nom"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
              <Field label="Code court" hint="ex. LPE"><input className="input" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field>
              <Field label="Type d’établissement" className="sm:col-span-2"><select className="input" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{types.data?.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></Field>
              {tpl && <div className="rounded-lg bg-brand-50 p-3 text-xs text-brand-900 sm:col-span-2">Environnement créé automatiquement : notation sur {tpl.gradeScale}, {tpl.periodType === 'SEMESTRE' ? 'semestres' : 'trimestres'}, {tpl.subjects} matières du programme, niveaux {tpl.levels.slice(0, 4).join(', ')}{tpl.levels.length > 4 ? '…' : ''}</div>}
              <Field label="Adresse web (identifiant)" hint="ex. lycee-excellence → lycee-excellence.kalanje.com"><input className="input" value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })} placeholder="automatique" /></Field>
              <Field label="Couleur de l’établissement"><input type="color" className="h-9 w-20 rounded" value={f.primaryColor} onChange={(e) => setF({ ...f, primaryColor: e.target.value })} /></Field>
              <Field label="Ville"><input className="input" value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></Field>
              <Field label="Téléphone"><input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
            </div>
            <div className="text-sm font-medium">Chef d’établissement (compte administrateur)</div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Prénom"><input className="input" value={admin.firstName} onChange={(e) => setAdmin({ ...admin, firstName: e.target.value })} /></Field>
              <Field label="Nom"><input className="input" value={admin.lastName} onChange={(e) => setAdmin({ ...admin, lastName: e.target.value })} /></Field>
              <Field label="E-mail"><input className="input" value={admin.email} onChange={(e) => setAdmin({ ...admin, email: e.target.value })} /></Field>
              <Field label="Téléphone"><input className="input" value={admin.phone} onChange={(e) => setAdmin({ ...admin, phone: e.target.value })} /></Field>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
