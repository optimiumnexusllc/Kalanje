import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, FileText, Paperclip, Plus, Trash2 } from 'lucide-react';
import { api, openFile, qs } from '../lib/api';
import { k, useTeaching } from '../lib/hooks';
import { fmtDate, fmtSize, today, ink } from '../lib/format';
import type { Attachment, Homework, Resource } from '../lib/types';
import { Badge, Card, Empty, ErrorBox, Field, Modal, PageHeader, Spinner, Tabs, useToast } from '../components/ui';

const KIND = { EXERCICE: 'Exercice', CORRIGE: 'Corrigé', COURS: 'Cours' } as const;

export function Attachments({ items }: { items: Attachment[] }) {
  const toast = useToast();
  if (!items.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {items.map((f) => (
        <button key={f.id} className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-xs text-slate-700 hover:bg-slate-200" onClick={() => openFile(`/files/${f.id}`).catch((e) => toast('error', e.message))}>
          <Paperclip className="size-3" />{f.filename} <span className="text-slate-500">({fmtSize(f.size)})</span>
        </button>
      ))}
    </div>
  );
}

async function uploadFiles(ownerType: string, ownerId: string, files: File[]) {
  if (!files.length) return;
  const fd = new FormData();
  fd.append('ownerType', ownerType); fd.append('ownerId', ownerId);
  files.forEach((f) => fd.append('files', f));
  await api.post('/files', fd);
}

