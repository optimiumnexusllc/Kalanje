import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BarChart3, BookOpen, Building2, CalendarCheck, ChevronDown, ClipboardList, CornerDownLeft, CreditCard, GraduationCap, LayoutDashboard, LogOut, Megaphone,
  Menu, MessageSquare, MessageSquareText, Palette, Wallet, Radio, School, ScrollText, Search, Settings, UserCog, Users, X, NotebookPen, RefreshCw, ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../lib/auth';
import { activeSchoolId, api, qs, setActiveSchool } from '../lib/api';
import { useSchool } from '../lib/hooks';
import { ROLE_LABEL } from '../lib/format';
import { BrandMark, useBrand } from '../lib/brand';
import type { School as SchoolT } from '../lib/types';

type Item = { to: string; label: string; icon: ReactNode; roles?: string[]; module?: string; keywords?: string };
const ADM = ['SUPER_ADMIN', 'SCHOOL_ADMIN'];
const NAV: { section: string; items: Item[] }[] = [
  { section: 'Pilotage', items: [
    { to: '/', label: 'Tableau de bord', icon: <LayoutDashboard className="size-4" />, keywords: 'accueil statistiques' },
    { to: '/etablissements', label: 'Établissements', icon: <Building2 className="size-4" />, roles: ['SUPER_ADMIN'], keywords: 'écoles lycées médersas centres' },
    { to: '/expediteurs-sms', label: 'Expéditeurs SMS', icon: <MessageSquareText className="size-4" />, roles: ['SUPER_ADMIN'], keywords: 'sender id opérateurs orange moov' },
  ] },
  { section: 'Scolarité', items: [
    { to: '/eleves', label: 'Élèves', icon: <GraduationCap className="size-4" />, keywords: 'apprenants inscription import' },
    { to: '/classes', label: 'Classes', icon: <School className="size-4" />, keywords: 'promotions emploi du temps' },
    { to: '/parents', label: 'Parents', icon: <Users className="size-4" />, roles: ADM, keywords: 'tuteurs familles' },
    { to: '/personnel', label: 'Personnel', icon: <UserCog className="size-4" />, roles: ADM, keywords: 'enseignants professeurs comptes' },
  ] },
  { section: 'Pédagogie', items: [
    { to: '/notes', label: 'Notes & évaluations', icon: <NotebookPen className="size-4" />, module: 'grades', keywords: 'devoirs compositions saisie' },
    { to: '/resultats', label: 'Résultats & bulletins', icon: <BarChart3 className="size-4" />, module: 'grades', keywords: 'moyennes rangs pdf' },
    { to: '/espace-eleve', label: 'Espace élève', icon: <GraduationCap className="size-4" />, module: 'studentSpace', keywords: 'cours en ligne exercices qcm quiz auto-évaluation apprenant étudiant comptes' },
    { to: '/devoirs', label: 'Devoirs & ressources', icon: <BookOpen className="size-4" />, module: 'homework', keywords: 'cahier de textes cours' },
  ] },
  { section: 'Vie scolaire', items: [
    { to: '/appel', label: 'Absences & retards', icon: <CalendarCheck className="size-4" />, module: 'attendance', keywords: 'appel présence justificatifs' },
    { to: '/canaux', label: 'Canaux de communication', icon: <Radio className="size-4" />, roles: ADM, keywords: 'sms modem gsm whatsapp telegram signal coupure internet' },
    { to: '/annonces', label: 'Annonces', icon: <Megaphone className="size-4" />, module: 'announcements', keywords: 'communiqués sms' },
    { to: '/messages', label: 'Messagerie', icon: <MessageSquare className="size-4" />, module: 'messaging', keywords: 'conversations' },
  ] },
  { section: 'Gestion', items: [
    { to: '/frais', label: 'Frais de scolarité', icon: <CreditCard className="size-4" />, roles: ADM, module: 'fees', keywords: 'paiements reçus mobile money' },
    { to: '/paiement-en-ligne', label: 'Paiement en ligne', icon: <Wallet className="size-4" />, roles: ADM, module: 'onlinePayments', keywords: 'orange money moov wave sama cinetpay paydunya carte passerelle' },
    { to: '/personnalisation', label: 'Personnalisation', icon: <Palette className="size-4" />, roles: ADM, keywords: 'marque blanche logo couleurs thème domaine' },
    { to: '/parametres', label: 'Paramètres', icon: <Settings className="size-4" />, roles: ADM, keywords: 'modules barème périodes' },
    { to: '/audit', label: 'Journal d’audit', icon: <ScrollText className="size-4" />, roles: ADM, keywords: 'traçabilité historique' },
    { to: '/synchronisation', label: 'Synchronisation', icon: <RefreshCw className="size-4" />, roles: ADM, keywords: 'hors connexion instance locale' },
    { to: '/securite', label: 'Sécurité du compte', icon: <ShieldCheck className="size-4" />, keywords: 'mot de passe double authentification' },
  ] },
];

