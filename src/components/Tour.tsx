import { useMetier } from '../state/useMetier';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useData } from '../state/DataContext';

/**
 * Visite guidée de la première connexion : une bulle qui pointe tour à tour les endroits utiles.
 * Montrée une fois par utilisateur (sur ce navigateur), relançable depuis le menu du compte.
 * Les éléments ciblés portent un attribut data-tour ; une étape dont la cible n'est pas visible
 * (téléphone, rôle, mode de flotte) est simplement sautée.
 */
export interface TourStep { target?: string; title: string; text: string }

export const TOUR_EVENT = 'yoonfleet-tour';
export const startTour = () => window.dispatchEvent(new Event(TOUR_EVENT));
const doneKey = (userId: string) => `yoonfleet-tour-done:${userId}`;

export function tourSteps(opts: { interne: boolean; vtc: boolean; copilot: boolean; employee: boolean; manager: boolean; metier?: string | null }): TourStep[] {
  if (opts.employee) {
    return [
      { title: 'Bienvenue sur Yoon Fleet', text: 'Ici, vous demandez un véhicule pour vos déplacements et suivez la réponse de votre responsable. Une minute pour faire le tour.' },
      { target: 'nav-missions', title: 'Mes demandes', text: 'Faites une demande : date, destination, motif. Vous êtes prévenu par e-mail dès qu’elle est validée et qu’un véhicule vous est affecté.' },
      { target: 'compte', title: 'Votre compte', text: 'Pour vous déconnecter, ou relancer cette visite plus tard.' },
    ];
  }
  if (opts.metier === 'vtc') {
    const v: TourStep[] = [
      { title: 'Bienvenue sur Yoon Fleet 👋', text: 'Vos chauffeurs, leurs versements et vos véhicules au même endroit. Une minute pour faire le tour.' },
      { target: 'demarrer', title: 'Bien démarrer', text: 'Un véhicule, son chauffeur, son contrat : ensuite, chaque versement se note en trois appuis.' },
      { target: 'enregistrer-versement', title: 'Enregistrer un versement', text: 'Choisissez le chauffeur, vérifiez le montant, validez. Le solde se met à jour aussitôt.' },
      { target: 'nav-versements', title: 'Versements', text: 'Le point du jour et la caisse : qui a versé, qui doit encore, ce qui est remis par chaque encaisseur.' },
      { target: 'nav-vtcdrivers', title: 'Chauffeurs', text: 'Contrats, dossiers des chauffeurs et propriétaires des véhicules.' },
      { target: 'nav-fleet', title: 'Votre flotte', text: 'Véhicules, entretiens et dépenses. Les échéances (assurance, visite technique) sont suivies pour vous.' },
      { target: 'alertes', title: 'Ce qui demande votre attention', text: 'Retards de versement, papiers qui expirent, entretiens à prévoir.' },
    ];
    if (opts.copilot) v.push({ target: 'copilote', title: 'Le copilote', text: 'Écrivez ou dictez : « Modou a versé 15 000 par Wave ». Il prépare la fiche, vous confirmez.' });
    v.push({ target: 'compte', title: 'Besoin d’aide ?', text: 'Vos paramètres sont ici, ainsi que cette visite si vous voulez la revoir. Notre équipe répond aussi sur WhatsApp au 77 536 31 45.' });
    return v;
  }
  const s: TourStep[] = [
    { title: 'Bienvenue sur Yoon Fleet 👋', text: opts.interne ? 'Votre parc, vos demandes de véhicules et vos coûts au même endroit. Une minute pour faire le tour.' : 'Vos véhicules, réservations, paiements et chauffeurs au même endroit. Une minute pour faire le tour.' },
    { target: 'demarrer', title: 'Bien démarrer', text: 'Suivez ces quelques étapes dans l’ordre : en dix minutes, votre espace est prêt. La carte disparaît une fois tout fait.' },
    { target: 'nav-fleet', title: 'Votre flotte', text: 'Ajoutez vos véhicules, un par un ou d’un coup depuis un fichier Excel. Les échéances (assurance, visite technique) sont suivies pour vous.' },
  ];
  if (opts.interne) {
    s.push({ target: 'nav-missions', title: 'Demandes de véhicule', text: 'Vos employés demandent un véhicule, le responsable valide, le gestionnaire affecte. Le carnet de bord et les coûts par service sont ici aussi.' });
  } else {
    s.push(
      { target: 'nouvelle-resa', title: 'Une réservation en 30 secondes', text: 'Choisissez le client, les dates et le véhicule : le prix se calcule, le contrat et l’état des lieux suivent.' },
      { target: 'nav-planning', title: 'Le planning', text: 'Qui a quel véhicule, et quand. Vous voyez d’un coup d’œil ce qui est libre.' },
    );
    if (opts.vtc) s.push({ target: 'nav-vtc', title: 'Chauffeurs VTC', text: 'Versements journaliers, soldes, relances WhatsApp et relevés pour vos investisseurs.' });
  }
  s.push({ target: 'alertes', title: 'Ce qui demande votre attention', text: 'Retours du jour, retards, impayés, échéances de documents. Vous recevez aussi ce récapitulatif chaque matin à 7 h par e-mail.' });
  if (opts.manager) s.push({ target: 'conseils', title: 'Les conseils du copilote', text: 'Chaque jour, Yoon Fleet repère ce qui vous fait perdre de l’argent ou en gagner : véhicule déficitaire, chauffeur irrégulier, réservation sans acompte… avec le message prêt à envoyer.' });
  if (opts.copilot) s.push({ target: 'copilote', title: 'Le copilote', text: 'Écrivez, dictez ou photographiez : « Modou a versé 15 000 par Wave », un ticket de carburant… Il prépare la fiche, vous confirmez.' });
  s.push({ target: 'compte', title: 'Besoin d’aide ?', text: 'Vos paramètres sont ici, ainsi que cette visite si vous voulez la revoir. Notre équipe répond aussi sur WhatsApp au 77 536 31 45.' });
  return s;
}

