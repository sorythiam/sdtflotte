import { useBilling } from '../state/useBilling';
import { cur } from '../domain/currency';
import { useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Empty, ErrorBox, Modal, ReservationBadge } from '../components/ui';
import { ClientPicker } from '../components/ClientPicker';
import { createGroupBooking, createReservation, driverConflict } from '../data/services';
import { groupCapacity } from '../domain/groups';
import { passengerSeats } from '../domain/tariff';
import { vtcOverlap } from '../domain/vtc';
import { dealFor, FORMULAS, fitsPassengers, priceFor, type Price } from '../domain/tariff';
import { dateShort, dayHour, fromLocalInput, money, time, toLocalInput, pluriel } from '../domain/format';
import { balanceDue, blocking, findConflicts, retardMessage, lateDays } from '../domain/rules';
import type { Formula, ReservationStatus } from '../domain/types';
import { useData } from '../state/DataContext';
import { FlightFields, NO_FLIGHT, type FlightValue } from '../components/FlightFields';
import { flightWarning, suggestedPickup } from '../domain/flight';
import { driverBlocker, driverWarning } from '../domain/drivers';
import { followUps } from '../domain/portal';
import { FollowUp } from './FollowUp';

const filters: [ReservationStatus | 'actives' | 'toutes' | 'suivi', string][] = [
  ['actives', 'En cours et à venir'],
  ['suivi', 'Suivi du jour'],
  ['en_cours', 'En cours'],
  ['reservee', 'À venir'],
  ['terminee', 'Terminées'],
  ['annulee', 'Annulées'],
  ['toutes', 'Toutes'],
];

