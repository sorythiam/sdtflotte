import { useMemo, useState, type FormEvent } from 'react';
import { Empty, ErrorBox, Modal } from '../components/ui';
import { assignVehicleRequest, createVehicleRequest, decideVehicleRequest, driverRequestBlocker, endTrip, personName, startTrip, vehicleBlocker, type FleetSnapshot } from '../data/fleetServices';
import {
  canCancel, managesFleet, REQUEST_STATUS_LABEL, requestQueues, type RequestStatus, type VehicleRequest, type VehicleTrip,
} from '../domain/fleetInterne';
import { dateTime, fromLocalInput, toLocalInput } from '../domain/format';
import { useData } from '../state/DataContext';

const BADGE: Record<RequestStatus, string> = {
  en_attente: 'badge-warning', validee: 'badge-info', refusee: 'badge-muted', affectee: 'badge-info', en_cours: 'badge-success', terminee: 'badge-muted', annulee: 'badge-muted',
};

export const RequestBadge = ({ status }: { status: RequestStatus }) => <span className={`badge ${BADGE[status]}`}>{REQUEST_STATUS_LABEL[status]}</span>;

/** Période lisible : « 22 déc. 08:00 → 18:00 » le même jour, sinon les deux dates. */
function period(r: Pick<VehicleRequest, 'start' | 'end'>) {
  const sameDay = r.start.slice(0, 10) === r.end.slice(0, 10);
  const t = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  return sameDay ? `${dateTime(r.start)} → ${t(r.end)}` : `${dateTime(r.start)} → ${dateTime(r.end)}`;
}

function useSnapshot(): FleetSnapshot {
  const { data } = useData();
  return data as unknown as FleetSnapshot;
}

/**
 * Demandes de véhicule (flotte interne). L'employé y fait ses demandes et suit leur avancement ;
 * le responsable du service valide ; le gestionnaire de parc affecte, fait partir et rentrer.
 */
