// Carburant : consommation plein à plein, coût au kilomètre, cartes carburant et alertes.
// Calcul pur, partagé entre la page Carburant, les alertes et les tests.

import type { Expense, ExpensePayment, Fuel, FuelCard } from './types';

export const PAYMENTS: [ExpensePayment, string][] = [
  ['especes', 'Espèces'],
  ['carte_carburant', 'Carte carburant'],
  ['mobile_money', 'Mobile money'],
  ['virement', 'Virement'],
  ['autre', 'Autre'],
];
export const paymentLabel = Object.fromEntries(PAYMENTS) as Record<ExpensePayment, string>;

/** Carburant mis à la pompe : gasoil ou essence (un hybride roule à l'essence). */
export type Grade = 'gasoil' | 'essence';
export const gradeOf = (fuel: Fuel | undefined): Grade | null => (fuel === 'diesel' ? 'gasoil' : fuel === 'essence' || fuel === 'hybride' ? 'essence' : null);
export const gradeLabel: Record<Grade, string> = { gasoil: 'Gasoil', essence: 'Essence' };

export interface GradeTotal {
  grade: Grade;
  amount: number;
  liters: number;
  pricePerLiter: number | null; // prix moyen payé au litre, sur les pleins avec litres
  km: number;
  per100: number | null;
}

/** Totaux par carburant : les prix du gasoil et de l'essence diffèrent, on ne les mélange pas. */
export function byGrade(lines: FuelLine[], fuelOf: (vehicleId: string) => Fuel | undefined): GradeTotal[] {
  const out: GradeTotal[] = [];
  for (const grade of ['gasoil', 'essence'] as Grade[]) {
    const ls = lines.filter((l) => gradeOf(fuelOf(l.vehicleId)) === grade);
    if (!ls.length) continue;
    const liters = ls.reduce((n, l) => n + l.liters, 0);
    const paid = ls.reduce((n, l) => n + (l.pricePerLiter ?? 0) * l.liters, 0);
    const measured = ls.filter((l) => l.per100 != null);
    const km = measured.reduce((n, l) => n + l.km, 0);
    const segL = measured.reduce((n, l) => n + ((l.per100 ?? 0) * l.km) / 100, 0);
    out.push({ grade, amount: ls.reduce((n, l) => n + l.amount, 0), liters: round2(liters), pricePerLiter: liters ? Math.round(paid / liters) : null, km, per100: km ? round1((segL / km) * 100) : null });
  }
  return out;
}

/** Écart au-delà duquel une consommation est jugée anormale (+25 % sur la moyenne du véhicule). */
export const ANOMALY_RATIO = 1.25;
/** Nombre de mesures précédentes nécessaires avant de juger une consommation. */
export const MIN_HISTORY = 3;
const MAX_SEGMENT_KM = 5000;

/** Une mesure : distance parcourue entre deux pleins complets et carburant mis pour la parcourir. */
export interface FuelSegment {
  vehicleId: string;
  fromKm: number;
  toKm: number;
  km: number;
  liters: number;
  amount: number;
  date: string; // date du plein qui clôt la mesure
  per100: number; // litres aux 100 km
}

const isFuel = (e: Expense) => e.kind === 'carburant';
const liters = (e: Expense) => (e.liters == null ? null : Number(e.liters));

/**
 * Mesures plein à plein d'un véhicule. Une mesure va d'un plein complet au plein complet suivant :
 * le carburant consommé est la somme des litres mis après le premier plein, jusqu'au second inclus.
 * Un plein sans litres ou sans kilométrage, ou un kilométrage qui recule, coupe la chaîne.
 */
export function fuelSegments(expenses: Expense[], vehicleId: string): FuelSegment[] {
  const fills = expenses
    .filter((e) => isFuel(e) && e.vehicleId === vehicleId)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.mileage ?? 0) - (b.mileage ?? 0));
  const out: FuelSegment[] = [];
  let anchor: Expense | null = null;
  let accL = 0;
  let accAmount = 0;
  for (const f of fills) {
    const l = liters(f);
    if (l == null || f.mileage == null) {
      anchor = null;
      continue;
    }
    if (anchor && f.mileage <= (anchor.mileage ?? 0)) {
      anchor = f.fullTank === false ? null : f;
      accL = 0;
      accAmount = 0;
      continue;
    }
    if (!anchor) {
      if (f.fullTank !== false) {
        anchor = f;
        accL = 0;
        accAmount = 0;
      }
      continue;
    }
    accL += l;
    accAmount += f.amount;
    if (f.fullTank !== false) {
      const km = f.mileage - (anchor.mileage ?? 0);
      if (km > 0 && km <= MAX_SEGMENT_KM && accL > 0) {
        out.push({ vehicleId, fromKm: anchor.mileage ?? 0, toKm: f.mileage, km, liters: round2(accL), amount: accAmount, date: f.date, per100: round1((accL / km) * 100) });
      }
      anchor = f;
      accL = 0;
      accAmount = 0;
    }
  }
  return out;
}

