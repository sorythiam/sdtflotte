import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { COUNTRIES } from '../domain/countries';
import { CURRENCIES, currencyForCountry } from '../domain/currency';
import { internationalDigits, phoneLooksComplete, PHONE_RULES } from '../domain/booking';
import { TRIAL_DAYS, VTC_MODULE } from '../domain/saas';
import type { Activite } from '../domain/types';
import { utmFrom } from '../domain/platform';
import { markNewSpace } from '../lib/newSpace';
import { startAdTracking, trackLead } from '../lib/tracking';
import { ErrorBox } from '../components/ui';
import { ACTIVITY_SENTENCE, AuthShell } from '../components/AuthShell';
import { useData } from '../state/DataContext';

// Parcours d'essai en trois adresses : /essai (activité et pays), /essai/coordonnees, /essai/email.
// Chaque étape est une page vue dans les statistiques de Vercel ; le bouton retour revient à l'étape
// précédente sans perdre la saisie (gardée le temps de la visite, sauf le mot de passe, gardé en mémoire).

const SUPPORT_WA = (import.meta.env.VITE_SUPPORT_WHATSAPP as string | undefined)?.replace(/\D/g, '') || null;
const DRAFT_KEY = 'yoonfleet-essai';

export const ACTIVITES: { id: Activite; label: string; sub: string }[] = [
  { id: 'location', label: 'Location de véhicules', sub: 'Agence de location, avec ou sans chauffeur' },
  { id: 'vtc', label: 'Véhicules VTC', sub: 'Véhicules confiés à des chauffeurs Yango, Heetch ou Uber' },
  { id: 'tourisme', label: 'Tourisme', sub: 'Excursions, navettes et transferts' },
  { id: 'interne', label: 'Flotte d’entreprise', sub: 'Véhicules de service, ONG, institution' },
];
const isActivite = (v: string | null): v is Activite => !!v && ACTIVITES.some((a) => a.id === v);

interface Draft {
  activite: Activite | null;
  country: string;
  orgName: string;
  phone: string;
  email: string;
  waOptin: boolean;
}
let password = '';

function loadDraft(): Draft {
  const empty: Draft = { activite: null, country: '', orgName: '', phone: '', email: '', waOptin: false };
  try {
    return { ...empty, ...(JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? '{}') as Partial<Draft>) };
  } catch {
    return empty;
  }
}
function saveDraft(d: Draft) {
  try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(d));
  } catch {
    /* navigation privée : la saisie reste en mémoire */
  }
}

function useDraft() {
  const [d, setD] = useState<Draft>(loadDraft);
  const update = (patch: Partial<Draft>) =>
    setD((cur) => {
      const next = { ...cur, ...patch };
      saveDraft(next);
      return next;
    });
  return [d, update] as const;
}

/** Titre de l'onglet et titre lu par les lecteurs d'écran, propres à chaque étape. */
function useStepTitle(title: string) {
  useEffect(() => {
    const before = document.title;
    document.title = `${title} · Yoon Fleet`;
    return () => {
      document.title = before;
    };
  }, [title]);
}

/** Balises publicitaires chargées après l'affichage, pour ne pas ralentir la page. */
function useLateAdTracking() {
  useEffect(() => {
    const w = window as Window & { requestIdleCallback?: (cb: () => void) => number };
    const t = w.requestIdleCallback ? w.requestIdleCallback(() => startAdTracking()) : window.setTimeout(startAdTracking, 1500);
    return () => {
      if (!w.requestIdleCallback) window.clearTimeout(t);
    };
  }, []);
}

const isNetworkError = (err: unknown) =>
  (typeof navigator !== 'undefined' && navigator.onLine === false) || /failed to fetch|networkerror|load failed|network request failed|fetch/i.test(String((err as Error)?.message ?? err));

function Shell({ step, title, activite, children }: { step: string | null; title: string; activite?: Activite | null; children: ReactNode }) {
  useStepTitle(title);
  return (
    <AuthShell
      title={title}
      step={step}
      sentence={activite ? ACTIVITY_SENTENCE[activite] : undefined}
      showNext
      topRight={<>Déjà un compte ? <a href="/?connexion=1">Se connecter</a></>}
    >
      {children}
    </AuthShell>
  );
}

