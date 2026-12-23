import { describe, expect, it } from 'vitest';
import { controlReport, fleetAnomalies, monthRange } from './control';
import type { VehicleTrip } from './fleetInterne';
import type { Expense, Vehicle } from './types';

let n = 0;
const fill = (date: string, mileage: number | null, liters: number | null, extra: Partial<Expense> = {}): Expense => ({
  id: `e${++n}`, vehicleId: 'v1', date, kind: 'carburant', amount: (liters ?? 50) * 800, label: null, mileage, reservationId: null, liters, fullTank: true, ...extra,
});
const trip = (id: string, start: string, end: string | null, kmStart: number, kmEnd: number | null, unitId: string | null = 'u1'): VehicleTrip => ({
  id, vehicleId: 'v1', requestId: null, driverName: 'Awa', driverId: null, unitId, purpose: 'Mission', destination: 'Thiès',
  startedAt: start, endedAt: end, kmStart, kmEnd, notes: null,
});
const veh = (extra: Partial<Vehicle> = {}) => ({ id: 'v1', plate: 'DK-100-AA', mileage: 10000, tankLiters: 60, ...extra });
const kinds = (a: { kind: string }[]) => a.map((x) => x.kind);

describe('anomalies de carburant', () => {
  it('signale un plein supérieur au réservoir, avec la marge de 5 %', () => {
    const ok = fleetAnomalies({ vehicles: [veh()], expenses: [fill('2026-12-05', 9000, 62)], trips: [], interne: false }, '2026-12-01', '2026-12-31');
    expect(ok).toEqual([]);
    const bad = fleetAnomalies({ vehicles: [veh()], expenses: [fill('2026-12-05', 9000, 70)], trips: [], interne: false }, '2026-12-01', '2026-12-31');
    expect(bad).toEqual([expect.objectContaining({ kind: 'plein_reservoir', level: 'haute', liters: 70 })]);
    expect(bad[0].text).toContain('réservoir de 60 L');
  });

  it('ne juge pas le réservoir sans contenance renseignée', () => {
    const a = fleetAnomalies({ vehicles: [veh({ tankLiters: null })], expenses: [fill('2026-12-05', 9000, 200)], trips: [], interne: false }, '2026-12-01', '2026-12-31');
    expect(kinds(a)).not.toContain('plein_reservoir');
  });

  it('signale deux pleins rapprochés avec peu de kilomètres, pas deux pleins espacés', () => {
    const close = fleetAnomalies({ vehicles: [veh()], expenses: [fill('2026-12-05', 9000, 40), fill('2026-12-06', 9080, 35)], trips: [], interne: false }, '2026-12-01', '2026-12-31');
    expect(close).toEqual([expect.objectContaining({ kind: 'pleins_rapproches', km: 80 })]);
    const far = fleetAnomalies({ vehicles: [veh()], expenses: [fill('2026-12-05', 9000, 40), fill('2026-12-06', 9400, 35)], trips: [], interne: false }, '2026-12-01', '2026-12-31');
    expect(far).toEqual([]);
  });

  it('signale une consommation nettement au-dessus de l’habitude', () => {
    const ex = [
      fill('2026-10-01', 10000, 40), fill('2026-10-10', 10500, 40), fill('2026-10-20', 11000, 40),
      fill('2026-11-01', 11500, 40), fill('2026-12-01', 12000, 60),
    ];
    const a = fleetAnomalies({ vehicles: [veh()], expenses: ex, trips: [], interne: false }, '2026-12-01', '2026-12-31');
    expect(a).toEqual([expect.objectContaining({ kind: 'conso_derive', level: 'haute' })]);
    expect(a[0].text).toContain('+50 %');
  });

  it('signale un compteur qui recule entre deux pleins', () => {
    const a = fleetAnomalies({ vehicles: [veh()], expenses: [fill('2026-12-01', 9000, 40), fill('2026-12-10', 8800, 40)], trips: [], interne: false }, '2026-12-01', '2026-12-31');
    expect(kinds(a)).toContain('compteur_recule');
  });
});

