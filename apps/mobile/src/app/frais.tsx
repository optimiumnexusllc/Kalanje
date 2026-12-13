import { useState } from 'react';
import { Linking, Pressable, TextInput, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { api, cachedGet, openFile } from '../lib/api';
import { useChildren } from '../lib/children';
import { fmtDate, fmtMoney, METHOD_LABEL } from '../lib/format';
import type { Fees } from '../lib/types';
import { Badge, Button, C, Card, Empty, ErrorText, Loader, Screen, Section, T } from '../components/ui';
import { useBrand } from '../lib/brand';

const STATUS = { PAYE: ['Payé', 'green'], EN_RETARD: ['En retard', 'red'], PARTIEL: ['Partiel', 'amber'], A_VENIR: ['À venir', 'gray'] } as const;

export default function Frais() {
  useBrand();
  const { current } = useChildren();
  const q = useQuery({ queryKey: ['fees', current?.id], queryFn: () => cachedGet<Fees>(`/parent/children/${current!.id}/fees`), enabled: !!current });
  const d = q.data;
  return (
    <Screen onRefresh={() => q.refetch()} refreshing={q.isRefetching}>
      {q.isLoading || !d ? <Loader /> : (
        <>
          <Card>
            <T muted size={12}>RESTE À PAYER</T>
            <T size={28} bold style={{ color: d.overdue ? C.red : C.text }}>{fmtMoney(Math.max(d.balance, 0), d.currency)}</T>
            <View style={{ height: 8, backgroundColor: C.track, borderRadius: 4, marginTop: 10 }}><View style={{ height: 8, borderRadius: 4, backgroundColor: C.green, width: `${d.totalDue ? Math.min(100, (d.totalPaid / d.totalDue) * 100) : 0}%` }} /></View>
            <T muted size={12} style={{ marginTop: 6 }}>Payé {fmtMoney(d.totalPaid, d.currency)} sur {fmtMoney(d.totalDue, d.currency)}</T>
            {d.overdue > 0 && <T size={13} style={{ color: C.red, marginTop: 8 }}>{fmtMoney(d.overdue, d.currency)} échus — merci de passer à l’économat.</T>}
          </Card>
          {current && d.balance > 0 && current.school.modules?.onlinePayments !== false && <PayOnline childId={current.id} balance={d.balance} />}
          <Section>Échéancier</Section>
          {d.items.map((i) => (
            <Card key={i.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ flex: 1 }}><T bold>{i.label}</T><T muted size={12}>Échéance {fmtDate(i.dueDate, { day: 'numeric', month: 'long' })}</T></View>
              <View style={{ alignItems: 'flex-end', gap: 4 }}><T bold>{fmtMoney(i.amount, '')}</T><Badge tone={STATUS[i.status][1]}>{STATUS[i.status][0]}</Badge></View>
            </Card>
          ))}
          <Section>Paiements</Section>
          {!d.payments.length ? <Empty text="Aucun paiement enregistré." icon="receipt-outline" /> : d.payments.map((p) => (
            <Card key={p.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Ionicons name="receipt-outline" size={22} color={C.green} />
              <View style={{ flex: 1 }}><T bold>{fmtMoney(p.amount, d.currency)}</T><T muted size={12}>{fmtDate(p.paidAt)} · {METHOD_LABEL[p.method]} · {p.receiptNumber}</T></View>
              <Pressable onPress={() => openFile(`/payments/${p.id}/receipt.pdf`, `recu-${p.receiptNumber}.pdf`).catch(() => undefined)} accessibilityRole="button" accessibilityLabel={`Télécharger le reçu ${p.receiptNumber}`} style={{ padding: 8 }}><Ionicons name="download-outline" size={20} color={C.brand600} /></Pressable>
            </Card>
          ))}
        </>
      )}
    </Screen>
  );
}

type Method = { gatewayId: string; method: string; label: string; color: string; hint: string; sandbox: boolean; feePolicy: string; feePercent: number; feeFixed: number; minAmount: number };
type Op = { reference: string; status: string; total: number; checkoutUrl: string | null; instructions: string | null; failureReason: string | null };

/** Paiement mobile money depuis l'application : la page sécurisée de l'opérateur s'ouvre, le reçu est émis après vérification. */
function PayOnline({ childId, balance }: { childId: string; balance: number }) {
  const qc = useQueryClient();
  const opts = useQuery({ queryKey: ['pay-options', childId], queryFn: () => api.get<{ methods: Method[] }>(`/parent/children/${childId}/pay-options`) });
  const [sel, setSel] = useState<Method | null>(null);
  const [amount, setAmount] = useState(String(balance));
  const [op, setOp] = useState<Op | null>(null);
  const m = sel ?? opts.data?.methods[0] ?? null;
  const n = Math.min(Number(amount.replace(/\s/g, '')) || 0, balance);
  const fees = m && m.feePolicy === 'PASS' ? Math.ceil(n * m.feePercent / 100 + m.feeFixed) : 0;
  const pay = useMutation({
    mutationFn: () => api.post<Op>(`/parent/children/${childId}/pay`, { gatewayId: m!.gatewayId, method: m!.method, amount: n }),
    onSuccess: (r) => { setOp(r); if (r.checkoutUrl && /^https?:\/\//i.test(r.checkoutUrl)) Linking.openURL(r.checkoutUrl).catch(() => undefined); },
  });
  const check = useMutation({ mutationFn: () => api.post<Op>(`/parent/online-payments/${op!.reference}/check`), onSuccess: (r) => { setOp(r); if (r.status !== 'PENDING') { qc.invalidateQueries({ queryKey: ['fees'] }); } } });
  if (!opts.data?.methods.length) return null;
  if (op && op.status !== 'FAILED') return (
    <Card style={{ gap: 8 }}>
      <T bold size={16}>{op.status === 'SUCCEEDED' ? '✅ Paiement confirmé' : op.status === 'PENDING' ? 'Paiement en cours' : 'Paiement non abouti'}</T>
      <T muted size={13}>{op.status === 'PENDING' ? (op.instructions ?? 'Validez le paiement sur la page de l’opérateur, puis revenez ici.') : op.status === 'SUCCEEDED' ? 'Le reçu a été émis et ajouté à vos paiements.' : op.failureReason ?? ''}</T>
      <T muted size={12}>Réf. {op.reference}</T>
      {op.status === 'PENDING' && <Button title="J’ai payé — vérifier" icon="refresh" onPress={() => check.mutate()} loading={check.isPending} />}
      {op.status === 'PENDING' && op.checkoutUrl && /^https?:\/\//i.test(op.checkoutUrl) && <Button title="Rouvrir la page de paiement" variant="secondary" onPress={() => Linking.openURL(op.checkoutUrl!)} />}
      {op.status !== 'PENDING' && <Button title="Fermer" variant="secondary" onPress={() => setOp(null)} />}
    </Card>
  );
  return (
    <Card style={{ gap: 10 }}>
      <T bold size={16}>Payer en ligne</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {opts.data.methods.map((x) => (
          <Pressable key={`${x.gatewayId}${x.method}`} onPress={() => setSel(x)} accessibilityRole="radio" accessibilityState={{ checked: sel?.gatewayId === x.gatewayId && sel?.method === x.method }} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 12, borderWidth: 2, borderColor: m?.method === x.method ? x.color : C.border }}>
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: x.color }} /><T bold size={13}>{x.label}</T>
          </Pressable>
        ))}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <T muted>Montant</T>
        <TextInput accessibilityLabel="Montant à payer (FCFA)" value={amount} onChangeText={setAmount} keyboardType="number-pad" style={{ flex: 1, borderWidth: 1, borderColor: C.borderStrong, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, fontSize: 16 }} />
        <T muted>FCFA</T>
      </View>
      {fees > 0 && <T muted size={12}>+ {fmtMoney(fees, 'FCFA')} de frais de transaction</T>}
      <ErrorText error={pay.error ?? (pay.data?.status === 'FAILED' ? new Error(pay.data.failureReason ?? 'Paiement impossible') : null)} />
      <Button title={`Payer ${fmtMoney(n + fees, 'FCFA')}`} icon="lock-closed" onPress={() => pay.mutate()} loading={pay.isPending} disabled={!m || n < (m?.minAmount ?? 1)} />
      <T muted size={11}>Vous confirmez sur la page sécurisée de l’opérateur ; votre code secret n’est jamais communiqué à l’application.</T>
    </Card>
  );
}
