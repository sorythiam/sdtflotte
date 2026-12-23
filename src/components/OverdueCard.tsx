import { useState } from 'react';
import { Link } from 'react-router-dom';
import { contractSettings } from '../domain/contract';
import { COUNTRY_CALLING_CODE, whatsappLink } from '../domain/booking';
import { dateTime } from '../domain/format';
import {
  addOverdueEntry, lateText, OVERDUE_ACTION_LABEL, OVERDUE_STEPS, overdueMessages, overdueStatus, secondContact, stepDone,
  type OverdueAction,
} from '../domain/nonReturn';
import type { Reservation } from '../domain/types';
import { useData } from '../state/DataContext';
import { ErrorBox, Modal } from './ui';

/** Procédure de non-retour sur la fiche d'une location en retard : étapes, messages, journal des démarches. */
export function OverdueCard({ r }: { r: Reservation }) {
  const { data, now, session, store, refresh, toast, can } = useData();
  const [logging, setLogging] = useState<OverdueAction | null>(null);
  const st = overdueStatus(r, now);
  if (st.stage === 0 || !session) return null;
  const org = session.org;
  const s = contractSettings(org.name, org.contract);
  const c = data.clients.find((x) => x.id === r.clientId);
  const v = data.vehicles.find((x) => x.id === r.vehicleId);
  const sc = secondContact(c);
  const msgs = overdueMessages(r, c, v, s.legalName || org.name, s.phone || null);
  const cc = COUNTRY_CALLING_CODE[org.country] ?? '221';
  const log = r.overdueLog ?? [];
  const canAct = can('direction', 'agent');
  const clientPhone = c?.kind === 'entreprise' ? c.contactPhone || c.phone : c?.phone;
  const tel = (p: string) => `tel:${p.replace(/[^\d+]/g, '')}`;

  return (
    <section className="card overdue-card no-print" aria-labelledby="nonretour">
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <h2 id="nonretour" style={{ margin: 0 }}>Procédure de non-retour</h2>
        <span className="badge badge-danger">{lateText(st.hours)} de retard</span>
      </div>
      <ol className="overdue-steps">
        {OVERDUE_STEPS.map((step) => {
          const reached = st.stage >= step.stage;
          const done = stepDone(step, log);
          return (
            <li key={step.stage} className={`${reached ? 'reached' : ''} ${done ? 'done' : ''}`}>
              <strong>{step.title}</strong>{done ? ' · fait' : reached ? ' · à faire' : ` · à partir de ${step.after} h`}
              {reached && !done && <div className="small">{step.todo}</div>}
              {reached && canAct && (
                <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                  {step.stage === 1 && clientPhone && (
                    <>
                      <a className="btn btn-sm" href={tel(clientPhone)} onClick={() => setLogging('appel_client')}>Appeler le client</a>
                      <a className="btn btn-sm" target="_blank" rel="noreferrer" href={whatsappLink(clientPhone, msgs.courtois, cc)} onClick={() => setLogging('message_client')}>Message courtois</a>
                    </>
                  )}
                  {step.stage === 2 && (
                    <>
                      {clientPhone && <a className="btn btn-sm" target="_blank" rel="noreferrer" href={whatsappLink(clientPhone, msgs.ferme, cc)} onClick={() => setLogging('message_client')}>Message ferme au client</a>}
                      {sc ? (
                        <>
                          <a className="btn btn-sm" href={tel(sc.phone)} onClick={() => setLogging('appel_contact')}>Appeler {sc.name}</a>
                          {msgs.contact && <a className="btn btn-sm" target="_blank" rel="noreferrer" href={whatsappLink(sc.phone, msgs.contact, cc)} onClick={() => setLogging('message_contact')}>Message à {sc.name}</a>}
                        </>
                      ) : <span className="small muted">Aucun second contact sur la fiche du client.</span>}
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => setLogging('deplacement')}>Noter une recherche</button>
                    </>
                  )}
                  {step.stage === 3 && (
                    <>
                      <Link className="btn btn-sm btn-primary" to={`/reservations/${r.id}/plainte`}>Dossier de plainte</Link>
                      <button type="button" className="btn btn-sm" onClick={() => setLogging('assureur')}>Assureur prévenu</button>
                      <button type="button" className="btn btn-sm" onClick={() => setLogging('plainte')}>Plainte déposée</button>
                    </>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {sc && <p className="small muted" style={{ margin: 0 }}>Second contact : {sc.name}{sc.relation ? ` (${sc.relation})` : ''}, {sc.phone}</p>}

      <div>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h3 style={{ margin: 0 }}>Démarches notées</h3>
          {canAct && <button type="button" className="btn btn-sm btn-ghost" onClick={() => setLogging('note')}>Ajouter une note</button>}
        </div>
        {log.length === 0 ? <p className="small muted">Aucune démarche notée. Chaque appel ou message noté ici est repris, daté, dans le dossier de plainte.</p> : (
          <ul className="overdue-log">
            {[...log].reverse().map((e, i) => (
              <li key={i}><span className="small muted">{dateTime(e.at)}</span> <strong>{OVERDUE_ACTION_LABEL[e.action]}</strong>{e.reached === true ? ' · a répondu' : e.reached === false ? ' · sans réponse' : ''}{e.note ? ` · ${e.note}` : ''}{e.by ? <span className="small muted"> · {e.by}</span> : null}</li>
            ))}
          </ul>
        )}
      </div>

      {logging && (
        <LogDialog action={logging} onClose={() => setLogging(null)} onSave={async (reached, note) => {
          const next = addOverdueEntry(log, { at: new Date().toISOString(), action: logging, note, by: session.userEmail ?? null, reached });
          await store.update('reservations', r.id, { overdueLog: next });
          await refresh();
          toast('Démarche notée');
          setLogging(null);
        }} />
      )}
    </section>
  );
}

function LogDialog({ action, onClose, onSave }: { action: OverdueAction; onClose: () => void; onSave: (reached: boolean | null, note: string) => Promise<void> }) {
  const [reached, setReached] = useState<boolean | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const asks = action === 'appel_client' || action === 'appel_contact' || action === 'message_client' || action === 'message_contact';
  return (
    <Modal title={`Noter : ${OVERDUE_ACTION_LABEL[action].toLowerCase()}`} onClose={onClose}>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try { await onSave(reached, note); } catch (err) { setError((err as Error).message); setBusy(false); }
      }}>
        {asks && (
          <div className="row" role="group" aria-label="Réponse">
            <label className="check"><input type="radio" name="reached" checked={reached === true} onChange={() => setReached(true)} />A répondu</label>
            <label className="check"><input type="radio" name="reached" checked={reached === false} onChange={() => setReached(false)} />Sans réponse</label>
          </div>
        )}
        <label className="field">Ce qui a été dit ou fait (facultatif)
          <textarea rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder={action === 'plainte' ? 'Commissariat, numéro du récépissé' : action === 'assureur' ? 'Nom de l’assureur, numéro de déclaration' : 'Ex. : promet de ramener le véhicule à 18 h'} />
        </label>
        <ErrorBox error={error} />
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>Plus tard</button>
          <button className="btn btn-primary" disabled={busy}>Noter</button>
        </div>
      </form>
    </Modal>
  );
}
