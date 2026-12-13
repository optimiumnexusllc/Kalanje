/** Paiement en ligne des frais (Orange Money, Moov Money, Wave, Sama Money, carte) et suivi au retour de l'opérateur. */
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, CircleX, Download, Loader2, Lock, ShieldCheck, Smartphone } from 'lucide-react';
import { api, openFile } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDate, fmtMoney } from '../lib/format';
import { ErrorBox, Modal, useToast } from './ui';

type Method = { gatewayId: string; method: string; label: string; color: string; hint: string; sandbox: boolean; feePolicy: string; feePercent: number; feeFixed: number; minAmount: number; maxAmount: number | null; allowPartial: boolean };
type Options = { methods: Method[]; balance: number; currency: string; items: { id: string; label: string; remaining: number; dueDate: string; status: string }[] };
export type OnlinePayment = { id: string; reference: string; status: 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'EXPIRED' | 'CANCELLED'; method: string; amount: number; fees: number; total: number; checkoutUrl: string | null; instructions: string | null; failureReason: string | null; paymentId: string | null; createdAt: string };

const feeOf = (m: Method | undefined, amount: number) => (m && m.feePolicy === 'PASS' ? Math.ceil(amount * m.feePercent / 100 + m.feeFixed) : 0);
/** Défense en profondeur : seules les pages http(s) ou internes sont ouvertes (jamais javascript:, data:…). */
export const safeUrl = (u: string | null | undefined): u is string => !!u && (/^https?:\/\//i.test(u) || (u.startsWith('/') && !u.startsWith('//')));
const initials = (s: string) => s.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();

export function PayOnlineDialog({ childId, childName, open, onClose }: { childId: string; childName: string; open: boolean; onClose: () => void }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['pay-options', childId], queryFn: () => api.get<Options>(`/parent/children/${childId}/pay-options`), enabled: open });
  const [target, setTarget] = useState<string>('ALL');
  const [amount, setAmount] = useState(0);
  const [method, setMethod] = useState<Method | null>(null);
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [pending, setPending] = useState<OnlinePayment | null>(null);
  const item = q.data?.items.find((i) => i.id === target);
  const max = item ? item.remaining : Math.max(q.data?.balance ?? 0, 0);
  useEffect(() => { setAmount(max); }, [max]);
  useEffect(() => { if (q.data?.methods.length && !method) setMethod(q.data.methods[0]); }, [q.data, method]);
  const fees = feeOf(method ?? undefined, amount);
  const pay = useMutation({
    mutationFn: () => api.post<OnlinePayment>(`/parent/children/${childId}/pay`, { gatewayId: method!.gatewayId, method: method!.method, amount, feeItemId: item?.id ?? null, phone: phone || null }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['online-payments', childId] });
      if (r.status === 'FAILED') return;
      if (safeUrl(r.checkoutUrl)) { window.location.assign(r.checkoutUrl); return; }
      setPending(r);
    },
  });
  const canPay = !!method && amount >= (method?.minAmount ?? 0) && amount > 0 && amount <= max && (!method?.maxAmount || amount <= method.maxAmount);
  return (
    <Modal open={open} onClose={onClose} title={`Payer en ligne — ${childName}`}>
      {pending ? <PendingPush op={pending} onDone={onClose} /> : !q.data ? <div className="flex justify-center py-10"><Loader2 className="size-5 animate-spin text-slate-500" /></div> : !q.data.methods.length ? (
        <p className="text-sm text-slate-600">L’établissement n’a pas encore activé le paiement en ligne. Vous pouvez régler à l’économat.</p>
      ) : (
        <div className="space-y-5">
          <div>
            <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">1. Que souhaitez-vous régler ?</div>
            <div className="space-y-2">
              <label className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 ${target === 'ALL' ? 'border-brand-500 bg-brand-50' : 'border-slate-200'}`}>
                <input type="radio" checked={target === 'ALL'} onChange={() => setTarget('ALL')} /><span className="flex-1 text-sm font-medium">Tout le reste à payer</span><b className="tabular-nums">{fmtMoney(q.data.balance)}</b></label>
              {q.data.items.map((i) => (
                <label key={i.id} className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 ${target === i.id ? 'border-brand-500 bg-brand-50' : 'border-slate-200'}`}>
                  <input type="radio" checked={target === i.id} onChange={() => setTarget(i.id)} />
                  <span className="min-w-0 flex-1 text-sm"><span className="font-medium">{i.label}</span><span className={`block text-xs ${i.status === 'EN_RETARD' ? 'text-red-600' : 'text-slate-500'}`}>{i.status === 'EN_RETARD' ? 'En retard · ' : ''}échéance {fmtDate(i.dueDate)}</span></span>
                  <b className="tabular-nums">{fmtMoney(i.remaining)}</b></label>))}
            </div>
            {method?.allowPartial !== false && <label className="mt-3 flex items-center gap-2 text-sm text-slate-600">Montant
              <input className="input w-40 tabular-nums" type="number" min={method?.minAmount ?? 100} max={max} step={500} value={amount} onChange={(e) => setAmount(Math.min(Number(e.target.value), max))} /> FCFA</label>}
          </div>
          <div>
            <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">2. Moyen de paiement</div>
            <div className="grid grid-cols-2 gap-2">
              {q.data.methods.map((m) => (
                <button key={`${m.gatewayId}-${m.method}`} onClick={() => setMethod(m)} className={`flex items-center gap-2 rounded-xl border p-3 text-left transition ${method?.method === m.method ? 'ring-2' : 'border-slate-200 hover:border-slate-300'}`}
                  style={method?.method === m.method ? { borderColor: m.color, boxShadow: `0 0 0 2px ${m.color}33` } : undefined}>
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg text-xs font-bold text-white" style={{ background: m.color }}>{initials(m.label)}</span>
                  <span className="min-w-0"><span className="block text-sm font-semibold">{m.label}{m.sandbox && <span className="ml-1 text-[10px] text-amber-700">TEST</span>}</span><span className="block truncate text-[11px] text-slate-500">{m.hint}</span></span>
                </button>))}
            </div>
            {method && method.method !== 'CARD' && method.method !== 'BANK' && <label className="mt-3 block text-sm text-slate-600">Numéro {method.label}
              <span className="mt-1 flex items-center gap-2"><Smartphone className="size-4 text-slate-500" /><input className="input" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+223 …" /></span></label>}
          </div>
          <div className="rounded-xl bg-slate-50 p-4 text-sm">
            <div className="flex justify-between"><span className="text-slate-600">Montant</span><span className="tabular-nums">{fmtMoney(amount)}</span></div>
            <div className="flex justify-between"><span className="text-slate-600">Frais de transaction</span><span className="tabular-nums">{fees ? fmtMoney(fees) : 'offerts'}</span></div>
            <div className="mt-2 flex justify-between border-t border-slate-200 pt-2 text-base font-bold"><span>Total</span><span className="tabular-nums">{fmtMoney(amount + fees)}</span></div>
          </div>
          <ErrorBox error={pay.error ?? (pay.data?.status === 'FAILED' ? new Error(pay.data.failureReason ?? 'Paiement impossible') : null)} />
          <button className="btn-primary w-full justify-center py-3 text-base" disabled={!canPay || pay.isPending} onClick={() => pay.mutate()}>
            {pay.isPending ? <Loader2 className="size-4 animate-spin" /> : <Lock className="size-4" />}Payer {fmtMoney(amount + fees)}</button>
          <p className="flex items-start gap-2 text-xs text-slate-500"><ShieldCheck className="size-4 shrink-0 text-emerald-700" />Vous confirmez sur la page sécurisée de l’opérateur. Kalanjɛ ne voit jamais votre code secret ; le reçu est émis dès que l’opérateur confirme le paiement.</p>
        </div>
      )}
    </Modal>
  );
}