/** Kilométrages incohérents : un plein dont le compteur est inférieur ou égal au plein précédent. */
export function mileageIssues(expenses: Expense[], vehicleId: string): Expense[] {
  const fills = expenses
    .filter((e) => isFuel(e) && e.vehicleId === vehicleId && e.mileage != null)
    .sort((a, b) => a.date.localeCompare(b.date));
  const bad: Expense[] = [];
  for (let i = 1; i < fills.length; i++) {
    if ((fills[i].mileage ?? 0) < (fills[i - 1].mileage ?? 0)) bad.push(fills[i]);
  }
  return bad;
}

export interface FuelLine {
  vehicleId: string;
  amount: number; // dépenses de carburant sur la période
  liters: number; // litres achetés sur la période
  fills: number;
  km: number; // distance mesurée plein à plein sur la période
  per100: number | null; // litres aux 100 km
  costPerKm: number | null;
  pricePerLiter: number | null;
  missingLiters: number; // pleins sans litres ou sans kilométrage : à compléter pour mesurer
}

/** Synthèse par véhicule pour une période [from, to] (dates AAAA-MM-JJ incluses). */
export function fuelByVehicle(expenses: Expense[], vehicleIds: string[], from: string, to: string): FuelLine[] {
  return vehicleIds.map((vehicleId) => {
    const inPeriod = expenses.filter((e) => isFuel(e) && e.vehicleId === vehicleId && e.date >= from && e.date <= to);
    const segs = fuelSegments(expenses, vehicleId).filter((s) => s.date >= from && s.date <= to);
    const km = segs.reduce((n, s) => n + s.km, 0);
    const segL = segs.reduce((n, s) => n + s.liters, 0);
    const segAmount = segs.reduce((n, s) => n + s.amount, 0);
    const amount = inPeriod.reduce((n, e) => n + e.amount, 0);
    const withL = inPeriod.filter((e) => liters(e) != null);
    const l = withL.reduce((n, e) => n + (liters(e) ?? 0), 0);
    const amountWithL = withL.reduce((n, e) => n + e.amount, 0);
    return {
      vehicleId,
      amount,
      liters: round2(l),
      fills: inPeriod.length,
      km,
      per100: km > 0 ? round1((segL / km) * 100) : null,
      costPerKm: km > 0 ? Math.round(segAmount / km) : null,
      pricePerLiter: l > 0 ? Math.round(amountWithL / l) : null,
      missingLiters: inPeriod.filter((e) => liters(e) == null || e.mileage == null).length,
    };
  });
}

export interface FuelAnomaly {
  vehicleId: string;
  segment: FuelSegment;
  usual: number; // consommation habituelle (médiane des mesures précédentes)
  excess: number; // écart en %
}

/** Dernière mesure du véhicule nettement au-dessus de sa consommation habituelle. */
export function fuelAnomaly(expenses: Expense[], vehicleId: string): FuelAnomaly | null {
  const segs = fuelSegments(expenses, vehicleId);
  if (segs.length < MIN_HISTORY + 1) return null;
  const last = segs[segs.length - 1];
  const usual = median(segs.slice(0, -1).slice(-10).map((s) => s.per100));
  if (usual <= 0 || last.per100 < usual * ANOMALY_RATIO) return null;
  return { vehicleId, segment: last, usual, excess: Math.round((last.per100 / usual - 1) * 100) };
}

/** Dépense d'une carte sur un mois (AAAA-MM). */
export function cardSpend(expenses: Expense[], cardId: string, month: string): number {
  return expenses.filter((e) => e.fuelCardId === cardId && e.date.startsWith(month)).reduce((n, e) => n + e.amount, 0);
}

/** Carte proposée par défaut pour un plein : celle du véhicule, sinon celle du chauffeur. */
export function defaultCard(cards: FuelCard[], vehicleId: string, driverId?: string | null): FuelCard | null {
  const active = cards.filter((c) => c.active);
  return active.find((c) => c.vehicleId === vehicleId) ?? (driverId ? active.find((c) => c.driverId === driverId) : undefined) ?? null;
}

export const cardName = (c: FuelCard) => `${c.provider} ···· ${c.last4}${c.label ? ` · ${c.label}` : ''}`;

/** Contrôles de saisie d'une carte ; renvoie le message d'erreur ou null. */
export function validateFuelCard(c: Omit<FuelCard, 'id' | 'createdAt'>): string | null {
  if (!c.provider.trim()) return 'Indiquez le fournisseur de la carte.';
  if (c.provider.length > 60) return 'Nom du fournisseur trop long.';
  if (!/^\d{4}$/.test(c.last4)) return 'Indiquez les 4 derniers chiffres de la carte, pas le numéro complet.';
  if ((c.label ?? '').length > 100) return 'Libellé trop long (100 caractères maximum).';
  if (c.monthlyLimit != null && (!Number.isInteger(c.monthlyLimit) || c.monthlyLimit <= 0)) return 'Le plafond mensuel doit être un nombre entier positif.';
  return null;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;
