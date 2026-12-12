import { useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BarChart3, BookOpen, Building2, CalendarCheck, ClipboardList, CreditCard, GraduationCap, LayoutDashboard, LogOut, Megaphone,
  Menu, MessageSquare, School, ScrollText, Settings, UserCog, Users, X, NotebookPen, RefreshCw, ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../lib/auth';
import { activeSchoolId, api, setActiveSchool } from '../lib/api';
import { useSchool } from '../lib/hooks';
import { ROLE_LABEL } from '../lib/format';
import type { School as SchoolT } from '../lib/types';

type Item = { to: string; label: string; icon: ReactNode; roles?: string[]; module?: string };
const ADM = ['SUPER_ADMIN', 'SCHOOL_ADMIN'];
const NAV: { section: string; items: Item[] }[] = [
  { section: 'Pilotage', items: [
    { to: '/', label: 'Tableau de bord', icon: <LayoutDashboard className="size-4" /> },
    { to: '/etablissements', label: 'Établissements', icon: <Building2 className="size-4" />, roles: ['SUPER_ADMIN'] },
  ] },
  { section: 'Scolarité', items: [
    { to: '/eleves', label: 'Élèves', icon: <GraduationCap className="size-4" /> },
    { to: '/classes', label: 'Classes', icon: <School className="size-4" /> },
    { to: '/parents', label: 'Parents', icon: <Users className="size-4" />, roles: ADM },
    { to: '/personnel', label: 'Personnel', icon: <UserCog className="size-4" />, roles: ADM },
  ] },
  { section: 'Pédagogie', items: [
    { to: '/notes', label: 'Notes & évaluations', icon: <NotebookPen className="size-4" />, module: 'grades' },
    { to: '/resultats', label: 'Résultats & bulletins', icon: <BarChart3 className="size-4" />, module: 'grades' },
    { to: '/devoirs', label: 'Devoirs & ressources', icon: <BookOpen className="size-4" />, module: 'homework' },
  ] },
  { section: 'Vie scolaire', items: [
    { to: '/appel', label: 'Absences & retards', icon: <CalendarCheck className="size-4" />, module: 'attendance' },
    { to: '/annonces', label: 'Annonces', icon: <Megaphone className="size-4" />, module: 'announcements' },
    { to: '/messages', label: 'Messagerie', icon: <MessageSquare className="size-4" />, module: 'messaging' },
  ] },
  { section: 'Gestion', items: [
    { to: '/frais', label: 'Frais de scolarité', icon: <CreditCard className="size-4" />, roles: ADM, module: 'fees' },
    { to: '/audit', label: 'Journal d’audit', icon: <ScrollText className="size-4" />, roles: ADM },
    { to: '/parametres', label: 'Paramètres', icon: <Settings className="size-4" />, roles: ADM },
    { to: '/synchronisation', label: 'Synchronisation', icon: <RefreshCw className="size-4" />, roles: ADM },
    { to: '/securite', label: 'Sécurité du compte', icon: <ShieldCheck className="size-4" /> },
  ] },
];

function SchoolPicker() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['schools'], queryFn: () => api.get<SchoolT[]>('/schools') });
  const cur = activeSchoolId();
  return (
    <select className="input mt-2 bg-white/10 text-white" value={cur ?? ''} onChange={(e) => { setActiveSchool(e.target.value || null); qc.clear(); }}>
      <option value="" className="text-slate-800">— Choisir un établissement —</option>
      {data?.map((s) => <option key={s.id} value={s.id} className="text-slate-800">{s.name}</option>)}
    </select>
  );
}

