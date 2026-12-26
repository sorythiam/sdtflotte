import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { whatsappLink } from '../domain/booking';
import { unitCosts } from '../domain/fleetInterne';
import { computeInsights, INSIGHT_LABEL, type Insight } from '../domain/insights';
import { useData } from '../state/DataContext';
import { Empty, ErrorBox } from './ui';

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** Conseils du copilote calculés sur les données du compte (sans IA, donc sans coût). */
export function useInsights(): Insight[] {
  const { data, session, now } = useData();
  return useMemo(() => {
    if (!session) return [];
    const from = ymd(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
    const interne = session.org.fleetMode === 'interne';
    const costs = interne
      ? unitCosts({ vehicles: data.vehicles, expenses: data.expenses, maintenances: data.maintenances, trips: data.vehicle_trips, units: data.org_units }, from, ymd(now))
      : null;
    return computeInsights({
      orgName: session.org.name,
      vehicles: data.vehicles, clients: data.clients, reservations: data.reservations, payments: data.payments,
      maintenances: data.maintenances, expenses: data.expenses, rates: data.rates, plans: data.maintenance_plans,
      vtc_contracts: interne ? [] : data.vtc_contracts, vtc_payments: data.vtc_payments, vtc_adjustments: data.vtc_adjustments,
      drivers: data.drivers,
      units: interne ? data.org_units : undefined,
      unitSpend: costs?.lines.filter((l) => l.unitId).map((l) => ({ unitId: l.unitId!, spent: l.total })),
      trips: data.vehicle_trips, interne,
      departures: data.departures, departure_bookings: data.departure_bookings, departure_payments: data.departure_payments, invoices: data.invoices,
    }, now).filter((i) => !interne || ['vehicule_deficitaire', 'immobilisations', 'entretien_prevu', 'budget_service', 'anomalie_flotte'].includes(i.kind));
  }, [data, session, now]);
}

export function InsightList({ items, limit }: { items: Insight[]; limit?: number }) {
  const shown = limit ? items.slice(0, limit) : items;
  if (shown.length === 0) return <Empty>Rien à signaler pour l’instant. Les conseils apparaissent quand vos données montrent une tendance.</Empty>;
  return (
    <ul className="insight-list">
      {shown.map((i) => <InsightCard key={i.id} i={i} />)}
    </ul>
  );
}

function InsightCard({ i }: { i: Insight }) {
  const [open, setOpen] = useState(false);
  return (
    <li className={`insight insight-${i.level}`}>
      <span className="small muted">{INSIGHT_LABEL[i.kind]}{i.level === 'idee' ? ' · idée' : ''}</span>
      <strong>{i.title}</strong>
      <span className="small">{i.why}</span>
      <div className="row" style={{ flexWrap: 'wrap', gap: 'var(--space-2)' }}>
        {i.link && <Link className="btn btn-sm" to={i.link}>{i.linkLabel ?? 'Voir'}</Link>}
        {i.message && <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen((o) => !o)} aria-expanded={open}>{open ? 'Masquer le message' : 'Message prêt à envoyer'}</button>}
      </div>
      {open && i.message && <MessageDraft initial={i.message.text} phone={i.message.phone} to={i.message.to} />}
    </li>
  );
}

const PRESETS = ['Plus court', 'Plus chaleureux', 'Plus ferme, mais poli', 'En wolof et en français'];

/** Brouillon modifiable, envoi par WhatsApp ; réécriture par le copilote quand il est disponible. */
export function MessageDraft({ initial, phone, to }: { initial: string; phone: string; to: string }) {
  const { store, aiReady, now, session } = useData();
  const country = session?.org.country ?? '';
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function rewrite(instruction: string) {
    setError(null);
    setBusy(instruction);
    try {
      const r = await store.aiAssist({ mode: 'rediger', text, instruction, today: ymd(now) });
      if (r.error || !r.draft) throw new Error(r.error ?? 'Pas de réponse.');
      setText(r.draft);
      if (r.logId) void store.aiOutcome(r.logId, 'accepte', 1).catch(() => undefined);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const href = phone ? whatsappLink(phone, text, country) : `https://wa.me/?text=${encodeURIComponent(text)}`;
  return (
    <div className="stack" style={{ gap: 'var(--space-2)' }}>
      <label className="field">Message pour {to}
        <textarea rows={4} maxLength={1200} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {aiReady && (
        <div className="row" style={{ flexWrap: 'wrap', gap: 6 }} role="group" aria-label="Réécrire avec le copilote">
          <span className="small muted">✦ Réécrire :</span>
          {PRESETS.map((p) => (
            <button key={p} type="button" className="btn btn-sm btn-ghost" disabled={!!busy} onClick={() => void rewrite(p)}>{busy === p ? '…' : p}</button>
          ))}
        </div>
      )}
      <ErrorBox error={error} />
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <a className="btn btn-sm btn-primary" href={href} target="_blank" rel="noreferrer">{phone ? 'Envoyer sur WhatsApp' : 'Partager sur WhatsApp'}</a>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => void navigator.clipboard?.writeText(text)}>Copier</button>
      </div>
    </div>
  );
}

/** Page « Conseils du copilote ». */
export function InsightsPage() {
  const items = useInsights();
  const actions = items.filter((i) => i.level === 'action');
  const ideas = items.filter((i) => i.level === 'idee');
  return (
    <>
      <header className="page-head">
        <div>
          <h1>Conseils du copilote</h1>
          <p className="muted small">Calculés chaque jour sur vos locations, versements, dépenses et entretiens des trois derniers mois. Chaque conseil explique son calcul ; c’est vous qui décidez.</p>
        </div>
      </header>
      <section className="card stack" aria-labelledby="ins-a">
        <h2 id="ins-a">À traiter ({actions.length})</h2>
        <InsightList items={actions} />
      </section>
      <section className="card stack" aria-labelledby="ins-i">
        <h2 id="ins-i">Pour gagner plus ({ideas.length})</h2>
        <InsightList items={ideas} />
      </section>
    </>
  );
}
