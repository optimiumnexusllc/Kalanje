import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileDown, Plus, Search, Trash2 } from 'lucide-react';
import { api, openFile, qs } from '../lib/api';
import { k, useClasses, useCurrentYear } from '../lib/hooks';
import { fmtDate, fmtMoney, METHOD_LABEL } from '../lib/format';
import type { FeeItem, Payment, Student } from '../lib/types';
import { Badge, Card, ErrorBox, Field, Modal, PageHeader, Spinner, Stat, Table, Tabs, useToast } from '../components/ui';

interface Overview { classes: { classId: string; className: string; students: number; totalDue: number; totalPaid: number; studentsLate: number }[]; totalDue: number; totalPaid: number }
interface Balance { totalDue: number; totalPaid: number; balance: number; overdue: number; currency: string; items: { id: string; label: string; amount: number; paid: number; remaining: number; dueDate: string; status: string }[] }

export function FeesPage() {
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<'overview' | 'payments' | 'items'>(params.get('studentId') ? 'payments' : 'overview');
  const [paying, setPaying] = useState(!!params.get('studentId'));
  return (
    <>
      <PageHeader title="Frais de scolarité" subtitle="Grille tarifaire, encaissements, reçus et suivi du recouvrement"
        actions={<button className="btn-primary" onClick={() => setPaying(true)}><Plus className="size-4" />Enregistrer un paiement</button>} />
      <Tabs value={tab} onChange={setTab} items={[{ value: 'overview', label: 'Recouvrement' }, { value: 'payments', label: 'Paiements' }, { value: 'items', label: 'Grille des frais' }]} />
      {tab === 'overview' && <OverviewTab />}
      {tab === 'payments' && <PaymentsTab />}
      {tab === 'items' && <ItemsTab />}
      {paying && <PaymentForm initialStudentId={params.get('studentId') ?? ''} onClose={() => { setPaying(false); if (params.get('studentId')) setParams({}); }} />}
    </>
  );
}

function OverviewTab() {
  const { data, isLoading } = useQuery({ queryKey: k('fees-overview'), queryFn: () => api.get<Overview>('/fees/overview') });
  if (isLoading || !data) return <Spinner />;
  const rate = data.totalDue ? Math.round((data.totalPaid / data.totalDue) * 100) : 0;
  return (
    <>
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="Attendu sur l’année" value={fmtMoney(data.totalDue)} />
        <Stat label="Encaissé" value={fmtMoney(data.totalPaid)} tone="green" />
        <Stat label="Taux de recouvrement" value={`${rate} %`} hint={`Reste ${fmtMoney(data.totalDue - data.totalPaid)}`} tone={rate > 60 ? 'green' : 'amber'} />
      </div>
      <Card padded={false} title="Par classe">
        <Table head={['Classe', 'Élèves', 'Attendu', 'Encaissé', 'Recouvrement', 'Élèves en retard']}>
          {data.classes.map((c) => {
            const r = c.totalDue ? Math.round((c.totalPaid / c.totalDue) * 100) : 0;
            return (
              <tr key={c.classId}>
                <td className="td font-medium">{c.className}</td><td className="td">{c.students}</td>
                <td className="td tabular-nums">{fmtMoney(c.totalDue)}</td><td className="td tabular-nums">{fmtMoney(c.totalPaid)}</td>
                <td className="td w-56"><div className="flex items-center gap-2"><div className="h-2 flex-1 rounded-full bg-slate-100"><div className="h-2 rounded-full bg-emerald-500" style={{ width: `${r}%` }} /></div><span className="w-10 text-right text-xs">{r} %</span></div></td>
                <td className="td">{c.studentsLate ? <Badge tone="red">{c.studentsLate}</Badge> : <Badge tone="green">0</Badge>}</td>
              </tr>
            );
          })}
        </Table>
      </Card>
    </>
  );
}