function visibleTarget(name?: string): HTMLElement | null {
  if (!name) return null;
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`))) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden') return el;
  }
  return null;
}

export function Tour() {
  const { session, store, aiReady, data, can } = useData();
  const { pathname } = useLocation();
  const go = useNavigate();
  const [steps, setSteps] = useState<TourStep[] | null>(null);
  const [i, setI] = useState(0);
  const { principal } = useMetier();
  const [rect, setRect] = useState<DOMRect | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const [cardH, setCardH] = useState(220);
  useLayoutEffect(() => { if (card.current) setCardH(card.current.offsetHeight); });

  const build = useCallback(() => {
    if (!session) return [];
    const all = tourSteps({
      interne: session.org.fleetMode === 'interne', vtc: data.vtc_contracts.length > 0 || session.org.fleetMode !== 'interne',
      copilot: aiReady, employee: session.role === 'employe', manager: can('admin', 'direction', 'agent'), metier: principal,
    });
    // On garde l'accueil, et les étapes dont la cible est visible maintenant.
    return all.filter((st) => !st.target || visibleTarget(st.target));
  }, [session, aiReady, data.vtc_contracts.length, can, principal]);

  const begin = useCallback(() => {
    if (pathname !== '/') go('/');
    window.setTimeout(() => { setSteps(build()); setI(0); }, pathname === '/' ? 50 : 700);
  }, [build, go, pathname]);

  // Première connexion : une seule fois par utilisateur sur ce navigateur (pas pendant les tests automatisés).
  useEffect(() => {
    if (!session || pathname !== '/' || steps) return;
    let done = true;
    try { done = localStorage.getItem(doneKey(session.userId)) === '1'; } catch { /* stockage indisponible */ }
    if (done || navigator.webdriver) return;
    const t = window.setTimeout(() => { setSteps(build()); setI(0); }, 900);
    return () => window.clearTimeout(t);
  }, [session, pathname, steps, build, store]);

  useEffect(() => {
    window.addEventListener(TOUR_EVENT, begin);
    return () => window.removeEventListener(TOUR_EVENT, begin);
  }, [begin]);

  const step = steps?.[i];
  useLayoutEffect(() => {
    if (!step) return;
    const el = visibleTarget(step.target);
    if (!el) { setRect(null); return; }
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const update = () => setRect(el.getBoundingClientRect());
    const t = window.setTimeout(update, 250);
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => { window.clearTimeout(t); window.removeEventListener('resize', update); window.removeEventListener('scroll', update, true); };
  }, [step]);

  const finish = useCallback(() => {
    if (session) try { localStorage.setItem(doneKey(session.userId), '1'); } catch { /* rien */ }
    setSteps(null);
  }, [session]);

  useEffect(() => {
    if (!steps) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finish();
      if (e.key === 'ArrowRight') setI((k) => Math.min(k + 1, steps.length - 1));
      if (e.key === 'ArrowLeft') setI((k) => Math.max(k - 1, 0));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [steps, finish]);

  if (!steps || !step) return null;
  const last = i === steps.length - 1;
  const pad = 6;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const W = Math.min(340, vw - 24);
  // Bulle sous la cible si la place le permet, sinon au-dessus ; à côté pour la barre latérale.
  let style: React.CSSProperties = { width: W, left: (vw - W) / 2, top: vh / 2 - 110 };
  if (rect) {
    const side = rect.left < 260 && rect.width < 260 && vw > 900;
    if (side) style = { width: W, left: rect.right + 16, top: Math.max(12, Math.min(rect.top - 10, vh - cardH - 12)) };
    else {
      const left = Math.max(12, Math.min(rect.left + rect.width / 2 - W / 2, vw - W - 12));
      style = rect.bottom + cardH + 20 < vh ? { width: W, left, top: rect.bottom + 14 } : { width: W, left, top: Math.max(12, rect.top - cardH - 14) };
    }
  }

  return (
    <div className="tour no-print" role="dialog" aria-modal="true" aria-labelledby="tour-t" aria-describedby="tour-d">
      {rect ? (
        <div className="tour-hole" style={{ left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }} />
      ) : (
        <div className="tour-dim" />
      )}
      <div className="tour-card" ref={card} style={style}>
        <span className="small muted">{i + 1} / {steps.length}</span>
        <strong id="tour-t">{step.title}</strong>
        <p id="tour-d" className="small" style={{ margin: 0 }}>{step.text}</p>
        <div className="row" style={{ justifyContent: 'space-between', marginTop: 6 }}>
          <button type="button" className="btn btn-sm btn-ghost" onClick={finish}>{last ? 'Fermer' : 'Passer la visite'}</button>
          <div className="row" style={{ gap: 6 }}>
            {i > 0 && <button type="button" className="btn btn-sm" onClick={() => setI(i - 1)}>Précédent</button>}
            <button type="button" className="btn btn-sm btn-primary" autoFocus onClick={() => (last ? finish() : setI(i + 1))}>{last ? 'C’est parti' : i === 0 ? 'Commencer' : 'Suivant'}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
