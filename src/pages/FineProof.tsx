import { Link, useParams } from 'react-router-dom';
import { contractSettings } from '../domain/contract';
import { HOLDER_LABEL, whoHad } from '../domain/fines';
import { dateLong, dateTime, money } from '../domain/format';
import { ID_TYPES } from '../domain/verification';
import { useData } from '../state/DataContext';

const blank = '……………………';

/** Preuve de l'utilisateur du véhicule à l'heure de l'infraction, et désignation du conducteur. */
export function FineProof() {
  const { id } = useParams();
  const { data, session, now } = useData();
  const f = data.fines.find((x) => x.id === id);
  if (!f || !session) return <div className="card"><p>Amende introuvable.</p><Link to="/amendes">Retour aux amendes</Link></div>;
  const org = session.org;
  const s = contractSettings(org.name, org.contract);
  const v = data.vehicles.find((x) => x.id === f.vehicleId);
  const r = f.reservationId ? data.reservations.find((x) => x.id === f.reservationId) : undefined;
  const c = r ? data.clients.find((x) => x.id === r.clientId) : undefined;
  const vtc = f.vtcContractId ? data.vtc_contracts.find((x) => x.id === f.vtcContractId) : undefined;
  const trip = f.tripId ? data.vehicle_trips.find((x) => x.id === f.tripId) : undefined;
  const dep = r ? data.inspections.find((i) => i.reservationId === r.id && i.kind === 'depart') : undefined;
  const ret = r ? data.inspections.find((i) => i.reservationId === r.id && i.kind === 'retour') : undefined;
  const driverId = vtc?.driverId ?? trip?.driverId ?? (r?.withDriver ? r.driverId : null) ?? null;
  const driver = driverId ? data.drivers.find((d) => d.id === driverId) : undefined;
  const holder = whoHad(f.vehicleId, f.occurredAt, {
    reservations: data.reservations, inspections: data.inspections, clients: data.clients, drivers: data.drivers,
    vtc_contracts: data.vtc_contracts, vtc_adjustments: data.vtc_adjustments, trips: data.vehicle_trips, departures: data.departures,
  }, now).find((h) => (f.reservationId && h.reservationId === f.reservationId) || (f.vtcContractId && h.vtcContractId === f.vtcContractId) || (f.tripId && h.tripId === f.tripId) || (f.departureId && h.departureId === f.departureId));

  return (
    <>
      <header className="page-head no-print">
        <div>
          <span className="small muted"><Link to="/amendes">Amendes</Link> › Preuve</span>
          <h1>Preuve et désignation du conducteur</h1>
        </div>
        <div className="row">
          <Link className="btn" to="/amendes">Retour aux amendes</Link>
          <button className="btn btn-dark" onClick={() => window.print()}>Imprimer ou enregistrer en PDF</button>
        </div>
      </header>
      <p className="hint no-print" style={{ marginTop: 0 }}>
        À joindre à la refacturation, ou à remettre à l’administration pour désigner le conducteur si l’avis est adressé au titulaire de la carte grise. Joignez le contrat signé{r ? ' et l’état des lieux' : ''}.
      </p>

      <article className="paper">
        <header className="ct-head">
          <div>
            <h2 style={{ margin: 0 }}>Désignation du conducteur</h2>
            <p style={{ margin: '4px 0 0' }}><strong>{s.legalName || org.name}</strong>{s.address ? `, ${s.address}` : ''}{s.city ? `, ${s.city}` : ''}</p>
            {s.registration && <p className="small" style={{ margin: 0 }}>{s.registration}</p>}
          </div>
          <div style={{ textAlign: 'right' }}>
            <strong>{f.reference ? `PV n° ${f.reference}` : 'Avis de contravention'}</strong>
            <div className="small">Édité le {now.toLocaleDateString('fr-FR')}</div>
          </div>
        </header>

        <section>
          <h3>L’infraction</h3>
          <dl className="facts">
            <div><dt>Véhicule</dt><dd><strong>{v?.plate}</strong> · {v?.brand} {v?.model}</dd></div>
            <div><dt>Date et heure</dt><dd><strong>{dateTime(f.occurredAt)}</strong></dd></div>
            <div><dt>Lieu</dt><dd>{f.place ?? blank}</dd></div>
            <div><dt>Nature</dt><dd>{f.offence ?? blank}</dd></div>
            <div><dt>Montant</dt><dd>{money(f.amount)}{f.dueOn ? `, à régler avant le ${dateLong(f.dueOn)}` : ''}</dd></div>
          </dl>
        </section>

        <section>
          <h3>Le conducteur désigné</h3>
          {f.holderKind === 'inconnu' ? <p>Aucune location, sortie ni contrat ne couvre l’heure de l’infraction. Conducteur : {blank}</p> : (
            <dl className="facts">
              <div><dt>Nom</dt><dd><strong>{f.holderName}</strong> · {HOLDER_LABEL[f.holderKind]}</dd></div>
              {f.holderPhone && <div><dt>Téléphone</dt><dd>{f.holderPhone}</dd></div>}
              {c && f.holderKind === 'client' && (
                <>
                  <div><dt>{c.idType ? ID_TYPES.find(([k]) => k === c.idType)?.[1] : 'Pièce d’identité'}</dt><dd>{c.idNumber ?? blank}</dd></div>
                  <div><dt>Permis</dt><dd>{c.licenseNumber ?? blank}{c.licenseCategory ? `, catégorie ${c.licenseCategory}` : ''}</dd></div>
                  <div><dt>Adresse</dt><dd>{[c.address, c.city].filter(Boolean).join(', ') || blank}</dd></div>
                </>
              )}
              {driver && f.holderKind !== 'client' && (
                <>
                  <div><dt>Permis</dt><dd>{driver.licenseNumber ?? blank}{driver.licenseCategory ? `, catégorie ${driver.licenseCategory}` : ''}</dd></div>
                  {driver.idNumber && <div><dt>Pièce d’identité</dt><dd>{driver.idNumber}</dd></div>}
                  {driver.address && <div><dt>Adresse</dt><dd>{driver.address}</dd></div>}
                </>
              )}
            </dl>
          )}
        </section>

        <section>
          <h3>Ce qui le prouve</h3>
          {holder ? <p>{holder.proof}</p> : <p className="small muted">Le document d’origine a été modifié depuis : vérifiez la période ci-dessous.</p>}
          {r && (
            <dl className="facts">
              <div><dt>Contrat de location</dt><dd>{r.number}, client {c?.name}</dd></div>
              <div><dt>Remise des clés</dt><dd>{dateTime(dep?.doneAt ?? r.start)}{dep ? ' (état des lieux signé)' : ''}</dd></div>
              <div><dt>Retour</dt><dd>{ret ? `${dateTime(ret.doneAt)} (état des lieux)` : r.status === 'en_cours' ? 'Location toujours en cours' : `${dateTime(r.end)} (prévu au contrat)`}</dd></div>
            </dl>
          )}
          {vtc && (
            <dl className="facts">
              <div><dt>Contrat VTC</dt><dd>{vtc.number}{vtc.platform ? `, ${vtc.platform}` : ''}</dd></div>
              <div><dt>Depuis le</dt><dd>{dateLong(vtc.startDate)}{vtc.endDate ? ` jusqu’au ${dateLong(vtc.endDate)}` : ''}</dd></div>
              <div><dt>Équipe</dt><dd>{vtc.shift ? (vtc.shift === 'relais' ? 'Relais' : vtc.shift === 'jour' ? 'Jour (6 h - 18 h)' : 'Nuit (18 h - 6 h)') : 'Seul chauffeur du véhicule'}</dd></div>
              <div><dt>Signé le</dt><dd>{vtc.signedAt ? dateTime(vtc.signedAt) : 'Non signé à l’écran'}</dd></div>
            </dl>
          )}
          {trip && (
            <dl className="facts">
              <div><dt>Carnet de bord</dt><dd>{trip.purpose}, vers {trip.destination}</dd></div>
              <div><dt>Départ</dt><dd>{dateTime(trip.startedAt)} à {trip.kmStart.toLocaleString('fr-FR')} km</dd></div>
              <div><dt>Retour</dt><dd>{trip.endedAt ? `${dateTime(trip.endedAt)} à ${trip.kmEnd?.toLocaleString('fr-FR')} km` : 'Non rentré'}</dd></div>
            </dl>
          )}
        </section>

        <section>
          <p>Je soussigné(e) {blank}, agissant pour {s.legalName || org.name}, propriétaire ou loueur du véhicule {v?.plate}, certifie que le véhicule était confié à la personne désignée ci-dessus à la date et à l’heure de l’infraction.</p>
        </section>
        <section className="ct-sign">
          <div><span className="small">Fait à {s.city || blank}, le {blank}<br />Signature et cachet</span></div>
          <div><span className="small">Reconnu par le conducteur désigné (facultatif)<br />Signature</span></div>
        </section>
      </article>
    </>
  );
}
