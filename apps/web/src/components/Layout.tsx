import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bell, BookOpen, CalendarDays, Home, LogOut, Megaphone, MessageSquare, NotebookPen, User, WifiOff } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { useChildren } from '../lib/children';
import { api, fetchBlobUrl } from '../lib/api';
import type { Child } from '../lib/types';
import { BrandMark, useBrand } from '../lib/brand';

export const CHILD_COLORS = ['#047857', '#db2777', '#b7791f', '#2563eb', '#7c3aed', '#0891b2'];

export function ChildAvatar({ child, index, size = 'md' }: { child: Child; index: number; size?: 'sm' | 'md' | 'lg' }) {
  const photo = useQuery({ queryKey: ['photo', child.photoFileId], queryFn: () => fetchBlobUrl(`/files/${child.photoFileId}`), enabled: !!child.photoFileId, staleTime: Infinity });
  const cls = { sm: 'size-7 text-xs', md: 'size-9 text-sm', lg: 'size-14 text-lg' }[size];
  return photo.data
    ? <img src={photo.data} alt="" className={`${cls} rounded-full object-cover`} />
    : <span className={`${cls} inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white`} style={{ background: CHILD_COLORS[index % CHILD_COLORS.length] }}>{child.firstName[0]}</span>;
}

/** Bandeau permanent « Mes enfants » : bascule en un geste, sans se reconnecter. */
export function ChildSwitcher() {
  const { children, current, select } = useChildren();
  if (children.length <= 1) return null;
  return (
    <div className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-5xl gap-2 overflow-x-auto px-4 py-2.5">
        {children.map((c, i) => {
          const active = c.id === current?.id;
          return (
            <button key={c.id} onClick={() => select(c.id)} aria-pressed={active}
              className={`flex shrink-0 items-center gap-2 rounded-full border py-1 pl-1 pr-3.5 text-sm transition ${active ? 'border-transparent text-white shadow' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}
              style={active ? { background: CHILD_COLORS[i % CHILD_COLORS.length] } : undefined}>
              <ChildAvatar child={c} index={i} size="sm" />
              <span className="font-medium">{c.firstName}</span>
              <span className={`text-xs ${active ? 'text-white/90' : 'text-slate-500'}`}>{c.className}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

const TABS = [
  { to: '/', label: 'Accueil', icon: Home, end: true },
  { to: '/notes', label: 'Notes', icon: NotebookPen, module: 'grades' },
  { to: '/devoirs', label: 'Devoirs', icon: BookOpen, module: 'homework' },
  { to: '/emploi-du-temps', label: 'Emploi du temps', short: 'Horaires', icon: CalendarDays, module: 'timetable' },
  { to: '/messages', label: 'Messages', icon: MessageSquare, module: 'messaging' },
];

export function Layout() {
  const { user, logout } = useAuth();
  const { current } = useChildren();
  const brand = useBrand();
  const tabs = TABS.filter((t) => !('module' in t) || current?.school.modules?.[t.module as string] !== false);
  const nav = useNavigate();
  const loc = useLocation();
  const [offline, setOffline] = useState(!navigator.onLine);
  const notif = useQuery({ queryKey: ['notifications'], queryFn: () => api.get<{ unread: number }>('/notifications'), refetchInterval: 60_000 });
  const convs = useQuery({ queryKey: ['conversations'], queryFn: () => api.get<{ unread: number }[]>('/conversations'), refetchInterval: 60_000 });
  const unreadMsg = convs.data?.reduce((s, c) => s + c.unread, 0) ?? 0;
  useEffect(() => {
    const on = () => setOffline(false), off = () => setOffline(true);
    window.addEventListener('online', on); window.addEventListener('offline', off); window.addEventListener('kalanje:offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); window.removeEventListener('kalanje:offline', off); };
  }, []);
  useEffect(() => { window.scrollTo(0, 0); }, [loc.pathname]);
  const showSwitcher = !['/messages', '/notifications', '/profil', '/annonces'].some((p) => loc.pathname.startsWith(p)) && loc.pathname !== '/';

  return (
    <div className="flex min-h-full flex-col pb-20 md:pb-0">
      <a href="#contenu" className="sr-only z-[70] rounded-lg bg-white px-4 py-2 font-medium text-brand-800 shadow focus:not-sr-only focus:fixed focus:left-3 focus:top-3">Aller au contenu</a>
      <header className="sticky top-0 z-30 bg-sidebar text-sidebar-fg shadow">
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-3">
          <NavLink to="/" className="flex min-w-0 items-center gap-2"><BrandMark onDark={brand.sidebar.foreground === '#ffffff'} /><span className="truncate text-lg font-semibold font-heading">{brand.identity.shortName}</span></NavLink>
          <nav className="ml-6 hidden gap-1 md:flex">
            {tabs.map((t) => (
              <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => `relative rounded-lg px-3 py-1.5 text-sm ${isActive ? 'bg-sidebar-active font-medium text-sidebar-active-fg' : 'text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-fg'}`}>
                {t.label}{t.to === '/messages' && unreadMsg > 0 && <span className="ml-1 rounded-full bg-accent px-1.5 text-[10px] font-bold text-on-accent">{unreadMsg}</span>}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-1">
            <NavLink to="/annonces" className="rounded-lg p-2 hover:bg-sidebar-hover" aria-label="Annonces"><Megaphone className="size-5" /></NavLink>
            <NavLink to="/notifications" className="relative rounded-lg p-2 hover:bg-sidebar-hover" aria-label="Notifications">
              <Bell className="size-5" />
              {!!notif.data?.unread && <span className="absolute right-1 top-1 flex size-4 items-center justify-center rounded-full bg-accent text-[10px] font-bold text-on-accent">{notif.data.unread > 9 ? '9+' : notif.data.unread}</span>}
            </NavLink>
            <NavLink to="/profil" className="rounded-lg p-2 hover:bg-sidebar-hover" aria-label="Mon compte"><User className="size-5" /></NavLink>
            <button className="hidden rounded-lg p-2 hover:bg-sidebar-hover md:block" onClick={() => { logout(); nav('/connexion'); }} aria-label="Se déconnecter" title="Se déconnecter"><LogOut className="size-5" /></button>
          </div>
        </div>
        {offline && <div className="flex items-center justify-center gap-2 bg-amber-500 px-3 py-1 text-xs font-medium text-amber-950"><WifiOff className="size-3.5" />Hors connexion — affichage des dernières données enregistrées</div>}
      </header>
      {showSwitcher && <ChildSwitcher />}
      <main id="contenu" tabIndex={-1} className="mx-auto w-full max-w-5xl flex-1 px-4 py-5 outline-none">
        <div className="mb-1 hidden text-xs text-slate-500 md:block">Bonjour {user?.firstName}</div>
        <Outlet />
      </main>
      <nav style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }} className="fixed inset-x-0 bottom-0 z-30 grid border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
        {tabs.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => `relative flex flex-col items-center gap-0.5 py-2 text-[11px] ${isActive ? 'font-semibold text-brand-700' : 'text-slate-500'}`}>
            <t.icon className="size-5" />{t.short ?? t.label}
            {t.to === '/messages' && unreadMsg > 0 && <span className="absolute right-[28%] top-1 size-2 rounded-full bg-red-500" />}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
