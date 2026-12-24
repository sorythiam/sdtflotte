// Bilan carbone de la flotte (volet RSE) : émissions de gaz à effet de serre calculées à partir des
// litres de carburant réellement achetés, par véhicule, par service ou projet, par mois et par mission.
//
// Méthode : émissions = litres × facteur d'émission. Facteurs de l'arrêté français du 26 avril 2017
// (information CO2 des prestations de transport), en kg CO2e par litre, séparés en
// « combustion » (scope 1 du GHG Protocol : ce que brûlent les véhicules de l'entreprise) et
// « amont » (extraction, raffinage et transport du carburant, scope 3 catégorie 3).
// Quand un plein n'a pas de litres, ils sont estimés à partir du montant et du prix au litre.

import { fuelSegments } from './fuel';
import type { OrgUnit, VehicleTrip } from './fleetInterne';
import type { Expense, Fuel, Vehicle } from './types';

export type CarbonGrade = 'gasoil' | 'essence';

export const EMISSION_FACTORS: Record<CarbonGrade, { combustion: number; upstream: number; label: string }> = {
  gasoil: { combustion: 2.51, upstream: 0.66, label: 'Gazole routier' },
  essence: { combustion: 2.26, upstream: 0.53, label: 'Essence (super sans plomb)' },
};
export const FACTOR_SOURCE = 'Arrêté du 26 avril 2017 relatif à l’information sur la quantité de gaz à effet de serre des prestations de transport (valeurs de la Base Carbone de l’ADEME)';

/** Prix à la pompe au Sénégal depuis le 15 août 2026, pour estimer les litres d'un plein saisi sans litres. */
export const DEFAULT_PUMP_PRICE: Record<CarbonGrade, number> = { gasoil: 755, essence: 990 };

export const carbonGrade = (fuel: Fuel | undefined): CarbonGrade | null =>
  fuel === 'diesel' ? 'gasoil' : fuel === 'essence' || fuel === 'hybride' ? 'essence' : null;

export interface CarbonInput {
  vehicles: Pick<Vehicle, 'id' | 'plate' | 'brand' | 'model' | 'fuel' | 'category'>[];
  expenses: Expense[];
  trips: VehicleTrip[];
  units: Pick<OrgUnit, 'id' | 'name'>[];
}

export interface VehicleCarbon {
  vehicleId: string;
  plate: string;
  label: string;
  grade: CarbonGrade | null;
  liters: number;
  estimatedLiters: number; // part des litres estimés depuis le montant
  km: number; // kilomètres sur la période (carnet de bord, sinon de plein à plein)
  scope1: number; // kg CO2e, combustion
  upstream: number; // kg CO2e, amont
  total: number;
  gPerKm: number | null; // grammes de CO2e (combustion + amont) par kilomètre
}

export interface UnitCarbon { unitId: string | null; name: string; km: number; trips: number; total: number }
export interface TripCarbon { tripId: string; vehicleId: string; date: string; driverName: string; destination: string; purpose: string; km: number; kg: number; unitId: string | null }

const round1 = (n: number) => Math.round(n * 10) / 10;
const day = (iso: string) => iso.slice(0, 10);

