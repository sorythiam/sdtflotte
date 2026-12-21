import { Link, useNavigate } from 'react-router-dom';
import { Empty } from '../components/ui';
import { managesFleet, requestQueues } from '../domain/fleetInterne';
import { dateTime } from '../domain/format';
import { vehicleStatusAt } from '../domain/rules';
import { useData } from '../state/DataContext';
import { AlertList } from './Alerts';
import { FleetRequests, RequestBadge } from './FleetRequests';

/** Accueil en mode flotte interne : ce qui attend une action aujourd'hui, et l'état du parc. */
export function FleetHome() {
  const { data, now, session } = useData();
  const nav = useNavigate();
  if (!session) return null;
  // L'employé arrive directement sur ses demandes.
  if (session.role === 'employe') return <FleetRequests />;

  const q = requestQueues(data.vehicle_requests, session.role, session.userId, data.org_units);
  const onTrip = new Set(data.vehicle_trips.filter((t) => t.endedAt === null).map((t) => t.vehicleId));
  const statuses = data.vehicles.map((v) => (onTrip.has(v.id) ? 'loue' : vehicleStatusAt(v, now, data.reservations, data.maintenances, data.blocks)));
  const available = statuses.filter((s) => s === 'disponible').length;
  const t = now.getTime();
  const day = now.toISOString().slice(0, 10);
  const late = data.vehicle_requests.filter((r) => r.status === 'en_cours' && Date.parse(r.end) < t);
  const today = data.vehicle_requests
    .filter((r) => (r.status === 'affectee' && r.start.slice(0, 10) === day) || (r.status === 'en_cours' && r.end.slice(0, 10) <= day))
    .sort((a, b) => a.start.localeCompare(b.start));
  const plate = (id: string | null) => data.vehicles.find((v) => v.id === id)?.plate ?? '';
  const monthKm = data.vehicle_trips
    .filter((x) => x.startedAt.slice(0, 7) === day.slice(0, 7) && x.kmEnd !== null)
    .reduce((a, x) => a + (x.kmEnd! - x.kmStart), 0);

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Tableau de bord</h1>
          <p className="muted small">{dateTime(now.toISOString())} · {session.org.name}</p>
        </div>
        <div className="head-actions">
          {managesFleet(session.role) && <button className="btn" onClick={() => nav('/flotte/carnet')}>Carnet de bord</button>}
          <button className="btn btn-primary" onClick={() => nav('/flotte/demandes')}>Demandes de véhicule</button>
        </div>
      </header>

      <section className="kpis" aria-label="Chiffres du jour">
        <Link className="card kpi" to="/flotte/demandes"><span className="kpi-label">À valider</span><strong className="kpi-value">{q.toDecide.length}</strong><span className="small muted">demandes en attente</span></Link>
        <Link className="card kpi" to="/flotte/demandes"><span className="kpi-label">À affecter</span><strong className="kpi-value">{q.toAssign.length}</strong><span className="small muted">validées, sans véhicule</span></Link>
        <Link className="card kpi" to="/flotte/carnet"><span className="kpi-label">En sortie</span><strong className="kpi-value">{onTrip.size}</strong><span className="small muted">{late.length ? `dont ${late.length} en retard` : 'aucun retard'}</span></Link>
        <Link className="card kpi" to="/vehicules"><span className="kpi-label">Disponibles</span><strong className="kpi-value">{available}</strong><span className="small muted">sur {data.vehicles.length} véhicules · {monthKm.toLocaleString('fr-FR')} km ce mois</span></Link>
      </section>

      <div className="cols">
        <section className="card col-2" aria-labelledby="jour">
          <h2 id="jour">Départs et retours du jour</h2>
          {today.length === 0 ? (
            <Empty>Aucun départ ni retour prévu aujourd’hui.</Empty>
          ) : (
            <ul className="vr-list">
              {today.map((r) => (
                <li key={r.id} className="vr-item">
                  <div className="vr-main">
                    <div className="vr-top"><strong>{plate(r.vehicleId)}</strong> <span className="muted small">{r.requesterName} · {r.destination}</span> <RequestBadge status={r.status} /></div>
                    <div className="small">{r.status === 'affectee' ? `Départ ${dateTime(r.start)}` : `Retour prévu ${dateTime(r.end)}`}{r.status === 'en_cours' && Date.parse(r.end) < t ? ' · en retard' : ''}</div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="card col-1" aria-labelledby="todo" id="alertes">
          <h2 id="todo">À faire</h2>
          <AlertList />
        </section>
      </div>
    </>
  );
}
