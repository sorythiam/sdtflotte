import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Empty } from '../components/ui';
import { carbonByMonth, carbonReport, co2Text, DEFAULT_PUMP_PRICE, EMISSION_FACTORS, FACTOR_SOURCE, previousPeriod } from '../domain/carbon';
import { useData } from '../state/DataContext';

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dmy = (s: string) => s.split('-').reverse().join('/');
const n = (x: number) => Math.round(x).toLocaleString('fr-FR');
const monthShort = (m: string) => new Date(m + '-15T12:00:00Z').toLocaleDateString('fr-FR', { month: 'short' });

type Preset = 'annee' | 'annee_prec' | 'mois' | 'mois_prec' | 'perso';

/** Bilan carbone de la flotte : émissions du carburant réel, par véhicule, service ou projet et mission, à imprimer pour un rapport RSE ou un bailleur. */
export function Carbon() {
  const { data, now, session } = useData();
  const [preset, setPreset] = useState<Preset>('annee');
  const [custom, setCustom] = useState({ from: `${now.getFullYear()}-01-01`, to: iso(now) });
  const [unitId, setUnitId] = useState('');
  const interne = session?.org.fleetMode === 'interne';
  const y = now.getFullYear(), mo = now.getMonth();
  const range = preset === 'annee' ? { from: `${y}-01-01`, to: iso(now) }
    : preset === 'annee_prec' ? { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` }
    : preset === 'mois' ? { from: iso(new Date(y, mo, 1)), to: iso(now) }
    : preset === 'mois_prec' ? { from: iso(new Date(y, mo - 1, 1)), to: iso(new Date(y, mo, 0)) }
    : custom;
  const input = useMemo(() => ({ vehicles: data.vehicles, expenses: data.expenses, trips: data.vehicle_trips, units: data.org_units }), [data]);
  const r = useMemo(() => carbonReport(input, range.from, range.to, unitId || null), [input, range.from, range.to, unitId]);
  const prev = useMemo(() => { const p = previousPeriod(range.from, range.to); return carbonReport(input, p.from, p.to, unitId || null); }, [input, range.from, range.to, unitId]);
  const months = useMemo(() => carbonByMonth(input, range.to, unitId || null), [input, range.to, unitId]);
  if (!session) return null;
  const unit = data.org_units.find((u) => u.id === unitId);
  const change = prev.total > 0 ? Math.round(((r.total - prev.total) / prev.total) * 100) : null;
  const maxMonth = Math.max(1, ...months.map((m) => m.total));
  const top = r.perVehicle[0];
  const plate = (id: string) => data.vehicles.find((v) => v.id === id)?.plate ?? '—';

  return (
    <>
      <header className="page-head no-print">
        <div>
          <h1>Bilan carbone</h1>
          <p className="muted small" style={{ margin: 0 }}>
            Les émissions de gaz à effet de serre de la flotte, calculées sur les litres de carburant réellement achetés. Pour un rapport RSE, un bailleur ou un appel d’offres.
          </p>
        </div>
        <button className="btn btn-dark" onClick={() => window.print()}>Imprimer ou enregistrer en PDF</button>
      </header>

      <section className="card no-print">
        <div className="filters">
          <label className="field">Période
            <select value={preset} onChange={(e) => setPreset(e.target.value as Preset)}>
              <option value="annee">Depuis le 1er janvier {y}</option>
              <option value="annee_prec">Année {y - 1}</option>
              <option value="mois">Ce mois-ci</option>
              <option value="mois_prec">Le mois dernier</option>
              <option value="perso">Dates au choix</option>
            </select>
          </label>
          {preset === 'perso' && (
            <>
              <label className="field">Du<input type="date" value={custom.from} max={custom.to} onChange={(e) => e.target.value && setCustom({ ...custom, from: e.target.value })} /></label>
              <label className="field">Au<input type="date" value={custom.to} min={custom.from} onChange={(e) => e.target.value && setCustom({ ...custom, to: e.target.value })} /></label>
            </>
          )}
          {interne && data.org_units.length > 0 && (
            <label className="field">Service ou projet
              <select value={unitId} onChange={(e) => setUnitId(e.target.value)}>
                <option value="">Toute la flotte</option>
                {data.org_units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            </label>
          )}
        </div>
        {(r.estimatedShare > 0 || r.noFuelType.length > 0) && (
          <p className="small" style={{ margin: '8px 0 0' }}>
            {r.estimatedShare > 0 && <>{r.estimatedShare} % des litres sont estimés à partir du montant des pleins : saisissez les litres dans <Link to="/carburant">Carburant</Link> pour un bilan exact. </>}
            {r.noFuelType.length > 0 && <>Carburant non renseigné ou véhicule électrique, émissions comptées à zéro : {r.noFuelType.join(', ')}.</>}
          </p>
        )}
      </section>

      <article className="paper carbon-paper">
        <header className="ct-head">
          <div>
            <h2 style={{ margin: 0 }}>Bilan carbone de la flotte</h2>
            <p style={{ margin: '4px 0 0' }}><strong>{session.org.name}</strong>{unit ? <> · {unit.kind === 'projet' ? 'Projet' : 'Service'} {unit.name}</> : null}</p>
          </div>
          <div style={{ textAlign: 'right' }}>
            <strong>Du {dmy(r.from)} au {dmy(r.to)}</strong>
            <div className="small muted">{data.vehicles.length} véhicule{data.vehicles.length > 1 ? 's' : ''} suivi{data.vehicles.length > 1 ? 's' : ''}</div>
          </div>
        </header>

        <section className="ctl-kpis" aria-label="Synthèse">
          <div><span>Émissions estimées</span><strong>{co2Text(r.total)}</strong>{change !== null && <em style={{ color: change > 0 ? 'var(--danger)' : 'var(--success)' }}>{change > 0 ? '+' : ''}{change} % sur la période précédente</em>}</div>
          <div><span>Combustion (scope 1)</span><strong>{co2Text(r.scope1)}</strong></div>
          <div><span>Amont du carburant</span><strong>{co2Text(r.upstream)}</strong><em>scope 3</em></div>
          <div><span>Carburant</span><strong>{n(r.liters)} L</strong>{r.estimatedShare > 0 && <em>dont {r.estimatedShare} % estimés</em>}</div>
          <div><span>Intensité</span><strong>{r.kgPer100km !== null ? `${String(r.kgPer100km).replace('.', ',')} kg` : '—'}</strong><em>CO2e pour 100 km</em></div>
        </section>

        <section>
          <h3>Mois par mois (douze mois glissants)</h3>
          <div className="carbon-bars" role="img" aria-label="Émissions mensuelles">
            {months.map((m) => (
              <div key={m.month} className="carbon-bar" title={`${monthShort(m.month)} : ${co2Text(m.total)}`}>
                <span className="carbon-bar-val">{m.total > 0 ? (m.total >= 1000 ? `${(Math.round(m.total / 100) / 10).toLocaleString('fr-FR')} t` : `${n(m.total)}`) : ''}</span>
                <span className="carbon-bar-fill" style={{ height: `${Math.round((m.total / maxMonth) * 100)}%` }} />
                <span className="carbon-bar-lab">{monthShort(m.month)}</span>
              </div>
            ))}
          </div>
          <p className="small muted" style={{ margin: 0 }}>En kg CO2e, combustion et amont.</p>
        </section>

        <section>
          <h3>Par véhicule</h3>
          {r.perVehicle.length === 0 ? <Empty>Aucun plein sur la période.</Empty> : (
            <div className="paper-scroll"><table className="data">
              <thead><tr><th>Véhicule</th><th>Carburant</th><th className="num">Litres</th><th className="num">Km</th><th className="num">g CO2e/km</th><th className="num">Émissions</th><th className="num">Part</th></tr></thead>
              <tbody>
                {r.perVehicle.map((v) => (
                  <tr key={v.vehicleId}>
                    <td><Link to={`/vehicules/${v.vehicleId}`}>{v.plate}</Link> <span className="small muted">{v.label}</span></td>
                    <td>{v.grade ? EMISSION_FACTORS[v.grade].label : 'Non renseigné'}</td>
                    <td className="num">{n(v.liters)}{v.estimatedLiters > 0 ? '*' : ''}</td>
                    <td className="num">{v.km ? n(v.km) : '—'}</td>
                    <td className="num">{v.gPerKm ?? '—'}</td>
                    <td className="num"><strong>{co2Text(v.total)}</strong></td>
                    <td className="num">{r.total > 0 ? `${Math.round((v.total / r.total) * 100)} %` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
          {top && r.perVehicle.length > 1 && r.total > 0 && (
            <p className="small">Le véhicule le plus émetteur, {top.plate}, pèse {Math.round((top.total / r.total) * 100)} % des émissions{top.gPerKm ? `, à ${top.gPerKm} g CO2e par kilomètre` : ''}.</p>
          )}
          {r.perVehicle.some((v) => v.estimatedLiters > 0) && <p className="small muted">* Litres en partie estimés à partir du montant des pleins.</p>}
        </section>

        {interne && r.units.length > 0 && (
          <section>
            <h3>Par service ou projet</h3>
            <div className="paper-scroll"><table className="data">
              <thead><tr><th>Service ou projet</th><th className="num">Missions</th><th className="num">Km</th><th className="num">Émissions</th><th className="num">kg CO2e par mission</th></tr></thead>
              <tbody>
                {r.units.map((u) => (
                  <tr key={u.unitId ?? 'aucun'}>
                    <td>{u.name}</td><td className="num">{u.trips}</td><td className="num">{n(u.km)}</td>
                    <td className="num"><strong>{co2Text(u.total)}</strong></td>
                    <td className="num">{u.trips ? n(u.total / u.trips) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
            {r.unallocated.length > 0 && <p className="small">Non réparti, faute de sortie au carnet de bord : {r.unallocated.map((u) => `${u.plate} (${co2Text(u.total)})`).join(', ')}.</p>}
          </section>
        )}

        {interne && r.topTrips.length > 0 && (
          <section>
            <h3>Missions les plus émettrices</h3>
            <div className="paper-scroll"><table className="data">
              <thead><tr><th>Date</th><th>Mission</th><th>Véhicule</th><th className="num">Km</th><th className="num">kg CO2e</th></tr></thead>
              <tbody>
                {r.topTrips.map((t) => (
                  <tr key={t.tripId}><td>{dmy(t.date)}</td><td>{t.purpose} · {t.destination} <span className="small muted">({t.driverName})</span></td><td>{plate(t.vehicleId)}</td><td className="num">{n(t.km)}</td><td className="num">{n(t.kg)}</td></tr>
                ))}
              </tbody>
            </table></div>
          </section>
        )}

        <section>
          <h3>Méthode</h3>
          <p className="small">
            Émissions = litres de carburant achetés × facteur d’émission. Facteurs en kg CO2e par litre : gazole {String(EMISSION_FACTORS.gasoil.combustion).replace('.', ',')} à la combustion et {String(EMISSION_FACTORS.gasoil.upstream).replace('.', ',')} en amont ; essence {String(EMISSION_FACTORS.essence.combustion).replace('.', ',')} et {String(EMISSION_FACTORS.essence.upstream).replace('.', ',')}. Source : {FACTOR_SOURCE}.
            {' '}La combustion correspond au scope 1 du GHG Protocol (émissions directes des véhicules de l’entreprise), l’amont à l’extraction, au raffinage et au transport du carburant (scope 3). Un plein saisi sans litres est converti au prix moyen payé au litre par l’entreprise, à défaut au prix à la pompe au Sénégal ({DEFAULT_PUMP_PRICE.gasoil} F le gazole, {DEFAULT_PUMP_PRICE.essence} F le super, depuis le 15 août 2026).
            {interne ? ' Les émissions d’un véhicule sont réparties entre services, projets et missions au prorata des kilomètres notés au carnet de bord.' : ''}
            {' '}Hors périmètre : véhicules électriques (électricité du réseau), fabrication des véhicules, déplacements en taxi ou en avion. Les facteurs sont ceux de l’administration française, faute de référentiel sénégalais publié : un ordre de grandeur fiable, pas une certification.
          </p>
        </section>
        <p className="small muted print-only">Bilan édité le {now.toLocaleDateString('fr-FR')} avec Yoon Fleet, à partir des pleins et du carnet de bord enregistrés.</p>
      </article>
    </>
  );
}
