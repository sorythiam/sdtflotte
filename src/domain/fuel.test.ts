import { describe, expect, it } from 'vitest';
import { cardSpend, defaultCard, fuelAnomaly, fuelByVehicle, fuelSegments, mileageIssues, validateFuelCard } from './fuel';
import { validateExpense } from './expenses';
import type { Expense, FuelCard } from './types';

let n = 0;
const fill = (date: string, mileage: number | null, liters: number | null, amount = liters ? liters * 800 : 40000, extra: Partial<Expense> = {}): Expense => ({
  id: `e${++n}`, vehicleId: 'v1', date, kind: 'carburant', amount, label: null, mileage, reservationId: null, liters, fullTank: true, ...extra,
});

describe('consommation plein à plein', () => {
  it('mesure la distance entre deux pleins complets', () => {
    const segs = fuelSegments([fill('2026-11-01', 10000, 50), fill('2026-11-08', 10500, 45)], 'v1');
    expect(segs).toHaveLength(1);
    expect(segs[0]).toMatchObject({ km: 500, liters: 45, per100: 9 });
  });

  it('additionne les pleins partiels jusqu’au plein complet suivant', () => {
    const segs = fuelSegments([
      fill('2026-11-01', 10000, 50),
      fill('2026-11-03', 10200, 10, undefined, { fullTank: false }),
      fill('2026-11-06', 10600, 38),
    ], 'v1');
    expect(segs).toEqual([expect.objectContaining({ km: 600, liters: 48, per100: 8 })]);
  });

  it('un plein sans litres coupe la chaîne, sans fausser la mesure', () => {
    const segs = fuelSegments([fill('2026-11-01', 10000, 50), fill('2026-11-03', 10300, null), fill('2026-11-06', 10600, 40), fill('2026-11-09', 11000, 32)], 'v1');
    expect(segs).toEqual([expect.objectContaining({ fromKm: 10600, km: 400, per100: 8 })]);
  });

  it('ignore un compteur qui recule et le signale', () => {
    const list = [fill('2026-11-01', 10000, 50), fill('2026-11-05', 9000, 40), fill('2026-11-09', 9400, 32)];
    expect(fuelSegments(list, 'v1')).toEqual([expect.objectContaining({ km: 400 })]);
    expect(mileageIssues(list, 'v1').map((e) => e.mileage)).toEqual([9000]);
  });

  it('ne compte que le véhicule demandé et seulement le carburant', () => {
    const other = fill('2026-11-08', 10500, 45, undefined, { vehicleId: 'v2' });
    const tyres = { ...fill('2026-11-08', 10500, null), kind: 'pneus' as const };
    expect(fuelSegments([fill('2026-11-01', 10000, 50), other, tyres], 'v1')).toEqual([]);
  });
});

describe('synthèse par véhicule', () => {
  it('donne litres, L/100, coût au km et prix au litre', () => {
    const [l] = fuelByVehicle([fill('2026-11-01', 10000, 50, 40000), fill('2026-11-08', 10500, 45, 36000), fill('2026-11-09', null, null, 5000)], ['v1'], '2026-11-01', '2026-11-30');
    expect(l).toMatchObject({ amount: 81000, liters: 95, fills: 3, km: 500, per100: 9, costPerKm: 72, pricePerLiter: 800, missingLiters: 1 });
  });

  it('sans mesure, pas de consommation inventée', () => {
    const [l] = fuelByVehicle([fill('2026-11-01', 10000, 50)], ['v1'], '2026-11-01', '2026-11-30');
    expect(l.per100).toBeNull();
    expect(l.costPerKm).toBeNull();
  });
});

describe('consommation anormale', () => {
  const history = (last: number) => [
    fill('2026-10-01', 10000, 40), fill('2026-10-05', 10500, 40), fill('2026-10-10', 11000, 40), fill('2026-10-15', 11500, 40), fill('2026-10-20', 12000, last),
  ];
  it('signale une hausse de plus de 25 % par rapport à l’habitude du véhicule', () => {
    expect(fuelAnomaly(history(55), 'v1')).toMatchObject({ usual: 8, excess: 38 });
  });
  it('reste silencieux dans la marge normale ou sans historique suffisant', () => {
    expect(fuelAnomaly(history(44), 'v1')).toBeNull();
    expect(fuelAnomaly(history(55).slice(2), 'v1')).toBeNull();
  });
});

