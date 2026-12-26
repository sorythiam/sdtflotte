import { useMetier } from '../state/useMetier';
import { Activites } from '../components/Activites';
import { BillingSettingsForm } from '../components/BillingSettingsForm';
import { BookingSettingsForm } from '../components/BookingSettingsForm';
import { ContractSettingsForm } from '../components/ContractSettingsForm';
import { LogoCard } from '../components/LogoCard';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CURRENCIES, toCurrencyCode, type CurrencyCode } from '../domain/currency';
import type { CurrencyStatus } from '../data/store';
import { Link, NavLink, useNavigate, useParams } from 'react-router-dom';
import { subscriptionStatus, subStateLabel } from '../domain/saas';
import { ErrorBox, roleLabel } from '../components/ui';
import { dateLong } from '../domain/format';
import { PLAN_INFO } from '../domain/pricing';
import { COUNTRIES } from '../domain/countries';
import { useData } from '../state/DataContext';

const countries: [string, string][] = [...COUNTRIES, ['MA', 'Maroc']];


/** Rubriques des paramètres, chacune avec son adresse. Contrats, paiements et réservation en ligne : location seulement. */
const RUBRIQUES: { key: string; label: string; to: string; location?: boolean }[] = [
  { key: 'entreprise', label: 'Entreprise', to: '/parametres' },
  { key: 'contrats', label: 'Contrats', to: '/parametres/contrats', location: true },
  { key: 'paiements', label: 'Paiements et factures', to: '/parametres/paiements', location: true },
  { key: 'reservation', label: 'Réservation en ligne', to: '/parametres/reservation', location: true },
  { key: 'activites', label: 'Mes activités', to: '/parametres/activites', location: true },
  { key: 'notifications', label: 'Notifications', to: '/parametres/notifications' },
  { key: 'compte', label: 'Mon compte', to: '/parametres/compte' },
];

