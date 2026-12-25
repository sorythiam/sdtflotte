import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cur as currencyLabel } from '../domain/currency';
import { money } from '../domain/format';
import type { ClientScore, ReservationStatus, Role, VehicleStatus } from '../domain/types';

export const roleLabel: Record<Role, string> = {
  admin: 'Administrateur',
  direction: 'Direction',
  agent: 'Agent de location',
  comptable: 'Comptabilité',
  mecanicien: 'Mécanicien',
  employe: 'Employé',
};

/** Logo Yoon Fleet, identité Taxi Bogolan : tuile jaune taxi, route noire, tirets jaunes. */
export function Logo({ size = 36, inverse = true }: { size?: number; inverse?: boolean }) {
  void inverse; // même logo sur fond clair ou sombre : le jaune se détache des deux
  const tile = '#F7C21B';
  const road = '#1F1A14';
  return (
    <svg aria-hidden="true" viewBox="0 0 160 160" width={size} height={size} style={{ flexShrink: 0 }}>
      <rect width="160" height="160" rx="36" fill={tile} />
      <path d="M42 34 L80 86 L118 34 M80 86 L80 132" fill="none" stroke={road} strokeWidth="26" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M42 34 L80 86 L118 34 M80 86 L80 132" fill="none" stroke="#F7C21B" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="9 11" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="brand-word">
      yoon <span>fleet</span>
    </span>
  );
}

const vehicleLabels: Record<VehicleStatus, [string, string]> = {
  disponible: ['Disponible', 'badge-success'],
  loue: ['En location', 'badge-rented'],
  maintenance: ['Entretien', 'badge-muted'],
  hors_service: ['Hors service', 'badge-danger'],
};
export function VehicleBadge({ status }: { status: VehicleStatus }) {
  const [label, cls] = vehicleLabels[status];
  return <span className={`badge ${cls}`}>{label}</span>;
}

const resLabels: Record<ReservationStatus, [string, string]> = {
  reservee: ['Réservée', 'badge-outline'],
  en_cours: ['En cours', ''],
  terminee: ['Terminée', 'badge-muted'],
  annulee: ['Annulée', 'badge-muted'],
};
export function ReservationBadge({ status, late }: { status: ReservationStatus; late?: number }) {
  if (late && late > 0) return <span className="badge badge-danger">En retard · {late} j</span>;
  const [label, cls] = resLabels[status];
  return <span className={`badge ${cls}`}>{label}</span>;
}

const scoreLabels: Record<ClientScore, [string, string]> = {
  fiable: ['Fiable', 'badge-success'],
  surveiller: ['À surveiller', 'badge-warning'],
  blacklist: ['Blacklisté', 'badge-danger'],
};
export function ScoreBadge({ score }: { score: ClientScore }) {
  const [label, cls] = scoreLabels[score];
  return <span className={`badge ${cls}`}>{label}</span>;
}

/**
 * Fenêtre de saisie. Clic à côté, Échap ou bouton de fermeture : si un champ a été modifié,
 * on demande d'abord « Abandonner cette saisie ? ». Les fermetures voulues par le formulaire
 * (enregistrement, Annuler) appellent `onClose` directement et ne demandent rien.
 */
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const dirty = useRef(false);
  const [asking, setAsking] = useState(false);
  const askingRef = useRef(false);
  askingRef.current = asking;
  const requestClose = useRef<() => void>(() => undefined);
  requestClose.current = () => {
    if (dirty.current) setAsking(true);
    else onClose();
  };
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('input, select, textarea, button:not(.modal-close)')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (askingRef.current) setAsking(false);
      else requestClose.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      prev?.focus();
    };
  }, []);
  const markDirty = (e: { target: EventTarget }) => {
    const el = e.target as HTMLElement;
    if (el.closest('.modal-confirm')) return;
    dirty.current = true;
  };
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && requestClose.current()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title" ref={ref} onInput={markDirty} onChange={markDirty}>
        <div className="modal-head">
          <h2 id="modal-title">{title}</h2>
          <button type="button" className="modal-close" aria-label="Fermer la fenêtre" onClick={() => requestClose.current()}>×</button>
        </div>
        {children}
        {asking && (
          <div className="modal-confirm" role="alertdialog" aria-modal="true" aria-labelledby="modal-confirm-title">
            <div className="card stack">
              <strong id="modal-confirm-title">Abandonner cette saisie ?</strong>
              <span className="small muted">Ce que vous avez écrit dans cette fenêtre sera perdu.</span>
              <div className="row">
                <button type="button" className="btn btn-dark" autoFocus onClick={() => setAsking(false)}>Continuer la saisie</button>
                <button type="button" className="btn btn-ghost" onClick={() => { setAsking(false); onClose(); }}>Abandonner</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function ErrorBox({ error }: { error: string | null }) {
  return error ? (
    <div className="error" role="alert">
      {error}
    </div>
  ) : null;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="muted small" style={{ margin: 0 }}>{children}</p>;
}

/**
 * Actions en tête de page. Ordinateur : toutes en ligne, l'action principale à droite.
 * Téléphone : l'action principale pleine largeur, les autres dans « Plus d'actions ».
 */
export function HeadActions({ primary, children }: { primary?: ReactNode; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const hasMore = Array.isArray(children) ? children.some(Boolean) : !!children;
  return (
    <div className="row head-actions head-actions-split">
      {primary && <div className="ha-primary">{primary}</div>}
      {hasMore && (
        <>
          <button type="button" className="btn ha-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>Plus d’actions</button>
          <div className={`ha-more${open ? ' open' : ''}`}>{children}</div>
        </>
      )}
    </div>
  );
}

/** Montant d'un indicateur : le chiffre, puis la devise en plus petit sur la ligne du dessous. */
export function KpiMoney({ v }: { v: number }) {
  const cur = currencyLabel();
  return (
    <>
      {money(v, '')}
      {cur && <span className="kpi-cur"> {cur}</span>}
    </>
  );
}
