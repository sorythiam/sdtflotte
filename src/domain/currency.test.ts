import { afterEach, describe, expect, it } from 'vitest';
import { cur, currencyForCountry, roundPrice, saasPrice, setCurrency, toCurrencyCode } from './currency';
import { money } from './format';
import { OFFER } from './pricing';
import { priceFor } from './tariff';
import type { Rate, Season } from './types';

afterEach(() => setCurrency('XOF'));

describe('devise de l’entreprise', () => {
  it('propose la devise du pays', () => {
    expect(currencyForCountry('SN')).toBe('XOF');
    expect(currencyForCountry('CM')).toBe('XAF');
    expect(currencyForCountry('GQ')).toBe('XAF');
    expect(currencyForCountry('GN')).toBe('GNF');
    expect(currencyForCountry('MR')).toBe('MRU');
  });

  it('lit les anciennes valeurs comme du FCFA', () => {
    expect(toCurrencyCode('FCFA')).toBe('XOF');
    expect(toCurrencyCode(null)).toBe('XOF');
    expect(toCurrencyCode('GNF')).toBe('GNF');
  });

  it('affiche les montants dans la devise courante', () => {
    expect(money(25000)).toMatch(/^25.000.FCFA$/);
    setCurrency('XAF');
    expect(cur()).toBe('FCFA');
    setCurrency('GNF');
    expect(money(375000)).toMatch(/^375.000.GNF$/);
    setCurrency('MRU');
    expect(money(1750)).toMatch(/MRU$/);
    expect(money(1750, '')).not.toMatch(/MRU/);
  });

  it('arrondit les prix calculés au pas de la devise', () => {
    expect(roundPrice(25049)).toBe(25000);
    setCurrency('GNF');
    expect(roundPrice(376400)).toBe(376000);
    setCurrency('MRU');
    expect(roundPrice(1754)).toBe(1750);
  });

  it('convertit la grille Yoon Fleet en GNF et en MRU, à prix ronds', () => {
    const year = OFFER.vehicleMonthHt * 12; // 42 000 FCFA par véhicule et par an
    expect(saasPrice(year, 'XOF')).toBe(42000);
    expect(saasPrice(year, 'XAF')).toBe(42000);
    expect(saasPrice(year, 'GNF')).toBe(630000);
    expect(saasPrice(OFFER.entrepriseVehicleMonthHt * 12, 'GNF')).toBe(810000);
    expect(saasPrice(year, 'MRU')).toBe(2950);
    expect(saasPrice(OFFER.entrepriseVehicleMonthHt * 12, 'MRU')).toBe(3800);
    expect(saasPrice(1, 'GNF')).toBe(5000);
  });

  it('applique une saison en restant sur des prix ronds en ouguiyas', () => {
    setCurrency('MRU');
    const rate: Rate = { id: 'r', category: 'SUV', daily: 1755, weekly: 1540, monthly: 1260, driverDaily: 700, kmPerDay: 250, extraKm: 10, caution: 10500, halfDay: 1100 };
    const fetes: Season = { id: 'f', label: 'Fêtes', startDate: '2026-12-20', endDate: '2027-01-05', recurring: true, percent: 15, active: true, createdAt: '' };
    const p = priceFor({ formula: 'demi_journee', rate, start: '2026-12-24T08:00:00.000Z', end: '2026-12-24T12:00:00.000Z', withDriver: false, seasons: [fetes] });
    expect(p.rental).toBe(1270); // 1 100 + 15 % = 1 265, arrondi à 10 MRU
  });
});
