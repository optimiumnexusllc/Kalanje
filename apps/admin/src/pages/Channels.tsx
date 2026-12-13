/** Canaux de communication : SMS (fournisseur, modem GSM, téléphone Android), WhatsApp, Telegram, Signal ; acheminement et journal. */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, CheckCircle2, CircleAlert, Cpu, KeyRound, MessageCircle, MessageSquareText, Moon, Radio, Send, ShieldCheck, Smartphone, WifiOff, Zap } from 'lucide-react';
import { api } from '../lib/api';
import { fmtDateTime } from '../lib/format';
import { useAuth } from '../lib/auth';
import { Badge, Card, Empty, ErrorBox, Field, Modal, PageHeader, Spinner, Tabs, useToast } from '../components/ui';

type FieldDef = { key: string; label: string; type?: string; required?: boolean; help?: string; placeholder?: string; options?: { value: string; label: string }[] };
type Def = { key: string; name: string; family: string; description: string; offline: boolean; docsUrl?: string; fields: FieldDef[] };
type Cfg = { channel: string; configured: boolean; enabled: boolean; inherited: boolean; config: Record<string, string>; settings: Record<string, unknown>; lastTestAt: string | null; lastTestOk: boolean | null; lastTestMessage: string | null };
type Catalog = { channels: Def[]; types: string[]; logical: string[]; smsTransports: string[]; nodeRole: string; nodeId: string };
type Policy = { routes: Record<string, string[]>; strategy: Record<string, 'ALL' | 'FIRST'>; smsOnlyImportant: boolean; smsTransports: string[]; quietHours: { from: string; to: string } | null; urgentTypes: string[]; dailySmsCap: number; offlineRelay: boolean; relayAfterMinutes: number };
type Delivery = { id: string; channel: string; status: 'SENT' | 'FAILED' | 'SKIPPED'; error: string | null; recipient: string | null; phone: string | null; nodeId: string | null; createdAt: string };

const TYPE_LABEL: Record<string, string> = { ATTENDANCE: 'Absences & retards', GRADE: 'Notes', HOMEWORK: 'Devoirs', RESOURCE: 'Ressources', ANNOUNCEMENT: 'Annonces', MESSAGE: 'Messages', PAYMENT: 'Paiements' };
const LOGICAL_LABEL: Record<string, string> = { PUSH: 'Notification', WHATSAPP: 'WhatsApp', TELEGRAM: 'Telegram', SIGNAL: 'Signal', SMS: 'SMS', EMAIL: 'E-mail' };
const COLORS: Record<string, string> = { SMS_HTTP: '#0f766e', SMS_MODEM: '#b45309', SMS_ANDROID: '#15803d', WHATSAPP: '#25D366', TELEGRAM: '#229ED9', SIGNAL: '#3A76F0' };
const ICONS: Record<string, React.ReactNode> = {
  SMS_HTTP: <MessageSquareText className="size-5" />, SMS_MODEM: <Cpu className="size-5" />, SMS_ANDROID: <Smartphone className="size-5" />,
  WHATSAPP: <MessageCircle className="size-5" />, TELEGRAM: <Send className="size-5" />, SIGNAL: <ShieldCheck className="size-5" />,
};
const TRANSPORT_LABEL: Record<string, string> = { SMS_HTTP: 'Fournisseur SMS (Internet)', SMS_ANDROID: 'Téléphone Android (réseau local)', SMS_MODEM: 'Modem GSM (local)' };

