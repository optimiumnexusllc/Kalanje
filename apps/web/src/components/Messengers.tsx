/** Abonnement du parent aux messageries proposées par l'établissement : WhatsApp, Telegram, Signal. */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ExternalLink, MessageCircle, Send, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api';
import { useToast } from './ui';

type Ch = { channel: 'WHATSAPP' | 'TELEGRAM' | 'SIGNAL'; available: boolean; linked: boolean; address: string | null; botUsername: string | null };
const META = {
  WHATSAPP: { label: 'WhatsApp', color: '#25D366', icon: MessageCircle, desc: 'Absences, notes et annonces sur WhatsApp, sans frais.' },
  TELEGRAM: { label: 'Telegram', color: '#229ED9', icon: Send, desc: 'Reliez votre compte en un clic, gratuit et illimité.' },
  SIGNAL: { label: 'Signal', color: '#3A76F0', icon: ShieldCheck, desc: 'Messagerie chiffrée de bout en bout.' },
};

export function Messengers() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['my-channels'], queryFn: () => api.get<Ch[]>('/me/channels') });
  const [tgLink, setTgLink] = useState<{ link: string | null; code: string } | null>(null);
  const link = useMutation({
    mutationFn: (c: Ch['channel']) => api.post<{ ok?: boolean; link?: string | null; code?: string }>(`/me/channels/${c}/link`, {}),
    onSuccess: (r, c) => {
      if (c === 'TELEGRAM') { setTgLink({ link: r.link ?? null, code: r.code! }); if (r.link) window.open(r.link, '_blank', 'noopener'); }
      else { toast('success', `${META[c].label} activé`); qc.invalidateQueries({ queryKey: ['my-channels'] }); }
    },
    onError: (e) => toast('error', (e as Error).message),
  });
  const unlink = useMutation({ mutationFn: (c: Ch['channel']) => api.del(`/me/channels/${c}`), onSuccess: () => qc.invalidateQueries({ queryKey: ['my-channels'] }) });
  const list = (q.data ?? []).filter((c) => c.available);
  if (!list.length) return null;
  return (
    <div className="card p-5">
      <h2 className="font-semibold">Messageries</h2>
      <p className="mb-3 text-sm text-slate-500">Recevez aussi les alertes de l’établissement sur votre messagerie préférée.</p>
      <div className="space-y-2">
        {list.map((c) => {
          const m = META[c.channel];
          return (
            <div key={c.channel} className="flex items-center gap-3 rounded-xl border border-slate-200 p-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl text-white" style={{ background: m.color }}><m.icon className="size-5" /></span>
              <div className="min-w-0 flex-1"><div className="flex items-center gap-1.5 text-sm font-semibold">{m.label}{c.linked && <CheckCircle2 className="size-4 text-emerald-700" />}</div>
                <div className="truncate text-xs text-slate-500">{c.linked ? `Activé${c.address && c.channel !== 'TELEGRAM' ? ` · ${c.address}` : ''}` : m.desc}</div></div>
              {c.linked ? <button className="btn-ghost px-3 py-1.5 text-xs text-slate-600" onClick={() => unlink.mutate(c.channel)}>Désactiver</button>
                : <button className="btn-primary px-3 py-1.5 text-xs" disabled={link.isPending} onClick={() => link.mutate(c.channel)}>{c.channel === 'TELEGRAM' ? 'Connecter' : 'Activer'}</button>}
            </div>
          );
        })}
      </div>
      {tgLink && (
        <div className="mt-3 rounded-xl bg-sky-50 p-4 text-sm text-sky-900">
          {tgLink.link ? <>Telegram s’ouvre : appuyez sur <b>Démarrer</b>. <a className="inline-flex items-center gap-1 font-semibold underline" href={tgLink.link} target="_blank" rel="noreferrer">Ouvrir Telegram <ExternalLink className="size-3" /></a></>
            : <>Envoyez au bot de l’établissement le message : <code className="rounded bg-white px-1.5 py-0.5 font-mono">/start {tgLink.code}</code></>}
          <div className="mt-2 flex items-center justify-between text-xs text-sky-700"><span>Code valable 30 minutes.</span><button className="font-semibold underline" onClick={() => { qc.invalidateQueries({ queryKey: ['my-channels'] }); setTgLink(null); }}>C’est fait</button></div>
        </div>
      )}
    </div>
  );
}
