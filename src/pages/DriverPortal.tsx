import { useEffect, useState } from 'react';
import { COUNTRY_CALLING_CODE, whatsappLink } from '../domain/booking';
import type { DriverPortalInfo } from '../domain/driverPortal';
import { dateShort, money } from '../domain/format';
import { ADJUSTMENT_LABELS, vtcBalance, vtcDay, VTC_CHARGES } from '../domain/vtc';
import { useData } from '../state/DataContext';
import { methodLabel } from './ReservationDetail';

const DAY = 86400000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const STATE_LABEL = { paye: 'Payé', partiel: 'Partiel', non_paye: 'Non payé', repos: 'Repos', non_du: 'Non dû', hors_contrat: '—' } as const;

/** Espace chauffeur VTC ouvert par lien : solde, reçus, retenues, reste à payer. Lecture seule. */
export function DriverPortal({ token }: { token: string }) {
  const { store } = useData();
  const [info, setInfo] = useState<DriverPortalInfo | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    store.driverPortal(token).then(setInfo).catch((e) => setError((e as Error).message));
  }, [store, token]);

  if (error) return <div className="pub"><div className="card"><p>{error}</p></div></div>;
  if (info === undefined) return <div className="page-loading" role="status" aria-label="Chargement" />;
  if (info === null) {
    return (
      <div className="pub">
        <div className="card">
          <h1 style={{ fontSize: 22 }}>Lien inactif</h1>
          <p>Ce lien n’est plus valable. Demandez un nouveau lien à votre gestionnaire.</p>
        </div>
      </div>
    );
  }
  const now = new Date();
  const c = info.contract;
  const b = vtcBalance(c, info.payments, info.expenses, now, info.adjustments);
  const today = iso(now.getTime());
  const days = Array.from({ length: 14 }, (_, i) => iso(now.getTime() - (13 - i) * DAY)).filter((d) => d >= c.startDate);
  const receipts = [...info.payments].sort((a, b2) => b2.paidOn.localeCompare(a.paidOn)).slice(0, 30);
  const chargeLabel = (k: string) => VTC_CHARGES.find(([x]) => x === k)?.[1] ?? k;
  const cc = COUNTRY_CALLING_CODE[info.org.country] ?? '221';
  const owes = b.balance > 0;

  return (
    <div className="pub">
      <header className="pub-head">
        <div>
          <h1 style={{ margin: 0, fontSize: 24 }}>{info.org.name}</h1>
          <div className="small muted">Espace chauffeur de {info.driver.name} · {info.vehicle.label} {info.vehicle.plate} · contrat {c.number}</div>
        </div>
      </header>

      <section className="card" aria-labelledby="solde">
        <h2 id="solde">{owes ? 'Ce que vous devez' : 'Votre compte est à jour'}</h2>
        <div className="dp-balance">
          <strong style={{ color: owes ? 'var(--danger)' : 'var(--success)' }}>{money(Math.abs(b.balance))}</strong>
          <span className="small muted">{owes ? `${b.daysBehind} jour${b.daysBehind > 1 ? 's' : ''} de versement en retard` : b.balance < 0 ? 'd’avance sur vos versements' : 'rien à régler'}</span>
        </div>
        <dl className="facts">
          <div><dt>Aujourd’hui</dt><dd>{b.todayDue ? `${money(b.todayDue)} attendus${b.paidToday ? `, ${money(b.paidToday)} reçus` : ''}` : 'Pas de versement attendu'}</dd></div>
          <div><dt>Dernier versement</dt><dd>{b.lastPaidOn ? dateShort(b.lastPaidOn) : '—'}</dd></div>
          <div><dt>Versement par jour</dt><dd>{money(c.dailyAmount)}</dd></div>
          <div><dt>Total versé</dt><dd>{money(b.paid)}</dd></div>
          {b.charges > 0 && <div><dt>Dépenses à votre charge</dt><dd>{money(b.charges)}</dd></div>}
          {b.penalties > 0 && <div><dt>Pénalités de retard</dt><dd>{money(b.penalties)}</dd></div>}
          {b.advances > 0 && <div><dt>Avances reçues</dt><dd>{money(b.advances)}</dd></div>}
          {b.credits > 0 && <div><dt>Remises et retenues sur caution</dt><dd>−{money(b.credits)}</dd></div>}
          {c.caution > 0 && <div><dt>Caution</dt><dd>{money(b.cautionLeft)} restants sur {money(c.caution)}</dd></div>}
        </dl>
        {c.formula === 'location_vente' && b.progress !== null && (
          <div className="stack" style={{ gap: 6 }}>
            <strong>Location-vente : {Math.round(b.progress * 100)} % du véhicule payé</strong>
            <div className="budget-bar" aria-hidden="true"><span style={{ width: `${Math.round(b.progress * 100)}%` }} /></div>
            <span className="small">Reste {money(b.remainingPrice ?? 0)} sur {money(c.totalPrice ?? 0)}{b.estimatedEnd ? `, fin estimée le ${dateShort(b.estimatedEnd)} à ce rythme` : ''}.</span>
          </div>
        )}
        {(info.org.wave || info.org.orangeMoney) && (
          <p className="small" style={{ margin: 0 }}>
            Pour verser : {info.org.wave ? `Wave ${info.org.wave}` : ''}{info.org.wave && info.org.orangeMoney ? ' · ' : ''}{info.org.orangeMoney ? `Orange Money ${info.org.orangeMoney}` : ''}. Le versement apparaît ici une fois enregistré par votre gestionnaire.
          </p>
        )}
      </section>

      <section className="card" aria-labelledby="jours">
        <h2 id="jours">Les 14 derniers jours</h2>
        <ul className="dp-days">
          {days.map((d) => {
            const x = vtcDay(c, info.payments, info.adjustments, d);
            return (
              <li key={d} className={`dp-${x.state}`}>
                <span>{new Date(d + 'T12:00:00Z').toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' })}{d === today ? ' (auj.)' : ''}</span>
                <strong>{STATE_LABEL[x.state]}</strong>
                {x.paid > 0 && <span className="small">{money(x.paid)}</span>}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="card" aria-labelledby="recus">
        <h2 id="recus">Vos reçus</h2>
        {receipts.length === 0 ? <p className="small muted">Aucun versement enregistré.</p> : (
          <table className="data">
            <thead><tr><th>Date</th><th>Moyen</th><th className="num">Montant</th></tr></thead>
            <tbody>
              {receipts.map((p) => <tr key={p.id}><td>{dateShort(p.paidOn)}</td><td>{methodLabel[p.method]}{p.reference ? <span className="small muted"> · {p.reference}</span> : null}</td><td className="num">{money(p.amount)}</td></tr>)}
            </tbody>
          </table>
        )}
      </section>

      {(info.expenses.length > 0 || info.adjustments.length > 0) && (
        <section className="card" aria-labelledby="retenues">
          <h2 id="retenues">Dépenses, avances et retenues</h2>
          <ul className="vr-list">
            {info.expenses.map((e) => <li key={e.id} className="vr-item"><span>{dateShort(e.date)} · {chargeLabel(e.kind)}{e.label ? ` · ${e.label}` : ''}</span><strong>{money(e.amount)}</strong></li>)}
            {info.adjustments.map((a) => <li key={a.id} className="vr-item"><span>{dateShort(a.day)} · {ADJUSTMENT_LABELS[a.kind]}{a.note ? ` · ${a.note}` : ''}</span><strong>{a.amount ? money(a.amount) : '—'}</strong></li>)}
          </ul>
        </section>
      )}

      {info.org.phone && (
        <p className="small" style={{ textAlign: 'center' }}>
          Une erreur ? <a href={whatsappLink(info.org.phone, `Bonjour, c'est ${info.driver.name} (contrat ${c.number}). J'ai une question sur mon compte :`, cc)} target="_blank" rel="noreferrer">Écrivez à {info.org.name}</a>
        </p>
      )}
    </div>
  );
}
