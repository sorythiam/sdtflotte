import { useMemo, useState, type FormEvent } from 'react';
import { cur } from '../domain/currency';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useMetier } from '../state/useMetier';
import { ReceiptsModal, VtcCash, VtcToday } from './VtcTools';
import { MoneyImportDialog } from '../components/MoneyImportDialog';
import { Empty, ErrorBox, HeadActions, Modal, KpiMoney } from '../components/ui';
import { whatsappLink } from '../domain/booking';
import { money } from '../domain/format';
import { isActive, overlaps } from '../domain/rules';
import type { PaymentMethod, VtcContract, VtcFormula, VtcPayment, VtcShift } from '../domain/types';
import { DAYS_FR, defaultCharges, nextVtcNumber, PLATFORMS, regularityGrade, reminderText, VTC_CHARGES, vtcBalance } from '../domain/vtc';
import { useData } from '../state/DataContext';
import { freeShifts, shiftClash, SHIFT_LABEL, SHIFT_SHORT, vehicleCrew } from '../domain/vtcPlus';
import { methodLabel } from './ReservationDetail';

/** Chauffeurs VTC : l'écran du matin du propriétaire. */
export function Vtc() {
  const { data, now, can, session } = useData();
  const [params] = useSearchParams();
  const [creating, setCreating] = useState(() => params.get('nouveau') === '1' && can('direction', 'agent'));
  const [importing, setImporting] = useState(false);
  const [paying, setPaying] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const { pathname } = useLocation();
  const { principal } = useMetier();
  // Chaque vue a son adresse (/vtc, /vtc/contrats, /vtc/caisse) : le menu s'y repère.
  const view: 'jour' | 'contrats' | 'caisse' = pathname.startsWith('/vtc/contrats') ? 'contrats' : pathname.startsWith('/vtc/caisse') ? 'caisse' : 'jour';
  const oldVue = params.get('vue');
  const go = useNavigate();
  const editable = can('direction', 'agent');
  const rows = useMemo(
    () =>
      data.vtc_contracts
        .map((c) => ({ c, b: vtcBalance(c, data.vtc_payments, data.expenses, now, data.vtc_adjustments), v: data.vehicles.find((x) => x.id === c.vehicleId), d: data.drivers.find((x) => x.id === c.driverId) }))
        .sort((x, y) => Number(x.c.status !== 'actif') - Number(y.c.status !== 'actif') || y.b.balance - x.b.balance),
    [data, now],
  );
  const active = rows.filter((r) => r.c.status === 'actif' || r.c.status === 'suspendu');
  const list = showAll ? rows : active;
  const dueToday = active.reduce((s, r) => s + r.b.todayDue, 0);
  const paidToday = active.reduce((s, r) => s + r.b.paidToday, 0);
  const owed = active.reduce((s, r) => s + Math.max(0, r.b.balance), 0);
  const late = active.filter((r) => r.b.daysBehind >= 2).length;
  const owner = session!.org.name;

  // Anciens liens /vtc?vue=contrats et ?vue=caisse.
  if (oldVue === 'contrats' || oldVue === 'caisse') return <Navigate to={`/vtc/${oldVue}`} replace />;
  const title = principal === 'vtc' ? (view === 'contrats' ? 'Contrats' : view === 'caisse' ? 'Caisse' : 'Point du jour') : 'Chauffeurs VTC';

  return (
    <>
      <header className="page-head">
        <div>
          <h1>{title}</h1>
          <p className="muted small">Véhicules confiés à des chauffeurs contre un versement chaque jour travaillé, en location simple ou en location-vente.</p>
        </div>
        {/* Un seul bouton principal ; sur téléphone, le reste passe dans « Plus d'actions ». */}
        <HeadActions primary={editable && <button className="btn btn-primary" onClick={() => setCreating(true)}>Nouveau contrat VTC</button>}>
          {view === 'jour' && <Link className="btn m-only" to="/vtc?relancer=1">Relancer les retardataires</Link>}
          {can('direction', 'agent', 'comptable') && <button className="btn" onClick={() => setImporting(true)}>Importer un relevé Wave / OM</button>}
          <Link className="btn" to="/vtc/proprietaires">Propriétaires{data.vehicle_owners.length ? ` (${data.vehicle_owners.length})` : ''}</Link>
        </HeadActions>
      </header>

      {/* Menu VTC : ces vues sont dans le menu (Versements, Chauffeurs) ; sinon, onglets dans la page. */}
      {principal !== 'vtc' && (
        <div className="tabs" role="tablist" aria-label="Vues">
          {([['jour', 'Point du jour', '/vtc'], ['contrats', 'Contrats', '/vtc/contrats'], ['caisse', 'Caisse', '/vtc/caisse']] as const).map(([k, l, to]) => (
            <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => go(to)}>{l}</button>
          ))}
        </div>
      )}

      {view === 'jour' && <VtcToday />}
      {view === 'caisse' && <VtcCash />}
      {view === 'contrats' && (<>

      <div className="kpis">
        <div className="card kpi"><span className="kpi-label">Attendu aujourd’hui</span><span className="kpi-value"><KpiMoney v={dueToday} /></span><span className="small muted">{active.filter((r) => r.b.todayDue > 0).length} chauffeur(s) au travail</span></div>
        <div className="card kpi"><span className="kpi-label">Reçu aujourd’hui</span><span className="kpi-value" style={{ color: paidToday >= dueToday && dueToday > 0 ? 'var(--success)' : undefined }}>{money(paidToday)}</span><span className="small muted">{dueToday ? `${Math.round((paidToday / dueToday) * 100)} % de l’attendu` : 'jour de repos'}</span></div>
        <div className="card kpi"><span className="kpi-label">Reste dû par les chauffeurs</span><span className="kpi-value" style={{ color: owed ? 'var(--ink)' : undefined }}><KpiMoney v={owed} /></span><span className="small muted">{late} chauffeur(s) en retard de 2 jours ou plus</span></div>
      </div>

      <section className="card">
        <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <h2>Contrats</h2>
          {rows.length > active.length && (
            <label className="check"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Voir aussi les contrats terminés</label>
          )}
        </div>
        {list.length === 0 ? (
          <Empty>Aucun contrat VTC. Confiez un véhicule à un chauffeur pour suivre ses versements jour par jour.</Empty>
        ) : (
          <>
          {/* Téléphone : une carte par chauffeur */}
          <ul className="vtc-cards">
            {list.map(({ c, b, v, d }) => (
              <li key={c.id}>
                <Link to={`/vtc/${c.id}`} className="vtc-card">
                  <div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
                    <strong>{d?.name ?? '—'}</strong>
                    <span style={{ color: b.balance > 0 ? 'var(--ink)' : 'var(--success)', fontWeight: 700 }}>{b.balance > 0 ? money(b.balance) : b.balance < 0 ? `+${money(-b.balance)}` : 'À jour'}</span>
                  </div>
                  <span className="small muted">{v ? `${v.model} ${v.plate}` : ''}{c.shift ? ` · ${SHIFT_SHORT[c.shift].toLowerCase()}` : ''} · {money(c.dailyAmount)}/jour{b.daysBehind > 0 ? ` · ${b.daysBehind} j de retard` : ''}{b.progress !== null ? ` · payé à ${Math.round(b.progress * 100)} %` : ''}</span>
                </Link>
                <div className="row" style={{ gap: 6 }}>
                  {can('direction', 'agent', 'comptable') && c.status !== 'termine' && c.status !== 'transfere' && <button className="btn btn-sm btn-dark" onClick={() => setPaying(c.id)}>Versement</button>}
                  {b.balance > 0 && d && <a className="btn btn-sm" href={whatsappLink(d.phone, reminderText(d.name, v?.plate ?? '', b, owner), session!.org.country)} target="_blank" rel="noreferrer">Relancer</a>}
                </div>
              </li>
            ))}
          </ul>
          <div className="table-wrap vtc-table">
            <table className="data">
              <thead><tr><th>Chauffeur</th><th>Véhicule</th><th className="right">Par jour</th><th>Aujourd’hui</th><th className="right">Solde</th><th>Régularité</th><th /></tr></thead>
              <tbody>
                {list.map(({ c, b, v, d }) => {
                  const [grade, cls] = regularityGrade(b.regularity);
                  return (
                    <tr key={c.id} className="clickable" onClick={() => go(`/vtc/${c.id}`)}>
                      <td>
                        <Link to={`/vtc/${c.id}`} onClick={(e) => e.stopPropagation()}><strong>{d?.name ?? '—'}</strong></Link>
                        <br /><span className="muted small">{c.number} · {c.formula === 'location_vente' ? 'location-vente' : 'versement'}{c.shift ? ` · ${SHIFT_SHORT[c.shift].toLowerCase()}` : ''}{c.platform ? ` · ${c.platform}` : ''}{c.status !== 'actif' ? ` · ${c.status}` : ''}</span>
                      </td>
                      <td>{v ? `${v.brand} ${v.model}` : '—'}<br /><span className="muted small">{v?.plate}</span></td>
                      <td className="right num">{money(c.dailyAmount)}</td>
                      <td>
                        {b.todayDue === 0 ? <span className="muted small">Repos</span> : b.paidToday >= b.todayDue ? <span className="badge badge-success">Reçu</span> : <span className="badge badge-warning">Attendu</span>}
                      </td>
                      <td className="right num" style={{ color: b.balance > 0 ? 'var(--ink)' : 'var(--success)', fontWeight: 600 }}>
                        {b.balance > 0 ? money(b.balance) : b.balance < 0 ? `+${money(-b.balance)}` : 'À jour'}
                        {b.daysBehind > 0 && <><br /><span className="small muted" style={{ fontWeight: 400 }}>{b.daysBehind} jour(s)</span></>}
                        {b.progress !== null && <><br /><span className="small muted" style={{ fontWeight: 400 }}>véhicule payé à {Math.round(b.progress * 100)} %</span></>}
                      </td>
                      <td><span className={`badge ${cls}`}>{grade}</span></td>
                      <td className="right" onClick={(e) => e.stopPropagation()}>
                        <div className="row" style={{ gap: 6, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                          {can('direction', 'agent', 'comptable') && c.status !== 'termine' && c.status !== 'transfere' && (
                            <button className="btn btn-sm btn-dark" onClick={() => setPaying(c.id)}>Versement</button>
                          )}
                          {b.balance > 0 && d && (
                            <a className="btn btn-sm" href={whatsappLink(d.phone, reminderText(d.name, v?.plate ?? '', b, owner), session!.org.country)} target="_blank" rel="noreferrer">Relancer</a>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
        <span className="hint">Solde = versements attendus (hors repos et jours non dus) + dépenses à la charge du chauffeur + pénalités + avances − remises − versements reçus. « +X » = le chauffeur a de l’avance.</span>
      </section>
      </>)}

      {creating && <VtcContractForm onClose={() => setCreating(false)} />}
      {importing && <MoneyImportDialog onClose={() => setImporting(false)} />}
      {paying && <VtcPaymentForm contractId={paying} onClose={() => setPaying(null)} />}
    </>
  );
}

/** Enregistrer un versement reçu (Yoon Fleet ne l'encaisse pas). */
export function VtcPaymentForm({ contractId, onClose }: { contractId: string; onClose: () => void }) {
  const { data, store, refresh, toast, now, session } = useData();
  const c = data.vtc_contracts.find((x) => x.id === contractId)!;
  const d = data.drivers.find((x) => x.id === c.driverId);
  const b = vtcBalance(c, data.vtc_payments, data.expenses, now, data.vtc_adjustments);
  const [amount, setAmount] = useState(String(b.balance > 0 && b.balance < c.dailyAmount ? b.balance : c.dailyAmount));
  const [paidOn, setPaidOn] = useState(now.toISOString().slice(0, 10));
  const [method, setMethod] = useState<PaymentMethod>('wave');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<VtcPayment | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const n = Math.round(Number(amount));
    if (!(n > 0)) return setError('Indiquez le montant reçu.');
    if (paidOn > now.toISOString().slice(0, 10)) return setError('La date ne peut pas être dans le futur.');
    if (method !== 'especes' && !reference.trim()) return setError('Indiquez la référence de la transaction.');
    setBusy(true);
    try {
      const p = await store.insert('vtc_payments', {
        contractId, paidOn, amount: n, method, reference: reference.trim() || null, note: note.trim() || null,
        createdBy: session!.userEmail, createdAt: new Date().toISOString(), collectedBy: session!.userEmail, handedAt: null, handedBy: null,
      });
      await refresh();
      toast(`Versement de ${money(n)} enregistré`);
      setSaved(p);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (saved) return <ReceiptsModal payments={[saved]} onClose={onClose} />;
  return (
    <Modal title={`Versement · ${d?.name ?? c.number}`} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <p className="small muted" style={{ margin: 0 }}>
          {money(c.dailyAmount)} par jour · solde actuel {b.balance > 0 ? <strong style={{ color: 'var(--ink)' }}>{money(b.balance)} dû</strong> : b.balance < 0 ? `${money(-b.balance)} d’avance` : 'à jour'}
        </p>
        <div className="grid-2">
          <label className="field">Montant reçu ({cur()})<input type="number" min={1} inputMode="numeric" required value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          <label className="field">Reçu le<input type="date" required value={paidOn} onChange={(e) => setPaidOn(e.target.value)} /></label>
          <label className="field">Moyen
            <select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
              {Object.entries(methodLabel).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          {method !== 'especes' && <label className="field">Référence de la transaction<input required maxLength={80} value={reference} onChange={(e) => setReference(e.target.value)} /></label>}
        </div>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {[1, 2, 3].map((k) => <button key={k} type="button" className="btn btn-sm btn-ghost" onClick={() => setAmount(String(c.dailyAmount * k))}>{k} jour{k > 1 ? 's' : ''}</button>)}
          {b.balance > 0 && <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAmount(String(b.balance))}>Tout le solde</button>}
        </div>
        <label className="field">Note (facultatif)<input maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></label>
        <ErrorBox error={error} />
        <div className="modal-foot">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" disabled={busy}>Enregistrer</button>
        </div>
      </form>
    </Modal>
  );
}

/** Nouveau contrat VTC : véhicule, chauffeur, montant, jours de repos, formule, charges. */
export function VtcContractForm({ id, onClose }: { id?: string; onClose: () => void }) {
  const { data, store, refresh, toast, now } = useData();
  const existing = data.vtc_contracts.find((c) => c.id === id);
  const go = useNavigate();
  const today = now.toISOString().slice(0, 10);
  const [f, setF] = useState<Omit<VtcContract, 'id' | 'number' | 'createdAt'>>(
    existing ?? {
      vehicleId: '', driverId: '', formula: 'versement', platform: 'Yango', dailyAmount: 15000, restDays: [0], startDate: today, endDate: null,
      caution: 100000, totalPrice: null, charges: defaultCharges(), status: 'actif', notes: null, lateFee: 0, graceDays: 2, shift: null,
    },
  );
  const [newDriver, setNewDriver] = useState({ name: '', phone: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF({ ...f, [k]: v });
  const takenVehicle = (vid: string, shift: VtcShift | null | undefined = f.shift) => shiftClash(data.vtc_contracts, vid, shift, id);
  const fullVehicle = (vid: string) => freeShifts(data.vtc_contracts, vid, id).length === 0;
  const crewOn = (vid: string) => vehicleCrew(data.vtc_contracts, vid).filter((c) => c.id !== id);
  const rentalClash = (vid: string) => data.reservations.find((r) => r.vehicleId === vid && isActive(r) && overlaps(f.startDate + 'T00:00:00Z', (f.endDate ?? '2100-01-01') + 'T23:59:59Z', r.start, r.end));
  const busyDriver = (did: string) => data.vtc_contracts.find((c) => c.driverId === did && c.status === 'actif' && c.id !== id);
  const weekly = f.dailyAmount * (7 - f.restDays.length);
  const months = f.formula === 'location_vente' && f.totalPrice && weekly ? Math.ceil((f.totalPrice / weekly) * 7 / 30.4) : null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!f.vehicleId) return setError('Choisissez le véhicule.');
    const clashWith = takenVehicle(f.vehicleId);
    if (clashWith) {
      return setError(clashWith.shift || f.shift
        ? `Cette équipe est déjà prise sur ce véhicule (contrat ${clashWith.number}). Choisissez une autre équipe.`
        : `Ce véhicule a déjà un chauffeur (contrat ${clashWith.number}). Pour le partager, indiquez l’équipe de chacun : jour, nuit ou relais.`);
    }
    const clash = rentalClash(f.vehicleId);
    if (clash && !existing) return setError(`Ce véhicule est réservé en location (contrat ${clash.number}). Libérez-le d’abord.`);
    if (!(f.dailyAmount >= 1000)) return setError('Versement journalier trop faible.');
    if (f.restDays.length > 3) return setError('Trois jours de repos par semaine au plus.');
    if (f.formula === 'location_vente' && !(Number(f.totalPrice) > 0)) return setError('Indiquez le prix du véhicule à atteindre.');
    if (f.endDate && f.endDate < f.startDate) return setError('La fin doit être après le début.');
    setBusy(true);
    try {
      let driverId = f.driverId;
      if (!driverId) {
        if (newDriver.name.trim().length < 2 || newDriver.phone.replace(/\D/g, '').length < 8) throw new Error('Choisissez un chauffeur ou indiquez le nom et le téléphone du nouveau.');
        const d = await store.insert('drivers', { name: newDriver.name.trim(), phone: newDriver.phone.trim(), licenseNumber: null, licenseCategory: null, licenseExpiry: null, active: true, notes: 'Chauffeur VTC', createdAt: new Date().toISOString() });
        driverId = d.id;
      } else if (busyDriver(driverId)) {
        throw new Error('Ce chauffeur a déjà un véhicule en VTC.');
      }
      const row = { ...f, driverId, totalPrice: f.formula === 'location_vente' ? Math.round(Number(f.totalPrice)) : null, notes: f.notes?.trim() || null };
      if (existing) {
        await store.update('vtc_contracts', existing.id, row);
        await refresh();
        toast('Contrat mis à jour');
        onClose();
      } else {
        const number = nextVtcNumber(data.vtc_contracts.map((c) => c.number), new Date().getFullYear());
        const created = await store.insert('vtc_contracts', { ...row, number, createdAt: new Date().toISOString() });
        await refresh();
        toast(`Contrat ${number} créé`);
        onClose();
        go(`/vtc/${created.id}`);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const vehicles = data.vehicles.filter((v) => !v.outOfService);
  return (
    <Modal title={existing ? `Contrat ${existing.number}` : 'Nouveau contrat VTC'} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <div className="grid-2">
          <label className="field">Formule
            <select value={f.formula} onChange={(e) => set('formula', e.target.value as VtcFormula)}>
              <option value="versement">Versement simple (le véhicule reste au propriétaire)</option>
              <option value="location_vente">Location-vente (le chauffeur devient propriétaire)</option>
            </select>
          </label>
          <label className="field">Plateforme
            <select value={f.platform ?? ''} onChange={(e) => set('platform', e.target.value || null)}>
              {PLATFORMS.map((p) => <option key={p}>{p}</option>)}
            </select>
          </label>
          <label className="field">Véhicule
            <select required value={f.vehicleId} disabled={!!existing} onChange={(e) => set('vehicleId', e.target.value)}>
              <option value="">Choisir</option>
              {vehicles.map((v) => {
                const full = fullVehicle(v.id);
                const crew = crewOn(v.id).length;
                return <option key={v.id} value={v.id} disabled={full}>{v.brand} {v.model} · {v.plate}{full ? ' — complet' : crew ? ` — ${crew} chauffeur${crew > 1 ? 's' : ''}, équipe libre` : rentalClash(v.id) ? ' — réservé en location' : ''}</option>;
              })}
            </select>
          </label>
          <label className="field">Chauffeur
            <select value={f.driverId} disabled={!!existing} onChange={(e) => set('driverId', e.target.value)}>
              <option value="">Nouveau chauffeur…</option>
              {data.drivers.filter((d) => d.active).map((d) => <option key={d.id} value={d.id} disabled={!!busyDriver(d.id)}>{d.name}{busyDriver(d.id) ? ' — déjà en VTC' : ''}</option>)}
            </select>
          </label>
        </div>
        {(() => {
          const crew = f.vehicleId ? crewOn(f.vehicleId) : [];
          return (
            <label className="field">Équipe
              <select value={f.shift ?? ''} onChange={(e) => set('shift', (e.target.value || null) as VtcShift | null)}>
                <option value="" disabled={crew.length > 0}>Seul sur le véhicule</option>
                {(['jour', 'nuit', 'relais'] as VtcShift[]).map((s) => (
                  <option key={s} value={s} disabled={!!f.vehicleId && !!takenVehicle(f.vehicleId, s)}>{SHIFT_LABEL[s]}</option>
                ))}
              </select>
              <span className="hint">
                {crew.length
                  ? `Déjà sur ce véhicule : ${crew.map((c) => `${data.drivers.find((d) => d.id === c.driverId)?.name ?? c.number}${c.shift ? ` (${SHIFT_SHORT[c.shift].toLowerCase()})` : ''}`).join(', ')}.`
                  : 'Pour faire tourner le véhicule jour et nuit, créez un contrat par chauffeur avec son équipe.'}
              </span>
            </label>
          );
        })()}
        {!f.driverId && !existing && (
          <div className="grid-2">
            <label className="field">Nom du chauffeur<input value={newDriver.name} maxLength={120} onChange={(e) => setNewDriver({ ...newDriver, name: e.target.value })} /></label>
            <label className="field">Téléphone<input type="tel" value={newDriver.phone} maxLength={30} onChange={(e) => setNewDriver({ ...newDriver, phone: e.target.value })} /></label>
          </div>
        )}
        <div className="grid-2">
          <label className="field">Versement par jour ({cur()})<input type="number" min={1} required value={f.dailyAmount} onChange={(e) => set('dailyAmount', Number(e.target.value))} /></label>
          <label className="field">Caution ({cur()})<input type="number" min={0} value={f.caution} onChange={(e) => set('caution', Number(e.target.value))} /></label>
          <label className="field">Début<input type="date" required value={f.startDate} onChange={(e) => set('startDate', e.target.value)} /></label>
          <label className="field">Fin (facultatif)<input type="date" value={f.endDate ?? ''} onChange={(e) => set('endDate', e.target.value || null)} /></label>
          <label className="field">Pénalité par jour de retard ({cur()})<input type="number" min={0} max={100000} value={f.lateFee ?? 0} onChange={(e) => set('lateFee', Number(e.target.value))} /><span className="hint">0 = pas de pénalité</span></label>
          <label className="field">Jours de retard tolérés<input type="number" min={0} max={30} value={f.graceDays ?? 2} onChange={(e) => set('graceDays', Number(e.target.value))} /><span className="hint">Pénalité à partir du {(f.graceDays ?? 2) + 1}ᵉ jour de retard</span></label>
          {f.formula === 'location_vente' && (
            <label className="field">Prix du véhicule à payer ({cur()})<input type="number" min={1} required value={f.totalPrice ?? ''} onChange={(e) => set('totalPrice', e.target.value ? Number(e.target.value) : null)} /></label>
          )}
        </div>
        <fieldset className="form-group stack">
          <legend>Jours de repos (sans versement)</legend>
          <div className="row" style={{ flexWrap: 'wrap', gap: 'var(--space-3)' }}>
            {[1, 2, 3, 4, 5, 6, 0].map((k) => (
              <label key={k} className="check">
                <input type="checkbox" checked={f.restDays.includes(k)} onChange={(e) => set('restDays', e.target.checked ? [...f.restDays, k] : f.restDays.filter((x) => x !== k))} />
                {DAYS_FR[k]}
              </label>
            ))}
          </div>
          <span className="hint">
            {money(weekly)} par semaine, environ {money(Math.round((weekly * 52) / 12))} par mois.
            {months ? ` Location-vente : véhicule payé en ${months} mois environ.` : ''}
          </span>
        </fieldset>
        <fieldset className="form-group stack">
          <legend>Qui paie quoi</legend>
          <div className="grid-2">
            {VTC_CHARGES.map(([k, label]) => (
              <label key={k} className="field">{label}
                <select value={f.charges[k] ?? 'proprietaire'} onChange={(e) => set('charges', { ...f.charges, [k]: e.target.value as 'proprietaire' | 'chauffeur' })}>
                  <option value="proprietaire">Propriétaire</option>
                  <option value="chauffeur">Chauffeur</option>
                </select>
              </label>
            ))}
          </div>
          <span className="hint">Une dépense à la charge du chauffeur s’ajoute à son solde.</span>
        </fieldset>
        <label className="field">Notes<textarea rows={2} maxLength={1000} value={f.notes ?? ''} onChange={(e) => set('notes', e.target.value || null)} placeholder="Conditions particulières, transfert de la carte grise…" /></label>
        <span className="hint">Le contrat écrit avec le chauffeur doit respecter la réglementation des plateformes de transport ; faites-le relire par un juriste.</span>
        <ErrorBox error={error} />
        <div className="modal-foot">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" disabled={busy}>{existing ? 'Enregistrer' : 'Créer le contrat'}</button>
        </div>
      </form>
    </Modal>
  );
}

export const vtcStatusLabel: Record<VtcContract['status'], [string, string]> = {
  actif: ['Actif', 'badge-success'],
  suspendu: ['Suspendu', 'badge-warning'],
  termine: ['Terminé', 'badge-muted'],
  transfere: ['Véhicule transféré', 'badge-muted'],
};