export function ChannelsPage() {
  const [tab, setTab] = useState<'channels' | 'routing' | 'log'>('channels');
  const { user } = useAuth();
  const cat = useQuery({ queryKey: ['ch-catalog'], queryFn: () => api.get<Catalog>('/channels/catalog') });
  const stats = useQuery({ queryKey: ['ch-stats'], queryFn: () => api.get<{ deliveries: { channel: string; status: string; n: number }[]; linked: { channel: string; n: number }[] }>('/channels/stats') });
  const sent = (k: string) => stats.data?.deliveries.filter((d) => d.channel.startsWith(k) && d.status === 'SENT').reduce((s, d) => s + d.n, 0) ?? 0;
  const linked = (k: string) => Number(stats.data?.linked.find((l) => l.channel === k)?.n ?? 0);
  return (
    <>
      <PageHeader title="Canaux de communication" subtitle="SMS, WhatsApp, Telegram et Signal : choisissez par quels moyens les familles sont prévenues, dans quel ordre, et comment l’établissement continue d’envoyer des SMS pendant une coupure d’Internet." />
      <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[['SMS', 'SMS envoyés (7 j)', sent('SMS'), <MessageSquareText key="s" className="size-5" />], ['WHATSAPP', 'Familles sur WhatsApp', linked('WHATSAPP'), <MessageCircle key="w" className="size-5" />],
          ['TELEGRAM', 'Familles sur Telegram', linked('TELEGRAM'), <Send key="t" className="size-5" />], ['SIGNAL', 'Familles sur Signal', linked('SIGNAL'), <ShieldCheck key="g" className="size-5" />]].map(([k, l, v, ic]) => (
          <div key={k as string} className="card flex items-center gap-4 p-5">
            <div className="rounded-lg p-2.5 text-white" style={{ background: COLORS[k === 'SMS' ? 'SMS_HTTP' : (k as string)] }}>{ic}</div>
            <div><div className="text-xs font-medium uppercase tracking-wide text-slate-500">{l as string}</div><div className="text-2xl font-semibold">{v as number}</div></div>
          </div>))}
      </div>
      <div className="mb-4"><Tabs value={tab} onChange={setTab} items={[{ value: 'channels', label: 'Canaux' }, { value: 'routing', label: 'Acheminement' }, { value: 'log', label: 'Journal d’envoi' }]} /></div>
      {user?.role === 'SUPER_ADMIN' && <p className="mb-4 rounded-lg bg-brand-50 px-4 py-2 text-sm text-brand-800">Sans établissement sélectionné, vous configurez les canaux <b>de la plateforme</b>, hérités par tous les établissements qui n’ont pas les leurs (ex. un bot Telegram commun).</p>}
      <ErrorBox error={cat.error} />
      {cat.data && tab === 'channels' && <ChannelsTab cat={cat.data} />}
      {cat.data && tab === 'routing' && <RoutingTab cat={cat.data} />}
      {tab === 'log' && <LogTab />}
    </>
  );
}

