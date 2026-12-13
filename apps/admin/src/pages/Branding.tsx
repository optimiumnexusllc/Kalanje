/**
 * Studio de personnalisation (marque blanche).
 *
 * Deux niveaux : la plateforme (super-administrateur : revendeur, réseau d'écoles, ministère) et l'établissement.
 * Chaque champ est soit « hérité » (valeur du niveau supérieur), soit « personnalisé ». L'aperçu en direct applique
 * le brouillon à une console, une page de connexion, l'espace parent, un document et un SMS, sans rien enregistrer.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle, BadgeCheck, Building2, Check, CheckCircle2, Clock, Copy, Download, FileText, Globe, History, Image as ImageIcon, LayoutTemplate, Lock,
  MessageSquareText, Monitor, Palette, PenLine, RotateCcw, Save, Shapes, ShieldCheck, Smartphone, Sparkles, Trash2, Type, Upload, Code2, Wand2,
} from 'lucide-react';
import { activeSchoolId, api, ApiError, openFile } from '../lib/api';
import { useAuth } from '../lib/auth';
import { themeQueryKey } from '../lib/brand';
import { accessibilityOf, FONTS, fontStack, isHex, loadFont, palette, PRESETS, readableOn, sidebarOf, themeVars, type Theme } from '../lib/theme';
import { AuthShell, BogolanPattern } from '../components/AuthShell';
import { Badge, Confirm, ErrorBox, PageHeader, Spinner, useToast } from '../components/ui';
import { fmtDateTime } from '../lib/format';

type Section = 'identity' | 'colors' | 'typography' | 'shape' | 'assets' | 'login' | 'documents' | 'communications' | 'pwa' | 'advanced' | 'permissions';
type Cfg = Partial<Record<Section, Record<string, unknown>>>;
type Eff = Record<Section, Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
type SmsInfo = { sender: string; senderApproved: boolean; senderStatus: 'PENDING' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'REVOKED'; desiredSender: string; signature: string };
type BrandingResponse = { scope: 'platform' | 'school'; config: Cfg; version: number; updatedAt: string | null; defaults: Eff; effective: Eff; permissions: Record<string, boolean>; theme: Theme; sms: SmsInfo };
type Domain = { id: string; domain: string; verifiedAt: string | null; createdAt: string; dns: { cname: { name: string; value: string }; txt: { name: string; value: string } } };

const assetUrl = (id: unknown) => (typeof id === 'string' && id ? `/api/public/brand-assets/${id}` : null);

/** Fusion : valeurs du niveau supérieur, puis surcharges du brouillon (undefined = hérité, null = « aucune »). */
function merge(defaults: Eff, draft: Cfg): Eff {
  const out = {} as Eff;
  for (const k of Object.keys(defaults) as Section[]) out[k] = { ...defaults[k], ...Object.fromEntries(Object.entries(draft[k] ?? {}).filter(([, v]) => v !== undefined)) };
  return out;
}

function draftTheme(e: Eff, school: Theme['school']): Theme {
  const c = e.colors as Theme['colors'];
  return {
    school, identity: e.identity as Theme['identity'], colors: c, typography: e.typography as Theme['typography'], shape: e.shape as Theme['shape'],
    login: e.login as Theme['login'], pwa: e.pwa as Theme['pwa'], palette: palette(c.primary), accentPalette: palette(c.accent), sidebar: sidebarOf(c), onPrimary: readableOn(c.primary),
    assets: { logo: assetUrl(e.assets.logo), logoOnDark: assetUrl(e.assets.logoOnDark), icon: assetUrl(e.assets.icon), favicon: assetUrl(e.assets.favicon), loginBackground: assetUrl(e.assets.loginBackground) },
    customCss: '', accessibility: accessibilityOf(c),
  };
}

const TABS: { id: string; label: string; icon: ReactNode; section?: Section; scope?: 'platform' | 'school' }[] = [
  { id: 'identity', label: 'Identité', icon: <BadgeCheck className="size-4" />, section: 'identity' },
  { id: 'colors', label: 'Couleurs', icon: <Palette className="size-4" />, section: 'colors' },
  { id: 'typography', label: 'Typographie & formes', icon: <Type className="size-4" />, section: 'typography' },
  { id: 'assets', label: 'Logos & images', icon: <ImageIcon className="size-4" />, section: 'assets' },
  { id: 'login', label: 'Page de connexion', icon: <LayoutTemplate className="size-4" />, section: 'login' },
  { id: 'documents', label: 'Bulletins & reçus', icon: <FileText className="size-4" />, section: 'documents' },
  { id: 'communications', label: 'SMS & e-mails', icon: <MessageSquareText className="size-4" />, section: 'communications' },
  { id: 'pwa', label: 'Application installable', icon: <Smartphone className="size-4" />, section: 'pwa' },
  { id: 'domains', label: 'Domaine personnalisé', icon: <Globe className="size-4" />, scope: 'school' },
  { id: 'advanced', label: 'Avancé', icon: <Code2 className="size-4" />, section: 'advanced' },
  { id: 'permissions', label: 'Droits des établissements', icon: <ShieldCheck className="size-4" />, section: 'permissions', scope: 'platform' },
  { id: 'history', label: 'Historique', icon: <History className="size-4" /> },
];

/** Section verrouillée par la plateforme pour les établissements. */
function lockedBy(section: Section | undefined, p: Record<string, boolean>, scope: string) {
  if (scope === 'platform' || !section) return false;
  if (!p.schoolBranding) return true;
  const map: Partial<Record<Section, string>> = { colors: 'schoolColors', assets: 'schoolLogos', typography: 'schoolFonts', login: 'schoolLogin', documents: 'schoolDocuments', communications: 'schoolCommunications', advanced: 'customCss' };
  return map[section] ? !p[map[section]!] : false;
}