/** Lien `/?essai=1` des anciennes publicités : vers /essai, en gardant les paramètres de campagne. */
export function trialRedirectTarget(search: string): string {
  const q = new URLSearchParams(search);
  const mode = q.get('mode');
  q.delete('essai');
  q.delete('mode');
  if (mode === 'entreprise' && !q.has('activite')) q.set('activite', 'interne');
  const s = q.toString();
  return `/essai${s ? `?${s}` : ''}`;
}

export function Trial() {
  const { pathname, hash } = useLocation();
  useLateAdTracking();
  useEffect(() => {
    // Publicité d'origine, gardée le temps de la visite pour l'attacher à l'inscription.
    const utm = utmFrom(window.location.search);
    try {
      if (utm) sessionStorage.setItem('yoonfleet-utm', utm);
    } catch {
      /* navigation privée */
    }
  }, []);
  // Lien de confirmation expiré ou déjà utilisé : Supabase revient avec #error=… dans l'adresse.
  if (/error_code=|error=access_denied/.test(hash || window.location.hash)) return <ExpiredLink />;
  if (/^\/essai\/coordonnees\/?$/.test(pathname)) return <StepContact />;
  if (/^\/essai\/email\/?$/.test(pathname)) return <StepEmail />;
  return <StepActivity />;
}

