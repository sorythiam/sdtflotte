import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Empty, ErrorBox, Modal } from '../components/ui';
import { payStatusLabel } from '../domain/billing';
import { whatsappLink } from '../domain/booking';
import {
  bookingBalance, departureInvoiceState, departureMargin, excursionsUrl, fillOf, invoicesOf, isLive, isShuttle, KINDS, kindLabel, listPrice, matchShuttles, paidOnInvoice, pickupList,
  seatsOf, STATUSES, suggestedShuttleStart, unbilledForHotel, type Departure, type DepartureBooking, type DepartureKind, type Payer, type Pricing,
} from '../domain/departures';
import { dateLong, dateShort, fromLocalInput, money, num, time, toLocalInput } from '../domain/format';
import type { PaymentMethod } from '../domain/types';
import {
  addBooking, cancelBooking, createDeparture, invoiceBooking, invoiceHotel, recordDeparturePayment, updateBooking, updateDeparture, type BookingInput, type DepartureInput,
} from '../data/departureServices';
import { useData } from '../state/DataContext';
import { useBilling } from '../state/useBilling';
import { methodLabel } from './ReservationDetail';

const n = (v: string) => Number(v.replace(/\s/g, '')) || 0;
const places = (b: Pick<DepartureBooking, 'adults' | 'children'>, pricing: Pricing) =>
  pricing === 'adulte_enfant'
    ? [b.adults && `${b.adults} adulte${b.adults > 1 ? 's' : ''}`, b.children && `${b.children} enfant${b.children > 1 ? 's' : ''}`].filter(Boolean).join(' + ')
    : `${seatsOf(b)} place${seatsOf(b) > 1 ? 's' : ''}`;

function Gauge({ booked, limit }: { booked: number; limit: number }) {
  const pct = Math.min(100, Math.round((booked / Math.max(1, limit)) * 100));
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
      <span aria-hidden="true" style={{ width: 64, height: 8, borderRadius: 4, background: 'var(--sable)', overflow: 'hidden', display: 'inline-block' }}>
        <span style={{ display: 'block', height: '100%', width: `${pct}%`, background: booked > limit ? 'var(--danger)' : 'var(--atlantique)' }} />
      </span>
      <span className="num">{booked}/{limit}</span>
    </span>
  );
}

// ---------------------------------------------------------------- liste