export function Settings() {
  const { session, store, setSession, toast, data, now, can } = useData();
  const { rubrique = 'entreprise' } = useParams();
  const { shows } = useMetier();
  const go = useNavigate();
  const dirty = useRef(false);
  const [leaving, setLeaving] = useState<string | null>(null);
  useEffect(() => {
    dirty.current = false;
    setLeaving(null);
  }, [rubrique]);
  async function switchMode(mode: 'location' | 'interne') {
    if ((session?.org.fleetMode ?? 'location') === mode) return;
    try {
      await store.setFleetMode(mode);
      setSession(await store.session());
      toast(mode === 'interne' ? 'Mode flotte interne activé : demandes de véhicule et carnet de bord.' : 'Mode location activé.');
    } catch (e) {
      toast((e as Error).message);
    }
  }
  const admin = can();
  const org = session!.org;

  // ---- entreprise
  const [name, setName] = useState(org.name);
  const [country, setCountry] = useState(org.country);
  const [orgError, setOrgError] = useState<string | null>(null);
  async function saveOrg(e: FormEvent) {
    e.preventDefault();
    setOrgError(null);
    try {
      await store.updateOrganization({ name, country });
      setSession(await store.session());
      toast('Entreprise mise à jour');
    } catch (err) {
      setOrgError((err as Error).message);
    }
  }

  // ---- abonnement
  const activeVehicles = data.vehicles.filter((v) => !v.outOfService).length;
  const sub = subscriptionStatus(org, now);
  const trialDays = sub.state === 'essai' ? sub.daysLeft : null;

  // ---- mot de passe
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [pwError, setPwError] = useState<string | null>(null);
  async function changePw(e: FormEvent) {
    e.preventDefault();
    setPwError(null);
    if (pw !== pw2) return setPwError('Les deux mots de passe ne correspondent pas.');
    try {
      await store.changePassword(pw);
      setPw('');
      setPw2('');
      toast('Mot de passe modifié');
    } catch (err) {
      setPwError((err as Error).message);
    }
  }

  const interne = org.fleetMode === 'interne';
  // Compte sans la location dans son menu : la réservation en ligne ne le concerne pas (l'adresse reste ouverte).
  const rubriques = RUBRIQUES.filter((r) => !(interne && r.location) && !(r.key === 'reservation' && !shows('location') && rubrique !== 'reservation'));
  const current = rubriques.find((r) => r.key === rubrique) ?? rubriques[0];

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Paramètres</h1>
          <p className="muted small">{org.name}</p>
        </div>
      </header>

      <div className="settings-layout">
        <nav className="settings-nav no-print" aria-label="Rubriques des paramètres">
          {rubriques.map((r) => (
            <NavLink key={r.key} to={r.to} end className={({ isActive }) => (isActive ? 'on' : undefined)}
              onClick={(e) => {
                // Rubrique non enregistrée : on avertit avant de la quitter.
                if (dirty.current && r.key !== current.key) {
                  e.preventDefault();
                  setLeaving(r.to);
                }
              }}>
              {r.label}
            </NavLink>
          ))}
        </nav>
        <div className="stack settings-body" style={{ gap: 'var(--space-6)' }} onInput={() => { dirty.current = true; }} onSubmit={() => { dirty.current = false; }}>
          {leaving && (
            <div className="notice stack" role="alertdialog" aria-label="Modifications non enregistrées">
              <strong>Modifications non enregistrées dans cette rubrique.</strong>
              <div className="row">
                <button type="button" className="btn btn-dark" onClick={() => setLeaving(null)}>Rester et enregistrer</button>
                <button type="button" className="btn btn-ghost" onClick={() => { dirty.current = false; const to = leaving; setLeaving(null); go(to); }}>Quitter sans enregistrer</button>
              </div>
            </div>
          )}
          {current.key === 'activites' && <Activites />}
          {current.key === 'entreprise' && (
            <>
          <section className="card" aria-labelledby="entreprise">
            <h2 id="entreprise">Entreprise</h2>
            <form className="stack" onSubmit={saveOrg}>
              <label className="field">
                Nom affiché sur les contrats
                <input required minLength={2} maxLength={120} value={name} disabled={!admin} onChange={(e) => setName(e.target.value)} />
              </label>
              <label className="field">
                Pays
                <select value={country} disabled={!admin} onChange={(e) => setCountry(e.target.value)}>
                  {countries.map(([c, l]) => <option key={c} value={c}>{l}</option>)}
                </select>
              </label>
              <ErrorBox error={orgError} />
              {admin ? (
                <button className="btn btn-dark" disabled={name.trim() === org.name && country === org.country}>Enregistrer</button>
              ) : (
                <span className="hint">Seul un administrateur peut modifier l’entreprise.</span>
              )}
            </form>
            <CurrencyCard />
          </section>
          <section className="card" aria-labelledby="metier">
            <h2 id="metier">Utilisation de la flotte</h2>
            <p className="small muted" style={{ marginTop: 0 }}>
              {org.fleetMode === 'interne'
                ? 'Flotte interne : vos véhicules sont mis à disposition de vos employés, sur demande validée par leur responsable. Clients, contrats, cautions et tarifs sont masqués.'
                : 'Location : vous louez vos véhicules à des clients, avec contrats, cautions et paiements.'}
            </p>
            {can('direction') ? (
              <div className="row" role="group" aria-label="Utilisation de la flotte">
                <button type="button" className={`btn${org.fleetMode !== 'interne' ? ' btn-dark' : ''}`} aria-pressed={org.fleetMode !== 'interne'} onClick={() => void switchMode('location')}>Location à des clients</button>
                <button type="button" className={`btn${org.fleetMode === 'interne' ? ' btn-dark' : ''}`} aria-pressed={org.fleetMode === 'interne'} onClick={() => void switchMode('interne')}>Flotte interne de l’entreprise</button>
              </div>
            ) : <span className="hint">Seule la direction peut changer ce réglage.</span>}
          </section>
          <LogoCard editable={admin} />
          <section className="card" aria-labelledby="abonnement">
            <h2 id="abonnement">Abonnement</h2>
            <div className="kpis" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
              <div>
                <div className="kpi-label">Formule</div>
                <div className="kpi-value" style={{ fontSize: 24, lineHeight: '32px' }}>{PLAN_INFO[org.plan].label}</div>
                <div className="small muted">
                  {trialDays !== null ? `Essai gratuit, ${trialDays} jour(s) restant(s)` : subStateLabel[sub.state][0]}
                  {sub.until && org.paidUntil ? `, jusqu’au ${dateLong(sub.until)}` : ''}
                </div>
              </div>
              <div>
                <div className="kpi-label">Véhicules</div>
                <div className="kpi-value" style={{ fontSize: 24, lineHeight: '32px' }}>
                  {activeVehicles} / {org.vehicleQuota}
                </div>
                <div style={{ height: 8, background: 'var(--sable)', borderRadius: 4, marginTop: 6 }} aria-hidden="true">
                  <div
                    style={{
                      height: 8,
                      borderRadius: 4,
                      width: `${Math.min(100, (activeVehicles / Math.max(1, org.vehicleQuota)) * 100)}%`,
                      background: activeVehicles >= org.vehicleQuota ? 'var(--danger)' : 'var(--atlantique)',
                    }}
                  />
                </div>
              </div>
              {trialDays !== null && org.trialEndsAt && !org.paidUntil && (
                <div>
                  <div className="kpi-label">Fin de l’essai</div>
                  <div className="kpi-value" style={{ fontSize: 20, lineHeight: '32px' }}>{dateLong(org.trialEndsAt)}</div>
                </div>
              )}
            </div>
            {can('direction') && (
              <Link className={`btn${admin ? ' btn-primary' : ''}`} to="/abonnement" style={{ alignSelf: 'flex-start' }}>
                {admin ? (org.paidUntil ? 'Renouveler ou changer de formule' : 'Choisir ma formule et payer en ligne') : 'Voir l’abonnement et les factures'}
              </Link>
            )}
          </section>
            </>
          )}
          {current.key === 'contrats' && <ContractSettingsForm editable={admin} />}
          {current.key === 'paiements' && <BillingSettingsForm editable={admin} />}
          {current.key === 'reservation' && <BookingSettingsForm editable={admin} />}
          {current.key === 'notifications' && (
          <section className="card" aria-labelledby="notifications">
            <h2 id="notifications">Notifications</h2>
            <label className="row" style={{ alignItems: 'flex-start', gap: 'var(--space-3)', flexWrap: 'nowrap' }}>
              <input
                type="checkbox"
                checked={session!.dailyDigest}
                onChange={async (e) => {
                  const on = e.target.checked;
                  try {
                    await store.setDailyDigest(on);
                    setSession(await store.session());
                    toast(on ? 'Récapitulatif du matin activé' : 'Récapitulatif du matin désactivé');
                  } catch (err) {
                    toast((err as Error).message);
                  }
                }}
                style={{ width: 18, height: 18, marginTop: 2, flex: 'none' }}
              />
              <span>
                <strong>Recevoir le récapitulatif des alertes par email</strong>
                <br />
                <span className="small muted">
                  Chaque matin à 7 h, à {session!.userEmail}, seulement s’il y a quelque chose à signaler pour votre profil :
                  retards, départs et retours du jour, documents à renouveler, soldes impayés, cautions à rendre.
                </span>
              </span>
            </label>
          </section>
          )}
          {current.key === 'compte' && (
          <section className="card" aria-labelledby="compte">
            <h2 id="compte">Mon compte</h2>
            <p className="small" style={{ margin: 0 }}>
              {session!.userEmail}
              <br />
              <span className="muted">Profil : {roleLabel[session!.role]}</span>
            </p>
            {store.mode === 'demo' ? (
              <p className="hint" style={{ margin: 0 }}>Le changement de mot de passe n’existe pas en mode démo.</p>
            ) : (
              <form className="stack" onSubmit={changePw}>
                <label className="field">
                  Nouveau mot de passe
                  <input type="password" autoComplete="new-password" minLength={8} required value={pw} onChange={(e) => setPw(e.target.value)} />
                </label>
                <label className="field">
                  Confirmer
                  <input type="password" autoComplete="new-password" minLength={8} required value={pw2} onChange={(e) => setPw2(e.target.value)} />
                </label>
                <ErrorBox error={pwError} />
                <button className="btn">Changer le mot de passe</button>
              </form>
            )}
          </section>
          )}
        </div>
      </div>
    </>
  );
}

