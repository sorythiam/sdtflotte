// Abonnement Yoon Fleet en libre-service : état du compte, métiers actifs, montant à payer
// et période couverte. Le même code tourne dans le navigateur (affichage) et dans la
// fonction serveur qui crée le paiement (montant qui fait foi).

import { BILLING_LABEL, BILLING_MONTHS, LEGACY_PLAN_LABEL, METIER_PAYE_LABEL, OFFER, offerQuote, tariffActive, type Billing, type CustomTariff, type MetierPaye, type Offre, type OfferLine, type PayBilling } from './pricing';
import { CURRENCIES, saasPrice, type CurrencyCode } from './currency';
import type { Organization, Plan } from './types';

const DAY = 86400000;

/** Jours accordés après l'échéance avant que le compte passe en lecture seule. */
export const GRACE_DAYS = 7;
/** Essai gratuit : durée et nombre de véhicules (la base applique les mêmes valeurs, migration 035). */
export const TRIAL_DAYS = 20;
export const TRIAL_VEHICLES = 5;
/** Bandeau de renouvellement dans l'application, quelle que soit la durée payée. */
export const RENEWAL_BANNER_DAYS = 15;
/** Rappels de renouvellement par e-mail, en jours avant l'échéance. */
export const RENEWAL_REMINDER_DAYS = [30, 15, 3];
/** Adresse d'envoi des rappels de renouvellement et des confirmations de paiement. */
export const BILLING_FROM = 'Yoon Fleet <sales@yoonfleet.com>';
/** Compte équipe seul autorisé à poser un tarif par client. */
export const TEAM_EMAIL = 'contact@yoonfleet.com';
/** TVA sur l'abonnement : taux normal du pays de la société éditrice. */
export const SAAS_VAT_RATE = 18;
/** Montant minimum d'un paiement en ligne (FCFA). */
export const MIN_PAYMENT = 200;

export type SubState = 'essai' | 'actif' | 'a_renouveler' | 'grace' | 'bloque' | 'offert';

export interface SubStatus {
  state: SubState;
  until: string | null; // fin de l'essai ou de la période payée
  daysLeft: number | null; // négatif après l'échéance
  graceEnds: string | null;
}

type OrgBilling = Pick<Organization, 'trialEndsAt' | 'paidUntil' | 'billingCycle'> &
  Partial<Pick<Organization, 'vtcUntil' | 'tourismeUntil' | 'offre' | 'metierTrials'>>;

// ---------------------------------------------------------------- métiers

/**
 * Un métier payant est-il utilisable ? Oui pendant l'essai et un accès offert, s'il est payé
 * (même échéance que l'abonnement) ou pendant son essai de 7 jours. Un abonnement d'avant
 * janvier 2027 garde ses anciennes règles jusqu'à son échéance : excursions comprises, VTC en option.
 */
export function metierActive(org: OrgBilling, m: MetierPaye, now: Date, demo = false): boolean {
  if (demo) return true;
  const until = m === 'vtc' ? org.vtcUntil : org.tourismeUntil;
  if (until && Date.parse(until) > now.getTime()) return true;
  const trial = org.metierTrials?.[m];
  if (trial && Date.parse(trial) > now.getTime()) return true;
  const s = subscriptionStatus(org, now);
  if (s.state === 'essai' || s.state === 'offert') return true;
  if (s.state === 'bloque' || !org.paidUntil) return false;
  if (!org.offre) return m === 'tourisme' || !org.billingCycle; // ancienne grille
  return false;
}

/** Module Chauffeurs VTC utilisable (raccourci historique). */
export function vtcModuleActive(org: OrgBilling, now: Date, demo = false): boolean {
  return metierActive(org, 'vtc', now, demo);
}

/** Un nouveau métier peut-il s'essayer 7 jours ? Seulement sur un compte payant, une seule fois, s'il n'est pas déjà actif. */
export function canTryMetier(org: OrgBilling, m: MetierPaye, now: Date): boolean {
  const s = subscriptionStatus(org, now);
  if (!org.paidUntil || !['actif', 'a_renouveler', 'grace'].includes(s.state)) return false;
  if (org.metierTrials?.[m]) return false;
  return !metierActive(org, m, now);
}

