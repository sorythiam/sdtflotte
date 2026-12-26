import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { TRIAL_DAYS } from '../domain/saas';
import { Logo } from './ui';

/**
 * Habillage commun des écrans d'entrée (essai, e-mail, lien expiré, espace créé, connexion,
 * mot de passe). Téléphone et petite tablette (moins de 900 px) : la carte centrée, comme avant.
 * Ordinateur : deux panneaux, à gauche le noir de la marque (phrase, « Et ensuite ? », conditions),
 * à droite le formulaire sur fond écru, sans carte. Le panneau de gauche vient après le titre dans
 * l'ordre de lecture et ne contient rien de focalisable : la tabulation reste dans le formulaire.
 */
export function AuthShell({
  title,
  step,
  sentence = 'Votre flotte, sur la bonne route.',
  showNext = false,
  topRight,
  narrow = false,
  headingVisible = true,
  logoOnMobile = true,
  children,
}: {
  title: string;
  step?: string | null;
  sentence?: string;
  /** « Et ensuite ? » et conditions de l'essai (parcours d'essai seulement). */
  showNext?: boolean;
  /** Lien en haut à droite sur ordinateur (« Déjà un compte ? », « Pas encore de compte ? »). */
  topRight?: ReactNode;
  /** Formulaire de 440 px au plus (connexion, mot de passe) au lieu de 640 px. */
  narrow?: boolean;
  /** Titre masqué visuellement (connexion : le logo sert de titre sur téléphone). */
  headingVisible?: boolean;
  logoOnMobile?: boolean;
  children: ReactNode;
}) {
  const h = useRef<HTMLHeadingElement>(null);
  // À chaque étape : la page repart du haut, puis le focus va sur le titre (lu par les lecteurs d'écran).
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
    document.querySelector('.au-form')?.scrollTo?.(0, 0);
  }, [title]);
  useEffect(() => {
    h.current?.focus({ preventScroll: true });
  }, [title]);
  return (
    <div className="auth trial au-split">
      <main className="au-form">
        {topRight && <div className="au-top">{topRight}</div>}
        <div className={`card au-card${narrow ? ' au-narrow' : ''}`}>
          {(logoOnMobile || step) && (
            <div className="trial-head au-mobile-head">
              {logoOnMobile && (
                <Link to="/" className="brand" aria-label="Yoon Fleet, accueil">
                  <Logo inverse={false} size={32} />
                  <span className="brand-word" style={{ color: 'var(--atlantique)', fontSize: 20 }}>yoon <span style={{ color: 'var(--ocre-text)' }}>fleet</span></span>
                </Link>
              )}
              {step && <span className="small muted">{step}</span>}
            </div>
          )}
          {step && <span className="small muted au-desk-step">{step}</span>}
          <h1 ref={h} tabIndex={-1} className={headingVisible ? 'trial-title' : 'sr-only'}>{title}</h1>
          {children}
        </div>
      </main>
      <aside className="au-side" aria-label="Yoon Fleet">
        <div className="au-side-brand">
          <Logo size={40} />
          <span className="brand-word" style={{ fontSize: 26 }}>yoon <span>fleet</span></span>
        </div>
        <p className="au-sentence">{sentence}</p>
        {showNext && (
          <div className="au-next">
            <p className="au-next-title">Et ensuite ?</p>
            <ol>
              <li>Vous recevez un e-mail pour confirmer votre adresse.</li>
              <li>Votre espace s’ouvre : ajoutez vos véhicules et vos premiers clients.</li>
              <li>Un conseiller vous appelle pour le configurer avec vous.</li>
            </ol>
          </div>
        )}
        {showNext && <p className="au-terms">Essai gratuit de {TRIAL_DAYS} jours, sans carte bancaire et sans engagement. Vos données restent à vous.</p>}
      </aside>
    </div>
  );
}

/** Phrase du panneau de gauche selon l'activité choisie. */
export const ACTIVITY_SENTENCE: Record<string, string> = {
  location: 'Vos véhicules réservés, encaissés et suivis au même endroit.',
  vtc: 'Chaque matin, vous savez qui a versé et combien on vous doit.',
  tourisme: 'Vos excursions vendues à la place, une facture par client.',
  interne: 'Chaque sortie, chaque plein et chaque coût, sous contrôle.',
};