describe('cartes carburant', () => {
  const card = (id: string, vehicleId: string | null, driverId: string | null = null, active = true): FuelCard => ({ id, provider: 'TotalEnergies', label: null, last4: '1234', vehicleId, driverId, monthlyLimit: 200000, active, createdAt: '' });
  it('propose la carte du véhicule, puis celle du chauffeur, jamais une carte désactivée', () => {
    const cards = [card('c1', 'v1', null, false), card('c2', null, 'd1'), card('c3', 'v2')];
    expect(defaultCard(cards, 'v1', 'd1')?.id).toBe('c2');
    expect(defaultCard(cards, 'v2')?.id).toBe('c3');
    expect(defaultCard(cards, 'v1')).toBeNull();
  });
  it('totalise la dépense d’une carte sur le mois', () => {
    const list = [fill('2026-11-02', 1, 10, 50000, { fuelCardId: 'c1' }), fill('2026-11-20', 2, 10, 70000, { fuelCardId: 'c1' }), fill('2026-12-01', 3, 10, 9000, { fuelCardId: 'c1' }), fill('2026-11-03', 4, 10, 1000)];
    expect(cardSpend(list, 'c1', '2026-11')).toBe(120000);
  });
  it('refuse un numéro complet : 4 derniers chiffres seulement', () => {
    expect(validateFuelCard({ provider: 'Shell', label: null, last4: '1234567812345678', vehicleId: null, driverId: null, monthlyLimit: null, active: true })).toMatch(/4 derniers chiffres/);
    expect(validateFuelCard({ provider: 'Shell', label: null, last4: '5678', vehicleId: null, driverId: null, monthlyLimit: 150000, active: true })).toBeNull();
  });
});

describe('saisie d’un plein', () => {
  const base = { vehicleId: 'v1', date: '2026-11-01', kind: 'carburant' as const, amount: 40000, label: null, mileage: 10000, reservationId: null };
  it('contrôle les litres et la cohérence du paiement', () => {
    expect(validateExpense({ ...base, liters: 50 }, '2026-12-01')).toBeNull();
    expect(validateExpense({ ...base, liters: 0 }, '2026-12-01')).toMatch(/litres/);
    expect(validateExpense({ ...base, kind: 'pneus', liters: 20 }, '2026-12-01')).toMatch(/carburant/);
    expect(validateExpense({ ...base, liters: 50, fuelCardId: 'c1', payment: 'especes' }, '2026-12-01')).toMatch(/Carte carburant/);
  });
});

describe('gasoil et essence', () => {
  it('sépare les totaux et les prix au litre par carburant', async () => {
    const { byGrade, fuelByVehicle } = await import('./fuel');
    const list = [
      fill('2026-11-01', 10000, 50, 40000), fill('2026-11-08', 10500, 45, 36000),
      fill('2026-11-02', 5000, 30, 27000, { vehicleId: 'v2' }), fill('2026-11-09', 5400, 28, 25200, { vehicleId: 'v2' }),
      fill('2026-11-03', 100, 10, 9000, { vehicleId: 'v3' }),
    ];
    const lines = fuelByVehicle(list, ['v1', 'v2', 'v3'], '2026-11-01', '2026-11-30');
    const fuel = { v1: 'diesel', v2: 'essence', v3: 'electrique' } as const;
    const g = byGrade(lines, (id) => fuel[id as keyof typeof fuel]);
    expect(g.map((x) => x.grade)).toEqual(['gasoil', 'essence']);
    expect(g[0]).toMatchObject({ amount: 76000, liters: 95, pricePerLiter: 800, km: 500, per100: 9 });
    expect(g[1]).toMatchObject({ amount: 52200, liters: 58, pricePerLiter: 900, km: 400, per100: 7 });
  });
});
