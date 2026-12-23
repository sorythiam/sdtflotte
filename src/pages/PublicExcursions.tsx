import { useEffect, useState, type FormEvent } from 'react';
import { COUNTRY_CALLING_CODE, whatsappLink } from '../domain/booking';
import { kindLabel } from '../domain/departures';
import { money } from '../domain/format';
import { seatPrice, validateSeatRequest, type PublicDeparture, type PublicDepartures, type SeatRequest } from '../domain/publicDepartures';
import { useData } from '../state/DataContext';

const when = (iso: string) => new Date(iso).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

/** Page publique des excursions : places restantes, inscription, acompte sur le Wave ou l'Orange Money de l'agence. */
export function PublicExcursions({ slug }: { slug: string }) {
  const { store } = useData();
  const hotel = new URLSearchParams(window.location.search).get('hotel')?.slice(0, 120) ?? '';
  const [info, setInfo] = useState<PublicDepartures | null | undefined>(undefined);
  const [chosen, setChosen] = useState<PublicDeparture | null>(null);
  const [done, setDone] = useState<{ d: PublicDeparture; total: number; deposit: number | null; name: string } | null>(null);
  const load = () => store.publicDepartures(slug).then(setInfo).catch(() => setInfo(null));
  useEffect(() => { void load(); }, [slug]); // eslint-disable-line react-hooks/exhaustive-deps

  if (info === undefined) return <div className="page-loading" role="status" aria-label="Chargement" />;
  if (info === null) return <div className="pub"><div className="card"><h1 style={{ fontSize: 22 }}>Page indisponible</h1><p>Cette page de réservation n’est pas ouverte.</p></div></div>;
  const o = info.org;
  const cc = COUNTRY_CALLING_CODE[o.country] ?? '221';

  return (
    <div className="pub">
      <header className="pub-head">
        <div className="row" style={{ gap: 14, flexWrap: 'nowrap' }}>
          {o.logo && <img src={o.logo} alt="" style={{ maxHeight: 52, maxWidth: 130, objectFit: 'contain' }} />}
          <div>
            <h1 style={{ margin: 0, fontSize: 24 }}>{o.name}</h1>
            <div className="small muted">Excursions et navettes{hotel ? ` · ${hotel}` : ''}{o.phone ? ` · ${o.phone}` : ''}</div>
          </div>
        </div>
      </header>

      {done ? (
        <section className="card" aria-live="polite">
          <h2>Inscription enregistrée</h2>
          <p>Merci {done.name}. Votre place pour <strong>{done.d.label}</strong>, {when(done.d.start)}, est réservée : {money(done.total)}.</p>
          {done.deposit ? <p>Acompte déclaré : {money(done.deposit)}. L’agence vérifie la réception et vous confirme.</p> : <p>Vous réglerez auprès de l’agence ou du chauffeur.</p>}
          {o.phone && <a className="btn btn-primary" target="_blank" rel="noreferrer" href={whatsappLink(o.phone, `Bonjour, je viens de m'inscrire en ligne à « ${done.d.label} » du ${when(done.d.start)} au nom de ${done.name}.`, cc)}>Prévenir l’agence sur WhatsApp</a>}
          <button className="btn btn-ghost" onClick={() => { setDone(null); setChosen(null); void load(); }}>Voir les autres sorties</button>
        </section>
      ) : chosen ? (
        <SeatForm slug={slug} d={chosen} info={info} hotel={hotel} onCancel={() => setChosen(null)} onDone={(x) => setDone({ d: chosen, ...x })} />
      ) : info.departures.length === 0 ? (
        <section className="card"><p>Aucune sortie ouverte en ligne pour l’instant.{o.phone ? ` Contactez l’agence au ${o.phone}.` : ''}</p></section>
      ) : (
        <ul className="xp-list">
          {info.departures.map((d) => (
            <li key={d.id} className="card xp-item">
              <div>
                <span className="small muted">{kindLabel(d.kind)}</span>
                <h2 style={{ margin: '2px 0', fontSize: 19 }}>{d.label}</h2>
                <div className="small">{when(d.start)}{d.meetingPoint ? ` · départ : ${d.meetingPoint}` : ''}</div>
                <div className="small"><strong>{money(d.priceAdult)}</strong>{d.pricing === 'adulte_enfant' && d.priceChild != null ? ` par adulte, ${money(d.priceChild)} par enfant` : ' par personne'}</div>
              </div>
              <div className="xp-side">
                <span className={`badge ${d.seatsLeft <= 3 ? 'badge-warning' : 'badge-success'}`}>{d.seatsLeft > 0 ? `${d.seatsLeft} place${d.seatsLeft > 1 ? 's' : ''}` : 'Complet'}</span>
                <button className="btn btn-primary" disabled={d.seatsLeft === 0} onClick={() => setChosen(d)}>Réserver</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="small muted" style={{ textAlign: 'center' }}>Réservation en ligne avec Yoon Fleet. Le paiement se fait directement à l’agence : Yoon Fleet n’encaisse rien.</p>
    </div>
  );
}

function SeatForm({ slug, d, info, hotel, onCancel, onDone }: { slug: string; d: PublicDeparture; info: PublicDepartures; hotel: string; onCancel: () => void; onDone: (x: { total: number; deposit: number | null; name: string }) => void }) {
  const { store } = useData();
  const [f, setF] = useState<SeatRequest>({ departureId: d.id, name: '', phone: '', hotel, room: '', adults: 1, children: 0, depositMethod: null, depositRef: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const total = seatPrice(d, f.adults, f.children);
  const deposit = Math.round((total * info.org.depositPercent) / 100);
  const payees = ([['wave', 'Wave', info.org.wave], ['orange_money', 'Orange Money', info.org.orangeMoney]] as const).filter(([, , code]) => code);
  const set = <K extends keyof SeatRequest>(k: K, v: SeatRequest[K]) => setF({ ...f, [k]: v });

  async function submit(e: FormEvent) {
    e.preventDefault();
    const err = validateSeatRequest(f, d.seatsLeft);
    if (err) return setError(err);
    setBusy(true);
    setError(null);
    try {
      const r = await store.bookDeparture(slug, f);
      onDone({ total: r.total, deposit: r.deposit, name: f.name.trim() });
    } catch (x) {
      setError((x as Error).message);
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2 style={{ marginBottom: 4 }}>{d.label}</h2>
      <p className="small muted" style={{ marginTop: 0 }}>{when(d.start)} · {d.seatsLeft} place{d.seatsLeft > 1 ? 's' : ''} restante{d.seatsLeft > 1 ? 's' : ''}</p>
      <form className="stack" onSubmit={submit}>
        <div className="grid-2">
          <label className="field">Nom et prénom<input required maxLength={120} value={f.name} onChange={(e) => set('name', e.target.value)} autoComplete="name" /></label>
          <label className="field">Téléphone (WhatsApp)<input required type="tel" maxLength={30} value={f.phone} onChange={(e) => set('phone', e.target.value)} autoComplete="tel" /></label>
          <label className="field">Adultes<input type="number" min={0} max={20} value={f.adults} onChange={(e) => set('adults', Math.max(0, Math.round(Number(e.target.value) || 0)))} /></label>
          {d.pricing === 'adulte_enfant' && <label className="field">Enfants<input type="number" min={0} max={20} value={f.children} onChange={(e) => set('children', Math.max(0, Math.round(Number(e.target.value) || 0)))} /></label>}
          <label className="field">Hôtel<input maxLength={120} value={f.hotel} onChange={(e) => set('hotel', e.target.value)} /></label>
          <label className="field">Chambre<input maxLength={20} value={f.room} onChange={(e) => set('room', e.target.value)} /></label>
        </div>
        <p style={{ margin: 0 }}>Total : <strong>{money(total)}</strong></p>
        {payees.length > 0 && (
          <fieldset className="form-group stack" style={{ gap: 6 }}>
            <legend>Acompte (facultatif)</legend>
            <p className="small" style={{ margin: 0 }}>Pour garantir vos places, envoyez {money(deposit)} à l’agence puis indiquez la référence de la transaction.</p>
            {payees.map(([k, label, code]) => (
              <label key={k} className="check"><input type="radio" name="dep" checked={f.depositMethod === k} onChange={() => set('depositMethod', k)} />{label} : <strong>{code}</strong></label>
            ))}
            <label className="check"><input type="radio" name="dep" checked={f.depositMethod === null} onChange={() => setF({ ...f, depositMethod: null, depositRef: '' })} />Je paierai sur place</label>
            {f.depositMethod && <label className="field">Référence de la transaction<input required maxLength={60} value={f.depositRef} onChange={(e) => set('depositRef', e.target.value)} /></label>}
          </fieldset>
        )}
        {error && <div className="notice notice-danger" role="alert">{error}</div>}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onCancel}>Retour</button>
          <button className="btn btn-primary" disabled={busy}>Réserver {f.adults + f.children} place{f.adults + f.children > 1 ? 's' : ''}</button>
        </div>
      </form>
    </section>
  );
}
