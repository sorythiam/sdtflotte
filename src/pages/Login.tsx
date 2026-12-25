import { TRIAL_DAYS } from '../domain/saas';
import { useEffect, useState, type FormEvent } from 'react';
import { utmFrom } from '../domain/platform';
import { COUNTRIES } from '../domain/countries';
import { CURRENCIES, currencyForCountry, type CurrencyCode } from '../domain/currency';
import { startAdTracking, trackLead } from '../lib/tracking';
import { ErrorBox, Logo } from '../components/ui';
import { useData } from '../state/DataContext';

const SUPPORT_WA = (import.meta.env.VITE_SUPPORT_WHATSAPP as string | undefined)?.replace(/\D/g, '') || null;

export function Login() {
  const { store, setSession, setStaffEmail } = useData();
  const params = new URLSearchParams(window.location.search);
  const invited = params.has('invitation');
  // Arrivée depuis une publicité ou le site : on ouvre directement l'inscription.
  const fromAd = params.has('essai');
  const [tab, setTab] = useState<'login' | 'signup' | 'join'>(invited ? 'join' : fromAd ? 'signup' : 'login');
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [fleetMode, setFleetMode] = useState<'location' | 'interne'>(params.get('mode') === 'entreprise' ? 'interne' : 'location');
  const [waOptin, setWaOptin] = useState(false);
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [password, setPassword] = useState('');
  const [orgName, setOrgName] = useState('');
  const [country, setCountry] = useState('SN');
  const [currency, setCurrencyCode] = useState<CurrencyCode>('XOF');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Lien « mot de passe oublié » des e-mails : ouvre directement la réinitialisation.
  const [forgot, setForgot] = useState(params.has('oubli'));
  const [sent, setSent] = useState(false);
  // Inscription acceptée, adresse à confirmer : écran « Ouvrez votre e-mail » (ce n'est pas une erreur).
  const [checkEmail, setCheckEmail] = useState<string | null>(null);
  const demo = store.mode === 'demo';

  useEffect(() => {
    // Publicité d'origine, gardée le temps de la visite pour l'attacher à l'inscription.
    const utm = utmFrom(window.location.search);
    try {
      if (utm) sessionStorage.setItem('yoonfleet-utm', utm);
    } catch {
      /* navigation privée */
    }
    if (!invited) startAdTracking();
  }, [invited]);

  async function sendReset(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await store.requestPasswordReset(email);
      setSent(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (checkEmail) {
    return <CheckEmail email={checkEmail} onEdit={() => setCheckEmail(null)} />;
  }

  if (forgot) {
    return (
      <div className="auth">
        <div className="card">
          <h1 style={{ fontSize: 22, margin: 0 }}>Mot de passe oublié</h1>
          {sent ? (
            <>
              <p style={{ margin: 0 }}>
                Si un compte existe pour <strong>{email}</strong>, un email vient d’être envoyé avec un lien pour choisir un nouveau mot de passe. Le lien est valable une heure.
              </p>
              <p className="small muted" style={{ margin: 0 }}>Rien reçu après quelques minutes ? Regardez dans les courriers indésirables, ou demandez à votre administrateur de vous réinviter.</p>
            </>
          ) : (
            <form className="stack" onSubmit={sendReset}>
              <p className="small muted" style={{ margin: 0 }}>Indiquez l’email de votre compte : vous recevrez un lien pour choisir un nouveau mot de passe.</p>
              <label className="field">
                Email
                <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </label>
              <ErrorBox error={error} />
              <button className="btn btn-primary" disabled={busy}>{busy ? 'Un instant…' : 'Recevoir le lien'}</button>
            </form>
          )}
          <button type="button" className="btn btn-ghost" onClick={() => { setForgot(false); setSent(false); setError(null); }}>Retour à la connexion</button>
        </div>
      </div>
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (tab === 'login') await store.signIn(email, password);
      else {
        if (tab === 'signup' && !demo && contactPhone.replace(/\D/g, '').length < 8) throw new Error('Indiquez votre numéro WhatsApp : notre équipe vous appelle pour vous aider à démarrer.');
        let source: string | null = null;
        try {
          source = sessionStorage.getItem('yoonfleet-utm');
        } catch {
          /* navigation privée */
        }
        const res = await store.signUp(email, password, tab === 'join' ? '' : orgName, country, tab === 'signup' ? { contactName: contactName.trim(), contactPhone: contactPhone.trim(), source, currency, waOptin, fleetMode } : undefined);
        if (tab === 'signup') trackLead();
        if (res.confirmation) {
          setCheckEmail(email.trim());
          return;
        }
      }
      const s = await store.session();
      if (!s && tab === 'login') {
        // Compte de l'équipe Yoon Fleet sans entreprise : directement la console.
        const staff = await store.staffSession();
        if (staff) {
          window.history.replaceState(null, '', '/');
          setStaffEmail(staff);
          return;
        }
      }
      if (!s) {
        await store.signOut();
        throw new Error(
          tab === 'join'
            ? 'Compte créé, mais aucune invitation valide pour cette adresse. Demandez à votre administrateur de vous inviter avec cet email.'
            : 'Votre compte n’est rattaché à aucune entreprise. Demandez une invitation à votre administrateur, ou créez votre entreprise avec « Essai gratuit ».',
        );
      }
      if (invited) window.history.replaceState(null, '', '/');
      setSession(s);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <div className="card">
        <h1 className="sr-only">Connexion à Yoon Fleet</h1>
        <div className="brand" style={{ justifyContent: 'center' }}>
          <Logo inverse={false} size={44} />
          <span className="brand-word" style={{ color: 'var(--atlantique)', fontSize: 28 }}>
            yoon <span style={{ color: 'var(--ocre-text)' }}>fleet</span>
          </span>
        </div>
        <p className="muted small" style={{ margin: 0, textAlign: 'center' }}>
          Gestion de flotte et location de véhicules
        </p>
        <div className="tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'login'} onClick={() => setTab('login')}>
            Se connecter
          </button>
          {invited ? (
            <button type="button" role="tab" aria-selected={tab === 'join'} onClick={() => setTab('join')}>
              Rejoindre mon équipe
            </button>
          ) : (
            <button type="button" role="tab" aria-selected={tab === 'signup'} onClick={() => setTab('signup')}>
              Essai gratuit {TRIAL_DAYS} jours
            </button>
          )}
        </div>
        {demo && (
          <div className="notice">
            <strong>Démo :</strong> n’importe quel email. Le mot de passe choisit le profil :{' '}
            <code>admin</code>, <code>direction</code>, <code>agent</code>, <code>comptable</code>, <code>mecanicien</code> ou <code>employe</code>.
          </div>
        )}
        {tab === 'join' && (
          <p className="small" style={{ margin: 0 }}>
            Vous avez été invité(e) sur Yoon Fleet. Créez votre mot de passe avec l’adresse qui a reçu l’invitation, puis
            confirmez-la depuis l’email reçu.
          </p>
        )}
        <form className="stack" onSubmit={submit}>
          {tab === 'signup' && (
            <fieldset className="mode-pick">
              <legend>Vos véhicules servent à</legend>
              <label className={`mode-opt${fleetMode === 'location' ? ' on' : ''}`}>
                <input type="radio" name="fleet-mode" checked={fleetMode === 'location'} onChange={() => setFleetMode('location')} />
                <span><strong>Les louer</strong><br /><span className="small muted">Agence de location, VTC, tourisme</span></span>
              </label>
              <label className={`mode-opt${fleetMode === 'interne' ? ' on' : ''}`}>
                <input type="radio" name="fleet-mode" checked={fleetMode === 'interne'} onChange={() => setFleetMode('interne')} />
                <span><strong>Mon entreprise</strong><br /><span className="small muted">Véhicules de service, ONG, institution</span></span>
              </label>
            </fieldset>
          )}
          {tab === 'signup' && (
            <div className="grid-2">
              <label className="field">
                Nom de votre entreprise
                <input required minLength={2} value={orgName} onChange={(e) => setOrgName(e.target.value)} />
              </label>
              <label className="field">
                Pays
                <select value={country} onChange={(e) => { setCountry(e.target.value); setCurrencyCode(currencyForCountry(e.target.value)); }}>
                  {COUNTRIES.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                </select>
              </label>
              <label className="field" style={{ gridColumn: '1 / -1' }}>
                Devise
                <select value={currency} onChange={(e) => setCurrencyCode(e.target.value as CurrencyCode)}>
                  {Object.values(CURRENCIES).map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                </select>
                <span className="hint">Tous vos tarifs, contrats et factures seront dans cette devise. Elle ne se change plus ensuite.</span>
              </label>
              <label className="field">
                Votre nom
                <input required={!demo} minLength={2} autoComplete="name" value={contactName} onChange={(e) => setContactName(e.target.value)} />
              </label>
              <label className="field">
                Numéro WhatsApp
                <input type="tel" required={!demo} inputMode="tel" autoComplete="tel" placeholder="77 123 45 67" value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} />
              </label>
              <p className="hint" style={{ gridColumn: '1 / -1', margin: 0 }}>
                Un conseiller Yoon Fleet vous appelle pour configurer votre espace avec vous. Gratuit, sans engagement.
              </p>
              <label className="check" style={{ gridColumn: '1 / -1' }}>
                <input type="checkbox" checked={waOptin} onChange={(e) => setWaOptin(e.target.checked)} />
                <span>J’accepte de recevoir les messages de Yoon Fleet sur WhatsApp pour m’aider à démarrer. Je peux répondre STOP à tout moment.</span>
              </label>
            </div>
          )}
          <label className="field">
            Email
            <input type="email" required={!demo} autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label className="field">
            Mot de passe
            <input
              type={demo ? 'text' : 'password'}
              required
              minLength={demo ? 1 : 8}
              autoComplete={tab === 'login' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            {tab !== 'login' && !demo && <span className="hint">8 caractères minimum</span>}
          </label>
          {tab === 'login' && !demo && (
            <button type="button" className="link-button small" style={{ alignSelf: 'flex-start' }} onClick={() => { setForgot(true); setError(null); }}>
              Mot de passe oublié ?
            </button>
          )}
          <ErrorBox error={error} />
          <button className="btn btn-primary" disabled={busy}>
            {busy ? 'Un instant…' : tab === 'login' ? 'Se connecter' : tab === 'join' ? 'Créer mon compte' : 'Créer mon espace'}
          </button>
        </form>
        <span aria-hidden="true" className="dash-rule" style={{ width: 96, alignSelf: 'center', height: 4 }} />
        <p className="xs muted" style={{ margin: 0, textAlign: 'center' }}>© {new Date().getFullYear()} Yoon Fleet. Tous droits réservés.</p>
      </div>
    </div>
  );
}

/** Après l'inscription : l'adresse doit être confirmée par le lien reçu. Renvoi possible toutes les 60 secondes. */
function CheckEmail({ email, onEdit }: { email: string; onEdit: () => void }) {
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
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const gmail = /@(gmail|googlemail)\.com$/i.test(email);
  const help = SUPPORT_WA ? `https://wa.me/${SUPPORT_WA}?text=${encodeURIComponent(`Bonjour, je viens de m'inscrire à Yoon Fleet avec ${email} et je n'ai pas reçu l'e-mail de confirmation.`)}` : null;
  return (
    <div className="auth">
      <div className="card" role="status">
        <h1 style={{ fontSize: 22, margin: 0 }}>Ouvrez votre e-mail</h1>
        <p style={{ margin: 0 }}>
          Votre compte est créé. Nous avons envoyé un lien à <strong>{email}</strong>. Ouvrez-le pour accéder à votre espace : il sera prêt.
        </p>
        <p className="small muted" style={{ margin: 0 }}>Rien après quelques minutes ? Regardez dans les courriers indésirables ou l’onglet Promotions.</p>
        {gmail && <a className="btn btn-primary" href="https://mail.google.com/mail/u/0/#search/yoon+fleet" target="_blank" rel="noreferrer">Ouvrir Gmail</a>}
        <button type="button" className="btn" disabled={busy || wait > 0} onClick={() => void resend()}>
          {busy ? 'Envoi…' : wait > 0 ? `Renvoyer l’e-mail (dans ${wait} s)` : 'Renvoyer l’e-mail'}
        </button>
        {resent && <p className="small" style={{ margin: 0 }}>Un nouvel e-mail vient de partir.</p>}
        <ErrorBox error={error} />
        <button type="button" className="btn btn-ghost" onClick={onEdit}>Corriger mon adresse</button>
        {help && <p className="small muted" style={{ margin: 0 }}>Besoin d’aide ? <a href={help} target="_blank" rel="noreferrer">Écrivez-nous sur WhatsApp</a></p>}
      </div>
    </div>
  );
}
