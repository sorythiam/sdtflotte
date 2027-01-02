// Offre Yoon Fleet (janvier 2027) : un prix par véhicule, plus un forfait par métier ajouté,
// payés d'avance pour 6 ou 12 mois. Tous les montants sont ici, et nulle part ailleurs :
// l'application, la fonction serveur « billing » (qui fait foi), la facture et les e-mails les lisent.
import type { Plan } from './types';

/** Métiers facturés en plus du véhicule (la location est comprise dans le prix du véhicule). */
export type MetierPaye = 'vtc' | 'tourisme';
export const METIERS_PAYES: MetierPaye[] = ['vtc', 'tourisme'];

/** Offre « métiers » (loueurs, VTC, excursions) ou offre à part « Flotte d'entreprise ». */
export type Offre = 'metiers' | 'entreprise';

/** Paramètres de l'offre, prix HT par mois sur 12 mois (prix de base), en FCFA. */
export const OFFER = {
  /** Véhicule, location comprise, compté une seule fois quel que soit son usage. */
  vehicleMonthHt: 3500,
  /** Forfait de chaque métier, tant que la flotte ne dépasse pas `largeFleetFrom - 1` véhicules. */
  metierMonthHt: { vtc: 10000, tourisme: 20000 } as Record<MetierPaye, number>,
  /** Forfait de chaque métier à partir du 21e véhicule facturé. */
  metierMonthHtLarge: 30000,
  largeFleetFrom: 21,
  /** Flotte d'entreprise, par véhicule (offre à part, non cumulable avec les métiers). */
  entrepriseVehicleMonthHt: 4500,
  /** Paiement pour 6 mois : prix de base majoré de ce pourcentage. */
  semestrielMarkup: 0.1,
  /** Minimum de véhicules facturés. */
  minVehicles: 5,
  /** Mise en service (installation et configuration) : incluse. */
  setupFeeHt: 0,
  /** Remise de volume : -20 % sur chaque véhicule au-delà du 100e ; au-delà de 100, sur devis. */
  volumeThreshold: 100,
  volumeDiscount: 0.2,
  quoteLimit: 100,
  /** Après l'essai, un nouveau métier s'essaie gratuitement ce nombre de jours, une seule fois. */
  metierTrialDays: 7,
  /** Pilote payant de la flotte d'entreprise (déduit du contrat en cas de signature). */
  pilotVehicles: 10,
  pilotMonths: 3,
} as const;

/**
 * Durée payée. `annuel` et `semestriel` sont les seules proposées ; `pilote` (3 mois) est
 * réservé au pilote de la flotte d'entreprise, par la console ; `mensuel` n'existe plus
 * que dans l'historique des paiements d'avant janvier 2027.
 */
export type Billing = 'annuel' | 'semestriel' | 'pilote' | 'mensuel';
export type PayBilling = 'annuel' | 'semestriel';
export const PAY_BILLINGS: PayBilling[] = ['annuel', 'semestriel'];

export const BILLING_MONTHS: Record<Billing, number> = { annuel: 12, semestriel: 6, pilote: OFFER.pilotMonths, mensuel: 1 };
export const BILLING_LABEL: Record<Billing, string> = { annuel: '12 mois', semestriel: '6 mois', pilote: 'pilote de 3 mois', mensuel: '1 mois' };
/** Durée en toutes lettres, pour la facture. */
export const BILLING_WORDS: Record<Billing, string> = { annuel: 'douze mois', semestriel: 'six mois', pilote: 'trois mois', mensuel: 'un mois' };

export const METIER_PAYE_LABEL: Record<MetierPaye, string> = { vtc: 'Chauffeurs VTC', tourisme: 'Excursions et navettes' };
export const OFFRE_LABEL: Record<Offre, string> = { metiers: 'Yoon Fleet', entreprise: 'Flotte d’entreprise' };

/**
 * Tarif propre à un client, posé par l'équipe dans la console (prix fondateurs accordés à la
 * main, exception SDT). Prix HT par mois sur 12 mois ; le semestriel garde la majoration.
 */
export interface CustomTariff {
  vehicleMonthHt?: number | null;
  metierMonthHt?: Partial<Record<MetierPaye, number>> | null;
  /** Métiers inclus sans supplément (SDT : excursions). */
  included?: MetierPaye[] | null;
  /** Fin du tarif ; au-delà, la grille normale s'applique. null = sans fin. */
  until?: string | null;
  note?: string | null;
  /** L'équipe suit ce client à la main : aucun rappel automatique (SDT). */
  noReminders?: boolean | null;
}

export function tariffActive(t: CustomTariff | null | undefined, now: Date): t is CustomTariff {
  return !!t && (!t.until || Date.parse(t.until) > now.getTime());
}

