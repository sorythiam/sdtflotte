import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Empty, ErrorBox, Modal, KpiMoney } from '../components/ui';
import { whatsappLink } from '../domain/booking';
import { cur } from '../domain/currency';
import { dateShort, money } from '../domain/format';
import type { PaymentMethod, VehicleOwner } from '../domain/types';
import { commissionText, ownerBalance, ownerStatement, statementText, type StatementInput } from '../domain/vtcPlus';
import { useData } from '../state/DataContext';
import { methodLabel } from './ReservationDetail';

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const monthName = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });

function useStatementInput(): StatementInput {
  const { data } = useData();
  return {
    vehicles: data.vehicles, vtc_contracts: data.vtc_contracts, vtc_payments: data.vtc_payments, expenses: data.expenses,
    maintenances: data.maintenances, reservations: data.reservations, owner_payouts: data.owner_payouts,
    departures: data.departures, departure_bookings: data.departure_bookings, departure_payments: data.departure_payments, invoices: data.invoices,
  };
}

/** Propriétaires investisseurs : véhicules confiés en gestion, commission et solde à reverser. */
export function Owners() {
  const { data, now, can } = useData();
  const input = useStatementInput();
  const [creating, setCreating] = useState(false);
  const today = ymd(now);
  const editable = can('direction', 'comptable');
  const rows = data.vehicle_owners
    .map((o) => ({ o, n: data.vehicles.filter((v) => v.ownerId === o.id).length, b: ownerBalance(o, input, today) }))
    .sort((a, b) => b.b.due - a.b.due);
  const due = rows.reduce((s, r) => s + Math.max(0, r.b.due), 0);
  const own = data.vehicles.filter((v) => !v.ownerId).length;

  return (
    <>
      <header className="page-head">
        <div>
          <span className="small muted"><Link to="/vtc">Chauffeurs VTC</Link> › Propriétaires</span>
          <h1>Propriétaires</h1>
          <p className="muted small">Véhicules que vous gérez pour le compte d’investisseurs : recettes, charges, votre commission et ce qu’il reste à leur reverser.</p>
        </div>
        {editable && <button className="btn btn-primary" onClick={() => setCreating(true)}>Ajouter un propriétaire</button>}
      </header>

      <section className="kpis">
        <div className="card kpi"><span className="kpi-label">Propriétaires</span><span className="kpi-value">{rows.length}</span><span className="small muted">{rows.reduce((s, r) => s + r.n, 0)} véhicule(s) en gestion · {own} à vous</span></div>
        <div className="card kpi"><span className="kpi-label">Reste à reverser</span><span className="kpi-value"><KpiMoney v={due} /></span><span className="small muted">tous propriétaires confondus</span></div>
      </section>

      <section className="card">
        {rows.length === 0 ? (
          <Empty>Aucun propriétaire. Ajoutez un investisseur, puis rattachez-lui ses véhicules depuis sa fiche.</Empty>
        ) : (
          <ul className="owner-cards">
            {rows.map(({ o, n, b }) => (
              <li key={o.id}>
                <Link to={`/vtc/proprietaires/${o.id}`}>
                  <strong>{o.name}</strong>
                  <div className="small muted">{n} véhicule{n > 1 ? 's' : ''} · {commissionText(o, money)}</div>
                  <div style={{ marginTop: 8, fontWeight: 700 }}>{b.due > 0 ? `${money(b.due)} à reverser` : b.due < 0 ? `${money(-b.due)} reversés en trop` : 'À jour'}</div>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <span className="hint">Yoon Fleet calcule et garde la trace ; les reversements se font de votre compte vers celui du propriétaire.</span>
      </section>
      {creating && <OwnerForm onClose={() => setCreating(false)} />}
    </>
  );
}

/** Fiche d'un propriétaire : ses véhicules, le relevé de la période et l'historique des reversements. */
export function OwnerDetail() {
  const { id } = useParams();
  const { data, now, can, store, refresh, toast, session } = useData();
  const input = useStatementInput();
  const [from, setFrom] = useState(ymd(new Date(now.getFullYear(), now.getMonth(), 1)));
  const [to, setTo] = useState(ymd(new Date(now.getFullYear(), now.getMonth() + 1, 0)));
  const [editing, setEditing] = useState(false);
  const [paying, setPaying] = useState(false);
  const [adding, setAdding] = useState('');
  const o = data.vehicle_owners.find((x) => x.id === id);
  if (!o) {
    return (
      <div className="card">
        <p>Propriétaire introuvable.</p>
        <Link to="/vtc/proprietaires">Retour aux propriétaires</Link>
      </div>
    );
  }
  const editable = can('direction', 'comptable');
  const st = ownerStatement(o, input, from, to);
  const withExc = st.lines.some((l) => l.excursions > 0);
  const bal = ownerBalance(o, input, ymd(now));
  const payouts = data.owner_payouts.filter((p) => p.ownerId === o.id).sort((a, b) => b.paidOn.localeCompare(a.paidOn));
  const free = data.vehicles.filter((v) => !v.ownerId);
  const monthPreset = (back: number) => {
    setFrom(ymd(new Date(now.getFullYear(), now.getMonth() - back, 1)));
    setTo(ymd(new Date(now.getFullYear(), now.getMonth() - back + 1, 0)));
  };
  const periodLabel = from.slice(8) === '01' && to === ymd(new Date(Number(from.slice(0, 4)), Number(from.slice(5, 7)), 0))
    ? monthName.format(new Date(from + 'T12:00:00'))
    : `la période du ${dateShort(from)} au ${dateShort(to)}`;

  async function attach(vehicleId: string, ownerId: string | null) {
    await store.update('vehicles', vehicleId, { ownerId });
    await refresh();
    toast(ownerId ? 'Véhicule rattaché' : 'Véhicule détaché');
    setAdding('');
  }
  async function removePayout(pid: string) {
    if (!window.confirm('Supprimer ce reversement saisi par erreur ?')) return;
    await store.remove('owner_payouts', pid);
    await refresh();
    toast('Reversement supprimé');
  }

  return (
    <>
      <header className="page-head">
        <div>
          <span className="small muted"><Link to="/vtc">Chauffeurs VTC</Link> › <Link to="/vtc/proprietaires">Propriétaires</Link> › {o.name}</span>
          <h1>{o.name}</h1>
          <p className="small muted">{[o.phone, o.email].filter(Boolean).join(' · ')}{o.phone || o.email ? ' · ' : ''}commission : {commissionText(o, money)}</p>
        </div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {editable && <button className="btn btn-primary" onClick={() => setPaying(true)}>Noter un reversement</button>}
          {o.phone && <a className="btn" href={whatsappLink(o.phone, statementText(o, st, periodLabel, session!.org.name, money), session!.org.country)} target="_blank" rel="noreferrer">Envoyer le relevé sur WhatsApp</a>}
          <button className="btn" onClick={() => window.print()}>Imprimer</button>
          {editable && <button className="btn btn-ghost" onClick={() => setEditing(true)}>Modifier</button>}
        </div>
      </header>

      <section className="kpis">
        <div className="card kpi"><span className="kpi-label">Reste à reverser</span><span className="kpi-value"><KpiMoney v={Math.max(0, bal.due)} /></span><span className="small muted">depuis le {dateShort(bal.since)} · {money(bal.paid)} déjà reversés</span></div>
        <div className="card kpi"><span className="kpi-label">Net de la période</span><span className="kpi-value"><KpiMoney v={st.net} /></span><span className="small muted">recettes {money(st.income)} − charges {money(st.costs)} − commission {money(st.commission)}</span></div>
      </section>

      <section className="card">
        <div className="filters">
          <label className="field">Du<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="field">Au<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
          <div className="row" role="group" aria-label="Période rapide">
            <button type="button" className="btn btn-sm" onClick={() => monthPreset(0)}>Ce mois</button>
            <button type="button" className="btn btn-sm" onClick={() => monthPreset(1)}>Mois dernier</button>
          </div>
        </div>
        <h2>Relevé de {periodLabel}</h2>
        {st.lines.length === 0 ? (
          <Empty>Aucun véhicule rattaché à ce propriétaire.</Empty>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Véhicule</th><th className="num">Versements VTC</th><th className="num">Locations</th>{withExc && <th className="num">Excursions</th>}<th className="num">Charges</th><th className="num">Commission</th><th className="num">Net</th>{editable && <th />}</tr></thead>
              <tbody>
                {st.lines.map((l) => (
                  <tr key={l.vehicleId}>
                    <td><Link to={`/vehicules/${l.vehicleId}`}><strong>{l.plate}</strong></Link><br /><span className="small muted">{l.label}</span></td>
                    <td className="num">{money(l.vtc)}</td>
                    <td className="num">{money(l.rental)}</td>
                    {withExc && <td className="num">{money(l.excursions)}</td>}
                    <td className="num">{money(l.costs)}</td>
                    <td className="num">{money(l.commission)}</td>
                    <td className="num"><strong>{money(l.net)}</strong></td>
                    {editable && <td className="right"><button className="btn btn-sm btn-ghost" onClick={() => window.confirm('Détacher ce véhicule du propriétaire ?') && void attach(l.vehicleId, null)}>Détacher</button></td>}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr><th>Total</th><th className="num">{money(st.lines.reduce((s, l) => s + l.vtc, 0))}</th><th className="num">{money(st.lines.reduce((s, l) => s + l.rental, 0))}</th>{withExc && <th className="num">{money(st.lines.reduce((s, l) => s + l.excursions, 0))}</th>}<th className="num">{money(st.costs)}</th><th className="num">{money(st.commission)}</th><th className="num">{money(st.net)}</th>{editable && <th />}</tr>
              </tfoot>
            </table>
          </div>
        )}
        {editable && free.length > 0 && (
          <div className="row no-print" style={{ marginTop: 'var(--space-3)', flexWrap: 'wrap' }}>
            <label className="field" style={{ minWidth: 260 }}>Rattacher un véhicule
              <select value={adding} onChange={(e) => setAdding(e.target.value)}>
                <option value="">Choisir</option>
                {free.map((v) => <option key={v.id} value={v.id}>{v.brand} {v.model} · {v.plate}</option>)}
              </select>
            </label>
            <button className="btn" disabled={!adding} onClick={() => void attach(adding, o.id)}>Rattacher</button>
          </div>
        )}
        <span className="hint">
          Charges = dépenses et entretiens à la charge du propriétaire (pas celles du chauffeur).{' '}
          {o.commissionKind === 'forfait' ? `Forfait compté sur ${String(st.months).replace('.', ',')} mois.` : ''}
        </span>
      </section>

      <section className="card">
        <h2>Reversements</h2>
        {payouts.length === 0 ? (
          <Empty>Aucun reversement noté.</Empty>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Date</th><th>Période</th><th>Moyen</th><th className="num">Montant</th>{editable && <th />}</tr></thead>
              <tbody>
                {payouts.map((p) => (
                  <tr key={p.id}>
                    <td>{dateShort(p.paidOn)}</td>
                    <td>{p.periodLabel ?? '—'}{p.note ? <><br /><span className="small muted">{p.note}</span></> : null}</td>
                    <td>{methodLabel[p.method]}{p.reference ? <><br /><span className="small muted">{p.reference}</span></> : null}</td>
                    <td className="num">{money(p.amount)}</td>
                    {editable && <td className="right"><button className="btn btn-sm btn-ghost" onClick={() => void removePayout(p.id)}>Supprimer</button></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {editing && <OwnerForm owner={o} onClose={() => setEditing(false)} />}
      {paying && <PayoutForm owner={o} suggested={Math.max(0, bal.due)} period={periodLabel} onClose={() => setPaying(false)} />}
    </>
  );
}

function OwnerForm({ owner, onClose }: { owner?: VehicleOwner; onClose: () => void }) {
  const { store, refresh, toast } = useData();
  const go = useNavigate();
  const [f, setF] = useState({
    name: owner?.name ?? '', phone: owner?.phone ?? '', email: owner?.email ?? '',
    commissionKind: owner?.commissionKind ?? 'pourcentage', commissionRate: owner?.commissionRate ?? 15,
    payoutMethod: owner?.payoutMethod ?? '', notes: owner?.notes ?? '',
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (f.name.trim().length < 2) return setError('Indiquez le nom du propriétaire.');
    if (f.commissionKind === 'pourcentage' && !(f.commissionRate >= 0 && f.commissionRate <= 100)) return setError('Le pourcentage va de 0 à 100.');
    if (!(f.commissionRate >= 0)) return setError('Commission invalide.');
    setBusy(true);
    try {
      const row = {
        name: f.name.trim(), phone: f.phone.trim() || null, email: f.email.trim() || null, commissionKind: f.commissionKind,
        commissionRate: Math.round(f.commissionRate), payoutMethod: f.payoutMethod.trim() || null, notes: f.notes.trim() || null,
      };
      if (owner) {
        await store.update('vehicle_owners', owner.id, row);
        await refresh();
        toast('Propriétaire mis à jour');
        onClose();
      } else {
        const created = await store.insert('vehicle_owners', { ...row, createdAt: new Date().toISOString() });
        await refresh();
        toast('Propriétaire ajouté');
        onClose();
        go(`/vtc/proprietaires/${created.id}`);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={owner ? owner.name : 'Nouveau propriétaire'} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <div className="grid-2">
          <label className="field">Nom<input required maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label className="field">Téléphone (WhatsApp)<input type="tel" maxLength={30} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
          <label className="field">E-mail<input type="email" maxLength={160} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
          <label className="field">Reversement par<input maxLength={80} placeholder="Wave 77…, virement BICIS…" value={f.payoutMethod} onChange={(e) => setF({ ...f, payoutMethod: e.target.value })} /></label>
        </div>
        <fieldset className="form-group stack">
          <legend>Votre commission</legend>
          <label className="check"><input type="radio" name="ck" checked={f.commissionKind === 'pourcentage'} onChange={() => setF({ ...f, commissionKind: 'pourcentage', commissionRate: 15 })} /> Un pourcentage des recettes</label>
          <label className="check"><input type="radio" name="ck" checked={f.commissionKind === 'forfait'} onChange={() => setF({ ...f, commissionKind: 'forfait', commissionRate: 25000 })} /> Un forfait par véhicule et par mois</label>
          <label className="field" style={{ maxWidth: 260 }}>
            {f.commissionKind === 'pourcentage' ? 'Pourcentage (%)' : `Forfait mensuel par véhicule (${cur()})`}
            <input type="number" min={0} max={f.commissionKind === 'pourcentage' ? 100 : undefined} required value={f.commissionRate} onChange={(e) => setF({ ...f, commissionRate: Number(e.target.value) })} />
          </label>
        </fieldset>
        <label className="field">Notes<textarea rows={2} maxLength={1000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Mandat de gestion signé le…, conditions particulières" /></label>
        <ErrorBox error={error} />
        <div className="modal-foot">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" disabled={busy}>{owner ? 'Enregistrer' : 'Ajouter'}</button>
        </div>
      </form>
    </Modal>
  );
}

function PayoutForm({ owner, suggested, period, onClose }: { owner: VehicleOwner; suggested: number; period: string; onClose: () => void }) {
  const { store, refresh, toast, now } = useData();
  const [amount, setAmount] = useState(suggested ? String(suggested) : '');
  const [paidOn, setPaidOn] = useState(ymd(now));
  const [method, setMethod] = useState<PaymentMethod>('wave');
  const [reference, setReference] = useState('');
  const [label, setLabel] = useState(period.startsWith('la période') ? '' : period);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const n = Math.round(Number(amount));
    if (!(n > 0)) return setError('Indiquez le montant reversé.');
    setBusy(true);
    try {
      await store.insert('owner_payouts', {
        ownerId: owner.id, paidOn, amount: n, method, reference: reference.trim() || null, periodLabel: label.trim() || null, note: null, createdAt: new Date().toISOString(),
      });
      await refresh();
      toast('Reversement noté');
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Reversement à ${owner.name}`} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <p className="small muted" style={{ margin: 0 }}>Notez ici l’argent que vous avez déjà envoyé au propriétaire{owner.payoutMethod ? ` (${owner.payoutMethod})` : ''}. Yoon Fleet n’effectue aucun transfert.</p>
        <div className="grid-2">
          <label className="field">Montant ({cur()})<input type="number" min={1} required value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          <label className="field">Envoyé le<input type="date" required value={paidOn} onChange={(e) => setPaidOn(e.target.value)} /></label>
          <label className="field">Moyen
            <select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
              {Object.entries(methodLabel).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          <label className="field">Référence<input maxLength={80} value={reference} onChange={(e) => setReference(e.target.value)} /></label>
          <label className="field">Période concernée<input maxLength={60} placeholder="décembre 2026" value={label} onChange={(e) => setLabel(e.target.value)} /></label>
        </div>
        <ErrorBox error={error} />
        <div className="modal-foot">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" disabled={busy}>Enregistrer</button>
        </div>
      </form>
    </Modal>
  );
}
