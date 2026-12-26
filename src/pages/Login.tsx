import { TRIAL_DAYS } from '../domain/saas';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ErrorBox, Logo } from '../components/ui';
import { useData } from '../state/DataContext';
import { CheckEmail } from './Trial';
import { AuthShell } from '../components/AuthShell';

// Connexion, invitation et mot de passe oublié. L'inscription a son propre parcours : /essai.

export function Login() {
  const { store, setSession, setStaffEmail } = useData();
  const params = new URLSearchParams(window.location.search);
  const invited = params.has('invitation');
  const [tab, setTab] = useState<'login' | 'join'>(invited ? 'join' : 'login');
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Lien « mot de passe oublié » des e-mails : ouvre directement la réinitialisation.
  const [forgot, setForgot] = useState(params.has('oubli'));
  const [sent, setSent] = useState(false);
  // Inscription acceptée, adresse à confirmer : écran « Ouvrez votre e-mail » (ce n'est pas une erreur).
  const [checkEmail, setCheckEmail] = useState<string | null>(null);
  const demo = store.mode === 'demo';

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
      <AuthShell title="Mot de passe oublié" narrow topRight={invited ? undefined : <>Pas encore de compte ? <Link to="/essai">Essai gratuit {TRIAL_DAYS} jours</Link></>}>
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
      </AuthShell>
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (tab === 'login') await store.signIn(email, password);
      else {
        const res = await store.signUp(email, password, '', '');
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
    <AuthShell title="Connexion à Yoon Fleet" narrow headingVisible={false} logoOnMobile={false} topRight={invited ? undefined : <>Pas encore de compte ? <Link to="/essai">Essai gratuit {TRIAL_DAYS} jours</Link></>}>
        <div className="brand au-mobile-only" style={{ justifyContent: 'center' }}>
          <Logo inverse={false} size={44} />
          <span className="brand-word" style={{ color: 'var(--atlantique)', fontSize: 28 }}>
            yoon <span style={{ color: 'var(--ocre-text)' }}>fleet</span>
          </span>
        </div>
        <p className="muted small au-mobile-only" style={{ margin: 0, textAlign: 'center' }}>
          Gestion de flotte et location de véhicules
        </p>
        <p className="au-desk-only au-login-title" aria-hidden="true">Connexion</p>
        <div className="tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'login'} onClick={() => setTab('login')}>
            Se connecter
          </button>
          {invited ? (
            <button type="button" role="tab" aria-selected={tab === 'join'} onClick={() => setTab('join')}>
              Rejoindre mon équipe
            </button>
          ) : (
            <Link to="/essai" className="tab-link">Essai gratuit<span className="lbl-long">{`\u00a0${TRIAL_DAYS} jours`}</span></Link>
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
          <label className="field">
            Email
            <input type="email" required={!demo} autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label className="field">
            Mot de passe
            <span className="pw-input">
              <input
                type={demo || showPw ? 'text' : 'password'}
                required
                minLength={demo ? 1 : 8}
                autoComplete={tab === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              {!demo && <button type="button" className="pw-toggle" aria-pressed={showPw} onClick={() => setShowPw(!showPw)}>{showPw ? 'Masquer' : 'Afficher'}</button>}
            </span>
            {tab !== 'login' && !demo && <span className="hint">8 caractères minimum</span>}
          </label>
          {tab === 'login' && !demo && (
            <button type="button" className="link-button small" style={{ alignSelf: 'flex-start' }} onClick={() => { setForgot(true); setError(null); }}>
              Mot de passe oublié ?
            </button>
          )}
          <ErrorBox error={error} />
          <button className="btn btn-primary" disabled={busy}>
            {busy ? 'Un instant…' : tab === 'login' ? 'Se connecter' : 'Créer mon compte'}
          </button>
        </form>
        <span aria-hidden="true" className="dash-rule" style={{ width: 96, alignSelf: 'center', height: 4 }} />
        <p className="xs muted" style={{ margin: 0, textAlign: 'center' }}>© {new Date().getFullYear()} Yoon Fleet. Tous droits réservés.</p>
    </AuthShell>
  );
}