function PaymentsTab() {
  const toast = useToast();
  const { data, isLoading } = useQuery({ queryKey: k('payments'), queryFn: () => api.get<Payment[]>('/payments') });
  return (
    <Card padded={false}>
      {isLoading ? <Spinner /> : (
        <Table head={['Date', 'Reçu', 'Élève', 'Objet', 'Mode', 'Montant', '']} empty="Aucun paiement">
          {data?.map((p) => (
            <tr key={p.id}>
              <td className="td">{fmtDate(p.paidAt)}</td>
              <td className="td font-mono text-xs">{p.receiptNumber}</td>
              <td className="td font-medium">{p.studentName}</td>
              <td className="td">{p.feeLabel}</td>
              <td className="td">{METHOD_LABEL[p.method]}{p.reference && <div className="text-xs text-slate-500">{p.reference}</div>}</td>
              <td className="td font-semibold tabular-nums">{fmtMoney(p.amount)}</td>
              <td className="td"><button className="btn-ghost p-1.5" title="Reçu PDF" onClick={() => openFile(`/payments/${p.id}/receipt.pdf`).catch((e) => toast('error', e.message))}><FileDown className="size-4" /></button></td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}

function ItemsTab() {
  const qc = useQueryClient();
  const toast = useToast();
  const { year } = useCurrentYear();
  const classes = useClasses();
  const { data, isLoading } = useQuery({ queryKey: k('fee-items', year?.id), queryFn: () => api.get<FeeItem[]>(`/fees/items${qs({ yearId: year?.id })}`), enabled: !!year });
  const [f, setF] = useState({ label: '', amount: '', dueDate: '', classId: '' });
  const add = useMutation({
    mutationFn: () => api.post('/fees/items', { yearId: year!.id, label: f.label, amount: Number(f.amount), dueDate: f.dueDate, classId: f.classId || null }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: k('fee-items') }); setF({ label: '', amount: '', dueDate: '', classId: '' }); toast('success', 'Frais ajouté'); },
    onError: (e) => toast('error', (e as Error).message),
  });
  const del = useMutation({ mutationFn: (id: string) => api.del(`/fees/items/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: k('fee-items') }), onError: (e) => toast('error', (e as Error).message) });
  return (
    <Card padded={false} title={`Grille ${year?.label ?? ''}`}>
      {isLoading ? <Spinner /> : (
        <Table head={['Intitulé', 'Classes concernées', 'Montant', 'Échéance', '']}>
          {data?.map((i) => (
            <tr key={i.id}>
              <td className="td font-medium">{i.label}</td><td className="td">{i.className}</td>
              <td className="td tabular-nums">{fmtMoney(i.amount)}</td><td className="td">{fmtDate(i.dueDate)}</td>
              <td className="td text-right"><button className="btn-ghost p-1.5 text-red-600" onClick={() => confirm('Supprimer ce frais ?') && del.mutate(i.id)} aria-label="Supprimer"><Trash2 className="size-4" /></button></td>
            </tr>
          ))}
        </Table>
      )}
      <div className="flex flex-wrap items-end gap-3 border-t border-slate-100 p-4">
        <Field label="Intitulé"><input className="input w-56" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder="ex. Cantine — 1er trimestre" /></Field>
        <Field label="Montant (FCFA)"><input type="number" className="input w-36" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label="Échéance"><input type="date" className="input w-40" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
        <Field label="Classe"><select className="input w-40" value={f.classId} onChange={(e) => setF({ ...f, classId: e.target.value })}><option value="">Toutes</option>{classes.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <button className="btn-primary" disabled={!f.label || !f.amount || !f.dueDate} onClick={() => add.mutate()}><Plus className="size-4" />Ajouter</button>
      </div>
    </Card>
  );
}

function PaymentForm({ onClose, initialStudentId }: { onClose: () => void; initialStudentId: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [studentId, setStudentId] = useState(initialStudentId);
  const [f, setF] = useState({ feeItemId: '', amount: '', method: 'ESPECES', operator: 'ORANGE_MONEY', reference: '' });
  const search = useQuery({ queryKey: k('students', 'search', q), queryFn: () => api.get<Student[]>(`/students${qs({ q })}`), enabled: q.length >= 2 && !studentId });
  const student = useQuery({ queryKey: k('student', studentId), queryFn: () => api.get<Student>(`/students/${studentId}`), enabled: !!studentId });
  const bal = useQuery({ queryKey: k('student-fees', studentId), queryFn: () => api.get<Balance>(`/fees/students/${studentId}`), enabled: !!studentId });
  const m = useMutation({
    mutationFn: () => api.post<Payment>('/payments', { studentId, feeItemId: f.feeItemId || null, amount: Number(f.amount), method: f.method, operator: f.method === 'MOBILE_MONEY' ? f.operator : null, reference: f.reference || null }),
    onSuccess: (p) => {
      ['payments', 'fees-overview', 'student-fees', 'overview'].forEach((x) => qc.invalidateQueries({ queryKey: k(x) }));
      toast('success', `Paiement enregistré — reçu ${p.receiptNumber}`);
      openFile(`/payments/${p.id}/receipt.pdf`).catch(() => undefined);
      onClose();
    },
  });
  return (
    <Modal open onClose={onClose} title="Enregistrer un paiement" wide
      footer={<><button className="btn-secondary" onClick={onClose}>Annuler</button><button className="btn-primary" disabled={!studentId || !f.amount || m.isPending} onClick={() => m.mutate()}>Encaisser et imprimer le reçu</button></>}>
      <div className="space-y-4">
        <ErrorBox error={m.error} />
        {!studentId ? (
          <div>
            <div className="relative"><Search className="absolute left-3 top-2.5 size-4 text-slate-500" /><input aria-label="Rechercher un élève" className="input pl-9" autoFocus placeholder="Rechercher l’élève (nom ou matricule)…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            <ul className="mt-2 max-h-60 divide-y divide-slate-100 overflow-y-auto">
              {search.data?.slice(0, 20).map((s) => <li key={s.id}><button className="w-full px-2 py-2 text-left text-sm hover:bg-slate-50" onClick={() => setStudentId(s.id)}><strong>{s.lastName} {s.firstName}</strong> <span className="text-slate-500">· {s.className} · {s.matricule}</span></button></li>)}
            </ul>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between rounded-lg bg-slate-50 px-4 py-3">
              <div><div className="font-medium">{student.data?.lastName} {student.data?.firstName}</div><div className="text-xs text-slate-500">{student.data?.matricule}</div></div>
              {bal.data && <div className="text-right text-sm">Reste à payer : <strong className={bal.data.overdue ? 'text-red-600' : ''}>{fmtMoney(Math.max(bal.data.balance, 0), bal.data.currency)}</strong></div>}
              {!initialStudentId && <button className="text-xs text-brand-600" onClick={() => setStudentId('')}>Changer</button>}
            </div>
            {bal.data && (
              <table className="w-full text-sm">
                <tbody>{bal.data.items.map((i) => (
                  <tr key={i.id} className="border-b border-slate-100">
                    <td className="py-1.5">{i.label}</td><td className="text-slate-500">{fmtDate(i.dueDate)}</td>
                    <td className="text-right tabular-nums">{fmtMoney(i.paid)} / {fmtMoney(i.amount)}</td>
                    <td className="w-28 text-right">{i.status === 'PAYE' ? <Badge tone="green">Payé</Badge> : i.status === 'EN_RETARD' ? <Badge tone="red">En retard</Badge> : i.status === 'PARTIEL' ? <Badge tone="amber">Partiel</Badge> : <Badge>À venir</Badge>}</td>
                  </tr>))}</tbody>
              </table>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Affecter à"><select className="input" value={f.feeItemId} onChange={(e) => { const it = bal.data?.items.find((i) => i.id === e.target.value); setF({ ...f, feeItemId: e.target.value, amount: it ? String(it.remaining) : f.amount }); }}>
                <option value="">Acompte général</option>{bal.data?.items.filter((i) => i.remaining > 0).map((i) => <option key={i.id} value={i.id}>{i.label} (reste {fmtMoney(i.remaining)})</option>)}</select></Field>
              <Field label="Montant (FCFA)"><input type="number" className="input" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
              <Field label="Mode de paiement"><select className="input" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>{Object.entries(METHOD_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
              {f.method === 'MOBILE_MONEY' && <Field label="Opérateur"><select className="input" value={f.operator} onChange={(e) => setF({ ...f, operator: e.target.value })}><option value="ORANGE_MONEY">Orange Money</option><option value="MOOV_MONEY">Moov Money</option><option value="WAVE">Wave</option><option value="SAMA_MONEY">Sama Money</option><option value="AUTRE">Autre</option></select></Field>}
              <Field label="Référence (transaction, chèque…)"><input className="input" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
