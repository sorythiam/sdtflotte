import type {
  Maintenance,
  Payment,
  Rate,
  Reservation,
  Vehicle,
  VehicleStatus,
} from './types';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Les réservations qui bloquent encore le véhicule. */
export const ACTIVE_STATUSES = ['reservee', 'en_cours'] as const;

export function isActive(r: Pick<Reservation, 'status'>): boolean {
  return (ACTIVE_STATUSES as readonly string[]).includes(r.status);
}

/** Deux intervalles [début, fin[ se chevauchent. Un retour à 12:00 et un départ à 12:00 ne se chevauchent pas. */
export function overlaps(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return Date.parse(aStart) < Date.parse(bEnd) && Date.parse(bStart) < Date.parse(aEnd);
}

/** Nombre de jours facturés : toute journée entamée est due, minimum 1. */
export function billedDays(start: string, end: string): number {
  const ms = Date.parse(end) - Date.parse(start);
  if (!(ms > 0)) return 0;
  return Math.max(1, Math.ceil(ms / DAY_MS));
}

/** Prix journalier selon la durée : tarif jour, semaine (7 j et plus) ou mois (30 j et plus). */
export function dailyRateFor(rate: Rate, days: number, withDriver: boolean): number {
  const base = days >= 30 ? rate.monthly : days >= 7 ? rate.weekly : rate.daily;
  return base + (withDriver ? rate.driverDaily : 0);
}

export interface Quote {
  days: number;
  dailyRate: number;
  total: number;
  caution: number;
  kmIncluded: number;
}

export function quote(rate: Rate, start: string, end: string, withDriver: boolean): Quote {
  const days = billedDays(start, end);
  const dailyRate = dailyRateFor(rate, days, withDriver);
  return {
    days,
    dailyRate,
    total: days * dailyRate,
    caution: rate.caution,
    kmIncluded: days * rate.kmPerDay,
  };
}

export interface Conflict {
  kind: 'reservation' | 'maintenance' | 'retard';
  id: string;
  label: string;
  start: string;
  end: string;
  /** Bloquant : la période est refusée. Sinon : simple avertissement (véhicule en retard, départ lointain). */
  blocking: boolean;
}

/**
 * Véhicule pas encore rendu (location en cours dont le retour prévu est passé) :
 * un départ demandé dans moins de ce délai est refusé ; au-delà, il est seulement signalé.
 */
export const RETARD_BLOCK_HOURS = 24;

const fmtReturn = (iso: string) => {
  const d = new Date(iso);
  const day = d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  const h = d.getHours();
  const m = d.getMinutes();
  return `${day} à ${h} h${m ? ` ${String(m).padStart(2, '0')}` : ''}`;
};

/** Message d'une location en retard qui occupe encore le véhicule. */
export function retardMessage(c: Conflict): string {
  return c.blocking
    ? `Pas encore rentré : retour prévu le ${fmtReturn(c.end)} (${c.label})`
    : 'Ce véhicule est en retard. Vérifiez son retour avant le départ.';
}

/**
 * Ce qui empêche (ou rend risqué) de louer ce véhicule sur cette période.
 * Avec `now` : une location en cours et en retard occupe le véhicule jusqu'à maintenant (type « retard »).
 */
