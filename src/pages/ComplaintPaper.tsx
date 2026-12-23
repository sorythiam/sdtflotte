import { Link, useParams } from 'react-router-dom';
import { contractSettings } from '../domain/contract';
import { dateLong, dateTime, money, num } from '../domain/format';
import { complaintTimeline, lateText, overdueStatus, secondContact } from '../domain/nonReturn';
import { cautionHeld } from '../domain/rules';
import { ID_TYPES } from '../domain/verification';
import { useData } from '../state/DataContext';

const blank = '……………………';

/** Dossier de non-restitution d'un véhicule, à imprimer et à remettre avec la plainte. */
export function ComplaintPaper() {
  const { id } = useParams();
  const { data, session, now } = useData();
  const r = data.reservations.find((x) => x.id === id);
  if (!r || !session) {
    return <div className="card"><p>Location introuvable.</p><Link to="/reservations">Retour aux réservations</Link></div>;
  }
  const org = session.org;
  const s = contractSettings(org.name, org.contract);
  const v = data.vehicles.find((x) => x.id === r.vehicleId);
  const c = data.clients.find((x) => x.id === r.clientId);
  const dep = data.inspections.find((i) => i.reservationId === r.id && i.kind === 'depart');
  const sc = secondContact(c);
  const st = overdueStatus(r, now);
  const facts = complaintTimeline(r, r.overdueLog ?? [], dep?.doneAt ?? null);
  const held = cautionHeld(r.id, data.payments);
  const idType = c?.idType ? ID_TYPES.find(([k]) => k === c.idType)?.[1] : 'Pièce d’identité';

  return (
    <>
      <header className="page-head no-print">
        <div>
          <span className="small muted"><Link to="/reservations">Réservations et contrats</Link> › <Link to={`/reservations/${r.id}`}>{r.number}</Link> › Dossier de plainte</span>
          <h1>Dossier de plainte</h1>
        </div>
        <div className="row">
          <Link className="btn" to={`/reservations/${r.id}`}>Retour à la location</Link>
          <button className="btn btn-dark" onClick={() => window.print()}>Imprimer ou enregistrer en PDF</button>
        </div>
      </header>
      <p className="hint no-print" style={{ marginTop: 0 }}>
        Apportez ce dossier au commissariat ou à la brigade de gendarmerie avec le contrat signé, l’état des lieux de départ, la copie de la pièce et du permis du client et la carte grise du véhicule. Notez ensuite le numéro du récépissé dans la procédure de non-retour.
      </p>

      <article className="paper">
        <header className="ct-head">
          <div>
            <h2 style={{ margin: 0 }}>Non-restitution d’un véhicule de location</h2>
            <p style={{ margin: '4px 0 0' }}>Exposé des faits à l’appui d’une plainte</p>
          </div>
          <div style={{ textAlign: 'right' }}>
            <strong>Contrat {r.number}</strong>
            <div className="small">Édité le {dateTime(now.toISOString())}</div>
            {st.stage > 0 && <div className="small">Retard : {lateText(st.hours)}</div>}
          </div>
        </header>

        <section>
          <h3>Le loueur (plaignant)</h3>
          <p><strong>{s.legalName || org.name}</strong>{s.address ? `, ${s.address}` : ''}{s.city ? `, ${s.city}` : ''}</p>
          <p>{s.phone ? `Téléphone ${s.phone}` : ''}{s.email ? ` · ${s.email}` : ''}{s.registration ? ` · ${s.registration}` : ''}</p>
          <p>Représenté par : {blank} , en qualité de {blank}</p>
        </section>

        <section>
          <h3>Le véhicule</h3>
          <dl className="facts">
            <div><dt>Marque et modèle</dt><dd>{v ? `${v.brand} ${v.model}` : blank}{v?.year ? `, ${v.year}` : ''}</dd></div>
            <div><dt>Immatriculation</dt><dd><strong>{v?.plate ?? blank}</strong></dd></div>
            <div><dt>Numéro de châssis</dt><dd>{v?.vin ?? blank}</dd></div>
            <div><dt>Catégorie et couleur</dt><dd>{v?.category ?? ''} · couleur {blank}</dd></div>
            <div><dt>Compteur au départ</dt><dd>{r.mileageOut != null ? `${num(r.mileageOut)} km` : blank}</dd></div>
          </dl>
        </section>

        <section>
          <h3>La location</h3>
          <dl className="facts">
            <div><dt>Remis au client le</dt><dd>{dateTime(dep?.doneAt ?? r.start)}</dd></div>
            <div><dt>Retour prévu le</dt><dd><strong>{dateTime(r.end)}</strong></dd></div>
            <div><dt>Montant de la location</dt><dd>{money(r.total)}</dd></div>
            <div><dt>Caution encaissée</dt><dd>{held > 0 ? money(held) : 'Aucune'}</dd></div>
            <div><dt>Conduite</dt><dd>{r.withDriver ? 'Avec chauffeur du loueur' : 'Par le client'}</dd></div>
            <div><dt>Sortie du territoire</dt><dd>{r.crossBorder ? `Autorisée : ${r.crossBorder}` : 'Non autorisée'}</dd></div>
          </dl>
        </section>

        <section>
          <h3>Le client</h3>
          <dl className="facts">
            <div><dt>Nom</dt><dd><strong>{c?.name ?? blank}</strong>{c?.kind === 'entreprise' && c.contactName ? `, représentée par ${c.contactName}` : ''}</dd></div>
            <div><dt>{idType}</dt><dd>{c?.idNumber ?? blank}{c?.idExpiry ? `, valable jusqu’au ${dateLong(c.idExpiry)}` : ''}</dd></div>
            <div><dt>Permis</dt><dd>{c?.licenseNumber ?? blank}{c?.licenseCategory ? `, catégorie ${c.licenseCategory}` : ''}</dd></div>
            <div><dt>Date de naissance</dt><dd>{c?.birthDate ? dateLong(c.birthDate) : blank}</dd></div>
            <div><dt>Adresse</dt><dd>{[c?.address, c?.city].filter(Boolean).join(', ') || blank}</dd></div>
            <div><dt>Téléphone</dt><dd>{c?.kind === 'entreprise' ? c.contactPhone || c.phone : c?.phone}</dd></div>
            {sc && <div><dt>Second contact</dt><dd>{sc.name}{sc.relation ? ` (${sc.relation})` : ''}, {sc.phone}</dd></div>}
            {c?.verifiedAt && <div><dt>Pièces vérifiées</dt><dd>le {dateLong(c.verifiedAt.slice(0, 10))}, sur présentation des originaux</dd></div>}
          </dl>
        </section>

        <section>
          <h3>Chronologie des faits</h3>
          <table className="data">
            <tbody>
              {facts.map((f, i) => <tr key={i}><td style={{ whiteSpace: 'nowrap', width: '28%' }}>{dateTime(f.at)}</td><td>{f.text}</td></tr>)}
            </tbody>
          </table>
          <p className="small">À ce jour, le véhicule n’a pas été restitué et le client ne s’est pas manifesté pour le rendre. Le loueur n’a autorisé aucune prolongation.</p>
        </section>

        <section>
          <h3>Pièces jointes</h3>
          <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
            <li>Contrat de location {r.number} signé par le client</li>
            <li>État des lieux de départ{dep ? ` du ${dateTime(dep.doneAt)}` : ''}, avec photos</li>
            <li>Copie de la pièce d’identité et du permis du client</li>
            <li>Carte grise et attestation d’assurance du véhicule</li>
            <li>Captures des appels et messages restés sans réponse</li>
          </ul>
        </section>

        <section className="ct-sign">
          <div><span className="small">Fait à {s.city || blank}, le {blank}<br />Signature du représentant du loueur</span></div>
          <div><span className="small">Récépissé de plainte n° {blank}<br />Service : {blank}</span></div>
        </section>
      </article>
    </>
  );
}