export function HomeworkPage() {
  const [params, setParams] = useSearchParams();
  const teaching = useTeaching();
  const cs = params.get('cs') ?? '';
  const [tab, setTab] = useState<'homework' | 'resources'>('homework');
  const [creating, setCreating] = useState(false);
  const qc = useQueryClient();
  const toast = useToast();
  const sel = teaching.data?.find((t) => t.id === cs);
  const hw = useQuery({ queryKey: k('homework', cs), queryFn: () => api.get<Homework[]>(`/homework${qs({ classSubjectId: cs || undefined, from: cs ? undefined : today() })}`), enabled: tab === 'homework' });
  const res = useQuery({ queryKey: k('resources', sel?.classId), queryFn: () => api.get<Resource[]>(`/resources${qs({ classId: sel?.classId })}`), enabled: tab === 'resources' });
  const del = useMutation({
    mutationFn: (p: { kind: 'homework' | 'resources'; id: string }) => api.del(`/${p.kind}/${p.id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: k('homework') }); qc.invalidateQueries({ queryKey: k('resources') }); toast('success', 'Supprimé'); },
  });
  const resources = res.data?.filter((r) => !cs || r.classSubjectId === cs);

  return (
    <>
      <PageHeader title="Devoirs & ressources" subtitle="Les parents sont notifiés à chaque publication"
        actions={<button className="btn-primary" onClick={() => setCreating(true)} disabled={!teaching.data?.length}><Plus className="size-4" />{tab === 'homework' ? 'Donner un devoir' : 'Publier une ressource'}</button>} />
      <div className="mb-4">
        <select aria-label="Classe et matière" className="input w-80" value={cs} onChange={(e) => setParams(e.target.value ? { cs: e.target.value } : {})}>
          <option value="">Toutes mes classes (devoirs à venir)</option>
          {teaching.data?.map((t) => <option key={t.id} value={t.id}>{t.className} — {t.subjectName}</option>)}
        </select>
      </div>
      <Tabs value={tab} onChange={setTab} items={[{ value: 'homework', label: 'Devoirs' }, { value: 'resources', label: 'Exercices, corrigés et cours' }]} />
      {tab === 'homework' ? (hw.isLoading ? <Spinner /> : !hw.data?.length ? <Card><Empty icon={<CalendarDays className="size-8 text-slate-300" />}>Aucun devoir.</Empty></Card> : (
        <div className="space-y-3">
          {hw.data.map((h) => (
            <div key={h.id} className="card flex gap-4 p-4">
              <div className="w-16 shrink-0 rounded-lg bg-brand-50 py-2 text-center">
                <div className="text-xs uppercase text-brand-600">{fmtDate(h.dueDate, { month: 'short' })}</div>
                <div className="text-xl font-semibold text-brand-900">{fmtDate(h.dueDate, { day: 'numeric' })}</div>
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs"><Badge tone="blue">{h.className}</Badge><span className="font-medium" style={{ color: ink(h.color) }}>{h.subjectName}</span></div>
                <div className="mt-1 font-medium">{h.title}</div>
                {h.description && <p className="mt-1 whitespace-pre-line text-sm text-slate-600">{h.description}</p>}
                <Attachments items={h.attachments} />
              </div>
              <button className="btn-ghost h-fit p-1.5 text-red-600" onClick={() => confirm('Supprimer ce devoir ?') && del.mutate({ kind: 'homework', id: h.id })} aria-label="Supprimer"><Trash2 className="size-4" /></button>
            </div>
          ))}
        </div>
      )) : (res.isLoading ? <Spinner /> : !resources?.length ? <Card><Empty icon={<FileText className="size-8 text-slate-300" />}>Aucune ressource.</Empty></Card> : (
        <div className="grid gap-3 md:grid-cols-2">
          {resources.map((r) => (
            <div key={r.id} className="card p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs"><Badge tone={r.kind === 'CORRIGE' ? 'green' : r.kind === 'COURS' ? 'violet' : 'blue'}>{KIND[r.kind]}</Badge><span>{r.className}</span><span style={{ color: ink(r.color) }}>{r.subjectName}</span></div>
                  <div className="mt-1 font-medium">{r.title}</div>
                  <div className="text-xs text-slate-500">{new Date(r.publishAt) > new Date() ? `Publication programmée le ${fmtDate(r.publishAt)}` : `Publié le ${fmtDate(r.publishAt)}`}</div>
                </div>
                <button className="btn-ghost p-1.5 text-red-600" onClick={() => confirm('Supprimer ?') && del.mutate({ kind: 'resources', id: r.id })} aria-label="Supprimer"><Trash2 className="size-4" /></button>
              </div>
              {r.description && <p className="mt-2 text-sm text-slate-600">{r.description}</p>}
              <Attachments items={r.attachments} />
            </div>
          ))}
        </div>
      ))}
      {creating && <ContentForm kind={tab} defaultCs={cs || teaching.data?.[0]?.id || ''} onClose={() => setCreating(false)} />}
    </>
  );
}

function ContentForm({ kind, defaultCs, onClose }: { kind: 'homework' | 'resources'; defaultCs: string; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const teaching = useTeaching();
  const [f, setF] = useState({ classSubjectId: defaultCs, title: '', description: '', dueDate: today(), kind: 'EXERCICE', publishAt: '' });
  const [files, setFiles] = useState<File[]>([]);
  const m = useMutation({
    mutationFn: async () => {
      const created = kind === 'homework'
        ? await api.post<{ id: string }>('/homework', { classSubjectId: f.classSubjectId, title: f.title, description: f.description || null, dueDate: f.dueDate })
        : await api.post<{ id: string }>('/resources', { classSubjectId: f.classSubjectId, title: f.title, description: f.description || null, kind: f.kind, publishAt: f.publishAt ? new Date(f.publishAt).toISOString() : undefined });
      await uploadFiles(kind === 'homework' ? 'homework' : 'resource', created.id, files);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: k(kind) }); toast('success', 'Publié — les parents sont notifiés'); onClose(); },
  });
  return (
    <Modal open onClose={onClose} title={kind === 'homework' ? 'Donner un devoir' : 'Publier une ressource'} wide
      footer={<><button className="btn-secondary" onClick={onClose}>Annuler</button><button className="btn-primary" disabled={!f.title || !f.classSubjectId || m.isPending} onClick={() => m.mutate()}>Publier</button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><ErrorBox error={m.error} /></div>
        <Field label="Classe et matière"><select className="input" value={f.classSubjectId} onChange={(e) => setF({ ...f, classSubjectId: e.target.value })}>{teaching.data?.map((t) => <option key={t.id} value={t.id}>{t.className} — {t.subjectName}</option>)}</select></Field>
        {kind === 'homework'
          ? <Field label="À rendre pour le"><input type="date" className="input" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
          : <Field label="Type"><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{Object.entries(KIND).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>}
        <Field label="Titre" className="sm:col-span-2"><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder={kind === 'homework' ? 'ex. Exercices 4 à 7 page 52' : 'ex. Fiche de révision — fractions'} /></Field>
        <Field label="Consignes / description" className="sm:col-span-2"><textarea className="input h-28" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        {kind === 'resources' && <Field label="Publication programmée (facultatif)" hint="Utile pour un corrigé : il ne sera visible qu’à cette date."><input type="datetime-local" className="input" value={f.publishAt} onChange={(e) => setF({ ...f, publishAt: e.target.value })} /></Field>}
        <Field label="Pièces jointes (PDF, images, Word — 10 Mo max)" className="sm:col-span-2">
          <input type="file" multiple className="block text-sm" accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx,.txt" onChange={(e) => setFiles([...(e.target.files ?? [])])} />
        </Field>
      </div>
    </Modal>
  );
}