export function BrandingStudioPage() {
  const { user } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const isSuper = user?.role === 'SUPER_ADMIN';
  const sid = activeSchoolId();
  const [scope, setScope] = useState<'platform' | 'school'>(isSuper && !sid ? 'platform' : 'school');
  useEffect(() => { if (isSuper && !sid) setScope('platform'); }, [isSuper, sid]);
  const q = useQuery({ queryKey: ['branding', scope, sid], queryFn: () => api.get<BrandingResponse>(`/branding?scope=${scope}`) });
  const [draft, setDraft] = useState<Cfg>({});
  const [tab, setTab] = useState('identity');
  const [view, setView] = useState<'console' | 'login' | 'parent' | 'document' | 'sms'>('console');
  const [confirmReset, setConfirmReset] = useState(false);
  useEffect(() => { if (q.data) setDraft(structuredClone(q.data.config ?? {})); }, [q.data]);

  const dirty = !!q.data && JSON.stringify(clean(draft)) !== JSON.stringify(clean(q.data.config ?? {}));
  const eff = useMemo(() => (q.data ? merge(q.data.defaults, draft) : null), [q.data, draft]);
  const theme = useMemo(() => (eff && q.data ? draftTheme(eff, q.data.theme.school) : null), [eff, q.data]);
  useEffect(() => { if (theme) { loadFont(theme.typography.font); loadFont(theme.typography.headingFont); } }, [theme]);
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault(); };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  const afterSave = async (r: { version: number; blocked?: string[] }, msg: string) => {
    await qc.invalidateQueries({ queryKey: ['branding'] });
    await qc.invalidateQueries({ queryKey: themeQueryKey });
    toast('success', r.blocked?.length ? `${msg} (ignoré, non autorisé par la plateforme : ${r.blocked.join(', ')})` : `${msg} — version ${r.version}`);
  };
  const save = useMutation({ mutationFn: () => api.put<{ version: number; blocked: string[] }>(`/branding?scope=${scope}`, { scope, config: clean(draft) }), onSuccess: (r) => afterSave(r, 'Marque enregistrée') });
  const reset = useMutation({ mutationFn: () => api.post<{ version: number }>(`/branding/reset?scope=${scope}`, { scope }), onSuccess: (r) => { setConfirmReset(false); return afterSave(r, 'Marque réinitialisée'); } });

  if (q.isLoading || !q.data || !eff || !theme) return <><PageHeader title="Personnalisation" /><ErrorBox error={q.error} />{!q.error && <Spinner />}</>;
  const perms = q.data.permissions;
  const tabs = TABS.filter((t) => !t.scope || t.scope === scope);
  const current = tabs.find((t) => t.id === tab) ?? tabs[0];
  const locked = lockedBy(current.section, perms, scope);
  const ctx: Ctx = { draft, setDraft, eff, defaults: q.data.defaults, scope, locked, sms: q.data.sms, savedSender: q.data.effective.communications.smsSender as string };

  return (
    <div className="pb-24">
      <PageHeader
        title="Personnalisation"
        subtitle={scope === 'platform'
          ? 'Marque de la plateforme : nom, couleurs et logos appliqués à tous les établissements, et ce que chacun peut changer.'
          : 'Votre marque sur la console, l’espace parents, l’application, les bulletins, les reçus et les SMS.'}
        actions={<>
          {isSuper && (
            <div className="flex rounded-lg border border-slate-200 bg-white p-0.5 text-sm">
              <button className={`rounded-md px-3 py-1.5 ${scope === 'platform' ? 'bg-brand-600 text-on-brand' : 'text-slate-600'}`} onClick={() => setScope('platform')}><Sparkles className="mr-1 inline size-3.5" />Plateforme</button>
              <button disabled={!sid} title={sid ? '' : 'Choisissez d’abord un établissement'} className={`rounded-md px-3 py-1.5 disabled:opacity-40 ${scope === 'school' ? 'bg-brand-600 text-on-brand' : 'text-slate-600'}`} onClick={() => setScope('school')}><Building2 className="mr-1 inline size-3.5" />Établissement</button>
            </div>
          )}
          <button className="btn-secondary" onClick={() => setConfirmReset(true)}><RotateCcw className="size-4" />Tout réinitialiser</button>
        </>}
      />

      <div className="grid gap-6 xl:grid-cols-[13rem_minmax(0,1fr)_minmax(0,27rem)]">
        <nav className="flex gap-1 overflow-x-auto xl:flex-col" aria-label="Rubriques de personnalisation">
          {tabs.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)} className={`flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition ${t.id === current.id ? 'bg-white font-medium text-brand-700 shadow-sm ring-1 ring-slate-200' : 'text-slate-600 hover:bg-white/70'}`}>
              <span className={t.id === current.id ? 'text-brand-600' : 'text-slate-500'}>{t.icon}</span>
              <span className="flex-1">{t.label}</span>
              {lockedBy(t.section, perms, scope) && <Lock className="size-3.5 text-slate-500" />}
              {t.section && Object.keys(draft[t.section] ?? {}).length > 0 && <span className="size-1.5 rounded-full bg-accent" title="Personnalisé" />}
            </button>
          ))}
        </nav>

        <div className="min-w-0 space-y-5">
          {locked && (
            <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
              <Lock className="mt-0.5 size-4 shrink-0" />La plateforme n’autorise pas les établissements à modifier cette rubrique. Les valeurs ci-dessous sont celles de la plateforme.
            </div>
          )}
          <fieldset disabled={locked} className="min-w-0 space-y-5 disabled:opacity-70">
            {current.id === 'identity' && <IdentityTab {...ctx} />}
            {current.id === 'colors' && <ColorsTab {...ctx} />}
            {current.id === 'typography' && <TypographyTab {...ctx} />}
            {current.id === 'assets' && <AssetsTab {...ctx} />}
            {current.id === 'login' && <LoginTab {...ctx} />}
            {current.id === 'documents' && <DocumentsTab {...ctx} />}
            {current.id === 'communications' && <CommsTab {...ctx} />}
            {current.id === 'pwa' && <PwaTab {...ctx} />}
            {current.id === 'advanced' && <AdvancedTab {...ctx} />}
            {current.id === 'permissions' && <PermissionsTab {...ctx} />}
          </fieldset>
          {current.id === 'domains' && <DomainsTab allowed={perms.customDomains} />}
          {current.id === 'history' && <HistoryTab scope={scope} onRestored={(r) => afterSave(r, 'Version restaurée')} />}
        </div>

        <div className="min-w-0">
          <div className="sticky top-20 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-800">Aperçu en direct</h2>
              <div className="flex rounded-lg border border-slate-200 bg-white p-0.5">
                {([['console', <Monitor key="c" className="size-4" />, 'Console'], ['login', <LayoutTemplate key="l" className="size-4" />, 'Connexion'], ['parent', <Smartphone key="p" className="size-4" />, 'Espace parent'], ['document', <FileText key="d" className="size-4" />, 'Document'], ['sms', <MessageSquareText key="s" className="size-4" />, 'SMS']] as const).map(([v, icon, label]) => (
                  <button key={v} title={label} aria-label={label} onClick={() => setView(v)} className={`rounded-md p-1.5 ${view === v ? 'bg-brand-50 text-brand-700' : 'text-slate-500 hover:text-slate-600'}`}>{icon}</button>
                ))}
              </div>
            </div>
            <Preview theme={theme} eff={eff} view={view} sms={q.data.sms} />
            <A11y colors={theme.colors} />
          </div>
        </div>
      </div>

      {(dirty || save.isPending) && createPortal(
        <div className="animate-in fixed inset-x-0 bottom-4 z-30 mx-auto flex w-[min(40rem,calc(100%-2rem))] items-center gap-3 rounded-2xl bg-slate-900 px-5 py-3 text-sm text-white shadow-lg lg:left-64">
          <PenLine className="size-4 text-accent" /><span className="flex-1">Modifications non enregistrées</span>
          <button className="rounded-lg px-3 py-1.5 text-slate-300 hover:bg-white/10" onClick={() => setDraft(structuredClone(q.data.config ?? {}))}>Annuler</button>
          <button className="btn-accent" disabled={save.isPending} onClick={() => save.mutate()}><Save className="size-4" />{save.isPending ? 'Enregistrement…' : 'Enregistrer'}</button>
        </div>, document.body,
      )}
      {save.error && <div className="fixed bottom-20 right-4 z-30 w-96"><ErrorBox error={save.error} /></div>}
      <Confirm open={confirmReset} title="Réinitialiser la marque ?" danger busy={reset.isPending} onClose={() => setConfirmReset(false)} onConfirm={() => reset.mutate()}
        message={scope === 'platform' ? 'Toute la marque de la plateforme revient aux valeurs Kalanjɛ. Les personnalisations des établissements sont conservées.' : 'Votre établissement reprend la marque de la plateforme. L’ancienne version reste disponible dans l’historique.'} />
    </div>
  );
}

/** Retire les sections vides pour comparer et enregistrer proprement. */
function clean(c: Cfg): Cfg {
  return Object.fromEntries(Object.entries(c).map(([k, v]) => [k, Object.fromEntries(Object.entries(v ?? {}).filter(([, x]) => x !== undefined))]).filter(([, v]) => Object.keys(v as object).length));
}

// ─── Champs avec héritage ───────────────────────────────────────
type Ctx = { draft: Cfg; setDraft: (f: (d: Cfg) => Cfg) => void; eff: Eff; defaults: Eff; scope: 'platform' | 'school'; locked: boolean; sms?: SmsInfo; savedSender?: string };
const setVal = (ctx: Ctx, s: Section, k: string, v: unknown) => ctx.setDraft((d) => ({ ...d, [s]: { ...(d[s] ?? {}), [k]: v } }));
const unset = (ctx: Ctx, s: Section, k: string) => ctx.setDraft((d) => { const n = { ...(d[s] ?? {}) }; delete n[k]; return { ...d, [s]: n }; });