export function FleetRequests() {
  const { data, session, refresh, toast, store } = useData();
  const [creating, setCreating] = useState(false);
  const [assigning, setAssigning] = useState<VehicleRequest | null>(null);
  const [starting, setStarting] = useState<VehicleRequest | null>(null);
  const [returning, setReturning] = useState<VehicleTrip | null>(null);
  const [refusing, setRefusing] = useState<VehicleRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'actives' | 'toutes'>('actives');
  if (!session) return null;
  const role = session.role;
  const fleet = managesFleet(role);
  const q = requestQueues(data.vehicle_requests, role, session.userId, data.org_units);
  const unitName = (id: string | null) => data.org_units.find((u) => u.id === id)?.name ?? '—';
  const tripOf = (r: VehicleRequest) => data.vehicle_trips.find((t) => t.requestId === r.id && t.endedAt === null);

  async function run(fn: () => Promise<unknown>, done: string) {
    setError(null);
    try {
      await fn();
      await refresh();
      toast(done);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const all = data.vehicle_requests
    .filter((r) => fleet || q.toDecide.includes(r) || r.requesterId === session.userId)
    .filter((r) => filter === 'toutes' || !['terminee', 'annulee', 'refusee'].includes(r.status))
    .sort((a, b) => b.start.localeCompare(a.start));

  const Row = ({ r, actions }: { r: VehicleRequest; actions?: React.ReactNode }) => (
    <li className="vr-item">
      <div className="vr-main">
        <div className="vr-top"><strong>{r.requesterName}</strong> <span className="muted small">{r.unitId && unitName(r.unitId) !== '—' ? `${unitName(r.unitId)} · ` : ''}{r.number}</span> <RequestBadge status={r.status} /></div>
        <div>{period(r)} · <strong>{r.destination}</strong></div>
        <div className="small muted">{r.purpose} · {r.passengers} passager{r.passengers > 1 ? 's' : ''}{r.withDriver ? ' · avec chauffeur' : ''}</div>
        {r.vehicleLabel && <div className="small">Véhicule : <strong>{r.vehicleLabel}</strong></div>}
        {r.decisionNote && <div className="small muted">Note : {r.decisionNote}</div>}
      </div>
      {actions && <div className="vr-actions">{actions}</div>}
    </li>
  );

  const section = (title: string, list: VehicleRequest[], actions: (r: VehicleRequest) => React.ReactNode, hint?: string) =>
    list.length > 0 && (
      <section className="card" aria-label={title}>
        <h2 className="vr-h">{title} <span className="vr-count">{list.length}</span></h2>
        {hint && <p className="small muted" style={{ marginTop: 0 }}>{hint}</p>}
        <ul className="vr-list">{list.map((r) => <Row key={r.id} r={r} actions={actions(r)} />)}</ul>
      </section>
    );

  return (
    <>
      <header className="page-head">
        <div>
          <h1>{role === 'employe' ? 'Mes demandes de véhicule' : 'Demandes de véhicule'}</h1>
          <p className="muted small">
            {role === 'employe'
              ? 'Demandez un véhicule pour une mission : votre responsable valide, le gestionnaire de parc vous affecte un véhicule.'
              : 'L’employé demande, son responsable valide, le gestionnaire de parc affecte un véhicule puis note le départ et le retour.'}
          </p>
        </div>
        <button className="btn btn-primary" onClick={() => setCreating(true)}>Nouvelle demande</button>
      </header>
      <ErrorBox error={error} />

      {section('À valider', q.toDecide, (r) => (
        <>
          <button className="btn btn-primary btn-sm" onClick={() => void run(() => decideVehicleRequest(store, r.id, true, null), `Demande ${r.number} validée.`)}>Valider</button>
          <button className="btn btn-sm" onClick={() => setRefusing(r)}>Refuser</button>
        </>
      ))}
      {section('À affecter', q.toAssign, (r) => <button className="btn btn-primary btn-sm" onClick={() => setAssigning(r)}>Affecter un véhicule</button>)}
      {section('Départs prévus', q.toStart, (r) => (
        <>
          <button className="btn btn-primary btn-sm" onClick={() => setStarting(r)}>Noter le départ</button>
          <button className="btn btn-sm btn-ghost" onClick={() => setAssigning(r)}>Changer de véhicule</button>
        </>
      ))}
      {section('En sortie', q.out, (r) => {
        const t = tripOf(r);
        return t ? <button className="btn btn-primary btn-sm" onClick={() => setReturning(t)}>Noter le retour</button> : null;
      })}

      <section className="card" aria-label={role === 'employe' ? 'Mes demandes' : 'Toutes les demandes'}>
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 className="vr-h">{role === 'employe' ? 'Mes demandes' : 'Toutes les demandes'}</h2>
          <div className="tabs" role="group" aria-label="Filtre">
            <button type="button" aria-selected={filter === 'actives'} onClick={() => setFilter('actives')}>En cours</button>
            <button type="button" aria-selected={filter === 'toutes'} onClick={() => setFilter('toutes')}>Toutes</button>
          </div>
        </div>
        {(role === 'employe' ? all.filter((r) => r.requesterId === session.userId) : all).length === 0 ? (
          <Empty>{role === 'employe' ? 'Aucune demande pour l’instant. Faites votre première demande de véhicule.' : 'Aucune demande.'}</Empty>
        ) : (
          <ul className="vr-list">
            {(role === 'employe' ? all.filter((r) => r.requesterId === session.userId) : all).map((r) => (
              <Row key={r.id} r={r} actions={canCancel(r, role, session.userId) ? (
                <button className="btn btn-sm btn-ghost" onClick={() => void run(() => store.cancelVehicleRequest(r.id), `Demande ${r.number} annulée.`)}>Annuler la demande</button>
              ) : undefined} />
            ))}
          </ul>
        )}
      </section>

      {creating && <RequestDialog onClose={() => setCreating(false)} onDone={() => { setCreating(false); void refresh(); toast('Demande envoyée à votre responsable.'); }} />}
      {assigning && <AssignDialog req={assigning} onClose={() => setAssigning(null)} onDone={(m) => { setAssigning(null); void refresh(); toast(m); }} />}
      {starting && <StartDialog req={starting} onClose={() => setStarting(null)} onDone={(m) => { setStarting(null); void refresh(); toast(m); }} />}
      {returning && <ReturnDialog trip={returning} onClose={() => setReturning(null)} onDone={(m) => { setReturning(null); void refresh(); toast(m); }} />}
      {refusing && (
        <RefuseDialog req={refusing} onClose={() => setRefusing(null)} onRefuse={(note) => { const r = refusing; setRefusing(null); void run(() => decideVehicleRequest(store, r.id, false, note), `Demande ${r.number} refusée.`); }} />
      )}
    </>
  );
}

function RequestDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { data, session, store, now } = useData();
  const snap = useSnapshot();
  const tomorrow = new Date(now.getTime() + 86400000);
  tomorrow.setHours(8, 0, 0, 0);
  const back = new Date(tomorrow);
  back.setHours(18, 0, 0, 0);
  const [f, setF] = useState({
    start: toLocalInput(tomorrow.toISOString()), end: toLocalInput(back.toISOString()), destination: '', purpose: '', passengers: '1', withDriver: false,
    unitId: session?.unitId ?? '', forName: '', notes: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!session) return null;
  const staff = managesFleet(session.role);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await createVehicleRequest(store, snap, session!, {
        start: fromLocalInput(f.start), end: fromLocalInput(f.end), destination: f.destination, purpose: f.purpose,
        passengers: Number(f.passengers), withDriver: f.withDriver, unitId: f.unitId || null, notes: f.notes,
      }, staff && f.forName.trim() ? { name: f.forName } : undefined, now);
      onDone();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title="Nouvelle demande de véhicule" onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <ErrorBox error={error} />
        {staff && <label className="field">Pour un employé (facultatif)<input maxLength={80} value={f.forName} onChange={set('forName')} placeholder={`Sinon : ${personName(session)}`} /></label>}
        <div className="grid-2">
          <label className="field">Départ<input type="datetime-local" required value={f.start} onChange={set('start')} /></label>
          <label className="field">Retour<input type="datetime-local" required value={f.end} onChange={set('end')} /></label>
        </div>
        <label className="field">Destination<input required maxLength={160} value={f.destination} onChange={set('destination')} placeholder="Thiès, chantier de Diamniadio…" /></label>
        <label className="field">Motif de la mission<input required maxLength={300} value={f.purpose} onChange={set('purpose')} placeholder="Visite client, livraison, réunion…" /></label>
        <div className="grid-2">
          <label className="field">Passagers (vous compris)<input type="number" min={1} max={100} required value={f.passengers} onChange={set('passengers')} /></label>
          <label className="field">Service
            <select value={f.unitId} onChange={set('unitId')}>
              <option value="">—</option>
              {data.org_units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </label>
        </div>
        <label className="check"><input type="checkbox" checked={f.withDriver} onChange={(e) => setF({ ...f, withDriver: e.target.checked })} /><span>J’ai besoin d’un chauffeur</span></label>
        <label className="field">Précisions (facultatif)<textarea rows={2} maxLength={1000} value={f.notes} onChange={set('notes')} /></label>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" disabled={busy}>Envoyer la demande</button>
        </div>
      </form>
    </Modal>
  );
}

function RefuseDialog({ req, onClose, onRefuse }: { req: VehicleRequest; onClose: () => void; onRefuse: (note: string) => void }) {
  const [note, setNote] = useState('');
  return (
    <Modal title={`Refuser la demande ${req.number}`} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); onRefuse(note); }}>
        <label className="field">Motif du refus, transmis à {req.requesterName}<input maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Mission non prioritaire, prendre le minibus du service…" /></label>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Annuler</button>
          <button className="btn btn-danger">Refuser</button>
        </div>
      </form>
    </Modal>
  );
}