export function findConflicts(
  vehicleId: string,
  start: string,
  end: string,
  reservations: Reservation[],
  maintenances: Maintenance[],
  ignoreReservationId?: string,
  departures: { id: string; number: string; label: string; vehicleId: string | null; status: string; start: string; end: string }[] = [],
  now?: Date,
): Conflict[] {
  const out: Conflict[] = [];
  // Excursion ou navette à laquelle le véhicule est affecté.
  for (const d of departures) {
    if (d.vehicleId !== vehicleId || (d.status !== 'ouverte' && d.status !== 'confirmee')) continue;
    if (overlaps(start, end, d.start, d.end)) out.push({ kind: 'reservation', id: d.id, label: `${d.label} (${d.number})`, start: d.start, end: d.end, blocking: true });
  }
  for (const r of reservations) {
    if (r.vehicleId !== vehicleId || r.id === ignoreReservationId || !isActive(r)) continue;
    if (overlaps(start, end, r.start, r.end)) {
      out.push({ kind: 'reservation', id: r.id, label: r.number, start: r.start, end: r.end, blocking: true });
    } else if (now && r.status === 'en_cours' && Date.parse(r.end) <= now.getTime() && Date.parse(start) >= Date.parse(r.end)) {
      // Retour prévu passé, véhicule pas rendu : il n'est pas libre tant que le retour n'est pas enregistré.
      const blocking = Date.parse(start) - now.getTime() < RETARD_BLOCK_HOURS * 3600_000;
      out.push({ kind: 'retard', id: r.id, label: r.number, start: r.start, end: r.end, blocking });
    }
  }
  for (const m of maintenances) {
    if (m.vehicleId !== vehicleId) continue;
    if (overlaps(start, end, m.start, m.end)) {
      out.push({ kind: 'maintenance', id: m.id, label: m.label, start: m.start, end: m.end, blocking: true });
    }
  }
  return out;
}

/** Les conflits qui refusent la période. */
export const blocking = (cs: Conflict[]) => cs.filter((c) => c.blocking);

/** Statut du véhicule à l'instant donné, déduit des locations et entretiens. */
export function vehicleStatusAt(
  v: Vehicle,
  now: Date,
  reservations: Reservation[],
  maintenances: Maintenance[],
  departures: { vehicleId: string | null; status: string; start: string; end: string }[] = [],
): VehicleStatus {
  if (v.outOfService) return 'hors_service';
  const t = now.getTime();
  const inMaintenance = maintenances.some(
    (m) => m.vehicleId === v.id && Date.parse(m.start) <= t && t < Date.parse(m.end),
  );
  if (inMaintenance) return 'maintenance';
  const rented = reservations.some(
    (r) =>
      r.vehicleId === v.id &&
      (r.status === 'en_cours' ||
        (r.status === 'reservee' && Date.parse(r.start) <= t && t < Date.parse(r.end))),
  );
  const onTrip = departures.some((d) => d.vehicleId === v.id && (d.status === 'ouverte' || d.status === 'confirmee') && Date.parse(d.start) <= t && t < Date.parse(d.end));
  return rented || onTrip ? 'loue' : 'disponible';
}

/** Une location en cours dont la date de retour est passée. */
export function isLate(r: Reservation, now: Date): boolean {
  return r.status === 'en_cours' && Date.parse(r.end) < now.getTime();
}

export function lateDays(r: Reservation, now: Date): number {
  if (!isLate(r, now)) return 0;
  return Math.ceil((now.getTime() - Date.parse(r.end)) / DAY_MS);
}

/** Ce qui reste à payer sur la location et les frais (hors caution). */
/**
 * Reste à payer sur la location et les frais (hors caution). Avec les factures, la base est leur
 * total TTC (avoirs déduits) ; sans facture, le montant de la réservation.
 */
export function balanceDue(r: Reservation, payments: Payment[], invoices: { reservationId: string | null; totalTtc: number }[] = []): number {
  const mine = payments.filter((p) => p.reservationId === r.id && p.status === 'paye');
  const paid =
    mine.filter((p) => p.kind === 'acompte' || p.kind === 'solde' || p.kind === 'frais').reduce((s, p) => s + p.amount, 0) -
    mine.filter((p) => p.kind === 'remboursement').reduce((s, p) => s + p.amount, 0);
  const inv = invoices.filter((i) => i.reservationId === r.id);
  const owed = inv.length ? inv.reduce((s, i) => s + i.totalTtc, 0) : r.total + (r.fees ?? 0);
  return Math.max(0, owed - paid);
}

export function cautionHeld(reservationId: string, payments: Payment[]): number {
  const mine = payments.filter((p) => p.reservationId === reservationId && p.status === 'paye');
  const inn = mine.filter((p) => p.kind === 'caution').reduce((s, p) => s + p.amount, 0);
  const out = mine
    .filter((p) => p.kind === 'remboursement_caution')
    .reduce((s, p) => s + p.amount, 0);
  return Math.max(0, inn - out);
}

