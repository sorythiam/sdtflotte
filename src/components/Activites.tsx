import { useState } from 'react';
import { Link } from 'react-router-dom';
import { pluriel } from '../domain/format';
import { METIER_LABEL, METIERS, metiersEnCours, type Metier } from '../domain/metiers';
import { useData } from '../state/DataContext';
import { useMetier } from '../state/useMetier';

const WHAT: Record<Metier, string> = {
  location: 'Réservations, clients, devis, demandes en ligne, tarifs et factures.',
  vtc: 'Versements journaliers des chauffeurs, contrats, caisse et propriétaires.',
  tourisme: 'Excursions, navettes et leur planning, avec les places vendues.',
};

/** « Mes activités » : quels métiers le menu affiche, et lequel est le principal. Aucun prix ici. */
export function Activites() {
  const { session, store, setSession, toast, data, now, can } = useData();
  const { visible, principal } = useMetier();
  const org = session!.org;
  const editable = can('direction');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Aucun métier choisi (comptes d'avant) : tout est affiché.
  const shown: Metier[] = visible ? METIERS.filter((m) => visible.has(m)) : [...METIERS];
  const enabled: Metier[] = (org.activites ?? []).filter((a): a is Metier => METIERS.includes(a as Metier));
  const main: Metier = principal ?? (org.activite as Metier | null) ?? 'location';
  const busyMetiers = org.demoMetier ? [] : metiersEnCours(data, now);

  function inProgress(m: Metier): string {
    if (m === 'location') {
      const n = data.reservations.filter((r) => r.status === 'reservee' || r.status === 'en_cours').length;
      return pluriel(n, 'réservation à venir ou en cours', 'réservations à venir ou en cours');
    }
    if (m === 'vtc') return pluriel(data.vtc_contracts.filter((c) => c.status === 'actif' || c.status === 'suspendu').length, 'contrat VTC actif', 'contrats VTC actifs');
    return pluriel(data.departures.filter((d) => (d.status === 'ouverte' || d.status === 'confirmee') && Date.parse(d.end) >= now.getTime()).length, 'sortie à venir', 'sorties à venir');
  }

  async function save(list: Metier[], p: Metier, msg: string) {
    setError(null);
    setBusy(true);
    try {
      await store.setActivites(list, list.includes(p) ? p : list[0]);
      setSession(await store.session());
      toast(msg);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Enregistrement impossible.');
    } finally {
      setBusy(false);
    }
  }

  function toggle(m: Metier) {
    const on = shown.includes(m);
    if (!on) return save([...new Set([...(enabled.length ? enabled : shown), m])], main, `${METIER_LABEL[m]} : ajouté au menu.`);
    if (shown.length <= 1) return setError('Gardez au moins une activité dans le menu.');
    if (busyMetiers.includes(m)) return setError(`Impossible de retirer « ${METIER_LABEL[m]} » : ${inProgress(m)}. Terminez-les ou annulez-les d’abord.`);
    const list = shown.filter((x) => x !== m);
    return save(list, m === main ? list[0] : main, `${METIER_LABEL[m]} : retiré du menu.`);
  }

  return (
    <section className="card" aria-labelledby="activites">
      <h2 id="activites">Mes activités</h2>
      <p className="small muted" style={{ marginTop: 0 }}>
        Le menu, l’accueil et le guide n’affichent que vos activités. Vos données sont conservées. Vous pouvez remettre cette activité à tout moment.
      </p>
      {!visible && <p className="small" style={{ marginTop: 0 }}>Toutes les activités sont affichées aujourd’hui.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <ul className="act-cards">
        {METIERS.map((m) => {
          const on = shown.includes(m);
          return (
            <li key={m} className={`act-card${on ? ' on' : ''}`}>
              <div className="grow">
                <strong>{METIER_LABEL[m]}</strong>
                {on && m === main && <span className="badge badge-success" style={{ marginLeft: 8 }}>Principale</span>}
                {!on && <span className="badge badge-muted" style={{ marginLeft: 8 }}>Masquée</span>}
                <div className="small muted">{WHAT[m]}</div>
                {on && busyMetiers.includes(m) && <div className="small">En cours : {inProgress(m)}</div>}
              </div>
              {editable && (
                <div className="act-actions">
                  <button type="button" className={`btn btn-sm${on ? '' : ' btn-dark'}`} disabled={busy} onClick={() => void toggle(m)}>
                    {on ? 'Retirer du menu' : 'Afficher dans le menu'}
                  </button>
                  {on && m !== main && shown.length > 1 && (
                    <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => void save([...new Set([...(enabled.length ? enabled : shown), m])], m, `${METIER_LABEL[m]} : activité principale.`)}>
                      En faire l’activité principale
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {!editable && <p className="small muted" style={{ marginBottom: 0 }}>Seuls l’administrateur et la direction peuvent changer les activités.</p>}
      <p className="small muted" style={{ marginBottom: 0 }}>L’activité principale ouvre l’accueil et occupe la barre du bas sur téléphone. <Link to="/">Retour à l’accueil</Link></p>
    </section>
  );
}
