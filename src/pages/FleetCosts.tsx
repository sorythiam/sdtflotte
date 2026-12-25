import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Empty, KpiMoney } from '../components/ui';
import { costPerKm, unitCosts } from '../domain/fleetInterne';
import { money } from '../domain/format';
import { useData } from '../state/DataContext';

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Coût de la flotte par service ou par projet, face au budget, sur la période choisie. */
export function FleetCosts() {
  const { data, now } = useData();
  const [from, setFrom] = useState(iso(new Date(now.getFullYear(), now.getMonth(), 1)));
  const [to, setTo] = useState(iso(new Date(now.getFullYear(), now.getMonth() + 1, 0)));
  const r = unitCosts({ vehicles: data.vehicles, expenses: data.expenses, maintenances: data.maintenances, trips: data.vehicle_trips, units: data.org_units }, from, to);
  const shown = r.lines.filter((l) => l.total > 0 || l.km > 0 || l.budget);
  const grand = r.allocated + r.unallocatedTotal;
  const preset = (months: number) => {
    setFrom(iso(new Date(now.getFullYear(), now.getMonth() - months + 1, 1)));
    setTo(iso(new Date(now.getFullYear(), now.getMonth() + 1, 0)));
  };

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Coûts par service</h1>
          <p className="muted small">Carburant, entretien et dépenses de chaque véhicule, répartis entre les services et les projets selon les kilomètres notés au carnet de bord.</p>
        </div>
      </header>

      <section className="card">
        <div className="filters">
          <label className="field">Du<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="field">Au<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
          <div className="row" role="group" aria-label="Période rapide">
            <button type="button" className="btn btn-sm" onClick={() => preset(1)}>Ce mois</button>
            <button type="button" className="btn btn-sm" onClick={() => preset(3)}>3 mois</button>
            <button type="button" className="btn btn-sm" onClick={() => preset(12)}>12 mois</button>
          </div>
        </div>
      </section>

      <section className="kpis" aria-label="Totaux de la période">
        <div className="card kpi"><span className="kpi-label">Coût de la flotte</span><strong className="kpi-value"><KpiMoney v={grand} /></strong><span className="small muted">sur la période</span></div>
        <div className="card kpi"><span className="kpi-label">Réparti</span><strong className="kpi-value"><KpiMoney v={r.allocated} /></strong><span className="small muted">entre {shown.filter((l) => l.total > 0).length} service(s)</span></div>
        <div className="card kpi"><span className="kpi-label">Non réparti</span><strong className="kpi-value"><KpiMoney v={r.unallocatedTotal} /></strong><span className="small muted">véhicules sans sortie notée</span></div>
      </section>

      <section className="card" aria-label="Par service">
        <h2 className="vr-h">Par service ou projet</h2>
        {shown.length === 0 ? (
          <Empty>Aucune sortie notée sur la période. Les coûts sont répartis dès que le carnet de bord est tenu. <Link to="/services">Ajouter des services</Link></Empty>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Service</th><th className="num">Km</th><th className="num">Carburant</th><th className="num">Entretien</th><th className="num">Autres</th><th className="num">Total</th><th>Budget</th></tr></thead>
              <tbody>
                {shown.map((l) => {
                  const pct = l.budget ? Math.round((l.total / l.budget) * 100) : null;
                  const over = pct !== null && pct > 100;
                  return (
                    <tr key={l.unitId ?? 'aucun'}>
                      <td><strong>{l.name}</strong><br /><span className="small muted">{l.trips} sortie{l.trips > 1 ? 's' : ''}{costPerKm(l) ? ` · ${money(costPerKm(l)!)}/km` : ''}</span></td>
                      <td className="num">{l.km.toLocaleString('fr-FR')}</td>
                      <td className="num">{money(l.fuel)}</td>
                      <td className="num">{money(l.maintenance)}</td>
                      <td className="num">{money(l.other)}</td>
                      <td className="num"><strong>{money(l.total)}</strong></td>
                      <td style={{ minWidth: 170 }}>
                        {l.budget ? (
                          <>
                            <div className="budget-bar" aria-hidden="true"><span className={over ? 'over' : pct! > 85 ? 'near' : ''} style={{ width: `${Math.min(100, pct!)}%` }} /></div>
                            <span className="small" style={{ color: over ? 'var(--danger)' : undefined, fontWeight: over ? 700 : 400 }}>{pct} % de {money(l.budget)}{over ? ' · dépassé' : ''}</span>
                          </>
                        ) : <span className="small muted">—</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {r.unallocated.length > 0 && (
        <section className="card" aria-label="Non réparti">
          <h2 className="vr-h">Non réparti</h2>
          <p className="small muted" style={{ marginTop: 0 }}>Ces véhicules ont coûté sur la période sans aucune sortie notée au carnet de bord : notez leurs sorties pour répartir leurs coûts.</p>
          <ul className="vr-list">
            {r.unallocated.map((u) => (
              <li key={u.vehicleId} className="vr-item"><Link to={`/vehicules/${u.vehicleId}`}><strong>{u.plate}</strong></Link><span>{money(u.total)}</span></li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