/** Bilan carbone d'une période [from, to], pour toute la flotte ou un service ou projet. */
export function carbonReport(input: CarbonInput, from: string, to: string, unitId: string | null = null) {
  const inP = (d: string) => day(d) >= from && day(d) <= to;
  const fills = input.expenses.filter((e) => e.kind === 'carburant' && inP(e.date));

  // Prix moyen au litre payé par l'entreprise, par carburant, pour estimer les pleins sans litres.
  const priceOf = (g: CarbonGrade) => {
    let paid = 0, l = 0;
    for (const f of input.expenses) {
      const v = input.vehicles.find((x) => x.id === f.vehicleId);
      const liters = Number(f.liters);
      if (f.kind === 'carburant' && carbonGrade(v?.fuel) === g && liters > 0) { paid += f.amount; l += liters; }
    }
    return l > 0 ? paid / l : DEFAULT_PUMP_PRICE[g];
  };
  const price = { gasoil: priceOf('gasoil'), essence: priceOf('essence') };

  const tripsIn = input.trips.filter((t) => inP(t.startedAt) && t.kmEnd !== null);
  const perVehicle: VehicleCarbon[] = input.vehicles.map((v) => {
    const g = carbonGrade(v.fuel);
    let liters = 0, est = 0;
    for (const f of fills.filter((x) => x.vehicleId === v.id)) {
      const l = Number(f.liters);
      if (l > 0) liters += l;
      else if (g && f.amount > 0) { const x = f.amount / price[g]; liters += x; est += x; }
    }
    const f = g ? EMISSION_FACTORS[g] : null;
    const scope1 = f ? liters * f.combustion : 0;
    const upstream = f ? liters * f.upstream : 0;
    const tripKm = tripsIn.filter((t) => t.vehicleId === v.id).reduce((n, t) => n + (t.kmEnd! - t.kmStart), 0);
    const segKm = fuelSegments(input.expenses, v.id).filter((s) => inP(s.date)).reduce((n, s) => n + s.km, 0);
    const km = Math.max(tripKm, segKm);
    const total = scope1 + upstream;
    return {
      vehicleId: v.id, plate: v.plate, label: `${v.brand} ${v.model}`, grade: g,
      liters: round1(liters), estimatedLiters: round1(est), km,
      scope1: round1(scope1), upstream: round1(upstream), total: round1(total),
      gPerKm: km > 0 && total > 0 ? Math.round((total * 1000) / km) : null,
    };
  });

  // Répartition par service ou projet au prorata des kilomètres du carnet de bord, comme les coûts.
  const unitLines = new Map<string | null, UnitCarbon>();
  const line = (id: string | null) => {
    let l = unitLines.get(id);
    if (!l) { l = { unitId: id, name: input.units.find((u) => u.id === id)?.name ?? 'Sans service', km: 0, trips: 0, total: 0 }; unitLines.set(id, l); }
    return l;
  };
  for (const u of input.units) line(u.id);
  const unallocated: { vehicleId: string; plate: string; total: number }[] = [];
  const trips: TripCarbon[] = [];
  for (const vc of perVehicle) {
    const vt = tripsIn.filter((t) => t.vehicleId === vc.vehicleId);
    const kmAll = vt.reduce((n, t) => n + (t.kmEnd! - t.kmStart), 0);
    if (vc.total > 0 && kmAll <= 0) { unallocated.push({ vehicleId: vc.vehicleId, plate: vc.plate, total: vc.total }); continue; }
    for (const t of vt) {
      const km = t.kmEnd! - t.kmStart;
      const kg = kmAll > 0 ? (vc.total * km) / kmAll : 0;
      const l = line(t.unitId);
      l.km += km; l.trips += 1; l.total += kg;
      trips.push({ tripId: t.id, vehicleId: t.vehicleId, date: day(t.startedAt), driverName: t.driverName, destination: t.destination, purpose: t.purpose, km, kg: round1(kg), unitId: t.unitId });
    }
  }
  const units = [...unitLines.values()].map((l) => ({ ...l, total: round1(l.total) })).filter((l) => l.total > 0 || l.km > 0);

  // Pour un service : seulement sa part, calculée par ses missions.
  const scoped = unitId === null ? perVehicle : perVehicle.map((vc) => {
    const mine = trips.filter((t) => t.vehicleId === vc.vehicleId && t.unitId === unitId);
    const share = vc.total > 0 ? mine.reduce((n, t) => n + t.kg, 0) / vc.total : 0;
    return { ...vc, km: mine.reduce((n, t) => n + t.km, 0), liters: round1(vc.liters * share), estimatedLiters: round1(vc.estimatedLiters * share), scope1: round1(vc.scope1 * share), upstream: round1(vc.upstream * share), total: round1(vc.total * share) };
  }).filter((vc) => vc.total > 0 || vc.km > 0);

  const sum = (k: 'liters' | 'estimatedLiters' | 'scope1' | 'upstream' | 'total' | 'km') => round1(scoped.reduce((n, v) => n + v[k], 0));
  const total = sum('total');
  const km = sum('km');
  return {
    from, to, unitId,
    liters: sum('liters'), estimatedLiters: sum('estimatedLiters'), scope1: sum('scope1'), upstream: sum('upstream'), total, km,
    kgPer100km: km > 0 ? round1((total / km) * 100) : null,
    estimatedShare: sum('liters') > 0 ? Math.round((sum('estimatedLiters') / sum('liters')) * 100) : 0,
    noFuelType: input.vehicles.filter((v) => !carbonGrade(v.fuel) && fills.some((f) => f.vehicleId === v.id)).map((v) => v.plate),
    perVehicle: scoped.filter((v) => v.total > 0 || v.km > 0).sort((a, b) => b.total - a.total),
    units: unitId === null ? units.sort((a, b) => b.total - a.total) : units.filter((u) => u.unitId === unitId),
    unallocated: unitId === null ? unallocated : [],
    topTrips: trips.filter((t) => unitId === null || t.unitId === unitId).sort((a, b) => b.kg - a.kg).slice(0, 10),
  };
}

export type CarbonReport = ReturnType<typeof carbonReport>;

/** Émissions mois par mois sur douze mois glissants jusqu'au mois de `to`. */
export function carbonByMonth(input: CarbonInput, to: string, unitId: string | null = null): { month: string; total: number }[] {
  const [y, m] = to.slice(0, 7).split('-').map(Number);
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 12 + i, 1));
    const mm = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    return { month: mm, total: carbonReport(input, `${mm}-01`, `${mm}-${String(last).padStart(2, '0')}`, unitId).total };
  });
}

/** Période précédente de même durée, pour la variation. */
export function previousPeriod(from: string, to: string): { from: string; to: string } {
  const a = Date.parse(from + 'T00:00:00Z'), b = Date.parse(to + 'T00:00:00Z');
  const len = b - a + 86400000;
  const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
  return { from: iso(a - len), to: iso(a - 86400000) };
}

/** Tonnes avec une décimale, ou kilos sous la tonne : « 1,4 t CO2e », « 320 kg CO2e ». */
export function co2Text(kg: number): string {
  return kg >= 1000 ? `${(Math.round(kg / 100) / 10).toLocaleString('fr-FR')} t CO2e` : `${Math.round(kg).toLocaleString('fr-FR')} kg CO2e`;
}
