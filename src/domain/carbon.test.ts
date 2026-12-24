import { describe, expect, it } from 'vitest';
import { carbonByMonth, carbonReport, co2Text, previousPeriod } from './carbon';
import type { VehicleTrip } from './fleetInterne';
import type { Expense } from './types';

let k = 0;
const fill = (vehicleId: string, date: string, liters: number | null, amount: number, mileage: number | null = null): Expense => ({
  id: `e${++k}`, vehicleId, date, kind: 'carburant', amount, label: null, mileage, reservationId: null, liters, fullTank: true,
});
const vehicles = [
  { id: 'v1', plate: 'DK-1-AA', brand: 'Toyota', model: 'Hilux', fuel: 'diesel' as const, category: 'Pick-up' },
  { id: 'v2', plate: 'DK-2-BB', brand: 'Kia', model: 'Picanto', fuel: 'essence' as const, category: 'Citadine' },
  { id: 'v3', plate: 'DK-3-CC', brand: 'BYD', model: 'Dolphin', fuel: 'electrique' as const, category: 'Citadine' },
];
const trip = (id: string, vehicleId: string, unitId: string | null, kmStart: number, kmEnd: number, start = '2026-12-05T08:00:00Z'): VehicleTrip => ({
  id, vehicleId, requestId: null, driverName: 'Awa', driverId: null, unitId, purpose: 'Mission', destination: 'Thiès', startedAt: start, endedAt: start, kmStart, kmEnd, notes: null,
});
const units = [{ id: 'u1', name: 'Santé' }, { id: 'u2', name: 'Éducation' }];

describe('bilan carbone', () => {
  it('multiplie les litres par le facteur du carburant, combustion et amont séparés', () => {
    const r = carbonReport({ vehicles, expenses: [fill('v1', '2026-12-02', 100, 75500), fill('v2', '2026-12-03', 40, 39600)], trips: [], units }, '2026-12-01', '2026-12-31');
    // gazole : 100 × 2,51 = 251 et 100 × 0,66 = 66 ; essence : 40 × 2,26 = 90,4 et 40 × 0,53 = 21,2
    expect(r.scope1).toBeCloseTo(341.4, 1);
    expect(r.upstream).toBeCloseTo(87.2, 1);
    expect(r.total).toBeCloseTo(428.6, 1);
    expect(r.perVehicle.map((v) => v.plate)).toEqual(['DK-1-AA', 'DK-2-BB']);
  });

  it('estime les litres d’un plein sans litres au prix moyen payé', () => {
    const r = carbonReport({ vehicles, expenses: [fill('v1', '2026-11-02', 50, 40000), fill('v1', '2026-12-02', null, 80000)], trips: [], units }, '2026-12-01', '2026-12-31');
    expect(r.liters).toBe(100); // 80 000 F à 800 F le litre
    expect(r.estimatedShare).toBe(100);
  });

  it('sans aucun litre connu, prend le prix à la pompe au Sénégal', () => {
    const r = carbonReport({ vehicles, expenses: [fill('v1', '2026-12-02', null, 75500)], trips: [], units }, '2026-12-01', '2026-12-31');
    expect(r.liters).toBe(100);
  });

  it('compte à zéro un véhicule électrique et le signale', () => {
    const r = carbonReport({ vehicles, expenses: [fill('v3', '2026-12-02', null, 10000)], trips: [], units }, '2026-12-01', '2026-12-31');
    expect(r.total).toBe(0);
    expect(r.noFuelType).toEqual(['DK-3-CC']);
  });

  it('répartit les émissions par service et par mission au prorata des kilomètres', () => {
    const trips = [trip('t1', 'v1', 'u1', 1000, 1300), trip('t2', 'v1', 'u2', 1300, 1400)];
    const r = carbonReport({ vehicles, expenses: [fill('v1', '2026-12-02', 100, 75500)], trips, units }, '2026-12-01', '2026-12-31');
    expect(r.units.find((u) => u.unitId === 'u1')?.total).toBeCloseTo(237.8, 1); // 317 × 3/4
    expect(r.units.find((u) => u.unitId === 'u2')?.total).toBeCloseTo(79.3, 1);
    expect(r.topTrips[0]).toMatchObject({ tripId: 't1', km: 300 });
    expect(r.kgPer100km).toBeCloseTo(79.3, 1); // 317 kg pour 400 km
    const u2 = carbonReport({ vehicles, expenses: [fill('v1', '2026-12-02', 100, 75500)], trips, units }, '2026-12-01', '2026-12-31', 'u2');
    expect(u2.total).toBeCloseTo(79.3, 1);
    expect(u2.km).toBe(100);
  });

  it('période précédente de même durée et douze mois glissants', () => {
    expect(previousPeriod('2026-12-01', '2026-12-31')).toEqual({ from: '2026-10-31', to: '2026-11-30' });
    const m = carbonByMonth({ vehicles, expenses: [fill('v1', '2026-12-02', 100, 75500), fill('v1', '2026-01-10', 10, 7550)], trips: [], units }, '2026-12-24');
    expect(m).toHaveLength(12);
    expect(m[0]).toMatchObject({ month: '2026-01' });
    expect(m[11].total).toBeCloseTo(317, 0);
  });

  it('écrit les émissions en kilos ou en tonnes', () => {
    expect(co2Text(320.4)).toBe('320 kg CO2e');
    expect(co2Text(1420)).toMatch(/^1,4 t CO2e$/);
  });
});