/** Prix unitaire HT par mois pour une durée (le semestriel est majoré, arrondi à l'unité). */
export function unitFor(baseMonthHt: number, billing: Billing): number {
  return billing === 'semestriel' ? Math.round(baseMonthHt * (1 + OFFER.semestrielMarkup)) : baseMonthHt;
}

export interface OfferLine {
  kind: 'vehicule' | 'metier' | 'mise_en_service';
  metier?: MetierPaye;
  label: string;
  qty: number;
  unitMonthHt: number; // prix unitaire HT par mois, pour cette durée
  months: number;
  totalHt: number;
  included?: boolean; // métier inclus par le tarif du client
}

export interface OfferQuote {
  offre: Offre;
  billing: Billing;
  months: number;
  vehicles: number; // demandés
  billedVehicles: number; // après le minimum
  metiers: MetierPaye[]; // facturés (inclus compris)
  lines: OfferLine[];
  perMonthHt: number; // total HT par mois
  totalHt: number; // total HT de la période
  onQuote: boolean; // au-delà de 100 véhicules : sur devis
}

export interface OfferInput {
  offre?: Offre;
  vehicles: number;
  metiers?: MetierPaye[];
  billing: Billing;
  tariff?: CustomTariff | null;
  now?: Date;
}

/** Prix d'une période : (véhicules facturés × prix du véhicule + forfaits des métiers) × durée. */
export function offerQuote(input: OfferInput): OfferQuote {
  const offre: Offre = input.offre ?? 'metiers';
  const billing = input.billing;
  const months = BILLING_MONTHS[billing];
  const n = Math.max(0, Math.floor(Number.isFinite(input.vehicles) ? input.vehicles : 0));
  const billedVehicles = billing === 'pilote' ? Math.max(n, OFFER.pilotVehicles) : Math.max(n, OFFER.minVehicles);
  const t = tariffActive(input.tariff, input.now ?? new Date()) ? input.tariff : null;
  const lines: OfferLine[] = [];

  const vBase = offre === 'entreprise' ? OFFER.entrepriseVehicleMonthHt : t?.vehicleMonthHt ?? OFFER.vehicleMonthHt;
  const vUnit = unitFor(vBase, billing);
  const full = Math.min(billedVehicles, OFFER.volumeThreshold);
  const extra = Math.max(0, billedVehicles - OFFER.volumeThreshold);
  const vehicleMonth = full * vUnit + Math.round(extra * vUnit * (1 - OFFER.volumeDiscount));
  lines.push({
    kind: 'vehicule',
    label: offre === 'entreprise' ? 'Flotte d’entreprise, par véhicule' : 'Véhicule, location comprise',
    qty: billedVehicles, unitMonthHt: vUnit, months, totalHt: vehicleMonth * months,
  });

  const metiers = offre === 'entreprise' ? [] : METIERS_PAYES.filter((m) => (input.metiers ?? []).includes(m));
  for (const m of metiers) {
    const included = !!t?.included?.includes(m);
    const base = billedVehicles >= OFFER.largeFleetFrom ? OFFER.metierMonthHtLarge : t?.metierMonthHt?.[m] ?? OFFER.metierMonthHt[m];
    const unit = included ? 0 : unitFor(base, billing);
    lines.push({ kind: 'metier', metier: m, label: `Métier ${METIER_PAYE_LABEL[m]}, au forfait`, qty: 1, unitMonthHt: unit, months, totalHt: unit * months, included });
  }
  lines.push({ kind: 'mise_en_service', label: 'Mise en service (installation et configuration)', qty: 1, unitMonthHt: 0, months, totalHt: OFFER.setupFeeHt });

  const perMonthHt = vehicleMonth + lines.filter((l) => l.kind === 'metier').reduce((s, l) => s + l.unitMonthHt, 0);
  const totalHt = lines.reduce((s, l) => s + l.totalHt, 0);
  return { offre, billing, months, vehicles: n, billedVehicles, metiers, lines, perMonthHt, totalHt, onQuote: billedVehicles > OFFER.quoteLimit };
}

/** Prix « par véhicule et par jour » sur l'annuel (≈ 117 FCFA), pour les textes. */
export function perVehicleDay(): number {
  return Math.round(OFFER.vehicleMonthHt / 30);
}

// ---------------------------------------------------------------- anciennes formules (historique)

/** Formules d'avant janvier 2027 : plus proposées, gardées pour lire l'historique et les abonnements en cours. */
export const LEGACY_PLAN_LABEL: Record<Plan, string> = { essentiel: 'Essentiel', pro: 'Pro', entreprise: 'Entreprise' };
