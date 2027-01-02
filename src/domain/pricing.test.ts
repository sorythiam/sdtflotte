import { describe, expect, it } from 'vitest';
import { OFFER, offerQuote, perVehicleDay, unitFor, type Billing, type MetierPaye, type Offre } from './pricing';
import { SAAS_VAT_RATE } from './saas';

const ttc = (ht: number) => ht + Math.round((ht * SAAS_VAT_RATE) / 100);
const q = (vehicles: number, metiers: MetierPaye[], billing: Billing, offre: Offre = 'metiers') => offerQuote({ offre, vehicles, metiers, billing });

// Tableau de la section 8 des consignes du 2 janvier 2027.
describe('cas chiffrés de l’offre', () => {
  const cases: [string, number, MetierPaye[], Billing, Offre, number, number][] = [
    ['Location, 10 véhicules, 12 mois', 10, [], 'annuel', 'metiers', 420000, 495600],
    ['Location et excursions, 10 véhicules, 12 mois', 10, ['tourisme'], 'annuel', 'metiers', 660000, 778800],
    ['VTC, 10 véhicules, 6 mois', 10, ['vtc'], 'semestriel', 'metiers', 297000, 350460],
    ['VTC, 5 véhicules, 6 mois', 5, ['vtc'], 'semestriel', 'metiers', 181500, 214170],
    ['Les trois métiers, 10 véhicules, 12 mois', 10, ['vtc', 'tourisme'], 'annuel', 'metiers', 780000, 920400],
    ['Les trois métiers, 25 véhicules, 12 mois', 25, ['vtc', 'tourisme'], 'annuel', 'metiers', 1770000, 2088600],
    ['Location, 3 véhicules (5 facturés), 6 mois', 3, [], 'semestriel', 'metiers', 115500, 136290],
    ['Flotte d’entreprise, 30 véhicules, 12 mois', 30, [], 'annuel', 'entreprise', 1620000, 1911600],
  ];
  for (const [name, n, metiers, billing, offre, ht, total] of cases) {
    it(name, () => {
      const r = q(n, metiers, billing, offre);
      expect(r.totalHt).toBe(ht);
      expect(ttc(r.totalHt)).toBe(total);
      // Mise en service à 0 dans chaque cas, sur sa propre ligne.
      const setup = r.lines.find((l) => l.kind === 'mise_en_service')!;
      expect(setup.totalHt).toBe(0);
      // Une ligne par élément, et leur somme fait le total.
      expect(r.lines.reduce((s, l) => s + l.totalHt, 0)).toBe(ht);
      expect(r.perMonthHt * r.months).toBe(ht);
    });
  }
});

describe('grille', () => {
  it('6 mois = base + 10 %', () => {
    expect(unitFor(3500, 'semestriel')).toBe(3850);
    expect(unitFor(10000, 'semestriel')).toBe(11000);
    expect(unitFor(20000, 'semestriel')).toBe(22000);
    expect(unitFor(30000, 'semestriel')).toBe(33000);
    expect(unitFor(4500, 'semestriel')).toBe(4950);
    expect(unitFor(3500, 'annuel')).toBe(3500);
  });
  it('minimum de 5 véhicules facturés : 17 500 par mois en annuel', () => {
    expect(q(1, [], 'annuel')).toMatchObject({ billedVehicles: 5, perMonthHt: 17500 });
  });
  it('de 20 à 21 véhicules, chaque métier passe à 30 000', () => {
    const at20 = q(20, ['vtc', 'tourisme'], 'annuel');
    const at21 = q(21, ['vtc', 'tourisme'], 'annuel');
    expect(at20.perMonthHt).toBe(20 * 3500 + 10000 + 20000);
    expect(at21.perMonthHt).toBe(21 * 3500 + 30000 + 30000);
    expect(at21.lines.filter((l) => l.kind === 'metier').map((l) => l.unitMonthHt)).toEqual([30000, 30000]);
    expect(q(21, ['vtc', 'tourisme'], 'semestriel').lines.filter((l) => l.kind === 'metier').map((l) => l.unitMonthHt)).toEqual([33000, 33000]);
  });
  it('la flotte d’entreprise ignore les métiers', () => {
    expect(q(30, ['vtc'], 'annuel', 'entreprise').metiers).toEqual([]);
  });
  it('au-delà de 100 véhicules : remise de volume et devis', () => {
    expect(q(100, [], 'annuel').onQuote).toBe(false);
    const big = q(110, [], 'annuel');
    expect(big.onQuote).toBe(true);
    expect(big.perMonthHt).toBe(100 * 3500 + Math.round(10 * 3500 * 0.8));
  });
  it('pilote de la flotte d’entreprise : 3 mois sur 10 véhicules', () => {
    expect(q(4, [], 'pilote', 'entreprise')).toMatchObject({ months: 3, billedVehicles: 10, totalHt: 4500 * 10 * 3 });
  });
  it('environ 117 FCFA par véhicule et par jour', () => {
    expect(perVehicleDay()).toBe(117);
    expect(OFFER.setupFeeHt).toBe(0);
  });
});

describe('tarif par client', () => {
  const now = new Date('2027-01-10T10:00:00Z');
  it('prix fondateur du véhicule jusqu’à son échéance, puis la grille', () => {
    const tariff = { vehicleMonthHt: 3000, until: '2027-06-30T00:00:00Z' };
    expect(offerQuote({ vehicles: 10, billing: 'annuel', tariff, now }).totalHt).toBe(360000);
    expect(offerQuote({ vehicles: 10, billing: 'semestriel', tariff, now }).lines[0].unitMonthHt).toBe(3300);
    expect(offerQuote({ vehicles: 10, billing: 'annuel', tariff, now: new Date('2027-07-01T00:00:00Z') }).totalHt).toBe(420000);
  });
  it('exception SDT : excursions incluses', () => {
    const r = offerQuote({ vehicles: 10, metiers: ['tourisme'], billing: 'annuel', tariff: { included: ['tourisme'] }, now });
    expect(r.totalHt).toBe(420000);
    expect(r.lines.find((l) => l.metier === 'tourisme')).toMatchObject({ included: true, totalHt: 0 });
  });
});
