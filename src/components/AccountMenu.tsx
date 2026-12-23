import { startTour } from './Tour';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import type { Role } from '../domain/types';
import { roleLabelFor } from '../domain/fleetInterne';
import { useData } from '../state/DataContext';

/** Initiales affichées dans la pastille du compte (« ncourasow@… » → « N »). */
export function initialsOf(email: string): string {
  const local = (email.split('@')[0] ?? '').replace(/[^a-zA-Z.\-_ ]/g, '');
  const parts = local.split(/[.\-_ ]+/).filter(Boolean);
  const out = parts.length >= 2 ? parts[0][0] + parts[1][0] : (parts[0] ?? '?').slice(0, 1);
  return out.toUpperCase();
}

type Props = {
  email: string;
  role: Role;
  orgName: string;
  planLine: ReactNode;
  staff: boolean;
  demo: boolean;
  onFeedback: () => void;
  onLogout: () => void;
  onResetDemo: () => void;
};

/** Pastille du compte en haut à droite, avec son menu (paramètres, avis, déconnexion). */
export function AccountMenu({ email, role, orgName, planLine, staff, demo, onFeedback, onLogout, onResetDemo }: Props) {
  const [open, setOpen] = useState(false);
  const { session } = useData();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const close = () => setOpen(false);

  return (
    <div className="acct" ref={box}>
      <button type="button" className="acct-btn" data-tour="compte" aria-haspopup="menu" aria-expanded={open} aria-label="Mon compte" title={email} onClick={() => setOpen((v) => !v)}>
        {initialsOf(email)}
      </button>
      {open && (
        <div className="acct-menu" role="menu" aria-label="Mon compte">
          <div className="acct-head">
            <strong>{email}</strong>
            <span>{roleLabelFor(role, session?.org.fleetMode ?? 'location')} · {orgName}</span>
            <span>{planLine}</span>
          </div>
          {role !== 'employe' && <NavLink to="/parametres" role="menuitem" onClick={close}>Paramètres</NavLink>}
          {role === 'direction' && <NavLink to="/abonnement" role="menuitem" onClick={close}>Abonnement</NavLink>}
          {staff && <NavLink to="/console" role="menuitem" onClick={close}>Console Yoon Fleet</NavLink>}
          <button type="button" role="menuitem" onClick={() => { close(); startTour(); }}>Visite guidée</button>
          <button type="button" role="menuitem" onClick={() => { close(); onFeedback(); }}>Donner mon avis</button>
          {demo && <button type="button" role="menuitem" onClick={() => { close(); onResetDemo(); }}>Réinitialiser la démo</button>}
          <hr />
          <button type="button" role="menuitem" className="acct-logout" onClick={() => { close(); onLogout(); }}>Se déconnecter</button>
        </div>
      )}
    </div>
  );
}
