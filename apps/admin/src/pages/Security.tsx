import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, CloudOff, Copy, KeyRound, RefreshCw, Server, ShieldCheck, Trash2, Wifi } from 'lucide-react';
import { api, getSession, setSession } from '../lib/api';
import { useAuth } from '../lib/auth';
import { k } from '../lib/hooks';
import { fmtDateTime } from '../lib/format';
import { Badge, Card, Confirm, Empty, ErrorBox, Field, Modal, PageHeader, Spinner, Table, useToast } from '../components/ui';

// ─── Sécurité du compte : double authentification ───
export function SecurityPage() {
  const { user, refreshUser } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [setup, setSetup] = useState<{ secret: string; qrDataUrl: string } | null>(null);
  const [code, setCode] = useState('');
  const start = useMutation({ mutationFn: () => api.post<{ secret: string; qrDataUrl: string }>('/auth/mfa/setup'), onSuccess: setSetup });
  const enable = useMutation({
    mutationFn: () => api.post<{ accessToken: string; refreshToken: string; user: NonNullable<typeof user> }>('/auth/mfa/enable', { code }),
    onSuccess: async (r) => {
      const s = getSession(); if (s) setSession({ ...s, accessToken: r.accessToken, refreshToken: r.refreshToken, user: r.user });
      await refreshUser(); setSetup(null); setCode('');
      toast('success', 'Double authentification activée');
      nav('/');
    },
  });
  return (
    <>
      <PageHeader title="Sécurité du compte" subtitle="Protégez l’accès aux données des élèves et des familles" />
      {user?.mfaSetupRequired && (
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />La double authentification est obligatoire pour votre profil. Activez-la pour accéder à la console.
        </div>
      )}
      <Card title={<span className="flex items-center gap-2"><ShieldCheck className="size-4 text-brand-600" />Double authentification (code à 6 chiffres)</span>}
        actions={user?.mfaEnabled ? <Badge tone="green">Activée</Badge> : <Badge tone="amber">Désactivée</Badge>}>
        {user?.mfaEnabled ? (
          <p className="text-sm text-slate-600">À chaque connexion, un code généré par votre téléphone vous est demandé en plus du mot de passe. Même si votre mot de passe était volé, votre compte resterait protégé.</p>
        ) : !setup ? (
          <div className="space-y-3 text-sm text-slate-600">
            <p>Installez une application d’authentification gratuite (Google Authenticator, Microsoft Authenticator ou Aegis) sur votre téléphone, puis cliquez sur « Configurer ». Elle fonctionne sans connexion Internet.</p>
            <ErrorBox error={start.error} />
            <button className="btn-primary" onClick={() => start.mutate()} disabled={start.isPending}><KeyRound className="size-4" />Configurer</button>
          </div>
        ) : (
          <div className="grid gap-6 md:grid-cols-[240px_1fr]">
            <div className="text-center">
              <img src={setup.qrDataUrl} alt="QR code de configuration" className="mx-auto rounded-lg border" />
              <div className="mt-2 text-xs text-slate-500">ou saisissez la clé :</div>
              <code className="break-all text-xs font-semibold">{setup.secret.match(/.{1,4}/g)?.join(' ')}</code>
            </div>
            <div className="space-y-3">
              <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-600">
                <li>Dans l’application, choisissez « Ajouter un compte » puis « Scanner un QR code ».</li>
                <li>Saisissez ci-dessous le code à 6 chiffres affiché.</li>
              </ol>
              <ErrorBox error={enable.error} />
              <Field label="Code de vérification"><input className="input w-40 text-center font-mono text-lg tracking-widest" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></Field>
              <button className="btn-primary" disabled={code.length !== 6 || enable.isPending} onClick={() => enable.mutate()}>Activer</button>
            </div>
          </div>
        )}
      </Card>
    </>
  );
}

// ─── Synchronisation (instance locale ↔ serveur central) ───
interface Status { role: 'central' | 'edge'; nodeId: string; centralUrl: string | null; lastSuccessAt: string | null; lastAttemptAt: string | null; lastError: string | null; pendingChanges: number; openConflicts: number; intervalSec: number }
interface SyncNode { id: string; name: string; lastSeenAt: string | null; lastIp: string | null; revokedAt: string | null; createdAt: string; online: boolean }
interface Conflict { id: string; tableName: string; pk: string; error: string; origin: string; createdAt: string }

const TABLE_LABEL: Record<string, string> = { students: 'Élève', users: 'Compte', grades: 'Note', attendance: 'Absence', payments: 'Paiement', classes: 'Classe', subjects: 'Matière', guardianships: 'Rattachement' };