function ChannelsTab({ cat }: { cat: Catalog }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['ch-list'], queryFn: () => api.get<Cfg[]>('/channels') });
  const [edit, setEdit] = useState<Def | null>(null);
  const test = useMutation({ mutationFn: (k: string) => api.post<{ ok: boolean; message: string }>(`/channels/${k}/test`, {}),
    onSuccess: (r) => { toast(r.ok ? 'success' : 'error', r.message); qc.invalidateQueries({ queryKey: ['ch-list'] }); } });
  if (q.isLoading) return <Spinner />;
  const groups: [string, string, string[]][] = [
    ['SMS', 'Le SMS atteint tous les téléphones, même sans Internet chez les parents.', ['SMS_HTTP', 'SMS_MODEM', 'SMS_ANDROID']],
    ['Messageries', 'Gratuites pour l’établissement : les parents s’y abonnent depuis leur portail.', ['WHATSAPP', 'TELEGRAM', 'SIGNAL']],
  ];
  return (
    <div className="space-y-6">
      {groups.map(([title, sub, keys]) => (
        <section key={title}>
          <div className="mb-3"><h2 className="font-semibold text-slate-900">{title}</h2><p className="text-sm text-slate-500">{sub}</p></div>
          <div className="grid gap-4 lg:grid-cols-3">
            {keys.map((k) => {
              const d = cat.channels.find((x) => x.key === k)!;
              const c = q.data?.find((x) => x.channel === k);
              return (
                <div key={k} className="card flex flex-col overflow-hidden">
                  <div className="flex-1 p-5">
                    <div className="flex items-center gap-3">
                      <div className="grid size-10 place-items-center rounded-xl text-white" style={{ background: COLORS[k] }}>{ICONS[k]}</div>
                      <div className="min-w-0"><div className="font-semibold text-slate-900">{d.name}</div>
                        <div className="mt-0.5 flex flex-wrap gap-1">{d.offline ? <Badge tone="amber"><WifiOff className="mr-1 size-3" />Sans Internet</Badge> : <Badge>Internet</Badge>}
                          {c?.configured ? (c.enabled ? <Badge tone="green">Actif</Badge> : <Badge>Désactivé</Badge>) : c?.inherited ? <Badge tone="blue">Plateforme</Badge> : <Badge tone="gray">Non configuré</Badge>}</div></div>
                    </div>
                    <p className="mt-3 text-sm text-slate-600">{d.description}</p>
                    {c?.lastTestOk != null && <div className={`mt-3 flex items-start gap-1.5 text-xs ${c.lastTestOk ? 'text-emerald-700' : 'text-red-700'}`}>{c.lastTestOk ? <CheckCircle2 className="mt-px size-3.5 shrink-0" /> : <CircleAlert className="mt-px size-3.5 shrink-0" />}<span>{c.lastTestMessage} · {fmtDateTime(c.lastTestAt)}</span></div>}
                  </div>
                  <div className="flex gap-1 border-t border-slate-100 bg-slate-50/60 px-4 py-2.5">
                    <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setEdit(d)}><KeyRound className="size-3.5" />{c?.configured ? 'Paramétrer' : 'Configurer'}</button>
                    {c?.configured && <button className="btn-ghost px-2 py-1 text-xs" disabled={test.isPending} onClick={() => test.mutate(k)}><Zap className="size-3.5" />Tester</button>}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}
      <Card>
        <div className="flex items-start gap-4">
          <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-amber-50 text-amber-700"><Radio className="size-5" /></div>
          <div className="text-sm text-slate-600">
            <div className="font-semibold text-slate-900">Pendant une coupure d’Internet</div>
            L’instance locale de l’établissement prévient elle-même les familles des urgences (absences, annonces importantes) par le <b>modem GSM</b> ou le <b>téléphone Android</b> branché sur le réseau de l’école. Ces messages sont marqués « relayés » : au retour de la connexion, le serveur central ne les renvoie pas.
            Installation : <code className="rounded bg-slate-100 px-1">install.sh edge … --modem /dev/ttyUSB0</code> (détection automatique des clés Huawei, ZTE, SIMCom, Quectel).
          </div>
        </div>
      </Card>
      {edit && <ChannelEditor def={edit} cfg={q.data?.find((x) => x.channel === edit.key)} onClose={() => setEdit(null)} />}
    </div>
  );
}

function ChannelEditor({ def, cfg, onClose }: { def: Def; cfg?: Cfg; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [values, setValues] = useState<Record<string, string>>(cfg?.config ?? {});
  const [enabled, setEnabled] = useState(cfg?.enabled ?? true);
  const [to, setTo] = useState('');
  const save = useMutation({ mutationFn: () => api.put<Cfg>(`/channels/${def.key}`, { enabled, config: values }), onSuccess: () => { qc.invalidateQueries({ queryKey: ['ch-list'] }); toast('success', `${def.name} enregistré`); } });
  const test = useMutation({ mutationFn: async () => { await save.mutateAsync(); return api.post<{ ok: boolean; message: string }>(`/channels/${def.key}/test`, { to: to || undefined }); },
    onSuccess: (r) => { toast(r.ok ? 'success' : 'error', r.message); qc.invalidateQueries({ queryKey: ['ch-list'] }); } });
  const remove = useMutation({ mutationFn: () => api.del(`/channels/${def.key}`), onSuccess: () => { qc.invalidateQueries({ queryKey: ['ch-list'] }); onClose(); } });
  const addr = def.key === 'TELEGRAM' ? 'Identifiant de conversation (chat id)' : 'Numéro de téléphone';
  return (
    <Modal open wide onClose={onClose} title={def.name}
      footer={<>{cfg?.configured && <button className="btn-ghost mr-auto text-red-600" onClick={() => remove.mutate()}>Supprimer</button>}<button className="btn-secondary" onClick={onClose}>Fermer</button><button className="btn-primary" disabled={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>Enregistrer</button></>}>
      <div className="space-y-5">
        <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">{def.description}{def.docsUrl && <> <a className="font-medium text-brand-700" href={def.docsUrl} target="_blank" rel="noreferrer">Documentation</a></>}</p>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />Canal actif</label>
        <div className="grid gap-4 sm:grid-cols-2">
          {def.fields.map((f) => (
            <Field key={f.key} label={`${f.label}${f.required ? ' *' : ''}`} hint={f.help} className={f.type === 'textarea' ? 'sm:col-span-2' : ''}>
              {f.type === 'select' ? <select className="input" value={values[f.key] ?? ''} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}><option value="">Par défaut</option>{f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
                : f.type === 'textarea' ? <textarea className="input font-mono text-xs" rows={3} value={values[f.key] ?? ''} placeholder={f.placeholder} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
                : <input className="input" type={f.type === 'secret' && !(values[f.key] ?? '').startsWith('••••') ? 'password' : 'text'} autoComplete="off" value={values[f.key] ?? ''} placeholder={f.placeholder} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />}
            </Field>))}
        </div>
        <div className="rounded-xl border border-dashed border-slate-300 p-4">
          <div className="text-sm font-semibold text-slate-900">Envoyer un message de test</div>
          <div className="mt-2 flex gap-2"><input aria-label="Destinataire du message de test" className="input" placeholder={addr} value={to} onChange={(e) => setTo(e.target.value)} />
            <button className="btn-secondary shrink-0" disabled={test.isPending} onClick={() => test.mutate()}><Zap className="size-4" />{to ? 'Envoyer' : 'Tester la connexion'}</button></div>
        </div>
        <ErrorBox error={save.error ?? test.error} />
      </div>
    </Modal>
  );
}

function RoutingTab({ cat }: { cat: Catalog }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['ch-policy'], queryFn: () => api.get<{ policy: Policy }>('/channels/policy') });
  const [p, setP] = useState<Policy | null>(null);
  useEffect(() => { if (q.data && !p) setP(q.data.policy); }, [q.data, p]);
  const save = useMutation({ mutationFn: () => api.put<{ policy: Policy }>('/channels/policy', p), onSuccess: (r) => { setP(r.policy); qc.invalidateQueries({ queryKey: ['ch-policy'] }); toast('success', 'Acheminement enregistré'); } });
  if (!p) return <Spinner />;
  const toggle = (t: string, ch: string) => {
    const cur = p.routes[t] ?? [];
    const next = cur.includes(ch) ? cur.filter((x) => x !== ch) : cat.logical.filter((x) => x === ch || cur.includes(x));
    setP({ ...p, routes: { ...p.routes, [t]: next } });
  };
  const move = (i: number, d: -1 | 1) => { const a = [...p.smsTransports]; const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; setP({ ...p, smsTransports: a }); };
  return (
    <div className="space-y-5">
      <Card title="Canaux par type de message" padded={false}>
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead className="bg-slate-50/60"><tr><th className="th">Message</th>{cat.logical.map((l) => <th key={l} className="th text-center">{LOGICAL_LABEL[l]}</th>)}<th className="th">Envoi</th><th className="th text-center">Urgent</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{cat.types.map((t) => (
            <tr key={t}>
              <td className="td font-medium">{TYPE_LABEL[t] ?? t}</td>
              {cat.logical.map((l) => <td key={l} className="td text-center"><input type="checkbox" className="size-4 accent-[var(--color-brand-600)]" checked={(p.routes[t] ?? []).includes(l)} onChange={() => toggle(t, l)} aria-label={`${TYPE_LABEL[t]} par ${LOGICAL_LABEL[l]}`} /></td>)}
              <td className="td"><select className="input h-8 py-0 text-xs" value={p.strategy[t] ?? 'ALL'} onChange={(e) => setP({ ...p, strategy: { ...p.strategy, [t]: e.target.value as 'ALL' } })}>
                <option value="ALL">Sur tous les canaux</option><option value="FIRST">En cascade (1er qui aboutit)</option></select></td>
              <td className="td text-center"><input type="checkbox" className="size-4" aria-label={`${TYPE_LABEL[t] ?? t} : urgent`} checked={p.urgentTypes.includes(t)} onChange={(e) => setP({ ...p, urgentTypes: e.target.checked ? [...p.urgentTypes, t] : p.urgentTypes.filter((x) => x !== t) })} /></td>
            </tr>))}</tbody>
        </table></div>
        <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">Ordre de priorité de la cascade : de gauche à droite. Les messageries ne servent qu’aux parents qui s’y sont abonnés ; chaque parent garde la main sur ses préférences. « Urgent » : envoyé même pendant les heures de silence et relayé hors connexion.</p>
      </Card>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="SMS">
          <div className="space-y-4 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" checked={p.smsOnlyImportant} onChange={(e) => setP({ ...p, smsOnlyImportant: e.target.checked })} />SMS seulement pour les messages importants (absences, notes, urgences) — maîtrise du coût</label>
            <Field label="Plafond de SMS par parent et par jour" hint="0 = sans plafond"><input className="input w-28" type="number" min={0} max={50} value={p.dailySmsCap} onChange={(e) => setP({ ...p, dailySmsCap: Number(e.target.value) })} /></Field>
            <div><div className="mb-2 text-sm font-medium text-slate-700">Voies d’envoi, par ordre de préférence</div>
              <ol className="space-y-1.5">{p.smsTransports.map((t, i) => (
                <li key={t} className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2"><span className="grid size-6 place-items-center rounded-full bg-slate-100 text-xs font-semibold">{i + 1}</span><span className="flex-1">{TRANSPORT_LABEL[t]}</span>
                  <button className="btn-ghost p-1" onClick={() => move(i, -1)} aria-label="Monter"><ArrowUp className="size-3.5" /></button><button className="btn-ghost p-1" onClick={() => move(i, 1)} aria-label="Descendre"><ArrowDown className="size-3.5" /></button></li>))}</ol>
              <p className="mt-1 text-xs text-slate-500">Si une voie échoue, la suivante prend le relais automatiquement.</p></div>
          </div>
        </Card>
        <Card title="Heures de silence & coupures">
          <div className="space-y-4 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" checked={!!p.quietHours} onChange={(e) => setP({ ...p, quietHours: e.target.checked ? { from: '21:00', to: '06:30' } : null })} /><Moon className="size-4 text-slate-500" />Ne pas déranger les familles la nuit (heure de Bamako)</label>
            {p.quietHours && <div className="flex items-center gap-2 pl-6">de <input className="input w-28" type="time" value={p.quietHours.from} onChange={(e) => setP({ ...p, quietHours: { ...p.quietHours!, from: e.target.value } })} /> à <input className="input w-28" type="time" value={p.quietHours.to} onChange={(e) => setP({ ...p, quietHours: { ...p.quietHours!, to: e.target.value } })} /></div>}
            <label className="flex items-center gap-2"><input type="checkbox" checked={p.offlineRelay} onChange={(e) => setP({ ...p, offlineRelay: e.target.checked })} /><WifiOff className="size-4 text-slate-500" />Relayer les urgences par SMS local pendant une coupure d’Internet</label>
            {p.offlineRelay && <Field label="Considérer la connexion coupée après (minutes)"><input className="input w-28" type="number" min={1} max={120} value={p.relayAfterMinutes} onChange={(e) => setP({ ...p, relayAfterMinutes: Number(e.target.value) })} /></Field>}
          </div>
        </Card>
      </div>
      <ErrorBox error={save.error} />
      <div className="flex justify-end"><button className="btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>Enregistrer l’acheminement</button></div>
    </div>
  );
}

function LogTab() {
  const [status, setStatus] = useState('');
  const q = useQuery({ queryKey: ['ch-log', status], queryFn: () => api.get<Delivery[]>(`/channels/deliveries${status ? `?status=${status}` : ''}`) });
  const tone = { SENT: 'green', FAILED: 'red', SKIPPED: 'gray' } as const;
  const label = { SENT: 'Envoyé', FAILED: 'Échec', SKIPPED: 'Non envoyé' };
  return (
    <Card padded={false}>
      <div className="border-b border-slate-100 p-4"><select aria-label="Filtrer par statut" className="input w-44" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Tous</option><option value="SENT">Envoyés</option><option value="FAILED">Échecs</option><option value="SKIPPED">Non envoyés</option></select></div>
      {q.isLoading ? <Spinner /> : !q.data?.length ? <Empty icon={<MessageSquareText className="size-8 text-slate-300" />}>Aucun envoi pour l’instant.</Empty> : (
        <table className="w-full text-sm"><thead className="bg-slate-50/60"><tr><th className="th">Date</th><th className="th">Destinataire</th><th className="th">Canal</th><th className="th">Statut</th><th className="th">Instance</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{q.data.map((d) => (
            <tr key={d.id}><td className="td whitespace-nowrap text-slate-500">{fmtDateTime(d.createdAt)}</td><td className="td">{d.recipient}<div className="text-xs text-slate-500">{d.phone}</div></td>
              <td className="td"><span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: COLORS[d.channel] ?? '#64748b' }} />{TRANSPORT_LABEL[d.channel] ?? LOGICAL_LABEL[d.channel] ?? d.channel}</span></td>
              <td className="td"><Badge tone={tone[d.status]}>{label[d.status]}</Badge>{d.error && <div className="mt-0.5 max-w-xs text-xs text-slate-500">{d.error}</div>}</td>
              <td className="td text-xs text-slate-500">{d.nodeId === 'central' ? 'Serveur central' : `Instance locale ${d.nodeId?.slice(0, 8) ?? ''}`}</td></tr>))}</tbody></table>
      )}
    </Card>
  );
}