/** Métiers payés à reprendre au renouvellement : ceux de l'abonnement, plus ceux qui sont actifs. */
export function metiersPayes(org: OrgBilling & Partial<Pick<Organization, 'metiersPayes'>>): MetierPaye[] {
  return (org.metiersPayes ?? []).filter((m): m is MetierPaye => m === 'vtc' || m === 'tourisme');
}

// ---------------------------------------------------------------- paiements

export type BillingItem = 'abonnement' | 'ajout' | 'vtc';
export type SubPaymentStatus = 'en_attente' | 'payee' | 'echouee' | 'annulee';

/** Paiement d'abonnement par le loueur à Yoon Fleet. */
export interface SubscriptionPayment {
  id: string;
  item?: BillingItem; // abonnement (défaut), ajout en cours de période, ou ancien module VTC
  plan: Plan;
  offre?: Offre | null; // null : paiement d'avant janvier 2027
  metiers?: MetierPaye[];
  lines?: OfferLine[] | null; // détail facturé : véhicules, métiers, prix unitaires
  vehicles: number; // véhicules facturés (minimum compris)
  billing: Billing;
  baseHt: number; // prix de la période, avant avoir
  creditHt: number; // avoir (ajout en cours de période : configuration actuelle au prorata)
  amountHt: number;
  vatRate: number;
  vat: number;
  amountTtc: number;
  provider: string; // bictorys, paydunya, simulation, manuel
  status: SubPaymentStatus;
  periodStart: string | null; // fixée au paiement
  periodEnd: string | null;
  invoiceNumber: string | null; // YF-2026-0001, attribué au paiement
  paidAt: string | null;
  createdBy: string | null;
  createdAt: string;
}

/** Où en est l'abonnement d'une entreprise. */
export function subscriptionStatus(org: Pick<Organization, 'trialEndsAt' | 'paidUntil' | 'billingCycle'>, now: Date): SubStatus {
  const end = org.paidUntil ?? org.trialEndsAt ?? null;
  if (!end) return { state: 'offert', until: null, daysLeft: null, graceEnds: null };
  const ms = Date.parse(end) - now.getTime();
  const daysLeft = Math.ceil(ms / DAY);
  const graceEnds = new Date(Date.parse(end) + GRACE_DAYS * DAY).toISOString();
  let state: SubState;
  if (ms >= 0) {
    if (!org.paidUntil) state = 'essai';
    else state = daysLeft <= (org.billingCycle === 'mensuel' ? 5 : RENEWAL_BANNER_DAYS) ? 'a_renouveler' : 'actif';
  } else state = now.getTime() < Date.parse(graceEnds) ? 'grace' : 'bloque';
  return { state, until: end, daysLeft, graceEnds };
}

/** Ajoute des mois à une date en restant sur le même jour du mois ; sinon le dernier jour du mois. */
export function addMonths(fromIso: string, months: number): string {
  const d = new Date(fromIso);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString();
}

/** Ajoute une période payée (12, 6, 3 ou 1 mois) à une date. */
export function addPeriod(fromIso: string, billing: Billing): string {
  return addMonths(fromIso, BILLING_MONTHS[billing]);
}

export interface CheckoutQuote {
  item: 'abonnement' | 'ajout';
  offre: Offre;
  plan: Plan; // valeur technique enregistrée (droits, quotas) ; jamais affichée
  billing: Billing;
  vehicles: number; // facturés
  metiers: MetierPaye[];
  lines: OfferLine[];
  perMonthHt: number;
  baseHt: number;
  creditHt: number;
  amountHt: number;
  vatRate: number;
  vat: number;
  amountTtc: number;
  periodStart: string;
  periodEnd: string;
  error: string | null; // raison pour laquelle on ne peut pas payer
}

/** Formule technique enregistrée pour une offre (utilisateurs illimités). */
export const planForOffre = (o: Offre): Plan => (o === 'entreprise' ? 'entreprise' : 'pro');

const vatOf = (ht: number, rate: number) => Math.round((ht * rate) / 100);

export interface PeriodInput {
  offre?: Offre;
  vehicles: number;
  metiers: MetierPaye[];
  billing: Billing;
}

/**
 * Paiement d'une période de 6 ou 12 mois (premier paiement ou renouvellement). Elle commence
 * à l'échéance en cours si le compte est encore couvert, sinon le jour du paiement :
 * on ne paie jamais deux fois le même temps.
 */