/**
 * Devise de l'entreprise : modifiable jusqu'à la première opération avec un montant (ces montants ne
 * seraient pas convertis). Le changement remplace la grille de tarifs d'exemple par celle de la nouvelle devise.
 */
function CurrencyCard() {
  const { session, store, setSession, refresh, toast, can } = useData();
  const [status, setStatus] = useState<CurrencyStatus | null>(null);
  const cur = toCurrencyCode(session?.org.currency);
  const [choice, setChoice] = useState<CurrencyCode>(cur);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    store.currencyStatus().then((s) => live && setStatus(s), () => live && setStatus({ locked: true, ratesModified: false }));
    return () => {
      live = false;
    };
  }, [store, cur]);
  const info = CURRENCIES[cur];

  async function apply(confirm: boolean) {
    setError(null);
    setBusy(true);
    try {
      await store.changeCurrency(choice, confirm);
      setConfirming(false);
      setSession(await store.session());
      await refresh();
      toast(`Devise changée : ${CURRENCIES[choice].name}. Les tarifs d’exemple ont été remis dans cette devise.`);
    } catch (e) {
      if ((e as Error).message === 'TARIFS_MODIFIES') setConfirming(true);
      else setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!status) return null;
  return (
    <div className="stack" style={{ borderTop: '1px solid var(--sable-line)', paddingTop: 'var(--space-4)' }}>
      <p style={{ margin: 0 }}>
        <strong>Devise : {info.label}</strong> ({info.name.replace(/ \(.*\)$/, '')}).{' '}
        <span className="muted">{status.locked ? 'Devise fixée depuis votre première opération.' : 'Modifiable jusqu’à votre première opération.'}</span>
      </p>
      {!status.locked && can() && (
        <>
          <div className="row" style={{ alignItems: 'flex-end' }}>
            <label className="field" style={{ flex: 1 }}>
              Nouvelle devise
              <select value={choice} onChange={(e) => { setChoice(e.target.value as CurrencyCode); setConfirming(false); }}>
                {Object.values(CURRENCIES).map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
              </select>
            </label>
            {!confirming && <button type="button" className="btn" disabled={busy || choice === cur} onClick={() => void apply(false)}>{busy ? 'Un instant…' : 'Changer la devise'}</button>}
          </div>
          {confirming && (
            <div className="notice stack" role="alert">
              <span>Vos tarifs seront remplacés par des tarifs d’exemple, dans la nouvelle devise.</span>
              <div className="row">
                <button type="button" className="btn btn-dark" disabled={busy} onClick={() => void apply(true)}>{busy ? 'Un instant…' : 'Remplacer mes tarifs et changer'}</button>
                <button type="button" className="btn btn-ghost" onClick={() => setConfirming(false)}>Annuler</button>
              </div>
            </div>
          )}
          <ErrorBox error={error} />
        </>
      )}
    </div>
  );
}
