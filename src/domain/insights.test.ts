import { describe, expect, it } from 'vitest';
import { digestEmail } from './alerts';
import { computeInsights, kmPerDay, type InsightInput } from './insights';
import type { Client, Rate, Reservation, Vehicle } from './types';

const now = new Date('2026-12-23T08:00:00Z'); // mercredi
const day = (n: number) => new Date(now.getTime() + n * 86400000).toISOString();
const veh = (id: string, o: Partial<Vehicle> = {}): Vehicle => ({
  id, plate: `DK-${id}`, brand: 'Toyota', model: id, year: 2020, category: 'Berline', fuel: 'essence', mileage: 50000, outOfService: false,
  insuranceExpiry: null, inspectionExpiry: null, vignetteExpiry: null, ...o,
});
const cli = (id: string, o: Partial<Client> = {}): Client => ({ id, kind: 'particulier', name: `Client ${id}`, phone: '771234567', email: null, idNumber: null, licenseExpiry: null, score: 'fiable', ...o });
const res = (id: string, o: Partial<Reservation>): Reservation => ({
  id, number: `CT-${id}`, vehicleId: 'a', clientId: 'c1', start: day(-10), end: day(-5), withDriver: false, status: 'terminee', dailyRate: 20000,
  total: 100000, caution: 100000, fees: 0, mileageOut: null, mileageIn: null, notes: null, createdAt: day(-20), ...o,
});
const rate: Rate = { id: 'r', category: 'Berline', daily: 25000, weekly: 22000, monthly: 20000, driverDaily: 10000, kmPerDay: 200, extraKm: 100, caution: 100000 };
const base = (o: Partial<InsightInput> = {}): InsightInput => ({
  orgName: 'Teranga Auto', vehicles: [veh('a'), veh('b')], clients: [cli('c1')], reservations: [], payments: [], maintenances: [], expenses: [],
  rates: [rate], plans: [], vtc_contracts: [], vtc_payments: [], vtc_adjustments: [], drivers: [], ...o,
});
const kinds = (i: InsightInput) => computeInsights(i, now).map((x) => x.kind);

describe('conseils du copilote', () => {
  it('véhicule déficitaire deux mois de suite', () => {
    const e = (d: number, amount: number) => ({ id: `e${d}`, vehicleId: 'a', date: day(d).slice(0, 10), kind: 'reparation' as const, amount, label: null, mileage: null, reservationId: null });
    const out = computeInsights(base({ expenses: [e(-10, 80000), e(-40, 60000)] }), now);
    const x = out.find((i) => i.kind === 'vehicule_deficitaire');
    expect(x?.title).toContain('DK-a');
    expect(x?.why).toContain('140 000 F');
    // Un mois rentable suffit à ne pas le signaler
    expect(kinds(base({ expenses: [e(-10, 80000), e(-40, 60000)], reservations: [res('r1', { start: day(-50), end: day(-35), total: 300000 })] }))).not.toContain('vehicule_deficitaire');
  });

  it('pannes répétées et entretien prévu au rythme réel', () => {
    const m = (k: number) => ({ id: `m${k}`, vehicleId: 'b', label: 'Panne', start: day(-k * 20), end: day(-k * 20 + 1), cost: 50000 });
    expect(kinds(base({ maintenances: [m(1), m(2), m(3)] }))).toContain('immobilisations');
    const fills = [0, 30, 60].map((k) => ({ id: `f${k}`, vehicleId: 'a', date: day(-k).slice(0, 10), kind: 'carburant' as const, amount: 30000, label: null, mileage: 50000 - k * 150, reservationId: null }));
    expect(kmPerDay(veh('a'), { expenses: fills, reservations: [] }, now)).toBeCloseTo(150, 0);
    const plan = { id: 'p', vehicleId: 'a', label: 'Vidange', everyKm: 10000, everyMonths: null, lastKm: 41500, lastDate: null, active: true, createdAt: day(-100) };
    const out = computeInsights(base({ expenses: fills, plans: [plan] }), now);
    expect(out.find((i) => i.kind === 'entretien_prevu')?.title).toMatch(/Vidange de DK-a à prévoir vers le/);
  });

  it('réservation à risque sans acompte, avec message prêt', () => {
    const out = computeInsights(base({ reservations: [res('r2', { status: 'reservee', start: day(2), end: day(4), total: 75000 })] }), now);
    const x = out.find((i) => i.kind === 'reservation_risque');
    expect(x?.message?.text).toContain('acompte');
    // Client entreprise : pas d'alerte, il paie sur facture
    expect(kinds(base({ clients: [cli('c1', { kind: 'entreprise' })], reservations: [res('r2', { status: 'reservee', start: day(2), end: day(4) })] }))).not.toContain('reservation_risque');
  });

  it('week-end libre et prix', () => {
    expect(kinds(base())).toContain('weekend_libre');
    // Berlines louées en continu sur 30 jours → hausse conseillée
    const busy = ['a', 'b'].map((v) => res(`x${v}`, { vehicleId: v, start: day(-31), end: day(6), status: 'en_cours', total: 800000 }));
    const out = computeInsights(base({ reservations: busy }), now);
    expect(out.find((i) => i.kind === 'prix_hausse')?.why).toContain('27 500 F');
    expect(out.map((i) => i.kind)).not.toContain('weekend_libre');
  });

  it('client fidèle à relancer et actions avant les idées', () => {
    const past = [res('o1', { start: day(-200), end: day(-198) }), res('o2', { start: day(-150), end: day(-140), total: 400000 })];
    const out = computeInsights(base({ clients: [cli('c1'), cli('c2')], reservations: [...past, res('r3', { clientId: 'c2', status: 'reservee', start: day(1), end: day(3) })] }), now);
    expect(out.find((i) => i.kind === 'client_dormant')?.title).toContain('Client c1');
    expect(out[0].level).toBe('action');
  });

  it('budget de service dépassé en flotte interne', () => {
    const out = computeInsights(base({ units: [{ id: 'u', name: 'Projet Eau', monthlyBudget: 300000 }], unitSpend: [{ unitId: 'u', spent: 400000 }] }), now);
    expect(out.find((i) => i.kind === 'budget_service')?.title).toContain('Projet Eau');
  });

  it('l’e-mail de 7 h part avec les conseils même sans alerte', () => {
    const m = digestEmail('Teranga Auto', [], 'https://www.yoonfleet.com', '23/12/2026', [{ title: 'DK-a coûte plus qu’il ne rapporte', why: 'Sur 60 jours…', link: '/vehicules/a' }]);
    expect(m?.text).toContain('CONSEILS DU COPILOTE');
    expect(m?.html).toContain('/vehicules/a');
    expect(digestEmail('X', [], 'https://x', 'd', [])).toBeNull();
  });
});