export function Layout() {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  const unread = useQuery({ queryKey: ['conv-unread'], queryFn: () => api.get<{ unread: number }[]>('/conversations'), refetchInterval: 60_000, enabled: !!activeSchoolId() || user?.role !== 'SUPER_ADMIN' });
  const unreadCount = unread.data?.reduce((s, c) => s + c.unread, 0) ?? 0;
  const school = useSchool(!user?.mfaSetupRequired);
  const modules: Record<string, boolean> = school.data?.settings.modules ?? {};
  const admin = user?.role === 'SCHOOL_ADMIN' || user?.role === 'SUPER_ADMIN';
  const sync = useQuery({ queryKey: ['sync-status-mini', activeSchoolId()], queryFn: () => api.get<{ role: string; lastSuccessAt: string | null; lastError: string | null; pendingChanges: number }>('/sync-admin/status'),
    enabled: admin && !!activeSchoolId() && !user?.mfaSetupRequired, refetchInterval: 60_000 });
  const labels = { students: 'Élèves', classes: 'Classes', ...school.data?.settings.labels };
  if (!user) return null;

  const sidebar = (
    <aside className="flex h-full w-64 flex-col bg-brand-900 text-white">
      <div className="flex items-center gap-3 px-5 py-5">
        <img src="/logo.svg" alt="" className="size-9" />
        <div>
          <div className="text-lg font-semibold leading-tight">Kalanje</div>
          <div className="text-xs text-brand-100/70">Console {user.role === 'TEACHER' ? 'enseignant' : 'd’administration'}</div>
        </div>
      </div>
      <div className="px-5 pb-3 text-xs text-brand-100/80">
        {user.role === 'SUPER_ADMIN' ? <SchoolPicker /> : <div className="truncate rounded-lg bg-white/10 px-3 py-2 font-medium text-white">{user.school?.name}</div>}
      </div>
      <nav className="flex-1 overflow-y-auto px-3 pb-4">
        {NAV.map((g) => {
          const items = g.items.filter((i) => (!i.roles || i.roles.includes(user.role)) && (!i.module || modules[i.module] !== false));
          if (!items.length) return null;
          return (
            <div key={g.section} className="mt-3">
              <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-brand-100/50">{g.section}</div>
              {items.map((i) => ({ ...i, label: i.to === '/eleves' ? labels.students : i.to === '/classes' ? labels.classes : i.label })).map((i) => (
                <NavLink key={i.to} to={i.to} end={i.to === '/'} onClick={() => setOpen(false)}
                  className={({ isActive }) => `flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition ${isActive ? 'bg-white/15 font-medium text-white' : 'text-brand-100/85 hover:bg-white/10 hover:text-white'}`}>
                  {i.icon}<span className="flex-1">{i.label}</span>
                  {i.to === '/messages' && unreadCount > 0 && <span className="rounded-full bg-accent px-1.5 text-[11px] font-semibold text-brand-900">{unreadCount}</span>}
                </NavLink>
              ))}
            </div>
          );
        })}
      </nav>
      {sync.data?.role === 'edge' && (
        <NavLink to="/synchronisation" className="mx-3 mb-2 flex items-center gap-2 rounded-lg bg-white/10 px-3 py-2 text-xs text-brand-100 hover:bg-white/15">
          <span className={`size-2 rounded-full ${sync.data.lastError ? 'bg-amber-400' : 'bg-emerald-400'}`} />
          <span className="flex-1">{sync.data.lastError ? 'Hors connexion' : 'Synchronisé'}{sync.data.pendingChanges ? ` · ${sync.data.pendingChanges} en attente` : ''}</span>
        </NavLink>
      )}
      <div className="border-t border-white/10 p-4">
        <div className="text-sm font-medium">{user.firstName} {user.lastName}</div>
        <div className="text-xs text-brand-100/70">{ROLE_LABEL[user.role]}</div>
        <button className="mt-3 flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-brand-100/85 hover:bg-white/10" onClick={() => { logout(); nav('/connexion'); }}>
          <LogOut className="size-4" />Se déconnecter
        </button>
      </div>
    </aside>
  );

  return (
    <div className="flex h-full">
      <div className="hidden lg:block">{sidebar}</div>
      {open && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          {sidebar}
          <button className="flex-1 bg-slate-900/40" onClick={() => setOpen(false)} aria-label="Fermer le menu"><X className="ml-auto mr-4 mt-4 size-6 text-white" /></button>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-3 lg:hidden">
          <button className="btn-ghost p-1.5" onClick={() => setOpen(true)} aria-label="Menu"><Menu className="size-5" /></button>
          <span className="font-semibold">Kalanje</span>
        </header>
        <main className="flex-1 overflow-y-auto">
          <div className="mx-auto max-w-7xl p-4 sm:p-6 lg:p-8">
            {user.role === 'SUPER_ADMIN' && !activeSchoolId() && loc.pathname !== '/etablissements'
              ? <div className="card flex items-center gap-3 p-6 text-sm text-slate-600"><ClipboardList className="size-5 text-brand-600" />Choisissez un établissement dans le menu de gauche pour accéder à ses données, ou gérez les <NavLink className="font-medium text-brand-600 underline" to="/etablissements">établissements</NavLink>.</div>
              : <Outlet />}
          </div>
        </main>
      </div>
    </div>
  );
}
