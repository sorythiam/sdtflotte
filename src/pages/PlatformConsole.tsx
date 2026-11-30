import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Empty, ErrorBox, Modal } from '../components/ui';
import { COUNTRY_CALLING_CODE, whatsappLink } from '../domain/booking';
import {
  callPriority, FOLLOW_LABEL, funnel, hoursSince, pct, sourceLabel, STAGE_LABEL, stageOf, trialDaysLeft, welcomeMessage,
  type FollowStatus, type SignupRow,
} from '../domain/platform';
import { CURRENCIES, toCurrencyCode } from '../domain/currency';
import { PLAN_INFO } from '../domain/pricing';
import { npsScore, PMF_LABEL, PMF_TARGET, pmfScore, type FeedbackRow } from '../domain/feedback';
import { useData } from '../state/DataContext';

type View = 'appeler' | 'essais' | 'tous';

/** Console de l'équipe Yoon Fleet : qui s'est inscrit, qui appeler, où en est chacun. */
export function PlatformConsole() {
  const { store, session, staffEmail, now, toast } = useData();
  const [staff, setStaff] = useState<boolean | null>(null);
  const [rows, setRows] = useState<SignupRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>('appeler');
  const [editing, setEditing] = useState<SignupRow | null>(null);
  const [activating, setActivating] = useState<SignupRow | null>(null);
  const [feedback, setFeedback] = useState<FeedbackRow[]>([]);

  const load = useCallback(async () => {
    try {
      setRows(await store.listSignups());
      setFeedback(await store.listFeedback().catch(() => []));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [store]);

  useEffect(() => {
    store.isPlatformStaff().then((ok) => {
      setStaff(ok);
      if (ok) void load();
    });
  }, [store, load]);

  const agent = useMemo(() => {
    const n = (session?.userEmail ?? staffEmail ?? '').split('@')[0].split(/[._-]/)[0];
    return n ? n.charAt(0).toUpperCase() + n.slice(1) : 'l’équipe';
  }, [session, staffEmail]);

  if (staff === null) return <div className="page-loading" />;
  if (!staff) {
    return (
      <section className="card">
        <h1>Console Yoon Fleet</h1>
        <p style={{ margin: 0 }}>Cette page est réservée à l’équipe Yoon Fleet.</p>
      </section>
    );
  }

  const all = rows ?? [];
  const f = funnel(all, now, 30);
  const list = all
    .filter((r) => {
      const st = stageOf(r, now);
      if (view === 'appeler') return callPriority(r, now) >= 100;
      if (view === 'essais') return st !== 'payant' && r.status !== 'perdu';
      return true;
    })
    .sort((a, b) => (view === 'appeler' ? callPriority(b, now) - callPriority(a, now) : (b.createdAt ?? '').localeCompare(a.createdAt ?? '')));
  const toCall = all.filter((r) => callPriority(r, now) >= 100).length;

  const ago = (iso: string | null) => {
    const h = hoursSince(iso, now);
    if (h === null) return '—';
    if (h < 1) return 'à l’instant';
    if (h < 24) return `il y a ${h} h`;
    const d = Math.floor(h / 24);
    return `il y a ${d} j`;
  };

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Inscriptions et essais</h1>
          <p className="muted small">Chaque nouveau loueur est appelé dans l’heure : on saisit ses véhicules et on fait sa première réservation ensemble.</p>
        </div>
        <button className="btn" onClick={() => void load()}>Actualiser</button>
      </header>

      <section className="kpis" aria-label="Entonnoir des 30 derniers jours">
        <div className="card kpi"><span className="kpi-label">Inscriptions · 30 j</span><strong className="kpi-value">{f.signups}</strong></div>
        <div className="card kpi"><span className="kpi-label">Accompagnés</span><strong className="kpi-value">{pct(f.called, f.signups)} %</strong><span className="small muted">{f.called} sur {f.signups}</span></div>
        <div className="card kpi"><span className="kpi-label">Première location</span><strong className="kpi-value">{pct(f.firstRental, f.signups)} %</strong><span className="small muted">{f.firstRental} loueur(s) · objectif 60 %</span></div>
        <div className="card kpi"><span className="kpi-label">Devenus payants</span><strong className="kpi-value">{pct(f.paying, f.signups)} %</strong><span className="small muted">{f.paying} loueur(s) · objectif 20 %</span></div>
      </section>

      <div className="tabs" role="group" aria-label="Filtre">
        <button type="button" aria-selected={view === 'appeler'} onClick={() => setView('appeler')}>À appeler maintenant ({toCall})</button>
        <button type="button" aria-selected={view === 'essais'} onClick={() => setView('essais')}>Essais en cours</button>
        <button type="button" aria-selected={view === 'tous'} onClick={() => setView('tous')}>Toutes les inscriptions</button>
      </div>

      <ErrorBox error={error} />
      <section className="card">
        {rows === null ? (
          <div className="page-loading" />
        ) : list.length === 0 ? (
          <Empty>{view === 'appeler' ? 'Personne à appeler pour l’instant.' : 'Aucune inscription.'}</Empty>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr><th>Entreprise</th><th>Gérant</th><th>Inscrit</th><th>Avancement</th><th>Essai</th><th>Suivi</th><th /></tr>
              </thead>
              <tbody>
                {list.map((r) => {
                  const st = stageOf(r, now);
                  const left = trialDaysLeft(r, now);
                  const cc = COUNTRY_CALLING_CODE[r.country] ?? '221';
                  return (
                    <tr key={r.orgId}>
                      <td>
                        <strong>{r.name}</strong>
                        <br />
                        <span className="small muted">{r.country} · {CURRENCIES[toCurrencyCode(r.currency)].label} · {sourceLabel(r.signupSource)}</span>
                      </td>
                      <td>
                        {r.contactName ?? '—'}
                        <br />
                        {r.contactPhone ? (
                          <span className="small">
                            <a href={`tel:${r.contactPhone.replace(/[^\d+]/g, '')}`}>{r.contactPhone}</a>
                            {' · '}
                            <a target="_blank" rel="noreferrer" href={whatsappLink(r.contactPhone, welcomeMessage(r, agent), cc)}>WhatsApp</a>
                          </span>
                        ) : (
                          <span className="small muted">{r.adminEmail ?? 'pas de numéro'}</span>
                        )}
                      </td>
                      <td className="nowrap">{ago(r.createdAt)}</td>
                      <td>
                        <span className={`badge${st === 'payant' ? ' badge-success' : st === 'inscrit' ? ' badge-muted' : ''}`}>{STAGE_LABEL[st]}</span>
                        <br />
                        <span className="small muted">{r.vehicles} véh. · {r.reservations} loc.</span>
                      </td>
                      <td className="nowrap">
                        {st === 'payant' ? <span className="small muted">{r.plan}</span> : left === null ? '—' : left < 0 ? <span style={{ color: 'var(--danger)', fontWeight: 600 }}>terminé</span> : `${left} j`}
                      </td>
                      <td>
                        <strong className="small">{FOLLOW_LABEL[r.status]}</strong>
                        {r.nextCall && (r.status === 'rappeler' || r.status === 'injoignable') && <span className="small muted"> · le {new Date(r.nextCall).toLocaleDateString('fr-FR')}</span>}
                        {r.note && <><br /><span className="small muted">{r.note}</span></>}
                      </td>
                      <td>
                        <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                          <button className="btn btn-sm" onClick={() => setEditing(r)}>Noter l’appel</button>
                          <button className="btn btn-sm btn-ghost" onClick={() => setActivating(r)} title="Abonnement payé au conseiller">Activer</button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <FeedbackSection rows={feedback} />

      {activating && (
        <ActivateDialog
          row={activating}
          onClose={() => setActivating(null)}
          onSave={async (a) => {
            await store.activateSubscription(activating.orgId, a);
            setActivating(null);
            toast('Abonnement activé');
            await load();
          }}
        />
      )}

      {editing && (
        <FollowDialog
          row={editing}
          onClose={() => setEditing(null)}
          onSave={async (status, note, nextCall) => {
            await store.setFollowup(editing.orgId, status, note, nextCall);
            setEditing(null);
            toast('Suivi enregistré');
            await load();
          }}
        />
      )}
    </>
  );
}

function FollowDialog({ row, onClose, onSave }: { row: SignupRow; onClose: () => void; onSave: (s: FollowStatus, note: string | null, next: string | null) => Promise<void> }) {
  const [status, setStatus] = useState<FollowStatus>(row.status === 'a_appeler' ? 'onboarde' : row.status);
  const [note, setNote] = useState(row.note ?? '');
  const [next, setNext] = useState(row.nextCall ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const needsDate = status === 'rappeler' || status === 'injoignable';

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await onSave(status, note.trim() || null, needsDate && next ? next : null);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title={`Appel : ${row.name}`} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <label className="field">
          Résultat
          <select value={status} onChange={(e) => setStatus(e.target.value as FollowStatus)}>
            {(Object.keys(FOLLOW_LABEL) as FollowStatus[]).map((k) => <option key={k} value={k}>{FOLLOW_LABEL[k]}</option>)}
          </select>
        </label>
        {needsDate && (
          <label className="field">
            Rappeler le
            <input type="date" value={next} onChange={(e) => setNext(e.target.value)} />
          </label>
        )}
        <label className="field">
          Note
          <textarea rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Taille de la flotte, besoins, objections, prochaine étape…" />
        </label>
        <ErrorBox error={error} />
        <div className="modal-foot">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" disabled={busy}>Enregistrer</button>
        </div>
      </form>
    </Modal>
  );
}

/** Abonnement réglé au conseiller (Guinée, Mauritanie, ou paiement en ligne indisponible). */
function ActivateDialog({ row, onClose, onSave }: {
  row: SignupRow; onClose: () => void;
  onSave: (a: { plan: string; vehicles: number; cycle: 'annuel' | 'mensuel'; until: string; note: string | null }) => Promise<void>;
}) {
  const inOne = (cycle: 'annuel' | 'mensuel') => {
    const d = new Date();
    if (cycle === 'annuel') d.setFullYear(d.getFullYear() + 1);
    else d.setMonth(d.getMonth() + 1);
    return d.toISOString().slice(0, 10);
  };
  const [plan, setPlan] = useState(row.plan in PLAN_INFO ? row.plan : 'essentiel');
  const [vehicles, setVehicles] = useState(Math.max(row.vehicles, PLAN_INFO[(row.plan in PLAN_INFO ? row.plan : 'essentiel') as keyof typeof PLAN_INFO].minVehicles));
  const [cycle, setCycle] = useState<'annuel' | 'mensuel'>('annuel');
  const [until, setUntil] = useState(inOne('annuel'));
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const cur = CURRENCIES[toCurrencyCode(row.currency)];

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await onSave({ plan, vehicles, cycle, until, note: note.trim() || null });
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title={`Activer l’abonnement : ${row.name}`} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <p className="small muted" style={{ margin: 0 }}>
          À faire seulement après réception du paiement ({cur.label}). Le compte passe aussitôt en formule payante jusqu’à la date choisie.
        </p>
        <div className="grid-2">
          <label className="field">
            Formule
            <select value={plan} onChange={(e) => setPlan(e.target.value)}>
              {Object.entries(PLAN_INFO).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          </label>
          <label className="field">
            Véhicules
            <input type="number" min={1} max={10000} required value={vehicles} onChange={(e) => setVehicles(Number(e.target.value))} />
          </label>
          <label className="field">
            Périodicité
            <select value={cycle} onChange={(e) => { const c = e.target.value as 'annuel' | 'mensuel'; setCycle(c); setUntil(inOne(c)); }}>
              <option value="annuel">Annuel</option>
              <option value="mensuel">Mensuel</option>
            </select>
          </label>
          <label className="field">
            Payé jusqu’au
            <input type="date" required value={until} onChange={(e) => setUntil(e.target.value)} />
          </label>
        </div>
        <label className="field">
          Paiement reçu
          <textarea rows={2} maxLength={1000} required value={note} onChange={(e) => setNote(e.target.value)} placeholder={`Montant en ${cur.label}, moyen (Orange Money, virement), référence`} />
        </label>
        <ErrorBox error={error} />
        <div className="modal-foot">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" disabled={busy}>Activer</button>
        </div>
      </form>
    </Modal>
  );
}

/** Ce que disent les loueurs : adéquation produit-marché, recommandation, suggestions. */
function FeedbackSection({ rows }: { rows: FeedbackRow[] }) {
  const p = pmfScore(rows);
  const n = npsScore(rows);
  return (
    <section className="card" aria-labelledby="avis-titre">
      <h2 id="avis-titre">Avis des loueurs</h2>
      <div className="kpis">
        <div className="card kpi">
          <span className="kpi-label">« Très déçus » sans Yoon Fleet</span>
          <strong className="kpi-value" style={{ color: p.pct !== null && p.pct >= PMF_TARGET ? 'var(--success)' : undefined }}>{p.pct === null ? '—' : `${p.pct} %`}</strong>
          <span className="small muted">{p.answered} entreprise(s) · cap des {PMF_TARGET} % = produit adopté</span>
        </div>
        <div className="card kpi">
          <span className="kpi-label">Recommandation (NPS)</span>
          <strong className="kpi-value">{n.score === null ? '—' : n.score > 0 ? `+${n.score}` : n.score}</strong>
          <span className="small muted">{n.answered} entreprise(s) · de −100 à +100</span>
        </div>
      </div>
      {rows.length === 0 ? (
        <Empty>Aucun avis pour l’instant. L’invitation apparaît aux loueurs après 10 jours d’utilisation.</Empty>
      ) : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Date</th><th>Entreprise</th><th>Sans Yoon Fleet</th><th className="right">Note</th><th>Suggestion</th></tr></thead>
            <tbody>
              {rows.slice(0, 100).map((r) => (
                <tr key={r.id}>
                  <td className="nowrap">{new Date(r.createdAt).toLocaleDateString('fr-FR')}</td>
                  <td>{r.orgName}<br /><span className="small muted">{r.country}{r.email ? ` · ${r.email}` : ''}</span></td>
                  <td>{r.pmf ? PMF_LABEL[r.pmf] : '—'}</td>
                  <td className="right num">{r.nps ?? '—'}</td>
                  <td style={{ whiteSpace: 'pre-wrap' }}>{r.message ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