export function checkoutQuote(
  input: PeriodInput,
  current: { paidUntil: string | null; tariff?: CustomTariff | null },
  now: Date,
  vatRate = 0,
  opts: { staff?: boolean } = {},
): CheckoutQuote {
  const offre = input.offre ?? 'metiers';
  const q = offerQuote({ offre, vehicles: input.vehicles, metiers: input.metiers, billing: input.billing, tariff: current.tariff, now });
  const start = current.paidUntil && Date.parse(current.paidUntil) > now.getTime() ? new Date(current.paidUntil).toISOString() : now.toISOString();
  let error: string | null = null;
  if (input.billing === 'mensuel') error = 'Le paiement au mois n’existe plus : choisissez 6 ou 12 mois.';
  else if (!opts.staff && input.billing === 'pilote') error = 'Le pilote se met en place avec l’équipe Yoon Fleet.';
  else if (offre === 'entreprise' && input.billing === 'semestriel') error = 'La flotte d’entreprise se souscrit pour 12 mois.';
  else if (offre === 'entreprise' && !opts.staff) error = 'La flotte d’entreprise se souscrit sur devis : demandez-le, l’équipe vous envoie le lien de paiement.';
  else if (!(input.vehicles >= 1)) error = 'Indiquez votre nombre de véhicules.';
  else if (q.onQuote) error = 'Au-delà de 100 véhicules, l’abonnement se fait sur devis : écrivez-nous et un conseiller vous fait une offre.';
  const vat = vatOf(q.totalHt, vatRate);
  return {
    item: 'abonnement', offre, plan: planForOffre(offre), billing: input.billing, vehicles: q.billedVehicles, metiers: q.metiers, lines: q.lines,
    perMonthHt: q.perMonthHt, baseHt: q.totalHt, creditHt: 0, amountHt: q.totalHt, vatRate, vat, amountTtc: q.totalHt + vat,
    periodStart: start, periodEnd: addPeriod(start, input.billing), error,
  };
}

/**
 * Véhicules ou métier ajoutés en cours de période : la nouvelle configuration au prorata des
 * jours restants, moins la configuration actuelle au prorata (avoir). L'échéance ne bouge pas.
 * Une baisse attend le renouvellement, sans remboursement.
 */
export function changeQuote(
  input: { vehicles: number; metiers: MetierPaye[] },
  current: { paidUntil: string | null; billing: Billing | null | undefined; offre: Offre | null | undefined; vehicles: number; metiers: MetierPaye[]; tariff?: CustomTariff | null },
  now: Date,
  vatRate = 0,
): CheckoutQuote {
  const billing: Billing = current.billing && current.billing !== 'mensuel' ? current.billing : 'annuel';
  const offre: Offre = current.offre ?? 'metiers';
  const end = current.paidUntil ?? now.toISOString();
  const span = Date.parse(end) - Date.parse(addMonths(end, -BILLING_MONTHS[billing]));
  const left = Math.max(0, Date.parse(end) - now.getTime());
  const ratio = span > 0 ? Math.min(1, left / span) : 0;
  const next = offerQuote({ offre, vehicles: input.vehicles, metiers: input.metiers, billing, tariff: current.tariff, now });
  const prev = offerQuote({ offre, vehicles: current.vehicles, metiers: current.metiers, billing, tariff: current.tariff, now });
  const round100 = (x: number) => Math.round(x / 100) * 100;
  const baseHt = round100(next.totalHt * ratio);
  const creditHt = Math.min(baseHt, round100(prev.totalHt * ratio));
  const amountHt = baseHt - creditHt;
  const lines = next.lines.map((l) => ({ ...l, totalHt: round100(l.totalHt * ratio) }));
  let error: string | null = null;
  if (!current.paidUntil || left <= 0) error = 'Aucune période payée en cours : choisissez une durée de 6 ou 12 mois.';
  else if (!current.offre) error = 'Votre abonnement actuel suit l’ancienne grille : les changements se font à son renouvellement.';
  else if (next.onQuote) error = 'Au-delà de 100 véhicules, l’abonnement se fait sur devis : écrivez-nous.';
  else if (input.vehicles < current.vehicles || current.metiers.some((m) => !input.metiers.includes(m)))
    error = 'Une baisse du nombre de véhicules ou l’arrêt d’un métier est pris en compte au renouvellement, sans remboursement.';
  else if (amountHt + vatOf(amountHt, vatRate) < MIN_PAYMENT) error = 'Rien à payer : ajoutez des véhicules ou un métier.';
  const vat = vatOf(amountHt, vatRate);
  return {
    item: 'ajout', offre, plan: planForOffre(offre), billing, vehicles: next.billedVehicles, metiers: next.metiers, lines,
    perMonthHt: next.perMonthHt, baseHt, creditHt, amountHt, vatRate, vat, amountTtc: amountHt + vat,
    periodStart: now.toISOString(), periodEnd: end, error,
  };
}

