import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Bell, BookOpen, CalendarX, ChevronRight, CreditCard, KeyRound, LogIn, LogOut, Megaphone, MessageSquare, NotebookPen, Pin, Plus, Send } from 'lucide-react';
import { api, cachedGet, getSession, setSession } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useChildren } from '../lib/children';
import { fmtDate, fmtDateTime, REL_LABEL } from '../lib/format';
import type { Announcement, Contact, Conversation, Message, Notification } from '../lib/types';
import { ChildAvatar } from '../components/Layout';
import { Empty, ErrorBox, Field, Modal, Spinner, useToast } from '../components/ui';
import { BogolanPattern } from '../components/Pattern';
import { BrandMark, useBrand } from '../lib/brand';
import { Messengers } from '../components/Messengers';

// ─── Connexion ──────────────────────────────────────────────────
/** Sous-domaine de l'établissement (ex. lycee-excellence.kalanje.com) : la page de connexion prend sa marque. */
const SLUG = (() => { const p = location.hostname.split('.'); return p.length > 2 && !['www', 'app', 'parents'].includes(p[0]) ? p[0] : null; })();
export function LoginPage() {
  const { login, verifyMfa } = useAuth();
  const nav = useNavigate();
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const theme = useBrand();
  const brand = useQuery({ queryKey: ['brand', SLUG], queryFn: () => api.get<{ name: string; motto: string | null; city: string | null }>(`/public/schools/${SLUG}`), enabled: !!SLUG && !theme.school, retry: false });
  const [mode, setMode] = useState<'login' | 'forgot' | 'reset'>('login');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      if (mfaToken) { await verifyMfa(mfaToken, code); nav('/'); }
      else if (mode === 'login') { const r = await login(identifier, password); if ('mfaToken' in r) setMfaToken(r.mfaToken); else nav('/'); }
      else if (mode === 'forgot') { await api.post('/auth/forgot-password', { identifier }); setInfo('Si ce numéro est enregistré, vous allez recevoir un code par SMS.'); setMode('reset'); }
      else { await api.post('/auth/reset-password', { identifier, code, newPassword: password }); setInfo('Mot de passe modifié, connectez-vous.'); setMode('login'); setPassword(''); }
    } catch (err) { setError(err); } finally { setBusy(false); }
  };
  const bg = theme.assets.loginBackground;
  const name = theme.login.showSchoolName && theme.school ? theme.school.name : theme.identity.productName;
  return (
    <div className="relative flex min-h-full flex-col bg-sidebar">
      {bg ? <><img src={bg} alt="" className="absolute inset-0 h-full w-full object-cover" /><div className="absolute inset-0 bg-gradient-to-b from-brand-950/70 via-brand-900/60 to-brand-950/80" /></> : <BogolanPattern />}
      <div className="relative flex flex-1 flex-col items-center justify-center px-5 py-10 text-center text-sidebar-fg">
        <div className="rounded-2xl bg-white/10 p-3 ring-1 ring-white/15"><BrandMark className="size-14" onDark={!!bg || theme.sidebar.foreground === '#ffffff'} /></div>
        <h1 className="mt-4 text-3xl font-semibold font-heading" style={bg ? { color: '#fff' } : undefined}>{name}</h1>
        {theme.school && theme.login.showSchoolName && <p className="mt-1 text-sm opacity-80" style={bg ? { color: '#fff' } : undefined}>{theme.identity.productName}</p>}
        {!theme.school && brand.data ? <p className="mt-2 rounded-full bg-white/10 px-4 py-1 text-sm font-medium">{brand.data.name}</p> : null}
        <p className="mt-2 max-w-xs text-sm opacity-80" style={bg ? { color: '#fff' } : undefined}>{theme.school?.motto && theme.login.showSchoolName ? theme.school.motto : theme.login.welcomeParent}</p>
      </div>
      <div className="relative rounded-t-3xl bg-surface px-6 pb-10 pt-8 shadow-lg sm:mx-auto sm:mb-16 sm:w-full sm:max-w-md sm:rounded-3xl">
        <h2 className="mb-1 text-xl font-semibold">{mode === 'login' ? 'Connexion' : 'Mot de passe oublié'}</h2>
        {mode === 'login' && <p className="mb-5 text-sm text-slate-500">Parents : votre numéro de téléphone. Élèves : l’identifiant remis par l’établissement.</p>}
        <form onSubmit={submit} className="space-y-4">
          {info && <div className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{info}</div>}
          <ErrorBox error={error} />
          <Field label="Téléphone, e-mail ou identifiant élève"><input className="input py-3 text-base" autoCapitalize="none" autoComplete="username" placeholder="+223 76 00 00 00 ou prenom.nom" value={identifier} onChange={(e) => setIdentifier(e.target.value)} required /></Field>
          {mfaToken && <Field label="Code de votre application d’authentification"><input className="input py-3 text-center font-mono text-xl tracking-[0.5em]" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} required /></Field>}
          {mode === 'reset' && <Field label="Code reçu par SMS"><input className="input py-3 text-center font-mono text-xl tracking-[0.5em]" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} required /></Field>}
          {mode !== 'forgot' && <Field label={mode === 'reset' ? 'Nouveau mot de passe (10 caractères min., lettres et chiffres)' : 'Mot de passe'}><input className="input py-3 text-base" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>}
          <button className="btn-primary w-full py-3 text-base" disabled={busy}>{mode === 'login' ? <><LogIn className="size-5" />Se connecter</> : mode === 'forgot' ? 'Recevoir un code' : 'Valider'}</button>
          <button type="button" className="w-full text-center text-sm text-brand-600" onClick={() => { setMode(mode === 'login' ? 'forgot' : 'login'); setError(null); setInfo(''); }}>{mode === 'login' ? 'Mot de passe oublié ?' : 'Retour'}</button>
        </form>
        <p className="mt-6 text-center text-xs text-slate-500">Vos identifiants vous sont remis par l’établissement.</p>
        {(theme.identity.supportPhone || theme.identity.privacyUrl || (theme.identity.showPoweredBy && theme.identity.productName !== 'Kalanjɛ')) && (
          <div className="mt-3 flex flex-wrap justify-center gap-x-3 gap-y-1 text-xs text-slate-500">
            {theme.identity.supportPhone && <a href={`tel:${theme.identity.supportPhone.replace(/\s/g, '')}`} className="hover:underline">Assistance : {theme.identity.supportPhone}</a>}
            {theme.identity.privacyUrl && <a href={theme.identity.privacyUrl} target="_blank" rel="noreferrer" className="hover:underline">Confidentialité</a>}
            {theme.identity.showPoweredBy && theme.identity.productName !== 'Kalanjɛ' && <span>Propulsé par Kalanjɛ</span>}
          </div>
        )}
      </div>
    </div>
  );
}