function AssignDialog({ req, onClose, onDone }: { req: VehicleRequest; onClose: () => void; onDone: (m: string) => void }) {
  const { data, store } = useData();
  const snap = useSnapshot();
  const options = useMemo(
    () => data.vehicles
      .map((v) => ({ v, why: vehicleBlocker(v, req, snap) }))
      .sort((a, b) => Number(!!a.why) - Number(!!b.why) || a.v.plate.localeCompare(b.v.plate)),
    [data.vehicles, req, snap],
  );
  const [vehicleId, setVehicleId] = useState(req.vehicleId ?? options.find((o) => !o.why)?.v.id ?? '');
  const [driverId, setDriverId] = useState(req.driverId ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const v = data.vehicles.find((x) => x.id === vehicleId);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await assignVehicleRequest(store, snap, req, vehicleId, driverId || null);
      onDone(`${v?.plate} affecté à ${req.requesterName}.`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title={`Affecter un véhicule · ${req.number}`} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <p className="small muted" style={{ margin: 0 }}>{req.requesterName} · {period(req)} · {req.destination} · {req.passengers} passager{req.passengers > 1 ? 's' : ''}</p>
        <ErrorBox error={error} />
        <label className="field">Véhicule
          <select required value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
            <option value="" disabled>Choisir…</option>
            {options.map(({ v, why }) => (
              <option key={v.id} value={v.id} disabled={!!why}>{v.plate} · {v.brand} {v.model}{v.seats ? ` · ${v.seats} pl.` : ''}{why ? ` — ${why}` : ''}</option>
            ))}
          </select>
        </label>
        <label className="field">Chauffeur {req.withDriver ? '(demandé)' : '(facultatif)'}
          <select value={driverId} onChange={(e) => setDriverId(e.target.value)} required={req.withDriver}>
            <option value="">{req.withDriver ? 'Choisir…' : 'Sans chauffeur : l’employé conduit'}</option>
            {data.drivers.filter((d) => d.active).map((d) => {
              const why = driverRequestBlocker(d, v, req, snap);
              return <option key={d.id} value={d.id} disabled={!!why}>{d.name}{why ? ` — ${why}` : ''}</option>;
            })}
          </select>
        </label>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" disabled={busy || !vehicleId}>Affecter</button>
        </div>
      </form>
    </Modal>
  );
}

function StartDialog({ req, onClose, onDone }: { req: VehicleRequest; onClose: () => void; onDone: (m: string) => void }) {
  const { data, store } = useData();
  const snap = useSnapshot();
  const v = data.vehicles.find((x) => x.id === req.vehicleId);
  const d = data.drivers.find((x) => x.id === req.driverId);
  const [km, setKm] = useState(String(v?.mileage ?? 0));
  const [driverName, setDriverName] = useState(d?.name ?? req.requesterName);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!v) return null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await startTrip(store, snap, { vehicleId: v!.id, driverName, driverId: d?.id ?? null, unitId: req.unitId, purpose: req.purpose, destination: req.destination, kmStart: Number(km) }, req);
      onDone(`Départ de ${v!.plate} noté.`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title={`Départ · ${v.plate}`} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <p className="small muted" style={{ margin: 0 }}>{req.requesterName} · {req.destination} · {req.purpose}</p>
        <ErrorBox error={error} />
        <div className="grid-2">
          <label className="field">Kilométrage au compteur<input type="number" min={0} required value={km} onChange={(e) => setKm(e.target.value)} /></label>
          <label className="field">Conducteur<input required maxLength={80} value={driverName} onChange={(e) => setDriverName(e.target.value)} /></label>
        </div>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" disabled={busy}>Noter le départ</button>
        </div>
      </form>
    </Modal>
  );
}

