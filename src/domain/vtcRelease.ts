// Lot C : libérer un véhicule VTC quelques jours pour une location ou une excursion.
// Un jour libéré est un jour non dû (`jour_offert`) marqué `libere` : le chauffeur ne doit rien ce
// jour-là et le véhicule redevient disponible. Un jour simplement offert ne libère pas le véhicule.
import type { VtcAdjustment, VtcContract } from './types';
import { isDueDay } from './vtc';

const DAY = 86400000;
const parse = (d: string) => Date.parse(d + 'T00:00:00Z');
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const dmy = (d: string) => d.split('-').reverse().join('/');

type Adj = Pick<VtcAdjustment, 'contractId' | 'kind' | 'day'> & { libere?: boolean | null };
type Booking = { vehicleId: string | null; status: string; start: string; end: string };

/** Les jours (AAAA-MM-JJ) du 1er au dernier inclus, 400 au plus. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  if (!from || !to || to < from) return out;
  for (let t = parse(from); t <= parse(to) && out.length < 400; t += DAY) out.push(iso(t));
  return out;
}

/** Jours libérés d'un contrat. */
export function freedDays(contractId: string, adjustments: Adj[] | undefined): Set<string> {
  return new Set((adjustments ?? []).filter((a) => a.contractId === contractId && a.kind === 'jour_offert' && a.libere).map((a) => a.day));
}

const occupies = (c: Pick<VtcContract, 'status'>) => c.status === 'actif' || c.status === 'suspendu';
const covers = (c: Pick<VtcContract, 'startDate' | 'endDate'>, day: string) => c.startDate <= day && (!c.endDate || c.endDate >= day);

/**
 * Contrat VTC qui occupe le véhicule sur au moins un jour de la période (dates ou dates-heures).
 * Le véhicule est libre par jours entiers : chaque jour touché doit être libéré, sur tous ses contrats.
 */
export function vtcBlocking(vehicleId: string, start: string, end: string, contracts: VtcContract[] | undefined, adjustments?: Adj[]): VtcContract | undefined {
  const days = daysBetween(start.slice(0, 10), end.slice(0, 10));
  for (const c of contracts ?? []) {
    if (c.vehicleId !== vehicleId || !occupies(c)) continue;
    const free = freedDays(c.id, adjustments);
    if (days.some((d) => covers(c, d) && !free.has(d))) return c;
  }
  return undefined;
}

/** Le véhicule est-il confié en VTC ce jour-là (contrat actif, jour non libéré) ? */
export function vtcOnDay(vehicleId: string, contracts: VtcContract[], day: string, adjustments?: Adj[]): VtcContract | undefined {
  return contracts.find((c) => c.vehicleId === vehicleId && c.status === 'actif' && covers(c, day) && !freedDays(c.id, adjustments).has(day));
}

export interface Period { from: string; to: string; days: string[] }

/** Jours consécutifs regroupés en périodes. */
export function periods(days: Iterable<string>): Period[] {
  const sorted = [...new Set(days)].sort();
  const out: Period[] = [];
  for (const d of sorted) {
    const last = out[out.length - 1];
    if (last && parse(d) - parse(last.to) === DAY) {
      last.to = d;
      last.days.push(d);
    } else out.push({ from: d, to: d, days: [d] });
  }
  return out;
}

/** Explication d'un refus : le véhicule n'est libéré que sur une partie de la période demandée. */
export function blockedReason(vehicleId: string, start: string, end: string, contracts: VtcContract[] | undefined, adjustments?: Adj[]): string | null {
  const c = vtcBlocking(vehicleId, start, end, contracts, adjustments);
  if (!c) return null;
  const days = daysBetween(start.slice(0, 10), end.slice(0, 10));
  const free = days.filter((d) => freedDays(c.id, adjustments).has(d));
  if (!free.length) return 'confié à un chauffeur VTC sur ces dates';
  const p = periods(free).map((x) => (x.from === x.to ? `le ${dmy(x.from)}` : `du ${dmy(x.from)} au ${dmy(x.to)}`)).join(', ');
  return `libéré du VTC ${p} seulement : la période demandée dépasse les jours libérés (le véhicule se libère par jours entiers)`;
}

export interface ReleasePlan {
  contract: VtcContract;
  /** Jours du contrat dans la période, à marquer libérés. */
  days: string[];
  /** Jours qui étaient dus et ne le seront plus. */
  dueDays: string[];
  amount: number;
}

/**
 * Ce que coûte la libération, contrat par contrat. Un véhicule partagé (jour et nuit) se libère
 * sur tous ses contrats à la fois : sinon il ne serait pas libre.
 */
export function releasePlan(vehicleId: string, from: string, to: string, contracts: VtcContract[], adjustments: Adj[]): ReleasePlan[] {
  const days = daysBetween(from, to);
  return contracts
    .filter((c) => c.vehicleId === vehicleId && occupies(c))
    .map((c) => {
      const mine = days.filter((d) => covers(c, d));
      const off = new Set(adjustments.filter((a) => a.contractId === c.id && a.kind === 'jour_offert').map((a) => a.day));
      const dueDays = c.status === 'actif' ? mine.filter((d) => isDueDay(c, d, off)) : [];
      return { contract: c, days: mine, dueDays, amount: dueDays.length * c.dailyAmount };
    })
    .filter((p) => p.days.length > 0);
}

/** Locations et sorties prévues sur ces jours : une libération qui les porte ne peut pas être annulée. */
export function bookingsOn(vehicleId: string, days: string[], reservations: (Booking & { number: string })[], departures: (Booking & { number: string })[]): string[] {
  const hit = (b: Booking) => b.vehicleId === vehicleId && days.some((d) => b.start.slice(0, 10) <= d && b.end.slice(0, 10) >= d);
  return [
    ...reservations.filter((r) => (r.status === 'reservee' || r.status === 'en_cours') && hit(r)).map((r) => `location ${r.number}`),
    ...departures.filter((d) => (d.status === 'ouverte' || d.status === 'confirmee') && hit(d)).map((d) => `sortie ${d.number}`),
  ];
}

/** Message WhatsApp au chauffeur. */
export function releaseMessage(driverName: string, plate: string, from: string, to: string, amount: number, owner: string, money: (n: number) => string): string {
  const when = from === to ? `le ${dmy(from)}` : `du ${dmy(from)} au ${dmy(to)}`;
  return `Bonjour ${driverName.split(' ')[0]}, le véhicule ${plate} est repris ${when}. Aucun versement n’est attendu ces jours-là${amount ? ` (${money(amount)} de moins à verser)` : ''}. Vous le retrouvez ensuite comme d’habitude. ${owner}`;
}
