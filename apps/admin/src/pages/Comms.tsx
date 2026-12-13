import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Megaphone, MessageSquare, Pin, Plus, Send, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { isAdmin, useAuth } from '../lib/auth';
import { k, useClasses } from '../lib/hooks';
import { fmtDateTime } from '../lib/format';
import type { Announcement, Conversation, Message, Student } from '../lib/types';
import { Badge, Card, Empty, ErrorBox, Field, Modal, PageHeader, Spinner, useToast } from '../components/ui';

export function AnnouncementsPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const classes = useClasses();
  const [creating, setCreating] = useState(false);
  const { data, isLoading } = useQuery({ queryKey: k('announcements'), queryFn: () => api.get<Announcement[]>('/announcements') });
  const del = useMutation({ mutationFn: (id: string) => api.del(`/announcements/${id}`), onSuccess: () => { qc.invalidateQueries({ queryKey: k('announcements') }); toast('success', 'Annonce supprimée'); }, onError: (e) => toast('error', (e as Error).message) });
  const pin = useMutation({ mutationFn: (a: Announcement) => api.patch(`/announcements/${a.id}`, { pinned: !a.pinned }), onSuccess: () => qc.invalidateQueries({ queryKey: k('announcements') }) });
  const target = (a: Announcement) => a.targetType === 'ALL' ? 'Tout l’établissement' : a.targetType === 'LEVEL' ? `Niveau ${a.targetValue}` : `Classe ${classes.data?.find((c) => c.id === a.targetValue)?.name ?? ''}`;
  return (
    <>
      <PageHeader title="Annonces" subtitle="Informations diffusées aux familles" actions={<button className="btn-primary" onClick={() => setCreating(true)}><Plus className="size-4" />Nouvelle annonce</button>} />
      {isLoading ? <Spinner /> : !data?.length ? <Card><Empty icon={<Megaphone className="size-8 text-slate-300" />}>Aucune annonce publiée.</Empty></Card> : (
        <div className="space-y-3">
          {data.map((a) => (
            <article key={a.id} className={`card p-5 ${a.pinned ? 'border-amber-300' : ''}`}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    {a.pinned && <Badge tone="amber"><Pin className="mr-1 size-3" />Épinglée</Badge>}
                    <Badge tone="blue">{target(a)}</Badge>
                    <span className="text-xs text-slate-500">{fmtDateTime(a.publishedAt)} · {a.authorName ?? 'Administration'} · lue par {a.readCount ?? 0} parent(s)</span>
                  </div>
                  <h3 className="mt-2 text-lg font-semibold">{a.title}</h3>
                </div>
                {(isAdmin(user)) && <div className="flex gap-1">
                  <button className="btn-ghost p-1.5" title="Épingler" onClick={() => pin.mutate(a)}><Pin className="size-4" /></button>
                  <button className="btn-ghost p-1.5 text-red-600" title="Supprimer" onClick={() => confirm('Supprimer cette annonce ?') && del.mutate(a.id)}><Trash2 className="size-4" /></button>
                </div>}
              </div>
              <p className="mt-2 whitespace-pre-line text-sm text-slate-700">{a.body}</p>
            </article>
          ))}
        </div>
      )}
      {creating && <AnnouncementForm onClose={() => setCreating(false)} />}
    </>
  );
}

