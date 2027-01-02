import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Empty, ErrorBox, Modal } from '../components/ui';
import { whatsappLink } from '../domain/booking';
import {
  callPriority, FOLLOW_LABEL, hoursSince, sourceLabel, STAGE_LABEL, stageOf, trialDaysLeft, WA_STEP_LABEL, waDue, waMessage, welcomeMessage,
  type FollowStatus, type SignupRow,
} from '../domain/platform';
import { CURRENCIES, toCurrencyCode } from '../domain/currency';
import { BILLING_LABEL, METIER_PAYE_LABEL, METIERS_PAYES, OFFER, offerQuote, type Billing, type CustomTariff, type MetierPaye, type Offre } from '../domain/pricing';
import { addPeriod, SAAS_VAT_RATE, TEAM_EMAIL } from '../domain/saas';
import { csatScore, CSAT_TARGET, npsScore, PMF_LABEL, PMF_TARGET, pmfScore, themeCounts, themesOf, THEME_LABEL, toneOf, type FeedbackRow, type Theme } from '../domain/feedback';
import { useData } from '../state/DataContext';
import { PlatformDashboard } from './PlatformDashboard';

type View = 'appeler' | 'whatsapp' | 'essais' | 'tous';

/** Console de l'équipe Yoon Fleet : qui s'est inscrit, qui appeler, où en est chacun. */
const ACTIVITY_LABEL: Record<string, string> = { location: 'Location', vtc: 'VTC', tourisme: 'Tourisme', interne: 'Flotte d’entreprise' };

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
  const list = all
    .filter((r) => {
      const st = stageOf(r, now);
      if (view === 'appeler') return callPriority(r, now) >= 100;
      if (view === 'essais') return st !== 'payant' && r.status !== 'perdu';
      return true;
    })
    .sort((a, b) => (view === 'appeler' ? callPriority(b, now) - callPriority(a, now) : (b.createdAt ?? '').localeCompare(a.createdAt ?? '')));
  const toCall = all.filter((r) => callPriority(r, now) >= 100).length;
  const waList = all.filter((r) => waDue(r, now) !== null).sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));

  // Le lien ouvre WhatsApp avec le message prêt ; le message est noté comme envoyé.
  async function sendWa(r: SignupRow, step: 0 | 1 | 2) {
    try {
      await store.markWhatsapp(r.orgId, step);
      setRows((cur) => (cur ?? []).map((x) => (x.orgId === r.orgId ? { ...x, waSteps: [...(x.waSteps ?? []), step] } : x)));
      toast(`${WA_STEP_LABEL[step]} notée pour ${r.name}.`);
    } catch (e) {
      setError((e as Error).message);
    }
  }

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

      {rows !== null && <PlatformDashboard rows={all} now={now} />}

      <div className="tabs" role="group" aria-label="Filtre">
        <button type="button" aria-pressed={view === 'appeler'} onClick={() => setView('appeler')}>À appeler maintenant ({toCall})</button>
        <button type="button" aria-pressed={view === 'whatsapp'} onClick={() => setView('whatsapp')}>À relancer sur WhatsApp ({waList.length})</button>
        <button type="button" aria-pressed={view === 'essais'} onClick={() => setView('essais')}>Essais en cours</button>
        <button type="button" aria-pressed={view === 'tous'} onClick={() => setView('tous')}>Toutes les inscriptions</button>
      </div>

      <ErrorBox error={error} />
      {view === 'whatsapp' ? (
        <section className="card" aria-label="À relancer sur WhatsApp">
          <p className="small muted" style={{ marginTop: 0 }}>
            Bienvenue le jour de l’inscription, relance à J+2 sans véhicule, relance à J+7 sans location. Le bouton ouvre votre WhatsApp Business avec le message prêt : relisez, envoyez, c’est noté.
          </p>
          {rows === null ? (
            <div className="page-loading" />
          ) : waList.length === 0 ? (
            <Empty>Personne à relancer aujourd’hui.</Empty>
          ) : (
            <ul className="wa-list">
              {waList.map((r) => {
                const step = waDue(r, now)!;
                const cc = r.country;
                return (
                  <li key={r.orgId} className="wa-item">
                    <div>
                      <strong>{r.name}</strong> · {r.contactName ?? '—'} · <span className="small">{r.contactPhone}</span>
                      <br />
                      <span className="badge">{WA_STEP_LABEL[step]}</span>{' '}
                      <span className="small muted">inscrit {ago(r.createdAt)} · {r.vehicles} véh. · {r.reservations} loc.{r.waOptin === true ? ' · accord WhatsApp donné' : ''}</span>
                      <p className="wa-preview">{waMessage(step, r, agent, now)}</p>
                    </div>
                    <a className="btn btn-primary btn-sm" target="_blank" rel="noreferrer" href={whatsappLink(r.contactPhone!, waMessage(step, r, agent, now), cc)} onClick={() => void sendWa(r, step)}>
                      Envoyer sur WhatsApp
                    </a>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ) : (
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
                  const cc = r.country;
                  return (
                    <tr key={r.orgId}>
                      <td>
                        <strong>{r.name}</strong>
                        <br />
                        <span className="small muted">{r.country} · {CURRENCIES[toCurrencyCode(r.currency)].label} · {sourceLabel(r.signupSource)}{r.activite ? ` · ${ACTIVITY_LABEL[r.activite]}` : ''}</span>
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
                          <button className="btn btn-sm btn-ghost" onClick={() => setActivating(r)} title="Lien de paiement, activation, tarif">Abonnement</button>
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
      )}

      <FeedbackSection rows={feedback} />

      {activating && (
        <BillingDialog
          row={activating}
          team={(staffEmail ?? session?.userEmail ?? '').toLowerCase() === TEAM_EMAIL}
          onClose={() => setActivating(null)}
          onActivated={async () => {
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

type StaffCycle = Exclude<Billing, 'mensuel'>;

/**
 * Abonnement d'un client, côté équipe : lien de paiement (6 ou 12 mois, devis entreprise, pilote),
 * activation après un paiement reçu hors ligne, tarif propre au client (compte équipe seulement).
 * Jamais de durée d'un mois.
 */
function BillingDialog({ row, team, onClose, onActivated }: { row: SignupRow; team: boolean; onClose: () => void; onActivated: () => Promise<void> }) {
  const { store } = useData();
  const [tab, setTab] = useState<'lien' | 'activer' | 'tarif'>('lien');
  const [offre, setOffre] = useState<Offre>(row.activite === 'interne' ? 'entreprise' : 'metiers');
  const [vehicles, setVehicles] = useState(Math.max(row.vehicles, OFFER.minVehicles));
  const [metiers, setMetiers] = useState<MetierPaye[]>(METIERS_PAYES.filter((m) => row.activite === m));
  const [cycle, setCycle] = useState<StaffCycle>('annuel');
  const [deductPilot, setDeductPilot] = useState(false);
  const [until, setUntil] = useState(addPeriod(new Date().toISOString(), 'annuel').slice(0, 10));
  const [note, setNote] = useState('');
  const [link, setLink] = useState<{ url: string; amountTtc: number } | null>(null);
  const [tarif, setTarif] = useState<CustomTariff | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const cur = CURRENCIES[toCurrencyCode(row.currency)];
  const q = offerQuote({ offre, vehicles, metiers, billing: cycle, tariff: tarif });
  const ttc = q.totalHt + Math.round((q.totalHt * SAAS_VAT_RATE) / 100);
  const cycles: StaffCycle[] = offre === 'entreprise' ? ['annuel', 'pilote'] : ['annuel', 'semestriel'];

  useEffect(() => {
    if (team) store.getOrgTarif(row.orgId).then(setTarif).catch(() => setTarif(null));
  }, [store, row.orgId, team]);
  useEffect(() => {
    if (!cycles.includes(cycle)) setCycle('annuel');
    setUntil(addPeriod(new Date().toISOString(), cycles.includes(cycle) ? cycle : 'annuel').slice(0, 10));
  }, [offre, cycle]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (m: MetierPaye) => setMetiers((l) => (l.includes(m) ? l.filter((x) => x !== m) : [...l, m]));
  async function run(fn: () => Promise<void>) {
    setError(null);
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const config = (
    <div className="grid-2">
      <label className="field">
        Offre
        <select value={offre} onChange={(e) => setOffre(e.target.value as Offre)}>
          <option value="metiers">Yoon Fleet (véhicules + métiers)</option>
          <option value="entreprise">Flotte d’entreprise (devis)</option>
        </select>
      </label>
      <label className="field">
        Véhicules
        <input type="number" min={1} max={10000} required value={vehicles} onChange={(e) => setVehicles(Number(e.target.value))} />
      </label>
      {offre === 'metiers' && (
        <fieldset className="metier-pick">
          <legend>Métiers</legend>
          {METIERS_PAYES.map((m) => <label key={m} className="check"><input type="checkbox" checked={metiers.includes(m)} onChange={() => toggle(m)} /> {METIER_PAYE_LABEL[m]}</label>)}
        </fieldset>
      )}
      <label className="field">
        Durée
        <select value={cycle} onChange={(e) => setCycle(e.target.value as StaffCycle)}>
          {cycles.map((c) => <option key={c} value={c}>{c === 'pilote' ? `Pilote de ${OFFER.pilotMonths} mois (${OFFER.pilotVehicles} véhicules)` : BILLING_LABEL[c]}</option>)}
        </select>
      </label>
    </div>
  );

  return (
    <Modal title={`Abonnement : ${row.name}`} onClose={onClose}>
      <div className="tabs" role="group" aria-label="Action">
        <button type="button" aria-pressed={tab === 'lien'} onClick={() => setTab('lien')}>Lien de paiement</button>
        <button type="button" aria-pressed={tab === 'activer'} onClick={() => setTab('activer')}>Paiement reçu</button>
        {team && <button type="button" aria-pressed={tab === 'tarif'} onClick={() => setTab('tarif')}>Tarif du client</button>}
      </div>
      {tab !== 'tarif' && (
        <div className="stack">
          {config}
          <p className="small" style={{ margin: 0 }}>
            {q.billedVehicles} véhicules facturés · {new Intl.NumberFormat('fr-FR').format(q.totalHt)} FCFA HT, soit {new Intl.NumberFormat('fr-FR').format(ttc)} FCFA TTC pour {BILLING_LABEL[cycle]}
            {tarif && ' · tarif du client appliqué'} · mise en service incluse.
          </p>
        </div>
      )}
      {tab === 'lien' && (
        <div className="stack">
          {offre === 'entreprise' && cycle === 'annuel' && (
            <label className="check"><input type="checkbox" checked={deductPilot} onChange={(e) => setDeductPilot(e.target.checked)} /> Déduire le pilote payé (une seule fois)</label>
          )}
          {link ? (
            <>
              <label className="field">Lien à envoyer au client ({new Intl.NumberFormat('fr-FR').format(link.amountTtc)} FCFA TTC)<input readOnly value={link.url} onFocus={(e) => e.currentTarget.select()} /></label>
              <p className="xs muted" style={{ margin: 0 }}>Le compte s’active dès la confirmation du paiement ; la période commence à l’échéance en cours s’il y en a une.</p>
            </>
          ) : (
            <button type="button" className="btn btn-primary" style={{ alignSelf: 'flex-start' }} disabled={busy}
              onClick={() => void run(async () => {
                const r = await store.staffPaymentLink({ orgId: row.orgId, offre, vehicles, metiers: offre === 'entreprise' ? [] : metiers, billing: cycle, deductPilot });
                setLink({ url: r.url, amountTtc: r.amountTtc });
              })}>
              Créer le lien de paiement
            </button>
          )}
        </div>
      )}
      {tab === 'activer' && (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void run(async () => { await store.activateSubscription(row.orgId, { offre, vehicles, metiers: offre === 'entreprise' ? [] : metiers, cycle, until, note: note.trim() || null }); await onActivated(); }); }}>
          <p className="small muted" style={{ margin: 0 }}>À faire seulement après réception du paiement ({cur.label}), hors ligne. Le compte passe aussitôt en payant jusqu’à la date choisie.</p>
          <label className="field">Payé jusqu’au<input type="date" required value={until} onChange={(e) => setUntil(e.target.value)} /></label>
          <label className="field">
            Paiement reçu
            <textarea rows={2} maxLength={1000} required value={note} onChange={(e) => setNote(e.target.value)} placeholder={`Montant en ${cur.label}, moyen (Orange Money, virement), référence`} />
          </label>
          <button className="btn btn-primary" style={{ alignSelf: 'flex-start' }} disabled={busy}>Activer</button>
        </form>
      )}
      {tab === 'tarif' && team && <TariffForm orgId={row.orgId} tarif={tarif} onSaved={setTarif} />}
      <ErrorBox error={error} />
      <div className="modal-foot"><button type="button" className="btn btn-ghost" onClick={onClose}>Fermer</button></div>
    </Modal>
  );
}

/** Tarif propre au client : prix fondateurs accordés à la main, exception SDT. Inscrit au journal de l'équipe. */
function TariffForm({ orgId, tarif, onSaved }: { orgId: string; tarif: CustomTariff | null; onSaved: (t: CustomTariff | null) => void }) {
  const { store, toast } = useData();
  const [vehicle, setVehicle] = useState(tarif?.vehicleMonthHt ? String(tarif.vehicleMonthHt) : '');
  const [vtc, setVtc] = useState(tarif?.metierMonthHt?.vtc ? String(tarif.metierMonthHt.vtc) : '');
  const [tour, setTour] = useState(tarif?.metierMonthHt?.tourisme ? String(tarif.metierMonthHt.tourisme) : '');
  const [included, setIncluded] = useState<MetierPaye[]>(tarif?.included ?? []);
  const [until, setUntil] = useState(tarif?.until?.slice(0, 10) ?? '');
  const [noReminders, setNoReminders] = useState(!!tarif?.noReminders);
  const [note, setNote] = useState(tarif?.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const n = (v: string) => (v.trim() && Number(v) > 0 ? Math.round(Number(v)) : null);

  async function save(clear = false) {
    setError(null);
    const t: CustomTariff | null = clear ? null : {
      vehicleMonthHt: n(vehicle),
      metierMonthHt: { ...(n(vtc) ? { vtc: n(vtc)! } : {}), ...(n(tour) ? { tourisme: n(tour)! } : {}) },
      included, until: until ? `${until}T23:59:00.000Z` : null, noReminders, note: note.trim() || null,
    };
    try {
      await store.setOrgTarif(orgId, t);
      onSaved(t);
      toast(clear ? 'Tarif retiré : grille normale' : 'Tarif du client enregistré');
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <div className="stack">
      <p className="small muted" style={{ margin: 0 }}>Prix HT par mois sur 12 mois ; le 6 mois garde la majoration de {Math.round(OFFER.semestrielMarkup * 100)} %. Vide = prix de la grille.</p>
      <div className="grid-2">
        <label className="field">Véhicule (grille : {OFFER.vehicleMonthHt})<input inputMode="numeric" value={vehicle} onChange={(e) => setVehicle(e.target.value)} /></label>
        <label className="field">Métier VTC (grille : {OFFER.metierMonthHt.vtc})<input inputMode="numeric" value={vtc} onChange={(e) => setVtc(e.target.value)} /></label>
        <label className="field">Excursions (grille : {OFFER.metierMonthHt.tourisme})<input inputMode="numeric" value={tour} onChange={(e) => setTour(e.target.value)} /></label>
        <label className="field">Jusqu’au (vide = sans fin)<input type="date" value={until} onChange={(e) => setUntil(e.target.value)} /></label>
      </div>
      <fieldset className="metier-pick">
        <legend>Métiers inclus sans supplément</legend>
        {METIERS_PAYES.map((m) => (
          <label key={m} className="check"><input type="checkbox" checked={included.includes(m)} onChange={() => setIncluded((l) => (l.includes(m) ? l.filter((x) => x !== m) : [...l, m]))} /> {METIER_PAYE_LABEL[m]}</label>
        ))}
      </fieldset>
      <label className="check"><input type="checkbox" checked={noReminders} onChange={(e) => setNoReminders(e.target.checked)} /> Aucun rappel automatique (l’équipe s’en occupe)</label>
      <label className="field">Note interne (jamais montrée au client)<textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ex. : prix fondateur accordé le …" /></label>
      <ErrorBox error={error} />
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-primary" onClick={() => void save()}>Enregistrer le tarif</button>
        {tarif && <button type="button" className="btn btn-ghost" onClick={() => void save(true)}>Revenir à la grille</button>}
      </div>
    </div>
  );
}

/** Ce que disent les loueurs : adéquation produit-marché, satisfaction, recommandation, thèmes des messages. */
function FeedbackSection({ rows }: { rows: FeedbackRow[] }) {
  const [theme, setTheme] = useState<Theme | null>(null);
  const p = pmfScore(rows);
  const c = csatScore(rows);
  const n = npsScore(rows);
  const themes = themeCounts(rows);
  const max = Math.max(1, ...themes.map((t) => t.count));
  const shown = (theme ? rows.filter((r) => themesOf(r.message).includes(theme)) : rows).slice(0, 100);
  const good = (v: number | null, target: number) => (v !== null && v >= target ? { color: 'var(--success)' } : undefined);
  return (
    <section className="card stack" aria-labelledby="avis-titre">
      <h2 id="avis-titre" style={{ margin: 0 }}>Avis des loueurs</h2>
      <div className="kpis">
        <div className="card kpi">
          <span className="kpi-label">Adéquation produit-marché</span>
          <strong className="kpi-value" style={good(p.pct, PMF_TARGET)}>{p.pct === null ? '—' : `${p.pct} %`}</strong>
          <span className="small muted">« très déçus » sans Yoon Fleet · {p.answered} entreprise(s) · cap des {PMF_TARGET} %</span>
        </div>
        <div className="card kpi">
          <span className="kpi-label">Satisfaction (CSAT)</span>
          <strong className="kpi-value" style={good(c.pct, CSAT_TARGET)}>{c.pct === null ? '—' : `${c.pct} %`}</strong>
          <span className="small muted">notes 4 et 5 sur 5 · {c.answered} entreprise(s) · bon niveau dès {CSAT_TARGET} %</span>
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
        <>
          <div className="stack" style={{ gap: 8 }}>
            <h3 style={{ margin: 0, fontSize: 16 }}>De quoi parlent les messages</h3>
            {themes.length === 0 ? (
              <p className="small muted" style={{ margin: 0 }}>Aucun message écrit pour l’instant, seulement des notes.</p>
            ) : (
              <div className="theme-bars" role="group" aria-label="Filtrer les avis par thème">
                {themes.map((t) => (
                  <button key={t.theme} type="button" className={`theme-bar${theme === t.theme ? ' on' : ''}`} aria-pressed={theme === t.theme} onClick={() => setTheme(theme === t.theme ? null : t.theme)}>
                    <span>{THEME_LABEL[t.theme]}</span>
                    <span className="track" aria-hidden="true"><span className="fill" style={{ display: 'block', width: `${(t.count / max) * 100}%` }} /></span>
                    <span className="num right">{t.count}</span>
                  </button>
                ))}
              </div>
            )}
            <p className="xs muted" style={{ margin: 0 }}>Classement automatique par mots-clés : un message peut toucher plusieurs thèmes. Cliquez sur un thème pour filtrer la liste.</p>
          </div>
          <div className="table-wrap">
            <table className="data">
              <caption className="sr-only">Avis reçus{theme ? `, thème ${THEME_LABEL[theme]}` : ''}</caption>
              <thead><tr><th>Date</th><th>Entreprise</th><th>Sans Yoon Fleet</th><th className="right">Satisf.</th><th className="right">Recom.</th><th>Message</th><th>Tonalité</th></tr></thead>
              <tbody>
                {shown.map((r) => {
                  const tone = toneOf(r);
                  return (
                    <tr key={r.id}>
                      <td className="nowrap">{new Date(r.createdAt).toLocaleDateString('fr-FR')}</td>
                      <td>{r.orgName}<br /><span className="small muted">{r.country}{r.email ? ` · ${r.email}` : ''}</span></td>
                      <td>{r.pmf ? PMF_LABEL[r.pmf] : '—'}</td>
                      <td className="right num">{r.csat ? `${r.csat}/5` : '—'}</td>
                      <td className="right num">{r.nps ?? '—'}</td>
                      <td style={{ minWidth: 220 }}>
                        <div style={{ whiteSpace: 'pre-wrap' }}>{r.message ?? ''}</div>
                        {themesOf(r.message).length > 0 && <div style={{ marginTop: 4 }}>{themesOf(r.message).map((t) => <span key={t} className="tag">{THEME_LABEL[t]}</span>)}</div>}
                      </td>
                      <td className={`tone-${tone}`}>{tone === 'positif' ? 'Positif' : tone === 'negatif' ? 'Négatif' : 'Neutre'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