export function SyncPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const status = useQuery({ queryKey: k('sync-status'), queryFn: () => api.get<Status>('/sync-admin/status'), refetchInterval: 15_000 });
  const nodes = useQuery({ queryKey: k('sync-nodes'), queryFn: () => api.get<SyncNode[]>('/sync-admin/nodes'), enabled: status.data?.role === 'central' });
  const conflicts = useQuery({ queryKey: k('sync-conflicts'), queryFn: () => api.get<Conflict[]>('/sync-admin/conflicts') });
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('Serveur de l’établissement');
  type Enrolled = { env?: string; enrollmentCode: string; enrollmentExpiresAt: string; installCommand: string };
  const [enrolled, setEnrolled] = useState<Enrolled | null>(null);
  const [revoking, setRevoking] = useState<SyncNode | null>(null);
  const now = useMutation({
    mutationFn: () => api.post<{ pushed: number; pulled: number }>('/sync-admin/now'),
    onSuccess: (r) => { qc.invalidateQueries(); toast('success', `Synchronisé : ${r.pushed} envoyé(s), ${r.pulled} reçu(s)`); },
    onError: (e) => toast('error', (e as Error).message),
  });
  const newCode = useMutation({ mutationFn: (id: string) => api.post<Enrolled>(`/sync-admin/nodes/${id}/enrollment-code`), onSuccess: (r) => { setEnrolled(r); setCreating(true); } });
  const enroll = useMutation({ mutationFn: () => api.post<Enrolled>('/sync-admin/nodes', { name }), onSuccess: (r) => { setEnrolled(r); qc.invalidateQueries({ queryKey: k('sync-nodes') }); } });
  const revoke = useMutation({ mutationFn: (id: string) => api.del(`/sync-admin/nodes/${id}`), onSuccess: () => { setRevoking(null); qc.invalidateQueries({ queryKey: k('sync-nodes') }); toast('success', 'Instance révoquée'); } });
  const resolve = useMutation({ mutationFn: (p: { id: string; action: 'dismiss' | 'retry' }) => api.post(`/sync-admin/conflicts/${p.id}/resolve`, { action: p.action }), onSuccess: () => qc.invalidateQueries({ queryKey: k('sync-conflicts') }), onError: (e) => toast('error', (e as Error).message) });
  const s = status.data;
  if (status.isLoading || !s) return <Spinner />;
  const healthy = s.role === 'central' || (!!s.lastSuccessAt && !s.lastError);
  return (
    <>
      <PageHeader title="Synchronisation" subtitle={s.role === 'edge' ? 'Instance locale de l’établissement : fonctionne sans Internet et se synchronise dès que la connexion revient' : 'Serveur central : instances locales des établissements'}
        actions={s.role === 'edge' ? <button className="btn-primary" onClick={() => now.mutate()} disabled={now.isPending}><RefreshCw className={`size-4 ${now.isPending ? 'animate-spin' : ''}`} />Synchroniser maintenant</button>
          : <button className="btn-primary" onClick={() => { setEnrolled(null); setCreating(true); }}><Server className="size-4" />Enrôler une instance locale</button>} />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <div className={`card flex items-center gap-3 p-5 ${healthy ? '' : 'border-amber-300'}`}>
          {healthy ? <Wifi className="size-8 text-emerald-600" /> : <CloudOff className="size-8 text-amber-600" />}
          <div>
            <div className="font-semibold">{s.role === 'edge' ? (healthy ? 'Connecté au serveur central' : 'Hors connexion') : 'Serveur central'}</div>
            <div className="text-xs text-slate-500">{s.role === 'edge' ? `Dernière synchronisation : ${fmtDateTime(s.lastSuccessAt)}` : `Nœud ${s.nodeId}`}</div>
          </div>
        </div>
        <div className="card p-5"><div className="text-xs uppercase text-slate-500">Modifications en attente d’envoi</div><div className="mt-1 text-2xl font-semibold">{s.pendingChanges}</div></div>
        <div className="card p-5"><div className="text-xs uppercase text-slate-500">Conflits à examiner</div><div className={`mt-1 text-2xl font-semibold ${s.openConflicts ? 'text-amber-600' : ''}`}>{s.openConflicts}</div></div>
      </div>
      {s.lastError && s.role === 'edge' && <div className="mb-6 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Dernière tentative ({fmtDateTime(s.lastAttemptAt)}) : {s.lastError}. Les données sont enregistrées localement et partiront automatiquement.</div>}

      {s.role === 'central' && (
        <Card title="Instances locales enrôlées" padded={false} className="mb-6">
          {nodes.isLoading ? <Spinner /> : (
            <Table head={['Nom', 'Identifiant', 'Dernier contact', 'État', '']} empty="Aucune instance locale. Enrôlez le serveur installé dans l’établissement pour travailler sans Internet.">
              {nodes.data?.map((n) => (
                <tr key={n.id}>
                  <td className="td font-medium">{n.name}</td>
                  <td className="td font-mono text-xs">{n.id}</td>
                  <td className="td text-xs">{n.lastSeenAt ? <>{fmtDateTime(n.lastSeenAt)}<div className="text-slate-400">{n.lastIp}</div></> : 'jamais'}</td>
                  <td className="td">{n.revokedAt ? <Badge tone="red">Révoquée</Badge> : n.online ? <Badge tone="green">En ligne</Badge> : <Badge tone="amber">Hors ligne</Badge>}</td>
                  <td className="td whitespace-nowrap text-right">{!n.revokedAt && <>
                    <button className="btn-ghost px-2 py-1 text-xs" title="Nouveau code d’enrôlement (réinstallation, remplacement du mini-PC)" disabled={newCode.isPending} onClick={() => newCode.mutate(n.id)}><KeyRound className="size-4" />Réinstaller</button>
                    <button className="btn-ghost p-1.5 text-red-600" title="Révoquer" onClick={() => setRevoking(n)}><Trash2 className="size-4" /></button>
                  </>}</td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}

      <Card title="Conflits de synchronisation" padded={false}>
        {conflicts.isLoading ? <Spinner /> : !conflicts.data?.length ? <Empty icon={<CheckCircle2 className="size-8 text-emerald-400" />}>Aucun conflit. Toutes les données sont cohérentes.</Empty> : (
          <Table head={['Date', 'Donnée', 'Motif', '']}>
            {conflicts.data.map((c) => (
              <tr key={c.id}>
                <td className="td whitespace-nowrap text-xs">{fmtDateTime(c.createdAt)}</td>
                <td className="td">{TABLE_LABEL[c.tableName] ?? c.tableName}<div className="font-mono text-[11px] text-slate-400">{c.pk.slice(0, 8)}</div></td>
                <td className="td text-xs text-slate-600">{c.error}</td>
                <td className="td whitespace-nowrap text-right">
                  {!c.error.startsWith('Refusé') && <button className="text-xs font-medium text-brand-600 hover:underline" onClick={() => resolve.mutate({ id: c.id, action: 'retry' })}>Réessayer</button>}
                  <button className="ml-3 text-xs font-medium text-slate-500 hover:underline" onClick={() => resolve.mutate({ id: c.id, action: 'dismiss' })}>Ignorer</button>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Modal open={creating} onClose={() => setCreating(false)} title="Enrôler une instance locale" wide
        footer={enrolled ? <button className="btn-primary" onClick={() => { setCreating(false); setEnrolled(null); setName(''); }}>Terminé</button>
          : <><button className="btn-secondary" onClick={() => setCreating(false)}>Annuler</button><button className="btn-primary" disabled={enroll.isPending || name.length < 2} onClick={() => enroll.mutate()}>Générer la commande d’installation</button></>}>
        {enrolled ? (
          <div className="space-y-4 text-sm">
            <div>
              <div className="mb-1 font-medium text-slate-800">1. Sur le mini-PC de l’établissement (Ubuntu ou Debian, câblé au réseau de l’école), exécutez :</div>
              <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg bg-slate-900 p-4 text-xs text-emerald-200">{enrolled.installCommand}</pre>
              <button className="btn-secondary mt-2" onClick={() => { navigator.clipboard.writeText(enrolled.installCommand); toast('success', 'Commande copiée'); }}><Copy className="size-4" />Copier la commande</button>
            </div>
            <div className="rounded-lg border border-slate-200 p-3">
              <div className="text-xs text-slate-500">Code d’enrôlement (à saisir si l’installateur le demande)</div>
              <div className="mt-1 font-mono text-lg font-semibold tracking-wider text-slate-900">{enrolled.enrollmentCode}</div>
              <div className="text-xs text-slate-500">Usage unique, valable jusqu’au {fmtDateTime(enrolled.enrollmentExpiresAt)}.</div>
            </div>
            <p className="text-slate-600">2. L’installateur fait tout le reste : Docker, secrets, configuration, certificats du réseau local, sauvegardes, première synchronisation. Il affiche à la fin les adresses du portail et de la console sur le réseau de l’école.</p>
            {enrolled.env && (
              <details className="text-xs text-slate-500">
                <summary className="cursor-pointer">Installation manuelle (avancé)</summary>
                <div className="mt-2 flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-amber-900"><AlertTriangle className="mt-0.5 size-4 shrink-0" /><span>Ce jeton ne sera plus affiché ; il est remplacé dès que le code d’enrôlement est utilisé.</span></div>
                <pre className="mt-2 overflow-x-auto rounded-lg bg-slate-900 p-3 text-emerald-200">{enrolled.env}</pre>
              </details>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <ErrorBox error={enroll.error} />
            <p className="text-sm text-slate-600">L’instance locale (mini-PC installé dans l’établissement) sert la console sur le réseau de l’école, même sans Internet. Elle n’accède qu’aux données de votre établissement.</p>
            <Field label="Nom de l’instance"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
          </div>
        )}
      </Modal>
      <Confirm open={!!revoking} onClose={() => setRevoking(null)} danger busy={revoke.isPending} onConfirm={() => revoke.mutate(revoking!.id)} title="Révoquer l’instance"
        message={<>L’instance « {revoking?.name} » ne pourra plus se synchroniser. À faire en cas de vol ou de remplacement du matériel.</>} />
    </>
  );
}