export function Reservations() {
  const { data, now, can } = useData();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const [filter, setFilterState] = useState<(typeof filters)[number][0]>(params.get('vue') === 'suivi' ? 'suivi' : 'actives');
  const setFilter = (k: (typeof filters)[number][0]) => {
    setFilterState(k);
    setParams(k === 'suivi' ? { vue: 'suivi' } : {}, { replace: true });
  };
  const todo = followUps(data.reservations, now).length;
  const [q, setQ] = useState('');
  const creating = params.get('nouvelle') === '1';
  const veh = new Map(data.vehicles.map((v) => [v.id, v]));
  const cli = new Map(data.clients.map((c) => [c.id, c]));
  const grp = new Map(data.reservation_groups.map((g) => [g.id, g]));

  const list = data.reservations
    .filter((r) =>
      filter === 'toutes' || filter === 'suivi' ? true : filter === 'actives' ? r.status === 'en_cours' || r.status === 'reservee' : r.status === filter,
    )
    .filter((r) => {
      if (!q) return true;
      const s = `${r.number} ${r.groupId ? grp.get(r.groupId)?.number ?? '' : ''} ${cli.get(r.clientId)?.name} ${veh.get(r.vehicleId)?.plate} ${veh.get(r.vehicleId)?.model}`.toLowerCase();
      return s.includes(q.toLowerCase());
    })
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Réservations et contrats</h1>
          {filter !== 'suivi' && <p className="muted small">{pluriel(list.length, 'résultat')}</p>}
        </div>
        {can('direction', 'agent') && (
          <button className="btn btn-primary" onClick={() => setParams({ nouvelle: '1' })}>
            Nouvelle réservation
          </button>
        )}
      </header>
      <div className="row">
        <div className="tabs" role="group" aria-label="Filtre">
          {filters.map(([k, label]) => (
            <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}>
              {label}{k === 'suivi' && todo ? ` (${todo})` : ''}
            </button>
          ))}
        </div>
        {filter !== 'suivi' && <label className="field grow" style={{ minWidth: 220 }}>
          <span className="sr-only">Rechercher</span>
          <input type="search" placeholder="Rechercher un contrat, un client, une plaque…" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>}
      </div>
      {filter === 'suivi' ? <FollowUp /> : <section className="card">
        {list.length === 0 ? (
          <Empty>Aucune réservation pour ce filtre.</Empty>
        ) : (
          <>
          {/* Téléphone : une carte par location (statut, numéro, client, véhicule, période, reste dû). */}
          <div className="m-only m-cards">
            {list.map((r) => {
              const v = veh.get(r.vehicleId);
              const due = r.status === 'annulee' ? 0 : balanceDue(r, data.payments, data.invoices);
              return (
                <Link key={r.id} to={`/reservations/${r.id}`} className="m-card m-link">
                  <div className="m-row"><ReservationBadge status={r.status} late={lateDays(r, now)} /><span className="num small">{r.number}</span></div>
                  <strong>{cli.get(r.clientId)?.name ?? '—'}</strong>
                  {v && <span>{v.brand} {v.model} · {v.plate}</span>}
                  <span className="small muted">{dayHour(r.start)} → {dayHour(r.end)}</span>
                  {due > 0 && <span className="small"><strong>Reste {money(due)}</strong></span>}
                </Link>
              );
            })}
          </div>
          <div className="table-wrap d-only" tabIndex={0} aria-label="Liste des réservations">
            <table className="data">
              <thead>
                <tr>
                  <th>Contrat</th>
                  <th>Statut</th>
                  <th>Client</th>
                  <th>Véhicule</th>
                  <th className="res-col-period">Période</th>
                  <th className="right">Montant</th>
                </tr>
              </thead>
              <tbody>
                {list.map((r) => {
                  const v = veh.get(r.vehicleId);
                  const due = r.status === 'annulee' ? 0 : balanceDue(r, data.payments, data.invoices);
                  return (
                    <tr key={r.id} className="clickable" onClick={() => nav(`/reservations/${r.id}`)}>
                      <td className="num">
                        <Link to={`/reservations/${r.id}`} onClick={(e) => e.stopPropagation()}><strong>{r.number}</strong></Link>
                        {r.groupId && grp.get(r.groupId) && <><br /><span className="badge" title="Dossier de groupe">{grp.get(r.groupId)!.number}</span></>}
                      </td>
                      {/* Statut juste après le numéro : toujours visible en entier, même sur tablette. */}
                      <td className="nowrap"><ReservationBadge status={r.status} late={lateDays(r, now)} /></td>
                      <td>{cli.get(r.clientId)?.name ?? '—'}</td>
                      <td>
                        {v ? `${v.brand} ${v.model}` : '—'}
                        <br />
                        <span className="muted">{v?.plate}</span>
                        {/* Tablette : la période passe sous le véhicule, pour garder le statut et le montant visibles. */}
                        <span className="res-period-inline small"><br />{dayHour(r.start)} → {dayHour(r.end)}</span>
                      </td>
                      <td className="nowrap res-col-period">
                        {dayHour(r.start)}
                        <br />
                        → {dayHour(r.end)}
                      </td>
                      <td className="right num nowrap">
                        {money(r.total)}
                        <br />
                        {due ? <span className="small" style={{ color: 'var(--ink)', fontWeight: 700 }}>reste {money(due)}</span> : <span className="small muted">soldé</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
      </section>}
      {creating && <NewReservation onClose={() => setParams({})} />}
    </>
  );
}

function NewReservation({ onClose }: { onClose: () => void }) {
  const { data, store, refresh, toast, now } = useData();
  const billing = useBilling();
  const nav = useNavigate();
  // Préremplissage (copilote) : ?vehicule=&client=&debut=AAAA-MM-JJTHH:MM&fin=&chauffeur=1&note=
  const [pre] = useSearchParams();
  const known = (id: string | null, list: { id: string }[]) => (id && list.some((x) => x.id === id) ? id : '');
  const stamp = (s: string | null) => (s && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s) ? s : null);
  const defStart = new Date(now);
  defStart.setHours(defStart.getHours() + 1, 0, 0, 0);
  const defEnd = new Date(defStart.getTime() + 3 * 86400000);
  const [formula, setFormula] = useState<Formula>('jour');
  const [start, setStart] = useState(stamp(pre.get('debut')) ?? toLocalInput(defStart.toISOString()));
  const [end, setEnd] = useState(stamp(pre.get('fin')) ?? toLocalInput(defEnd.toISOString()));
  const [passengers, setPassengers] = useState('');
  const [vehicleId, setVehicleId] = useState(() => known(pre.get('vehicule'), data.vehicles));
  const [packageId, setPackageId] = useState('');
  const [clientId, setClientId] = useState(() => known(pre.get('client'), data.clients));
  const [withDriver, setWithDriver] = useState(pre.get('chauffeur') === '1');
  const [driverId, setDriverId] = useState('');
  const [missionFees, setMissionFees] = useState('');
  const [fuelIncluded, setFuelIncluded] = useState(false);
  const [itinerary, setItinerary] = useState('');
  const [crossBorder, setCrossBorder] = useState('');
  const [notes, setNotes] = useState((pre.get('note') ?? '').slice(0, 300));
  const [flight, setFlight] = useState<FlightValue>(NO_FLIGHT);
  const [extra, setExtra] = useState<{ vehicleId: string; driverId: string }[]>([]); // dossier de groupe
  const [groupLabel, setGroupLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const isGroup = extra.length > 0;

  const pkg = data.packages.find((k) => k.id === packageId);
  // Forfait : la fin se déduit de la durée du forfait.
  const sIso = start ? fromLocalInput(start) : '';
  const eIso = formula === 'forfait' ? (sIso && pkg ? new Date(Date.parse(sIso) + pkg.hours * 3600000).toISOString() : '') : end ? fromLocalInput(end) : '';
  const validPeriod = !!sIso && !!eIso && Date.parse(eIso) > Date.parse(sIso);
  const pax = Number(passengers) || 0;
  const vehicle = data.vehicles.find((v) => v.id === vehicleId);
  const driverOn = withDriver || !!vehicle?.driverRequired || formula === 'forfait' || !!flight.transferKind;

  // Véhicules libres sur la période et assez grands pour le groupe.
  const free = useMemo(
    () =>
      data.vehicles
        .filter((v) => !v.outOfService && (formula !== 'forfait' || !pkg || v.category === pkg.category))
        .map((v) => {
          const cs = validPeriod ? findConflicts(v.id, sIso, eIso, data.reservations, data.maintenances, undefined, data.blocks, now) : [];
          return {
          v,
          busy: validPeriod ? blocking(cs).length > 0 || !!vtcOverlap(v.id, sIso, eIso, data.vtc_contracts, data.vtc_adjustments) : false,
          // Véhicule pas encore rendu d'une location précédente (bloquant ou simple avertissement).
          late: cs.find((c) => c.kind === 'retard') ?? null,
          // En groupe, les passagers se répartissent : on ne grise pas un véhicule trop petit pour tous.
          small: !isGroup && !fitsPassengers(v, pax, withDriver || !!v.driverRequired || formula === 'forfait'),
          };
        })
        .sort((a, b) => Number(a.busy || a.small) - Number(b.busy || b.small) || (a.v.seats ?? 0) - (b.v.seats ?? 0) || a.v.category.localeCompare(b.v.category)),
    [data, sIso, eIso, validPeriod, pax, withDriver, formula, pkg, isGroup, now],
  );
  const chosen = [vehicleId, ...extra.map((x) => x.vehicleId)].filter(Boolean);
  const chosenDrivers = [driverId, ...extra.map((x) => x.driverId)].filter(Boolean);
  const lineVehicles = chosen.map((id) => data.vehicles.find((v) => v.id === id)!).filter(Boolean);
  const capacity = groupCapacity(lineVehicles.map((v) => passengerSeats(v, driverOn || !!v.driverRequired)));
  const rate = data.rates.find((r) => r.category === vehicle?.category);
  let qt: Price | null = null;
  let priceError: string | null = null;
  const client0 = data.clients.find((c) => c.id === clientId);
  const deal = dealFor(client0, vehicle?.category, sIso || now);
  if (vehicle && validPeriod) {
    try {
      qt = priceFor({ formula, rate, pkg, start: sIso, end: eIso, withDriver: driverOn, missionFees: Number(missionFees) || 0, deal, seasons: data.seasons });
    } catch (e) {
      priceError = (e as Error).message;
    }
  }
  // Dossier de groupe : prix de chaque véhicule, additionnés.
  let groupTotal = 0;
  let groupCaution = 0;
  if (isGroup && validPeriod) {
    for (const v of lineVehicles) {
      try {
        const p = priceFor({ formula, rate: data.rates.find((r) => r.category === v.category), pkg, start: sIso, end: eIso, withDriver: driverOn || !!v.driverRequired, missionFees: Number(missionFees) || 0, deal: dealFor(client0, v.category, sIso), seasons: data.seasons });
        groupTotal += p.total;
        groupCaution += p.caution;
      } catch (e) {
        priceError = `${v.plate} : ${(e as Error).message}`;
      }
    }
  }
  const client = data.clients.find((c) => c.id === clientId);
  const drivers = data.drivers.filter((d) => d.active);
  const driverOptions = (veh: typeof vehicle, current: string) =>
    drivers.map((d) => {
      const b = driverBusy(d.id);
      const block = validPeriod ? driverBlocker(d, veh, sIso, eIso, data.driver_absences, data.vtc_contracts) : null;
      const taken = d.id !== current && chosenDrivers.includes(d.id);
      return (
        <option key={d.id} value={d.id} disabled={!!b || !!block || taken}>
          {d.name}{d.licenseCategory ? ` · permis ${d.licenseCategory}` : ''}{b ? ` — pris (${b.number})` : block ? ' — indisponible' : taken ? ' — déjà dans ce dossier' : ''}
        </option>
      );
    });
  const vehicleOptions = (current: string) =>
    free.map(({ v, busy: b, small, late }) => (
      <option key={v.id} value={v.id} disabled={b || small || (v.id !== current && chosen.includes(v.id))}>
        {v.category} · {v.brand} {v.model} · {v.plate}
        {v.seats ? ` · ${v.seats} places` : ''}
        {b ? (late?.blocking ? ' — pas encore rentré' : ' — indisponible') : late ? ' — en retard' : small ? ' — trop petit' : v.id !== current && chosen.includes(v.id) ? ' — déjà choisi' : ''}
      </option>
    ));
  const driverBusy = (id: string) => (validPeriod ? driverConflict(id, sIso, eIso, data.reservations) : undefined);
  const packages = data.packages.filter((k) => k.active).sort((a, b) => a.label.localeCompare(b.label) || a.price - b.price);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (isGroup) {
        const res = await createGroupBooking(
          store, data,
          {
            clientId, start: sIso, end: eIso, withDriver: driverOn, notes: notes || null, formula, packageId: packageId || null,
            passengers: pax || null, missionFees: Number(missionFees) || 0, fuelIncluded, itinerary, crossBorder,
            transferKind: flight.transferKind, flightNumber: flight.flightNumber, flightAt: flight.flightAt ? fromLocalInput(flight.flightAt) : null,
          },
          [{ vehicleId, driverId: driverOn ? driverId || null : null }, ...extra.map((x) => ({ vehicleId: x.vehicleId, driverId: driverOn ? x.driverId || null : null }))],
          groupLabel || null, new Date(), billing,
        );
        await refresh();
        toast(`Dossier ${res.group?.number ?? ''} créé : ${res.reservations.length} réservations`);
        nav(res.group ? `/dossiers/${res.group.id}` : `/reservations/${res.reservations[0].id}`);
        return;
      }
      const r = await createReservation(
        store, data,
        {
          vehicleId, clientId, start: sIso, end: eIso, withDriver: driverOn, notes: notes || null, formula, packageId: packageId || null,
          passengers: pax || null, driverId: driverOn ? driverId || null : null, missionFees: Number(missionFees) || 0, fuelIncluded,
          itinerary, crossBorder,
          transferKind: flight.transferKind, flightNumber: flight.flightNumber, flightAt: flight.flightAt ? fromLocalInput(flight.flightAt) : null,
        },
        new Date(), billing,
      );
      await refresh();
      toast(`Réservation ${r.number} créée`);
      nav(`/reservations/${r.id}`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Nouvelle réservation" onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <div className="grid-2">
          <label className="field">
            Formule
            <select value={formula} onChange={(e) => { setFormula(e.target.value as Formula); setVehicleId(''); }}>
              {FORMULAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          <label className="field">
            Passagers
            <input type="number" min={1} max={99} inputMode="numeric" value={passengers} onChange={(e) => setPassengers(e.target.value)} placeholder="Nombre de personnes" />
          </label>
        </div>
        {formula === 'forfait' && (
          <label className="field">
            Forfait
            <select required value={packageId} onChange={(e) => { setPackageId(e.target.value); setVehicleId(''); }}>
              <option value="">Choisir un forfait</option>
              {packages.map((k) => <option key={k.id} value={k.id}>{k.label} · {k.category} · {money(k.price)}</option>)}
            </select>
            {packages.length === 0 && <span className="hint">Aucun forfait : créez-les dans Flotte › Tarifs.</span>}
          </label>
        )}
        <FlightFields value={flight} onChange={setFlight}
          onFlightTime={(local, kind) => setStart(toLocalInput(suggestedPickup(kind, fromLocalInput(local))))} />
        <div className="grid-2">
          <label className="field">
            {flight.transferKind ? 'Prise en charge' : 'Départ'}
            <input type="datetime-local" required value={start} onChange={(e) => setStart(e.target.value)} />
            {sIso && flight.flightAt && flightWarning({ transferKind: flight.transferKind, flightAt: fromLocalInput(flight.flightAt) }, sIso) && (
              <span className="hint" style={{ color: 'var(--ocre-text)' }}>{flightWarning({ transferKind: flight.transferKind, flightAt: fromLocalInput(flight.flightAt) }, sIso)}</span>
            )}
          </label>
          {formula === 'forfait' ? (
            <div className="field">
              Fin prévue
              <span className="small" style={{ padding: '10px 0' }}>{eIso ? `${dateShort(eIso)} à ${time(eIso)} (${pkg?.hours} h)` : '—'}</span>
            </div>
          ) : (
            <label className="field">
              Retour prévu
              <input type="datetime-local" required value={end} onChange={(e) => setEnd(e.target.value)} />
            </label>
          )}
        </div>
        <label className="field">
          Véhicule
          <select required value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
            <option value="">Choisir un véhicule disponible</option>
            {vehicleOptions(vehicleId)}
          </select>
          <span className="hint">
            {pluriel(free.filter((f) => !f.busy && !f.small).length, 'véhicule libre')}{pax && !isGroup ? ` pour ${pluriel(pax, 'passager')}` : ''} sur la période
            {vehicle?.luggage != null && !isGroup ? ` · ${vehicle.luggage} bagages` : ''}
          </span>
          {(() => {
            const late = free.find((f) => f.v.id === vehicleId)?.late;
            return late ? <span className="hint" role="status" style={{ color: late.blocking ? 'var(--danger)' : 'var(--ocre-text)' }}>{retardMessage(late)}</span> : null;
          })()}
        </label>
        {extra.map((x, i) => {
          const xv = data.vehicles.find((v) => v.id === x.vehicleId);
          return (
            <div key={i} className="group-line">
              <label className="field grow">
                Véhicule {i + 2}
                <select required value={x.vehicleId} onChange={(e) => setExtra(extra.map((y, j) => (j === i ? { ...y, vehicleId: e.target.value } : y)))}>
                  <option value="">Choisir un véhicule disponible</option>
                  {vehicleOptions(x.vehicleId)}
                </select>
              </label>
              {(driverOn || xv?.driverRequired) && (
                <label className="field grow">
                  Chauffeur
                  <select value={x.driverId} onChange={(e) => setExtra(extra.map((y, j) => (j === i ? { ...y, driverId: e.target.value } : y)))}>
                    <option value="">À désigner plus tard</option>
                    {driverOptions(xv, x.driverId)}
                  </select>
                </label>
              )}
              <button type="button" className="btn btn-ghost" aria-label={`Retirer le véhicule ${i + 2}`} onClick={() => setExtra(extra.filter((_, j) => j !== i))}>Retirer</button>
            </div>
          );
        })}
        <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-ghost" onClick={() => setExtra([...extra, { vehicleId: '', driverId: '' }])} disabled={extra.length >= 19}>
            + Ajouter un véhicule
          </button>
          {isGroup && (
            <span className="hint">
              Dossier de groupe : {pluriel(chosen.length, 'véhicule')}{capacity !== null ? ` · ${capacity} places passagers` : ''}
              {pax && capacity !== null && capacity < pax ? <strong style={{ color: 'var(--danger)' }}> pour {pax} passagers, il manque des places</strong> : ''}
            </span>
          )}
        </div>
        {isGroup && (
          <label className="field">
            Nom du dossier (facultatif)
            <input value={groupLabel} maxLength={120} onChange={(e) => setGroupLabel(e.target.value)} placeholder="Ex. : Circuit Casamance, groupe Voyageurs du Monde" />
          </label>
        )}
        <div className="stack" style={{ gap: 4 }}>
          <ClientPicker value={clientId} onChange={setClientId} />
          {client?.score === 'surveiller' && <span className="hint" style={{ color: 'var(--ocre-text)' }}>Client à surveiller : vérifiez la caution avant la remise des clés.</span>}
          {!driverOn && client?.licenseExpiry && validPeriod && Date.parse(client.licenseExpiry) < Date.parse(eIso) && (
            <span className="hint" style={{ color: 'var(--danger)' }}>Le permis expire avant la fin de la location.</span>
          )}
        </div>
        <fieldset className="stack form-group">
          <legend>Chauffeur et voyage</legend>
          <label className="check">
            <input type="checkbox" checked={driverOn} disabled={!!vehicle?.driverRequired || formula === 'forfait' || !!flight.transferKind} onChange={(e) => setWithDriver(e.target.checked)} />
            Avec chauffeur{vehicle?.driverRequired ? ' (obligatoire pour ce véhicule)' : formula === 'forfait' ? ' (inclus dans le forfait)' : ''}
          </label>
          {driverOn && (
            <div className="grid-2">
              <label className="field">
                {isGroup ? 'Chauffeur du véhicule 1' : 'Chauffeur'}
                <select value={driverId} onChange={(e) => setDriverId(e.target.value)}>
                  <option value="">À désigner plus tard</option>
                  {driverOptions(vehicle, driverId)}
                </select>
                {(() => {
                  const d = drivers.find((x) => x.id === driverId);
                  const msg = d && validPeriod ? driverBlocker(d, vehicle, sIso, eIso, data.driver_absences, data.vtc_contracts) ?? driverWarning(d, vehicle) : null;
                  return msg ? <span className="hint" style={{ color: 'var(--ocre-text)' }}>{msg}</span> : (
                    <span className="hint">Les chauffeurs pris, absents ou sans le bon permis{vehicle?.seats && vehicle.seats > 9 ? ' (D1 ou D pour ce véhicule)' : ''} sont grisés.</span>
                  );
                })()}
              </label>
              <label className="field">
                Frais de mission{isGroup ? ' par véhicule' : ''} ({cur()})
                <input type="number" min={0} inputMode="numeric" value={missionFees} onChange={(e) => setMissionFees(e.target.value)} placeholder="Hébergement, repas hors de la ville" />
              </label>
            </div>
          )}
          <label className="field">
            Itinéraire (facultatif)
            <input value={itinerary} maxLength={500} onChange={(e) => setItinerary(e.target.value)} placeholder="Ex. : aéroport, centre-ville, plage, retour à l’hôtel" />
          </label>
          <div className="grid-2">
            <label className="field">
              Sortie du territoire
              <input value={crossBorder} maxLength={120} onChange={(e) => setCrossBorder(e.target.value)} placeholder="Non autorisée (sinon : Gambie, Mali…)" />
            </label>
            <label className="check" style={{ alignSelf: 'end' }}>
              <input type="checkbox" checked={fuelIncluded} onChange={(e) => setFuelIncluded(e.target.checked)} />
              Carburant inclus dans le prix
            </label>
          </div>
        </fieldset>
        <label className="field">
          Notes (facultatif)
          <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        {isGroup && validPeriod && lineVehicles.length === chosen.length && chosen.length > 1 && !priceError && (
          <div className="notice">
            <strong>{money(groupTotal)}</strong> pour {chosen.length} véhicules · cautions {money(groupCaution)} au total
            <br /><span className="small">Une réservation et une facture par véhicule, réunies dans un dossier avec un relevé unique pour le client.</span>
          </div>
        )}
        {qt && !isGroup && (
          <div className="notice">
            <strong>{money(qt.total)}</strong>{' '}
            {formula === 'forfait' ? `forfait ${qt.label}` : formula === 'demi_journee' ? 'pour une demi-journée' : `pour ${qt.days} jour(s) à ${money(qt.dailyRate)}/jour`}
            {qt.missionFees ? `, dont ${money(qt.missionFees)} de frais de mission` : ''} · caution {money(qt.caution)}
            {qt.kmIncluded !== null ? ` · ${qt.kmIncluded} km inclus` : ' · kilométrage non compté'}
            {qt.dealNote && <><br /><span className="small" style={{ color: 'var(--success)', fontWeight: 600 }}>{qt.dealNote}</span></>}
            {qt.seasonNote && <><br /><span className="small" style={{ color: 'var(--ocre-text)', fontWeight: 600 }}>Saison : {qt.seasonNote}</span></>}
          </div>
        )}
        {priceError && <div className="error">{priceError}</div>}
        <ErrorBox error={error} />
        <div className="modal-foot">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Annuler
          </button>
          <button className="btn btn-primary" disabled={busy || !qt || (isGroup && (chosen.length !== extra.length + 1 || !!priceError))}>
            {isGroup ? `Créer le dossier (${extra.length + 1} véhicules)` : 'Créer la réservation'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
