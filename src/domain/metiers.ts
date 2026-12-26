import type { Organization } from './types';

/** Métiers que le menu peut afficher (la flotte interne reste un mode à part, non cumulable). */
export type Metier = 'location' | 'vtc' | 'tourisme';
export const METIERS: Metier[] = ['location', 'vtc', 'tourisme'];

export const METIER_LABEL: Record<Metier, string> = {
  vtc: 'Chauffeurs VTC',
  location: 'Location de véhicules',
  tourisme: 'Excursions et navettes',
};

type Data = {
  reservations: { status: string }[];
  vtc_contracts: { status: string }[];
  departures: { status: string; end: string }[];
};

/** Métiers qui ont des opérations en cours : réservation, contrat VTC ou sortie à venir. */
export function metiersEnCours(data: Data, now: Date): Metier[] {
  const out: Metier[] = [];
  if (data.reservations.some((r) => r.status === 'reservee' || r.status === 'en_cours')) out.push('location');
  if (data.vtc_contracts.some((c) => c.status === 'actif' || c.status === 'suspendu')) out.push('vtc');
  if (data.departures.some((d) => (d.status === 'ouverte' || d.status === 'confirmee') && Date.parse(d.end) >= now.getTime())) out.push('tourisme');
  return out;
}

/**
 * La règle unique du menu, de l'accueil, du guide et de la visite :
 * `null` = tout afficher, comme avant (aucun métier choisi, ou flotte interne) ;
 * sinon les métiers activés, plus ceux qui ont des données en cours.
 * Masquer n'est pas interdire : les adresses restent valables et les droits ne changent pas.
 */
export function activitesVisibles(org: Pick<Organization, 'activites' | 'fleetMode' | 'demoMetier'>, data: Data, now: Date): Set<Metier> | null {
  if (org.fleetMode === 'interne') return null;
  const acts = (org.activites ?? []).filter((a): a is Metier => METIERS.includes(a as Metier));
  if (acts.length === 0) return null;
  const set = new Set<Metier>(acts);
  // Démo « /demo?metier=vtc » : on montre le métier seul, sans les données d'exemple des autres.
  if (!org.demoMetier) for (const m of metiersEnCours(data, now)) set.add(m);
  return set;
}

/** Métier principal (accueil et barre du bas) : celui choisi, s'il est affiché ; sinon le premier affiché. */
export function metierPrincipal(org: Pick<Organization, 'activite' | 'activites'>, visible: Set<Metier> | null): Metier | null {
  if (!visible) return null;
  const a = org.activite as Metier | null | undefined;
  if (a && visible.has(a)) return a;
  return (org.activites ?? []).find((x): x is Metier => visible.has(x as Metier)) ?? [...visible][0] ?? null;
}