export function ReturnDialog({ trip, onClose, onDone }: { trip: VehicleTrip; onClose: () => void; onDone: (m: string) => void }) {
  const { data, store } = useData();
  const snap = useSnapshot();
  const v = data.vehicles.find((x) => x.id === trip.vehicleId);
  const [km, setKm] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const driven = km ? Number(km) - trip.kmStart : null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await endTrip(store, snap, trip, Number(km), notes);
      onDone(`Retour de ${v?.plate ?? 'véhicule'} noté : ${(Number(km) - trip.kmStart).toLocaleString('fr-FR')} km.`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title={`Retour · ${v?.plate ?? ''}`} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <p className="small muted" style={{ margin: 0 }}>{trip.driverName} · {trip.destination} · parti le {dateTime(trip.startedAt)} à {trip.kmStart.toLocaleString('fr-FR')} km</p>
        <ErrorBox error={error} />
        <label className="field">Kilométrage au retour<input type="number" min={trip.kmStart} required autoFocus value={km} onChange={(e) => setKm(e.target.value)} /></label>
        {driven !== null && driven >= 0 && <p className="small" style={{ margin: 0 }}>{driven.toLocaleString('fr-FR')} km parcourus.</p>}
        <label className="field">Remarques (facultatif)<input maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Voyant moteur, pneu à vérifier…" /></label>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" disabled={busy || !km}>Noter le retour</button>
        </div>
      </form>
    </Modal>
  );
}
