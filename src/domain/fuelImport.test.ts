import { describe, expect, it } from 'vitest';
import { parseFuelStatement, parseNumber } from './fuelImport';
import type { FuelCard } from './types';

const card = (id: string, last4: string, vehicleId: string | null): FuelCard => ({ id, provider: 'TotalEnergies', label: null, last4, vehicleId, driverId: null, monthlyLimit: null, active: true, createdAt: '' });
const ctx = {
  vehicles: [{ id: 'v1', plate: 'DK-2210-AB' }, { id: 'v2', plate: 'AA-732-RG' }],
  cards: [card('c1', '4821', 'v1'), card('c2', '7390', null)],
  expenses: [] as { vehicleId: string; date: string; kind: 'carburant'; amount: number; importRef?: string | null }[],
  today: '2026-12-04',
};

describe('nombres des relevés', () => {
  it('comprend les formats français', () => {
    expect(parseNumber('45,50')).toBe(45.5);
    expect(parseNumber('52 000 FCFA')).toBe(52000);
    expect(parseNumber('52.000')).toBe(52000);
    expect(parseNumber('45.5 L')).toBe(45.5);
    expect(parseNumber('abc')).toBe('invalid');
  });
});

describe('relevé de carte carburant', () => {
  const sheet = [
    ['Relevé TotalEnergies'],
    [],
    ['Date transaction', 'N° carte', 'Produit', 'Quantité', 'Montant TTC', 'Kilométrage', 'Station', 'N° transaction'],
    ['15/11/2026 08:32', '7890 1234 5678 4821', 'Gasoil', '68,4', '52 000', '61050', 'Total Ngor', 'T-1'],
    ['16/11/2026', '**** 4821', 'Lavage', '', '3 000', '', 'Total Ngor', 'T-2'],
    ['17/11/2026', '**** 7390', 'Gasoil', '50', '38000', '', 'Total VDN', 'T-3'],
    ['18/11/2026', '**** 9999', 'Gasoil', '50', '38000', '', '', 'T-4'],
    ['19/11/2026', '**** 4821', 'Gasoil', '', '-10000', '', '', 'T-5'],
    ['20/12/2026', '**** 4821', 'Gasoil', '30', '24000', '', '', 'T-6'],
  ];

  it('rattache chaque plein au véhicule de la carte et écarte le reste', () => {
    const r = parseFuelStatement(sheet as never, ctx);
    expect(r.missingColumns).toEqual([]);
    expect(r.rows).toEqual([
      expect.objectContaining({ vehicleId: 'v1', date: '2026-11-15', amount: 52000, liters: 68.4, mileage: 61050, fuelCardId: 'c1', payment: 'carte_carburant', label: 'Total Ngor', importRef: 'ref:T-1' }),
    ]);
    expect(r.skipped.map((s) => s.message)).toEqual([expect.stringMatching(/hors carburant/), expect.stringMatching(/négatif/)]);
    expect(r.errors.map((e) => e.message)).toEqual([
      expect.stringMatching(/7390 rattachée à aucun véhicule/),
      expect.stringMatching(/9999 inconnue/),
      expect.stringMatching(/futur/),
    ]);
    expect(r.unknownCards).toEqual(['9999']);
  });

  it('l’immatriculation prime et une ligne déjà importée ou saisie à la main est ignorée', () => {
    const s = [
      ['Date', 'Immat', 'Montant', 'Litres'],
      ['01/11/2026', 'aa 732 rg', '40000', '50'],
      ['02/11/2026', 'DK-2210-AB', '30000', '40'],
      ['03/11/2026', 'DK-9999-ZZ', '30000', '40'],
    ];
    const r = parseFuelStatement(s as never, {
      ...ctx,
      expenses: [
        { vehicleId: 'v2', date: '2026-11-01', kind: 'carburant', amount: 1, importRef: '2026-11-01|AA732RG|40000|50|' },
        { vehicleId: 'v1', date: '2026-11-02', kind: 'carburant', amount: 30000, importRef: null },
      ],
    });
    expect(r.rows).toEqual([]);
    expect(r.skipped.map((x) => x.message)).toEqual(['déjà importée', expect.stringMatching(/à la main/)]);
    expect(r.errors[0].message).toMatch(/DK-9999-ZZ.*inconnue/);
  });

  it('signale les colonnes indispensables manquantes', () => {
    expect(parseFuelStatement([['Jour', 'Litres']] as never, ctx).missingColumns).toEqual(['Montant', 'Carte ou Immatriculation']);
  });
});
