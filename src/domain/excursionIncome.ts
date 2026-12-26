// Lot C : ce que les excursions et navettes rapportent à un véhicule. Une seule règle, partagée par
// la rentabilité, le relevé du propriétaire et les conseils du copilote, pour que le total soit le même partout.
import { departureMargin, invoicesOf, paidOnInvoice, type Departure, type DepartureBooking, type DeparturePayment } from './departures';
import type { Invoice } from './billing';
import type { Expense } from './types';

const DAY = 86400000;
const day = (t: number) => new Date(t).toISOString().slice(0, 10);

export interface ExcursionInput {
  departures?: Departure[];
  departure_bookings?: DepartureBooking[];
  departure_payments?: DeparturePayment[];
  invoices?: Invoice[];
}

export interface ExcursionIncome {
  count: number; // sorties faites avec le véhicule
  revenue: number; // encaissé : paiements des passagers, part des relevés d'hôtel réglés
  costs: number; // coûts saisis sur la sortie (fixes + par personne)
  days: number; // jours d'occupation (fractions comprises)
  intervals: [number, number][]; // périodes occupées, pour ne pas compter deux fois un jour partagé
  dayKeys: Set<string>; // jours des sorties qui ont des coûts fixes
}

/** Une sortie compte quand elle est faite : terminée, ou déjà passée sans être annulée. */
const done = (d: Departure, now: Date) => d.status === 'terminee' || (d.status !== 'annulee' && Date.parse(d.end) <= now.getTime());

/** Encaissé sur une sortie : paiements des passagers (remboursements déduits) et part réglée des relevés d'hôtel. */
export function collectedOn(d: Pick<Departure, 'id'>, bookings: DepartureBooking[], payments: DeparturePayment[], invoices: Invoice[]): number {
  const mine = bookings.filter((b) => b.departureId === d.id && b.status !== 'annulee');
  let total = 0;
  for (const b of mine) {
    total += payments.filter((p) => p.bookingId === b.id).reduce((n, p) => n + (p.kind === 'remboursement' ? -p.amount : p.amount), 0);
    if (b.payer === 'hotel') {
      for (const inv of invoicesOf(b.id, invoices)) {
        const share = inv.totalTtc > 0 ? Math.min(1, paidOnInvoice(inv.id, payments) / inv.totalTtc) : 0;
        total += share * b.total;
      }
    }
  }
  return Math.round(total);
}

/** Excursions et navettes faites avec ce véhicule, commencées entre `from` et `to` (ms). */
export function excursionsOf(vehicleId: string, input: ExcursionInput, from: number, to: number, now: Date): ExcursionIncome {
  const bookings = input.departure_bookings ?? [];
  const payments = input.departure_payments ?? [];
  const invoices = input.invoices ?? [];
  const list = (input.departures ?? []).filter((d) => d.vehicleId === vehicleId && done(d, now) && Date.parse(d.start) >= from && Date.parse(d.start) < to);
  const dayKeys = new Set<string>();
  let revenue = 0;
  let costs = 0;
  let days = 0;
  const intervals: [number, number][] = [];
  for (const d of list) {
    revenue += collectedOn(d, bookings, payments, invoices);
    costs += departureMargin(d, bookings).cost;
    const s = Date.parse(d.start);
    const e = Date.parse(d.end);
    intervals.push([s, e]);
    days += Math.max(0, e - s) / DAY;
    if ((d.fixedCost ?? 0) > 0) for (let t = Date.parse(day(s) + 'T00:00:00Z'); t <= e; t += DAY) dayKeys.add(day(t));
  }
  return { count: list.length, revenue, costs, days, intervals, dayKeys };
}

/**
 * Le coût fixe d'une sortie comprend déjà le carburant et les péages du véhicule : une dépense de ce
 * genre saisie aussi dans Dépenses le jour de la sortie n'est comptée qu'une fois.
 */
export function countedTwice(e: Pick<Expense, 'kind' | 'date'>, x: Pick<ExcursionIncome, 'dayKeys'>): boolean {
  return (e.kind === 'carburant' || e.kind === 'peage') && x.dayKeys.has(e.date);
}

/** Somme des intervalles fusionnés, rognés à la période : un jour loué et en sortie ne compte qu'une fois. */
export function unionDays(intervals: [number, number][], from: number, to: number): number {
  const xs = intervals
    .map(([a, b]) => [Math.max(a, from), Math.min(b, to)] as [number, number])
    .filter(([a, b]) => b > a)
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let cur: [number, number] | null = null;
  for (const x of xs) {
    if (cur && x[0] <= cur[1]) cur[1] = Math.max(cur[1], x[1]);
    else {
      if (cur) total += cur[1] - cur[0];
      cur = [x[0], x[1]];
    }
  }
  if (cur) total += cur[1] - cur[0];
  return total / DAY;
}
