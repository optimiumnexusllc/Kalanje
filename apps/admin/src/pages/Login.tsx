import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { KeyRound, LogIn } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { api, getSession, setSession } from '../lib/api';
import { ErrorBox, Field } from '../components/ui';
import { AuthShell } from '../components/AuthShell';
import { useBrand } from '../lib/brand';

function Shell({ children, title, subtitle }: { children: React.ReactNode; title: string; subtitle: string }) {
  return <AuthShell theme={useBrand()} title={title} subtitle={subtitle}>{children}</AuthShell>;
}

export function LoginPage() {
  const { login, verifyMfa } = useAuth();
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const nav = useNavigate();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<'login' | 'forgot' | 'reset'>('login');
  const [code, setCode] = useState('');
  const [info, setInfo] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      if (mfaToken) { await verifyMfa(mfaToken, mfaCode); nav('/'); }
      else if (mode === 'login') { const r = await login(identifier, password); if ('mfaToken' in r) setMfaToken(r.mfaToken); else nav('/'); }
      else if (mode === 'forgot') { await api.post('/auth/forgot-password', { identifier }); setInfo('Un code à 6 chiffres vous a été envoyé par SMS ou e-mail.'); setMode('reset'); }
      else { await api.post('/auth/reset-password', { identifier, code, newPassword: password }); setInfo('Mot de passe modifié. Vous pouvez vous connecter.'); setMode('login'); setPassword(''); }
    } catch (err) { setError(err); } finally { setBusy(false); }
  };

  return (
    <Shell title={mode === 'login' ? 'Connexion' : 'Mot de passe oublié'} subtitle={mode === 'login' ? 'Espace direction, scolarité et enseignants' : 'Recevez un code de réinitialisation'}>
      {mfaToken ? (
        <form onSubmit={submit} className="space-y-4">
          <ErrorBox error={error} />
          <p className="text-sm text-slate-600">Saisissez le code à 6 chiffres affiché par votre application d’authentification (Google Authenticator, Microsoft Authenticator, Aegis…).</p>
          <input aria-label="Code à 6 chiffres" className="input text-center font-mono text-2xl tracking-[0.5em]" autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={mfaCode} onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, ''))} />
          <button className="btn-primary w-full" disabled={busy || mfaCode.length !== 6}>Valider</button>
          <button type="button" className="w-full text-sm text-slate-500 hover:underline" onClick={() => { setMfaToken(null); setMfaCode(''); }}>Annuler</button>
        </form>
      ) : (
      <form onSubmit={submit} className="space-y-4">
        {info && <div className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{info}</div>}
        <ErrorBox error={error} />
        <Field label="E-mail ou téléphone"><input className="input" autoFocus value={identifier} onChange={(e) => setIdentifier(e.target.value)} placeholder="direction@ecole.ml ou +223…" required /></Field>
        {mode === 'reset' && <Field label="Code reçu"><input className="input font-mono tracking-widest" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} required /></Field>}
        {mode !== 'forgot' && <Field label={mode === 'reset' ? 'Nouveau mot de passe (10 caractères min., lettres et chiffres)' : 'Mot de passe'}><input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={mode === 'reset' ? 10 : 1} /></Field>}
        <button className="btn-primary w-full" disabled={busy}>{mode === 'login' ? <><LogIn className="size-4" />Se connecter</> : mode === 'forgot' ? 'Envoyer le code' : 'Changer le mot de passe'}</button>
        <button type="button" className="w-full text-center text-sm text-brand-600 hover:underline" onClick={() => { setMode(mode === 'login' ? 'forgot' : 'login'); setError(null); setInfo(''); }}>
          {mode === 'login' ? 'Mot de passe oublié ?' : 'Retour à la connexion'}
        </button>
      </form>
      )}
    </Shell>
  );
}

export function ChangePasswordPage() {
  const { refreshUser, logout } = useAuth();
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
      const s = getSession();
      if (s) setSession({ ...s, ...r });
      await refreshUser();
      nav('/');
    } catch (err) { setError(err); }
  };
  return (
    <Shell title="Choisissez votre mot de passe" subtitle="Pour votre sécurité, remplacez le mot de passe provisoire.">
      <form onSubmit={submit} className="space-y-4">
        <ErrorBox error={error} />
        <Field label="Mot de passe provisoire"><input className="input" type="password" value={cur} onChange={(e) => setCur(e.target.value)} required /></Field>
        <Field label="Nouveau mot de passe" hint="10 caractères minimum, lettres et chiffres"><input className="input" type="password" minLength={10} value={next} onChange={(e) => setNext(e.target.value)} required /></Field>
        <Field label="Confirmation"><input className="input" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required /></Field>
        <button className="btn-primary w-full"><KeyRound className="size-4" />Enregistrer</button>
        <button type="button" className="w-full text-sm text-slate-500 hover:underline" onClick={logout}>Se déconnecter</button>
      </form>
    </Shell>
  );
}
