import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Empty } from '../components/ui';
import { ANOMALY_LABEL, controlReport } from '../domain/control';
import { carbonReport, co2Text } from '../domain/carbon';
import { costPerKm } from '../domain/fleetInterne';
import { money } from '../domain/format';
import { useData } from '../state/DataContext';

const monthOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const monthLabel = (m: string) => {
  const s = new Date(m + '-15T12:00:00Z').toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const n = (x: number) => x.toLocaleString('fr-FR');

/** Rapport de contrôle mensuel : sorties, kilomètres justifiés, coûts face au budget et anomalies, à imprimer pour un audit ou un bailleur. */
export function ControlReportPage() {
  const { data, now, session } = useData();
  const [params, setParams] = useSearchParams();
  const prev = new Date(now.getFullYear(), now.getMonth() - (now.getDate() < 8 ? 1 : 0), 1);
  const [month, setMonth] = useState(params.get('mois') ?? monthOf(prev));
  const [unitId, setUnitId] = useState(params.get('service') ?? '');
  const interne = session?.org.fleetMode === 'interne';
  const r = useMemo(
    () => controlReport({ vehicles: data.vehicles, expenses: data.expenses, maintenances: data.maintenances, trips: data.vehicle_trips, units: data.org_units, interne }, month, unitId || null),
    [data, month, unitId, interne],
  );
  const co2 = useMemo(
    () => carbonReport({ vehicles: data.vehicles, expenses: data.expenses, trips: data.vehicle_trips, units: data.org_units }, r.from, r.to, unitId || null),
    [data, r.from, r.to, unitId],
  );
  const co2Of = (id: string) => co2.perVehicle.find((v) => v.vehicleId === id)?.total ?? 0;
  if (!session) return null;
  const org = session.org;
  const unit = data.org_units.find((u) => u.id === unitId);
  const plate = (id: string) => data.vehicles.find((v) => v.id === id)?.plate ?? '—';
  const update = (m: string, u: string) => {
    setMonth(m);
    setUnitId(u);
    const p = new URLSearchParams();
    p.set('mois', m);
    if (u) p.set('service', u);
    setParams(p, { replace: true });
  };

  return (
    <>
      <header className="page-head no-print">
        <div>
          <h1>Rapport de contrôle</h1>
          <p className="muted small" style={{ margin: 0 }}>
            {interne
              ? 'Le mois en une page : sorties et kilomètres justifiés, coûts face au budget, émissions, anomalies de carburant et de compteur. À imprimer ou enregistrer en PDF pour un audit interne ou un bailleur.'
              : 'Le mois en une page : carburant, coûts, émissions et anomalies de carburant et de compteur, véhicule par véhicule. À imprimer ou enregistrer en PDF.'}
          </p>
        </div>
        <button className="btn btn-dark" onClick={() => window.print()}>Imprimer ou enregistrer en PDF</button>
      </header>

      <section className="card no-print">
        <div className="filters">
          <label className="field">Mois<input type="month" value={month} onChange={(e) => e.target.value && update(e.target.value, unitId)} /></label>
          {interne && data.org_units.length > 0 && (
            <label className="field">Service ou projet
              <select value={unitId} onChange={(e) => update(month, e.target.value)}>
                <option value="">Toute la flotte</option>
                {data.org_units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            </label>
          )}
        </div>
      </section>

      <article className="paper control-paper">
        <header className="ct-head">
          <div>
            <h2 style={{ margin: 0 }}>Rapport de contrôle de la flotte</h2>
            <p style={{ margin: '4px 0 0' }}><strong>{org.name}</strong>{unit ? <> · {unit.kind === 'projet' ? 'Projet' : 'Service'} {unit.name}</> : null}</p>
          </div>
          <div style={{ textAlign: 'right' }}>
            <strong>{monthLabel(month)}</strong>
            <div className="small muted">Du {r.from.split('-').reverse().join('/')} au {r.to.split('-').reverse().join('/')}</div>
          </div>
        </header>

        <section className={`ctl-kpis${interne ? ' six' : ''}`} aria-label="Synthèse">
          {interne ? (
            <>
              <div><span>Sorties</span><strong>{n(r.trips)}</strong>{r.openTrips > 0 && <em>{r.openTrips} non rentrée(s)</em>}</div>
              <div><span>Km au carnet</span><strong>{n(r.km)}</strong></div>
              <div><span>Km non justifiés</span><strong style={r.unjustifiedKm > 0 ? { color: 'var(--danger)' } : undefined}>{n(r.unjustifiedKm)}</strong>{r.justifiedShare !== null && <em>{r.justifiedShare} % justifiés</em>}</div>
            </>
          ) : (
            <>
              <div><span>Km parcourus</span><strong>{co2.km ? n(co2.km) : '—'}</strong><em>de plein à plein</em></div>
              <div><span>Carburant</span><strong>{n(co2.liters)} L</strong></div>
            </>
          )}
          <div><span>Coût de la flotte</span><strong>{money(r.total, '')}</strong><em>FCFA</em></div>
          <div><span>Émissions estimées</span><strong>{co2Text(co2.total)}</strong>{co2.kgPer100km !== null && <em>{String(co2.kgPer100km).replace('.', ',')} kg pour 100 km</em>}</div>
          <div><span>Anomalies</span><strong style={r.high > 0 ? { color: 'var(--danger)' } : undefined}>{n(r.anomalies.length)}</strong>{r.high > 0 && <em>dont {r.high} importante(s)</em>}</div>
        </section>

        {interne && (
          <section>
            <h3>Coûts par service ou projet (FCFA)</h3>
            {r.lines.length === 0 ? <p className="small muted">Aucune sortie ni dépense répartie sur le mois.</p> : (
              <div className="paper-scroll">
                <table className="data">
                  <thead><tr><th>Service</th><th className="num">Sorties</th><th className="num">Km</th><th className="num">Carburant</th><th className="num">Entretien</th><th className="num">Autres</th><th className="num">Total</th><th className="num">Budget</th></tr></thead>
                  <tbody>
                    {r.lines.map((l) => {
                      const pct = l.budget ? Math.round((l.total / l.budget) * 100) : null;
                      return (
                        <tr key={l.unitId ?? 'aucun'}>
                          <td>{l.name}{costPerKm(l) ? <div className="small muted">{money(costPerKm(l)!, '')} F/km</div> : null}</td>
                          <td className="num">{l.trips}</td>
                          <td className="num">{n(l.km)}</td>
                          <td className="num">{money(l.fuel, '')}</td>
                          <td className="num">{money(l.maintenance, '')}</td>
                          <td className="num">{money(l.other, '')}</td>
                          <td className="num"><strong>{money(l.total, '')}</strong></td>
                          <td className="num" style={pct !== null && pct > 100 ? { color: 'var(--danger)', fontWeight: 700 } : undefined}>{l.budget ? <>{pct} %<div className="small muted">de {money(l.budget, '')}</div></> : '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {r.unallocated.length > 0 && (
              <p className="small">Non réparti, faute de sortie notée : {r.unallocated.map((u) => `${u.plate} (${money(u.total)})`).join(', ')}.</p>
            )}
          </section>
        )}

        <section>
          <h3>Par véhicule</h3>
          {r.perVehicle.length === 0 ? <Empty>Aucune activité sur le mois.</Empty> : (
            <div className="paper-scroll">
              <table className="data">
                <thead>
                  <tr>
                    <th>Véhicule</th>
                    {interne ? <><th className="num">Sorties</th><th className="num">Km au carnet</th><th className="num">Km non justifiés</th></> : <th className="num">Km</th>}
                    {interne ? <><th className="num">L/100 km</th><th className="num">Coût (F)</th></> : <><th className="num">Litres</th><th className="num">L/100 km</th><th className="num">Carburant (F)</th><th className="num">Autres frais (F)</th></>}
                    <th className="num">kg CO2e</th><th className="num">Anomalies</th>
                  </tr>
                </thead>
                <tbody>
                  {r.perVehicle.map((v) => {
                    const kmFuel = co2.perVehicle.find((x) => x.vehicleId === v.vehicleId)?.km ?? 0;
                    return (
                      <tr key={v.vehicleId}>
                        <td><Link to={`/vehicules/${v.vehicleId}`}>{v.plate}</Link></td>
                        {interne ? (
                          <>
                            <td className="num">{v.trips}</td>
                            <td className="num">{n(v.km)}</td>
                            <td className="num" style={v.unjustifiedKm > 0 ? { color: 'var(--danger)' } : undefined}>{n(v.unjustifiedKm)}</td>
                          </>
                        ) : <td className="num">{kmFuel ? n(kmFuel) : '—'}</td>}
                        {interne ? (
                          <>
                            <td className="num">{v.per100 !== null ? String(v.per100).replace('.', ',') : '—'}</td>
                            <td className="num">{v.fuel + v.maintenance + v.other ? <>{money(v.fuel + v.maintenance + v.other, '')}{v.fuel > 0 && v.maintenance + v.other > 0 && <div className="small muted">dont {money(v.fuel, '')} de carburant</div>}</> : '—'}</td>
                          </>
                        ) : (
                          <>
                            <td className="num">{v.liters ? n(v.liters) : '—'}</td>
                            <td className="num">{v.per100 !== null ? String(v.per100).replace('.', ',') : '—'}</td>
                            <td className="num">{v.fuel ? money(v.fuel, '') : '—'}</td>
                            <td className="num">{v.maintenance + v.other ? money(v.maintenance + v.other, '') : '—'}</td>
                          </>
                        )}
                        <td className="num">{co2Of(v.vehicleId) ? Math.round(co2Of(v.vehicleId)).toLocaleString('fr-FR') : '—'}</td>
                        <td className="num"><strong style={v.anomalies ? { color: 'var(--danger)' } : undefined}>{v.anomalies || '—'}</strong></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section>
          <h3>Anomalies à expliquer</h3>
          {r.anomalies.length === 0 ? <p className="small">Aucune anomalie détectée sur le mois.</p> : (
            <ol className="ctl-anomalies">
              {r.anomalies.map((a) => (
                <li key={a.id}>
                  <strong style={a.level === 'haute' ? { color: 'var(--danger)' } : undefined}>{ANOMALY_LABEL[a.kind]}</strong>
                  <span className="small muted"> · {a.date.split('-').reverse().join('/')} · {plate(a.vehicleId)}</span>
                  <div>{a.text}</div>
                  <div className="ctl-explain">Explication : ………………………………………………………………………………</div>
                </li>
              ))}
            </ol>
          )}
          <p className="small muted">
            Émissions : estimation à partir du carburant saisi (litres × facteur de l’ADEME, combustion et amont), détaillée dans le <Link to="/carbone">bilan carbone</Link>. Anomalies : plein supérieur à la contenance du réservoir (+5 %) ; deux pleins à un jour d'écart avec moins de 150 km entre eux ; consommation plein à plein supérieure de 25 % à l'habitude du véhicule ; {interne ? 'plein un jour sans sortie notée ; plus de 30 km entre le retour d’une sortie et le départ de la suivante ; ' : ''}compteur qui recule. Ce sont des signaux à vérifier, pas des fautes établies.
          </p>
        </section>

        <section className="ct-sign">
          <div><span className="small">Établi par le gestionnaire de parc</span></div>
          <div><span className="small">Visa de la direction{unit ? ' ou du responsable' : ''}</span></div>
        </section>
        <p className="small muted print-only">Rapport édité le {now.toLocaleDateString('fr-FR')} avec Yoon Fleet, à partir du carnet de bord, des pleins et des entretiens enregistrés.</p>
      </article>
    </>
  );
}