function AnnouncementForm({ onClose }: { onClose: () => void }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const classes = useClasses();
  const teacher = user?.role === 'TEACHER';
  const [f, setF] = useState({ title: '', body: '', targetType: teacher ? 'CLASS' : 'ALL', targetValue: '', pinned: false, sms: false });
  const levels = [...new Set(classes.data?.map((c) => c.level))];
  const m = useMutation({
    mutationFn: () => api.post<{ recipients: number }>('/announcements', { ...f, targetValue: f.targetType === 'ALL' ? null : f.targetValue }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: k('announcements') }); toast('success', `Annonce publiée — ${r.recipients} famille(s) notifiée(s)`); onClose(); },
  });
  return (
    <Modal open onClose={onClose} title="Nouvelle annonce" wide
      footer={<><button className="btn-secondary" onClick={onClose}>Annuler</button><button className="btn-primary" disabled={!f.title || !f.body || m.isPending || (f.targetType !== 'ALL' && !f.targetValue)} onClick={() => m.mutate()}><Send className="size-4" />Publier</button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><ErrorBox error={m.error} /></div>
        <Field label="Destinataires"><select className="input" value={f.targetType} onChange={(e) => setF({ ...f, targetType: e.target.value, targetValue: '' })}>
          {!teacher && <option value="ALL">Tout l’établissement</option>}{!teacher && <option value="LEVEL">Un niveau</option>}<option value="CLASS">Une classe</option></select></Field>
        {f.targetType === 'LEVEL' && <Field label="Niveau"><select className="input" value={f.targetValue} onChange={(e) => setF({ ...f, targetValue: e.target.value })}><option value="">—</option>{levels.map((l) => <option key={l}>{l}</option>)}</select></Field>}
        {f.targetType === 'CLASS' && <Field label="Classe"><select className="input" value={f.targetValue} onChange={(e) => setF({ ...f, targetValue: e.target.value })}><option value="">—</option>{classes.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}
        <Field label="Titre" className="sm:col-span-2"><input className="input" maxLength={150} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label="Message" className="sm:col-span-2"><textarea className="input h-40" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.pinned} onChange={(e) => setF({ ...f, pinned: e.target.checked })} />Épingler en haut</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.sms} onChange={(e) => setF({ ...f, sms: e.target.checked })} />Envoyer aussi par SMS (urgent)</label>
      </div>
    </Modal>
  );
}

// ─── Messagerie ─────────────────────────────────────────────────
export function MessagesPage() {
  const qc = useQueryClient();
  const [sel, setSel] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const { data, isLoading } = useQuery({ queryKey: k('conversations'), queryFn: () => api.get<Conversation[]>('/conversations'), refetchInterval: 30_000 });
  useEffect(() => { if (!sel && data?.length) setSel(data[0].id); }, [data, sel]);
  return (
    <>
      <PageHeader title="Messagerie" subtitle="Échanges avec les familles" actions={<button className="btn-primary" onClick={() => setCreating(true)}><Plus className="size-4" />Écrire à un parent</button>} />
      <div className="card grid h-[calc(100vh-14rem)] min-h-[480px] overflow-hidden md:grid-cols-[320px_1fr]">
        <aside className="overflow-y-auto border-r border-slate-100">
          {isLoading ? <Spinner /> : !data?.length ? <Empty icon={<MessageSquare className="size-8 text-slate-300" />}>Aucune conversation</Empty> : data.map((c) => (
            <button key={c.id} onClick={() => { setSel(c.id); qc.invalidateQueries({ queryKey: ['conv-unread'] }); }} className={`block w-full border-b border-slate-100 px-4 py-3 text-left hover:bg-slate-50 ${sel === c.id ? 'bg-brand-50' : ''}`}>
              <div className="flex items-center justify-between gap-2"><span className="truncate text-sm font-medium">{c.parentName}</span>{c.unread > 0 && <span className="rounded-full bg-brand-600 px-1.5 text-[11px] text-white">{c.unread}</span>}</div>
              <div className="truncate text-xs text-slate-500">{c.subject} · {c.studentName}</div>
              <div className="mt-0.5 truncate text-xs text-slate-500">{c.lastMessage}</div>
            </button>
          ))}
        </aside>
        {sel ? <Thread id={sel} /> : <div className="hidden md:block" />}
      </div>
      {creating && <NewConversation onClose={() => setCreating(false)} onCreated={(id) => { setSel(id); setCreating(false); }} />}
    </>
  );
}

