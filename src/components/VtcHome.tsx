import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { whatsappLink } from '../domain/booking';
import { buildAlerts, alertsFor, type Alert } from '../domain/alerts';
import { dateLong, money, pluriel, time } from '../domain/format';
import { METIER_LABEL, type Metier } from '../domain/metiers';
import { vehicleStatusAt } from '../domain/rules';
import { vtcModuleActive } from '../domain/saas';
import { inVtc, reminderText, vtcBalance, type VtcBalance } from '../domain/vtc';
import { VtcPaymentForm } from '../pages/Vtc';
import { useData } from '../state/DataContext';
import { useMetier } from '../state/useMetier';
import { Onboarding } from './Onboarding';
import { KpiMoney, Modal } from './ui';

/** Alertes utiles à un loueur VTC : papiers, entretiens (les retards de versement sont déjà dans la liste). */
const VTC_ALERTS = new Set<Alert['kind']>(['document', 'entretien_jour', 'entretien_a_prevoir']);

/** Accueil d'un compte dont le métier principal est le VTC : les versements du jour d'abord. */
export function VtcHome() {
  const { data, now, session, can, offline, syncedAt } = useData();
  const { visible } = useMetier();
  const org = session!.org;
  const role = session!.role;
  const today = now.toISOString().slice(0, 10);
  const moduleOn = vtcModuleActive(org, now);
  const canPay = moduleOn && can('direction', 'agent', 'comptable');
  const mechanic = role === 'mecanicien';
  const [paying, setPaying] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);

  const rows = useMemo(
    () =>
      data.vtc_contracts
        .filter((c) => c.status === 'actif' || c.status === 'suspendu')
        .map((c) => ({ c, b: vtcBalance(c, data.vtc_payments, data.expenses, now, data.vtc_adjustments), v: data.vehicles.find((x) => x.id === c.vehicleId), d: data.drivers.find((x) => x.id === c.driverId) })),
    [data, now],
  );
  const working = rows.filter((r) => r.b.todayDue > 0);
  const dueToday = working.reduce((s, r) => s + r.b.todayDue, 0);
  const paidToday = rows.reduce((s, r) => s + r.b.paidToday, 0);
  const debtors = rows.filter((r) => r.b.balance > 0);
  const owed = debtors.reduce((s, r) => s + r.b.balance, 0);
  const notYet = working.filter((r) => r.b.paidToday < r.b.todayDue).sort((x, y) => y.b.balance - x.b.balance);
  const paidCount = working.length - notYet.length;
  const monthStart = today.slice(0, 7);
  const paidMonth = data.vtc_payments.filter((p) => p.paidOn.startsWith(monthStart)).reduce((s, p) => s + p.amount, 0);
  const stopped = data.vehicles.filter((v) => {
    const st = vehicleStatusAt(v, now, data.reservations, data.maintenances, data.blocks);
    return st === 'maintenance' || st === 'hors_service' || (st === 'disponible' && !inVtc(v.id, data.vtc_contracts, today, data.vtc_adjustments));
  }).length;

  const alerts = useMemo(() => {
    const all = buildAlerts({ ...data, plans: data.maintenance_plans, fuel: { expenses: data.expenses, cards: data.fuel_cards }, sorties: { departures: data.departures, bookings: data.departure_bookings, payments: data.departure_payments, invoices: data.invoices }, vtc: { contracts: data.vtc_contracts, payments: data.vtc_payments, expenses: data.expenses, drivers: data.drivers } }, now);
    return alertsFor(all, role).filter((a) => VTC_ALERTS.has(a.kind));
  }, [data, now, role]);
  // Dossier incomplet : chauffeur sous contrat sans permis ou sans pièce d'identité enregistrés.
  const incomplete = rows.filter((r) => r.d && (!r.d.licenseNumber || !r.d.idNumber));

  const others = ([...(visible ?? [])].filter((m) => m !== 'vtc') as Metier[]).map((m) => otherLine(m, data, now));
  const owner = org.name;
  const activeDrivers = new Set(rows.map((r) => r.c.driverId)).size;
  const table = [...notYet, ...rows.filter((r) => !notYet.includes(r)).sort((x, y) => y.b.balance - x.b.balance)];
  const stateLine = working.length === 0
    ? <p className="muted vh-state">Aucun versement attendu aujourd’hui.</p>
    : notYet.length === 0
      ? <p className="vh-state vh-ok">Tous les versements du jour sont reçus.</p>
      : null;
  const relance = (r: (typeof rows)[number]) => r.d && (
    <a className="btn btn-sm" href={whatsappLink(r.d.phone, reminderText(r.d.name, r.v?.plate ?? '', r.b, owner), org.country)} target="_blank" rel="noreferrer">Relancer</a>
  );

  const head = (
    <header className="page-head">
      <div>
        <h1>{mechanic ? 'Atelier' : 'Versements du jour'}</h1>
        <p className="muted small">
          {dateLong(now.toISOString())}{!mechanic && ` · ${pluriel(activeDrivers, 'chauffeur actif', 'chauffeurs actifs')}`}
        </p>
      </div>
    </header>
  );
  const offlineLine = offline && (
    <p className="vh-note small" role="status">Hors connexion : dernières données connues{syncedAt ? ` à ${time(syncedAt)}` : ''}.</p>
  );

  // Mécanicien : pas de montants, l'entretien et les alertes.
  if (mechanic) {
    return (
      <>
        {head}
        {offlineLine}
        <div className="kpis">
          <div className="card kpi"><span className="kpi-label">Véhicules à l’arrêt</span><span className="kpi-value">{stopped}</span></div>
          <div className="card kpi"><span className="kpi-label">Alertes</span><span className="kpi-value">{alerts.length}</span></div>
        </div>
        <AlertsBlock alerts={alerts} incomplete={[]} />
        <Link className="btn" to="/maintenance">Voir les entretiens</Link>
      </>
    );
  }

  return (
    <>
      {head}
      {offlineLine}
      {!moduleOn && (
        <section className="card vh-expired" role="status">
          <strong>Le module VTC n’est plus actif.</strong>
          <span className="small">Vos chauffeurs, contrats et versements restent consultables. Réactivez le module pour enregistrer de nouveaux versements.</span>
          {can() && <Link className="btn btn-sm btn-dark" to="/abonnement#modules">Réactiver le module</Link>}
        </section>
      )}
      <Onboarding />

      {rows.length === 0 ? (
        <section className="card vh-empty">
          <p>Ajoutez votre premier chauffeur pour suivre ses versements.</p>
          {can('direction', 'agent') && <Link className="btn btn-primary" to={data.drivers.length ? '/vtc/contrats?nouveau=1' : '/chauffeurs?nouveau=1'}>{data.drivers.length ? 'Confier un véhicule' : 'Ajouter un chauffeur'}</Link>}
        </section>
      ) : null}
      {rows.length === 0 && <AlertsBlock alerts={alerts} incomplete={[]} />}
      {rows.length > 0 && (
        <>
          {canPay && (
            <button type="button" className="btn btn-primary vh-pay" data-tour="enregistrer-versement" onClick={() => (notYet.length === 1 ? setPaying(notYet[0].c.id) : setPicking(true))}>
              Enregistrer un versement
            </button>
          )}

          <div className="kpis vh-kpis">
            <div className="card kpi">
              <span className="kpi-label">Versé aujourd’hui</span>
              <span className="kpi-value" style={{ color: dueToday > 0 && paidToday >= dueToday ? 'var(--success)' : undefined }}><KpiMoney v={paidToday} /></span>
              <span className="small muted">{dueToday ? `sur ${money(dueToday)} attendus` : 'aucun versement attendu'}</span>
            </div>
            <div className="card kpi">
              <span className="kpi-label">On vous doit</span>
              <span className="kpi-value" style={{ color: owed ? 'var(--danger)' : undefined }}><KpiMoney v={owed} /></span>
              <span className="small muted">{owed ? pluriel(debtors.length, 'chauffeur', 'chauffeurs') : 'tout le monde est à jour'}</span>
            </div>
            <div className="card kpi d-only">
              <span className="kpi-label">Versé ce mois</span>
              <span className="kpi-value"><KpiMoney v={paidMonth} /></span>
            </div>
            <div className="card kpi d-only">
              <span className="kpi-label">Véhicules à l’arrêt</span>
              <span className="kpi-value">{stopped}</span>
              <span className="small muted">sur {data.vehicles.length} véhicules</span>
            </div>
          </div>

          <div className="vh-grid">
            <section className="card vh-main">
              {/* Téléphone : ceux qui n'ont pas encore versé. Ordinateur : tous les chauffeurs (maquette). */}
              <div className="m-only">
                <h2>Pas encore versé</h2>
                {stateLine ?? (
                  <ul className="vh-list">
                    {notYet.map((r) => (
                      <li key={r.c.id}>
                        <Link to={`/vtc/${r.c.id}`} className="grow vh-who">
                          <strong>{r.d?.name ?? '—'}</strong>
                          <span className="small muted">{r.v ? `${r.v.model} ${r.v.plate}` : ''}</span>
                          <span className={`vh-owed${r.b.balance > 0 ? ' due' : ''}`}>{owedText(r.b)}</span>
                        </Link>
                        <div className="row vh-acts">
                          {canPay && <button type="button" className="btn btn-sm btn-dark" onClick={() => setPaying(r.c.id)}>Versement</button>}
                          {relance(r)}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                {paidCount > 0 && (
                  <Link to="/vtc" className="vh-paidrow">
                    <span>{pluriel(paidCount, 'chauffeur a versé', 'chauffeurs ont versé')}</span>
                    <span aria-hidden="true">›</span>
                  </Link>
                )}
              </div>
              <div className="d-only">
                <h2>Mes chauffeurs</h2>
                {stateLine}
                <div className="table-wrap">
                  <table className="data">
                    <thead><tr><th>Chauffeur</th><th>Aujourd’hui</th><th className="right">Doit au total</th><th /></tr></thead>
                    <tbody>
                      {table.slice(0, 8).map((r) => (
                        <tr key={r.c.id}>
                          <td><Link to={`/vtc/${r.c.id}`}><strong>{r.d?.name ?? '—'}</strong></Link><br /><span className="small muted">{r.v ? `${r.v.model} ${r.v.plate}` : ''}</span></td>
                          <td>{dayBadge(r.b)}</td>
                          <td className="right num" style={{ fontWeight: 600 }}>{r.b.balance > 0 ? money(r.b.balance) : '0'}</td>
                          <td className="right">
                            <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
                              {canPay && r.b.todayDue > r.b.paidToday && <button type="button" className="btn btn-sm btn-dark" onClick={() => setPaying(r.c.id)}>Versement</button>}
                              {(r.b.balance > 0 || r.b.todayDue > r.b.paidToday) && relance(r)}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {table.length > 8 && <Link to="/vtc/contrats" className="vh-more">Voir les {table.length} chauffeurs</Link>}
              </div>
            </section>
            <AlertsBlock alerts={alerts} incomplete={incomplete.map((r) => ({ id: r.d!.id, name: r.d!.name }))} />
          </div>
        </>
      )}


      {others.length > 0 && (
        <section className="card vh-others">
          {others.map((o) => (
            <Link key={o.metier} to={o.to} className="vh-other"><strong>{METIER_LABEL[o.metier]}</strong><span className="small muted grow">{o.text}</span><span aria-hidden="true">›</span></Link>
          ))}
        </section>
      )}

      {picking && (
        <PickDriver
          rows={(notYet.length ? notYet : rows).map((r) => ({ id: r.c.id, name: r.d?.name ?? '—', sub: r.v ? `${r.v.model} ${r.v.plate}` : '', owed: Math.max(0, r.b.balance) }))}
          onPick={(id) => { setPicking(false); setPaying(id); }}
          onClose={() => setPicking(false)}
        />
      )}
      {paying && <VtcPaymentForm contractId={paying} onClose={() => setPaying(null)} />}
    </>
  );
}

function AlertsBlock({ alerts, incomplete }: { alerts: Alert[]; incomplete: { id: string; name: string }[] }) {
  if (!alerts.length && !incomplete.length) return null;
  return (
    <section className="card">
      <h2>À traiter</h2>
      <ul className="vh-alerts">
        {alerts.slice(0, 6).map((a) => (
          <li key={a.id} className={`lvl-${a.level}`}><Link to={a.link}>{a.title}</Link>{a.detail && <span className="small muted"> · {a.detail}</span>}</li>
        ))}
        {incomplete.slice(0, 4).map((d) => (
          <li key={d.id} className="lvl-attention"><Link to={`/chauffeurs/${d.id}`}>Dossier incomplet : {d.name}</Link><span className="small muted"> · permis ou pièce d’identité manquant</span></li>
        ))}
      </ul>
    </section>
  );
}

/** Choisir le chauffeur dont on enregistre le versement (2e appui). */
function PickDriver({ rows, onPick, onClose }: { rows: { id: string; name: string; sub: string; owed: number }[]; onPick: (id: string) => void; onClose: () => void }) {
  return (
    <Modal title="Quel chauffeur a versé ?" onClose={onClose}>
      <ul className="vh-pick">
        {rows.map((r) => (
          <li key={r.id}>
            <button type="button" onClick={() => onPick(r.id)}>
              <span className="grow"><strong>{r.name}</strong><br /><span className="small muted">{r.sub}</span></span>
              {r.owed > 0 && <span className="small num">doit {money(r.owed)}</span>}
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

type D = ReturnType<typeof useData>['data'];
function otherLine(m: Metier, data: D, now: Date): { metier: Metier; to: string; text: string } {
  const t = now.getTime();
  if (m === 'location') {
    const cur = data.reservations.filter((r) => r.status === 'en_cours').length;
    const dep = data.reservations.filter((r) => r.status === 'reservee' && new Date(r.start).toDateString() === now.toDateString()).length;
    return { metier: m, to: '/reservations', text: `${pluriel(cur, 'location en cours', 'locations en cours')} · ${pluriel(dep, 'départ', 'départs')} aujourd’hui` };
  }
  const next = data.departures.filter((d) => (d.status === 'ouverte' || d.status === 'confirmee') && Date.parse(d.start) >= t).length;
  return { metier: m, to: '/sorties', text: `${pluriel(next, 'sortie à venir', 'sorties à venir')}` };
}

/** Ce que doit le chauffeur, tel que le calcule vtcBalance (le même montant que sur son contrat). */
function owedText(b: VtcBalance): string {
  if (b.balance > 0) return `Doit ${money(b.balance)}${b.daysBehind > 0 ? ` (${pluriel(b.daysBehind, 'jour')})` : ''}`;
  return `${money(b.todayDue - b.paidToday)} attendus aujourd’hui`;
}

function dayBadge(b: VtcBalance) {
  if (b.todayDue === 0) return <span className="badge badge-muted">Repos</span>;
  if (b.paidToday >= b.todayDue) return <span className="badge badge-success">Versé</span>;
  if (b.daysBehind > 0) return <span className="badge badge-danger">Retard, {pluriel(b.daysBehind, 'jour')}</span>;
  return <span className="badge badge-muted">Attendu</span>;
}