function useNavItems() {
  const { user } = useAuth();
  const school = useSchool(!user?.mfaSetupRequired);
  const modules: Record<string, boolean> = school.data?.settings.modules ?? {};
  const labels = { students: 'Élèves', classes: 'Classes', ...school.data?.settings.labels };
  return useMemo(() => NAV.map((g) => ({
    ...g,
    items: g.items.filter((i) => user && (!i.roles || i.roles.includes(user.role)) && (!i.module || modules[i.module] !== false))
      .map((i) => ({ ...i, label: i.to === '/eleves' ? labels.students : i.to === '/classes' ? labels.classes : i.label })),
  })).filter((g) => g.items.length), [user, modules, labels.students, labels.classes]);
}

function SchoolPicker() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['schools'], queryFn: () => api.get<SchoolT[]>('/schools') });
  const cur = activeSchoolId();
  return (
    <select className="w-full rounded-lg border-0 bg-sidebar-hover px-3 py-2 text-sm text-sidebar-fg outline-none focus:ring-2 focus:ring-accent" value={cur ?? ''} aria-label="Établissement"
      onChange={(e) => { setActiveSchool(e.target.value || null); qc.clear(); }}>
      <option value="" className="text-slate-800">— Vue plateforme —</option>
      {data?.map((s) => <option key={s.id} value={s.id} className="text-slate-800">{s.name}</option>)}
    </select>
  );
}

