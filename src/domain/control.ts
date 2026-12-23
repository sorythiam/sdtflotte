// Contrôle de la flotte : anomalies de carburant et kilomètres non justifiés, puis rapport de contrôle
// mensuel pour un audit interne ou un bailleur. Calcul pur, partagé entre la page Contrôle, le
// carburant, les conseils et les tests. Une anomalie est un signal à vérifier, jamais une accusation :
// le texte le dit et explique le calcul.

import { fuelSegments, MIN_HISTORY } from './fuel';
import { unitCosts, type OrgUnit, type VehicleTrip } from './fleetInterne';
import type { Expense, Maintenance, Vehicle } from './types';

export type AnomalyKind =
  | 'plein_reservoir' | 'pleins_rapproches' | 'plein_sans_sortie' | 'conso_derive' | 'km_non_justifies' | 'compteur_recule';

export const ANOMALY_LABEL: Record<AnomalyKind, string> = {
  plein_reservoir: 'Plein supérieur au réservoir',
  pleins_rapproches: 'Pleins trop rapprochés',
  plein_sans_sortie: 'Plein sans sortie notée',
  conso_derive: 'Consommation en hausse',
  km_non_justifies: 'Kilomètres non justifiés',
  compteur_recule: 'Compteur incohérent',
};

export interface Anomaly {
  id: string;
  kind: AnomalyKind;
  level: 'haute' | 'moyenne';
  vehicleId: string;
  date: string; // AAAA-MM-JJ
  text: string; // une phrase : ce qui a été vu et le calcul
  liters?: number;
  amount?: number;
  km?: number;
  expenseIds?: string[];
  tripIds?: string[];
}

/** Marge tolérée au-dessus de la contenance du réservoir (jauge, mousse, arrondi du ticket). */
export const TANK_MARGIN = 1.05;
/** Deux pleins à un jour d'écart ou moins, avec moins de ce nombre de kilomètres entre eux. */
export const CLOSE_FILL_KM = 150;
/** Écart de compteur toléré entre le retour d'une sortie et le départ de la suivante. */
export const GAP_KM = 30;
/** Hausse de consommation qui déclenche le signal (+25 % sur l'habitude du véhicule). */
export const DRIFT_RATIO = 1.25;

const DAY = 86400000;
const day = (iso: string) => iso.slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(day(b)) - Date.parse(day(a))) / DAY);
const fmt = (n: number) => Math.round(n).toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ');
const dm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export interface ControlInput {
  vehicles: Pick<Vehicle, 'id' | 'plate' | 'mileage' | 'tankLiters'>[];
  expenses: Expense[];
  trips: VehicleTrip[];
  /** Flotte interne : les sorties notées au carnet de bord servent de référence. */
  interne: boolean;
}

