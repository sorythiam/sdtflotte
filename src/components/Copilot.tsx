import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { DOC_LABEL, type AiAction, type AiImage, type AiResult, type DocKey, type PayMethod } from '../domain/ai';
import { EXPENSE_KINDS } from '../domain/expenses';
import { applyAction, missingFor } from '../data/aiApply';
import { useData } from '../state/DataContext';
import { shrinkPhoto } from './photos';
import { ErrorBox, Modal } from './ui';

const METHODS: [PayMethod, string][] = [['especes', 'Espèces'], ['wave', 'Wave'], ['orange_money', 'Orange Money'], ['free_money', 'Free Money'], ['carte', 'Carte'], ['virement', 'Virement'], ['cheque', 'Chèque']];
const TYPE_LABEL: Record<AiAction['type'], string> = {
  versement_vtc: 'Versement VTC', depense: 'Dépense', kilometrage: 'Kilométrage', echeance: 'Échéance', permis: 'Permis', reservation: 'Réservation', question: 'Question',
};
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

type Status = 'todo' | 'done' | 'ignored';
interface Item { a: AiAction; status: Status; edited: boolean; error: string | null; msg: string | null }

/** Lecture d'un fichier en base64 (photo réduite au préalable, ou PDF). */
export async function toAiImage(file: File): Promise<AiImage> {
  const isPdf = file.type === 'application/pdf';
  if (isPdf && file.size > 3_000_000) throw new Error('PDF trop lourd (3 Mo maximum).');
  const blob = isPdf ? file : await shrinkPhoto(file, 1600, 0.82);
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return { mediaType: isPdf ? 'application/pdf' : 'image/jpeg', data: btoa(bin) };
}