export function Departures() {
  const { data, now, can } = useData();
  const nav = useNavigate();
  const [tab, setTab] = useState<'avenir' | 'passees' | 'annulees'>('avenir');
  const [params] = useSearchParams();
  const [creating, setCreating] = useState(params.has('nouvelle'));
  const [placing, setPlacing] = useState(false);
  const [sharing, setSharing] = useState(false);
  const canWrite = can('direction', 'agent');

  const t = now.getTime();
  const list = data.departures
    .filter((d) => (tab === 'annulees' ? d.status === 'annulee' : d.status !== 'annulee' && (tab === 'avenir' ? Date.parse(d.end) >= t - 6 * 3600000 && d.status !== 'terminee' : Date.parse(d.end) < t - 6 * 3600000 || d.status === 'terminee')))
    .sort((a, b) => (tab === 'avenir' ? a.start.localeCompare(b.start) : b.start.localeCompare(a.start)));
  const vehicle = (id: string | null) => data.vehicles.find((v) => v.id === id);
  const driver = (id: string | null) => data.drivers.find((d) => d.id === id);

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Excursions et navettes</h1>
          <p className="small muted" style={{ margin: 0 }}>
            Vendues à la place : un véhicule, plusieurs clients, chacun sa facture ou un relevé groupé par hôtel.
          </p>
        </div>
        <div className="head-actions">
          {canWrite && <button className="btn" onClick={() => setSharing(true)}>Lien et QR code</button>}
          {canWrite && <button className="btn" onClick={() => setPlacing(true)}>Placer un voyageur sur une navette</button>}
          {canWrite && <button className="btn btn-primary" onClick={() => setCreating(true)}>Nouvelle excursion ou navette</button>}
        </div>
      </header>
      <div className="row" style={{ gap: 12, flexWrap: 'wrap', marginTop: -8 }}>
        <Link className="small" to="/planning/sorties">Planning et taux d’occupation</Link>
        {can('direction', 'agent', 'comptable') && <Link className="small" to="/sorties/releves">Relevés des hôtels</Link>}
      </div>

      <div className="tabs" role="group" aria-label="Sorties">
        {([['avenir', 'À venir'], ['passees', 'Passées'], ['annulees', 'Annulées']] as const).map(([k, l]) => (
          <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>

      <section className="card table-wrap">
        {list.length === 0 ? (
          <Empty>{tab === 'avenir' ? 'Aucune sortie prévue. Créez une excursion ou une navette, puis inscrivez les clients au fur et à mesure.' : 'Aucune sortie.'}</Empty>
        ) : (
          <>
          <div className="m-only m-cards">
            {list.map((d) => {
              const v = vehicle(d.vehicleId);
              const f = fillOf(d, data.departure_bookings, v);
              return (
                <Link key={d.id} to={`/sorties/${d.id}`} className="m-card" style={{ textDecoration: 'none', color: 'var(--ink)' }}>
                  <div className="m-row"><strong>{d.label}</strong><span className={`badge ${STATUSES[d.status][1]}`}>{STATUSES[d.status][0]}</span></div>
                  <div className="m-row small"><span>{dateShort(d.start)} · {time(d.start)}</span><Gauge booked={f.booked} limit={f.limit} /></div>
                  <div className="small muted">{v ? `${v.brand} ${v.model} · ${v.plate}` : 'Véhicule à affecter'}{f.belowMin ? ` · seuil ${d.minPax} non atteint` : ''}</div>
                </Link>
              );
            })}
          </div>
          <table className="data d-only">
            <thead>
              <tr><th>Date</th><th>Sortie</th><th>Véhicule et chauffeur</th><th>Places</th><th className="right">Chiffre d’affaires</th><th>Statut</th></tr>
            </thead>
            <tbody>
              {list.map((d) => {
                const v = vehicle(d.vehicleId);
                const f = fillOf(d, data.departure_bookings, v);
                return (
                  <tr key={d.id} onClick={() => nav(`/sorties/${d.id}`)} style={{ cursor: 'pointer' }}>
                    <td style={{ whiteSpace: 'nowrap' }}>{dateShort(d.start)}<br /><span className="muted">{time(d.start)}</span></td>
                    <td><Link to={`/sorties/${d.id}`}><strong>{d.label}</strong></Link><br /><span className="muted small">{kindLabel(d.kind)} · {d.number}</span></td>
                    <td>
                      {v ? <>{v.brand} {v.model} · {v.plate}</> : <span className="badge badge-warning">Véhicule à affecter</span>}
                      <br /><span className="muted small">{driver(d.driverId)?.name ?? 'Chauffeur à affecter'}</span>
                    </td>
                    <td>
                      <Gauge booked={f.booked} limit={f.limit} />
                      {f.belowMin && <><br /><span className="small" style={{ color: 'var(--warning, #B54708)' }}>seuil {d.minPax} non atteint</span></>}
                      {(() => { const m = departureMargin(d, data.departure_bookings); return m.verdict === 'sans_cout' ? null : <><br /><span className="small" style={{ color: m.margin < 0 ? 'var(--danger)' : 'var(--success)' }}>marge {money(m.margin)}{m.missing > 0 ? `, ${m.missing} pers. sous le seuil` : ''}</span></>; })()}
                    </td>
                    <td className="right num">{money(f.revenue)}</td>
                    <td><span className={`badge ${STATUSES[d.status][1]}`}>{STATUSES[d.status][0]}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </>
        )}
      </section>

      {creating && <DepartureDialog onClose={() => setCreating(false)} onSaved={(d) => nav(`/sorties/${d.id}`)} />}
      {placing && <ShuttleFinder onClose={() => setPlacing(false)} />}
      {sharing && <ShareExcursions onClose={() => setSharing(false)} />}
    </>
  );
}

// ---------------------------------------------------------------- création et modification

function DepartureDialog({ departure, initial, onClose, onSaved }: { departure?: Departure; initial?: Partial<DepartureInput>; onClose: () => void; onSaved?: (d: Departure) => void }) {
  const { data, store, refresh, toast, now } = useData();
  const base = departure ?? initial;
  const tomorrow = new Date(now.getTime() + 86400000);
  tomorrow.setHours(8, 0, 0, 0);
  const [f, setF] = useState({
    kind: (base?.kind ?? 'excursion') as DepartureKind,
    label: base?.label ?? '',
    destination: base?.destination ?? '',
    meetingPoint: base?.meetingPoint ?? '',
    start: toLocalInput(base?.start ?? tomorrow.toISOString()),
    end: toLocalInput(base?.end ?? new Date(tomorrow.getTime() + 9 * 3600000).toISOString()),
    vehicleId: base?.vehicleId ?? '',
    driverId: base?.driverId ?? '',
    capacity: String(base?.capacity ?? 14),
    minPax: base?.minPax != null ? String(base.minPax) : '',
    pricing: (base?.pricing ?? 'adulte_enfant') as Pricing,
    priceAdult: base?.priceAdult != null ? String(base.priceAdult) : '',
    priceChild: base?.priceChild != null ? String(base.priceChild) : '',
    notes: base?.notes ?? '',
    online: base?.online ?? false,
    fixedCost: base?.fixedCost ? String(base.fixedCost) : '',
    perPaxCost: base?.perPaxCost ? String(base.perPaxCost) : '',
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const vehicles = data.vehicles.filter((v) => (!v.outOfService && (v.seats == null || v.seats > 4)) || v.id === f.vehicleId);
  const chosen = data.vehicles.find((v) => v.id === f.vehicleId);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const row: DepartureInput = {
      kind: f.kind, label: f.label.trim(), destination: f.destination.trim() || null, meetingPoint: f.meetingPoint.trim() || null,
      start: fromLocalInput(f.start), end: fromLocalInput(f.end), vehicleId: f.vehicleId || null, driverId: f.driverId || null,
      capacity: n(f.capacity), minPax: f.minPax.trim() ? n(f.minPax) : null, pricing: f.pricing, priceAdult: n(f.priceAdult),
      priceChild: f.pricing === 'adulte_enfant' ? n(f.priceChild) : null, status: departure?.status ?? 'ouverte', notes: f.notes.trim() || null,
      online: f.online, fixedCost: f.fixedCost.trim() ? n(f.fixedCost) : 0, perPaxCost: f.perPaxCost.trim() ? n(f.perPaxCost) : 0,
    };
    setBusy(true);
    try {
      const saved = departure ? await updateDeparture(store, data, departure, row) : await createDeparture(store, data, row);
      await refresh();
      toast(departure ? 'Sortie modifiée' : 'Sortie créée');
      onClose();
      onSaved?.(saved);
    } catch (ex) {
      setError((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={departure ? `Modifier ${departure.label}` : 'Nouvelle excursion ou navette'} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <div className="grid-2">
          <label className="field">
            Type
            <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as DepartureKind })}>
              {KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          <label className="field">
            Nom de la sortie
            <input required maxLength={120} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder={isShuttle(f.kind) ? 'ex. Navette AIBD → Saly' : 'ex. Excursion Lac Rose'} />
          </label>
          <label className="field">
            Départ
            <input type="datetime-local" required value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} />
          </label>
          <label className="field">
            Retour prévu
            <input type="datetime-local" required value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} />
          </label>
          <label className="field">
            Destination (facultatif)
            <input maxLength={160} value={f.destination} onChange={(e) => setF({ ...f, destination: e.target.value })} placeholder="ex. Lac Rose, village peul" />
          </label>
          <label className="field">
            Point de rendez-vous (facultatif)
            <input maxLength={160} value={f.meetingPoint} onChange={(e) => setF({ ...f, meetingPoint: e.target.value })} placeholder={isShuttle(f.kind) ? 'ex. AIBD, sortie des arrivées' : 'ex. ramassage dans les hôtels'} />
          </label>
          <label className="field">
            Places à vendre
            <input required inputMode="numeric" value={f.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value.replace(/\D/g, '') })} />
          </label>
          <label className="field">
            Seuil minimum (facultatif)
            <input inputMode="numeric" value={f.minPax} onChange={(e) => setF({ ...f, minPax: e.target.value.replace(/\D/g, '') })} placeholder="alerte la veille en dessous" />
          </label>
        </div>

        <fieldset className="form-group stack" style={{ gap: 6 }}>
          <legend>Coûts du départ (pour la marge et le seuil de rentabilité)</legend>
          <div className="grid-2">
            <label className="field">Coûts fixes<input inputMode="numeric" value={f.fixedCost} onChange={(e) => setF({ ...f, fixedCost: e.target.value.replace(/\D/g, '') })} placeholder="véhicule, chauffeur, guide, carburant" /></label>
            <label className="field">Coût par personne<input inputMode="numeric" value={f.perPaxCost} onChange={(e) => setF({ ...f, perPaxCost: e.target.value.replace(/\D/g, '') })} placeholder="entrées, repas, pirogue" /></label>
          </div>
        </fieldset>
        <label className="check">
          <input type="checkbox" checked={f.online} onChange={(e) => setF({ ...f, online: e.target.checked })} />
          Ouverte à la réservation en ligne (lien de l’agence et QR codes des hôtels)
        </label>

        <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="small muted">Prix</legend>
          <div className="tabs" role="group" aria-label="Prix">
            <button type="button" aria-pressed={f.pricing === 'adulte_enfant'} onClick={() => setF({ ...f, pricing: 'adulte_enfant' })}>Adulte et enfant</button>
            <button type="button" aria-pressed={f.pricing === 'place'} onClick={() => setF({ ...f, pricing: 'place' })}>Prix unique par place</button>
          </div>
          <div className="grid-2">
            <label className="field">
              {f.pricing === 'place' ? 'Prix par place' : 'Prix adulte'}
              <input required inputMode="numeric" value={f.priceAdult} onChange={(e) => setF({ ...f, priceAdult: e.target.value.replace(/[^\d]/g, '') })} />
            </label>
            {f.pricing === 'adulte_enfant' && (
              <label className="field">
                Prix enfant
                <input required inputMode="numeric" value={f.priceChild} onChange={(e) => setF({ ...f, priceChild: e.target.value.replace(/[^\d]/g, '') })} />
              </label>
            )}
          </div>
        </fieldset>

        <div className="grid-2">
          <label className="field">
            Véhicule (peut s’affecter la veille)
            <select value={f.vehicleId} onChange={(e) => setF({ ...f, vehicleId: e.target.value })}>
              <option value="">À affecter plus tard</option>
              {vehicles.map((v) => <option key={v.id} value={v.id}>{v.brand} {v.model} · {v.plate}{v.seats ? ` · ${v.seats - 1} places` : ''}</option>)}
            </select>
          </label>
          <label className="field">
            Chauffeur
            <select value={f.driverId} onChange={(e) => setF({ ...f, driverId: e.target.value })}>
              <option value="">À affecter plus tard</option>
              {data.drivers.filter((d) => d.active || d.id === f.driverId).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
        </div>
        {chosen?.seats && n(f.capacity) > chosen.seats - 1 && (
          <p className="small" style={{ margin: 0 }}>Ce véhicule n’a que {chosen.seats - 1} places passagers : la sortie sera limitée à {chosen.seats - 1}.</p>
        )}
        <label className="field">
          Notes (facultatif)
          <textarea maxLength={2000} rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="ex. déjeuner inclus, prévoir de l’eau" />
        </label>
        <ErrorBox error={error} />
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" disabled={busy}>{departure ? 'Enregistrer' : 'Créer'}</button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- fiche d'une sortie

export function DeparturePage() {
  const { id } = useParams();
  const { data, store, refresh, toast, can, now, session } = useData();
  const billing = useBilling();
  const [editing, setEditing] = useState(false);
  const [booking, setBooking] = useState<DepartureBooking | 'new' | null>(null);
  const [paying, setPaying] = useState<DepartureBooking | null>(null);
  const [error, setError] = useState<string | null>(null);
  const d = data.departures.find((x) => x.id === id);
  if (!d) return <div className="card"><p>Sortie introuvable.</p><Link to="/sorties">Retour aux sorties</Link></div>;
  const canWrite = can('direction', 'agent');
  const canPay = can('direction', 'agent', 'comptable');
  const v = data.vehicles.find((x) => x.id === d.vehicleId);
  const dr = data.drivers.find((x) => x.id === d.driverId);
  const f = fillOf(d, data.departure_bookings, v);
  const rows = data.departure_bookings.filter((b) => b.departureId === d.id).sort((a, b) => (a.status === 'annulee' ? 1 : 0) - (b.status === 'annulee' ? 1 : 0) || a.createdAt.localeCompare(b.createdAt));
  const bal = (b: DepartureBooking) => bookingBalance(b, data.invoices, data.departure_payments);
  const paid = rows.reduce((s, b) => s + bal(b).paid, 0);
  const due = rows.filter((b) => b.status !== 'annulee').reduce((s, b) => s + bal(b).remaining, 0);
  const hotelDue = rows.filter((b) => b.status !== 'annulee' && b.payer === 'hotel').reduce((s, b) => s + b.total, 0);
  const hotelName = (cid: string | null) => data.clients.find((c) => c.id === cid)?.name ?? 'l’hôtel';

  async function act(fn: () => Promise<unknown>, done: string) {
    setError(null);
    try {
      await fn();
      await refresh();
      toast(done);
    } catch (ex) {
      setError((ex as Error).message);
    }
  }
  const setStatus = (status: Departure['status']) => {
    if (status === 'annulee' && rows.some((b) => b.status !== 'annulee')) return setError('Annulez d’abord les inscriptions (les factures émises seront annulées par un avoir), puis la sortie.');
    void act(() => updateDeparture(store, data, d, { status }), status === 'annulee' ? 'Sortie annulée' : 'Statut mis à jour');
  };
  const message = (b: DepartureBooking) => {
    const pick = b.pickupAt ? `Ramassage à ${time(b.pickupAt)}${b.hotel ? ` à ${b.hotel}` : ''}.` : d.meetingPoint ? `Rendez-vous : ${d.meetingPoint}.` : '';
    const veh = v ? ` Véhicule ${v.brand} ${v.model}, immatriculé ${v.plate}${dr ? `, chauffeur ${dr.name}` : ''}.` : '';
    const rest = bal(b).remaining;
    return `Bonjour ${b.name.split(' ')[0]}, votre ${kindLabel(d.kind).toLowerCase()} « ${d.label} » est confirmée le ${dateLong(d.start)} à ${time(d.start)} (${places(b, d.pricing)}). ${pick}${veh}${rest > 0 ? ` Reste à payer : ${money(rest)}.` : ''} ${session!.org.name}`.replace(/\s+/g, ' ').trim();
  };

  const cellsOf = (b: DepartureBooking) => {
    const x = bal(b);
    const inv = invoicesOf(b.id, data.invoices);
    const off = b.status === 'annulee';
    return {
      off,
      who: (
        <>
          <strong>{b.name}</strong>{b.status === 'absent' && <> <span className="badge badge-danger">Absent</span></>}{off && <> <span className="badge badge-muted">Annulée</span></>}
          {b.source === 'en_ligne' && <> <span className="badge badge-info">En ligne</span></>}
          {b.depositRef && <><br /><span className="small" style={{ color: 'var(--ocre-text)' }}>Acompte déclaré {b.depositMethod === 'wave' ? 'Wave' : 'Orange Money'} {b.depositAmount ? money(b.depositAmount) : ''} · réf. {b.depositRef} : à vérifier puis enregistrer</span></>}
          <br /><a className="small" href={whatsappLink(b.phone, message(b), session!.org.country)} target="_blank" rel="noreferrer">{b.phone} · WhatsApp</a>
        </>
      ),
      hotel: <>{b.hotel ?? '—'}{b.room && <span className="muted small"> · ch. {b.room}</span>}{b.pickupAt && <><br /><span className="muted small">ramassage {time(b.pickupAt)}</span></>}</>,
      flight: <>{b.flightNumber ?? '—'}{b.flightAt && <span className="muted small"> · {time(b.flightAt)}</span>}</>,
      price: <>{money(b.total)}{b.total !== b.listTotal && <><br /><span className="muted small">catalogue {money(b.listTotal)}</span></>}</>,
      pay: b.payer === 'hotel' ? (
        <span className="small">Relevé de {hotelName(b.hotelClientId)}{inv[0] && <> · <Link to={`/factures/${inv[0].id}`}>{inv[0].number}</Link></>}</span>
      ) : (
        <span className="small">
          {x.remaining === 0 && x.owed > 0 ? <span className="badge badge-success">Payé</span> : x.paid > 0 ? `payé ${money(x.paid)}, reste ${money(x.remaining)}` : off ? '—' : `à payer ${money(x.remaining)}`}
          {x.refund > 0 && <> <span className="badge badge-danger">à rembourser {money(x.refund)}</span></>}
          {inv[0] && <> · <Link to={`/factures/${inv[0].id}`}>{inv[0].number}</Link></>}
        </span>
      ),
      actions: (
        <>
          {canPay && b.payer === 'passager' && ((!off && x.remaining > 0) || x.refund > 0) && <button className="btn btn-sm" onClick={() => setPaying(b)}>{x.refund > 0 ? 'Rembourser' : 'Encaisser'}</button>}{' '}
          {!off && canPay && b.payer === 'passager' && !inv.length && <button className="btn btn-sm" onClick={() => act(() => invoiceBooking(store, billing.settings, data, d, b), 'Facture émise')}>Facture</button>}{' '}
          {!off && canWrite && <button className="btn btn-sm" onClick={() => setBooking(b)}>Modifier</button>}{' '}
          {!off && canWrite && b.status === 'confirmee' && Date.parse(d.start) <= now.getTime() && <button className="btn btn-sm" onClick={() => act(() => store.update('departure_bookings', b.id, { status: 'absent' }), 'Client noté absent')}>Absent</button>}{' '}
          {!off && canWrite && <button className="btn btn-sm" onClick={() => { if (window.confirm(`Annuler l’inscription de ${b.name} ?${inv.length ? ' Sa facture sera annulée par un avoir.' : ''}`)) void act(() => cancelBooking(store, data, b), 'Inscription annulée'); }}>Annuler l’inscription</button>}
        </>
      ),
    };
  };

  return (
    <>
      <header className="page-head">
        <div>
          <span className="small muted"><Link to="/sorties">Excursions et navettes</Link> · {d.number}</span>
          <div className="row">
            <h1>{d.label}</h1>
            <span className={`badge ${STATUSES[d.status][1]}`}>{STATUSES[d.status][0]}</span>
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            {kindLabel(d.kind)} · {dateLong(d.start)}, {time(d.start)} → {time(d.end)}{d.destination ? ` · ${d.destination}` : ''}
          </p>
        </div>
        <div className="head-actions">
          <Link className="btn" to={`/sorties/${d.id}/feuille`}>Feuille de route</Link>
          {canWrite && isLive(d) && <button className="btn" onClick={() => setEditing(true)}>Modifier</button>}
          {canWrite && isLive(d) && <button className="btn btn-primary" onClick={() => setBooking('new')} disabled={f.left === 0}>Inscrire un client</button>}
        </div>
      </header>
      <ErrorBox error={error} />

      <section className="kpis" aria-label="Remplissage et encaissements">
        <div className="card kpi">
          <span className="kpi-label">Places</span>
          <span className="kpi-value"><Gauge booked={f.booked} limit={f.limit} /></span>
          <span className="small muted">{f.left} libre{f.left > 1 ? 's' : ''}{d.minPax ? ` · seuil ${d.minPax}${f.belowMin ? ', non atteint' : ', atteint'}` : ''}</span>
        </div>
        <div className="card kpi">
          <span className="kpi-label">Chiffre d’affaires</span>
          <span className="kpi-value num">{money(f.revenue, '')}</span>
          <span className="small muted">{f.bookings} inscription{f.bookings > 1 ? 's' : ''}</span>
        </div>
        {(() => {
          const m = departureMargin(d, data.departure_bookings);
          if (m.verdict === 'sans_cout') return (
            <div className="card kpi">
              <span className="kpi-label">Marge</span>
              <span className="kpi-value" style={{ fontSize: 16 }}>Coûts non renseignés</span>
              {canWrite && <button type="button" className="btn btn-sm btn-ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setEditing(true)}>Indiquer les coûts</button>}
            </div>
          );
          return (
            <div className="card kpi">
              <span className="kpi-label">Marge</span>
              <span className="kpi-value num" style={{ color: m.margin < 0 ? 'var(--danger)' : 'var(--success)' }}>{money(m.margin, '')}</span>
              <span className="small muted">
                coûts {money(m.cost)}{m.marginRate !== null ? ` · ${m.marginRate} %` : ''}
                <br />{m.breakEven === null ? 'Le prix ne couvre pas le coût par personne' : m.missing > 0 ? `Seuil : ${m.breakEven} personnes, il en manque ${m.missing}` : `Seuil de ${m.breakEven} personnes atteint`}
              </span>
            </div>
          );
        })()}
        <div className="card kpi">
          <span className="kpi-label">Encaissé</span>
          <span className="kpi-value num">{money(paid, '')}</span>
          <span className="small muted">reste {money(due)} à encaisser{hotelDue ? ` · ${money(hotelDue)} sur relevés d’hôtel` : ''}</span>
        </div>
        <div className="card kpi">
          <span className="kpi-label">Véhicule et chauffeur</span>
          <span className="kpi-value" style={{ fontSize: 16 }}>{v ? `${v.brand} ${v.model} · ${v.plate}` : 'À affecter'}</span>
          <span className="small muted">{dr ? dr.name : 'Chauffeur à affecter'}{d.meetingPoint ? ` · ${d.meetingPoint}` : ''}</span>
        </div>
      </section>

      <section className="card table-wrap" aria-labelledby="inscrits">
        <h2 id="inscrits">Inscriptions</h2>
        {rows.length === 0 ? (
          <Empty>Aucun inscrit pour l’instant.</Empty>
        ) : (
          <>
          <div className="m-only m-cards">
            {rows.map((b) => {
              const c = cellsOf(b);
              return (
                <div key={b.id} className="m-card" style={c.off ? { opacity: 0.55 } : undefined}>
                  <div className="m-row"><span>{c.who}</span><span className="num">{c.price}</span></div>
                  <div className="m-row"><span className="small">{c.hotel}</span><span className="small">{places(b, d.pricing)}</span></div>
                  {isShuttle(d.kind) && (b.flightNumber || b.flightAt) && <div className="small">Vol {c.flight}</div>}
                  <div>{c.pay}</div>
                  <div className="m-actions">{c.actions}</div>
                </div>
              );
            })}
          </div>
          <table className="data d-only">
            <thead>
              <tr><th>Client</th><th>Hôtel</th><th>Places</th>{isShuttle(d.kind) && <th>Vol</th>}<th className="right">Prix</th><th>Paiement</th><th /></tr>
            </thead>
            <tbody>
              {rows.map((b) => {
                const c = cellsOf(b);
                return (
                  <tr key={b.id} style={c.off ? { opacity: 0.55 } : undefined}>
                    <td>{c.who}</td>
                    <td>{c.hotel}</td>
                    <td>{places(b, d.pricing)}</td>
                    {isShuttle(d.kind) && <td>{c.flight}</td>}
                    <td className="right num">{c.price}</td>
                    <td>{c.pay}</td>
                    <td className="right" style={{ whiteSpace: 'nowrap' }}>{c.actions}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </>
        )}
      </section>

      {canWrite && (
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          {d.status === 'ouverte' && <button className="btn" onClick={() => setStatus('confirmee')}>Confirmer la sortie</button>}
          {isLive(d) && Date.parse(d.start) <= now.getTime() && <button className="btn" onClick={() => setStatus('terminee')}>Marquer terminée</button>}
          {isLive(d) && <button className="btn" onClick={() => setStatus('annulee')}>Annuler la sortie</button>}
          {d.status === 'annulee' && <button className="btn" onClick={() => setStatus('ouverte')}>Rouvrir</button>}
        </div>
      )}
      {d.notes && <p className="small muted">{d.notes}</p>}

      {editing && <DepartureDialog departure={d} onClose={() => setEditing(false)} />}
      {booking && <BookingDialog departure={d} booking={booking === 'new' ? undefined : booking} onClose={() => setBooking(null)} />}
      {paying && <PaymentDialog title={`Paiement de ${paying.name}`} max={Math.max(bal(paying).remaining, bal(paying).refund)} refund={bal(paying).refund > 0}
        onClose={() => setPaying(null)} onSave={(p) => recordDeparturePayment(store, { ...p, bookingId: paying.id })} />}
    </>
  );
}

// ---------------------------------------------------------------- lien public et QR code des hôtels

function ShareExcursions({ onClose }: { onClose: () => void }) {
  const { session, data } = useData();
  const [hotel, setHotel] = useState('');
  const [qr, setQr] = useState<string | null>(null);
  const org = session!.org;
  const ready = !!org.bookingSlug && !!org.bookingEnabled;
  const url = ready ? excursionsUrl(window.location.origin, org.bookingSlug!, hotel) : '';
  const online = data.departures.filter((d) => d.online && isLive(d) && Date.parse(d.start) > Date.now()).length;
  useEffect(() => {
    if (!url) return;
    let live = true;
    import('qrcode').then((q) => q.toDataURL(url, { margin: 1, width: 440, errorCorrectionLevel: 'M' })).then((x) => { if (live) setQr(x); }).catch(() => setQr(null));
    return () => { live = false; };
  }, [url]);
  const hotels = [...new Set(data.departure_bookings.map((b) => b.hotel).filter(Boolean) as string[])].sort();

  function printPoster() {
    if (!qr) return;
    const w = window.open('', '_blank', 'width=600,height=800');
    if (!w) return;
    const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
    w.document.write(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Excursions</title><style>body{font-family:system-ui,sans-serif;text-align:center;padding:40px}img{width:320px;height:320px}h1{margin:0 0 6px}p{margin:4px 0}.u{font-size:12px;color:#555}</style></head><body><h1>${esc(org.name)}</h1><p>Excursions et navettes${hotel ? ` · ${esc(hotel)}` : ''}</p><img src="${qr}" alt=""><p><strong>Scannez pour voir les places et réserver</strong></p><p class="u">${esc(url)}</p></body></html>`);
    w.document.close();
    window.setTimeout(() => w.print(), 400);
  }

  return (
    <Modal title="Réservation des excursions en ligne" onClose={onClose}>
      <div className="stack">
        {!ready ? (
          <p>Activez d’abord la page de réservation en ligne dans <Link to="/parametres/reservation">Paramètres</Link> (adresse de votre page). Les excursions y seront proposées à part.</p>
        ) : (
          <>
            <p className="small" style={{ margin: 0 }}>
              {online === 0 ? 'Aucune sortie n’est encore ouverte en ligne : cochez « Ouverte à la réservation en ligne » sur les sorties à vendre.' : `${online} sortie${online > 1 ? 's' : ''} ouverte${online > 1 ? 's' : ''} en ligne.`}
              {' '}Les clients voient les places restantes, s’inscrivent et peuvent déclarer un acompte payé sur votre Wave ou votre Orange Money. Vous vérifiez la réception avant de l’enregistrer.
            </p>
            <label className="field">Pour un hôtel (facultatif)
              <input list="hotels-qr" maxLength={120} value={hotel} onChange={(e) => setHotel(e.target.value)} placeholder="Nom de l’hôtel : pré-rempli sur la page, QR code à poser à la réception" />
              <datalist id="hotels-qr">{hotels.map((h) => <option key={h} value={h} />)}</datalist>
            </label>
            <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label="Lien de la page des excursions" />
            {qr && <div className="qr-poster"><img src={qr} alt={`QR code vers ${url}`} /></div>}
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <a className="btn" href={url} target="_blank" rel="noreferrer">Ouvrir la page</a>
              {qr && <a className="btn" href={qr} download={`qr-excursions${hotel ? '-' + hotel.toLowerCase().replace(/[^a-z0-9]+/g, '-') : ''}.png`}>Télécharger le QR code</a>}
              {qr && <button className="btn btn-primary" onClick={printPoster}>Imprimer l’affiche</button>}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- inscription

function BookingDialog({ departure: d, booking: b, preset, onClose }: { departure: Departure; booking?: DepartureBooking; preset?: Partial<BookingInput>; onClose: () => void }) {
  const { data, store, refresh, toast } = useData();
  const init = b ?? preset;
  const [f, setF] = useState({
    name: init?.name ?? '', phone: init?.phone ?? '', hotel: init?.hotel ?? '', room: init?.room ?? '',
    adults: String(init?.adults ?? (d.pricing === 'place' ? 1 : 2)), children: String(init?.children ?? 0),
    total: b ? String(b.total) : '', payer: (init?.payer ?? 'passager') as Payer, hotelClientId: init?.hotelClientId ?? '',
    flightNumber: init?.flightNumber ?? '', flightAt: init?.flightAt ? toLocalInput(init.flightAt) : '',
    pickupAt: init?.pickupAt ? toLocalInput(init.pickupAt) : '', pickupOrder: init?.pickupOrder != null ? String(init.pickupOrder) : '', notes: init?.notes ?? '',
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const adults = n(f.adults);
  const children = d.pricing === 'adulte_enfant' ? n(f.children) : 0;
  const list = listPrice(d, adults, children);
  const hotels = data.clients.filter((c) => c.kind === 'entreprise').sort((a, c) => a.name.localeCompare(c.name, 'fr'));
  const knownHotels = [...new Set(data.departure_bookings.map((x) => x.hotel).filter(Boolean) as string[])].sort();

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const input: BookingInput = {
      name: f.name, phone: f.phone, hotel: f.hotel || null, room: f.room || null, adults, children: d.pricing === 'place' ? 0 : children,
      total: f.total.trim() ? n(f.total) : undefined, payer: f.payer, hotelClientId: f.payer === 'hotel' ? f.hotelClientId || null : null,
      flightNumber: f.flightNumber || null, flightAt: f.flightAt ? fromLocalInput(f.flightAt) : null,
      pickupAt: f.pickupAt ? fromLocalInput(f.pickupAt) : null, pickupOrder: f.pickupOrder ? n(f.pickupOrder) : null, notes: f.notes || null,
    };
    if (d.pricing === 'place') input.adults = adults;
    setBusy(true);
    try {
      if (b) await updateBooking(store, data, d, b, input);
      else await addBooking(store, data, d, input);
      await refresh();
      toast(b ? 'Inscription modifiée' : 'Client inscrit');
      onClose();
    } catch (ex) {
      setError((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={b ? `Inscription de ${b.name}` : `Inscrire un client · ${d.label}`} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <div className="grid-2">
          <label className="field">Nom<input required maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label className="field">Téléphone (WhatsApp)<input required type="tel" maxLength={40} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="+221 77 …" /></label>
          <label className="field">
            Hôtel
            <input list="hotels-connus" maxLength={120} value={f.hotel} onChange={(e) => setF({ ...f, hotel: e.target.value })} placeholder="ex. Hôtel Lamantin Saly" />
            <datalist id="hotels-connus">{[...new Set([...knownHotels, ...hotels.map((h) => h.name)])].map((h) => <option key={h} value={h} />)}</datalist>
          </label>
          <label className="field">Chambre<input maxLength={20} value={f.room} onChange={(e) => setF({ ...f, room: e.target.value })} /></label>
          {d.pricing === 'adulte_enfant' ? (
            <>
              <label className="field">Adultes<input inputMode="numeric" value={f.adults} onChange={(e) => setF({ ...f, adults: e.target.value.replace(/\D/g, '') })} /></label>
              <label className="field">Enfants<input inputMode="numeric" value={f.children} onChange={(e) => setF({ ...f, children: e.target.value.replace(/\D/g, '') })} /></label>
            </>
          ) : (
            <label className="field">Places<input inputMode="numeric" value={f.adults} onChange={(e) => setF({ ...f, adults: e.target.value.replace(/\D/g, '') })} /></label>
          )}
          <label className="field">
            Prix convenu (catalogue {money(list)})
            <input inputMode="numeric" value={f.total} onChange={(e) => setF({ ...f, total: e.target.value.replace(/\D/g, '') })} placeholder={String(list)} />
          </label>
          <label className="field">
            Qui paie ?
            <select value={f.payer} onChange={(e) => setF({ ...f, payer: e.target.value as Payer })}>
              <option value="passager">Le client</option>
              <option value="hotel">L’hôtel, sur son relevé</option>
            </select>
          </label>
          {f.payer === 'hotel' && (
            <label className="field">
              Hôtel facturé
              <select required value={f.hotelClientId} onChange={(e) => setF({ ...f, hotelClientId: e.target.value })}>
                <option value="">Choisir</option>
                {hotels.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
              </select>
              {hotels.length === 0 && <span className="small muted">Créez d’abord l’hôtel dans Clients, en entreprise.</span>}
            </label>
          )}
          {isShuttle(d.kind) && (
            <>
              <label className="field">N° de vol<input maxLength={12} value={f.flightNumber} onChange={(e) => setF({ ...f, flightNumber: e.target.value.toUpperCase() })} placeholder="ex. SN205" /></label>
              <label className="field">{d.kind === 'navette_depart' ? 'Décollage' : 'Atterrissage'}<input type="datetime-local" value={f.flightAt} onChange={(e) => setF({ ...f, flightAt: e.target.value })} /></label>
            </>
          )}
          <label className="field">Heure de ramassage (facultatif)<input type="datetime-local" value={f.pickupAt} onChange={(e) => setF({ ...f, pickupAt: e.target.value })} /></label>
          <label className="field">Ordre de ramassage (facultatif)<input inputMode="numeric" value={f.pickupOrder} onChange={(e) => setF({ ...f, pickupOrder: e.target.value.replace(/\D/g, '') })} placeholder="1, 2, 3…" /></label>
        </div>
        <label className="field">Notes (facultatif)<input maxLength={1000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="ex. siège bébé, végétarien" /></label>
        <ErrorBox error={error} />
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" disabled={busy}>{b ? 'Enregistrer' : 'Inscrire'}</button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- navettes : regrouper les voyageurs d'un même horaire

function ShuttleFinder({ onClose }: { onClose: () => void }) {
  const { data } = useData();
  const [kind, setKind] = useState<DepartureKind>('navette_arrivee');
  const [flightAt, setFlightAt] = useState('');
  const [seats, setSeats] = useState('1');
  const [target, setTarget] = useState<Departure | null>(null);
  const [creating, setCreating] = useState(false);
  const iso = flightAt ? fromLocalInput(flightAt) : null;
  const matches = iso ? matchShuttles(kind, iso, Math.max(1, n(seats)), data.departures, data.departure_bookings, data.vehicles) : [];
  const preset = { flightAt: iso, adults: Math.max(1, n(seats)), children: 0 } as Partial<BookingInput>;

  if (target) return <BookingDialog departure={target} preset={preset} onClose={onClose} />;
  if (creating && iso) {
    const start = suggestedShuttleStart(kind, iso);
    return (
      <DepartureDialog
        initial={{ kind, label: kind === 'navette_depart' ? 'Navette vers AIBD' : 'Navette AIBD', start, end: new Date(Date.parse(start) + 2 * 3600000).toISOString(), capacity: 14, pricing: 'place' }}
        onClose={() => setCreating(false)}
        onSaved={(d) => setTarget(d)}
      />
    );
  }
  return (
    <Modal title="Placer un voyageur sur une navette" onClose={onClose}>
      <div className="stack">
        <p className="small muted" style={{ margin: 0 }}>Indiquez le vol : Yoon Fleet propose les navettes du même sens à moins d’1 h 30, avec assez de places, pour regrouper les clients dans un même véhicule.</p>
        <div className="grid-2">
          <label className="field">
            Sens
            <select value={kind} onChange={(e) => setKind(e.target.value as DepartureKind)}>
              <option value="navette_arrivee">Arrivée à l’aéroport</option>
              <option value="navette_depart">Départ de l’aéroport</option>
            </select>
          </label>
          <label className="field">{kind === 'navette_depart' ? 'Heure de décollage' : 'Heure d’atterrissage'}<input type="datetime-local" value={flightAt} onChange={(e) => setFlightAt(e.target.value)} /></label>
          <label className="field">Places<input inputMode="numeric" value={seats} onChange={(e) => setSeats(e.target.value.replace(/\D/g, ''))} /></label>
        </div>
        {iso && (
          matches.length ? (
            <ul className="stack" style={{ gap: 8, margin: 0, padding: 0, listStyle: 'none' }}>
              {matches.map((m) => (
                <li key={m.departure.id} className="row" style={{ justifyContent: 'space-between' }}>
                  <span><strong>{m.departure.label}</strong> · {dateShort(m.departure.start)} à {time(m.departure.start)} · {m.left} place{m.left > 1 ? 's' : ''} libre{m.left > 1 ? 's' : ''}</span>
                  <button className="btn btn-sm btn-primary" onClick={() => setTarget(m.departure)}>Inscrire ici</button>
                </li>
              ))}
            </ul>
          ) : <p className="small" style={{ margin: 0 }}>Aucune navette compatible. Créez-en une : le départ est proposé {kind === 'navette_depart' ? '3 h avant le décollage' : '1 h après l’atterrissage'}.</p>
        )}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="btn" onClick={onClose}>Fermer</button>
          <button className="btn" disabled={!iso} onClick={() => setCreating(true)}>Créer une nouvelle navette</button>
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- encaissement

function PaymentDialog({ title, max, refund, onClose, onSave }: { title: string; max: number; refund?: boolean; onClose: () => void; onSave: (p: { amount: number; method: PaymentMethod; reference: string | null; kind: 'paiement' | 'remboursement' }) => Promise<unknown> }) {
  const { refresh, toast } = useData();
  const [amount, setAmount] = useState(String(max || ''));
  const [method, setMethod] = useState<PaymentMethod>('wave');
  const [reference, setReference] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await onSave({ amount: n(amount), method, reference: reference || null, kind: refund ? 'remboursement' : 'paiement' });
      await refresh();
      toast(refund ? 'Remboursement enregistré' : 'Paiement enregistré');
      onClose();
    } catch (ex) {
      setError((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={refund ? title.replace('Paiement', 'Remboursement') : title} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <div className="grid-2">
          <label className="field">Montant{max > 0 && <span className="small muted"> ({refund ? 'trop-perçu' : 'reste'} {money(max)})</span>}<input required inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} /></label>
          <label className="field">
            Moyen
            <select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
              {(Object.keys(methodLabel) as PaymentMethod[]).map((m) => <option key={m} value={m}>{methodLabel[m]}</option>)}
            </select>
          </label>
          <label className="field">Référence (facultatif)<input maxLength={80} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="n° de transaction Wave, chèque…" /></label>
        </div>
        <ErrorBox error={error} />
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" disabled={busy}>Enregistrer</button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- feuille de route du chauffeur

export function DepartureSheet() {
  const { id } = useParams();
  const { data, session } = useData();
  const d = data.departures.find((x) => x.id === id);
  if (!d) return <div className="card"><p>Sortie introuvable.</p><Link to="/sorties">Retour aux sorties</Link></div>;
  const v = data.vehicles.find((x) => x.id === d.vehicleId);
  const dr = data.drivers.find((x) => x.id === d.driverId);
  const list = pickupList(d.id, data.departure_bookings);
  const bal = (b: DepartureBooking) => bookingBalance(b, data.invoices, data.departure_payments).remaining;
  const total = list.reduce((s, b) => s + seatsOf(b), 0);
  const toCollect = list.reduce((s, b) => s + bal(b), 0);
  return (
    <>
      <header className="page-head no-print">
        <div><span className="small muted"><Link to={`/sorties/${d.id}`}>{d.label}</Link></span><h1>Feuille de route</h1></div>
        <button className="btn btn-dark" onClick={() => window.print()}>Imprimer ou enregistrer en PDF</button>
      </header>
      <article className="paper">
        <h2 style={{ marginTop: 0 }}>{session?.org.name} · {d.label}</h2>
        <p style={{ margin: '4px 0' }}><strong>{dateLong(d.start)}</strong>, départ {time(d.start)}, retour prévu {time(d.end)}{d.destination ? ` · ${d.destination}` : ''}</p>
        <p style={{ margin: '4px 0' }}>Véhicule : <strong>{v ? `${v.brand} ${v.model} · ${v.plate}` : 'à affecter'}</strong> · Chauffeur : <strong>{dr?.name ?? 'à affecter'}</strong>{d.meetingPoint ? ` · Rendez-vous : ${d.meetingPoint}` : ''}</p>
        <p style={{ margin: '4px 0' }}>{total} passager{total > 1 ? 's' : ''} · {list.length} inscription{list.length > 1 ? 's' : ''}{toCollect ? ` · à encaisser à bord : ${money(toCollect)}` : ''}</p>
        <div className="m-only m-cards" style={{ marginTop: 12 }}>
          {list.map((b, i) => (
            <div key={b.id} className="m-card">
              <div className="m-row"><strong>{b.pickupOrder ?? i + 1}. {b.hotel ?? 'Sans hôtel'}{b.room ? ` · ch. ${b.room}` : ''}</strong><span>{b.pickupAt ? time(b.pickupAt) : ''}</span></div>
              <div className="m-row"><span>{b.name} · {places(b, d.pricing)}</span><a href={`tel:${b.phone.replace(/[^\d+]/g, '')}`}>Appeler</a></div>
              {isShuttle(d.kind) && (b.flightNumber || b.flightAt) && <div className="small">Vol {b.flightNumber ?? ''}{b.flightAt ? ` · ${time(b.flightAt)}` : ''}</div>}
              {b.notes && <div className="small muted">{b.notes}</div>}
              <div className="small"><strong>{b.payer === 'hotel' ? 'Payé par l’hôtel' : bal(b) ? `À encaisser : ${money(bal(b))}` : 'Payé'}</strong></div>
            </div>
          ))}
        </div>
        <table className="data d-only" style={{ marginTop: 12 }}>
          <thead>
            <tr><th>#</th><th>Ramassage</th><th>Hôtel</th><th>Ch.</th><th>Client</th><th>Téléphone</th><th>Places</th>{isShuttle(d.kind) && <th>Vol</th>}<th className="right">À encaisser</th><th>✓</th></tr>
          </thead>
          <tbody>
            {list.map((b, i) => (
              <tr key={b.id}>
                <td>{b.pickupOrder ?? i + 1}</td>
                <td>{b.pickupAt ? time(b.pickupAt) : '—'}</td>
                <td>{b.hotel ?? '—'}</td>
                <td>{b.room ?? ''}</td>
                <td>{b.name}{b.notes ? <><br /><span className="small muted">{b.notes}</span></> : null}</td>
                <td>{b.phone}</td>
                <td>{places(b, d.pricing)}</td>
                {isShuttle(d.kind) && <td>{b.flightNumber ?? ''}{b.flightAt ? ` ${time(b.flightAt)}` : ''}</td>}
                <td className="right num">{b.payer === 'hotel' ? 'hôtel' : bal(b) ? money(bal(b)) : 'payé'}</td>
                <td style={{ width: 28, borderLeft: '1px solid var(--line, #ddd)' }} />
              </tr>
            ))}
          </tbody>
        </table>
        {d.notes && <p className="small" style={{ marginTop: 12 }}>Notes : {d.notes}</p>}
      </article>
    </>
  );
}

// ---------------------------------------------------------------- relevés des hôtels

export function HotelStatements() {
  const { data, store, now, refresh, toast, can } = useData();
  const billing = useBilling();
  const months = useMemo(() => Array.from({ length: 7 }, (_, i) => { const x = new Date(now.getFullYear(), now.getMonth() + 1 - i, 1); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`; }), [now]);
  const [month, setMonth] = useState(months[1]);
  const [paying, setPaying] = useState<{ id: string; number: string; remaining: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canWrite = can('direction', 'agent', 'comptable');
  const from = `${month}-01`;
  const last = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
  const to = `${month}-${String(last).padStart(2, '0')}`;
  const label = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' }).format(new Date(`${month}-15T12:00:00`));
  const hotelIds = [...new Set(data.departure_bookings.filter((b) => b.payer === 'hotel' && b.hotelClientId).map((b) => b.hotelClientId!))];
  const hotels = hotelIds.map((id) => data.clients.find((c) => c.id === id)).filter(Boolean).sort((a, b) => a!.name.localeCompare(b!.name, 'fr')) as typeof data.clients;
  const statements = data.invoices.filter((i) => i.kind !== 'avoir' && (i.bookingIds ?? []).length > 0 && hotelIds.includes(i.clientId)).sort((a, b) => b.number.localeCompare(a.number));

  async function emit(hotelId: string) {
    setError(null);
    const hotel = data.clients.find((c) => c.id === hotelId)!;
    try {
      await invoiceHotel(store, billing.settings, hotel, unbilledForHotel(hotelId, data.departure_bookings, data.departures, data.invoices, from, to), `de ${label}`);
      await refresh();
      toast(`Relevé de ${hotel.name} émis`);
    } catch (ex) {
      setError((ex as Error).message);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <span className="small muted"><Link to="/sorties">Excursions et navettes</Link></span>
          <h1>Relevés des hôtels</h1>
          <p className="small muted" style={{ margin: 0 }}>Les clients inscrits « payé par l’hôtel » sont regroupés sur une facture par hôtel et par mois, une ligne par client et par sortie.</p>
        </div>
        <label className="field" style={{ flexDirection: 'row', alignItems: 'center' }}>
          <span className="muted">Mois</span>
          <select value={month} onChange={(e) => setMonth(e.target.value)} style={{ width: 'auto' }}>
            {months.map((m) => <option key={m} value={m}>{new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' }).format(new Date(`${m}-15T12:00:00`))}</option>)}
          </select>
        </label>
      </header>
      <ErrorBox error={error} />
      {hotels.length === 0 && <section className="card"><Empty>Aucun client facturé à un hôtel pour l’instant. À l’inscription, choisissez « L’hôtel, sur son relevé ».</Empty></section>}
      {hotels.map((h) => {
        const items = unbilledForHotel(h.id, data.departure_bookings, data.departures, data.invoices, from, to);
        const sum = items.reduce((s, x) => s + x.booking.total, 0);
        return (
          <section key={h.id} className="card table-wrap" aria-label={h.name}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <h2 style={{ margin: 0 }}>{h.name}</h2>
              {canWrite && items.length > 0 && <button className="btn btn-primary" onClick={() => emit(h.id)}>Émettre le relevé de {label} ({money(sum)} HT)</button>}
            </div>
            {items.length === 0 ? <p className="small muted">Rien à facturer en {label}.</p> : (
              <table className="data">
                <thead><tr><th>Sortie</th><th>Client</th><th>Chambre</th><th>Places</th><th className="right">Prix HT</th></tr></thead>
                <tbody>
                  {items.map(({ booking: b, departure: d }) => (
                    <tr key={b.id}>
                      <td><Link to={`/sorties/${d.id}`}>{d.label}</Link><br /><span className="muted small">{dateShort(d.start)}</span></td>
                      <td>{b.name}{b.status === 'absent' && <> <span className="badge badge-danger">Absent</span></>}</td>
                      <td>{b.room ?? '—'}</td>
                      <td>{places(b, d.pricing)}</td>
                      <td className="right num">{money(b.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        );
      })}
      {statements.length > 0 && (
        <section className="card table-wrap" aria-labelledby="releves">
          <h2 id="releves">Relevés émis</h2>
          <table className="data">
            <thead><tr><th>N°</th><th>Hôtel</th><th>Émis le</th><th>Échéance</th><th className="right">TTC</th><th>Paiement</th><th /></tr></thead>
            <tbody>
              {statements.map((i) => {
                const st = departureInvoiceState(i, data.invoices, data.departure_payments, now);
                return (
                  <tr key={i.id}>
                    <td><Link to={`/factures/${i.id}`}><strong>{i.number}</strong></Link></td>
                    <td>{i.billTo.name}</td>
                    <td>{dateShort(i.issueDate + 'T12:00:00')}</td>
                    <td>{dateShort(i.dueDate + 'T12:00:00')}</td>
                    <td className="right num">{money(i.totalTtc)}</td>
                    <td><span className={`badge ${payStatusLabel[st.status][1]}`}>{payStatusLabel[st.status][0]}</span>{st.remaining > 0 && <span className="small muted"> reste {money(st.remaining)}</span>}</td>
                    <td className="right">{canWrite && st.remaining > 0 && <button className="btn btn-sm" onClick={() => setPaying({ id: i.id, number: i.number, remaining: st.remaining })}>Enregistrer un règlement</button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="small muted">Encaissé sur les relevés : {money(statements.reduce((s, i) => s + paidOnInvoice(i.id, data.departure_payments), 0))} · {num(statements.length)} relevé{statements.length > 1 ? 's' : ''}.</p>
        </section>
      )}
      {paying && <PaymentDialog title={`Règlement du relevé ${paying.number}`} max={paying.remaining} onClose={() => setPaying(null)} onSave={(p) => recordDeparturePayment(store, { ...p, invoiceId: paying.id })} />}
    </>
  );
}