export function ChangePasswordPage({ forced }: { forced?: boolean }) {
  const { refreshUser, logout } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setError(null);
    if (next !== confirm) return setError(new Error('Les deux mots de passe ne correspondent pas'));
    try {
      const r = await api.post<{ accessToken: string; refreshToken: string }>('/auth/change-password', { currentPassword: cur, newPassword: next });
      const s = getSession(); if (s) setSession({ ...s, ...r });
      await refreshUser();
      toast('success', 'Mot de passe modifié');
      nav('/');
    } catch (err) { setError(err); }
  };
  return (
    <div className={forced ? 'flex min-h-full items-center justify-center p-5' : ''}>
      <form onSubmit={submit} className="card w-full max-w-md space-y-4 p-6">
        <h1 className="flex items-center gap-2 text-lg font-semibold"><KeyRound className="size-5 text-brand-600" />{forced ? 'Bienvenue ! Choisissez votre mot de passe' : 'Changer de mot de passe'}</h1>
        {forced && <p className="text-sm text-slate-600">Le mot de passe reçu de l’école est provisoire. Choisissez-en un nouveau, facile à retenir pour vous.</p>}
        <ErrorBox error={error} />
        <Field label={forced ? 'Mot de passe provisoire' : 'Mot de passe actuel'}><input className="input py-2.5" type="password" value={cur} onChange={(e) => setCur(e.target.value)} required /></Field>
        <Field label="Nouveau mot de passe (10 caractères min., lettres et chiffres)"><input className="input py-2.5" type="password" minLength={10} value={next} onChange={(e) => setNext(e.target.value)} required /></Field>
        <Field label="Confirmez"><input className="input py-2.5" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required /></Field>
        <button className="btn-primary w-full py-2.5">Enregistrer</button>
        {forced && <button type="button" className="w-full text-sm text-slate-500" onClick={logout}>Se déconnecter</button>}
      </form>
    </div>
  );
}

