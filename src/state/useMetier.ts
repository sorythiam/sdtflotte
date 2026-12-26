import { useMemo } from 'react';
import { activitesVisibles, metierPrincipal, type Metier } from '../domain/metiers';
import { menuSections, type Section } from '../components/nav';
import { useData } from './DataContext';

/** Métiers affichés, métier principal et sections du menu, pour le menu, l'accueil, le guide et la visite. */
export function useMetier(): { visible: Set<Metier> | null; principal: Metier | null; sections: Section[]; shows: (m: Metier) => boolean } {
  const { session, data, now } = useData();
  return useMemo(() => {
    const visible = session ? activitesVisibles(session.org, data, now) : null;
    const principal = session ? metierPrincipal(session.org, visible) : null;
    return { visible, principal, sections: menuSections(visible, principal), shows: (m: Metier) => !visible || visible.has(m) };
    // `now` change chaque minute : inutile de recalculer le menu pour autant.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, data.reservations, data.vtc_contracts, data.departures]);
}
