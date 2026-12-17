import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Empty } from '../components/ui';
import { fillOf, isLive, kindLabel, type Departure } from '../domain/departures';
import { money, time } from '../domain/format';
import { useData } from '../state/DataContext';

const DAY = 86400000;
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

function mondayOf(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}

/** Planning des sorties : toutes les excursions et navettes programmées, leur remplissage et leur taux d'occupation. */
export function DeparturePlanning() {
  const { data, now, can } = useData();
  const [weeks, setWeeks] = useState<1 | 2 | 4>(2);
  const [offset, setOffset] = useState(0);
  const [kind, setKind] = useState<'' | 'excursion' | 'navette'>('');

  const from = new Date(mondayOf(now).getTime() + offset * 7 * DAY);
  const days = Array.from({ length: weeks * 7 }, (_, i) => new Date(from.getTime() + i * DAY));
  const to = from.getTime() + weeks * 7 * DAY;
  const vehicle = (id: string | null) => data.vehicles.find((v) => v.id === id);
  const list = useMemo(
    () => data.departures
      .filter((d) => d.status !== 'annulee' && Date.parse(d.start) >= from.getTime() && Date.parse(d.start) < to)
      .filter((d) => !kind || (kind === 'excursion' ? d.kind === 'excursion' || d.kind === 'autre' : d.kind !== 'excursion' && d.kind !== 'autre'))
      .sort((a, b) => a.start.localeCompare(b.start)),
    [data.departures, from, to, kind],
  );
  const fills = new Map(list.map((d) => [d.id, fillOf(d, data.departure_bookings, vehicle(d.vehicleId))]));
  const booked = list.reduce((s, d) => s + fills.get(d.id)!.booked, 0);
  const offered = list.reduce((s, d) => s + fills.get(d.id)!.limit, 0);
  const revenue = list.reduce((s, d) => s + fills.get(d.id)!.revenue, 0);
  const noVehicle = list.filter((d) => isLive(d) && !d.vehicleId).length;
  const belowMin = list.filter((d) => fills.get(d.id)!.belowMin).length;

  // Par excursion : même nom = même produit (Lac Rose, Bandia, Navette AIBD…).
  const byLabel = [...list.reduce((m, d) => {
    const f = fills.get(d.id)!;
    const x = m.get(d.label) ?? { label: d.label, kind: d.kind, count: 0, booked: 0, offered: 0, revenue: 0 };
    x.count += 1; x.booked += f.booked; x.offered += f.limit; x.revenue += f.revenue;
    return m.set(d.label, x);
  }, new Map<string, { label: string; kind: Departure['kind']; count: number; booked: number; offered: number; revenue: number }>()).values()]
    .sort((a, b) => b.booked - a.booked);

  const fmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long' });
  const dayFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Planning des excursions et navettes</h1>
          <p className="muted small" style={{ margin: 0 }}>
            {fmt.format(from)} – {fmt.format(new Date(to - DAY))} · excursions et navettes programmées, places vendues et taux d’occupation
          </p>
        </div>
        <div className="row">
          <div className="tabs" role="group" aria-label="Période">
            {([[1, 'Semaine'], [2, '2 semaines'], [4, '4 semaines']] as const).map(([w, l]) => (
              <button key={w} type="button" aria-selected={weeks === w} onClick={() => setWeeks(w)}>{l}</button>
            ))}
          </div>
          <button className="btn btn-sm" aria-label="Période précédente" onClick={() => setOffset(offset - weeks)}>‹</button>
          <button className="btn btn-sm" onClick={() => setOffset(0)}>Aujourd’hui</button>
          <button className="btn btn-sm" aria-label="Période suivante" onClick={() => setOffset(offset + weeks)}>›</button>
          <label className="field" style={{ flexDirection: 'row', alignItems: 'center' }}>
            <span className="muted">Type</span>
            <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} style={{ width: 'auto' }}>
              <option value="">Tout</option>
              <option value="excursion">Excursions</option>
              <option value="navette">Navettes aéroport</option>
            </select>
          </label>
          {can('direction', 'agent') && <Link className="btn btn-primary" to="/sorties?nouvelle=1">Nouvelle excursion ou navette</Link>}
        </div>
      </header>

      <section className="kpis" aria-label="Totaux de la période">
        <div className="card kpi">
          <span className="kpi-label">Sorties programmées</span>
          <span className="kpi-value num">{list.length}</span>
          <span className="small muted">{noVehicle ? `${noVehicle} sans véhicule` : 'toutes avec véhicule'}{belowMin ? ` · ${belowMin} sous le seuil` : ''}</span>
        </div>
        <div className="card kpi">
          <span className="kpi-label">Inscrits</span>
          <span className="kpi-value num">{booked}</span>
          <span className="small muted">sur {offered} places offertes</span>
        </div>
        <div className="card kpi">
          <span className="kpi-label">Taux d’occupation</span>
          <span className="kpi-value num">{offered ? `${pct(booked, offered)} %` : '—'}</span>
          <span className="small muted">places vendues / places offertes</span>
        </div>
        <div className="card kpi">
          <span className="kpi-label">Chiffre d’affaires</span>
          <span className="kpi-value num">{money(revenue, '')}</span>
          <span className="small muted">prix convenus des inscrits</span>
        </div>
      </section>

      <section className="cal" aria-label="Calendrier des sorties">
        {days.map((day) => {
          const mine = list.filter((d) => {
            const s = new Date(d.start);
            return s.getFullYear() === day.getFullYear() && s.getMonth() === day.getMonth() && s.getDate() === day.getDate();
          });
          const isToday = day.getTime() === today.getTime();
          return (
            <div key={day.toISOString()} className={`cal-day${isToday ? ' today' : ''}${day < today ? ' out' : ''}${mine.length ? '' : ' empty'}`}>
              <span className="cal-date">{dayFmt.format(day)}</span>
              {mine.map((d) => {
                const f = fills.get(d.id)!;
                const v = vehicle(d.vehicleId);
                const cls = f.over ? 'over' : f.belowMin ? 'low' : '';
                return (
                  <Link key={d.id} to={`/sorties/${d.id}`} className={`cal-chip ${cls}${d.vehicleId ? '' : ' novehicle'}`} title={`${kindLabel(d.kind)} · ${d.number}`}>
                    <strong>{time(d.start)} · {d.label}</strong>
                    <br />
                    <span className="num">{f.booked}/{f.limit}</span> inscrits · {pct(f.booked, f.limit)} %
                    {d.minPax ? <span className="muted"> · seuil {d.minPax}</span> : null}
                    <span className="bar-fill" aria-hidden="true"><i style={{ width: `${Math.min(100, pct(f.booked, f.limit))}%` }} /></span>
                    <span className="muted">{v ? v.plate : 'véhicule à affecter'}{d.status === 'terminee' ? ' · terminée' : ''}</span>
                  </Link>
                );
              })}
            </div>
          );
        })}
      </section>

      <section className="card table-wrap" aria-labelledby="par-excursion">
        <h2 id="par-excursion">Par excursion</h2>
        {byLabel.length === 0 ? (
          <Empty>Aucune sortie programmée sur la période.</Empty>
        ) : (
          <table className="data">
            <thead><tr><th>Excursion ou navette</th><th className="right">Sorties</th><th className="right">Inscrits</th><th className="right">Places offertes</th><th className="right">Taux d’occupation</th><th className="right">Chiffre d’affaires</th></tr></thead>
            <tbody>
              {byLabel.map((x) => (
                <tr key={x.label}>
                  <td><strong>{x.label}</strong><br /><span className="muted small">{kindLabel(x.kind)}</span></td>
                  <td className="right num">{x.count}</td>
                  <td className="right num">{x.booked}</td>
                  <td className="right num">{x.offered}</td>
                  <td className="right num">{pct(x.booked, x.offered)} %</td>
                  <td className="right num">{money(x.revenue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <div className="legend">
        <span><i className="sw" style={{ background: 'var(--success)' }} />Seuil atteint</span>
        <span><i className="sw" style={{ background: 'var(--ocre-line)' }} />Sous le seuil minimum</span>
        <span><i className="sw" style={{ background: 'var(--danger)' }} />Plus d’inscrits que de places</span>
        <span><i className="sw" style={{ background: 'transparent', border: '2px dashed var(--ink)' }} />Véhicule à affecter</span>
      </div>
    </>
  );
}