function Row({ ctx, s, k, label, hint, children, wide }: { ctx: Ctx; s: Section; k: string; label: string; hint?: string; children: ReactNode; wide?: boolean }) {
  const custom = ctx.draft[s]?.[k] !== undefined;
  return (
    <div className={wide ? 'sm:col-span-2' : ''}>
      <div className="mb-1 flex items-center gap-2">
        <label className="text-xs font-medium text-slate-600">{label}</label>
        {custom
          ? <button type="button" onClick={() => unset(ctx, s, k)} className="ml-auto inline-flex items-center gap-1 rounded-full bg-gold-50 px-2 py-0.5 text-[11px] font-medium text-gold-700 hover:bg-gold-100" title="Revenir à la valeur héritée"><RotateCcw className="size-3" />Personnalisé</button>
          : <span className="ml-auto text-[11px] text-slate-500">{ctx.scope === 'platform' ? 'Valeur Kalanjɛ' : 'Hérité de la plateforme'}</span>}
      </div>
      {children}
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}
function Text({ ctx, s, k, label, hint, area, max, placeholder, wide, type = 'text' }: { ctx: Ctx; s: Section; k: string; label: string; hint?: string; area?: boolean; max?: number; placeholder?: string; wide?: boolean; type?: string }) {
  const v = ctx.draft[s]?.[k];
  const inherited = ctx.eff[s][k];
  const common = { 'aria-label': label, className: 'input', value: (v as string | null | undefined) ?? '', maxLength: max, placeholder: placeholder ?? (inherited ? String(inherited) : ''),
    onChange: (e: { target: { value: string } }) => (e.target.value === '' ? unset(ctx, s, k) : setVal(ctx, s, k, e.target.value)) };
  return (
    <Row ctx={ctx} s={s} k={k} label={label} hint={hint} wide={wide || area}>
      {area ? <textarea rows={3} {...common} /> : <input type={type} {...common} />}
      {max && typeof v === 'string' && <div className="mt-0.5 text-right text-[11px] text-slate-500">{v.length}/{max}</div>}
    </Row>
  );
}
function Toggle({ ctx, s, k, label, hint }: { ctx: Ctx; s: Section; k: string; label: string; hint?: string }) {
  const on = !!ctx.eff[s][k];
  return (
    <div className="flex items-start gap-3 rounded-lg border border-slate-200 bg-white p-3">
      <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => setVal(ctx, s, k, !on)} className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition ${on ? 'bg-brand-600' : 'bg-slate-300'}`}>
        <span className={`absolute top-0.5 size-4 rounded-full bg-white shadow transition ${on ? 'left-[1.125rem]' : 'left-0.5'}`} />
      </button>
      <div className="min-w-0 flex-1"><div className="text-sm font-medium text-slate-800">{label}</div>{hint && <div className="text-xs text-slate-500">{hint}</div>}</div>
      {ctx.draft[s]?.[k] !== undefined && <button type="button" onClick={() => unset(ctx, s, k)} title="Revenir à la valeur héritée" className="text-slate-500 hover:text-slate-600"><RotateCcw className="size-3.5" /></button>}
    </div>
  );
}
function Choice<T extends string | number>({ ctx, s, k, label, options, hint }: { ctx: Ctx; s: Section; k: string; label: string; hint?: string; options: { value: T; label: string; desc?: string; visual?: ReactNode }[] }) {
  const cur = ctx.eff[s][k];
  return (
    <Row ctx={ctx} s={s} k={k} label={label} hint={hint} wide>
      <div className={`grid gap-2 ${options.length > 3 ? 'grid-cols-2 sm:grid-cols-5' : 'grid-cols-3'}`}>
        {options.map((o) => (
          <button type="button" key={String(o.value)} onClick={() => setVal(ctx, s, k, o.value)}
            className={`rounded-lg border p-2.5 text-left text-xs transition ${cur === o.value ? 'border-brand-500 bg-brand-50 ring-1 ring-brand-500' : 'border-slate-200 bg-white hover:border-slate-300'}`}>
            {o.visual}
            <div className="font-medium text-slate-800">{o.label}</div>
            {o.desc && <div className="mt-0.5 text-slate-500">{o.desc}</div>}
          </button>
        ))}
      </div>
    </Row>
  );
}
function ColorField({ ctx, s, k, label, hint }: { ctx: Ctx; s: Section; k: string; label: string; hint?: string }) {
  const v = String(ctx.eff[s][k] ?? '#000000');
  const [text, setText] = useState(v);
  useEffect(() => setText(v), [v]);
  return (
    <Row ctx={ctx} s={s} k={k} label={label} hint={hint}>
      <div className="flex items-center gap-2">
        <label className="relative size-10 shrink-0 cursor-pointer overflow-hidden rounded-lg ring-1 ring-slate-300" style={{ background: v }}>
          <input type="color" value={v} onChange={(e) => setVal(ctx, s, k, e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" aria-label={label} />
        </label>
        <input aria-label="Code hexadécimal de la couleur" className="input font-mono uppercase" value={text} maxLength={7} onChange={(e) => { setText(e.target.value); if (isHex(e.target.value)) setVal(ctx, s, k, e.target.value.toLowerCase()); }} />
      </div>
    </Row>
  );
}
const Panel = ({ title, desc, children, icon }: { title: string; desc?: string; children: ReactNode; icon?: ReactNode }) => (
  <section className="card p-5">
    <div className="mb-4 flex items-start gap-3">
      {icon && <div className="rounded-lg bg-brand-50 p-2 text-brand-600">{icon}</div>}
      <div><h2 className="text-sm font-semibold text-slate-900">{title}</h2>{desc && <p className="mt-0.5 text-xs text-slate-500">{desc}</p>}</div>
    </div>
    {children}
  </section>
);
const Grid = ({ children }: { children: ReactNode }) => <div className="grid gap-4 sm:grid-cols-2">{children}</div>;

// ─── Rubriques ──────────────────────────────────────────────────
function IdentityTab(ctx: Ctx) {
  return (<>
    <Panel title="Nom et message" desc="Affichés dans la console, l’espace parents, l’application, les e-mails et le titre des onglets." icon={<BadgeCheck className="size-4" />}>
      <Grid>
        <Text ctx={ctx} s="identity" k="productName" label="Nom de la plateforme" max={40} hint="Ex. « Excellence Connect », « EduSahel »" />
        <Text ctx={ctx} s="identity" k="shortName" label="Nom court" max={16} hint="Icône d’application, onglet, SMS" />
        <Text ctx={ctx} s="identity" k="tagline" label="Slogan" max={120} wide />
        <Text ctx={ctx} s="identity" k="description" label="Présentation" max={400} area />
      </Grid>
    </Panel>
    <Panel title="Contact et mentions" desc="Affichés en pied de page de connexion et dans l’espace parents." icon={<Globe className="size-4" />}>
      <Grid>
        <Text ctx={ctx} s="identity" k="supportPhone" label="Téléphone d’assistance" placeholder="+223 …" />
        <Text ctx={ctx} s="identity" k="supportEmail" label="E-mail d’assistance" type="email" />
        <Text ctx={ctx} s="identity" k="website" label="Site web" placeholder="https://" />
        <Text ctx={ctx} s="identity" k="termsUrl" label="Conditions d’utilisation" placeholder="https://" />
        <Text ctx={ctx} s="identity" k="privacyUrl" label="Politique de confidentialité" placeholder="https://" />
      </Grid>
      <div className="mt-4"><Toggle ctx={ctx} s="identity" k="showPoweredBy" label="Afficher « Propulsé par Kalanjɛ »" hint={ctx.scope === 'school' && !ctx.eff.permissions.hidePoweredBy ? 'La plateforme impose cette mention.' : 'Discrète, en pied de page.'} /></div>
    </Panel>
  </>);
}

function ColorsTab(ctx: Ctx) {
  const c = ctx.eff.colors as Theme['colors'];
  const p = palette(c.primary);
  const applyPreset = (pr: (typeof PRESETS)[number]) => ctx.setDraft((d) => ({ ...d, colors: { ...(d.colors ?? {}), ...pr.colors }, ...(pr.font ? { typography: { ...(d.typography ?? {}), font: pr.font, headingFont: pr.font } } : {}) }));
  return (<>
    <Panel title="Préréglages" desc="Un point de départ harmonieux, inspiré du Mali. Tout reste ajustable ensuite." icon={<Wand2 className="size-4" />}>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {PRESETS.map((pr) => {
          const sb = sidebarOf({ ...c, ...pr.colors } as Theme['colors']).background;
          const active = c.primary === pr.colors.primary && c.accent === pr.colors.accent;
          return (
            <button type="button" key={pr.id} onClick={() => applyPreset(pr)} className={`overflow-hidden rounded-xl border text-left transition hover:shadow-sm ${active ? 'border-brand-500 ring-1 ring-brand-500' : 'border-slate-200'}`}>
              <div className="flex h-12">
                <div className="w-1/3" style={{ background: sb }} />
                <div className="flex flex-1 items-center gap-1.5 px-2" style={{ background: pr.colors.background }}>
                  <span className="h-3 flex-1 rounded-full" style={{ background: pr.colors.primary }} />
                  <span className="size-3 rounded-full" style={{ background: pr.colors.accent }} />
                </div>
              </div>
              <div className="bg-white px-2.5 py-2"><div className="flex items-center gap-1 text-xs font-medium text-slate-800">{pr.name}{active && <Check className="size-3 text-brand-600" />}</div><div className="text-[11px] text-slate-500">{pr.hint}</div></div>
            </button>
          );
        })}
      </div>
    </Panel>
    <Panel title="Couleurs de la marque" desc="La palette complète (11 nuances) est calculée automatiquement à partir de la couleur principale." icon={<Palette className="size-4" />}>
      <Grid>
        <ColorField ctx={ctx} s="colors" k="primary" label="Couleur principale" hint="Boutons, liens, éléments actifs" />
        <ColorField ctx={ctx} s="colors" k="accent" label="Couleur d’accent" hint="Badges, repères, mises en avant" />
      </Grid>
      <div className="mt-4 flex overflow-hidden rounded-lg ring-1 ring-slate-200">
        {Object.entries(p).map(([k, v]) => <div key={k} className="flex h-12 flex-1 items-end justify-center pb-1 text-[10px] font-medium" style={{ background: v, color: readableOn(v) }}>{k}</div>)}
      </div>
    </Panel>
    <Panel title="Barre latérale et fonds" icon={<Shapes className="size-4" />}>
      <Choice ctx={ctx} s="colors" k="sidebarStyle" label="Style de la barre latérale" options={[
        { value: 'brand', label: 'Couleur de marque', visual: <Swatch bg={p[900]} /> },
        { value: 'dark', label: 'Sombre', visual: <Swatch bg="#0f172a" /> },
        { value: 'light', label: 'Claire', visual: <Swatch bg="#ffffff" /> },
        { value: 'custom', label: 'Libre', visual: <Swatch bg={c.sidebar} /> },
      ]} />
      <div className="mt-4"><Grid>
        {c.sidebarStyle === 'custom' && <ColorField ctx={ctx} s="colors" k="sidebar" label="Couleur de la barre latérale" />}
        <ColorField ctx={ctx} s="colors" k="background" label="Fond des pages" />
        <ColorField ctx={ctx} s="colors" k="surface" label="Fond des cartes" />
      </Grid></div>
    </Panel>
    <Panel title="Couleurs d’état" desc="Réussite, alerte, erreur : gardez des couleurs bien distinctes pour les familles." icon={<AlertTriangle className="size-4" />}>
      <div className="grid gap-4 sm:grid-cols-3">
        <ColorField ctx={ctx} s="colors" k="success" label="Réussite" />
        <ColorField ctx={ctx} s="colors" k="warning" label="Alerte" />
        <ColorField ctx={ctx} s="colors" k="danger" label="Erreur" />
      </div>
    </Panel>
  </>);
}
const Swatch = ({ bg }: { bg: string }) => <div className="mb-2 h-8 rounded-md ring-1 ring-slate-200" style={{ background: bg }} />;

function TypographyTab(ctx: Ctx) {
  useEffect(() => { FONTS.forEach(loadFont); }, []);
  const R = { none: '0', sm: '4px', md: '6px', lg: '10px', xl: '16px' };
  return (<>
    <Panel title="Polices" desc="Embarquées dans la plateforme : elles s’affichent même sans Internet, sur l’instance locale de l’école." icon={<Type className="size-4" />}>
      <div className="space-y-4">
        {(['font', 'headingFont'] as const).map((k) => (
          <Row key={k} ctx={ctx} s="typography" k={k} label={k === 'font' ? 'Police du texte' : 'Police des titres'} wide>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {FONTS.map((f) => (
                <button type="button" key={f} onClick={() => setVal(ctx, 'typography', k, f)} style={{ fontFamily: fontStack(f) }}
                  className={`rounded-lg border px-3 py-2.5 text-left transition ${ctx.eff.typography[k] === f ? 'border-brand-500 bg-brand-50 ring-1 ring-brand-500' : 'border-slate-200 bg-white hover:border-slate-300'}`}>
                  <div className="text-lg font-semibold leading-none text-slate-800">Aa</div><div className="mt-1 truncate text-xs text-slate-600">{f}</div>
                </button>
              ))}
            </div>
          </Row>
        ))}
        <Choice ctx={ctx} s="typography" k="baseSize" label="Taille du texte" hint="Pensez aux écrans d’ordinateurs anciens et aux lecteurs moins habitués." options={[
          { value: 14, label: 'Standard' }, { value: 15, label: 'Confortable' }, { value: 16, label: 'Grande' },
        ]} />
      </div>
    </Panel>
    <Panel title="Formes et densité" icon={<Shapes className="size-4" />}>
      <div className="space-y-4">
        <Choice ctx={ctx} s="shape" k="radius" label="Arrondis" options={(['none', 'sm', 'md', 'lg', 'xl'] as const).map((r) => ({
          value: r, label: { none: 'Droits', sm: 'Légers', md: 'Moyens', lg: 'Doux', xl: 'Ronds' }[r],
          visual: <div className="mb-2 h-7 border-2 border-brand-500 bg-brand-50" style={{ borderRadius: R[r] }} />,
        }))} />
        <Choice ctx={ctx} s="shape" k="density" label="Densité" options={[
          { value: 'compact', label: 'Compacte', desc: 'Plus de lignes à l’écran' }, { value: 'comfortable', label: 'Équilibrée' }, { value: 'spacious', label: 'Aérée', desc: 'Plus d’espace' },
        ]} />
        <Choice ctx={ctx} s="shape" k="shadow" label="Ombres" options={[
          { value: 'flat', label: 'À plat' }, { value: 'soft', label: 'Douces' }, { value: 'elevated', label: 'Marquées' },
        ]} />
      </div>
    </Panel>
  </>);
}

const ASSET_SLOTS: { k: string; label: string; hint: string; dark?: boolean; size: string }[] = [
  { k: 'logo', label: 'Logo', hint: 'Fond clair · PNG transparent conseillé, 512 px', size: 'h-16' },
  { k: 'logoOnDark', label: 'Logo sur fond sombre', hint: 'Barre latérale, page de connexion', dark: true, size: 'h-16' },
  { k: 'icon', label: 'Icône d’application', hint: 'Carrée, 512 × 512 px', size: 'size-16' },
  { k: 'favicon', label: 'Favicon', hint: 'Onglet du navigateur · 64 px, PNG ou ICO', size: 'size-10' },
  { k: 'loginBackground', label: 'Image de connexion', hint: 'Photo de l’établissement · JPEG, 1600 px, 1,5 Mo max.', size: 'h-24 w-full' },
  { k: 'signature', label: 'Signature', hint: 'Bulletins et reçus · PNG transparent', size: 'h-14' },
  { k: 'stamp', label: 'Cachet', hint: 'Bulletins et reçus · PNG transparent', size: 'size-16' },
];
function AssetsTab(ctx: Ctx) {
  return (
    <Panel title="Logos et images" desc="Formats acceptés : PNG, JPEG, WebP, ICO (le SVG est refusé : il peut contenir du code). Chaque image est vérifiée par sa signature binaire." icon={<ImageIcon className="size-4" />}>
      <div className="grid gap-3 sm:grid-cols-2">{ASSET_SLOTS.map((s) => <AssetSlot key={s.k} ctx={ctx} slot={s} />)}</div>
    </Panel>
  );
}
function AssetSlot({ ctx, slot }: { ctx: Ctx; slot: (typeof ASSET_SLOTS)[number] }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const url = assetUrl(ctx.eff.assets[slot.k]);
  const upload = async (f: File) => {
    setBusy(true);
    try {
      const fd = new FormData(); fd.append('kind', slot.k); fd.append('file', f);
      const r = await api.post<{ id: string }>(`/branding/assets?scope=${ctx.scope}`, fd);
      setVal(ctx, 'assets', slot.k, r.id);
    } catch (e) { toast('error', e instanceof ApiError ? e.message : 'Envoi impossible'); } finally { setBusy(false); }
  };
  return (
    <div className={`rounded-xl border border-slate-200 p-3 ${slot.k === 'loginBackground' ? 'sm:col-span-2' : ''}`}>
      <div className="mb-2 flex items-center gap-2"><div className="text-sm font-medium text-slate-800">{slot.label}</div>
        {ctx.draft.assets?.[slot.k] !== undefined && <button type="button" className="ml-auto text-slate-500 hover:text-slate-600" title="Revenir à la valeur héritée" onClick={() => unset(ctx, 'assets', slot.k)}><RotateCcw className="size-3.5" /></button>}
      </div>
      <div className={`grid min-h-20 place-items-center rounded-lg ${slot.dark ? 'bg-sidebar' : 'bg-[repeating-conic-gradient(#f1f5f9_0_25%,#fff_0_50%)] bg-[length:16px_16px]'} p-2`}>
        {url ? <img src={url} alt="" className={`${slot.size} object-contain`} /> : <span className={`text-xs ${slot.dark ? 'text-sidebar-muted' : 'text-slate-500'}`}>Aucune image</span>}
      </div>
      <div className="mt-2 flex items-center gap-2">
        <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/x-icon,.ico" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = ''; }} />
        <button type="button" className="btn-secondary px-2.5 py-1.5 text-xs" disabled={busy} onClick={() => input.current?.click()}><Upload className="size-3.5" />{busy ? 'Envoi…' : url ? 'Remplacer' : 'Choisir'}</button>
        {url && <button type="button" className="btn-ghost px-2.5 py-1.5 text-xs text-red-600" onClick={() => setVal(ctx, 'assets', slot.k, null)}><Trash2 className="size-3.5" />Retirer</button>}
        <span className="ml-auto text-right text-[11px] text-slate-500">{slot.hint}</span>
      </div>
    </div>
  );
}

function LoginTab(ctx: Ctx) {
  const L = ({ kind }: { kind: string }) => (
    <div className="mb-2 flex h-14 overflow-hidden rounded-md ring-1 ring-slate-200">
      {kind === 'split' && <><div className="w-1/2 bg-sidebar" /><div className="grid flex-1 place-items-center bg-white"><div className="h-6 w-10 rounded bg-slate-200" /></div></>}
      {kind === 'centered' && <div className="relative flex-1 bg-slate-100"><div className="absolute inset-x-0 top-0 h-6 bg-sidebar" /><div className="absolute left-1/2 top-3 h-8 w-12 -translate-x-1/2 rounded bg-white shadow" /></div>}
      {kind === 'fullImage' && <div className="relative flex-1 bg-gradient-to-br from-brand-700 to-brand-950"><div className="absolute left-1/2 top-3 h-8 w-12 -translate-x-1/2 rounded bg-white shadow" /></div>}
    </div>
  );
  return (
    <Panel title="Page de connexion" desc="La première impression des enseignants et des parents." icon={<LayoutTemplate className="size-4" />}>
      <div className="space-y-4">
        <Choice ctx={ctx} s="login" k="layout" label="Mise en page" hint={ctx.eff.login.layout === 'fullImage' && !ctx.eff.assets.loginBackground ? 'Ajoutez une « Image de connexion » dans Logos & images.' : undefined} options={[
          { value: 'split', label: 'Deux panneaux', visual: <L kind="split" /> },
          { value: 'centered', label: 'Centrée', visual: <L kind="centered" /> },
          { value: 'fullImage', label: 'Photo plein écran', visual: <L kind="fullImage" /> },
        ]} />
        <Grid>
          <Text ctx={ctx} s="login" k="headline" label="Accroche" max={120} wide />
          <Text ctx={ctx} s="login" k="subheadline" label="Texte d’accompagnement" max={300} area />
          <Text ctx={ctx} s="login" k="welcomeParent" label="Message d’accueil des parents" max={160} wide />
        </Grid>
        <Toggle ctx={ctx} s="login" k="showSchoolName" label="Afficher le nom de l’établissement" hint="Sinon, le nom de la plateforme." />
      </div>
    </Panel>
  );
}

function DocumentsTab(ctx: Ctx) {
  return (
    <Panel title="Bulletins, reçus et emplois du temps" desc="Appliqué à tous les documents PDF générés pour votre établissement." icon={<FileText className="size-4" />}>
      <div className="space-y-4">
        <Choice ctx={ctx} s="documents" k="headerStyle" label="En-tête" options={[
          { value: 'band', label: 'Bandeau', desc: 'Couleur pleine', visual: <div className="mb-2 h-8 rounded bg-brand-600" /> },
          { value: 'minimal', label: 'Minimal', desc: 'Filet de couleur', visual: <div className="mb-2 h-8 rounded border-b-4 border-brand-600 bg-white ring-1 ring-slate-200" /> },
          { value: 'classic', label: 'Classique', desc: 'Centré, administratif', visual: <div className="mb-2 grid h-8 place-items-center rounded bg-white ring-1 ring-slate-200"><div className="h-1 w-12 rounded bg-brand-600" /></div> },
        ]} />
        <Grid>
          <Row ctx={ctx} s="documents" k="color" label="Couleur des documents" hint="Vide : couleur principale de la marque">
            <div className="flex items-center gap-2">
              <input aria-label="Couleur des documents" type="color" className="size-10 cursor-pointer rounded-lg" value={(ctx.eff.documents.color as string | null) ?? ctx.eff.colors.primary} onChange={(e) => setVal(ctx, 'documents', 'color', e.target.value)} />
              {ctx.eff.documents.color && <button type="button" className="btn-ghost text-xs" onClick={() => setVal(ctx, 'documents', 'color', null)}>Utiliser la couleur principale</button>}
            </div>
          </Row>
          <Text ctx={ctx} s="documents" k="watermark" label="Filigrane" max={30} placeholder="Ex. ORIGINAL, COPIE" />
          <Text ctx={ctx} s="documents" k="signatoryName" label="Signataire" max={80} placeholder="Ex. Mariam KONÉ" />
          <Text ctx={ctx} s="documents" k="signatoryTitle" label="Qualité du signataire" max={80} />
          <Text ctx={ctx} s="documents" k="footerText" label="Pied de page" max={200} wide placeholder="Ex. Agrément n° 0123/MEN · BP 1234 Bamako" />
        </Grid>
        <Toggle ctx={ctx} s="documents" k="showLogo" label="Logo dans l’en-tête" hint="PNG ou JPEG (le WebP n’est pas lu par le générateur PDF)." />
        <p className="text-xs text-slate-500">La signature et le cachet se déposent dans « Logos & images ».</p>
      </div>
    </Panel>
  );
}

function CommsTab(ctx: Ctx) {
  const sender = String(ctx.eff.communications.smsSender ?? '');
  const ok = /^[A-Za-z0-9 ]{3,11}$/.test(sender);
  return (
    <Panel title="SMS et e-mails" desc="Les familles reconnaissent immédiatement l’établissement dans leurs messages." icon={<MessageSquareText className="size-4" />}>
      <Grid>
        <Text ctx={ctx} s="communications" k="smsSender" label="Expéditeur SMS" max={11} hint={ok ? '3 à 11 lettres ou chiffres, sans accent (règle des opérateurs). Doit être enregistré auprès de votre fournisseur SMS.' : '⚠ 3 à 11 caractères alphanumériques sans accent'} />
        <Text ctx={ctx} s="communications" k="smsSignature" label="Signature des SMS" max={30} placeholder="Ex. La Direction" />
        <Text ctx={ctx} s="communications" k="emailFromName" label="Nom d’expéditeur des e-mails" max={60} />
        <Text ctx={ctx} s="communications" k="emailSignature" label="Signature des e-mails" max={400} area />
      </Grid>
      <SenderStatus ctx={ctx} />
    </Panel>
  );
}

/** État de l'enregistrement du nom d'expéditeur auprès des opérateurs. */
function SenderStatus({ ctx }: { ctx: Ctx }) {
  const toast = useToast();
  const sms = ctx.sms;
  if (!sms) return null;
  const draftSender = String(ctx.eff.communications.smsSender ?? '');
  const changed = draftSender !== ctx.savedSender;
  const tone = { APPROVED: 'border-emerald-200 bg-emerald-50 text-emerald-800', PENDING: 'border-amber-200 bg-amber-50 text-amber-800', SUBMITTED: 'border-sky-200 bg-sky-50 text-sky-800', REJECTED: 'border-red-200 bg-red-50 text-red-800', REVOKED: 'border-red-200 bg-red-50 text-red-800' }[sms.senderStatus];
  const label = { APPROVED: 'Approuvé par les opérateurs', PENDING: 'Demande créée — en attente de transmission', SUBMITTED: 'Transmis au fournisseur — en cours de validation', REJECTED: 'Refusé', REVOKED: 'Retiré' }[sms.senderStatus];
  const letter = () => openFile(`/branding/sms-sender/letter.pdf?scope=${ctx.scope}`, `demande-expediteur-${sms.desiredSender}.pdf`).catch((e) => toast('error', e.message));
  return (
    <div className={`mt-5 rounded-xl border p-4 text-sm ${changed ? 'border-slate-200 bg-slate-50 text-slate-700' : tone}`}>
      {changed ? (
        <p><b>« {draftSender} »</b> : à l’enregistrement, une demande d’enregistrement auprès des opérateurs sera créée automatiquement. Les SMS continuent de partir sous « {sms.sender} » jusqu’à l’approbation.</p>
      ) : (<>
        <div className="flex flex-wrap items-center gap-2 font-semibold">Expéditeur « {sms.desiredSender} » : {label}</div>
        {sms.senderApproved
          ? <p className="mt-1">Vos SMS s’affichent sous « {sms.sender} » sur les téléphones des familles.</p>
          : <p className="mt-1">En attendant, vos SMS partent sous « <b>{sms.sender}</b> » et sont signés « <b>{sms.signature || '—'}</b> » : les familles reconnaissent votre établissement et aucun message n’est bloqué. Délai habituel des opérateurs : quelques jours ouvrés.</p>}
        {!sms.senderApproved && (
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="btn-secondary px-2.5 py-1.5 text-xs" onClick={letter}><Download className="size-3.5" />Lettre de demande pré-remplie (PDF)</button>
            <span className="self-center text-xs opacity-80">À signer, tamponner et transmettre avec l’agrément de l’établissement si le fournisseur le demande.</span>
          </div>
        )}
      </>)}
    </div>
  );
}

function PwaTab(ctx: Ctx) {
  return (
    <Panel title="Application installable (espace parents)" desc="Nom et couleur de l’application quand un parent l’ajoute à l’écran d’accueil de son téléphone." icon={<Smartphone className="size-4" />}>
      <Grid>
        <Text ctx={ctx} s="pwa" k="name" label="Nom complet" max={45} />
        <Text ctx={ctx} s="pwa" k="shortName" label="Nom sous l’icône" max={12} />
        <ColorField ctx={ctx} s="pwa" k="themeColor" label="Couleur de la barre du téléphone" />
      </Grid>
    </Panel>
  );
}

function AdvancedTab(ctx: Ctx) {
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  const exportJson = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(clean(ctx.draft), null, 2)], { type: 'application/json' }));
    a.download = `marque-${ctx.scope}.json`; a.click();
  };
  const importJson = async (f: File) => {
    try {
      const j = JSON.parse(await f.text()) as Cfg;
      if (typeof j !== 'object' || Array.isArray(j)) throw new Error();
      ctx.setDraft(() => j);
      toast('success', 'Configuration importée : vérifiez l’aperçu puis enregistrez.');
    } catch { toast('error', 'Fichier JSON invalide'); }
  };
  const allowed = ctx.scope === 'platform' || ctx.eff.permissions.customCss;
  return (<>
    <Panel title="CSS personnalisé" desc="Pour des ajustements fins. Par sécurité, @import, url() et les expressions sont retirés automatiquement." icon={<Code2 className="size-4" />}>
      {allowed ? (
        <Row ctx={ctx} s="advanced" k="customCss" label="Feuille de style" wide>
          <textarea aria-label="Feuille de style personnalisée" className="input min-h-48 font-mono text-xs" spellCheck={false} maxLength={12000} placeholder={'.card { border-width: 2px; }\nh1 { letter-spacing: -0.02em; }'}
            value={(ctx.draft.advanced?.customCss as string | undefined) ?? ''} onChange={(e) => (e.target.value ? setVal(ctx, 'advanced', 'customCss', e.target.value) : unset(ctx, 'advanced', 'customCss'))} />
        </Row>
      ) : <p className="text-sm text-slate-500"><Lock className="mr-1 inline size-3.5" />Non autorisé par la plateforme.</p>}
    </Panel>
    <Panel title="Sauvegarde de la configuration" desc="Exportez votre marque pour la réutiliser sur un autre établissement du même réseau." icon={<Download className="size-4" />}>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-secondary" onClick={exportJson}><Download className="size-4" />Exporter (JSON)</button>
        <input ref={file} type="file" accept="application/json,.json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) importJson(f); e.target.value = ''; }} />
        <button type="button" className="btn-secondary" onClick={() => file.current?.click()}><Upload className="size-4" />Importer</button>
      </div>
    </Panel>
  </>);
}

function PermissionsTab(ctx: Ctx) {
  const items: [string, string, string][] = [
    ['schoolBranding', 'Personnalisation par les établissements', 'Interrupteur général : sans lui, tous les établissements portent la marque de la plateforme.'],
    ['schoolColors', 'Couleurs', 'Couleur principale, accent, fonds.'],
    ['schoolLogos', 'Logos et images', 'Logo, icône, favicon, image de connexion, signature, cachet.'],
    ['schoolFonts', 'Polices', ''],
    ['schoolLogin', 'Page de connexion', 'Mise en page et textes.'],
    ['schoolDocuments', 'Documents PDF', 'En-tête, signataire, pied de page, filigrane.'],
    ['schoolCommunications', 'SMS et e-mails', 'Expéditeur SMS et signatures.'],
    ['customDomains', 'Domaines personnalisés', 'Ex. parents.mon-ecole.ml, avec certificat HTTPS automatique.'],
    ['hidePoweredBy', 'Masquer « Propulsé par Kalanjɛ »', ''],
    ['customCss', 'CSS personnalisé', 'Réservé aux établissements accompagnés : peut dégrader l’affichage.'],
  ];
  return (
    <Panel title="Ce que chaque établissement peut personnaliser" desc="Utile pour un réseau d’écoles qui impose une identité commune, ou un revendeur." icon={<ShieldCheck className="size-4" />}>
      <div className="space-y-2">{items.map(([k, l, h]) => <Toggle key={k} ctx={ctx} s="permissions" k={k} label={l} hint={h} />)}</div>
    </Panel>
  );
}

function DomainsTab({ allowed }: { allowed: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [domain, setDomain] = useState('');
  const q = useQuery({ queryKey: ['domains', activeSchoolId()], queryFn: () => api.get<Domain[]>('/branding/domains') });
  const add = useMutation({ mutationFn: () => api.post('/branding/domains', { domain }), onSuccess: () => { setDomain(''); qc.invalidateQueries({ queryKey: ['domains'] }); } });
  const verify = useMutation({ mutationFn: (id: string) => api.post<{ verified: boolean; found: number }>(`/branding/domains/${id}/verify`),
    onSuccess: (r) => { toast(r.verified ? 'success' : 'error', r.verified ? 'Domaine vérifié : le certificat HTTPS sera émis à la première visite.' : 'Enregistrement TXT introuvable pour l’instant (la propagation DNS peut prendre jusqu’à 24 h).'); qc.invalidateQueries({ queryKey: ['domains'] }); } });
  const del = useMutation({ mutationFn: (id: string) => api.del(`/branding/domains/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ['domains'] }) });
  const copy = (t: string) => navigator.clipboard?.writeText(t).then(() => toast('success', 'Copié'));
  if (!allowed) return <Panel title="Domaine personnalisé"><p className="text-sm text-slate-500"><Lock className="mr-1 inline size-3.5" />Non activé par la plateforme.</p></Panel>;
  return (
    <Panel title="Domaine personnalisé" desc="Vos parents se connectent sur votre propre adresse (ex. parents.mon-ecole.ml) avec votre marque. Le certificat HTTPS est émis automatiquement après vérification." icon={<Globe className="size-4" />}>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <input aria-label="Domaine personnalisé" className="input" placeholder="parents.mon-ecole.ml" value={domain} onChange={(e) => setDomain(e.target.value.trim().toLowerCase())} />
        <button className="btn-primary shrink-0" disabled={!domain || add.isPending}>Ajouter</button>
      </form>
      <ErrorBox error={add.error} />
      <div className="mt-4 space-y-3">
        {q.data?.map((d) => (
          <div key={d.id} className="rounded-xl border border-slate-200 p-4">
            <div className="flex items-center gap-2">
              <Globe className="size-4 text-slate-500" /><span className="font-medium text-slate-900">{d.domain}</span>
              {d.verifiedAt ? <Badge tone="green"><CheckCircle2 className="mr-1 size-3" />Vérifié</Badge> : <Badge tone="amber"><Clock className="mr-1 size-3" />En attente</Badge>}
              <div className="ml-auto flex gap-1">
                {!d.verifiedAt && <button className="btn-secondary px-2.5 py-1 text-xs" disabled={verify.isPending} onClick={() => verify.mutate(d.id)}>Vérifier</button>}
                <button className="btn-ghost px-2 py-1 text-red-600" title="Supprimer" onClick={() => del.mutate(d.id)}><Trash2 className="size-4" /></button>
              </div>
            </div>
            {!d.verifiedAt && (
              <div className="mt-3 space-y-2 text-xs">
                <p className="text-slate-600">Chez votre fournisseur de domaine, créez ces deux enregistrements :</p>
                {[['CNAME', d.dns.cname.name, d.dns.cname.value], ['TXT', d.dns.txt.name, d.dns.txt.value]].map(([t, n, v]) => (
                  <div key={t} className="grid grid-cols-[3.5rem_1fr_1fr_auto] items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 font-mono">
                    <span className="font-sans font-semibold text-slate-500">{t}</span><span className="truncate">{n}</span><span className="truncate">{v}</span>
                    <button className="text-slate-500 hover:text-slate-700" title="Copier" onClick={() => copy(v)}><Copy className="size-3.5" /></button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
        {q.data?.length === 0 && <p className="text-sm text-slate-500">Aucun domaine pour le moment.</p>}
      </div>
    </Panel>
  );
}

function HistoryTab({ scope, onRestored }: { scope: string; onRestored: (r: { version: number }) => void }) {
  const q = useQuery({ queryKey: ['branding', 'history', scope, activeSchoolId()], queryFn: () => api.get<{ id: string; version: number; createdAt: string; sections: string[] }[]>(`/branding/history?scope=${scope}`) });
  const restore = useMutation({ mutationFn: (id: string) => api.post<{ version: number }>(`/branding/restore/${id}?scope=${scope}`, { scope }), onSuccess: onRestored });
  const names: Record<string, string> = { identity: 'identité', colors: 'couleurs', typography: 'polices', shape: 'formes', assets: 'images', login: 'connexion', documents: 'documents', communications: 'SMS/e-mails', pwa: 'application', advanced: 'CSS', permissions: 'droits' };
  return (
    <Panel title="Historique des versions" desc="Chaque enregistrement crée une version. Restaurer en crée une nouvelle : rien n’est jamais perdu." icon={<History className="size-4" />}>
      {q.isLoading ? <Spinner /> : (
        <ol className="relative space-y-3 border-l border-slate-200 pl-5">
          {q.data?.map((h, i) => (
            <li key={h.id} className="relative">
              <span className={`absolute -left-[1.6rem] top-1.5 size-2.5 rounded-full ring-4 ring-white ${i === 0 ? 'bg-brand-600' : 'bg-slate-300'}`} />
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium text-slate-900">Version {h.version}</span>{i === 0 && <Badge tone="green">En ligne</Badge>}
                <span className="text-xs text-slate-500">{fmtDateTime(h.createdAt)}</span>
                {i > 0 && <button className="btn-ghost ml-auto px-2 py-1 text-xs" disabled={restore.isPending} onClick={() => restore.mutate(h.id)}><RotateCcw className="size-3.5" />Restaurer</button>}
              </div>
              <div className="mt-1 text-xs text-slate-500">{h.sections.length ? h.sections.map((s) => names[s] ?? s).join(' · ') : 'Marque par défaut'}</div>
            </li>
          ))}
          {q.data?.length === 0 && <li className="text-sm text-slate-500">Aucune version enregistrée.</li>}
        </ol>
      )}
    </Panel>
  );
}

// ─── Accessibilité ──────────────────────────────────────────────
function A11y({ colors }: { colors: Theme['colors'] }) {
  const checks = accessibilityOf(colors);
  const bad = checks.filter((c) => !c.ok);
  return (
    <div className={`rounded-xl border p-3 text-xs ${bad.length ? 'border-amber-200 bg-amber-50' : 'border-emerald-200 bg-emerald-50'}`}>
      <div className={`mb-1.5 flex items-center gap-1.5 font-semibold ${bad.length ? 'text-amber-800' : 'text-emerald-800'}`}>
        {bad.length ? <AlertTriangle className="size-3.5" /> : <CheckCircle2 className="size-3.5" />}
        {bad.length ? `Lisibilité : ${bad.length} point${bad.length > 1 ? 's' : ''} à revoir` : 'Lisibilité conforme (WCAG AA)'}
      </div>
      <ul className="space-y-0.5">
        {checks.map((c) => <li key={c.id} className="flex justify-between gap-2 text-slate-600"><span>{c.label}</span><span className={`font-mono ${c.ok ? 'text-emerald-700' : 'font-semibold text-amber-700'}`}>{c.ratio.toFixed(1)}:1 {c.ok ? '✓' : `< ${c.min}`}</span></li>)}
      </ul>
    </div>
  );
}

// ─── Aperçus ────────────────────────────────────────────────────
function Preview({ theme, eff, view, sms }: { theme: Theme; eff: Eff; view: string; sms?: SmsInfo }) {
  const style = { ...themeVars(theme), fontFamily: 'var(--font-sans)', fontSize: `${(theme.typography.baseSize / 14) * 16}px` } as CSSProperties;
  return (
    <div style={style} className="overflow-hidden rounded-2xl bg-app-bg ring-1 ring-slate-200">
      {view === 'console' && <ConsolePreview t={theme} />}
      {view === 'login' && (
        <div className="h-[30rem] overflow-hidden">
          <div className="h-[60rem] w-[200%] origin-top-left scale-50">
            <AuthShell preview theme={theme} title="Connexion" subtitle="Espace direction, scolarité et enseignants">
              <div className="space-y-4"><div><div className="label">E-mail ou téléphone</div><div className="input text-slate-500">direction@ecole.ml</div></div><div><div className="label">Mot de passe</div><div className="input">••••••••••</div></div><div className="btn-primary w-full">Se connecter</div></div>
            </AuthShell>
          </div>
        </div>
      )}
      {view === 'parent' && <ParentPreview t={theme} />}
      {view === 'document' && <DocumentPreview t={theme} eff={eff} />}
      {view === 'sms' && <SmsPreview t={theme} eff={eff} sms={sms} />}
    </div>
  );
}

function Mark({ t, className = 'size-7', dark = true }: { t: Theme; className?: string; dark?: boolean }) {
  const src = (dark ? t.assets.logoOnDark ?? t.assets.logo : t.assets.logo) ?? (t.identity.productName === 'Kalanjɛ' ? '/logo.svg' : null);
  return src ? <img src={src} alt="" className={`${className} object-contain`} /> : <div className={`${className} grid place-items-center rounded-lg bg-accent text-[10px] font-bold text-on-accent`}>{t.identity.shortName.slice(0, 2).toUpperCase()}</div>;
}

function ConsolePreview({ t }: { t: Theme }) {
  return (
    <div className="flex h-[30rem] text-[13px]">
      <div className="flex w-40 shrink-0 flex-col bg-sidebar p-3 text-sidebar-fg">
        <div className="mb-4 flex items-center gap-2"><Mark t={t} /><span className="truncate font-semibold font-heading">{t.identity.shortName}</span></div>
        {['Tableau de bord', 'Élèves', 'Classes', 'Notes', 'Absences', 'Annonces', 'Frais'].map((l, i) => (
          <div key={l} className={`relative mb-0.5 rounded-lg px-2 py-1.5 ${i === 1 ? 'bg-sidebar-active font-medium text-sidebar-active-fg' : 'text-sidebar-muted'}`}>{i === 1 && <span className="absolute inset-y-1 left-0 w-0.5 rounded-full bg-accent" />}{l}</div>
        ))}
      </div>
      <div className="min-w-0 flex-1 p-4">
        <div className="mb-3 flex items-center justify-between"><h3 className="text-lg font-semibold text-slate-900">Élèves</h3><span className="btn-primary px-2.5 py-1 text-xs">+ Inscrire</span></div>
        <div className="mb-3 grid grid-cols-3 gap-2">
          {[['Élèves', '412'], ['Présence', '96 %'], ['Recouvré', '78 %']].map(([l, v]) => (
            <div key={l} className="card p-2.5"><div className="text-[10px] uppercase tracking-wide text-slate-500">{l}</div><div className="text-lg font-semibold text-slate-900">{v}</div></div>
          ))}
        </div>
        <div className="card overflow-hidden">
          {[['DIARRA Awa', '10e A', 'Inscrite', 'green'], ['TRAORÉ Moussa', '10e A', 'Retard', 'amber'], ['KEÏTA Fanta', '11e S', 'Inscrite', 'green'], ['COULIBALY Issa', '12e L', 'Impayé', 'red']].map(([n, c, s, tone]) => (
            <div key={n} className="flex items-center gap-2 border-b border-slate-100 px-3 py-2 last:border-0">
              <span className="grid size-6 place-items-center rounded-full bg-brand-100 text-[10px] font-semibold text-brand-700">{n[0]}</span>
              <span className="flex-1 truncate text-slate-800">{n}</span><span className="text-slate-500">{c}</span>
              <span className="rounded-full px-2 py-0.5 text-[10px] font-medium" style={{ background: `color-mix(in srgb, var(--color-${tone === 'green' ? 'success' : tone === 'amber' ? 'warning' : 'danger'}) 14%, white)`, color: tone === 'green' ? '#065f46' : tone === 'amber' ? '#92400e' : '#991b1b' }}>{s}</span>
            </div>
          ))}
        </div>
        <div className="mt-3 flex gap-2"><span className="btn-secondary px-2.5 py-1 text-xs">Annuler</span><span className="btn-accent px-2.5 py-1 text-xs">Mise en avant</span><span className="ml-auto text-xs text-brand-600 underline">Voir tout</span></div>
      </div>
    </div>
  );
}

function ParentPreview({ t }: { t: Theme }) {
  return (
    <div className="grid h-[30rem] place-items-center p-4">
      <div className="h-full w-60 overflow-hidden rounded-[2rem] bg-app-bg shadow-lg ring-8 ring-slate-900">
        <div className="relative overflow-hidden bg-sidebar px-4 pb-10 pt-6 text-sidebar-fg">
          <BogolanPattern opacity={0.08} />
          <div className="relative flex items-center gap-2"><Mark t={t} className="size-6" /><span className="text-sm font-semibold font-heading">{t.identity.shortName}</span></div>
          <div className="relative mt-3 text-[11px] opacity-80">{t.login.welcomeParent}</div>
        </div>
        <div className="relative -mt-7 space-y-2 px-3 text-[11px]">
          <div className="card p-3">
            <div className="flex items-center gap-2"><span className="grid size-8 place-items-center rounded-full bg-brand-600 text-xs font-semibold text-on-brand">AD</span><div><div className="font-semibold text-slate-900">Awa DIARRA</div><div className="text-slate-500">10e année A</div></div><span className="ml-auto rounded-full bg-gold-50 px-2 py-0.5 font-semibold text-gold-700">14,6</span></div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {['Notes', 'Devoirs', 'Absences', 'Frais'].map((l) => <div key={l} className="card p-2.5"><div className="mb-1 size-5 rounded-md bg-brand-50 ring-1 ring-brand-100" /><div className="font-medium text-slate-700">{l}</div></div>)}
          </div>
          <div className="card p-2.5"><div className="font-medium text-slate-800">Nouvelle note — Mathématiques</div><div className="text-slate-500">Devoir n° 2 : <span className="font-semibold text-brand-700">16/20</span></div></div>
          <div className="btn-primary w-full py-1.5 text-[11px]">Payer par Mobile Money</div>
        </div>
      </div>
    </div>
  );
}

function DocumentPreview({ t, eff }: { t: Theme; eff: Eff }) {
  const d = eff.documents as { headerStyle: string; color: string | null; footerText: string; signatoryName: string; signatoryTitle: string; showLogo: boolean; watermark: string | null };
  const color = d.color ?? t.colors.primary;
  const school = t.school?.name ?? 'Lycée Privé L’Excellence';
  const logo = d.showLogo && t.assets.logo ? <img src={t.assets.logo} className="size-9 object-contain" alt="" /> : null;
  const sig = assetUrl(eff.assets.signature), stamp = assetUrl(eff.assets.stamp);
  return (
    <div className="grid h-[30rem] place-items-center bg-slate-200 p-4">
      <div className="relative flex aspect-[1/1.414] h-full flex-col overflow-hidden bg-white text-[8px] text-slate-700 shadow-lg" style={{ fontFamily: 'Helvetica, Arial, sans-serif' }}>
        {d.watermark && <div className="pointer-events-none absolute inset-0 grid place-items-center"><span className="-rotate-[35deg] text-5xl font-bold uppercase" style={{ color, opacity: 0.07 }}>{d.watermark}</span></div>}
        {d.headerStyle === 'classic' ? (
          <div className="px-5 pt-4 text-center">
            {logo && <div className="mb-1 flex justify-center">{logo}</div>}
            <div className="text-[10px] font-bold uppercase" style={{ color }}>{school}</div>
            <div className="text-slate-500">Bamako · {t.school?.motto ?? 'Travail · Rigueur · Réussite'}</div>
            <div className="mt-1.5 border-t-2 pt-0.5" style={{ borderColor: color }}><div className="border-t" style={{ borderColor: color }} /></div>
            <div className="mt-2 text-[10px] font-bold text-slate-900">BULLETIN DE NOTES</div><div className="text-slate-500">1er trimestre · 2026-2027</div>
          </div>
        ) : (
          <div className={`flex items-center gap-2 px-5 py-3 ${d.headerStyle === 'band' ? 'text-white' : 'border-b-2'}`} style={d.headerStyle === 'band' ? { background: color } : { borderColor: color }}>
            {logo}
            <div className="flex-1"><div className="text-[10px] font-bold uppercase">{school}</div><div className="opacity-80">Bamako · +223 20 22 33 44</div></div>
            <div className="text-right"><div className="text-[10px] font-bold" style={d.headerStyle === 'band' ? {} : { color }}>BULLETIN DE NOTES</div><div className="opacity-80">1er trimestre</div></div>
          </div>
        )}
        <div className="flex-1 px-5 py-3">
          <div className="mb-2 rounded p-1.5" style={{ background: `color-mix(in srgb, ${color} 8%, white)` }}>Élève : <b>DIARRA Awa</b> · Matricule LPE-2026-014 · Classe : 10e A</div>
          {['Mathématiques', 'Français', 'Physique-Chimie', 'Histoire-Géographie', 'Anglais', 'SVT'].map((m, i) => (
            <div key={m} className="flex border-b border-slate-100 py-1"><span className="flex-1">{m}</span><span className="w-10 text-right">{[16, 13.5, 15, 12, 17, 14][i].toString().replace('.', ',')}</span><span className="w-8 text-right text-slate-500">×{[4, 4, 3, 2, 2, 2][i]}</span></div>
          ))}
          <div className="mt-2 font-bold" style={{ color }}>Moyenne générale : 14,62 / 20 · Rang : 3e / 42</div>
          <div className="mt-4 flex justify-between">
            <div className="w-24 text-center text-slate-500">Le professeur principal</div>
            <div className="relative w-28 text-center"><div className="text-slate-500">{d.signatoryTitle}</div>
              {stamp && <img src={stamp} alt="" className="absolute left-6 top-2 size-12 object-contain opacity-80" />}
              {sig && <img src={sig} alt="" className="relative mx-auto mt-1 h-7 object-contain" />}
              {d.signatoryName && <div className="mt-1 font-bold text-slate-800">{d.signatoryName}</div>}
            </div>
          </div>
        </div>
        <div className="px-5 pb-3 text-center text-[7px] text-slate-500">{[d.footerText, t.identity.showPoweredBy ? `Document généré par ${t.identity.productName}` : null].filter(Boolean).join('  ·  ')}</div>
      </div>
    </div>
  );
}

function SmsPreview({ t, eff, sms }: { t: Theme; eff: Eff; sms?: SmsInfo }) {
  const draft = eff.communications as { smsSender: string; smsSignature: string };
  // Ce que reçoivent réellement les familles : tant que le nom n'est pas approuvé, expéditeur de la plateforme + signature de l'école
  const pending = !!sms && !sms.senderApproved && draft.smsSender === sms.desiredSender;
  const c = pending ? { smsSender: sms!.sender, smsSignature: draft.smsSignature || sms!.signature } : draft;
  const msgs = ['Nouvelle note — Awa : Mathématiques · Devoir n° 2 : 16/20', 'Absence — Moussa était absent ce matin (8 h). Merci de justifier dans l’application.', 'Paiement reçu — 75 000 FCFA (reçu R2026-C-000214). Reste à payer : 25 000 FCFA.'];
  return (
    <div className="grid h-[30rem] place-items-center p-4">
      <div className="flex h-full w-60 flex-col overflow-hidden rounded-[2rem] bg-white shadow-lg ring-8 ring-slate-900">
        <div className="border-b border-slate-100 bg-slate-50 px-3 py-3 text-center"><div className="mx-auto mb-1 grid size-9 place-items-center rounded-full bg-slate-300 text-xs font-semibold text-white">{(c.smsSender || '?').slice(0, 1)}</div><div className="text-xs font-semibold text-slate-900">{c.smsSender || '—'}</div><div className="text-[10px] text-slate-500">{pending ? `« ${draft.smsSender} » en attente d’approbation` : 'Expéditeur SMS'}</div></div>
        <div className="flex-1 space-y-2 p-3">
          {msgs.map((m) => <div key={m} className="max-w-[85%] rounded-2xl rounded-bl-sm bg-slate-100 px-3 py-2 text-[11px] text-slate-800">{m}{c.smsSignature ? ` — ${c.smsSignature}` : ''}</div>)}
        </div>
        <div className="px-3 pb-3 text-center text-[10px] text-slate-500">Marque : {t.identity.shortName}</div>
      </div>
    </div>
  );
}