/** Montants d'un devis dans la devise du compte (GNF, MRU), TVA recalculée pour rester juste. */
export function quoteInCurrency<T extends { baseHt: number; creditHt: number; amountHt: number; vatRate: number; vat: number; amountTtc: number }>(q: T, code: CurrencyCode): T {
  if (CURRENCIES[code].saasRate === 1) return q;
  const baseHt = saasPrice(q.baseHt, code);
  const creditHt = q.creditHt > 0 ? Math.min(baseHt, saasPrice(q.creditHt, code)) : 0;
  const amountHt = baseHt - creditHt;
  const vat = vatOf(amountHt, q.vatRate);
  return { ...q, baseHt, creditHt, amountHt, vat, amountTtc: amountHt + vat };
}

/** Tarif du client encore valable, pour l'affichage. */
export function activeTariff(org: Partial<Pick<Organization, 'tarif'>>, now: Date): CustomTariff | null {
  return tariffActive(org.tarif, now) ? org.tarif! : null;
}

export type { PayBilling };
export { OFFER };

export const subStateLabel: Record<SubState, [string, string]> = {
  essai: ['Essai gratuit', ''],
  actif: ['Abonnement actif', 'badge-success'],
  a_renouveler: ['À renouveler', 'badge-warning'],
  grace: ['Échéance dépassée', 'badge-danger'],
  bloque: ['Accès suspendu', 'badge-danger'],
  offert: ['Accès offert', 'badge-success'],
};

export const paymentStatusLabel: Record<SubPaymentStatus, [string, string]> = {
  en_attente: ['En attente', 'badge-muted'],
  payee: ['Payé', 'badge-success'],
  echouee: ['Échoué', 'badge-danger'],
  annulee: ['Annulé', 'badge-muted'],
};

/**
 * Émetteur des factures d'abonnement. La facture met en avant la marque ; la société
 * éditrice n'apparaît qu'en mention légale, en pied de page (obligatoire sur une facture).
 */
export const SAAS_ISSUER = {
  name: 'Yoon Fleet',
  website: 'www.yoonfleet.com',
  legalName: 'Tabibou Business Group SARL',
  address: 'Cité Palène, Yoff n° 65, Dakar, Sénégal',
  registration: 'RCCM SN.DKR.2022.B.29537 · NINEA 009664352',
  email: 'contact@yoonfleet.com',
};

/** Nom de l'offre du compte, pour l'affichage (jamais Essentiel, Pro ou Entreprise, sauf ancien abonnement en cours). */
export function offerName(org: Pick<Organization, 'plan' | 'paidUntil' | 'trialEndsAt'> & Partial<Pick<Organization, 'offre' | 'fleetMode'>>): string {
  if (org.offre === 'entreprise') return 'Flotte d’entreprise';
  if (org.offre) return 'Yoon Fleet';
  if (org.paidUntil) return `Ancienne formule ${LEGACY_PLAN_LABEL[org.plan]}`;
  if (org.trialEndsAt) return 'Essai gratuit';
  return org.fleetMode === 'interne' ? 'Flotte d’entreprise' : 'Yoon Fleet';
}

/** Désignation d'un paiement dans l'historique et sur la facture. */
export function paymentLabel(p: Pick<SubscriptionPayment, 'item' | 'offre' | 'plan' | 'vehicles' | 'metiers' | 'billing'>): string {
  if (p.item === 'vtc') return 'Module Chauffeurs VTC (ancienne offre)';
  const what = p.offre === 'entreprise' ? 'Flotte d’entreprise' : p.offre ? 'Yoon Fleet' : `Yoon Fleet, ancienne formule ${LEGACY_PLAN_LABEL[p.plan]}`;
  const mets = (p.metiers ?? []).map((m) => METIER_PAYE_LABEL[m]).join(', ');
  return `${p.item === 'ajout' ? 'Ajout en cours de période · ' : ''}${what} · ${p.vehicles} véhicules${mets ? ` · ${mets}` : ''} · ${BILLING_LABEL[p.billing]}`;
}
