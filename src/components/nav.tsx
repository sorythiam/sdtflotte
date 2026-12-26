import type { FleetMode } from '../domain/fleetInterne';
import type { ReactNode } from 'react';
import type { Role } from '../domain/types';
import type { Metier } from '../domain/metiers';

// Icônes au trait, dessinées pour Yoon Fleet (24 × 24, couleur du texte).
const I = ({ d }: { d: ReactNode }) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);
export const icons = {
  home: <I d={<><path d="M4 11 12 4l8 7" /><path d="M6 10v10h12V10" /><path d="M10 20v-5h4v5" /></>} />,
  planning: <I d={<><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4" /><path d="M7 14h4M13 14h4M7 17h4" /></>} />,
  reservations: <I d={<><path d="M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10.5a.5.5 0 0 1-.5-.5V4a.5.5 0 0 1 .5-.5Z" /><path d="M14 3.5V8h4" /><path d="M9 12h6M9 15.5h6" /></>} />,
  fleet: <I d={<><path d="M4 15.5 5.6 10a2 2 0 0 1 1.9-1.5h9a2 2 0 0 1 1.9 1.5l1.6 5.5" /><path d="M3.5 15.5h17V18a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1v-2.5Z" /><circle cx="7.5" cy="19" r="1.6" /><circle cx="16.5" cy="19" r="1.6" /></>} />,
  clients: <I d={<><circle cx="9" cy="8" r="3.2" /><path d="M3 19.5c.8-3.3 3.2-5 6-5s5.2 1.7 6 5" /><path d="M15.5 5.3a3 3 0 0 1 0 5.6M17.5 14.8c1.7.6 3 2.2 3.5 4.7" /></>} />,
  finances: <I d={<><rect x="3" y="6" width="18" height="13" rx="2" /><path d="M3 10h18" /><path d="M15.5 14.5h2.5" /></>} />,
  settings: <I d={<><circle cx="12" cy="12" r="3" /><path d="M12 2.8v2.4M12 18.8v2.4M21.2 12h-2.4M5.2 12H2.8M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7M18.5 18.5l-1.7-1.7M7.2 7.2 5.5 5.5" /></>} />,
  vtc: <I d={<><path d="M4 14.5 5.4 10a2 2 0 0 1 1.9-1.4h6.3" /><path d="M3.5 14.5h11V17a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-2.5Z" /><circle cx="6.5" cy="18" r="1.4" /><circle cx="11.5" cy="18" r="1.4" /><circle cx="18" cy="8" r="3.5" /><path d="M18 6.5v3M17 7.2h1.6" /></>} />,
  bell: <I d={<><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2H4.5Z" /><path d="M10 20.5a2 2 0 0 0 4 0" /></>} />,
  chat: <I d={<><path d="M4.5 5.5h15a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H10l-4.5 3.5v-3.5h-1a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1Z" /><path d="M8 10h8M8 13h5" /></>} />,
  more: <I d={<><circle cx="5.5" cy="12" r="1.4" /><circle cx="12" cy="12" r="1.4" /><circle cx="18.5" cy="12" r="1.4" /></>} />,
};

export interface Tab {
  to: string;
  label: string;
  roles?: Role[]; // profils autorisés en plus de l'administrateur ; absent = tous sauf l'employé
  badge?: 'requests' | 'vrequests';
  modes?: FleetMode[]; // métiers où l'onglet existe ; absent = tous
  employee?: boolean; // visible aussi par l'employé (flotte interne)
  /** Autres adresses qui allument cet onglet (sous-rubriques). */
  match?: string[];
  /** Métier auquel l'onglet appartient : masqué quand ce métier n'est pas affiché (lot A). */
  metier?: Metier;
}

/** Sous-rubriques de Dépenses : mêmes droits qu'avant, quand elles étaient des onglets de Flotte. */
export const EXPENSE_SUBTABS: Tab[] = [
  { to: '/depenses', label: 'Toutes' },
  { to: '/carburant', label: 'Carburant' },
  { to: '/amendes', label: 'Amendes', roles: ['direction', 'agent', 'comptable'] },
];

export interface Section {
  key: 'home' | 'planning' | 'reservations' | 'missions' | 'fleet' | 'vtc' | 'versements' | 'vtcdrivers' | 'clients' | 'finances' | 'settings';
  label: string;
  /** Intitulé court de la barre du bas (téléphone), si `label` est trop long. */
  short?: string;
  icon: ReactNode;
  tabs: Tab[]; // la première visible est la page d'arrivée
  also?: string[]; // autres adresses rattachées (fiches, sous-pages) ; finie par « / » : tout ce qui commence ainsi
  badge?: 'alerts' | 'requests' | 'vrequests' | 'unpaid';
}

/** Le menu : sept sections, leurs onglets et les profils qui les voient. */
export const SECTIONS: Section[] = [
  { key: 'home', label: 'Accueil', icon: icons.home, tabs: [{ to: '/', label: 'Accueil', employee: true }], also: ['/alertes', '/conseils'], badge: 'alerts' },
  { key: 'planning', label: 'Planning', icon: icons.planning, tabs: [{ to: '/planning', label: 'Véhicules' }, { to: '/planning/sorties', label: 'Excursions et navettes', modes: ['location'], metier: 'tourisme' }] },
  {
    key: 'reservations', label: 'Réservations', short: 'Locations', icon: icons.reservations, badge: 'requests',
    tabs: [
      { to: '/reservations', label: 'Réservations et contrats', modes: ['location'], metier: 'location' },
      { to: '/sorties', label: 'Excursions et navettes', roles: ['direction', 'agent', 'comptable'], modes: ['location'], metier: 'tourisme' },
      { to: '/devis', label: 'Devis', roles: ['direction', 'agent', 'comptable'], modes: ['location'], metier: 'location' },
      { to: '/demandes', label: 'Demandes en ligne', roles: ['direction', 'agent'], badge: 'requests', modes: ['location'], metier: 'location' },
    ],
  },
  {
    key: 'missions', label: 'Demandes', icon: icons.reservations, badge: 'vrequests',
    tabs: [
      { to: '/flotte/demandes', label: 'Demandes de véhicule', roles: ['direction', 'agent', 'comptable', 'mecanicien'], employee: true, modes: ['interne'], badge: 'vrequests' },
      { to: '/flotte/carnet', label: 'Carnet de bord', roles: ['direction', 'agent', 'comptable', 'mecanicien'], modes: ['interne'] },
      { to: '/flotte/couts', label: 'Coûts par service', roles: ['direction', 'comptable'], modes: ['interne'] },
    ],
  },
  {
    key: 'fleet', label: 'Flotte', icon: icons.fleet,
    tabs: [
      { to: '/vehicules', label: 'Véhicules' },
      { to: '/chauffeurs', label: 'Chauffeurs' },
      { to: '/maintenance', label: 'Entretiens' },
      { to: '/depenses', label: 'Dépenses', match: ['/carburant', '/amendes'] },
    ],
    also: ['/carburant', '/amendes'],
  },
  { key: 'clients', label: 'Clients', icon: icons.clients, tabs: [{ to: '/clients', label: 'Clients', modes: ['location'], metier: 'location' }] },
  {
    key: 'finances', label: 'Finances', icon: icons.finances,
    tabs: [
      { to: '/factures', label: 'Factures', roles: ['direction', 'agent', 'comptable'], modes: ['location'], metier: 'location' },
      { to: '/rapports', label: 'Rapports', roles: ['direction', 'comptable'], modes: ['location'], metier: 'location' },
      { to: '/rentabilite', label: 'Rentabilité', roles: ['direction', 'comptable'] },
      { to: '/controle', label: 'Contrôle', roles: ['direction', 'agent', 'comptable'] },
      { to: '/carbone', label: 'Bilan carbone', roles: ['direction', 'agent', 'comptable'] },
    ],
  },
  { key: 'vtc', label: 'Chauffeurs VTC', icon: icons.vtc, tabs: [{ to: '/vtc', label: 'Chauffeurs VTC', roles: ['direction', 'agent', 'comptable'], modes: ['location'], metier: 'vtc' }] },
  {
    key: 'settings', label: 'Paramètres', icon: icons.settings,
    tabs: [
      { to: '/parametres', label: 'Entreprise et compte' },
      { to: '/tarifs', label: 'Tarifs', modes: ['location'], metier: 'location' },
      { to: '/abonnement', label: 'Abonnement', roles: ['direction'] },
      { to: '/equipe', label: 'Équipe', roles: ['direction'] },
      { to: '/services', label: 'Services et projets', roles: ['direction'], modes: ['interne'] },
      { to: '/journal', label: 'Journal des actions', roles: ['direction'] },
    ],
  },
];

/**
 * Menu d'un compte dont le métier principal est le VTC (lot A) : Versements et Chauffeurs prennent
 * la place de Réservations et Clients, le planning passe dans Flotte. Mêmes adresses, mêmes droits.
 */
export const VTC_SECTIONS: Section[] = [
  {
    key: 'versements', label: 'Versements', icon: icons.finances, badge: 'unpaid',
    tabs: [
      { to: '/vtc', label: 'Point du jour', roles: ['direction', 'agent', 'comptable'], modes: ['location'], metier: 'vtc' },
      { to: '/vtc/caisse', label: 'Caisse', roles: ['direction', 'agent', 'comptable'], modes: ['location'], metier: 'vtc' },
    ],
  },
  {
    key: 'vtcdrivers', label: 'Chauffeurs', icon: icons.vtc,
    tabs: [
      { to: '/vtc/contrats', label: 'Contrats', roles: ['direction', 'agent', 'comptable'], modes: ['location'], metier: 'vtc' },
      { to: '/chauffeurs', label: 'Chauffeurs' },
      { to: '/vtc/proprietaires', label: 'Propriétaires', roles: ['direction', 'agent', 'comptable'], modes: ['location'], metier: 'vtc' },
    ],
    also: ['/vtc/'],
  },
];

/**
 * Sections du menu selon les métiers affichés (`visible`, voir activitesVisibles) et le métier principal.
 * `visible` nul : le menu de toujours, inchangé (comptes sans métier choisi, flotte interne).
 */
export function menuSections(visible: Set<Metier> | null, principal: Metier | null): Section[] {
  if (!visible) return SECTIONS;
  const keep = (s: Section): Section => ({ ...s, tabs: s.tabs.filter((t) => !t.metier || visible.has(t.metier)) });
  const by = (k: Section['key']) => SECTIONS.find((s) => s.key === k)!;
  if (principal !== 'vtc') {
    return SECTIONS.map(keep).filter((s) => s.tabs.length > 0);
  }
  const planning = by('planning');
  const fleet: Section = {
    ...by('fleet'),
    tabs: [
      ...by('fleet').tabs.filter((t) => t.to !== '/chauffeurs'),
      { to: '/planning', label: 'Planning' },
      ...planning.tabs.filter((t) => t.to !== '/planning'),
    ],
    also: [...(by('fleet').also ?? [])],
  };
  const list: Section[] = [by('home'), ...VTC_SECTIONS, fleet, by('reservations'), by('clients'), by('finances'), by('settings')];
  return list.map(keep).filter((s) => s.tabs.length > 0);
}

/** Barre du bas (téléphone) selon le métier principal ; le reste va dans « Plus ». */
export function bottomKeys(principal: Metier | null): Section['key'][] {
  if (principal === 'vtc') return ['home', 'versements', 'vtcdrivers', 'fleet'];
  return ['home', 'planning', 'reservations', 'missions', 'fleet'];
}

/** Onglets visibles pour un profil et un métier (loueur ou flotte interne). */
export function visibleTabs(s: Section, role: Role, mode: FleetMode = 'location'): Tab[] {
  return s.tabs.filter((t) => {
    if (t.modes && !t.modes.includes(mode)) return false;
    if (role === 'employe') return !!t.employee;
    return !t.roles || role === 'admin' || t.roles.includes(role);
  });
}

/** La section qui contient une adresse (une fiche /reservations/123 relève de Réservations). */
export function sectionOf(pathname: string, sections: Section[] = SECTIONS): Section {
  // L'adresse la plus précise l'emporte : /vtc/contrats relève de Chauffeurs, /vtc de Versements.
  const score = (p: string) => (p === '/' ? (pathname === '/' ? 1 : 0) : p.endsWith('/') ? (pathname.startsWith(p) ? p.length : 0) : pathname === p || pathname.startsWith(p + '/') ? p.length : 0);
  let best: Section | null = null;
  let bestScore = 0;
  for (const s of sections) {
    for (const p of [...s.tabs.flatMap((t) => [t.to, ...(t.match ?? [])]), ...(s.also ?? [])]) {
      const n = score(p);
      if (n > bestScore) { best = s; bestScore = n; }
    }
  }
  return best ?? sections[0];
}
