import type { ReactNode } from 'react';
import { ShieldCheck, WifiOff } from 'lucide-react';
import type { Theme } from '../lib/theme';

/** Motif géométrique discret inspiré du bogolan (losanges, points, traits), teinté par la marque. */
export function BogolanPattern({ className = '', opacity = 0.12 }: { className?: string; opacity?: number }) {
  return (
    <svg className={`pointer-events-none absolute inset-0 h-full w-full ${className}`} aria-hidden style={{ opacity }}>
      <defs>
        <pattern id="k-bogolan" width="56" height="56" patternUnits="userSpaceOnUse">
          <path d="M28 4 L52 28 L28 52 L4 28 Z" fill="none" stroke="currentColor" strokeWidth="1.2" />
          <path d="M28 16 L40 28 L28 40 L16 28 Z" fill="none" stroke="currentColor" strokeWidth="1" />
          <circle cx="28" cy="28" r="2.2" fill="currentColor" />
          <circle cx="0" cy="0" r="1.6" fill="currentColor" /><circle cx="56" cy="0" r="1.6" fill="currentColor" />
          <circle cx="0" cy="56" r="1.6" fill="currentColor" /><circle cx="56" cy="56" r="1.6" fill="currentColor" />
          <path d="M0 28 h6 M50 28 h6 M28 0 v6 M28 50 v6" stroke="currentColor" strokeWidth="1.2" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#k-bogolan)" />
    </svg>
  );
}

function Mark({ theme, size = 'size-10' }: { theme: Theme; size?: string }) {
  const src = theme.assets.logoOnDark ?? theme.assets.logo ?? (theme.identity.productName === 'Kalanjɛ' ? '/logo.svg' : null);
  if (src) return <img src={src} className={`${size} object-contain`} alt="" />;
  return <div className={`${size} grid place-items-center rounded-xl bg-accent text-sm font-bold text-on-accent`}>{theme.identity.shortName.slice(0, 2).toUpperCase()}</div>;
}

/**
 * Habillage des pages de connexion, piloté par la marque : mise en page « split », « centered » ou « fullImage »,
 * accroche, image de fond. `preview` force la mise en page bureau (aperçu dans le studio).
 */
export function AuthShell({ theme, title, subtitle, children, preview = false }: { theme: Theme; title: string; subtitle: string; children: ReactNode; preview?: boolean }) {
  const { login, identity, school } = theme;
  const bg = theme.assets.loginBackground;
  const name = login.showSchoolName && school ? school.name : identity.productName;
  const legal = (
    <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-slate-400">
      {identity.termsUrl && <a href={identity.termsUrl} target="_blank" rel="noreferrer" className="hover:underline">Conditions</a>}
      {identity.privacyUrl && <a href={identity.privacyUrl} target="_blank" rel="noreferrer" className="hover:underline">Confidentialité</a>}
      {identity.supportPhone && <span>Assistance : {identity.supportPhone}</span>}
      {identity.showPoweredBy && identity.productName !== 'Kalanjɛ' && <span>Propulsé par Kalanjɛ</span>}
    </div>
  );
  const form = (
    <div className="w-full max-w-sm">
      <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{title}</h1>
      <p className="mb-6 mt-1 text-sm text-slate-500">{subtitle}</p>
      {children}
    </div>
  );

  if (login.layout === 'fullImage' && bg) {
    return (
      <div className="relative flex min-h-full flex-col items-center justify-center overflow-hidden p-6">
        <img src={bg} alt="" className="absolute inset-0 h-full w-full object-cover" /><div className="absolute inset-0 bg-brand-950/55" />
        <div className="relative z-10 mb-6 flex flex-col items-center text-center text-white">
          <Mark theme={theme} size="size-14" />
          <div className="mt-3 text-xl font-semibold font-heading">{name}</div>
          {login.headline && <p className="mt-1 max-w-md text-sm opacity-85">{login.headline}</p>}
        </div>
        <div className="relative z-10 w-full max-w-md rounded-2xl bg-surface p-8 shadow-lg ring-1 ring-slate-900/5">{form}</div>
        <div className="relative z-10 mt-6 rounded-full bg-white/85 px-3 py-1">{legal}</div>
      </div>
    );
  }

  if (login.layout === 'centered' || login.layout === 'fullImage') {
    return (
      <div className="flex min-h-full flex-col bg-app-bg">
        <div className="relative overflow-hidden bg-sidebar px-6 pb-32 pt-14 text-center text-sidebar-fg">
          <BogolanPattern opacity={0.08} />
          <div className="relative flex flex-col items-center">
            <Mark theme={theme} size="size-14" />
            <div className="mt-3 text-2xl font-semibold font-heading">{name}</div>
            {(login.headline || identity.tagline) && <p className="mx-auto mt-1 max-w-md text-sm opacity-80">{login.headline || identity.tagline}</p>}
          </div>
        </div>
        <div className="relative -mt-24 flex flex-1 flex-col items-center px-6 pb-10">
          <div className="w-full max-w-md rounded-2xl bg-surface p-8 shadow-lg ring-1 ring-slate-900/5">{form}</div>
          <div className="mt-6">{legal}</div>
        </div>
      </div>
    );
  }

  return (
    <div className={`grid min-h-full ${preview ? 'grid-cols-[1.05fr_1fr]' : 'lg:grid-cols-[1.05fr_1fr]'}`}>
      <div className={`relative flex-col justify-between overflow-hidden bg-sidebar p-12 text-sidebar-fg ${preview ? 'flex' : 'hidden lg:flex'}`}>
        {bg && <><img src={bg} alt="" className="absolute inset-0 h-full w-full object-cover" /><div className="absolute inset-0 bg-gradient-to-t from-brand-950/90 via-brand-900/60 to-brand-900/30" /></>}
        {!bg && <BogolanPattern opacity={0.07} />}
        <div className="relative z-10 flex items-center gap-3"><Mark theme={theme} /><span className="text-xl font-semibold font-heading">{name}</span></div>
        <div className="relative z-10 max-w-md">
          <div className="mb-5 h-1 w-14 rounded-full bg-accent" />
          <h2 className="text-3xl font-semibold leading-tight">{login.headline || identity.tagline}</h2>
          <p className="mt-4 opacity-80">{login.subheadline || identity.description}</p>
          <div className="mt-8 flex flex-wrap gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 ring-1 ring-white/15"><WifiOff className="size-3.5" />Fonctionne hors connexion</span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 ring-1 ring-white/15"><ShieldCheck className="size-3.5" />Données chiffrées et cloisonnées</span>
          </div>
        </div>
        <div className="relative z-10 text-xs opacity-60">© {new Date().getFullYear()} {identity.productName}{school ? ` · ${school.name}` : ' · Bamako, Mali'}</div>
        {!bg && <><div className="absolute -bottom-24 -right-24 size-96 rounded-full bg-brand-600/30 blur-2xl" /><div className="absolute -right-10 top-24 size-40 rounded-full bg-accent/20 blur-xl" /></>}
      </div>
      <div className="flex flex-col items-center justify-center gap-8 bg-surface p-6">
        <div className={`items-center gap-3 ${preview ? 'hidden' : 'flex lg:hidden'}`}><div className="rounded-xl bg-sidebar p-2"><Mark theme={theme} size="size-8" /></div><span className="text-lg font-semibold font-heading">{name}</span></div>
        {form}
        {legal}
      </div>
    </div>
  );
}