describe('flotte interne : carnet de bord', () => {
  it('signale les kilomètres roulés entre deux sorties notées', () => {
    const trips = [trip('t1', '2026-12-02T08:00:00Z', '2026-12-02T17:00:00Z', 9000, 9100), trip('t2', '2026-12-04T08:00:00Z', '2026-12-04T17:00:00Z', 9250, 9300)];
    const a = fleetAnomalies({ vehicles: [veh({ mileage: 9300 })], expenses: [], trips, interne: true }, '2026-12-01', '2026-12-31');
    expect(a).toEqual([expect.objectContaining({ kind: 'km_non_justifies', km: 150, tripIds: ['t1', 't2'] })]);
  });

  it('signale le compteur avancé depuis le dernier retour', () => {
    const trips = [trip('t1', '2026-12-02T08:00:00Z', '2026-12-02T17:00:00Z', 9000, 9100)];
    const a = fleetAnomalies({ vehicles: [veh({ mileage: 9400 })], expenses: [], trips, interne: true }, '2026-12-01', '2026-12-31');
    expect(a).toEqual([expect.objectContaining({ kind: 'km_non_justifies', km: 300, level: 'haute' })]);
  });

  it('signale un plein un jour sans sortie, seulement en flotte interne', () => {
    const trips = [trip('t1', '2026-12-02T08:00:00Z', '2026-12-02T17:00:00Z', 9000, 9100)];
    const ex = [fill('2026-12-02', 9050, 30), fill('2026-12-09', 9100, 20)];
    const a = fleetAnomalies({ vehicles: [veh({ mileage: 9100 })], expenses: ex, trips, interne: true }, '2026-12-01', '2026-12-31');
    expect(a.filter((x) => x.kind === 'plein_sans_sortie')).toEqual([expect.objectContaining({ date: '2026-12-09' })]);
    const loc = fleetAnomalies({ vehicles: [veh({ mileage: 9100 })], expenses: ex, trips, interne: false }, '2026-12-01', '2026-12-31');
    expect(kinds(loc)).not.toContain('plein_sans_sortie');
  });
});

describe('rapport de contrôle mensuel', () => {
  it('borne le mois', () => {
    expect(monthRange('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(monthRange('2026-12')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });

  it('totalise sorties, kilomètres justifiés et non justifiés, et coûts', () => {
    const vehicles = [{ id: 'v1', plate: 'DK-100-AA', brand: 'Toyota', model: 'Hilux', year: 2020, category: 'Pick-up', fuel: 'diesel', mileage: 9300, outOfService: false, insuranceExpiry: null, inspectionExpiry: null, vignetteExpiry: null, tankLiters: 80 }] as Vehicle[];
    const trips = [trip('t1', '2026-12-02T08:00:00Z', '2026-12-02T17:00:00Z', 9000, 9100), trip('t2', '2026-12-04T08:00:00Z', '2026-12-04T17:00:00Z', 9250, 9300)];
    const r = controlReport({ vehicles, expenses: [fill('2026-12-02', 9050, 30)], maintenances: [], trips, units: [{ id: 'u1', name: 'Programme santé', managerUserId: null, monthlyBudget: 100000 }], interne: true }, '2026-12');
    expect(r).toMatchObject({ trips: 2, km: 150, unjustifiedKm: 150, justifiedShare: 50, total: 24000 });
    expect(r.perVehicle[0]).toMatchObject({ plate: 'DK-100-AA', trips: 2, km: 150, unjustifiedKm: 150, liters: 30, fuel: 24000 });
    expect(r.lines[0]).toMatchObject({ name: 'Programme santé', total: 24000, budget: 100000 });
  });

  it('pour un service, ne garde que ses véhicules et ses sorties', () => {
    const vehicles = [{ id: 'v1', plate: 'DK-100-AA', mileage: 9100, tankLiters: 80 }, { id: 'v2', plate: 'DK-200-BB', mileage: 5000, tankLiters: 80 }] as Vehicle[];
    const trips = [trip('t1', '2026-12-02T08:00:00Z', '2026-12-02T17:00:00Z', 9000, 9100, 'u1'), { ...trip('t9', '2026-12-03T08:00:00Z', '2026-12-03T10:00:00Z', 4900, 5000, 'u2'), vehicleId: 'v2' }];
    const r = controlReport({ vehicles, expenses: [], maintenances: [], trips, units: [{ id: 'u1', name: 'A', managerUserId: null }, { id: 'u2', name: 'B', managerUserId: null }], interne: true }, '2026-12', 'u1');
    expect(r.trips).toBe(1);
    expect(r.perVehicle.map((v) => v.plate)).toEqual(['DK-100-AA']);
  });
});