/** Paiement « push » : la demande arrive sur le téléphone, on attend la validation. */
function PendingPush({ op, onDone }: { op: OnlinePayment; onDone: () => void }) {
  const [cur, setCur] = useState(op);
  const check = useMutation({ mutationFn: () => api.post<OnlinePayment>(`/parent/online-payments/${op.reference}/check`), onSuccess: setCur });
  useEffect(() => { const t = setInterval(() => cur.status === 'PENDING' && check.mutate(), 6000); return () => clearInterval(t); });
  if (cur.status !== 'PENDING') return <PaymentOutcome op={cur} onClose={onDone} />;
  return (
    <div className="space-y-4 py-4 text-center">
      <div className="mx-auto grid size-16 place-items-center rounded-full bg-amber-50"><Smartphone className="size-8 animate-pulse text-amber-700" /></div>
      <p className="font-semibold">Validez la demande sur votre téléphone</p>
      <p className="text-sm text-slate-600">{op.instructions}</p>
      <button className="btn-secondary" disabled={check.isPending} onClick={() => check.mutate()}>{check.isPending && <Loader2 className="size-4 animate-spin" />}J’ai validé</button>
    </div>
  );
}

export function PaymentOutcome({ op, onClose }: { op: OnlinePayment; onClose?: () => void }) {
  const toast = useToast();
  const ok = op.status === 'SUCCEEDED';
  return (
    <div className={`rounded-2xl p-5 ${ok ? 'bg-emerald-50' : 'bg-red-50'}`}>
      <div className="flex items-start gap-3">
        {ok ? <CheckCircle2 className="size-7 shrink-0 text-emerald-700" /> : <CircleX className="size-7 shrink-0 text-red-600" />}
        <div className="min-w-0 flex-1">
          <div className="font-semibold text-slate-900">{ok ? `Paiement confirmé : ${fmtMoney(op.amount)}` : op.status === 'CANCELLED' ? 'Paiement annulé' : op.status === 'EXPIRED' ? 'Demande expirée' : 'Paiement non abouti'}</div>
          <div className="text-sm text-slate-600">{ok ? 'Le reçu officiel a été émis et un SMS de confirmation vous est envoyé.' : op.failureReason ?? 'Aucun montant n’a été débité. Vous pouvez réessayer.'}</div>
          <div className="mt-1 font-mono text-xs text-slate-500">Réf. {op.reference}</div>
          <div className="mt-3 flex gap-2">
            {ok && op.paymentId && <button className="btn-primary" onClick={() => openFile(`/payments/${op.paymentId}/receipt.pdf`).catch((e) => toast('error', e.message))}><Download className="size-4" />Télécharger le reçu</button>}
            {onClose && <button className="btn-secondary" onClick={onClose}>Fermer</button>}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Au retour de la page de l'opérateur (?paiement=REF) : vérification puis affichage du résultat. */
export function PaymentReturn({ reference, onSettled }: { reference: string; onSettled: () => void }) {
  const [op, setOp] = useState<OnlinePayment | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try {
        const r = await api.post<OnlinePayment>(`/parent/online-payments/${reference}/check`);
        if (stop) return;
        setOp(r);
        if (r.status === 'PENDING' && tries < 20) setTimeout(() => setTries((n) => n + 1), 3000);
        else onSettled();
      } catch { if (!stop) setTries(99); }
    };
    tick();
    return () => { stop = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tries]);
  const clear = useMemo(() => () => { const u = new URL(location.href); u.searchParams.delete('paiement'); u.searchParams.delete('annule'); history.replaceState(null, '', u); setOp(null); setTries(100); }, []);
  if (!op) return tries >= 99 ? null : <div className="card mb-4 flex items-center gap-3 p-4 text-sm"><Loader2 className="size-4 animate-spin" />Vérification de votre paiement auprès de l’opérateur…</div>;
  if (op.status === 'PENDING') return <div className="card mb-4 flex items-center gap-3 p-4 text-sm"><Loader2 className="size-4 animate-spin text-amber-700" />Paiement en cours de confirmation par l’opérateur (réf. {op.reference})…</div>;
  return <div className="mb-4"><PaymentOutcome op={op} onClose={clear} /></div>;
}
