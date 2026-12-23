import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { AiImage, AiInspection } from '../domain/ai';
import { ZONES, type Inspection } from '../domain/inspection';
import { useData } from '../state/DataContext';
import { useSignedUrls } from '../state/useSignedUrls';
import { ErrorBox } from './ui';

const SEVERITY: Record<string, [string, string]> = { leger: ['Léger', 'badge-muted'], moyen: ['Moyen', 'badge-warning'], important: ['Important', 'badge-danger'] };

/** Image (adresse signée, blob: ou data:) réduite en JPEG base64, sans fetch : passe par un canevas. */
export function urlToAiImage(url: string, max = 1280): Promise<AiImage> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k);
      c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      resolve({ mediaType: 'image/jpeg', data: c.toDataURL('image/jpeg', 0.8).split(',')[1] });
    };
    img.onerror = () => reject(new Error('Photo illisible.'));
    img.src = url;
  });
}

/** Une photo par zone présente au départ et au retour (6 zones au plus). */
export function pairedPhotos(depart: Inspection, retour: Inspection): { zone: string; label: string; dep: string; ret: string }[] {
  const out: { zone: string; label: string; dep: string; ret: string }[] = [];
  for (const z of ZONES) {
    const d = depart.items.find((i) => i.zone === z.id)?.photos[0];
    const r = retour.items.find((i) => i.zone === z.id)?.photos[0];
    if (d && r) out.push({ zone: z.id, label: z.label, dep: d, ret: r });
    if (out.length === 6) break;
  }
  return out;
}

/** Comparaison des photos de départ et de retour par le copilote : nouveaux dégâts possibles. */
export function DamageCompare({ reservationId }: { reservationId: string }) {
  const { data, store, aiReady, now } = useData();
  const dep = data.inspections.find((i) => i.reservationId === reservationId && i.kind === 'depart');
  const ret = data.inspections.find((i) => i.reservationId === reservationId && i.kind === 'retour');
  const pairs = dep && ret ? pairedPhotos(dep, ret) : [];
  const urls = useSignedUrls(pairs.flatMap((p) => [p.dep, p.ret]));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [res, setRes] = useState<AiInspection | null>(null);
  if (!aiReady || pairs.length === 0) return null;

  async function run() {
    setError(null);
    setBusy(true);
    try {
      const missing = pairs.some((p) => !urls[p.dep] || !urls[p.ret]);
      if (missing) throw new Error('Les photos sont encore en chargement, réessayez dans un instant.');
      const deps = await Promise.all(pairs.map((p) => urlToAiImage(urls[p.dep])));
      const rets = await Promise.all(pairs.map((p) => urlToAiImage(urls[p.ret])));
      const r = await store.aiAssist({
        mode: 'etat', images: [...deps, ...rets], departCount: deps.length, today: now.toISOString().slice(0, 10),
        text: `Zones dans l’ordre : ${pairs.map((p, k) => `${k + 1}. ${p.label}`).join(', ')}.`,
      });
      if (r.error || !r.inspection) throw new Error(r.error ?? 'Pas de réponse.');
      setRes(r.inspection);
      if (r.logId) void store.aiOutcome(r.logId, 'accepte', r.inspection.damages.length).catch(() => undefined);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="cp-card" style={{ marginTop: 'var(--space-2)' }}>
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <strong className="small">✦ Comparer les photos du départ et du retour ({pairs.length} zone{pairs.length > 1 ? 's' : ''})</strong>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void run()}>{busy ? 'Le copilote compare…' : res ? 'Relancer' : 'Comparer'}</button>
      </div>
      <ErrorBox error={error} />
      {res && (
        <div className="stack" style={{ gap: 6 }}>
          <span className="small">{res.summary}</span>
          {res.damages.length > 0 && (
            <ul className="dossier-list">
              {res.damages.map((d, k) => (
                <li key={k} className="small">
                  <span className={`badge ${SEVERITY[d.severity][1]}`}>{SEVERITY[d.severity][0]}</span> <strong>{d.zone}</strong> : {d.description}
                  {d.photo && pairs[d.photo - 1] && (
                    <span className="row" style={{ gap: 6, marginTop: 4 }}>
                      <img src={urls[pairs[d.photo - 1].dep]} alt={`Départ, ${pairs[d.photo - 1].label}`} style={{ width: 110, borderRadius: 6 }} />
                      <img src={urls[pairs[d.photo - 1].ret]} alt={`Retour, ${pairs[d.photo - 1].label}`} style={{ width: 110, borderRadius: 6 }} />
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {res.uncertain && <span className="small muted">À vérifier sur place : {res.uncertain}</span>}
          <span className="hint">Le copilote peut se tromper : vérifiez sur le véhicule avant de facturer des dégâts. <Link to={`/reservations/${reservationId}/retour`}>État des lieux du retour</Link></span>
        </div>
      )}
    </div>
  );
}
