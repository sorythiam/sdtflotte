import { useEffect, useState, type FormEvent } from 'react';
import { ErrorBox } from '../components/ui';
import { AuthShell } from '../components/AuthShell';
import { TRIAL_DAYS } from '../domain/saas';
import { useData } from '../state/DataContext';

/** Page ouverte par le lien reçu par email : choisir un nouveau mot de passe. */
export function NewPassword() {
  const { store, setSession } = useData();
  const [ready, setReady] = useState<boolean | null>(null);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);

  useEffect(() => {
    // Le client Supabase lit le jeton dans l'adresse ; on lui laisse un instant.
    const t = window.setTimeout(() => void store.hasRecoverySession().then(setReady), 600);
    return () => window.clearTimeout(t);
  }, [store]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (pw.length < 8) return setError('8 caractères minimum.');
    if (pw !== pw2) return setError('Les deux mots de passe ne sont pas identiques.');
    setBusy(true);
    try {
      await store.changePassword(pw);
      window.history.replaceState(null, '', '/');
      setSession(await store.session());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Nouveau mot de passe" narrow topRight={<>Pas encore de compte ? <a href="/essai">Essai gratuit {TRIAL_DAYS} jours</a></>}>
        {ready === null ? (
          <span className="muted">Vérification du lien…</span>
        ) : !ready ? (
          <>
            <p style={{ margin: 0 }}>Ce lien n’est plus valable : il a expiré ou a déjà servi. Demandez-en un nouveau : il arrive par e-mail en quelques instants.</p>
            <a className="btn btn-primary" href="/?oubli=1">Recevoir un nouveau lien</a>
          </>
        ) : (
          <form className="stack" onSubmit={submit}>
            <label className="field">
              Nouveau mot de passe
              <span className="pw-input">
                <input type={show ? 'text' : 'password'} required minLength={8} autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
                <button type="button" className="pw-toggle" aria-pressed={show} onClick={() => setShow(!show)}>{show ? 'Masquer' : 'Afficher'}</button>
              </span>
              <span className="hint">8 caractères minimum</span>
            </label>
            <label className="field">Confirmer<input type={show ? 'text' : 'password'} required minLength={8} autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></label>
            <ErrorBox error={error} />
            <button className="btn btn-primary" disabled={busy}>{busy ? 'Un instant…' : 'Enregistrer et me connecter'}</button>
          </form>
        )}
    </AuthShell>
  );
}