/** Palette de commandes (Ctrl+K) : navigation et recherche d'élèves au clavier. */
function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const nav = useNavigate();
  const groups = useNavItems();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const pages = groups.flatMap((g) => g.items.map((i) => ({ ...i, section: g.section })))
    .filter((i) => !q || norm(`${i.label} ${i.keywords ?? ''} ${i.section}`).includes(norm(q)));
  const students = useQuery({
    queryKey: ['palette-students', activeSchoolId(), q],
    queryFn: () => api.get<{ id: string; firstName: string; lastName: string; matricule: string; className: string | null }[]>(`/students${qs({ q })}`),
    enabled: open && q.trim().length >= 2 && !!activeSchoolId(), staleTime: 30_000,
  });
  const results = [
    ...pages.map((p) => ({ key: p.to, icon: p.icon, title: p.label, hint: p.section, go: p.to })),
    ...(students.data ?? []).slice(0, 6).map((s) => ({ key: s.id, icon: <GraduationCap className="size-4" />, title: `${s.lastName} ${s.firstName}`, hint: [s.matricule, s.className].filter(Boolean).join(' · '), go: `/eleves/${s.id}` })),
  ];
  useEffect(() => { if (open) { setQ(''); setSel(0); setTimeout(() => input.current?.focus(), 10); } }, [open]);
  useEffect(() => setSel(0), [q]);
  if (!open) return null;
  const run = (i: number) => { const r = results[i]; if (r) { nav(r.go); onClose(); } };
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/40 p-4 pt-[12vh] backdrop-blur-[2px]" onMouseDown={onClose} role="dialog" aria-modal aria-label="Recherche rapide">
      <div className="animate-in w-full max-w-xl overflow-hidden rounded-2xl bg-surface shadow-lg ring-1 ring-slate-900/10" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 border-b border-slate-100 px-4">
          <Search className="size-4 text-slate-500" />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Aller à une page, chercher un élève…" className="flex-1 bg-transparent py-3.5 text-sm outline-none"
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(s + 1, results.length - 1)); }
              if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
              if (e.key === 'Enter') run(sel);
              if (e.key === 'Escape') onClose();
            }} />
          <kbd className="rounded border border-slate-200 px-1.5 text-[11px] text-slate-500">Échap</kbd>
        </div>
        <ul className="max-h-[50vh] overflow-y-auto p-2" role="listbox">
          {results.map((r, i) => (
            <li key={r.key} role="option" aria-selected={i === sel}>
              <button className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm ${i === sel ? 'bg-brand-50 text-brand-800' : 'text-slate-700'}`} onMouseEnter={() => setSel(i)} onClick={() => run(i)}>
                <span className={i === sel ? 'text-brand-600' : 'text-slate-500'}>{r.icon}</span>
                <span className="flex-1 truncate">{r.title}</span>
                <span className="truncate text-xs text-slate-500">{r.hint}</span>
                {i === sel && <CornerDownLeft className="size-3.5 text-brand-500" />}
              </button>
            </li>
          ))}
          {!results.length && <li className="px-3 py-8 text-center text-sm text-slate-500">{students.isFetching ? 'Recherche…' : 'Aucun résultat'}</li>}
        </ul>
      </div>
    </div>
  );
}

export function Layout() {
  const { user, logout } = useAuth();
  const brand = useBrand();
  const nav = useNavigate();
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  const [palette, setPalette] = useState(false);
  const [menu, setMenu] = useState(false);
  const groups = useNavItems();
  const unread = useQuery({ queryKey: ['conv-unread'], queryFn: () => api.get<{ unread: number }[]>('/conversations'), refetchInterval: 60_000, enabled: !!activeSchoolId() || user?.role !== 'SUPER_ADMIN' });
  const unreadCount = unread.data?.reduce((s, c) => s + c.unread, 0) ?? 0;
  const admin = user?.role === 'SCHOOL_ADMIN' || user?.role === 'SUPER_ADMIN';
  const sync = useQuery({ queryKey: ['sync-status-mini', activeSchoolId()], queryFn: () => api.get<{ role: string; lastSuccessAt: string | null; lastError: string | null; pendingChanges: number }>('/sync-admin/status'),
    enabled: admin && !!activeSchoolId() && !user?.mfaSetupRequired, refetchInterval: 60_000 });
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((p) => !p); } };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  useEffect(() => setMenu(false), [loc.pathname]);
  if (!user) return null;
  const current = groups.flatMap((g) => g.items).find((i) => (i.to === '/' ? loc.pathname === '/' : loc.pathname.startsWith(i.to)));
  const initials = `${user.firstName[0] ?? ''}${user.lastName[0] ?? ''}`.toUpperCase();

  const sidebar = (
    <aside className="flex h-full w-64 flex-col border-r border-black/5 bg-sidebar text-sidebar-fg">
      <div className="flex items-center gap-3 px-5 pb-4 pt-5">
        <BrandMark onDark={brand.sidebar.foreground === '#ffffff'} />
        <div className="min-w-0">
          <div className="truncate text-lg font-semibold leading-tight font-heading">{brand.identity.productName}</div>
          <div className="truncate text-xs text-sidebar-muted">Console {user.role === 'TEACHER' ? 'enseignant' : 'd’administration'}</div>
        </div>
      </div>
      <div className="px-4 pb-2 text-xs">
        {user.role === 'SUPER_ADMIN' ? <SchoolPicker /> : <div className="truncate rounded-lg bg-sidebar-hover px-3 py-2 font-medium">{user.school?.name}</div>}
      </div>
      <nav className="flex-1 overflow-y-auto px-3 pb-4" aria-label="Navigation principale">
        {groups.map((g) => (
          <div key={g.section} className="mt-4">
            <div className="px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-sidebar-muted opacity-80">{g.section}</div>
            {g.items.map((i) => (
              <NavLink key={i.to} to={i.to} end={i.to === '/'} onClick={() => setOpen(false)}
                className={({ isActive }) => `group relative flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition ${isActive ? 'bg-sidebar-active font-medium text-sidebar-active-fg' : 'text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-fg'}`}>
                {({ isActive }) => (<>
                  {isActive && <span className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-accent" />}
                  {i.icon}<span className="flex-1">{i.label}</span>
                  {i.to === '/messages' && unreadCount > 0 && <span className="rounded-full bg-accent px-1.5 text-[11px] font-semibold text-on-accent">{unreadCount}</span>}
                </>)}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>
      {sync.data?.role === 'edge' && (
        <NavLink to="/synchronisation" className="mx-3 mb-2 flex items-center gap-2 rounded-lg bg-sidebar-hover px-3 py-2 text-xs">
          <span className={`size-2 rounded-full ${sync.data.lastError ? 'bg-amber-400' : 'bg-emerald-400'}`} />
          <span className="flex-1">{sync.data.lastError ? 'Hors connexion' : 'Synchronisé'}{sync.data.pendingChanges ? ` · ${sync.data.pendingChanges} en attente` : ''}</span>
        </NavLink>
      )}
      {brand.identity.showPoweredBy && brand.identity.productName !== 'Kalanjɛ' && (
        <div className="mx-4 border-t border-sidebar-hover px-1 py-3 text-[11px] text-sidebar-muted opacity-70">Propulsé par Kalanjɛ</div>
      )}
    </aside>
  );

  return (
    <div className="flex h-full">
      <a href="#contenu" className="sr-only z-[70] rounded-lg bg-white px-4 py-2 font-medium text-brand-800 shadow focus:not-sr-only focus:fixed focus:left-3 focus:top-3">Aller au contenu</a>
      <div className="hidden lg:block">{sidebar}</div>
      {open && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          {sidebar}
          <button className="flex-1 bg-slate-900/40" onClick={() => setOpen(false)} aria-label="Fermer le menu"><X className="ml-auto mr-4 mt-4 size-6 text-white" /></button>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-slate-200/80 bg-surface/90 px-4 py-2.5 backdrop-blur sm:px-6">
          <button className="btn-ghost p-1.5 lg:hidden" onClick={() => setOpen(true)} aria-label="Menu"><Menu className="size-5" /></button>
          <div className="hidden min-w-0 text-sm text-slate-500 sm:block">
            <span className="text-slate-500">{groups.find((g) => g.items.includes(current!))?.section ?? brand.identity.shortName}</span>
            {current && <><span className="mx-2 text-slate-300">/</span><span className="font-medium text-slate-800">{current.label}</span></>}
          </div>
          <button onClick={() => setPalette(true)} className="ml-auto flex w-full max-w-xs items-center gap-2 rounded-lg border border-slate-200 bg-app-bg px-3 py-1.5 text-sm text-slate-500 transition hover:border-slate-300 hover:text-slate-500">
            <Search className="size-4" /><span className="flex-1 text-left">Rechercher…</span><kbd className="hidden rounded border border-slate-200 bg-white px-1.5 text-[11px] sm:block">Ctrl K</kbd>
          </button>
          <div className="relative">
            <button className="flex items-center gap-2 rounded-lg p-1 pr-2 hover:bg-slate-100" onClick={() => setMenu((m) => !m)} aria-expanded={menu} aria-label="Mon compte">
              <span className="grid size-8 place-items-center rounded-full bg-brand-600 text-xs font-semibold text-on-brand">{initials}</span>
              <span className="hidden text-left leading-tight md:block"><span className="block text-sm font-medium text-slate-800">{user.firstName} {user.lastName}</span><span className="block text-[11px] text-slate-500">{ROLE_LABEL[user.role]}</span></span>
              <ChevronDown className="size-4 text-slate-500" />
            </button>
            {menu && (
              <div className="animate-in absolute right-0 mt-2 w-56 rounded-xl border border-slate-200 bg-surface p-1.5 shadow-lg">
                <NavLink to="/securite" className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"><ShieldCheck className="size-4 text-slate-500" />Sécurité du compte</NavLink>
                {admin && <NavLink to="/personnalisation" className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"><Palette className="size-4 text-slate-500" />Personnalisation</NavLink>}
                <button className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-red-600 hover:bg-red-50" onClick={() => { logout(); nav('/connexion'); }}><LogOut className="size-4" />Se déconnecter</button>
              </div>
            )}
          </div>
        </header>
        <main id="contenu" tabIndex={-1} className="flex-1 overflow-y-auto outline-none">
          <div key={loc.pathname} className="animate-page mx-auto max-w-7xl p-4 sm:p-6 lg:p-8">
            {user.role === 'SUPER_ADMIN' && !activeSchoolId() && !['/etablissements', '/personnalisation', '/securite', '/expediteurs-sms', '/canaux'].includes(loc.pathname)
              ? <div className="card flex items-center gap-3 p-6 text-sm text-slate-600"><ClipboardList className="size-5 text-brand-600" />Choisissez un établissement dans le menu de gauche pour accéder à ses données, ou gérez les <NavLink className="font-medium text-brand-600 underline" to="/etablissements">établissements</NavLink> et la <NavLink className="font-medium text-brand-600 underline" to="/personnalisation">marque de la plateforme</NavLink>.</div>
              : <Outlet />}
          </div>
        </main>
      </div>
      <CommandPalette open={palette} onClose={() => setPalette(false)} />
    </div>
  );
}
