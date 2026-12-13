import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Plus, Search } from 'lucide-react';
import { api, qs } from '../lib/api';
import { k } from '../lib/hooks';
import { fmtDateTime, REL_LABEL, ROLE_LABEL } from '../lib/format';
import type { UserRow } from '../lib/types';
import { Badge, Card, CredentialNotice, ErrorBox, Field, Modal, PageHeader, Spinner, Table, Tabs, useToast } from '../components/ui';

function UserForm({ open, onClose, role, user }: { open: boolean; onClose: () => void; role: 'TEACHER' | 'SCHOOL_ADMIN' | 'PARENT'; user?: UserRow }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ role: user?.role ?? role, lastName: user?.lastName ?? '', firstName: user?.firstName ?? '', phone: user?.phone ?? '', email: user?.email ?? '' });
  const [created, setCreated] = useState<{ password: string } | null>(null);
  const m = useMutation({
    mutationFn: () => {
      const body = { ...f, phone: f.phone || null, email: f.email || null };
      return user ? api.patch(`/users/${user.id}`, { lastName: body.lastName, firstName: body.firstName, phone: body.phone, email: body.email }) : api.post<{ temporaryPassword: string }>('/users', body);
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: k('users') });
      const tp = (r as { temporaryPassword?: string })?.temporaryPassword;
      if (tp) setCreated({ password: tp }); else { toast('success', 'Enregistré'); onClose(); }
    },
  });
  const close = () => { setCreated(null); m.reset(); onClose(); };
  return (
    <Modal open={open} onClose={close} title={user ? 'Modifier le compte' : 'Nouveau compte'}
      footer={created ? <button className="btn-primary" onClick={close}>Terminé</button> : <><button className="btn-secondary" onClick={close}>Annuler</button><button className="btn-primary" disabled={m.isPending} onClick={() => m.mutate()}>Enregistrer</button></>}>
      {created ? <CredentialNotice name={`${f.firstName} ${f.lastName}`} identifier={f.phone || f.email} password={created.password} /> : (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2"><ErrorBox error={m.error} /></div>
          {!user && role !== 'PARENT' && <Field label="Profil" className="sm:col-span-2"><select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as 'TEACHER' })}><option value="TEACHER">Enseignant</option><option value="SCHOOL_ADMIN">Administration / scolarité</option></select></Field>}
          <Field label="Nom"><input className="input" value={f.lastName} onChange={(e) => setF({ ...f, lastName: e.target.value })} /></Field>
          <Field label="Prénom"><input className="input" value={f.firstName} onChange={(e) => setF({ ...f, firstName: e.target.value })} /></Field>
          <Field label="Téléphone" hint="Sert d’identifiant de connexion"><input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="+223…" /></Field>
          <Field label="E-mail"><input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        </div>
      )}
    </Modal>
  );
}

function ResetPassword({ user, onClose }: { user: UserRow | null; onClose: () => void }) {
  const [sms, setSms] = useState(true);
  const m = useMutation({ mutationFn: () => api.post<{ temporaryPassword: string }>(`/users/${user!.id}/reset-password`, { sendSms: sms }) });
  const close = () => { m.reset(); onClose(); };
  return (
    <Modal open={!!user} onClose={close} title="Réinitialiser le mot de passe"
      footer={m.data ? <button className="btn-primary" onClick={close}>Terminé</button> : <><button className="btn-secondary" onClick={close}>Annuler</button><button className="btn-primary" onClick={() => m.mutate()} disabled={m.isPending}>Générer</button></>}>
      {m.data && user ? <CredentialNotice name={`${user.firstName} ${user.lastName}`} identifier={user.phone ?? user.email ?? ''} password={m.data.temporaryPassword} /> : (
        <div className="space-y-3 text-sm">
          <ErrorBox error={m.error} />
          <p>Un nouveau mot de passe provisoire sera généré pour <strong>{user?.firstName} {user?.lastName}</strong>. L’ancien ne fonctionnera plus.</p>
          {user?.phone && <label className="flex items-center gap-2"><input type="checkbox" checked={sms} onChange={(e) => setSms(e.target.checked)} />Envoyer par SMS au {user.phone}</label>}
        </div>
      )}
    </Modal>
  );
}

function UsersTable({ rows, onEdit, onReset, onToggle, parents }: { rows: UserRow[]; onEdit: (u: UserRow) => void; onReset: (u: UserRow) => void; onToggle: (u: UserRow) => void; parents?: boolean }) {
  return (
    <Table head={['Nom', parents ? 'Enfants' : 'Profil', 'Contact', 'Dernière connexion', 'Statut', '']} empty="Aucun compte">
      {rows.map((u) => (
        <tr key={u.id} className="hover:bg-slate-50">
          <td className="td font-medium">{parents ? <Link to={`/parents/${u.id}`} className="hover:text-brand-600">{u.lastName} {u.firstName}</Link> : <>{u.lastName} {u.firstName}</>}</td>
          <td className="td">{parents ? <Badge tone="blue">{u.childrenCount} enfant(s)</Badge> : ROLE_LABEL[u.role]}</td>
          <td className="td text-xs">{u.phone}<br /><span className="text-slate-500">{u.email}</span></td>
          <td className="td text-xs">{u.lastLoginAt ? fmtDateTime(u.lastLoginAt) : <Badge tone="amber">jamais connecté</Badge>}</td>
          <td className="td">{u.isActive ? <Badge tone="green">Actif</Badge> : <Badge tone="red">Désactivé</Badge>}</td>
          <td className="td whitespace-nowrap text-right">
            <button className="text-xs font-medium text-brand-600 hover:underline" onClick={() => onEdit(u)}>Modifier</button>
            <button className="ml-3 text-xs font-medium text-brand-600 hover:underline" onClick={() => onReset(u)}><KeyRound className="inline size-3" /> Mot de passe</button>
            <button className="ml-3 text-xs font-medium text-slate-500 hover:underline" onClick={() => onToggle(u)}>{u.isActive ? 'Désactiver' : 'Activer'}</button>
          </td>
        </tr>
      ))}
    </Table>
  );
}