/** Anomalies dont la date tombe dans la période [from, to], les plus graves d'abord. */
export function fleetAnomalies(input: ControlInput, from: string, to: string): Anomaly[] {
  const out: Anomaly[] = [];
  const inP = (d: string) => day(d) >= from && day(d) <= to;
  for (const v of input.vehicles) {
    const fills = input.expenses
      .filter((e) => e.kind === 'carburant' && e.vehicleId === v.id)
      .sort((a, b) => a.date.localeCompare(b.date) || (a.mileage ?? 0) - (b.mileage ?? 0));
    const trips = input.trips.filter((t) => t.vehicleId === v.id).sort((a, b) => a.startedAt.localeCompare(b.startedAt));

    // 1. Plein supérieur à la contenance du réservoir
    if (v.tankLiters && v.tankLiters > 0) {
      for (const f of fills) {
        const l = f.liters == null ? null : Number(f.liters);
        if (l != null && l > v.tankLiters * TANK_MARGIN && inP(f.date)) {
          out.push({
            id: `reservoir:${f.id}`, kind: 'plein_reservoir', level: 'haute', vehicleId: v.id, date: f.date, liters: l, amount: f.amount, expenseIds: [f.id],
            text: `${v.plate} : ${fmt(l)} L mis le ${dm(f.date)} pour un réservoir de ${fmt(v.tankLiters)} L. Vérifiez le ticket et le véhicule réellement servi.`,
          });
        }
      }
    }

    // 2. Pleins trop rapprochés : un jour d'écart ou moins, peu de kilomètres entre les deux
    for (let i = 1; i < fills.length; i++) {
      const a = fills[i - 1], b = fills[i];
      if (!inP(b.date) || daysBetween(a.date, b.date) > 1) continue;
      const km = a.mileage != null && b.mileage != null ? b.mileage - a.mileage : null;
      if (km !== null && km >= CLOSE_FILL_KM) continue;
      const liters = (Number(a.liters) || 0) + (Number(b.liters) || 0);
      out.push({
        id: `rapproches:${a.id}:${b.id}`, kind: 'pleins_rapproches', level: 'moyenne', vehicleId: v.id, date: b.date, amount: a.amount + b.amount, km: km ?? undefined, liters: liters || undefined, expenseIds: [a.id, b.id],
        text: `${v.plate} : deux pleins le ${dm(a.date)}${a.date !== b.date ? ` et le ${dm(b.date)}` : ''}${km !== null ? `, ${fmt(km)} km entre les deux` : ', kilométrage non noté'}. Un plein à cheval sur deux tickets ou du carburant détourné ?`,
      });
    }

    // 3. Plein sans sortie notée ce jour-là (flotte interne, véhicule suivi au carnet de bord)
    if (input.interne && trips.length > 0) {
      for (const f of fills) {
        if (!inP(f.date)) continue;
        const covered = trips.some((t) => day(t.startedAt) <= f.date && day(t.endedAt ?? new Date().toISOString()) >= f.date);
        if (!covered) {
          out.push({
            id: `sanssortie:${f.id}`, kind: 'plein_sans_sortie', level: 'moyenne', vehicleId: v.id, date: f.date, amount: f.amount, expenseIds: [f.id],
            text: `${v.plate} : plein de ${fmt(f.amount)} F le ${dm(f.date)}, aucune sortie notée au carnet de bord ce jour-là.`,
          });
        }
      }
    }

    // 4. Consommation qui dérive : mesure plein à plein nettement au-dessus de l'habitude du véhicule
    const segs = fuelSegments(input.expenses, v.id);
    for (let i = MIN_HISTORY; i < segs.length; i++) {
      const s = segs[i];
      if (!inP(s.date)) continue;
      const usual = median(segs.slice(Math.max(0, i - 10), i).map((x) => x.per100));
      if (usual > 0 && s.per100 >= usual * DRIFT_RATIO) {
        const excess = Math.round((s.per100 / usual - 1) * 100);
        out.push({
          id: `derive:${v.id}:${s.toKm}`, kind: 'conso_derive', level: excess >= 50 ? 'haute' : 'moyenne', vehicleId: v.id, date: s.date, km: s.km, liters: s.liters, amount: s.amount,
          text: `${v.plate} : ${s.per100.toLocaleString('fr-FR')} L/100 km sur ${fmt(s.km)} km jusqu'au ${dm(s.date)}, contre ${usual.toLocaleString('fr-FR')} d'habitude (+${excess} %). Fuite, panne, conduite ou carburant à vérifier.`,
        });
      }
    }

    // 5. Kilomètres entre deux sorties du carnet de bord
    if (input.interne) {
      for (let i = 1; i < trips.length; i++) {
        const a = trips[i - 1], b = trips[i];
        if (a.kmEnd === null || !inP(b.startedAt)) continue;
        const gap = b.kmStart - a.kmEnd;
        if (gap > GAP_KM) {
          out.push({
            id: `km:${a.id}:${b.id}`, kind: 'km_non_justifies', level: gap > 200 ? 'haute' : 'moyenne', vehicleId: v.id, date: day(b.startedAt), km: gap, tripIds: [a.id, b.id],
            text: `${v.plate} : ${fmt(gap)} km roulés entre le retour du ${dm(a.endedAt ?? a.startedAt)} (${fmt(a.kmEnd)} km) et le départ du ${dm(b.startedAt)} (${fmt(b.kmStart)} km), sans sortie notée.`,
          });
        } else if (gap < -5) {
          out.push({
            id: `compteur:${a.id}:${b.id}`, kind: 'compteur_recule', level: 'moyenne', vehicleId: v.id, date: day(b.startedAt), km: gap, tripIds: [a.id, b.id],
            text: `${v.plate} : départ du ${dm(b.startedAt)} noté à ${fmt(b.kmStart)} km, moins que le retour précédent (${fmt(a.kmEnd)} km). Erreur de saisie à corriger.`,
          });
        }
      }
      // Depuis le dernier retour : le compteur du véhicule a avancé sans sortie en cours
      const last = trips[trips.length - 1];
      if (last && last.kmEnd !== null && last.endedAt && v.mileage - last.kmEnd > GAP_KM && inP(to)) {
        const gap = v.mileage - last.kmEnd;
        out.push({
          id: `kmdernier:${last.id}:${v.mileage}`, kind: 'km_non_justifies', level: gap > 200 ? 'haute' : 'moyenne', vehicleId: v.id, date: to, km: gap, tripIds: [last.id],
          text: `${v.plate} : compteur à ${fmt(v.mileage)} km, ${fmt(gap)} km de plus qu'au dernier retour noté (${dm(last.endedAt)}).`,
        });
      }
    }

    // Compteur qui recule entre deux pleins
    for (let i = 1; i < fills.length; i++) {
      const a = fills[i - 1], b = fills[i];
      if (a.mileage != null && b.mileage != null && b.mileage < a.mileage && inP(b.date)) {
        out.push({
          id: `compteurplein:${b.id}`, kind: 'compteur_recule', level: 'moyenne', vehicleId: v.id, date: b.date, expenseIds: [a.id, b.id],
          text: `${v.plate} : plein du ${dm(b.date)} noté à ${fmt(b.mileage)} km, moins que le plein précédent (${fmt(a.mileage)} km).`,
        });
      }
    }
  }
  const rank = (a: Anomaly) => (a.level === 'haute' ? 0 : 1);
  return out.sort((a, b) => rank(a) - rank(b) || b.date.localeCompare(a.date));
}

