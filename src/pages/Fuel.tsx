import { useMemo, useState, type FormEvent } from 'react';
import { ExpenseTabs } from '../components/ExpenseTabs';
import { Link } from 'react-router-dom';
import { cur } from '../domain/currency';
import { Empty, ErrorBox, Modal } from '../components/ui';
import { FuelImportDialog } from '../components/FuelImportDialog';
import { byGrade, cardSpend, gradeLabel, gradeOf, fuelByVehicle, validateFuelCard } from '../domain/fuel';
import { ANOMALY_LABEL, fleetAnomalies } from '../domain/control';
import { money, num } from '../domain/format';
import type { FuelCard } from '../domain/types';
import { useData } from '../state/DataContext';
import { ExpenseDialog, rangeBounds, ranges, type Range } from './Expenses';

const dayBefore = (iso: string) => {
  if (iso.startsWith('9999')) return iso;
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};

/** Carburant : consommation par véhicule, écarts à vérifier et cartes carburant. */
export function Fuel() {
  const { data, now, can, session } = useData();
  const [range, setRange] = useState<Range>('mois');
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [card, setCard] = useState<FuelCard | 'new' | null>(null);
  const canWrite = can('direction', 'agent', 'comptable', 'mecanicien');
  const canCards = can('direction', 'comptable');

  const { from, to } = rangeBounds(range, now);
  const last = dayBefore(to);
  const vName = (id: string | null) => {
    const v = data.vehicles.find((x) => x.id === id);
    return v ? `${v.brand} ${v.model} · ${v.plate}` : '';
  };

  const lines = useMemo(
    () => fuelByVehicle(data.expenses, data.vehicles.map((v) => v.id), from, last).filter((l) => l.fills > 0).sort((a, b) => b.amount - a.amount),
    [data.expenses, data.vehicles, from, last],
  );
  const total = lines.reduce((n, l) => n + l.amount, 0);
  const measured = lines.filter((l) => l.per100 != null);
  const km = measured.reduce((n, l) => n + l.km, 0);
  const fuelOf = (id: string) => data.vehicles.find((v) => v.id === id)?.fuel;
  const grades = byGrade(lines, fuelOf);
  const gradeAvg = (id: string) => grades.find((g) => g.grade === gradeOf(fuelOf(id)))?.per100 ?? null;
  const fleetCostKm = km ? Math.round(measured.reduce((n, l) => n + (l.costPerKm ?? 0) * l.km, 0) / km) : null;
  const missing = lines.reduce((n, l) => n + l.missingLiters, 0);

  const interne = session?.org.fleetMode === 'interne';
  const anomalies = useMemo(
    () => fleetAnomalies({ vehicles: data.vehicles, expenses: data.expenses, trips: data.vehicle_trips, interne }, from, last).filter((a) => a.kind !== 'km_non_justifies'),
    [data.vehicles, data.expenses, data.vehicle_trips, interne, from, last],
  );
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  return (
    <>
      <ExpenseTabs />
      <header className="page-head">
        <div>
          <h1>Carburant</h1>
          <p className="small muted" style={{ margin: 0 }}>
            Consommation de chaque véhicule, calculée de plein en plein, et suivi des cartes carburant. Le carburant compte dans les dépenses et la rentabilité.
          </p>
        </div>
        {canWrite && (
          <div className="row" style={{ gap: 8 }}>
            {canCards && <button className="btn" onClick={() => setImporting(true)} disabled={data.vehicles.length === 0}>Importer un relevé</button>}
            <button className="btn btn-primary" onClick={() => setAdding(true)} disabled={data.vehicles.length === 0}>
              Enregistrer un plein
            </button>
          </div>
        )}
      </header>

      <div className="tabs" role="group" aria-label="Période">
        {ranges.map(([k, l]) => (
          <button key={k} type="button" aria-pressed={range === k} onClick={() => setRange(k)}>{l}</button>
        ))}
      </div>

      <section className="kpis" aria-label="Totaux carburant">
        <div className="card kpi">
          <span className="kpi-label">Carburant</span>
          <span className="kpi-value num">{money(total, '')}</span>
          <span className="small muted">{cur()} · {lines.reduce((n, l) => n + l.fills, 0)} plein(s)</span>
        </div>
        {(grades.length ? grades : (['gasoil', 'essence'] as const).map((grade) => ({ grade, amount: 0, liters: 0, pricePerLiter: null, km: 0, per100: null }))).map((g) => (
          <div key={g.grade} className="card kpi">
            <span className="kpi-label">{gradeLabel[g.grade]}</span>
            <span className="kpi-value num">{num(Math.round(g.liters))} L</span>
            <span className="small muted">
              {money(g.amount)}
              {g.pricePerLiter != null && <> · {money(g.pricePerLiter)} le litre</>}
              {g.per100 != null && <><br />{String(g.per100).replace('.', ',')} L/100 km en moyenne</>}
            </span>
          </div>
        ))}
        <div className="card kpi">
          <span className="kpi-label">Coût au kilomètre</span>
          <span className="kpi-value num">{fleetCostKm != null ? money(fleetCostKm, '') : '—'}</span>
          <span className="small muted">{cur()} de carburant par km, sur {num(km)} km mesurés</span>
        </div>
      </section>

      {(anomalies.length > 0 || missing > 0) && (
        <section className="card" aria-labelledby="ecarts">
          <h2 id="ecarts">À vérifier <span className="vr-count">{anomalies.length}</span></h2>
          <ul className="stack" style={{ gap: 8, margin: 0, paddingLeft: 18 }}>
            {anomalies.slice(0, 12).map((a) => (
              <li key={a.id}>
                <strong style={a.level === 'haute' ? { color: 'var(--danger)' } : undefined}>{ANOMALY_LABEL[a.kind]}</strong> · {a.text}
              </li>
            ))}
            {missing > 0 && (
              <li>
                {missing} plein{missing > 1 ? 's' : ''} sans litres ou sans kilométrage sur la période : complétez-les dans <Link to="/depenses">Dépenses</Link> pour mesurer la consommation.
              </li>
            )}
          </ul>
          <p className="small muted" style={{ marginBottom: 0 }}>
            Des signaux à vérifier, pas des fautes établies. Indiquez la contenance du réservoir sur la fiche de chaque véhicule pour repérer les pleins impossibles.
            {' '}<Link to="/controle">Rapport de contrôle du mois</Link>
          </p>
        </section>
      )}

      <section className="card" aria-labelledby="parvehicule">
        <h2 id="parvehicule">Par véhicule</h2>
        {lines.length === 0 ? (
          <Empty>Aucun plein sur cette période.</Empty>
        ) : (
          <div className="table-wrap m-stack">
            <table className="data">
              <thead>
                <tr><th>Véhicule</th><th>Carburant</th><th className="right">Pleins</th><th className="right">Litres</th><th className="right">Montant</th><th className="right">Km mesurés</th><th className="right">L/100 km</th><th className="right">Coût / km</th><th className="right">Prix / L</th></tr>
              </thead>
              <tbody>
                {lines.map((l) => {
                  const avg = gradeAvg(l.vehicleId);
                  const high = avg != null && l.per100 != null && l.per100 > avg * 1.25;
                  const grade = gradeOf(fuelOf(l.vehicleId));
                  return (
                    <tr key={l.vehicleId}>
                      <td className="m-title"><Link to={`/vehicules/${l.vehicleId}`}><strong>{vName(l.vehicleId)}</strong></Link></td>
                      <td data-label="Carburant"><span>{grade ? gradeLabel[grade] : 'Électrique'}</span></td>
                      <td className="right num" data-label="Pleins"><span>{l.fills}</span></td>
                      <td className="right num" data-label="Litres"><span>{l.liters ? num(Math.round(l.liters)) : '—'}</span></td>
                      <td className="right num" data-label="Montant" style={{ whiteSpace: 'nowrap', fontWeight: 600 }}><span>{money(l.amount)}</span></td>
                      <td className="right num" data-label="Km mesurés"><span>{l.km ? num(l.km) : '—'}</span></td>
                      <td className="right num" data-label="L/100 km">{l.per100 != null ? <span className={high ? 'badge badge-warning' : undefined}>{String(l.per100).replace('.', ',')}</span> : <span>—</span>}</td>
                      <td className="right num" data-label="Coût / km"><span>{l.costPerKm != null ? money(l.costPerKm) : '—'}</span></td>
                      <td className="right num" data-label="Prix / L"><span>{l.pricePerLiter != null ? money(l.pricePerLiter) : '—'}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="small muted" style={{ margin: '8px 0 0' }}>
          La consommation se mesure entre deux pleins complets : notez les litres et le compteur à chaque plein. Un plein partiel est ajouté au suivant.
        </p>
      </section>

      <section className="card" aria-labelledby="cartes">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 id="cartes" style={{ margin: 0 }}>Cartes carburant</h2>
          {canCards && <button className="btn btn-sm" onClick={() => setCard('new')}>Ajouter une carte</button>}
        </div>
        {data.fuel_cards.length === 0 ? (
          <Empty>Aucune carte enregistrée. Ajoutez vos cartes TotalEnergies, Shell, Oryx… pour suivre la dépense de chacune et recevoir une alerte au-delà de son plafond.</Empty>
        ) : (
          <div className="table-wrap m-stack">
            <table className="data">
              <thead>
                <tr><th>Carte</th><th>Rattachée à</th><th className="right">Ce mois-ci</th><th className="right">Plafond mensuel</th><th /></tr>
              </thead>
              <tbody>
                {data.fuel_cards.map((c) => {
                  const spent = cardSpend(data.expenses, c.id, month);
                  const over = c.monthlyLimit != null && spent >= c.monthlyLimit;
                  const driver = data.drivers.find((d) => d.id === c.driverId);
                  return (
                    <tr key={c.id} style={c.active ? undefined : { opacity: 0.55 }}>
                      <td className="m-title"><strong>{c.provider} ···· {c.last4}</strong>{c.label && <><br /><span className="muted">{c.label}</span></>}{!c.active && <><br /><span className="badge badge-muted">Désactivée</span></>}</td>
                      <td data-label="Rattachée à">{[vName(c.vehicleId), driver?.name].filter(Boolean).join(' · ') ? <span>{[vName(c.vehicleId), driver?.name].filter(Boolean).join(' · ')}</span> : <span className="muted">Non rattachée</span>}</td>
                      <td className="right num" data-label="Ce mois-ci" style={{ whiteSpace: 'nowrap' }}>{over ? <span className="badge badge-danger">{money(spent)}</span> : <span>{money(spent)}</span>}</td>
                      <td className="right num" data-label="Plafond mensuel"><span>{c.monthlyLimit != null ? money(c.monthlyLimit) : '—'}</span></td>
                      <td className="right m-act">{canCards && <button className="btn btn-sm btn-ghost" onClick={() => setCard(c)}>Modifier</button>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {adding && <ExpenseDialog expense={null} canDelete={false} defaultVehicle="" defaultKind="carburant" onClose={() => setAdding(false)} />}
      {importing && <FuelImportDialog onClose={() => setImporting(false)} />}
      {card && <CardDialog card={card === 'new' ? null : card} onClose={() => setCard(null)} />}
    </>
  );
}

function CardDialog({ card, onClose }: { card: FuelCard | null; onClose: () => void }) {
  const { data, store, refresh, toast } = useData();
  const [f, setF] = useState({
    provider: card?.provider ?? 'TotalEnergies',
    label: card?.label ?? '',
    last4: card?.last4 ?? '',
    vehicleId: card?.vehicleId ?? '',
    driverId: card?.driverId ?? '',
    monthlyLimit: card?.monthlyLimit != null ? String(card.monthlyLimit) : '',
    active: card?.active ?? true,
  });
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const used = card ? data.expenses.some((e) => e.fuelCardId === card.id) : false;

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const row = {
      provider: f.provider.trim(),
      label: f.label.trim() || null,
      last4: f.last4.trim(),
      vehicleId: f.vehicleId || null,
      driverId: f.driverId || null,
      monthlyLimit: f.monthlyLimit.trim() ? Number(f.monthlyLimit.replace(/\s/g, '')) : null,
      active: f.active,
    };
    const err = validateFuelCard(row);
    if (err) return setError(err);
    try {
      if (card) await store.update('fuel_cards', card.id, row);
      else await store.insert('fuel_cards', { ...row, createdAt: new Date().toISOString() });
      await refresh();
      toast(card ? 'Carte modifiée' : 'Carte ajoutée');
      onClose();
    } catch (ex) {
      setError((ex as Error).message);
    }
  }

  async function remove() {
    if (!card) return;
    try {
      await store.remove('fuel_cards', card.id);
      await refresh();
      toast('Carte supprimée');
      onClose();
    } catch (ex) {
      setError((ex as Error).message);
    }
  }

  return (
    <Modal title={card ? 'Modifier la carte carburant' : 'Nouvelle carte carburant'} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <div className="grid-2">
          <label className="field">
            Fournisseur
            <input required list="fuel-providers" maxLength={60} value={f.provider} onChange={(e) => setF({ ...f, provider: e.target.value })} />
            <datalist id="fuel-providers">
              {['TotalEnergies', 'Shell', 'Vivo Energy', 'Oryx', 'Star Oil', 'Petro Ivoire', 'Elton', 'Ola Energy'].map((p) => <option key={p} value={p} />)}
            </datalist>
          </label>
          <label className="field">
            4 derniers chiffres
            <input required inputMode="numeric" maxLength={4} pattern="[0-9]{4}" value={f.last4} onChange={(e) => setF({ ...f, last4: e.target.value.replace(/\D/g, '') })} placeholder="ex. 4821" />
          </label>
          <label className="field">
            Véhicule (facultatif)
            <select value={f.vehicleId} onChange={(e) => setF({ ...f, vehicleId: e.target.value })}>
              <option value="">Aucun</option>
              {data.vehicles.map((v) => <option key={v.id} value={v.id}>{v.brand} {v.model} · {v.plate}</option>)}
            </select>
          </label>
          <label className="field">
            Chauffeur (facultatif)
            <select value={f.driverId} onChange={(e) => setF({ ...f, driverId: e.target.value })}>
              <option value="">Aucun</option>
              {data.drivers.filter((d) => d.active || d.id === f.driverId).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
          <label className="field">Plafond mensuel ({cur()}, facultatif)<input inputMode="numeric" value={f.monthlyLimit} onChange={(e) => setF({ ...f, monthlyLimit: e.target.value })} /></label>
          <label className="field">Libellé (facultatif)<input maxLength={100} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder="ex. Navettes aéroport" /></label>
        </div>
        <label className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
          <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} style={{ width: 'auto' }} />
          <span>Carte active</span>
        </label>
        <p className="hint" style={{ margin: 0 }}>
          Pour votre sécurité, Yoon Fleet ne garde jamais le numéro complet ni le code de la carte.
        </p>
        <ErrorBox error={error} />
        <div className="modal-foot">
          {card && (
            used ? (
              <span className="small muted">Carte déjà utilisée : désactivez-la plutôt que de la supprimer.</span>
            ) : confirmDelete ? (
              <button type="button" className="btn btn-danger" onClick={remove}>Confirmer la suppression</button>
            ) : (
              <button type="button" className="btn btn-ghost" onClick={() => setConfirmDelete(true)}>Supprimer</button>
            )
          )}
          <span style={{ flex: 1 }} />
          <button type="button" className="btn btn-ghost" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary">Enregistrer</button>
        </div>
      </form>
    </Modal>
  );
}
