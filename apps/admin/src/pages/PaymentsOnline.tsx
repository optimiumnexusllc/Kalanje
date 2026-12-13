/** Paiement en ligne : passerelles (Orange Money, Moov Money, Wave, agrégateurs…), transactions et aperçu côté familles. */
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BadgeCheck, CheckCircle2, CircleAlert, Clock, Copy, ExternalLink, FlaskConical, KeyRound, Plug, Plus, RefreshCw, Rocket, Search, Smartphone, Trash2, Wallet, Zap,
} from 'lucide-react';
import { api } from '../lib/api';
import { fmtDateTime, fmtMoney } from '../lib/format';
import { Badge, Card, Confirm, Empty, ErrorBox, Field, Modal, PageHeader, Spinner, Stat, Tabs, useToast } from '../components/ui';

type FieldDef = { key: string; label: string; type?: 'text' | 'secret' | 'select' | 'url' | 'textarea'; required?: boolean; help?: string; placeholder?: string; options?: { value: string; label: string }[] };
type Connector = { key: string; name: string; kind: 'OPERATOR' | 'AGGREGATOR' | 'GENERIC' | 'TEST'; description: string; methods: string[]; docsUrl?: string; fees?: string; credentials: FieldDef[]; options: FieldDef[] };
type Method = { label: string; color: string; hint: string };
type Settings = { methods?: string[]; feePolicy?: 'ABSORB' | 'PASS'; feePercent?: number; feeFixed?: number; minAmount?: number; maxAmount?: number; position?: number; allowPartial?: boolean; expiryMinutes?: number; options?: Record<string, string> };
type Gateway = { id: string; connector: string; connectorName: string; label: string; enabled: boolean; mode: 'sandbox' | 'live'; settings: Settings; credentials: Record<string, string>; configured: boolean; webhookUrl: string; lastTestAt: string | null; lastTestOk: boolean | null; lastTestMessage: string | null };
type Tx = { id: string; reference: string; status: 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'EXPIRED' | 'CANCELLED'; method: string; amount: number; fees: number; total: number; studentName: string; matricule: string; feeLabel: string; gateway: string | null; payer: string | null; failureReason: string | null; createdAt: string; completedAt: string | null; providerRef: string | null };
type Stats = { collected: number; succeeded: number; total: number; pending: number; successRate: number | null; byMethod: { method: string; label: string; color: string; amount: number; count: number }[] };

const KIND: Record<Connector['kind'], { label: string; tone: 'blue' | 'violet' | 'gray' | 'amber' }> = {
  OPERATOR: { label: 'Opérateur', tone: 'blue' }, AGGREGATOR: { label: 'Agrégateur', tone: 'violet' }, GENERIC: { label: 'Sur mesure', tone: 'gray' }, TEST: { label: 'Test', tone: 'amber' },
};
const TX: Record<Tx['status'], { label: string; tone: 'amber' | 'green' | 'red' | 'gray' }> = {
  PENDING: { label: 'En attente', tone: 'amber' }, SUCCEEDED: { label: 'Réussi', tone: 'green' }, FAILED: { label: 'Échoué', tone: 'red' }, EXPIRED: { label: 'Expiré', tone: 'gray' }, CANCELLED: { label: 'Annulé', tone: 'gray' },
};
/** Modèles prêts à l'emploi pour la passerelle générique. */
const PRESETS: { label: string; methods: string[]; hint: string }[] = [
  { label: 'Moov Money (API marchand Moov Africa Malitel)', methods: ['MOOV_MONEY'], hint: 'Renseignez les URL et le format fournis par Moov Africa avec votre contrat marchand.' },
  { label: 'Sama Money', methods: ['SAMA_MONEY'], hint: 'Paramètres communiqués par Sama Money lors de l’ouverture du compte marchand.' },
  { label: 'Banque / paiement par carte', methods: ['CARD', 'BANK'], hint: 'Passerelle de votre banque (BDM, BNDA, Ecobank, Orabank…) ou d’un acquéreur GIM-UEMOA.' },
];