function StepActivity() {
  const nav = useNavigate();
  const { search } = useLocation();
  const [d, update] = useDraft();
  const [errors, setErrors] = useState<{ activite?: string; country?: string }>({});
  const actRef = useRef<HTMLInputElement>(null);
  const countryRef = useRef<HTMLSelectElement>(null);

  // Activité passée par la page d'accueil (?activite=vtc…), sans écraser un choix déjà fait.
  useEffect(() => {
    const a = new URLSearchParams(search).get('activite');
    if (isActivite(a) && !d.activite) update({ activite: a });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  // Pays prérempli d'après la connexion ; inconnu ou hors liste : la personne choisit.
  useEffect(() => {
    if (d.country) return;
    let live = true;
    fetch('/api/pays', { headers: { Accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { pays?: string | null } | null) => {
        const c = j?.pays;
        if (live && c && COUNTRIES.some(([code]) => code === c)) update({ country: c });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function next(e: FormEvent) {
    e.preventDefault();
    const err: typeof errors = {};
    if (!d.activite) err.activite = 'Choisissez votre activité.';
    if (!d.country) err.country = 'Choisissez votre pays.';
    setErrors(err);
    if (err.activite) return actRef.current?.focus();
    if (err.country) return countryRef.current?.focus();
    nav({ pathname: '/essai/coordonnees', search });
  }

  const cur = d.country ? CURRENCIES[currencyForCountry(d.country)] : null;
  return (
    <Shell step="Étape 1 sur 2" title="Essai gratuit, votre activité" activite={d.activite}>
      <p className="small muted" style={{ margin: 0 }}>{TRIAL_DAYS} jours gratuits, sans carte bancaire.</p>
      <form className="stack" onSubmit={next} noValidate>
        <fieldset className="act-pick" aria-describedby={errors.activite ? 'err-activite' : undefined}>
          <legend>Vos véhicules servent à</legend>
          {ACTIVITES.map((a, i) => (
            <label key={a.id} className={`mode-opt${d.activite === a.id ? ' on' : ''}`}>
              <input ref={i === 0 ? actRef : undefined} type="radio" name="activite" value={a.id} checked={d.activite === a.id} onChange={() => { update({ activite: a.id }); setErrors({ ...errors, activite: undefined }); }} />
              <span><strong>{a.label}</strong><br /><span className="small muted">{a.sub}</span></span>
            </label>
          ))}
          {errors.activite && <span id="err-activite" className="field-error">{errors.activite}</span>}
        </fieldset>
        {d.activite === 'vtc' && (
          <p className="hint" style={{ margin: 0 }}>
            {VTC_MODULE.label} compris pendant l’essai, puis {VTC_MODULE.monthlyHt.toLocaleString('fr-FR').replace(/\u202f/g, ' ')} FCFA HT par mois.
          </p>
        )}
        <label className="field">
          Pays
          <select ref={countryRef} value={d.country} aria-invalid={!!errors.country} aria-describedby={errors.country ? 'err-country' : undefined}
            onChange={(e) => { update({ country: e.target.value }); setErrors({ ...errors, country: undefined }); }}>
            <option value="">Choisissez votre pays</option>
            {COUNTRIES.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
          </select>
          {errors.country && <span id="err-country" className="field-error">{errors.country}</span>}
          {cur && <span className="hint">Vos tarifs, contrats et factures seront en {cur.name.replace(/ \(.*\)$/, '')} ({cur.label}).</span>}
        </label>
        <button className="btn btn-primary">Continuer</button>
      </form>
      <p className="small muted au-mobile-only" style={{ margin: 0, textAlign: 'center' }}>Déjà un compte ? <a href="/?connexion=1">Se connecter</a></p>
    </Shell>
  );
}

type ContactErrors = { orgName?: string; phone?: string; email?: string; password?: string };

function StepContact() {
  const nav = useNavigate();
  const { search } = useLocation();
  const { store, setSession } = useData();
  const [d, update] = useDraft();
  const [pw, setPw] = useState(password);
  const [show, setShow] = useState(false);
  const [errors, setErrors] = useState<ContactErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const refs = { orgName: useRef<HTMLInputElement>(null), phone: useRef<HTMLInputElement>(null), email: useRef<HTMLInputElement>(null), password: useRef<HTMLInputElement>(null) };

  // Arrivée directe sans activité ni pays : retour à l'étape 1.
  useEffect(() => {
    if (!d.activite || !d.country) nav({ pathname: '/essai', search }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rule = PHONE_RULES[d.country];
  const setPassword = (v: string) => {
    password = v;
    setPw(v);
  };

  function validate(): ContactErrors {
    const e: ContactErrors = {};
    if (d.orgName.trim().length < 2) e.orgName = 'Indiquez le nom de votre entreprise.';
    if (!phoneLooksComplete(d.phone, d.country)) e.phone = 'Ce numéro semble incomplet. Vérifiez les chiffres.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(d.email.trim())) e.email = 'Écrivez l’adresse en entier, par exemple nom@gmail.com.';
    if (pw.length < 8) e.password = 'Il manque des caractères : 8 au minimum.';
    return e;
  }

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setFormError(null);
    const e = validate();
    setErrors(e);
    const first = (['orgName', 'phone', 'email', 'password'] as const).find((k) => e[k]);
    if (first) return refs[first].current?.focus();
    setBusy(true);
    try {
      let source: string | null = null;
      try {
        source = sessionStorage.getItem('yoonfleet-utm');
      } catch {
        /* navigation privée */
      }
      const email = d.email.trim();
      const res = await store.signUp(email, pw, d.orgName.trim(), d.country, {
        contactName: '',
        contactPhone: `+${internationalDigits(d.phone, d.country)}`,
        source,
        currency: currencyForCountry(d.country),
        waOptin: d.waOptin,
        fleetMode: d.activite === 'interne' ? 'interne' : 'location',
        activite: d.activite ?? undefined,
      });
      trackLead();
      if (res.confirmation) {
        nav({ pathname: '/essai/email', search });
        return;
      }
      // Sans confirmation par e-mail (démo) : l'espace s'ouvre tout de suite.
      const s = await store.session();
      if (s) {
        markNewSpace();
        password = '';
        window.history.replaceState(null, '', '/');
        setSession(s);
      } else nav({ pathname: '/essai/email', search });
    } catch (err) {
      if (isNetworkError(err)) setFormError('La connexion a coupé. Vos réponses sont toujours là. Réessayez dès que le réseau revient.');
      // Adresse déjà inscrite : on ne le dit pas ici, l'écran e-mail propose de se connecter.
      else if (/already|déjà/i.test((err as Error).message)) nav({ pathname: '/essai/email', search });
      else setFormError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const fieldErr = (k: keyof ContactErrors) => (errors[k] ? <span id={`err-${k}`} className="field-error">{errors[k]}</span> : null);
  const aria = (k: keyof ContactErrors) => ({ 'aria-invalid': !!errors[k], 'aria-describedby': errors[k] ? `err-${k}` : undefined });
  const clear = (k: keyof ContactErrors) => errors[k] && setErrors({ ...errors, [k]: undefined });

  return (
    <Shell step="Étape 2 sur 2" title="Essai gratuit, vos coordonnées" activite={d.activite}>
      <form className="stack" onSubmit={submit} noValidate>
        <div className="au-grid2">
        <label className="field">
          Nom de votre entreprise
          <input ref={refs.orgName} autoComplete="organization" value={d.orgName} {...aria('orgName')} onChange={(e) => { update({ orgName: e.target.value }); clear('orgName'); }} />
          {fieldErr('orgName')}
        </label>
        <label className="field">
          Numéro WhatsApp
          <span className="phone-input">
            {rule && <span className="phone-cc" aria-hidden="true">+{rule.cc}</span>}
            <input ref={refs.phone} type="tel" inputMode="tel" autoComplete="tel-national" placeholder={rule?.example ?? ''} value={d.phone} {...aria('phone')}
              aria-label={rule ? `Numéro WhatsApp, indicatif +${rule.cc}` : 'Numéro WhatsApp'}
              onChange={(e) => { update({ phone: e.target.value }); clear('phone'); }} />
          </span>
          {fieldErr('phone')}
          <span className="hint">Un conseiller vous appelle pour configurer votre espace avec vous.</span>
        </label>
        <label className="field">
          E-mail
          <input ref={refs.email} type="email" inputMode="email" autoComplete="email" autoCapitalize="off" spellCheck={false} value={d.email} {...aria('email')} onChange={(e) => { update({ email: e.target.value }); clear('email'); }} />
          {fieldErr('email')}
        </label>
        <label className="field">
          Mot de passe
          <span className="pw-input">
            <input ref={refs.password} type={show ? 'text' : 'password'} autoComplete="new-password" value={pw} {...aria('password')} onChange={(e) => { setPassword(e.target.value); clear('password'); }} />
            <button type="button" className="pw-toggle" aria-pressed={show} onClick={() => setShow(!show)}>{show ? 'Masquer' : 'Afficher'}</button>
          </span>
          {fieldErr('password') ?? <span className="hint">8 caractères minimum</span>}
        </label>
        </div>
        <label className="check">
          <input type="checkbox" checked={d.waOptin} onChange={(e) => update({ waOptin: e.target.checked })} />
          <span>J’accepte de recevoir les messages de Yoon Fleet sur WhatsApp pour m’aider à démarrer (facultatif). Je peux répondre STOP à tout moment.</span>
        </label>
        <ErrorBox error={formError} />
        <div className="au-actions">
          <button type="button" className="btn btn-ghost au-desk-only" onClick={() => nav(-1)}>Retour</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Création en cours…' : 'Créer mon espace'}</button>
        </div>
      </form>
      <button type="button" className="btn btn-ghost au-mobile-only" onClick={() => nav(-1)}>Retour</button>
    </Shell>
  );
}

function StepEmail() {
  const nav = useNavigate();
  const [d] = useDraft();
  useEffect(() => {
    if (!d.email) nav('/essai', { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!d.email) return null;
  return <CheckEmail email={d.email} onEdit={() => nav('/essai/coordonnees')} />;
}

/** Après l'inscription : l'adresse doit être confirmée par le lien reçu. Renvoi possible toutes les 60 secondes. */
export function CheckEmail({ email, onEdit }: { email: string; onEdit: () => void }) {
  const { store } = useData();
  const [wait, setWait] = useState(60);
  const [error, setError] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (wait <= 0) return;
    const t = window.setTimeout(() => setWait((w) => w - 1), 1000);
    return () => window.clearTimeout(t);
  }, [wait]);
  async function resend() {
    setError(null);
    setBusy(true);
    try {
      await store.resendConfirmation(email);
      setResent(true);
      setWait(60);
    } catch (err) {
      setError(isNetworkError(err) ? 'La connexion a coupé. Réessayez dès que le réseau revient.' : (err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const gmail = /@(gmail|googlemail)\.com$/i.test(email);
  const help = SUPPORT_WA ? `https://wa.me/${SUPPORT_WA}?text=${encodeURIComponent(`Bonjour, je viens de m'inscrire à Yoon Fleet avec ${email} et je n'ai pas reçu l'e-mail de confirmation.`)}` : null;
  return (
    <Shell step={null} title="Ouvrez votre e-mail" activite={loadDraft().activite}>
      <div className="stack" role="status">
        <p style={{ margin: 0 }}>
          Nous avons envoyé un lien à <strong>{email}</strong>. Ouvrez-le, sur ce téléphone ou un autre appareil : votre espace s’ouvrira directement.
        </p>
        <p className="small muted" style={{ margin: 0 }}>Rien après quelques minutes ? Regardez dans les courriers indésirables ou l’onglet Promotions.</p>
      </div>
      {gmail && <a className="btn btn-primary" href="https://mail.google.com/mail/u/0/#search/yoon+fleet" target="_blank" rel="noreferrer">Ouvrir Gmail</a>}
      <button type="button" className="btn" disabled={busy || wait > 0} onClick={() => void resend()}>
        {busy ? 'Envoi…' : wait > 0 ? `Renvoyer l’e-mail (dans ${wait} s)` : 'Renvoyer l’e-mail'}
      </button>
      {resent && <p className="small" role="status" style={{ margin: 0 }}>Un nouvel e-mail vient de partir.</p>}
      <ErrorBox error={error} />
      <button type="button" className="btn btn-ghost" onClick={onEdit}>Corriger mon adresse</button>
      <p className="small muted" style={{ margin: 0 }}>
        Vous avez déjà un compte avec cette adresse ? <a href={`/?connexion=1&email=${encodeURIComponent(email)}`}>Se connecter</a>
      </p>
      {help && <p className="small muted" style={{ margin: 0 }}>Besoin d’aide ? <a href={help} target="_blank" rel="noreferrer">Écrivez-nous sur WhatsApp</a></p>}
    </Shell>
  );
}

/** Lien de confirmation expiré ou déjà utilisé : on en renvoie un nouveau. */
function ExpiredLink() {
  const { store } = useData();
  const [d] = useDraft();
  const [email, setEmail] = useState(d.email);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function send(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) return setError('Écrivez l’adresse en entier, par exemple nom@gmail.com.');
    setBusy(true);
    try {
      await store.resendConfirmation(email.trim());
      setSent(true);
    } catch (err) {
      setError(isNetworkError(err) ? 'La connexion a coupé. Réessayez dès que le réseau revient.' : (err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Shell step={null} title="Ce lien a expiré" activite={loadDraft().activite}>
      {sent ? (
        <p role="status" style={{ margin: 0 }}>Un nouveau lien vient de partir à <strong>{email.trim()}</strong>. Ouvrez le plus récent.</p>
      ) : (
        <form className="stack" onSubmit={send} noValidate>
          <p style={{ margin: 0 }}>Le lien de confirmation n’est plus valable ou a déjà servi. Recevez-en un nouveau : votre compte est bien enregistré.</p>
          <label className="field">
            E-mail de votre inscription
            <input type="email" inputMode="email" autoComplete="email" autoCapitalize="off" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <ErrorBox error={error} />
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Envoi…' : 'Recevoir un nouveau lien'}</button>
        </form>
      )}
      <p className="small muted" style={{ margin: 0 }}>Déjà confirmé ? <a href="/?connexion=1">Se connecter</a></p>
    </Shell>
  );
}
