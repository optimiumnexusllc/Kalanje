import { Pressable, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { cachedGet, openFile } from '../lib/api';
import { useChildren } from '../lib/children';
import { fmtDate, fmtMoney, METHOD_LABEL } from '../lib/format';
import type { Fees } from '../lib/types';
import { Badge, C, Card, Empty, Loader, Screen, Section, T } from '../components/ui';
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
            <View style={{ height: 8, backgroundColor: '#f1f5f9', borderRadius: 4, marginTop: 10 }}><View style={{ height: 8, borderRadius: 4, backgroundColor: C.green, width: `${d.totalDue ? Math.min(100, (d.totalPaid / d.totalDue) * 100) : 0}%` }} /></View>
            <T muted size={12} style={{ marginTop: 6 }}>Payé {fmtMoney(d.totalPaid, d.currency)} sur {fmtMoney(d.totalDue, d.currency)}</T>
            {d.overdue > 0 && <T size={13} style={{ color: C.red, marginTop: 8 }}>{fmtMoney(d.overdue, d.currency)} échus — merci de passer à l’économat.</T>}
          </Card>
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
              <Pressable onPress={() => openFile(`/payments/${p.id}/receipt.pdf`, `recu-${p.receiptNumber}.pdf`).catch(() => undefined)} accessibilityLabel="Télécharger le reçu" style={{ padding: 8 }}><Ionicons name="download-outline" size={20} color={C.brand600} /></Pressable>
            </Card>
          ))}
        </>
      )}
    </Screen>
  );
}
