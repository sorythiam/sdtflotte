import { useState } from 'react';
import { COUNTRIES } from '../domain/countries';
import { pct, PERIOD_LABEL, platformStats, type Breakdown, type Period, type SignupRow } from '../domain/platform';
import { offerQuote } from '../domain/pricing';

const PERIODS: Period[] = [7, 30, 90, 365, 'tout'];
const COUNTRY = new Map(COUNTRIES);
const fcfa = (n: number) => `${new Intl.NumberFormat('fr-FR').format(n)} FCFA`;
const KEY = 'yf.console.period';

/** Revenu mensuel estimé d'un payant : prix annuel du véhicule pour son nombre de véhicules, ramené au mois (métiers non comptés). */
const mrrOf = (r: SignupRow) => (PLANS.has(r.plan) ? offerQuote({ offre: r.plan === 'entreprise' ? 'entreprise' : 'metiers', vehicles: r.vehicles, billing: 'annuel' }).perMonthHt : 0);
const PLANS = new Set(['essentiel', 'pro', 'entreprise']);

function readPeriod(): Period {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'tout') return 'tout';
    const n = Number(v);
    if (PERIODS.includes(n as Period)) return n as Period;
  } catch {
    /* navigation privée */
  }
  return 'tout';
}

/** Tableau de bord de la console : acquisition, activation, conversion et état de la base, sur la période choisie. */
export function PlatformDashboard({ rows, now }: { rows: SignupRow[]; now: Date }) {
  const [period, setPeriod] = useState<Period>(readPeriod);
  const choose = (p: Period) => {
    setPeriod(p);
    try {
      localStorage.setItem(KEY, String(p));
    } catch {
      /* sans effet */
    }
  };
  const s = platformStats(rows, now, period, mrrOf);
  const f = s.funnel;
  const delta = s.previous === null ? null : s.signups - s.previous;
  const max = Math.max(1, ...s.series.map((b) => b.count));
  const label = (iso: string) =>
    new Date(iso + 'T00:00:00Z').toLocaleDateString('fr-FR', s.seriesUnit === 'mois' ? { month: 'short', year: '2-digit', timeZone: 'UTC' } : { day: 'numeric', month: 'short', timeZone: 'UTC' });

  return (
    <section className="pdash" aria-label="Tableau de bord">
      <div className="tabs pdash-periods" role="group" aria-label="Période">
        {PERIODS.map((p) => (
          <button key={String(p)} type="button" aria-pressed={period === p} onClick={() => choose(p)}>
            {PERIOD_LABEL[String(p)]}
          </button>
        ))}
      </div>

      <h2 className="pdash-title">Inscriptions de la période</h2>
      <div className="kpis pdash-kpis">
        <Kpi label="Inscriptions" value={String(s.signups)}
          note={delta === null ? `${s.total} au total` : `${delta >= 0 ? '+' : ''}${delta} par rapport aux ${PERIOD_LABEL[String(period)]} d’avant`} />
        <Kpi label="Accompagnés" value={`${pct(f.called, f.signups)} %`} note={`${f.called} sur ${f.signups}`} />
        <Kpi label="Avec des véhicules" value={`${pct(f.fleet, f.signups)} %`} note={`${f.fleet} loueur(s)`} />
        <Kpi label="Première location" value={`${pct(f.firstRental, f.signups)} %`} note={`${f.firstRental} loueur(s) · objectif 60 %`} />
        <Kpi label="Devenus payants" value={`${pct(f.paying, f.signups)} %`} note={`${f.paying} loueur(s) · objectif 20 %`} />
      </div>

      <div className="pdash-grid">
        <div className="card">
          <h3>Inscriptions par {s.seriesUnit}</h3>
          {s.signups === 0 ? (
            <p className="muted small">Aucune inscription sur la période.</p>
          ) : (
            <div className="pdash-bars" role="img" aria-label={`Inscriptions par ${s.seriesUnit}`}>
              {s.series.map((b) => (
                <div key={b.start} className="pdash-bar" title={`${label(b.start)} : ${b.count}`}>
                  <span className="pdash-bar-n">{b.count || ''}</span>
                  <span className="pdash-bar-fill" style={{ height: `${(b.count / max) * 100}%` }} />
                  <span className="pdash-bar-l">{label(b.start)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        <Split title="Par provenance" rows={s.bySource} name={(k) => k} />
        <Split title="Par pays" rows={s.byCountry} name={(k) => COUNTRY.get(k) ?? k} />
      </div>

      <h2 className="pdash-title">La base aujourd’hui</h2>
      <div className="kpis pdash-kpis">
        <Kpi label="Loueurs payants" value={String(s.paying)} note={`sur ${s.total} espaces · ${s.conversion} % des essais terminés`} />
        <Kpi label="Revenu mensuel estimé" value={fcfa(s.mrr)} note={s.arpa === null ? 'HT, aucun payant pour l’instant' : `HT · ${fcfa(s.arpa)} par payant`} />
        <Kpi label="Essais en cours" value={String(s.trials)} note={`${s.trialsEnding7} finissent dans 7 jours`} />
        <Kpi label="Actifs cette semaine" value={String(s.active7)} note="au moins une réservation en 7 jours" />
        <Kpi label="Inactifs" value={String(s.dormant)} note="inscrits depuis 7 jours, rien saisi" />
        <Kpi label="Essais finis sans paiement" value={String(s.expired)} note={`${s.lost} noté(s) perdus`} />
        <Kpi label="Véhicules gérés" value={String(s.vehicles)} note={`${s.reservations} réservations au total`} />
      </div>
    </section>
  );
}

function Kpi({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="card kpi">
      <span className="kpi-label">{label}</span>
      <strong className="kpi-value">{value}</strong>
      <span className="small muted">{note}</span>
    </div>
  );
}

function Split({ title, rows, name }: { title: string; rows: Breakdown[]; name: (k: string) => string }) {
  const total = rows.reduce((a, r) => a + r.count, 0);
  return (
    <div className="card">
      <h3>{title}</h3>
      {rows.length === 0 ? (
        <p className="muted small">Aucune inscription sur la période.</p>
      ) : (
        <table className="pdash-split">
          <thead><tr><th>{title.replace('Par ', '').replace(/^./, (c) => c.toUpperCase())}</th><th className="num">Inscrits</th><th className="num">Payants</th></tr></thead>
          <tbody>
            {rows.slice(0, 8).map((r) => (
              <tr key={r.key}>
                <td>{name(r.key)}<span className="pdash-share" style={{ width: `${pct(r.count, total)}%` }} /></td>
                <td className="num">{r.count}</td>
                <td className="num">{r.paying}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
