import { useState, type FormEvent } from 'react';
import { Empty, ErrorBox, Modal } from '../components/ui';
import { startTrip, type FleetSnapshot } from '../data/fleetServices';
import { logbook, logbookCsv, managesFleet, tripKm } from '../domain/fleetInterne';
import { dateTime } from '../domain/format';
import { useData } from '../state/DataContext';
import { ReturnDialog } from './FleetRequests';
import type { VehicleTrip } from '../domain/fleetInterne';

const monthStart = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
const monthEnd = (d: Date) => new Date(d.getFullYear(), d.getMonth() + 1, 0).toISOString().slice(0, 10);

/** Carnet de bord : chaque sortie de chaque véhicule, qui conduisait, pour quoi, combien de kilomètres. */
export function Logbook() {
  const { data, now, session, refresh, toast } = useData();
  const [from, setFrom] = useState(monthStart(now));
  const [to, setTo] = useState(monthEnd(now));
  const [vehicleId, setVehicleId] = useState('');
  const [adding, setAdding] = useState(false);
  const [returning, setReturning] = useState<VehicleTrip | null>(null);
  if (!session) return null;
  const fleet = managesFleet(session.role);
  const lb = logbook(data.vehicle_trips, from, to, vehicleId || undefined);
  const plate = (id: string) => data.vehicles.find((v) => v.id === id)?.plate ?? '—';
  const unit = (id: string | null) => data.org_units.find((u) => u.id === id)?.name ?? '';
  const open = data.vehicle_trips.filter((t) => t.endedAt === null);

  function exportCsv() {
    const blob = new Blob([logbookCsv(lb.rows, plate, unit)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `carnet-de-bord-${from}-${to}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Carnet de bord</h1>
          <p className="muted small">Chaque sortie : véhicule, conducteur, motif, destination et kilomètres au départ et au retour. Exportable pour les audits et les bailleurs.</p>
        </div>
        {fleet && <button className="btn btn-primary" onClick={() => setAdding(true)}>Noter une sortie</button>}
      </header>

      {open.length > 0 && (
        <section className="card" aria-label="Véhicules en sortie">
          <h2 className="vr-h">En sortie maintenant <span className="vr-count">{open.length}</span></h2>
          <ul className="vr-list">
            {open.map((t) => (
              <li key={t.id} className="vr-item">
                <div className="vr-main">
                  <div className="vr-top"><strong>{plate(t.vehicleId)}</strong> <span className="muted small">{t.driverName}{unit(t.unitId) ? ` · ${unit(t.unitId)}` : ''}</span></div>
                  <div className="small">{t.destination} · {t.purpose} · parti le {dateTime(t.startedAt)} à {t.kmStart.toLocaleString('fr-FR')} km</div>
                </div>
                {fleet && <div className="vr-actions"><button className="btn btn-primary btn-sm" onClick={() => setReturning(t)}>Noter le retour</button></div>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card">
        <div className="filters">
          <label className="field">Du<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="field">Au<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
          <label className="field">Véhicule
            <select value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
              <option value="">Tous</option>
              {data.vehicles.map((v) => <option key={v.id} value={v.id}>{v.plate}</option>)}
            </select>
          </label>
          <button className="btn" type="button" onClick={exportCsv} disabled={lb.count === 0}>Exporter (Excel)</button>
        </div>
        <p className="small" style={{ margin: '8px 0' }}><strong>{lb.count}</strong> sortie{lb.count > 1 ? 's' : ''} · <strong>{lb.km.toLocaleString('fr-FR')} km</strong> parcourus{lb.open ? ` · ${lb.open} en cours` : ''}</p>
        {lb.count === 0 ? (
          <Empty>Aucune sortie sur cette période.</Empty>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Véhicule</th><th>Conducteur</th><th>Motif et destination</th><th>Départ</th><th>Retour</th><th className="num">Km</th></tr></thead>
              <tbody>
                {lb.rows.map((t) => (
                  <tr key={t.id}>
                    <td><strong>{plate(t.vehicleId)}</strong></td>
                    <td>{t.driverName}{unit(t.unitId) && <><br /><span className="small muted">{unit(t.unitId)}</span></>}</td>
                    <td>{t.destination}<br /><span className="small muted">{t.purpose}</span>{t.notes && <><br /><span className="small">⚠ {t.notes}</span></>}</td>
                    <td>{dateTime(t.startedAt)}<br /><span className="small muted">{t.kmStart.toLocaleString('fr-FR')} km</span></td>
                    <td>{t.endedAt ? <>{dateTime(t.endedAt)}<br /><span className="small muted">{t.kmEnd?.toLocaleString('fr-FR')} km</span></> : <span className="badge badge-success">En sortie</span>}</td>
                    <td className="num">{tripKm(t)?.toLocaleString('fr-FR') ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {adding && <TripDialog onClose={() => setAdding(false)} onDone={(m) => { setAdding(false); void refresh(); toast(m); }} />}
      {returning && <ReturnDialog trip={returning} onClose={() => setReturning(null)} onDone={(m) => { setReturning(null); void refresh(); toast(m); }} />}
    </>
  );
}

/** Sortie sans demande préalable (urgence, tournée habituelle) : notée directement par le gestionnaire. */
function TripDialog({ onClose, onDone }: { onClose: () => void; onDone: (m: string) => void }) {
  const { data, store } = useData();
  const snap = data as unknown as FleetSnapshot;
  const free = data.vehicles.filter((v) => !v.outOfService && !data.vehicle_trips.some((t) => t.vehicleId === v.id && t.endedAt === null));
  const [f, setF] = useState({ vehicleId: free[0]?.id ?? '', driverName: '', unitId: '', purpose: '', destination: '', km: String(free[0]?.mileage ?? 0) });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => {
    const next = { ...f, [k]: e.target.value };
    if (k === 'vehicleId') next.km = String(data.vehicles.find((v) => v.id === e.target.value)?.mileage ?? 0);
    setF(next);
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const d = data.drivers.find((x) => x.name === f.driverName.trim());
      await startTrip(store, snap, { vehicleId: f.vehicleId, driverName: f.driverName, driverId: d?.id ?? null, unitId: f.unitId || null, purpose: f.purpose, destination: f.destination, kmStart: Number(f.km) });
      onDone(`Départ de ${data.vehicles.find((v) => v.id === f.vehicleId)?.plate} noté.`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title="Noter une sortie" onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <ErrorBox error={error} />
        <div className="grid-2">
          <label className="field">Véhicule
            <select required value={f.vehicleId} onChange={set('vehicleId')}>
              {free.map((v) => <option key={v.id} value={v.id}>{v.plate} · {v.brand} {v.model}</option>)}
            </select>
          </label>
          <label className="field">Kilométrage au compteur<input type="number" min={0} required value={f.km} onChange={set('km')} /></label>
        </div>
        <div className="grid-2">
          <label className="field">Conducteur<input required maxLength={80} list="trip-drivers" value={f.driverName} onChange={set('driverName')} /></label>
          <label className="field">Service
            <select value={f.unitId} onChange={set('unitId')}>
              <option value="">—</option>
              {data.org_units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </label>
        </div>
        <datalist id="trip-drivers">{data.drivers.filter((d) => d.active).map((d) => <option key={d.id} value={d.name} />)}</datalist>
        <label className="field">Destination<input required maxLength={160} value={f.destination} onChange={set('destination')} /></label>
        <label className="field">Motif<input required maxLength={300} value={f.purpose} onChange={set('purpose')} /></label>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" disabled={busy || !f.vehicleId}>Noter le départ</button>
        </div>
      </form>
    </Modal>
  );
}