function Thread({ id }: { id: string }) {
  const qc = useQueryClient();
  const [body, setBody] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const { data } = useQuery({ queryKey: k('thread', id), queryFn: () => api.get<{ conversation: { subject: string }; messages: Message[] }>(`/conversations/${id}/messages`), refetchInterval: 15_000 });
  const send = useMutation({
    mutationFn: () => api.post(`/conversations/${id}/messages`, { body }),
    onSuccess: () => { setBody(''); qc.invalidateQueries({ queryKey: k('thread', id) }); qc.invalidateQueries({ queryKey: k('conversations') }); },
  });
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth' }); qc.invalidateQueries({ queryKey: k('conversations') }); }, [data?.messages.length, qc]);
  return (
    <section className="flex min-h-0 flex-col">
      <header className="border-b border-slate-100 px-5 py-3 font-medium">{data?.conversation.subject}</header>
      <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50 p-5">
        {data?.messages.map((m) => (
          <div key={m.id} className={`flex ${m.mine ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[75%] rounded-2xl px-4 py-2 text-sm shadow-sm ${m.mine ? 'rounded-br-sm bg-brand-600 text-white' : 'rounded-bl-sm bg-white'}`}>
              {!m.mine && <div className="mb-0.5 text-xs font-medium text-brand-700">{m.senderName}</div>}
              <div className="whitespace-pre-line">{m.body}</div>
              <div className={`mt-1 text-right text-[10px] ${m.mine ? 'text-white/90' : 'text-slate-500'}`}>{fmtDateTime(m.createdAt)}</div>
            </div>
          </div>
        ))}
        <div ref={end} />
      </div>
      <form className="flex gap-2 border-t border-slate-100 p-3" onSubmit={(e) => { e.preventDefault(); if (body.trim()) send.mutate(); }}>
        <input aria-label="Votre message" className="input" placeholder="Votre message…" value={body} onChange={(e) => setBody(e.target.value)} />
        <button className="btn-primary" aria-label="Envoyer le message" disabled={!body.trim() || send.isPending}><Send className="size-4" /></button>
      </form>
    </section>
  );
}

function NewConversation({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const qc = useQueryClient();
  const classes = useClasses();
  const [classId, setClassId] = useState('');
  const [studentId, setStudentId] = useState('');
  const [parentId, setParentId] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const roster = useQuery({ queryKey: k('class', classId), queryFn: () => api.get<{ students: Student[] }>(`/classes/${classId}`), enabled: !!classId });
  const st = useQuery({ queryKey: k('student', studentId), queryFn: () => api.get<{ guardians: { isActive: boolean; relationship: string; parent: { id: string; firstName: string; lastName: string } }[] }>(`/students/${studentId}`), enabled: !!studentId });
  const m = useMutation({
    mutationFn: () => api.post<{ id: string }>('/conversations', { studentId, parentId, subject, body }),
    onSuccess: (c) => { qc.invalidateQueries({ queryKey: k('conversations') }); onCreated(c.id); },
  });
  return (
    <Modal open onClose={onClose} title="Écrire à un parent"
      footer={<><button className="btn-secondary" onClick={onClose}>Annuler</button><button className="btn-primary" disabled={!parentId || !subject || !body || m.isPending} onClick={() => m.mutate()}><Send className="size-4" />Envoyer</button></>}>
      <div className="space-y-3">
        <ErrorBox error={m.error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Classe"><select className="input" value={classId} onChange={(e) => { setClassId(e.target.value); setStudentId(''); setParentId(''); }}><option value="">—</option>{classes.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Field label="Élève"><select className="input" value={studentId} onChange={(e) => { setStudentId(e.target.value); setParentId(''); }}><option value="">—</option>{roster.data?.students.map((s) => <option key={s.id} value={s.id}>{s.lastName} {s.firstName}</option>)}</select></Field>
        </div>
        <Field label="Parent"><select className="input" value={parentId} onChange={(e) => setParentId(e.target.value)}><option value="">—</option>{st.data?.guardians.filter((g) => g.isActive).map((g) => <option key={g.parent.id} value={g.parent.id}>{g.parent.firstName} {g.parent.lastName}</option>)}</select></Field>
        <Field label="Objet"><input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
        <Field label="Message"><textarea className="input h-32" value={body} onChange={(e) => setBody(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}