// ─── Mon compte / menu ──────────────────────────────────────────
export function ProfilePage() {
  const { user, logout } = useAuth();
  const { children } = useChildren();
  const toast = useToast();
  const nav = useNavigate();
  const [prefs, setPrefs] = useState(() => user?.notifyPrefs ?? { push: true, sms: true, email: true });
  const save = useMutation({ mutationFn: (p: typeof prefs) => api.patch('/auth/me/preferences', { notifyPrefs: p }), onSuccess: () => toast('success', 'Préférences enregistrées') });
  const toggle = (k: keyof typeof prefs) => { const p = { ...prefs, [k]: !prefs[k] }; setPrefs(p); save.mutate(p); };
  const links = [
    { to: '/notes', icon: NotebookPen, label: 'Résultats et bulletins' }, { to: '/devoirs', icon: BookOpen, label: 'Devoirs, exercices et corrigés' },
    { to: '/absences', icon: CalendarX, label: 'Absences et retards' }, { to: '/frais', icon: CreditCard, label: 'Frais de scolarité' },
    { to: '/annonces', icon: Megaphone, label: 'Annonces' }, { to: '/messages', icon: MessageSquare, label: 'Messagerie' }, { to: '/notifications', icon: Bell, label: 'Notifications' },
  ];
  return (
    <div className="space-y-5">
      <div className="card p-5">
        <div className="text-lg font-semibold">{user?.firstName} {user?.lastName}</div>
        <div className="text-sm text-slate-500">{user?.phone} {user?.email && `· ${user.email}`}</div>
        <div className="mt-4 space-y-2">
          {children.map((c, i) => (
            <div key={c.id} className="flex items-center gap-3 rounded-lg bg-slate-50 p-2.5">
              <ChildAvatar child={c} index={i} />
              <div className="min-w-0 flex-1 text-sm"><div className="font-medium">{c.firstName} {c.lastName} <span className="font-normal text-slate-500">· {REL_LABEL[c.relationship]}</span></div><div className="truncate text-xs text-slate-500">{c.className} · {c.school.name}</div></div>
            </div>
          ))}
        </div>
      </div>
      <nav className="card divide-y divide-slate-100 md:hidden">
        {links.map((l) => <Link key={l.to} to={l.to} className="flex items-center gap-3 px-4 py-3 text-sm"><l.icon className="size-4 text-brand-600" /><span className="flex-1">{l.label}</span><ChevronRight className="size-4 text-slate-300" /></Link>)}
      </nav>
      <div className="card p-5">
        <h2 className="mb-3 font-semibold">Recevoir les alertes</h2>
        {([['push', 'Notifications sur le téléphone (application)'], ['sms', 'SMS pour les absences, notes et urgences'], ['email', 'E-mail']] as const).map(([k, l]) => (
          <label key={k} className="flex items-center justify-between py-2 text-sm">{l}
            <button type="button" role="switch" aria-checked={prefs[k]} aria-label={l} onClick={() => toggle(k)} className={`relative h-6 w-11 rounded-full transition ${prefs[k] ? 'bg-brand-600' : 'bg-slate-300'}`}><span className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition ${prefs[k] ? 'left-[22px]' : 'left-0.5'}`} /></button>
          </label>
        ))}
      </div>
      <Messengers />
      <ChangePasswordPage />
      <button className="btn-secondary w-full text-red-600" onClick={() => { logout(); nav('/connexion'); }}><LogOut className="size-4" />Se déconnecter</button>
    </div>
  );
}

// ─── Annonces ───────────────────────────────────────────────────
export function AnnouncementsPage() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['announcements'], queryFn: () => cachedGet<Announcement[]>('/announcements') });
  const read = useMutation({ mutationFn: (id: string) => api.post(`/announcements/${id}/read`), onSuccess: () => { qc.invalidateQueries({ queryKey: ['dashboard'] }); } });
  useEffect(() => { data?.filter((a) => !a.isRead).forEach((a) => read.mutate(a.id)); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const { children } = useChildren();
  const schoolName = (id: string) => children.find((c) => c.school.id === id)?.school.name;
  return (
    <>
      <h1 className="mb-4 text-xl font-semibold">Annonces</h1>
      {isLoading ? <Spinner /> : !data?.length ? <div className="card"><Empty>Aucune annonce.</Empty></div> : (
        <div className="space-y-3">
          {data.map((a) => (
            <article key={a.id} className={`card p-5 ${a.pinned ? 'border-amber-300 bg-amber-50/30' : ''}`}>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                {a.pinned && <span className="flex items-center gap-1 font-medium text-amber-700"><Pin className="size-3" />Épinglée</span>}
                {!a.isRead && <span className="rounded-full bg-brand-600 px-2 text-[10px] font-semibold text-white">NOUVEAU</span>}
                <span>{schoolName(a.schoolId)}</span><span>· {fmtDate(a.publishedAt, { day: 'numeric', month: 'long', year: 'numeric' })}</span>
              </div>
              <h2 className="mt-1.5 text-lg font-semibold">{a.title}</h2>
              <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-slate-700">{a.body}</p>
            </article>
          ))}
        </div>
      )}
    </>
  );
}

// ─── Notifications ──────────────────────────────────────────────
const NOTIF_ICON: Record<string, string> = { GRADE: '📝', HOMEWORK: '📚', RESOURCE: '📄', ATTENDANCE: '⏰', ANNOUNCEMENT: '📢', MESSAGE: '💬', PAYMENT: '💳', SYSTEM: 'ℹ️' };
const NOTIF_LINK: Record<string, string> = { GRADE: '/notes', HOMEWORK: '/devoirs', RESOURCE: '/devoirs', ATTENDANCE: '/absences', ANNOUNCEMENT: '/annonces', MESSAGE: '/messages', PAYMENT: '/frais' };

export function NotificationsPage() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const { children, select } = useChildren();
  const { data, isLoading } = useQuery({ queryKey: ['notifications'], queryFn: () => api.get<{ unread: number; items: Notification[] }>('/notifications') });
  const readAll = useMutation({ mutationFn: () => api.post('/notifications/read-all'), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
  const open = async (n: Notification) => {
    if (!n.readAt) await api.post(`/notifications/${n.id}/read`).catch(() => undefined);
    qc.invalidateQueries({ queryKey: ['notifications'] });
    if (n.studentId) select(n.studentId);
    nav(NOTIF_LINK[n.type] ?? '/');
  };
  return (
    <>
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-xl font-semibold">Notifications</h1>
        {!!data?.unread && <button className="text-sm font-medium text-brand-600" onClick={() => readAll.mutate()}>Tout marquer comme lu</button>}
      </div>
      {isLoading ? <Spinner /> : !data?.items.length ? <div className="card"><Empty icon={<Bell className="size-8 text-slate-300" />}>Aucune notification.</Empty></div> : (
        <ul className="card divide-y divide-slate-100 overflow-hidden">
          {data.items.map((n) => {
            const child = children.find((c) => c.id === n.studentId);
            return (
              <li key={n.id}>
                <button onClick={() => open(n)} className={`flex w-full gap-3 px-4 py-3 text-left hover:bg-slate-50 ${!n.readAt ? 'bg-brand-50/60' : ''}`}>
                  <span className="text-xl">{NOTIF_ICON[n.type] ?? '🔔'}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2"><span className={`truncate text-sm ${!n.readAt ? 'font-semibold' : 'font-medium'}`}>{n.title}</span>{child && <span className="rounded bg-slate-100 px-1.5 text-[10px] text-slate-600">{child.firstName}</span>}</span>
                    <span className="block text-sm text-slate-600">{n.body}</span>
                    <span className="text-xs text-slate-500">{fmtDateTime(n.createdAt)}</span>
                  </span>
                  {!n.readAt && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-brand-600" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

// ─── Messagerie ─────────────────────────────────────────────────
export function MessagesPage() {
  const [sel, setSel] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const { data, isLoading } = useQuery({ queryKey: ['conversations'], queryFn: () => cachedGet<Conversation[]>('/conversations'), refetchInterval: 30_000 });
  if (sel) return <Thread id={sel} onBack={() => setSel(null)} />;
  return (
    <>
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-xl font-semibold">Messagerie</h1>
        <button className="btn-primary" onClick={() => setCreating(true)}><Plus className="size-4" />Nouveau message</button>
      </div>
      {isLoading ? <Spinner /> : !data?.length ? <div className="card"><Empty icon={<MessageSquare className="size-8 text-slate-300" />}>Écrivez aux enseignants ou à l’administration de l’école de vos enfants.</Empty></div> : (
        <ul className="card divide-y divide-slate-100 overflow-hidden">
          {data.map((c) => (
            <li key={c.id}>
              <button className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50" onClick={() => setSel(c.id)}>
                <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-brand-100 font-semibold text-brand-700">{c.staffName?.[0]}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex justify-between gap-2"><span className={`truncate text-sm ${c.unread ? 'font-semibold' : 'font-medium'}`}>{c.staffName}</span><span className="shrink-0 text-xs text-slate-500">{fmtDate(c.lastMessageAt, { day: 'numeric', month: 'short' })}</span></span>
                  <span className="block truncate text-xs text-slate-500">{c.subject} · {c.studentName}</span>
                  <span className="block truncate text-sm text-slate-600">{c.lastMessage}</span>
                </span>
                {c.unread > 0 && <span className="rounded-full bg-brand-600 px-2 text-xs text-white">{c.unread}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {creating && <NewMessage onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); setSel(id); }} />}
    </>
  );
}

function Thread({ id, onBack }: { id: string; onBack: () => void }) {
  const qc = useQueryClient();
  const [body, setBody] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const { data } = useQuery({ queryKey: ['thread', id], queryFn: () => api.get<{ conversation: { subject: string }; messages: Message[] }>(`/conversations/${id}/messages`), refetchInterval: 15_000 });
  const send = useMutation({ mutationFn: () => api.post(`/conversations/${id}/messages`, { body }), onSuccess: () => { setBody(''); qc.invalidateQueries({ queryKey: ['thread', id] }); } });
  useEffect(() => { end.current?.scrollIntoView(); qc.invalidateQueries({ queryKey: ['conversations'] }); }, [data?.messages.length, qc]);
  return (
    <div className="flex h-[calc(100vh-11rem)] flex-col md:h-[calc(100vh-8rem)]">
      <button onClick={onBack} className="mb-2 flex items-center gap-1 text-sm text-slate-500"><ArrowLeft className="size-4" />Conversations</button>
      <h1 className="mb-3 font-semibold">{data?.conversation.subject}</h1>
      <div className="card flex-1 space-y-3 overflow-y-auto bg-slate-50 p-4">
        {data?.messages.map((m) => (
          <div key={m.id} className={`flex ${m.mine ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[85%] rounded-2xl px-4 py-2 text-sm shadow-sm ${m.mine ? 'rounded-br-sm bg-brand-600 text-white' : 'rounded-bl-sm bg-white'}`}>
              {!m.mine && <div className="mb-0.5 text-xs font-medium text-brand-700">{m.senderName}</div>}
              <div className="whitespace-pre-line">{m.body}</div>
              <div className={`mt-1 text-right text-[10px] ${m.mine ? 'text-white/70' : 'text-slate-500'}`}>{fmtDateTime(m.createdAt)}</div>
            </div>
          </div>
        ))}
        <div ref={end} />
      </div>
      <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (body.trim()) send.mutate(); }}>
        <input aria-label="Votre message" className="input py-2.5" placeholder="Votre message…" value={body} onChange={(e) => setBody(e.target.value)} />
        <button className="btn-primary" disabled={!body.trim() || send.isPending} aria-label="Envoyer"><Send className="size-4" /></button>
      </form>
    </div>
  );
}

function NewMessage({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { children, current } = useChildren();
  const qc = useQueryClient();
  const [studentId, setStudentId] = useState(current?.id ?? '');
  const [staffId, setStaffId] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const contacts = useQuery({ queryKey: ['contacts', studentId], queryFn: () => api.get<Contact[]>(`/conversations/contacts?studentId=${studentId}`), enabled: !!studentId });
  const m = useMutation({ mutationFn: () => api.post<{ id: string }>('/conversations', { studentId, staffId, subject, body }), onSuccess: (c) => { qc.invalidateQueries({ queryKey: ['conversations'] }); onCreated(c.id); } });
  return (
    <Modal open onClose={onClose} title="Nouveau message"
      footer={<><button className="btn-secondary" onClick={onClose}>Annuler</button><button className="btn-primary" disabled={!staffId || !subject || !body || m.isPending} onClick={() => m.mutate()}><Send className="size-4" />Envoyer</button></>}>
      <div className="space-y-3">
        <ErrorBox error={m.error} />
        <Field label="Concernant"><select className="input" value={studentId} onChange={(e) => { setStudentId(e.target.value); setStaffId(''); }}>{children.map((c) => <option key={c.id} value={c.id}>{c.firstName} ({c.className})</option>)}</select></Field>
        <Field label="Destinataire"><select className="input" value={staffId} onChange={(e) => setStaffId(e.target.value)}><option value="">— Choisir —</option>{contacts.data?.map((c) => <option key={c.id} value={c.id}>{c.name} — {c.subjects.length ? c.subjects.join(', ') : c.role}</option>)}</select></Field>
        <Field label="Objet"><input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
        <Field label="Message"><textarea className="input h-32" value={body} onChange={(e) => setBody(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}