function useUserActions() {
  const qc = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState<UserRow | null>(null);
  const [resetting, setResetting] = useState<UserRow | null>(null);
  const toggle = useMutation({
    mutationFn: (u: UserRow) => api.patch(`/users/${u.id}`, { isActive: !u.isActive }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: k('users') }); toast('success', 'Statut modifié'); },
  });
  return { editing, setEditing, resetting, setResetting, toggle };
}

export function StaffPage() {
  const [tab, setTab] = useState<'TEACHER' | 'SCHOOL_ADMIN'>('TEACHER');
  const [creating, setCreating] = useState(false);
  const a = useUserActions();
  const { data, isLoading } = useQuery({ queryKey: k('users', tab), queryFn: () => api.get<UserRow[]>(`/users?role=${tab}`) });
  return (
    <>
      <PageHeader title="Personnel" subtitle="Enseignants et membres de l’administration" actions={<button className="btn-primary" onClick={() => setCreating(true)}><Plus className="size-4" />Nouveau compte</button>} />
      <Tabs value={tab} onChange={setTab} items={[{ value: 'TEACHER', label: 'Enseignants' }, { value: 'SCHOOL_ADMIN', label: 'Administration' }]} />
      <Card padded={false}>{isLoading ? <Spinner /> : <UsersTable rows={data ?? []} onEdit={a.setEditing} onReset={a.setResetting} onToggle={(u) => a.toggle.mutate(u)} />}</Card>
      <UserForm open={creating} onClose={() => setCreating(false)} role={tab} />
      {a.editing && <UserForm open onClose={() => a.setEditing(null)} role={tab} user={a.editing} />}
      <ResetPassword user={a.resetting} onClose={() => a.setResetting(null)} />
    </>
  );
}

export function ParentsPage() {
  const [q, setQ] = useState('');
  const a = useUserActions();
  const { data, isLoading } = useQuery({ queryKey: k('users', 'PARENT', q), queryFn: () => api.get<UserRow[]>(`/users${qs({ role: 'PARENT', q })}`) });
  const activated = data?.filter((u) => u.lastLoginAt).length ?? 0;
  return (
    <>
      <PageHeader title="Parents" subtitle={data ? `${data.length} parents · ${activated} ont déjà utilisé l’application` : undefined} />
      <Card padded={false}>
        <div className="border-b border-slate-100 p-4">
          <div className="relative max-w-md"><Search className="absolute left-3 top-2.5 size-4 text-slate-500" /><input aria-label="Rechercher" className="input pl-9" placeholder="Nom ou téléphone…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <p className="mt-2 text-xs text-slate-500">Pour créer un compte parent, rattachez-le depuis la fiche d’un élève (ou par import CSV) : le lien de parenté est ainsi toujours renseigné.</p>
        </div>
        {isLoading ? <Spinner /> : <UsersTable parents rows={data ?? []} onEdit={a.setEditing} onReset={a.setResetting} onToggle={(u) => a.toggle.mutate(u)} />}
      </Card>
      {a.editing && <UserForm open onClose={() => a.setEditing(null)} role="PARENT" user={a.editing} />}
      <ResetPassword user={a.resetting} onClose={() => a.setResetting(null)} />
    </>
  );
}

interface ParentDetail extends UserRow { children: { guardianshipId: string; relationship: string; isActive: boolean; isPrimary: boolean; student: { id: string; firstName: string; lastName: string; matricule: string; className: string | null; sameSchool: boolean } }[] }

export function ParentDetailPage({ id }: { id: string }) {
  const { data, isLoading } = useQuery({ queryKey: k('parent', id), queryFn: () => api.get<ParentDetail>(`/users/${id}`) });
  if (isLoading || !data) return <Spinner />;
  return (
    <>
      <PageHeader title={`${data.lastName} ${data.firstName}`} subtitle={`${data.phone ?? ''} ${data.email ? `· ${data.email}` : ''}`} />
      <Card title="Enfants rattachés à ce compte" padded={false}>
        <Table head={['Élève', 'Matricule', 'Classe', 'Lien', 'Statut']}>
          {data.children.map((c) => (
            <tr key={c.guardianshipId}>
              <td className="td font-medium">{c.student.sameSchool ? <Link className="hover:text-brand-600" to={`/eleves/${c.student.id}`}>{c.student.lastName} {c.student.firstName}</Link> : <>{c.student.lastName} {c.student.firstName}</>}</td>
              <td className="td font-mono text-xs">{c.student.matricule}</td>
              <td className="td">{c.student.className ?? '—'} {!c.student.sameSchool && <Badge tone="violet">autre établissement</Badge>}</td>
              <td className="td">{REL_LABEL[c.relationship]}{c.isPrimary && <> <Badge tone="blue">principal</Badge></>}</td>
              <td className="td">{c.isActive ? <Badge tone="green">Actif</Badge> : <Badge>Inactif</Badge>}</td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
