import { useMemo, useState, type FormEvent } from 'react';
import { ExpenseTabs } from '../components/ExpenseTabs';
import { Link } from 'react-router-dom';
import { Empty, ErrorBox, Modal } from '../components/ui';
import { invoiceFees } from '../data/services';
import { whatsappLink } from '../domain/booking';
import { contractSettings } from '../domain/contract';
import {
  FINE_STATUS_LABEL, fineMessage, HOLDER_LABEL, openFines, validateFine, whoHad,
  type Fine, type FineSource, type FineStatus, type Holder,
} from '../domain/fines';
import { dateShort, dateTime, fromLocalInput, money, toLocalInput } from '../domain/format';
import { useBilling } from '../state/useBilling';
import { useData } from '../state/DataContext';

const STATUS_BADGE: Record<FineStatus, string> = { a_traiter: 'badge-warning', designe: 'badge-info', refacturee: 'badge-info', payee: 'badge-success', contestee: 'badge-muted' };

/** Amendes : retrouver qui avait le véhicule à l'heure du PV, prévenir, refacturer, garder la preuve. */
export function Fines() {
  const { data, can } = useData();
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<Fine | null>(null);
  const [all, setAll] = useState(false);
  const canWrite = can('direction', 'agent', 'comptable');
  const plate = (id: string) => data.vehicles.find((v) => v.id === id)?.plate ?? '—';
  const list = all ? [...data.fines].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)) : openFines(data.fines);
  const toBill = data.fines.filter((f) => f.status === 'a_traiter' || f.status === 'designe');
  const amountOpen = openFines(data.fines).reduce((n, f) => n + f.amount, 0);

  return (
    <>
      <ExpenseTabs />
      <header className="page-head">
        <div>
          <h1>Amendes</h1>
          <p className="small muted" style={{ margin: 0 }}>
            Saisissez le véhicule, la date et l’heure du PV : Yoon Fleet retrouve qui l’avait (client, chauffeur VTC selon son équipe, employé du carnet de bord, chauffeur d’une excursion), prépare la preuve et la refacturation.
          </p>
        </div>
        {canWrite && <button className="btn btn-primary" onClick={() => setAdding(true)} disabled={data.vehicles.length === 0}>Enregistrer une amende</button>}
      </header>

      <section className="kpis" aria-label="Totaux">
        <div className="card kpi"><span className="kpi-label">À suivre</span><strong className="kpi-value">{openFines(data.fines).length}</strong><span className="small muted">{money(amountOpen)}</span></div>
        <div className="card kpi"><span className="kpi-label">À refacturer</span><strong className="kpi-value">{toBill.length}</strong><span className="small muted">{money(toBill.reduce((n, f) => n + f.amount, 0))}</span></div>
        <div className="card kpi"><span className="kpi-label">Conducteur non trouvé</span><strong className="kpi-value">{data.fines.filter((f) => f.holderKind === 'inconnu' && f.status !== 'payee').length}</strong></div>
      </section>

      <section className="card">
        <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <h2 style={{ margin: 0 }}>{all ? 'Toutes les amendes' : 'À suivre'}</h2>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAll(!all)}>{all ? 'Seulement celles à suivre' : 'Voir toutes'}</button>
        </div>
        {list.length === 0 ? <Empty>Aucune amende {all ? 'enregistrée' : 'à suivre'}.</Empty> : (
          <ul className="vr-list">
            {list.map((f) => (
              <li key={f.id} className="vr-item">
                <div className="vr-main">
                  <div className="vr-top"><strong>{plate(f.vehicleId)}</strong> <span className={`badge ${STATUS_BADGE[f.status]}`}>{FINE_STATUS_LABEL[f.status]}</span></div>
                  <div className="small">{dateTime(f.occurredAt)}{f.offence ? ` · ${f.offence}` : ''}{f.place ? ` · ${f.place}` : ''} · <strong>{money(f.amount)}</strong>{f.dueOn ? ` · à régler avant le ${dateShort(f.dueOn)}` : ''}</div>
                  <div className="small muted">{f.holderKind === 'inconnu' ? 'Conducteur non trouvé' : `${HOLDER_LABEL[f.holderKind]} : ${f.holderName ?? '—'}`}</div>
                </div>
                <div className="vr-actions"><button className="btn btn-sm" onClick={() => setOpen(f)}>Ouvrir</button></div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {adding && <FineDialog onClose={() => setAdding(false)} />}
      {open && <FineDetail fine={data.fines.find((x) => x.id === open.id) ?? open} onClose={() => setOpen(null)} />}
    </>
  );
}

function FineDialog({ onClose }: { onClose: () => void }) {
  const { data, store, refresh, toast, now } = useData();
  const [vehicleId, setVehicleId] = useState(data.vehicles[0]?.id ?? '');
  const [at, setAt] = useState(toLocalInput(new Date(now.getTime() - 86400000).toISOString()).slice(0, 14) + '00');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [place, setPlace] = useState('');
  const [offence, setOffence] = useState('');
  const [dueOn, setDueOn] = useState('');
  const [source, setSource] = useState<FineSource>('papier');
  const [pick, setPick] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const iso = at ? fromLocalInput(at) : '';
  const holders = useMemo<Holder[]>(() => (vehicleId && iso ? whoHad(vehicleId, iso, {
    reservations: data.reservations, inspections: data.inspections, clients: data.clients, drivers: data.drivers,
    vtc_contracts: data.vtc_contracts, vtc_adjustments: data.vtc_adjustments, trips: data.vehicle_trips, departures: data.departures,
  }, now) : []), [vehicleId, iso, data, now]);
  const chosen = pick >= 0 ? holders[pick] : undefined;

  async function submit(e: FormEvent) {
    e.preventDefault();
    const row = {
      vehicleId, occurredAt: iso, amount: Math.round(Number(amount)), reference: reference.trim() || null, place: place.trim() || null,
      offence: offence.trim() || null, dueOn: dueOn || null, source, notes: null,
      holderKind: chosen?.kind ?? 'inconnu', holderName: chosen?.name ?? null, holderPhone: chosen?.phone ?? null,
      reservationId: chosen?.reservationId ?? null, vtcContractId: chosen?.vtcContractId ?? null, tripId: chosen?.tripId ?? null, departureId: chosen?.departureId ?? null,
      status: (chosen ? 'designe' : 'a_traiter') as FineStatus, expenseId: null,
    };
    const err = validateFine(row, now);
    if (err) return setError(err);
    setBusy(true);
    try {
      await store.insert('fines', row);
      await refresh();
      toast(chosen ? `Amende enregistrée : ${chosen.name}` : 'Amende enregistrée, conducteur à trouver');
      onClose();
    } catch (x) {
      setError((x as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title="Enregistrer une amende" onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <div className="grid-2">
          <label className="field">Véhicule
            <select value={vehicleId} onChange={(e) => { setVehicleId(e.target.value); setPick(0); }} required>
              {data.vehicles.map((v) => <option key={v.id} value={v.id}>{v.plate} · {v.brand} {v.model}</option>)}
            </select>
          </label>
          <label className="field">Date et heure de l’infraction<input type="datetime-local" required value={at} onChange={(e) => { setAt(e.target.value); setPick(0); }} /></label>
          <label className="field">Montant<input type="number" min={1} required value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          <label className="field">À régler avant le<input type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} /></label>
          <label className="field">Infraction<input maxLength={120} value={offence} onChange={(e) => setOffence(e.target.value)} placeholder="Excès de vitesse, feu rouge, stationnement…" /></label>
          <label className="field">Lieu<input maxLength={120} value={place} onChange={(e) => setPlace(e.target.value)} placeholder="VDN, rond-point Jet d’eau…" /></label>
          <label className="field">N° du PV ou de l’avis<input maxLength={60} value={reference} onChange={(e) => setReference(e.target.value)} /></label>
          <label className="field">Constatée
            <select value={source} onChange={(e) => setSource(e.target.value as FineSource)}>
              <option value="papier">Par un agent (PV papier)</option>
              <option value="video">Par caméra (avis reçu)</option>
              <option value="autre">Autre</option>
            </select>
          </label>
        </div>

        <fieldset className="form-group stack" style={{ gap: 6 }}>
          <legend>Qui avait le véhicule ?</legend>
          {holders.length === 0 ? (
            <p className="small muted" style={{ margin: 0 }}>Aucune location, sortie, excursion ni contrat VTC ne couvre cette heure. Le véhicule était peut-être à l’agence : vérifiez les clés et le personnel ce jour-là.</p>
          ) : (
            <>
              {holders.map((h, i) => (
                <label key={i} className="check" style={{ alignItems: 'flex-start' }}>
                  <input type="radio" name="holder" checked={pick === i} onChange={() => setPick(i)} style={{ marginTop: 3 }} />
                  <span><strong>{h.name}</strong> · {HOLDER_LABEL[h.kind]}{h.confidence === 'probable' ? ' (probable)' : ''}<br /><span className="small muted">{h.proof}</span></span>
                </label>
              ))}
              <label className="check"><input type="radio" name="holder" checked={pick === -1} onChange={() => setPick(-1)} />Personne de cette liste</label>
            </>
          )}
        </fieldset>
        <ErrorBox error={error} />
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" disabled={busy}>Enregistrer</button>
        </div>
      </form>
    </Modal>
  );
}

function FineDetail({ fine: f, onClose }: { fine: Fine; onClose: () => void }) {
  const { data, store, refresh, toast, session, can, now } = useData();
  const billing = useBilling();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!session) return null;
  const v = data.vehicles.find((x) => x.id === f.vehicleId);
  const s = contractSettings(session.org.name, session.org.contract);
  const cc = session.org.country;
  const canWrite = can('direction', 'agent', 'comptable');
  const r = f.reservationId ? data.reservations.find((x) => x.id === f.reservationId) : undefined;
  const vtc = f.vtcContractId ? data.vtc_contracts.find((x) => x.id === f.vtcContractId) : undefined;
  const msg = f.holderName ? fineMessage(f, { name: f.holderName, kind: f.holderKind }, v?.plate ?? '', s.legalName || session.org.name, money) : null;
  const label = `Amende${f.offence ? ` (${f.offence.toLowerCase()})` : ''} du ${dateTime(f.occurredAt)}${f.reference ? `, PV n° ${f.reference}` : ''}`;

  async function act(fn: () => Promise<void>, done: string) {
    setBusy(true);
    setError(null);
    try { await fn(); await refresh(); toast(done); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  /** Refacturation : facture de frais au client, ou montant ajouté au compte du chauffeur VTC. */
  const rebill = () => act(async () => {
    const exp = await store.insert('expenses', {
      vehicleId: f.vehicleId, date: f.occurredAt.slice(0, 10), kind: 'amende', amount: f.amount, label, mileage: null,
      reservationId: f.reservationId, ...(vtc ? { chargedTo: 'chauffeur' as const, vtcContractId: vtc.id } : {}),
    });
    if (r) await invoiceFees(store, billing, { ...r, fees: f.amount }, label, now);
    await store.update('fines', f.id, { status: 'refacturee', expenseId: exp.id });
  }, r ? 'Facture de l’amende émise au client' : vtc ? 'Amende ajoutée au compte du chauffeur' : 'Amende refacturée');

  return (
    <Modal title={`Amende · ${v?.plate ?? ''}`} onClose={onClose}>
      <div className="stack">
        <dl className="facts">
          <div><dt>Infraction</dt><dd>{f.offence ?? '—'}{f.place ? ` · ${f.place}` : ''}</dd></div>
          <div><dt>Date et heure</dt><dd>{dateTime(f.occurredAt)}</dd></div>
          <div><dt>Montant</dt><dd><strong>{money(f.amount)}</strong>{f.dueOn ? ` · avant le ${dateShort(f.dueOn)}` : ''}</dd></div>
          <div><dt>PV</dt><dd>{f.reference ?? '—'} · {f.source === 'video' ? 'caméra' : f.source === 'papier' ? 'agent' : 'autre'}</dd></div>
          <div><dt>Conducteur</dt><dd>{f.holderKind === 'inconnu' ? 'Non trouvé' : <>{f.holderName} · {HOLDER_LABEL[f.holderKind]}{f.holderPhone ? ` · ${f.holderPhone}` : ''}</>}</dd></div>
          <div><dt>Statut</dt><dd>{FINE_STATUS_LABEL[f.status]}</dd></div>
          {r && <div><dt>Location</dt><dd><Link to={`/reservations/${r.id}`}>{r.number}</Link></dd></div>}
          {vtc && <div><dt>Contrat VTC</dt><dd><Link to={`/vtc/${vtc.id}`}>{vtc.number}</Link></dd></div>}
        </dl>
        <ErrorBox error={error} />
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          <Link className="btn" to={`/amendes/${f.id}/preuve`}>Preuve à imprimer</Link>
          {msg && f.holderPhone && <a className="btn" target="_blank" rel="noreferrer" href={whatsappLink(f.holderPhone, msg, cc)}>Prévenir sur WhatsApp</a>}
          {canWrite && (f.status === 'a_traiter' || f.status === 'designe') && (r || vtc) && <button className="btn btn-primary" disabled={busy} onClick={rebill}>{r ? 'Facturer au client' : 'Ajouter au compte du chauffeur'}</button>}
          {canWrite && f.status !== 'payee' && <button className="btn" disabled={busy} onClick={() => act(() => store.update('fines', f.id, { status: 'payee' }).then(() => undefined), 'Amende notée payée')}>Payée</button>}
          {canWrite && f.status !== 'contestee' && f.status !== 'payee' && <button className="btn btn-ghost" disabled={busy} onClick={() => act(() => store.update('fines', f.id, { status: 'contestee' }).then(() => undefined), 'Amende notée contestée')}>Contestée</button>}
        </div>
        <p className="small muted" style={{ margin: 0 }}>Yoon Fleet ne paie pas l’amende et n’encaisse rien : il retrouve le conducteur, prépare la preuve et la refacturation.</p>
      </div>
    </Modal>
  );
}