type SpeechCtor = new () => { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null; onend: (() => void) | null; onerror: (() => void) | null };
const Speech = (): SpeechCtor | null => {
  const w = window as unknown as { SpeechRecognition?: SpeechCtor; webkitSpeechRecognition?: SpeechCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

/** Pages où le copilote gênerait : états des lieux et pages à imprimer. */
const HIDDEN_ON = /\/(depart|retour|contrat|preuve|plainte)\/?$|^\/factures\/[^/]+\/?$/;

/**
 * Copilote : bouton flottant sur ordinateur et tablette, icône dans la barre du haut sur téléphone
 * (`variant="top"`), pour ne jamais recouvrir les boutons de la page.
 */
export function Copilot({ variant = 'fab' }: { variant?: 'fab' | 'top' }) {
  const { session, aiReady } = useData();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  if (!session || session.role === 'employe' || !aiReady || HIDDEN_ON.test(pathname)) return null;
  return (
    <>
      {variant === 'top' ? (
        <button className="copilot-top no-print" data-tour="copilote" onClick={() => setOpen(true)} aria-label="Copilote">
          <span aria-hidden="true">✦</span>
        </button>
      ) : (
        <button className="copilot-fab no-print" data-tour="copilote" onClick={() => setOpen(true)} aria-label="Copilote : enregistrer par message, vocal ou photo">
          <span aria-hidden="true">✦</span> Copilote
        </button>
      )}
      {open && <CopilotDialog onClose={() => setOpen(false)} />}
    </>
  );
}

export function CopilotDialog({ onClose }: { onClose: () => void }) {
  const { data, store, refresh, toast, now, session } = useData();
  const go = useNavigate();
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState<{ name: string; img: AiImage } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AiResult | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [logId, setLogId] = useState<string | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [listening, setListening] = useState(false);
  const rec = useRef<InstanceType<SpeechCtor> | null>(null);
  const reported = useRef(false);
  const canSpeak = !!Speech();

  // Résultat noté une fois, à la fermeture ou quand tout est traité.
  const report = (list: Item[]) => {
    if (reported.current || !logId || list.length === 0) return;
    const pending = list.filter((x) => x.status === 'todo').length;
    if (pending) return;
    reported.current = true;
    const done = list.filter((x) => x.status === 'done');
    const outcome = done.length === 0 ? 'ignore' : done.some((x) => x.edited) ? 'corrige' : done.length < list.length ? 'partiel' : 'accepte';
    void store.aiOutcome(logId, outcome, done.length).catch(() => undefined);
  };
  useEffect(() => () => rec.current?.stop(), []);
  useEffect(() => { report(items); }); // eslint-disable-line react-hooks/exhaustive-deps

  function close() {
    if (logId && !reported.current && items.length) {
      reported.current = true;
      const done = items.filter((x) => x.status === 'done');
      void store.aiOutcome(logId, done.length ? (done.some((x) => x.edited) ? 'corrige' : 'partiel') : 'ignore', done.length).catch(() => undefined);
    }
    onClose();
  }

  function dictate() {
    const S = Speech();
    if (!S) return;
    if (listening) { rec.current?.stop(); return; }
    const r = new S();
    r.lang = 'fr-FR';
    r.interimResults = false;
    r.continuous = false;
    r.onresult = (e) => {
      const said = Array.from(e.results).map((x) => x[0].transcript).join(' ').trim();
      if (said) setText((t) => (t ? `${t}\n${said}` : said));
    };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    rec.current = r;
    setListening(true);
    r.start();
  }

  async function onPhoto(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setError(null);
    try {
      setPhoto({ name: f.name, img: await toAiImage(f) });
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function ask() {
    setError(null);
    if (!text.trim() && !photo) return setError('Écrivez, dictez ou ajoutez une photo.');
    setBusy(true);
    try {
      const res = await store.aiAssist({ mode: photo ? 'photo' : 'saisie', text: text.trim() || undefined, images: photo ? [photo.img] : undefined, today: ymd(now) });
      if (res.error || !res.result) throw new Error(res.error ?? 'Pas de réponse.');
      setResult(res.result);
      setItems(res.result.actions.map((a) => ({ a, status: a.type === 'question' ? 'ignored' : 'todo', edited: false, error: null, msg: null })));
      setLogId(res.logId);
      setRemaining(res.remaining ?? null);
      reported.current = false;
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function edit(i: number, patch: Partial<AiAction>) {
    setItems((list) => list.map((x, k) => (k === i ? { ...x, a: { ...x.a, ...patch }, edited: true, error: null } : x)));
  }

  async function confirm(i: number, it: Item = items[i]) {
    try {
      const r = await applyAction(store, data, it.a, session?.userEmail ?? null);
      setItems((list) => list.map((x, k) => (k === i ? { ...x, status: 'done' as const, msg: r.message, error: null } : x)));
      if (r.open) { close(); go(r.open); return; }
      await refresh();
      toast(r.message);
    } catch (err) {
      setItems((list) => list.map((x, k) => (k === i ? { ...x, error: (err as Error).message } : x)));
    }
  }

  async function confirmAll() {
    const snapshot = items;
    for (let i = 0; i < snapshot.length; i++) if (snapshot[i].status === 'todo' && !missingFor(snapshot[i].a) && snapshot[i].a.type !== 'reservation') await confirm(i, snapshot[i]);
  }

  function ignore(i: number) {
    setItems((list) => list.map((x, k) => (k === i ? { ...x, status: 'ignored' as const } : x)));
  }

  function again() {
    setResult(null);
    setItems([]);
    setLogId(null);
    setText('');
    setPhoto(null);
  }

  const todo = items.filter((x) => x.status === 'todo');
  const ready = todo.filter((x) => !missingFor(x.a) && x.a.type !== 'reservation').length;

  return (
    <Modal title="Copilote" onClose={close}>
      <div className="stack">
        {!result ? (
          <>
            <p className="small muted" style={{ margin: 0 }}>
              Écrivez ou dictez comme à un collègue : « Modou a versé 15 000 par Wave », « Plein de 40 litres pour la Celerio à 31 000 », « Le client Diop prend le Prado du 3 au 7 ». Ou envoyez la photo d’un ticket, d’un compteur, d’une assurance, d’une visite technique ou d’un permis. Rien n’est enregistré sans votre confirmation.
            </p>
            <label className="field">Message
              <textarea rows={4} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Ce qu’il faut enregistrer…" autoFocus />
            </label>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              {canSpeak && (
                <button type="button" className={`btn${listening ? ' btn-dark' : ''}`} onClick={dictate} aria-pressed={listening}>
                  {listening ? 'J’écoute… (toucher pour arrêter)' : '🎙 Dicter'}
                </button>
              )}
              <label className="btn">
                📷 {photo ? 'Changer la photo' : 'Photo ou PDF'}
                <input type="file" accept="image/*,application/pdf" className="sr-only" onChange={(e) => void onPhoto(e)} />
              </label>
              {photo && <span className="small muted">{photo.name} <button type="button" className="btn btn-sm btn-ghost" onClick={() => setPhoto(null)}>Retirer</button></span>}
            </div>
            {!canSpeak && <span className="hint">Astuce : sur téléphone, le micro du clavier permet aussi de dicter.</span>}
            <span className="hint">Votre message ou votre photo est lu par Claude, l’IA d’Anthropic, avec la liste de vos véhicules, chauffeurs et clients pour les reconnaître. Ces données ne servent pas à entraîner l’IA.</span>
            <ErrorBox error={error} />
            <div className="modal-foot">
              <button type="button" className="btn btn-ghost" onClick={close}>Fermer</button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void ask()}>{busy ? 'Le copilote lit…' : 'Préparer'}</button>
            </div>
          </>
        ) : (
          <>
            <p style={{ margin: 0 }}><strong>{result.summary}</strong></p>
            {items.length === 0 && <p className="small muted">Rien à enregistrer.</p>}
            <ul className="cp-list">
              {items.map((it, i) => (
                <li key={i} className={`cp-card cp-${it.status}`}>
                  <div className="cp-head">
                    <span className="badge badge-info">{TYPE_LABEL[it.a.type]}</span>
                    {it.a.type !== 'question' && it.status === 'todo' && it.a.confidence !== 'haute' && <span className="small" style={{ color: 'var(--ocre-text)' }}>À vérifier</span>}
                    {it.status === 'done' && <span className="small" style={{ color: 'var(--success)' }}>✓ {it.msg}</span>}
                    {it.status === 'ignored' && it.a.type !== 'question' && <span className="small muted">Ignoré</span>}
                  </div>
                  {it.a.type === 'question' ? (
                    <p className="small" style={{ margin: 0 }}>{it.a.question}</p>
                  ) : it.status === 'todo' ? (
                    <ActionEditor a={it.a} onChange={(p) => edit(i, p)} />
                  ) : null}
                  {it.a.note && it.status === 'todo' && <p className="small muted" style={{ margin: 0 }}>{it.a.note}</p>}
                  {it.error && <p className="small" style={{ color: 'var(--danger)', margin: 0 }}>{it.error}</p>}
                  {it.status === 'todo' && (
                    <div className="row">
                      <button type="button" className="btn btn-sm btn-primary" onClick={() => void confirm(i)}>{it.a.type === 'reservation' ? 'Ouvrir le formulaire' : 'Confirmer'}</button>
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => ignore(i)}>Ignorer</button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {remaining !== null && remaining <= 20 && <span className="hint">Encore {remaining} demande(s) au copilote ce mois-ci.</span>}
            <div className="modal-foot">
              <button type="button" className="btn btn-ghost" onClick={again}>Nouvelle demande</button>
              {ready > 1 && <button type="button" className="btn btn-primary" onClick={() => void confirmAll()}>Tout confirmer ({ready})</button>}
              {todo.length === 0 && <button type="button" className="btn btn-primary" onClick={close}>Terminer</button>}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

function ActionEditor({ a, onChange }: { a: AiAction; onChange: (p: Partial<AiAction>) => void }) {
  const { data } = useData();
  const vehicles = data.vehicles.filter((v) => !v.outOfService);
  const vehicleSel = (
    <label className="field">Véhicule
      <select value={a.vehicleId ?? ''} onChange={(e) => onChange({ vehicleId: e.target.value || null })}>
        <option value="">Choisir</option>
        {vehicles.map((v) => <option key={v.id} value={v.id}>{v.brand} {v.model} · {v.plate}</option>)}
      </select>
    </label>
  );
  const amount = (
    <label className="field">Montant<input type="number" min={1} value={a.amount ?? ''} onChange={(e) => onChange({ amount: Number(e.target.value) || null })} /></label>
  );
  const date = (
    <label className="field">Date<input type="date" value={a.date ?? ''} onChange={(e) => onChange({ date: e.target.value || null })} /></label>
  );
  switch (a.type) {
    case 'versement_vtc': {
      const active = data.vtc_contracts.filter((c) => c.status === 'actif' || c.status === 'suspendu');
      return (
        <div className="grid-2">
          <label className="field">Chauffeur
            <select value={a.contractId ?? ''} onChange={(e) => onChange({ contractId: e.target.value || null })}>
              <option value="">Choisir</option>
              {active.map((c) => <option key={c.id} value={c.id}>{data.drivers.find((d) => d.id === c.driverId)?.name ?? c.number} · {c.number}</option>)}
            </select>
          </label>
          {amount}
          <label className="field">Moyen
            <select value={a.method ?? 'especes'} onChange={(e) => onChange({ method: e.target.value as PayMethod })}>
              {METHODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          {date}
        </div>
      );
    }
    case 'depense':
      return (
        <div className="grid-2">
          {vehicleSel}
          <label className="field">Nature
            <select value={a.expenseKind ?? 'autre'} onChange={(e) => onChange({ expenseKind: e.target.value })}>
              {EXPENSE_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          {amount}
          {date}
          {a.expenseKind === 'carburant' && <label className="field">Litres<input type="number" min={0} step="0.01" value={a.liters ?? ''} onChange={(e) => onChange({ liters: Number(e.target.value) || null })} /></label>}
          <label className="field">Compteur (km)<input type="number" min={0} value={a.mileage ?? ''} onChange={(e) => onChange({ mileage: Number(e.target.value) || null })} /></label>
          {a.label && <span className="small muted" style={{ gridColumn: '1 / -1' }}>{a.label}</span>}
        </div>
      );
    case 'kilometrage':
      return (
        <div className="grid-2">
          {vehicleSel}
          <label className="field">Compteur (km)<input type="number" min={0} value={a.mileage ?? ''} onChange={(e) => onChange({ mileage: Number(e.target.value) || null })} /></label>
        </div>
      );
    case 'echeance':
      return (
        <div className="grid-2">
          {vehicleSel}
          <label className="field">Document
            <select value={a.document ?? 'assurance'} onChange={(e) => onChange({ document: e.target.value as DocKey })}>
              {(Object.keys(DOC_LABEL) as DocKey[]).map((k) => <option key={k} value={k}>{DOC_LABEL[k]}</option>)}
            </select>
          </label>
          <label className="field">Valable jusqu’au<input type="date" value={a.expiry ?? ''} onChange={(e) => onChange({ expiry: e.target.value || null })} /></label>
        </div>
      );
    case 'permis':
      return (
        <div className="grid-2">
          <label className="field">Chauffeur
            <select value={a.driverId ?? ''} onChange={(e) => onChange({ driverId: e.target.value || null, clientId: e.target.value ? null : a.clientId })}>
              <option value="">{a.clientId ? 'Client choisi à droite' : 'Choisir'}</option>
              {data.drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
          <label className="field">ou client
            <select value={a.clientId ?? ''} onChange={(e) => onChange({ clientId: e.target.value || null, driverId: e.target.value ? null : a.driverId })}>
              <option value="">—</option>
              {data.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="field">N° de permis<input maxLength={40} value={a.licenseNumber ?? ''} onChange={(e) => onChange({ licenseNumber: e.target.value || null })} /></label>
          <label className="field">Valable jusqu’au<input type="date" value={a.expiry ?? ''} onChange={(e) => onChange({ expiry: e.target.value || null })} /></label>
        </div>
      );
    case 'reservation': {
      const v = data.vehicles.find((x) => x.id === a.vehicleId);
      const c = data.clients.find((x) => x.id === a.clientId);
      return (
        <p className="small" style={{ margin: 0 }}>
          {v ? `${v.brand} ${v.model} (${v.plate})` : 'Véhicule à choisir'} · {c ? c.name : a.clientName ? `${a.clientName} (nouveau client)` : 'client à choisir'}
          {a.start ? ` · du ${a.start.replace('T', ' à ')}` : ''}{a.end ? ` au ${a.end.replace('T', ' à ')}` : ''}{a.withDriver ? ' · avec chauffeur' : ''}
          <br /><span className="muted">Le formulaire s’ouvre prérempli : vous vérifiez le prix et la disponibilité avant d’enregistrer.</span>
        </p>
      );
    }
    default:
      return null;
  }
}