export interface ExpiryAlert {
  vehicleId: string;
  document: 'assurance' | 'visite technique' | 'vignette';
  date: string;
  daysLeft: number;
}

/** Documents expirés ou qui expirent dans `withinDays` jours. */
export function expiryAlerts(vehicles: Vehicle[], now: Date, withinDays = 30): ExpiryAlert[] {
  const out: ExpiryAlert[] = [];
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  for (const v of vehicles) {
    const docs: [ExpiryAlert['document'], string | null][] = [
      ['assurance', v.insuranceExpiry],
      ['visite technique', v.inspectionExpiry],
      ['vignette', v.vignetteExpiry],
    ];
    for (const [document, date] of docs) {
      if (!date) continue;
      const daysLeft = Math.round((Date.parse(date + 'T00:00:00Z') - today) / DAY_MS);
      if (daysLeft <= withinDays) out.push({ vehicleId: v.id, document, date, daysLeft });
    }
  }
  return out.sort((a, b) => a.daysLeft - b.daysLeft);
}

/** Numéro de contrat suivant pour l'année : CT-2026-0001. */
export function nextContractNumber(existing: string[], year: number): string {
  const prefix = `CT-${year}-`;
  const max = existing
    .filter((n) => n.startsWith(prefix))
    .map((n) => parseInt(n.slice(prefix.length), 10))
    .filter((n) => Number.isFinite(n))
    .reduce((a, b) => Math.max(a, b), 0);
  return prefix + String(max + 1).padStart(4, '0');
}

/** Taux d'occupation : véhicules loués / véhicules en service. */
export function occupancy(statuses: VehicleStatus[]): number {
  const inService = statuses.filter((s) => s !== 'hors_service').length;
  if (inService === 0) return 0;
  return statuses.filter((s) => s === 'loue').length / inService;
}

export interface ReturnInput {
  mileageIn: number;
  fuelQuartersMissing: number; // 0 à 4
  fuelQuarterPrice: number;
  damages: number;
  returnedAt: string;
}

export interface ReturnFees {
  kmDriven: number;
  kmExtra: number;
  kmFee: number;
  fuelFee: number;
  lateDays: number;
  lateFee: number;
  damages: number;
  total: number;
}

/** Frais complémentaires au retour : kilomètres en plus, carburant manquant, retard, dégâts. */
export function returnFees(r: Reservation, rate: Rate | undefined, input: ReturnInput): ReturnFees {
  const kmDriven = Math.max(0, input.mileageIn - (r.mileageOut ?? input.mileageIn));
  const included =
    r.formula === 'forfait' ? null : r.formula === 'demi_journee' ? Math.round((rate?.kmPerDay ?? 0) / 2) : billedDays(r.start, r.end) * (rate?.kmPerDay ?? 0);
  const kmExtra = rate && included !== null ? Math.max(0, kmDriven - included) : 0;
  const kmFee = kmExtra * (rate?.extraKm ?? 0);
  // Carburant inclus dans le prix : rien à refacturer.
  const fuelFee = r.fuelIncluded ? 0 : Math.max(0, Math.min(4, input.fuelQuartersMissing)) * input.fuelQuarterPrice;
  // Une heure de tolérance, puis chaque journée entamée de retard est due au tarif du contrat.
  const lateMs = Date.parse(input.returnedAt) - Date.parse(r.end) - 60 * 60 * 1000;
  const late = lateMs > 0 ? Math.ceil(lateMs / DAY_MS) : 0;
  const lateFee = late * r.dailyRate;
  const damages = Math.max(0, input.damages);
  return { kmDriven, kmExtra, kmFee, fuelFee, lateDays: late, lateFee, damages, total: kmFee + fuelFee + lateFee + damages };
}

/** Autre location du même véhicule encore en cours : les clés ne peuvent pas être remises. */
export function vehicleStillOut(vehicleId: string, reservations: Reservation[], exceptId: string): Reservation | undefined {
  return reservations.find((x) => x.vehicleId === vehicleId && x.id !== exceptId && x.status === 'en_cours');
}

export const stillOutMessage = (other: Reservation) =>
  `Ce véhicule n’est pas encore rentré de la location ${other.number}. Enregistrez son retour avant de remettre les clés.`;