// ——— Rapport de contrôle mensuel ———

export interface ReportInput {
  vehicles: Vehicle[];
  expenses: Expense[];
  maintenances: Maintenance[];
  trips: VehicleTrip[];
  units: OrgUnit[];
  interne: boolean;
}

export interface VehicleControl {
  vehicleId: string;
  plate: string;
  trips: number;
  km: number; // kilomètres notés au carnet de bord
  unjustifiedKm: number;
  liters: number;
  fuel: number;
  per100: number | null;
  maintenance: number;
  other: number;
  anomalies: number;
}

/** Bornes du mois AAAA-MM. */
export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}

/** Rapport de contrôle d'un mois, pour toute la flotte ou pour un service ou projet. */
export function controlReport(input: ReportInput, month: string, unitId: string | null = null) {
  const { from, to } = monthRange(month);
  const inP = (d: string) => day(d) >= from && day(d) <= to;
  const tripsIn = input.trips.filter((t) => inP(t.startedAt) && (unitId === null || t.unitId === unitId));
  // Pour un service : seulement les véhicules qu'il a utilisés
  const vehicleIds = unitId === null ? new Set(input.vehicles.map((v) => v.id)) : new Set(tripsIn.map((t) => t.vehicleId));
  const vehicles = input.vehicles.filter((v) => vehicleIds.has(v.id));
  const anomalies = fleetAnomalies({ vehicles, expenses: input.expenses, trips: input.trips, interne: input.interne }, from, to)
    .filter((a) => unitId === null || a.kind !== 'km_non_justifies' || (a.tripIds ?? []).some((id) => tripsIn.some((t) => t.id === id)));
  const costs = unitCosts({ vehicles: input.vehicles, expenses: input.expenses, maintenances: input.maintenances, trips: input.trips, units: input.units }, from, to);

  const perVehicle: VehicleControl[] = vehicles.map((v) => {
    const t = tripsIn.filter((x) => x.vehicleId === v.id);
    const km = t.reduce((n, x) => n + (x.kmEnd === null ? 0 : x.kmEnd - x.kmStart), 0);
    const fills = input.expenses.filter((e) => e.vehicleId === v.id && e.kind === 'carburant' && inP(e.date));
    const liters = fills.reduce((n, e) => n + (Number(e.liters) || 0), 0);
    const segs = fuelSegments(input.expenses, v.id).filter((s) => inP(s.date));
    const segKm = segs.reduce((n, s) => n + s.km, 0);
    const segL = segs.reduce((n, s) => n + s.liters, 0);
    const other = input.expenses.filter((e) => e.vehicleId === v.id && e.kind !== 'carburant' && e.chargedTo !== 'chauffeur' && inP(e.date)).reduce((n, e) => n + e.amount, 0);
    const maintenance = input.maintenances.filter((m) => m.vehicleId === v.id && inP(m.start)).reduce((n, m) => n + m.cost, 0);
    const va = anomalies.filter((a) => a.vehicleId === v.id);
    return {
      vehicleId: v.id, plate: v.plate, trips: t.length, km,
      unjustifiedKm: va.filter((a) => a.kind === 'km_non_justifies').reduce((n, a) => n + (a.km ?? 0), 0),
      liters: Math.round(liters * 10) / 10, fuel: fills.reduce((n, e) => n + e.amount, 0),
      per100: segKm > 0 ? Math.round((segL / segKm) * 1000) / 10 : null,
      maintenance, other, anomalies: va.length,
    };
  }).filter((r) => unitId === null ? r.trips > 0 || r.fuel > 0 || r.maintenance > 0 || r.other > 0 || r.anomalies > 0 : true)
    .sort((a, b) => b.anomalies - a.anomalies || b.km - a.km);

  const lines = unitId === null ? costs.lines.filter((l) => l.total > 0 || l.km > 0 || l.budget) : costs.lines.filter((l) => l.unitId === unitId);
  const km = tripsIn.reduce((n, x) => n + (x.kmEnd === null ? 0 : x.kmEnd - x.kmStart), 0);
  const unjustifiedKm = perVehicle.reduce((n, r) => n + r.unjustifiedKm, 0);
  const openTrips = tripsIn.filter((t) => t.endedAt === null).length;
  const total = unitId === null ? costs.allocated + costs.unallocatedTotal : lines.reduce((n, l) => n + l.total, 0);
  return {
    month, from, to, unitId,
    trips: tripsIn.length, km, unjustifiedKm, openTrips, total,
    justifiedShare: km + unjustifiedKm > 0 ? Math.round((km / (km + unjustifiedKm)) * 100) : null,
    lines, unallocated: unitId === null ? costs.unallocated : [], perVehicle, anomalies,
    high: anomalies.filter((a) => a.level === 'haute').length,
  };
}

export type ControlReport = ReturnType<typeof controlReport>;

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
