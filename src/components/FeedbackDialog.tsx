import { useState, type FormEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { CSAT_LABEL, PMF_LABEL, validateFeedback, type Pmf } from '../domain/feedback';
import { useData } from '../state/DataContext';
import { ErrorBox, Modal } from './ui';

const KEY = (orgId: string) => `yoonfleet-avis-${orgId}`;

/** L'utilisateur a déjà répondu ou fermé l'invitation. */
export function feedbackDone(orgId: string): boolean {
  try {
    return localStorage.getItem(KEY(orgId)) === '1';
  } catch {
    return false;
  }
}

export function markFeedbackDone(orgId: string): void {
  try {
    localStorage.setItem(KEY(orgId), '1');
  } catch {
    /* navigation privée */
  }
}

/** Trois questions courtes : la seule obligatoire est l'une des trois. */
export function FeedbackDialog({ onClose }: { onClose: () => void }) {
  const { store, session, toast } = useData();
  const { pathname } = useLocation();
  const [pmf, setPmf] = useState<Pmf | null>(null);
  const [nps, setNps] = useState<number | null>(null);
  const [csat, setCsat] = useState<number | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const f = { pmf, nps, csat, message: message.trim() || null, page: pathname };
    const err = validateFeedback(f);
    if (err) return setError(err);
    setBusy(true);
    try {
      await store.sendFeedback(f);
      if (session) markFeedbackDone(session.org.id);
      toast('Merci ! Votre avis est arrivé chez l’équipe Yoon Fleet.');
      onClose();
    } catch (err2) {
      setError((err2 as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title="Votre avis sur Yoon Fleet" onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <p className="small muted" style={{ margin: 0 }}>Une minute suffit, toutes les questions sont facultatives. Chaque réponse est lue par l’équipe et décide de ce qu’on améliore.</p>
        <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0, gap: 6 }}>
          <legend className="small" style={{ fontWeight: 600, marginBottom: 6 }}>Êtes-vous satisfait de Yoon Fleet ?</legend>
          <div className="csat-scale" role="radiogroup" aria-label="Satisfaction">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} type="button" role="radio" aria-checked={csat === n} className={csat === n ? 'on' : undefined} onClick={() => setCsat(n)}>
                <strong>{n}</strong>
                <span>{CSAT_LABEL[n]}</span>
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0, gap: 6 }}>
          <legend className="small" style={{ fontWeight: 600, marginBottom: 6 }}>Si demain vous ne pouviez plus utiliser Yoon Fleet, vous seriez…</legend>
          <div className="tabs" role="radiogroup" aria-label="Si vous ne pouviez plus utiliser Yoon Fleet">
            {(Object.keys(PMF_LABEL) as Pmf[]).map((k) => (
              <button key={k} type="button" role="radio" aria-checked={pmf === k} aria-selected={pmf === k} onClick={() => setPmf(k)}>{PMF_LABEL[k]}</button>
            ))}
          </div>
        </fieldset>
        <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0, gap: 6 }}>
          <legend className="small" style={{ fontWeight: 600, marginBottom: 6 }}>Recommanderiez-vous Yoon Fleet à un autre professionnel de la location ? (0 = pas du tout, 10 = certainement)</legend>
          <div className="nps-scale" role="radiogroup" aria-label="Note de recommandation">
            {Array.from({ length: 11 }, (_, i) => (
              <button key={i} type="button" role="radio" aria-checked={nps === i} className={nps === i ? 'on' : undefined} onClick={() => setNps(i)}>{i}</button>
            ))}
          </div>
        </fieldset>
        <label className="field">
          Ce qui vous manque ou vous gêne, une idée d’amélioration
          <textarea rows={4} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Par exemple : il me faudrait…" />
        </label>
        <ErrorBox error={error} />
        <div className="modal-foot">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Plus tard</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Envoi…' : 'Envoyer mon avis'}</button>
        </div>
      </form>
    </Modal>
  );
}
