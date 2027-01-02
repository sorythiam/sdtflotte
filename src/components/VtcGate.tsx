import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { money } from '../domain/format';
import { METIER_PAYE_LABEL, OFFER, offerQuote, type MetierPaye } from '../domain/pricing';
import { activeTariff, canTryMetier, metierActive } from '../domain/saas';
import { useData } from '../state/DataContext';

const PITCH: Record<MetierPaye, string> = {
  vtc: 'Confiez vos véhicules à des chauffeurs Yango, Heetch ou Uber contre un versement chaque jour travaillé, en location simple ou en location-vente. Yoon Fleet suit les versements, calcule les retards, prépare les relances WhatsApp et répartit les dépenses entre vous et le chauffeur.',
  tourisme: 'Vendez vos excursions et navettes à la place, au tarif adulte et enfant ou au prix unique, avec le planning des sorties, les places vendues et une facture par client.',
};

/**
 * Un métier payant (VTC, excursions) hors de l'abonnement : on le présente, avec son prix,
 * l'ajout à l'abonnement et l'essai de 7 jours. Les données restent consultables en lecture seule
 * (et exportables depuis Rapports) : rien n'est supprimé.
 */
export function MetierGate({ metier, children }: { metier: MetierPaye; children: ReactNode }) {
  const { session, now, can, data, store, setSession, toast } = useData();
  const org = session!.org;
  const [readOnly, setReadOnly] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (metierActive(org, metier, now)) return <>{children}</>;
  const kept = metier === 'vtc' ? data.vtc_contracts.length : data.departures.length;
  const unit = offerQuote({ vehicles: org.vehicleQuota, metiers: [metier], billing: 'annuel', tariff: activeTariff(org, now), now }).lines.find((l) => l.metier === metier)!;
  const tryable = can() && canTryMetier(org, metier, now);

  async function tryIt() {
    setError(null);
    try {
      await store.startMetierTrial(metier);
      setSession(await store.session());
      toast(`${METIER_PAYE_LABEL[metier]} : essai de ${OFFER.metierTrialDays} jours commencé.`);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (readOnly)
    return (
      <>
        <p className="notice no-print" role="status">
          Lecture seule : {METIER_PAYE_LABEL[metier]} n’est pas dans votre abonnement. Vos données restent consultables ici et exportables depuis Rapports.{' '}
          {can() && <Link to="/abonnement#modifier">Ajouter ce métier</Link>}
        </p>
        <fieldset disabled className="read-only-zone">{children}</fieldset>
      </>
    );

  return (
    <section className="card" style={{ maxWidth: 640, margin: '24px auto' }}>
      <span className="badge badge-muted" style={{ alignSelf: 'flex-start' }}>Métier non inclus</span>
      <h1 style={{ margin: 0 }}>{METIER_PAYE_LABEL[metier]}</h1>
      <p style={{ margin: 0 }}>{PITCH[metier]}</p>
      <p style={{ margin: 0 }}>
        <strong style={{ fontFamily: 'var(--font-display)', fontSize: 22, color: 'var(--atlantique)' }}>
          {unit.included ? 'Inclus' : `+ ${money(unit.unitMonthHt)} HT`}
        </strong>{!unit.included && ' par mois sur 12 mois, au forfait, quel que soit le nombre de chauffeurs ou de sorties.'}
      </p>
      {kept > 0 && (
        <p className="small muted" style={{ margin: 0 }}>
          Vos données sont conservées. <button type="button" className="btn-link" onClick={() => setReadOnly(true)}>Les consulter en lecture seule</button>
        </p>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {can() ? (
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <Link className="btn btn-primary" to={org.paidUntil && org.offre ? '/abonnement#modifier' : '/abonnement#payer'}>Ajouter à mon abonnement</Link>
          {tryable && <button type="button" className="btn" onClick={() => void tryIt()}>Essayer {OFFER.metierTrialDays} jours</button>}
        </div>
      ) : (
        <p className="small muted" style={{ margin: 0 }}>Demandez à l’administrateur du compte d’ajouter ce métier dans Paramètres › Abonnement.</p>
      )}
    </section>
  );
}

/** Le métier Chauffeurs VTC (raccourci historique des routes). */
export function VtcGate({ children }: { children: ReactNode }) {
  return <MetierGate metier="vtc">{children}</MetierGate>;
}