function MethodChip({ m, methods }: { m: string; methods: Record<string, Method> }) {
  const d = methods[m];
  return <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium text-slate-700"><span className="size-2 rounded-full" style={{ background: d?.color ?? '#94a3b8' }} />{d?.label ?? m}</span>;
}

export function PaymentsOnlinePage() {
  const [tab, setTab] = useState<'gateways' | 'tx' | 'preview'>('gateways');
  const cat = useQuery({ queryKey: ['pay-catalog'], queryFn: () => api.get<{ connectors: Connector[]; methods: Record<string, Method>; webhookBase: string }>('/payments-online/catalog') });
  const stats = useQuery({ queryKey: ['pay-stats'], queryFn: () => api.get<Stats>('/payments-online/stats') });
  const [editing, setEditing] = useState<Gateway | 'new' | null>(null);
  return (
    <>
      <PageHeader title="Paiement en ligne" subtitle="Les familles règlent les frais de scolarité par Orange Money, Moov Money, Wave, Sama Money ou carte bancaire. Chaque paiement est vérifié directement auprès de l’opérateur avant d’émettre le reçu."
        actions={<button className="btn-primary" onClick={() => setEditing('new')}><Plus className="size-4" />Connecter un moyen de paiement</button>} />
      <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Encaissé en ligne (30 j)" value={stats.data ? fmtMoney(stats.data.collected) : '—'} icon={<Wallet className="size-5" />} tone="green" hint={`${stats.data?.succeeded ?? 0} paiement(s) réussi(s)`} />
        <Stat label="Taux de réussite" value={stats.data?.successRate != null ? `${stats.data.successRate} %` : '—'} icon={<BadgeCheck className="size-5" />} hint={`${stats.data?.total ?? 0} tentative(s)`} />
        <Stat label="En attente" value={stats.data?.pending ?? 0} icon={<Clock className="size-5" />} tone="amber" hint="vérifiées automatiquement toutes les 2 min" />
        <div className="card p-5">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Répartition par moyen</div>
          <div className="mt-3 flex h-2.5 overflow-hidden rounded-full bg-slate-100">
            {stats.data?.byMethod.map((m) => <div key={m.method} title={`${m.label} : ${fmtMoney(m.amount)}`} style={{ width: `${(m.amount / Math.max(stats.data!.collected, 1)) * 100}%`, background: m.color }} />)}
          </div>
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600">
            {stats.data?.byMethod.length ? stats.data.byMethod.map((m) => <span key={m.method} className="flex items-center gap-1"><span className="size-2 rounded-full" style={{ background: m.color }} />{m.label}</span>) : <span className="text-slate-500">Aucun encaissement</span>}
          </div>
        </div>
      </div>
      <div className="mb-4"><Tabs value={tab} onChange={setTab} items={[{ value: 'gateways', label: 'Moyens de paiement' }, { value: 'tx', label: 'Transactions' }, { value: 'preview', label: 'Aperçu côté familles' }]} /></div>
      <ErrorBox error={cat.error} />
      {cat.data && tab === 'gateways' && <GatewaysTab cat={cat.data} onEdit={setEditing} />}
      {cat.data && tab === 'tx' && <TransactionsTab methods={cat.data.methods} />}
      {cat.data && tab === 'preview' && <PreviewTab methods={cat.data.methods} />}
      {cat.data && editing && <GatewayEditor cat={cat.data} gateway={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function GatewaysTab({ cat, onEdit }: { cat: { connectors: Connector[]; methods: Record<string, Method> }; onEdit: (g: Gateway) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['pay-gateways'], queryFn: () => api.get<Gateway[]>('/payments-online/gateways') });
  const [del, setDel] = useState<Gateway | null>(null);
  const inv = () => { qc.invalidateQueries({ queryKey: ['pay-gateways'] }); qc.invalidateQueries({ queryKey: ['pay-preview'] }); };
  const test = useMutation({ mutationFn: (id: string) => api.post<{ ok: boolean; message: string }>(`/payments-online/gateways/${id}/test`),
    onSuccess: (r) => { toast(r.ok ? 'success' : 'error', r.message); inv(); }, onError: (e) => toast('error', (e as Error).message) });
  const toggle = useMutation({ mutationFn: (g: Gateway) => api.patch(`/payments-online/gateways/${g.id}`, { enabled: !g.enabled }), onSuccess: inv });
  const remove = useMutation({ mutationFn: (id: string) => api.del<{ disabled: boolean }>(`/payments-online/gateways/${id}`),
    onSuccess: (r) => { setDel(null); inv(); toast('success', r.disabled ? 'Passerelle désactivée (transactions conservées)' : 'Passerelle supprimée'); } });
  if (q.isLoading) return <Spinner />;
  if (!q.data?.length) return (
    <Card><Empty icon={<Plug className="size-10 text-slate-300" />}>
      <div className="font-medium text-slate-700">Aucun moyen de paiement connecté</div>
      <div className="max-w-md">Commencez par le <b>simulateur</b> pour former vos équipes, puis connectez vos comptes marchands Orange Money, Wave ou un agrégateur (CinetPay, PayDunya) couvrant aussi Moov Money et les cartes.</div>
    </Empty></Card>
  );
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {q.data.map((g) => {
        const c = cat.connectors.find((x) => x.key === g.connector);
        const methods = g.settings.methods?.length ? g.settings.methods : c?.methods ?? [];
        return (
          <div key={g.id} className={`card overflow-hidden ${g.enabled ? '' : 'bg-slate-50 grayscale'}`}>
            <div className="flex items-start gap-3 p-5">
              <div className="grid size-11 shrink-0 place-items-center rounded-xl text-white" style={{ background: cat.methods[methods[0]]?.color ?? '#334155' }}>{c?.kind === 'TEST' ? <FlaskConical className="size-5" /> : <Smartphone className="size-5" />}</div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="font-semibold text-slate-900">{g.label}</div>
                  {c && <Badge tone={KIND[c.kind].tone}>{KIND[c.kind].label}</Badge>}
                  <Badge tone={g.mode === 'live' ? 'green' : 'amber'}>{g.mode === 'live' ? 'Production' : 'Bac à sable'}</Badge>
                  {!g.enabled && <Badge>Désactivée</Badge>}
                </div>
                <div className="mt-0.5 text-xs text-slate-500">{g.connectorName}{c?.fees ? ` · ${c.fees}` : ''}</div>
                <div className="mt-3 flex flex-wrap gap-1.5">{methods.map((m) => <MethodChip key={m} m={m} methods={cat.methods} />)}</div>
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                  {!g.configured ? <span className="flex items-center gap-1 text-amber-700"><CircleAlert className="size-3.5" />Identifiants incomplets</span>
                    : g.lastTestOk === true ? <span className="flex items-center gap-1 text-emerald-700"><CheckCircle2 className="size-3.5" />Connexion vérifiée {fmtDateTime(g.lastTestAt)}</span>
                    : g.lastTestOk === false ? <span className="flex items-center gap-1 text-red-700"><CircleAlert className="size-3.5" />{g.lastTestMessage}</span>
                    : <span className="text-slate-500">Connexion non testée</span>}
                  <span className="text-slate-500">Frais : {g.settings.feePolicy === 'PASS' ? `à la charge des familles (${g.settings.feePercent ?? 0} %${g.settings.feeFixed ? ` + ${g.settings.feeFixed} F` : ''})` : 'pris en charge par l’établissement'}</span>
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1 border-t border-slate-100 bg-slate-50/60 px-4 py-2.5">
              <button className="btn-ghost px-2 py-1 text-xs" disabled={test.isPending} onClick={() => test.mutate(g.id)}><Zap className="size-3.5" />Tester la connexion</button>
              <button className="btn-ghost px-2 py-1 text-xs" onClick={() => onEdit(g)}><KeyRound className="size-3.5" />Paramétrer</button>
              <button className="btn-ghost px-2 py-1 text-xs" onClick={() => toggle.mutate(g)}>{g.enabled ? 'Désactiver' : 'Activer'}</button>
              <button className="btn-ghost ml-auto px-2 py-1 text-xs text-red-600" aria-label={`Retirer ${g.label}`} onClick={() => setDel(g)}><Trash2 className="size-3.5" /></button>
            </div>
          </div>
        );
      })}
      <Confirm open={!!del} title="Retirer ce moyen de paiement ?" danger busy={remove.isPending} onClose={() => setDel(null)} onConfirm={() => remove.mutate(del!.id)}
        message="Les familles ne pourront plus l’utiliser. S’il a déjà servi, il est désactivé et son historique conservé." />
    </div>
  );
}

function GatewayEditor({ cat, gateway, onClose }: { cat: { connectors: Connector[]; methods: Record<string, Method> }; gateway: Gateway | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [connector, setConnector] = useState<string | null>(gateway?.connector ?? null);
  const c = cat.connectors.find((x) => x.key === connector);
  const [label, setLabel] = useState(gateway?.label ?? '');
  const [mode, setMode] = useState<'sandbox' | 'live'>(gateway?.mode ?? 'sandbox');
  const [creds, setCreds] = useState<Record<string, string>>(gateway?.credentials ?? {});
  const [s, setS] = useState<Settings>(gateway?.settings ?? { feePolicy: 'ABSORB', minAmount: 500, allowPartial: true, expiryMinutes: 30, position: 10 });
  const [preset, setPreset] = useState('');
  const set = (p: Partial<Settings>) => setS({ ...s, ...p });
  const save = useMutation({
    mutationFn: () => {
      const body = { label: label || c!.name, mode, credentials: creds, settings: s, enabled: gateway?.enabled ?? true };
      return gateway ? api.patch<Gateway>(`/payments-online/gateways/${gateway.id}`, body) : api.post<Gateway>('/payments-online/gateways', { ...body, connector });
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['pay-gateways'] }); qc.invalidateQueries({ queryKey: ['pay-preview'] }); toast('success', 'Moyen de paiement enregistré'); onClose(); },
  });
  const rotate = useMutation({ mutationFn: () => api.post<Gateway>(`/payments-online/gateways/${gateway!.id}/rotate-webhook`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['pay-gateways'] }); toast('success', 'Nouvelle URL générée : mettez-la à jour chez l’opérateur'); onClose(); } });
  const copy = (t: string) => { navigator.clipboard?.writeText(t); toast('success', 'Copié'); };
  const methods = s.methods?.length ? s.methods : c?.methods ?? [];

  if (!c) return (
    <Modal open onClose={onClose} wide title="Connecter un moyen de paiement">
      <p className="mb-4 text-sm text-slate-600">Choisissez une connexion. Un opérateur direct exige un contrat marchand ; un agrégateur couvre plusieurs moyens (Orange Money, Moov Money, Wave, cartes) avec un seul contrat.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {cat.connectors.map((x) => (
          <button key={x.key} className="rounded-xl border border-slate-200 p-4 text-left transition hover:border-brand-400 hover:shadow-sm" onClick={() => { setConnector(x.key); setLabel(x.name); }}>
            <div className="flex items-center gap-2"><span className="font-semibold text-slate-900">{x.name}</span><Badge tone={KIND[x.kind].tone}>{KIND[x.kind].label}</Badge></div>
            <div className="mt-1 line-clamp-3 text-xs text-slate-500">{x.description}</div>
            <div className="mt-2 flex flex-wrap gap-1">{x.methods.map((m) => <MethodChip key={m} m={m} methods={cat.methods} />)}</div>
            {x.fees && <div className="mt-2 text-xs text-slate-500">Frais indicatifs : {x.fees}</div>}
          </button>
        ))}
      </div>
    </Modal>
  );

  const field = (f: FieldDef, value: string, onChange: (v: string) => void, secret: boolean) => (
    <Field key={f.key} label={`${f.label}${f.required ? ' *' : ''}`} hint={f.help} className={f.type === 'textarea' ? 'sm:col-span-2' : ''}>
      {f.type === 'select' ? <select className="input" value={value} onChange={(e) => onChange(e.target.value)}><option value="">Par défaut</option>{f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
        : f.type === 'textarea' ? <textarea className="input font-mono text-xs" rows={4} value={value} placeholder={f.placeholder} onChange={(e) => onChange(e.target.value)} />
        : <input className={`input ${secret ? 'font-mono' : ''}`} type={secret && !value.startsWith('••••') ? 'password' : 'text'} autoComplete="off" value={value} placeholder={f.placeholder}
            onFocus={(e) => secret && value.startsWith('••••') && e.target.select()} onChange={(e) => onChange(e.target.value)} />}
    </Field>
  );

  return (
    <Modal open onClose={onClose} wide title={gateway ? `Paramétrer « ${gateway.label} »` : `Nouvelle connexion : ${c.name}`}
      footer={<>{!gateway && <button className="btn-ghost mr-auto" onClick={() => setConnector(null)}>← Changer de connexion</button>}<button className="btn-secondary" onClick={onClose}>Annuler</button><button className="btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>Enregistrer</button></>}>
      <div className="space-y-6">
        <div className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">{c.description}{c.docsUrl && <a className="ml-1 inline-flex items-center gap-1 font-medium text-brand-700" href={c.docsUrl} target="_blank" rel="noreferrer">Documentation <ExternalLink className="size-3" /></a>}</div>
        <section className="grid gap-4 sm:grid-cols-2">
          <Field label="Nom affiché aux familles"><input className="input" value={label} onChange={(e) => setLabel(e.target.value)} /></Field>
          <Field label="Environnement"><div className="flex gap-2">
            {(['sandbox', 'live'] as const).map((m) => <button key={m} disabled={c.kind === 'TEST' && m === 'live'} className={`flex-1 rounded-lg border px-3 py-2 text-sm ${mode === m ? 'border-brand-500 bg-brand-50 font-semibold text-brand-800' : 'border-slate-200'} disabled:opacity-40`} onClick={() => setMode(m)}>
              {m === 'sandbox' ? <><FlaskConical className="mr-1 inline size-4" />Bac à sable</> : <><Rocket className="mr-1 inline size-4" />Production</>}</button>)}
          </div></Field>
          {c.key === 'GENERIC_HTTP' && <Field label="Modèle" className="sm:col-span-2" hint={PRESETS.find((p) => p.label === preset)?.hint}>
            <select className="input" value={preset} onChange={(e) => { setPreset(e.target.value); const p = PRESETS.find((x) => x.label === e.target.value); if (p) { setLabel(p.label.split(' (')[0]); set({ methods: p.methods }); } }}>
              <option value="">Personnalisé</option>{PRESETS.map((p) => <option key={p.label}>{p.label}</option>)}</select></Field>}
        </section>
        {c.credentials.length > 0 && <section>
          <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900"><KeyRound className="size-4" />Identifiants marchands <span className="font-normal text-slate-500">— chiffrés (AES-256-GCM), jamais réaffichés en clair</span></h3>
          <div className="grid gap-4 sm:grid-cols-2">{c.credentials.map((f) => field(f, creds[f.key] ?? '', (v) => setCreds({ ...creds, [f.key]: v }), f.type === 'secret'))}</div>
        </section>}
        {c.options.length > 0 && <section>
          <h3 className="mb-3 text-sm font-semibold text-slate-900">Paramètres de connexion</h3>
          <div className="grid gap-4 sm:grid-cols-2">{c.options.map((f) => field(f, s.options?.[f.key] ?? '', (v) => set({ options: { ...s.options, [f.key]: v } }), false))}</div>
        </section>}
        <section>
          <h3 className="mb-3 text-sm font-semibold text-slate-900">Moyens proposés aux familles</h3>
          <div className="flex flex-wrap gap-2">{c.methods.map((m) => (
            <label key={m} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${methods.includes(m) ? 'border-brand-400 bg-brand-50/50' : 'border-slate-200'}`}>
              <input type="checkbox" checked={methods.includes(m)} onChange={(e) => set({ methods: e.target.checked ? [...methods, m] : methods.filter((x) => x !== m) })} />
              <span className="size-2.5 rounded-full" style={{ background: cat.methods[m]?.color }} />{cat.methods[m]?.label}</label>))}</div>
        </section>
        <section className="grid gap-4 sm:grid-cols-3">
          <Field label="Frais de transaction" className="sm:col-span-3"><div className="grid gap-2 sm:grid-cols-2">
            {([['ABSORB', 'Pris en charge par l’établissement', 'La famille paie le montant exact du frais.'], ['PASS', 'Ajoutés au montant payé', 'Les frais de l’opérateur sont répercutés à la famille.']] as const).map(([v, t, d]) => (
              <button key={v} className={`rounded-lg border p-3 text-left ${(s.feePolicy ?? 'ABSORB') === v ? 'border-brand-500 bg-brand-50' : 'border-slate-200'}`} onClick={() => set({ feePolicy: v })}>
                <div className="text-sm font-semibold text-slate-900">{t}</div><div className="text-xs text-slate-500">{d}</div></button>))}
          </div></Field>
          {s.feePolicy === 'PASS' && <><Field label="Pourcentage (%)"><input className="input" type="number" step="0.1" min={0} max={10} value={s.feePercent ?? 0} onChange={(e) => set({ feePercent: Number(e.target.value) })} /></Field>
            <Field label="Montant fixe (FCFA)"><input className="input" type="number" min={0} value={s.feeFixed ?? 0} onChange={(e) => set({ feeFixed: Number(e.target.value) })} /></Field><div /></>}
          <Field label="Montant minimum"><input className="input" type="number" min={0} value={s.minAmount ?? 500} onChange={(e) => set({ minAmount: Number(e.target.value) })} /></Field>
          <Field label="Montant maximum" hint="Vide = sans limite (plafond opérateur)"><input className="input" type="number" min={0} value={s.maxAmount ?? ''} onChange={(e) => set({ maxAmount: e.target.value ? Number(e.target.value) : undefined })} /></Field>
          <Field label="Validité d’une demande (min)"><input className="input" type="number" min={5} max={1440} value={s.expiryMinutes ?? 30} onChange={(e) => set({ expiryMinutes: Number(e.target.value) })} /></Field>
          <Field label="Ordre d’affichage" hint="Le plus petit s’affiche en premier"><input className="input" type="number" min={0} value={s.position ?? 10} onChange={(e) => set({ position: Number(e.target.value) })} /></Field>
          <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={s.allowPartial ?? true} onChange={(e) => set({ allowPartial: e.target.checked })} />Autoriser le paiement partiel (acomptes)</label>
        </section>
        {gateway && <section className="rounded-xl border border-dashed border-slate-300 p-4">
          <div className="text-sm font-semibold text-slate-900">URL de notification (webhook)</div>
          <p className="mt-1 text-xs text-slate-500">À déclarer dans l’espace marchand de l’opérateur. Une notification ne fait jamais foi : elle déclenche une vérification directe du statut auprès de l’opérateur.</p>
          <div className="mt-2 flex items-center gap-2"><code className="min-w-0 flex-1 truncate rounded bg-slate-100 px-2 py-1.5 text-xs">{gateway.webhookUrl}</code>
            <button className="btn-secondary px-2 py-1 text-xs" onClick={() => copy(gateway.webhookUrl)}><Copy className="size-3.5" />Copier</button>
            <button className="btn-ghost px-2 py-1 text-xs" disabled={rotate.isPending} onClick={() => rotate.mutate()}><RefreshCw className="size-3.5" />Régénérer</button></div>
        </section>}
        <ErrorBox error={save.error} />
      </div>
    </Modal>
  );
}

function TransactionsTab({ methods }: { methods: Record<string, Method> }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [status, setStatus] = useState<'' | Tx['status']>('');
  const [search, setSearch] = useState('');
  const [events, setEvents] = useState<Tx | null>(null);
  const q = useQuery({ queryKey: ['pay-tx', status], queryFn: () => api.get<Tx[]>(`/payments-online/transactions${status ? `?status=${status}` : ''}`) });
  const ev = useQuery({ queryKey: ['pay-ev', events?.id], enabled: !!events, queryFn: () => api.get<{ id: string; kind: string; signatureOk: boolean | null; payload: Record<string, unknown>; createdAt: string }[]>(`/payments-online/transactions/${events!.id}/events`) });
  const verify = useMutation({ mutationFn: (id: string) => api.post<{ status: Tx['status'] }>(`/payments-online/transactions/${id}/verify`),
    onSuccess: (r) => { toast('success', `Statut chez l’opérateur : ${TX[r.status].label}`); qc.invalidateQueries({ queryKey: ['pay-tx'] }); qc.invalidateQueries({ queryKey: ['pay-stats'] }); } });
  const rows = useMemo(() => (q.data ?? []).filter((t) => !search || `${t.reference} ${t.studentName} ${t.matricule} ${t.payer}`.toLowerCase().includes(search.toLowerCase())), [q.data, search]);
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 p-4">
        <div className="relative"><Search className="absolute left-2.5 top-2.5 size-4 text-slate-500" /><input aria-label="Rechercher une transaction" className="input w-64 pl-8" placeholder="Référence, élève, payeur…" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <select aria-label="Filtrer par statut" className="input w-44" value={status} onChange={(e) => setStatus(e.target.value as Tx['status'])}><option value="">Tous les statuts</option>{Object.entries(TX).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
      </div>
      {q.isLoading ? <Spinner /> : !rows.length ? <Empty icon={<Wallet className="size-8 text-slate-300" />}>Aucune transaction.</Empty> : (
        <div className="overflow-x-auto"><table className="w-full">
          <thead className="border-b border-slate-100 bg-slate-50/60"><tr><th className="th">Date</th><th className="th">Référence</th><th className="th">Élève</th><th className="th">Objet</th><th className="th">Moyen</th><th className="th text-right">Montant</th><th className="th">Statut</th><th className="th" /></tr></thead>
          <tbody className="divide-y divide-slate-100">{rows.map((t) => (
            <tr key={t.id}>
              <td className="td whitespace-nowrap text-slate-500">{fmtDateTime(t.createdAt)}</td>
              <td className="td font-mono text-xs">{t.reference}</td>
              <td className="td"><div className="font-medium">{t.studentName}</div><div className="text-xs text-slate-500">{t.payer ? `payé par ${t.payer}` : t.matricule}</div></td>
              <td className="td text-slate-600">{t.feeLabel}</td>
              <td className="td"><MethodChip m={t.method} methods={methods} /><div className="mt-0.5 text-xs text-slate-500">{t.gateway}</div></td>
              <td className="td text-right font-semibold tabular-nums">{fmtMoney(t.amount)}{t.fees > 0 && <div className="text-xs font-normal text-slate-500">+ {fmtMoney(t.fees)} de frais</div>}</td>
              <td className="td"><Badge tone={TX[t.status].tone}>{TX[t.status].label}</Badge>{t.failureReason && <div className="mt-0.5 max-w-48 text-xs text-slate-500">{t.failureReason}</div>}</td>
              <td className="td"><div className="flex justify-end gap-1">
                {t.status === 'PENDING' && <button className="btn-secondary px-2 py-1 text-xs" disabled={verify.isPending} onClick={() => verify.mutate(t.id)}><RefreshCw className="size-3.5" />Vérifier</button>}
                <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setEvents(t)}>Journal</button></div></td>
            </tr>))}</tbody>
        </table></div>
      )}
      <Modal open={!!events} onClose={() => setEvents(null)} title={`Journal — ${events?.reference ?? ''}`}>
        {ev.isLoading ? <Spinner /> : <ol className="space-y-3">{ev.data?.map((e) => (
          <li key={e.id} className="flex gap-3 text-sm"><span className="mt-1.5 size-2 shrink-0 rounded-full bg-brand-500" />
            <div><div className="font-medium text-slate-800">{({ CREATED: 'Demande créée chez l’opérateur', CREATE_FAILED: 'Création refusée', WEBHOOK: 'Notification reçue', CHECK_FAILED: 'Vérification impossible', SUCCEEDED: 'Paiement confirmé — reçu émis', FAILED: 'Paiement échoué', EXPIRED: 'Demande expirée', CANCELLED: 'Annulé par le payeur' } as Record<string, string>)[e.kind] ?? e.kind}
              {e.signatureOk === true && <Badge tone="green">signature valide</Badge>}{e.signatureOk === false && <Badge tone="red">signature invalide — ignorée</Badge>}</div>
              <div className="text-xs text-slate-500">{fmtDateTime(e.createdAt)}{e.payload.source ? ` · ${String(e.payload.source)}` : ''}{e.payload.error ? ` · ${String(e.payload.error)}` : ''}</div></div></li>))}</ol>}
      </Modal>
    </Card>
  );
}

function PreviewTab({ methods }: { methods: Record<string, Method> }) {
  const [amount, setAmount] = useState(75000);
  const q = useQuery({ queryKey: ['pay-preview', amount], queryFn: () => api.get<{ gatewayId: string; method: string; label: string; gateway: string; sandbox: boolean; fees: number; hint: string }[]>(`/payments-online/preview?amount=${amount}`) });
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <Card title="Ce que voient les familles">
        <p className="text-sm text-slate-600">Dans le portail et l’application mobile, rubrique <b>Frais</b>, le parent choisit le frais à régler, le moyen de paiement, puis confirme sur la page sécurisée de l’opérateur. Le reçu est émis automatiquement après vérification, et un SMS de confirmation est envoyé.</p>
        <Field label={`Montant d’exemple : ${fmtMoney(amount)}`} className="mt-5"><input type="range" min={5000} max={300000} step={5000} value={amount} onChange={(e) => setAmount(Number(e.target.value))} className="w-full accent-[var(--color-brand-600)]" /></Field>
      </Card>
      <div className="mx-auto w-full max-w-sm rounded-[2rem] border-8 border-slate-800 bg-white p-4 shadow-xl">
        <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Payer en ligne</div>
        <div className="mt-1 text-2xl font-bold text-slate-900">{fmtMoney(amount)}</div>
        <div className="mt-4 space-y-2">
          {q.data?.length ? q.data.map((o) => (
            <div key={o.method} className="flex items-center gap-3 rounded-xl border border-slate-200 p-3">
              <span className="grid size-9 place-items-center rounded-lg text-xs font-bold text-white" style={{ background: methods[o.method]?.color }}>{o.label.slice(0, 2).toUpperCase()}</span>
              <div className="min-w-0 flex-1"><div className="text-sm font-semibold">{o.label}{o.sandbox && <span className="ml-1 text-[10px] font-medium text-amber-700">TEST</span>}</div><div className="truncate text-xs text-slate-500">{o.hint}</div></div>
              <div className="text-right text-xs">{o.fees ? <span className="text-slate-600">+{fmtMoney(o.fees)}</span> : <span className="text-emerald-700">sans frais</span>}</div>
            </div>)) : <div className="rounded-xl bg-slate-50 p-4 text-center text-sm text-slate-500">Aucun moyen actif et configuré.</div>}
        </div>
      </div>
    </div>
  );
}
