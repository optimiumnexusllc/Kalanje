/** Super-administrateur : registre des noms d'expéditeur SMS de toute la plateforme. */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, MessageSquareText, RefreshCw, Undo2, X } from 'lucide-react';
import { api } from '../lib/api';
import { fmtDateTime } from '../lib/format';
import { Badge, Card, Empty, ErrorBox, Field, Modal, PageHeader, Spinner, Tabs, useToast } from '../components/ui';

type Row = { id: string; schoolId: string | null; schoolName: string; sender: string; status: 'PENDING' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'REVOKED'; provider: string | null; providerRef: string | null; reason: string | null; requestedAt: string; decidedAt: string | null };
const STATUS: Record<Row['status'], { label: string; tone: 'amber' | 'blue' | 'green' | 'red' | 'gray' }> = {
  PENDING: { label: 'À traiter', tone: 'amber' }, SUBMITTED: { label: 'Chez le fournisseur', tone: 'blue' }, APPROVED: { label: 'Approuvé', tone: 'green' },
  REJECTED: { label: 'Refusé', tone: 'red' }, REVOKED: { label: 'Retiré', tone: 'gray' },
};

export function SmsSendersPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [filter, setFilter] = useState<'todo' | 'all'>('todo');
  const [decide, setDecide] = useState<{ row: Row; status: 'APPROVED' | 'REJECTED' | 'REVOKED' } | null>(null);
  const [reason, setReason] = useState('');
  const [ref, setRef] = useState('');
  const q = useQuery({ queryKey: ['sms-senders', filter], queryFn: () => api.get<Row[]>(`/branding/sms-senders${filter === 'todo' ? '?status=PENDING,SUBMITTED' : ''}`) });
  const sync = useMutation({ mutationFn: () => api.post<{ submitted: number; decided: number }>('/branding/sms-senders/sync'),
    onSuccess: (r) => { toast('success', `${r.submitted} demande(s) transmise(s), ${r.decided} décision(s) reçue(s)`); qc.invalidateQueries({ queryKey: ['sms-senders'] }); } });
  const save = useMutation({ mutationFn: () => api.post(`/branding/sms-senders/${decide!.row.id}/decision`, { status: decide!.status, reason: reason || null, providerRef: ref || null }),
    onSuccess: () => { setDecide(null); setReason(''); setRef(''); qc.invalidateQueries({ queryKey: ['sms-senders'] }); toast('success', 'Décision enregistrée'); } });
  return (
    <>
      <PageHeader title="Expéditeurs SMS" subtitle="Noms d’expéditeur demandés par les établissements. Un nom n’est utilisé qu’une fois approuvé par les opérateurs ; en attendant, les SMS partent sous l’expéditeur de la plateforme, signés de l’établissement."
        actions={<button className="btn-secondary" disabled={sync.isPending} onClick={() => sync.mutate()}><RefreshCw className={`size-4 ${sync.isPending ? 'animate-spin' : ''}`} />Synchroniser avec le fournisseur</button>} />
      <div className="mb-4"><Tabs value={filter} onChange={setFilter} items={[{ value: 'todo', label: 'À traiter' }, { value: 'all', label: 'Toutes les demandes' }]} /></div>
      <ErrorBox error={q.error ?? sync.error} />
      <Card padded={false}>
        {q.isLoading ? <Spinner /> : !q.data?.length ? <Empty icon={<MessageSquareText className="size-8 text-slate-300" />}>Aucune demande {filter === 'todo' ? 'en attente' : ''}.</Empty> : (
          <table className="w-full">
            <thead className="border-b border-slate-100 bg-slate-50/60"><tr><th className="th">Expéditeur</th><th className="th">Établissement</th><th className="th">État</th><th className="th">Demandé le</th><th className="th">Référence</th><th className="th" /></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {q.data.map((r) => (
                <tr key={r.id}>
                  <td className="td font-mono font-semibold">{r.sender}</td>
                  <td className="td">{r.schoolName}</td>
                  <td className="td"><Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>{r.reason && <div className="mt-1 max-w-56 text-xs text-slate-500">{r.reason}</div>}</td>
                  <td className="td text-slate-500">{fmtDateTime(r.requestedAt)}</td>
                  <td className="td font-mono text-xs text-slate-500">{r.providerRef ?? '—'}</td>
                  <td className="td">
                    <div className="flex justify-end gap-1">
                      {r.status !== 'APPROVED' && r.status !== 'REVOKED' && <button className="btn-secondary px-2 py-1 text-xs" onClick={() => setDecide({ row: r, status: 'APPROVED' })}><Check className="size-3.5" />Approuver</button>}
                      {(r.status === 'PENDING' || r.status === 'SUBMITTED') && <button className="btn-ghost px-2 py-1 text-xs text-red-600" onClick={() => setDecide({ row: r, status: 'REJECTED' })}><X className="size-3.5" />Refuser</button>}
                      {r.status === 'APPROVED' && <button className="btn-ghost px-2 py-1 text-xs text-red-600" onClick={() => setDecide({ row: r, status: 'REVOKED' })}><Undo2 className="size-3.5" />Retirer</button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Modal open={!!decide} onClose={() => setDecide(null)} title={decide ? `${{ APPROVED: 'Approuver', REJECTED: 'Refuser', REVOKED: 'Retirer' }[decide.status]} « ${decide.row.sender} »` : ''}
        footer={<><button className="btn-secondary" onClick={() => setDecide(null)}>Annuler</button><button className={decide?.status === 'APPROVED' ? 'btn-primary' : 'btn-danger'} disabled={save.isPending} onClick={() => save.mutate()}>Confirmer</button></>}>
        <div className="space-y-4">
          {decide?.status === 'APPROVED' && <p className="text-sm text-slate-600">Confirmez que le fournisseur a enregistré ce nom auprès des opérateurs. Les SMS de <b>{decide.row.schoolName}</b> partiront aussitôt sous « {decide.row.sender} ».</p>}
          {decide?.status !== 'APPROVED' && <p className="text-sm text-slate-600">Les SMS de <b>{decide?.row.schoolName}</b> partiront sous l’expéditeur de la plateforme, signés de l’établissement. Le motif est affiché à l’établissement.</p>}
          {decide?.status === 'APPROVED' && <Field label="Référence chez le fournisseur (facultatif)"><input className="input" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="ex. OM-2026-118" /></Field>}
          {decide?.status !== 'APPROVED' && <Field label="Motif"><textarea className="input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="ex. Nom trop proche d’une marque existante ; proposer « ExcellenceBko »" /></Field>}
          <ErrorBox error={save.error} />
        </div>
      </Modal>
    </>
  );
}
