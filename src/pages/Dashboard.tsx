import { useState } from 'react';
import { FeedbackDialog, feedbackDone, markFeedbackDone } from '../components/FeedbackDialog';
import { shouldAskFeedback } from '../domain/feedback';
import { Link, useNavigate } from 'react-router-dom';
import { cur } from '../domain/currency';
import { Empty, ReservationBadge } from '../components/ui';
import { dateShort, dateTime, money, time, pluriel } from '../domain/format';
import { isLate, lateDays, occupancy, vehicleStatusAt } from '../domain/rules';
import { useData } from '../state/DataContext';
import { AlertList } from './Alerts';
import { InsightList, useInsights } from '../components/Insights';
import { Onboarding } from '../components/Onboarding';

function sameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

export function Dashboard() {
  const { data, now, session, can } = useData();
  const [askBanner, setAskBanner] = useState(() => !!session && shouldAskFeedback(session.org.trialEndsAt, new Date(), feedbackDone(session.org.id)));
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const nav = useNavigate();
  const insights = useInsights();
  const veh = new Map(data.vehicles.map((v) => [v.id, v]));
  const cli = new Map(data.clients.map((c) => [c.id, c]));
  const statuses = data.vehicles.map((v) => vehicleStatusAt(v, now, data.reservations, data.maintenances, data.blocks));
  const available = statuses.filter((s) => s === 'disponible').length;
  const rented = statuses.filter((s) => s === 'loue').length;
  const current = data.reservations
    .filter((r) => r.status === 'en_cours')
    .sort((a, b) => Date.parse(a.end) - Date.parse(b.end));
  const returnsToday = current.filter((r) => sameDay(new Date(r.end), now) || isLate(r, now));
  const lateCount = current.filter((r) => isLate(r, now)).length;
  const departuresToday = data.reservations.filter((r) => r.status === 'reservee' && sameDay(new Date(r.start), now));

  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const paidMonth = data.payments.filter(
    (p) => p.status === 'paye' && p.paidAt && Date.parse(p.paidAt) >= monthStart && p.kind !== 'caution' && p.kind !== 'remboursement_caution' && p.kind !== 'remboursement',
  );
  const encaisse = paidMonth.reduce((s, p) => s + p.amount, 0);
  const viaLink = paidMonth.filter((p) => p.method !== 'especes').reduce((s, p) => s + p.amount, 0);


  return (
    <>
      <header className="page-head">
        <div>
          <h1>Tableau de bord</h1>
          <p className="muted small">
            {dateTime(now.toISOString())} · {session?.org.name}
          </p>
        </div>
        {can('direction', 'agent') && (
          <div className="head-actions">
            <button className="btn" onClick={() => nav('/sorties?nouvelle=1')}>
              Nouvelle excursion ou navette
            </button>
            <button className="btn btn-primary" data-tour="nouvelle-resa" onClick={() => nav('/reservations?nouvelle=1')}>
              Nouvelle réservation
            </button>
          </div>
        )}
      </header>

      <Onboarding />

      {session && askBanner && (
        <section className="card feedback-ask" aria-label="Votre avis">
          <span><strong>Yoon Fleet vous sert-il bien ?</strong> <span className="small muted">Trois questions, une minute : vos réponses décident des prochaines améliorations.</span></span>
          <span className="row" style={{ gap: 8 }}>
            <button className="btn btn-dark btn-sm" onClick={() => setFeedbackOpen(true)}>Donner mon avis</button>
            <button className="btn btn-ghost btn-sm" onClick={() => { markFeedbackDone(session.org.id); setAskBanner(false); }}>Non merci</button>
          </span>
        </section>
      )}
      {feedbackOpen && <FeedbackDialog onClose={() => { setFeedbackOpen(false); if (session && feedbackDone(session.org.id)) setAskBanner(false); }} />}

      <section className="kpis" aria-label="Indicateurs">
        <div className="card kpi">
          <span className="kpi-label">Disponibles</span>
          <span className="kpi-value" style={{ color: 'var(--success)' }}>{available}</span>
          <span className="small muted">sur {data.vehicles.length} véhicules</span>
        </div>
        <div className="card kpi">
          <span className="kpi-label">En location</span>
          <span className="kpi-value">{rented}</span>
          <span className="small muted">taux d’occupation {Math.round(occupancy(statuses) * 100)} %</span>
        </div>
        <div className="card kpi">
          <span className="kpi-label">Retours aujourd’hui</span>
          <span className="kpi-value">{returnsToday.length}</span>
          <span className="small" style={{ color: lateCount ? 'var(--danger)' : 'var(--ink-muted)', fontWeight: 500 }}>
            {lateCount ? `dont ${lateCount} en retard` : `${pluriel(departuresToday.length, 'départ prévu')}`}
          </span>
        </div>
        <div className="card kpi">
          <span className="kpi-label">Encaissé ce mois</span>
          <span className="kpi-value num">{money(encaisse, '')}</span>
          <span className="small muted">{cur()}{encaisse ? `, dont ${Math.round((viaLink / encaisse) * 100)} % hors espèces` : ''}</span>
        </div>
      </section>

      <div className="cols">
        <section className="card col-2" aria-labelledby="qaq">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h2 id="qaq">Qui a quoi</h2>
            <span className="small muted">Retour le plus proche en premier</span>
          </div>
          {current.length === 0 ? (
            <Empty>Aucune location en cours.</Empty>
          ) : (
            <>
            <div className="m-only m-cards">
              {current.slice(0, 8).map((r) => {
                const v = veh.get(r.vehicleId);
                const today = sameDay(new Date(r.end), now);
                return (
                  <Link key={r.id} to={`/reservations/${r.id}`} className="m-card m-link">
                    {isLate(r, now) ? <ReservationBadge status={r.status} late={lateDays(r, now)} /> : today ? <span className="badge badge-warning">Retour aujourd’hui</span> : <ReservationBadge status={r.status} />}
                    <strong>{v ? `${v.brand} ${v.model} · ${v.plate}` : '—'}</strong>
                    <span>{cli.get(r.clientId)?.name ?? '—'}</span>
                    <span className="small muted">Retour prévu {today ? `aujourd’hui, ${time(r.end)}` : `${dateShort(r.end)}, ${time(r.end)}`}</span>
                  </Link>
                );
              })}
            </div>
            <div className="table-wrap d-only" tabIndex={0} aria-label="Qui a quoi">
              <table className="data">
                <thead>
                  <tr>
                    <th>Véhicule</th>
                    <th>Client</th>
                    <th>Retour prévu</th>
                    <th>Statut</th>
                  </tr>
                </thead>
                <tbody>
                  {current.slice(0, 8).map((r) => {
                    const v = veh.get(r.vehicleId);
                    const today = sameDay(new Date(r.end), now);
                    return (
                      <tr key={r.id} className="clickable" onClick={() => nav(`/reservations/${r.id}`)}>
                        <td>
                          <Link to={`/reservations/${r.id}`} onClick={(e) => e.stopPropagation()}><strong>{v ? `${v.brand} ${v.model}` : '—'}</strong></Link>
                          <br />
                          <span className="muted">{v?.plate}</span>
                        </td>
                        <td>{cli.get(r.clientId)?.name ?? '—'}</td>
                        <td>{today ? `Aujourd’hui, ${time(r.end)}` : `${dateShort(r.end)}, ${time(r.end)}`}</td>
                        <td>
                          {isLate(r, now) ? (
                            <ReservationBadge status={r.status} late={lateDays(r, now)} />
                          ) : today ? (
                            <span className="badge badge-warning">Retour aujourd’hui</span>
                          ) : (
                            <ReservationBadge status={r.status} />
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            </>
          )}
          <div className="row" style={{ gap: 'var(--space-4)' }}>
            <Link to="/reservations?vue=suivi">Suivi du jour et messages WhatsApp</Link>
            <Link to="/reservations">Voir toutes les réservations</Link>
          </div>
        </section>

        <section className="card col-1" aria-labelledby="todo" id="alertes">
          <h2 id="todo">À traiter</h2>
          <AlertList />
        </section>

        {can('admin', 'direction', 'agent') && insights.length > 0 && (
          <section className="card col-3" data-tour="conseils" aria-labelledby="cons">
            <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <h2 id="cons">✦ Conseils du copilote</h2>
              <Link to="/conseils">Voir les {insights.length} conseils</Link>
            </div>
            <InsightList items={insights} limit={3} />
          </section>
        )}
      </div>
    </>
  );
}
