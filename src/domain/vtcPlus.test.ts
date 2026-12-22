import { describe, expect, it } from 'vitest';
import type { Driver, Vehicle, VehicleOwner, VtcContract } from './types';
import {
  dossierGaps, freeShifts, matchMoneyLines, ownerBalance, ownerStatement, parseMoneyStatement, phoneKey, shiftClash,
  transportPaperAlerts, vehicleCrew, vtcContractArticles, type StatementInput,
} from './vtcPlus';

const contract = (o: Partial<VtcContract>): VtcContract => ({
  id: 'c1', number: 'VTC-2026-0001', vehicleId: 'v1', driverId: 'd1', formula: 'versement', platform: 'Yango', dailyAmount: 15000,
  restDays: [0], startDate: '2026-12-01', endDate: null, caution: 100000, totalPrice: null, charges: {}, status: 'actif', notes: null,
  createdAt: '2026-12-01T00:00:00Z', ...o,
});
const vehicle = (o: Partial<Vehicle>): Vehicle => ({
  id: 'v1', plate: 'DK-1000-AA', brand: 'Toyota', model: 'Corolla', year: 2020, category: 'Berline', fuel: 'essence', mileage: 1000,
  outOfService: false, insuranceExpiry: null, inspectionExpiry: null, vignetteExpiry: null, ...o,
});
const driver = (o: Partial<Driver>): Driver => ({
  id: 'd1', name: 'Moussa Diop', phone: '+221 77 123 45 67', licenseNumber: null, licenseCategory: null, licenseExpiry: null, active: true,
  notes: null, createdAt: '2026-01-01T00:00:00Z', ...o,
});
const owner = (o: Partial<VehicleOwner>): VehicleOwner => ({
  id: 'o1', name: 'Mamadou Ba', phone: null, email: null, commissionKind: 'pourcentage', commissionRate: 15, payoutMethod: null, notes: null,
  createdAt: '2026-12-01T00:00:00Z', ...o,
});

describe('équipes de chauffeurs', () => {
  it('un contrat sans équipe occupe tout le véhicule', () => {
    const cs = [contract({})];
    expect(shiftClash(cs, 'v1', 'nuit')).toBeTruthy();
    expect(freeShifts(cs, 'v1')).toEqual([]);
  });
  it('jour et nuit se partagent le véhicule, jamais deux jours', () => {
    const cs = [contract({ shift: 'jour' })];
    expect(shiftClash(cs, 'v1', 'nuit')).toBeUndefined();
    expect(shiftClash(cs, 'v1', 'jour')).toBeTruthy();
    expect(shiftClash(cs, 'v1', null)).toBeTruthy();
    expect(freeShifts(cs, 'v1')).toEqual(['nuit', 'relais']);
  });
  it('plusieurs relais possibles, contrats terminés ignorés', () => {
    const cs = [contract({ shift: 'relais' }), contract({ id: 'c2', shift: 'jour', status: 'termine' })];
    expect(shiftClash(cs, 'v1', 'relais')).toBeUndefined();
    expect(shiftClash(cs, 'v1', 'jour')).toBeUndefined();
    expect(shiftClash(cs, 'v1', 'relais', 'c1')).toBeUndefined();
  });
  it('équipe triée jour, nuit, relais', () => {
    const cs = [contract({ id: 'a', shift: 'nuit' }), contract({ id: 'b', shift: 'jour' }), contract({ id: 'c', vehicleId: 'v2' })];
    expect(vehicleCrew(cs, 'v1').map((c) => c.id)).toEqual(['b', 'a']);
  });
});

describe('dossier et papiers', () => {
  it('liste ce qui manque au dossier', () => {
    expect(dossierGaps(driver({}))).toContain('garant');
    const full = driver({ idNumber: '1 234', licenseNumber: 'P1', address: 'Dakar', emergencyName: 'A', emergencyPhone: '77', guarantorName: 'B', guarantorPhone: '78', documents: { piece: 'x', permis: 'y' } });
    expect(dossierGaps(full)).toEqual([]);
  });
  it('alerte licence de transport et carte de taxi', () => {
    const now = new Date('2026-12-22T08:00:00Z');
    const a = transportPaperAlerts([vehicle({ transportLicenseExpiry: '2026-12-20', taxiCardExpiry: '2027-01-10' }), vehicle({ id: 'v2', taxiCardExpiry: '2027-06-01' })], now, 30);
    expect(a.map((x) => [x.paper, x.expired, x.days])).toEqual([['licence', true, -2], ['carte', false, 19]]);
  });
});

describe('gestion pour le compte d’investisseurs', () => {
  const input = (): StatementInput => ({
    vehicles: [vehicle({ ownerId: 'o1' }), vehicle({ id: 'v2', plate: 'DK-2000-AA', ownerId: 'o1' }), vehicle({ id: 'v3', ownerId: null })],
    vtc_contracts: [contract({}), contract({ id: 'c3', vehicleId: 'v3' })],
    vtc_payments: [
      { id: 'p1', contractId: 'c1', paidOn: '2026-12-02', amount: 15000, method: 'wave', reference: null, note: null, createdBy: null, createdAt: '' },
      { id: 'p2', contractId: 'c1', paidOn: '2026-12-03', amount: 15000, method: 'especes', reference: null, note: null, createdBy: null, createdAt: '' },
      { id: 'p3', contractId: 'c1', paidOn: '2026-11-30', amount: 15000, method: 'especes', reference: null, note: null, createdBy: null, createdAt: '' },
      { id: 'p4', contractId: 'c3', paidOn: '2026-12-02', amount: 99000, method: 'especes', reference: null, note: null, createdBy: null, createdAt: '' },
    ],
    expenses: [
      { id: 'e1', vehicleId: 'v1', date: '2026-12-05', kind: 'pneus', amount: 4000, label: null, mileage: null, reservationId: null, chargedTo: 'proprietaire' },
      { id: 'e2', vehicleId: 'v1', date: '2026-12-05', kind: 'carburant', amount: 9000, label: null, mileage: null, reservationId: null, chargedTo: 'chauffeur' },
    ],
    maintenances: [{ id: 'm1', vehicleId: 'v2', start: '2026-12-10T08:00:00Z', end: '2026-12-10T12:00:00Z', kind: 'vidange', cost: 2000 } as never],
    reservations: [],
    owner_payouts: [{ id: 'x1', ownerId: 'o1', paidOn: '2026-12-15', amount: 10000, method: 'wave', reference: null, periodLabel: null, note: null, createdAt: '' }],
  });

  it('commission en pourcentage des recettes', () => {
    const st = ownerStatement(owner({}), input(), '2026-12-01', '2026-12-31');
    expect(st.income).toBe(30000);
    expect(st.costs).toBe(6000); // pneus + vidange, pas le carburant du chauffeur
    expect(st.commission).toBe(4500);
    expect(st.net).toBe(19500);
    expect(st.paid).toBe(10000);
    expect(st.lines).toHaveLength(2);
  });
  it('forfait par véhicule et par mois', () => {
    const st = ownerStatement(owner({ commissionKind: 'forfait', commissionRate: 5000 }), input(), '2026-12-01', '2026-12-31');
    expect(st.commission).toBe(10000); // 2 véhicules, environ 1 mois
    expect(st.net).toBe(30000 - 6000 - 10000);
  });
  it('solde cumulé moins les reversements', () => {
    const b = ownerBalance(owner({}), input(), '2026-12-31');
    // 45 000 de recettes depuis le 30/11, commission 6 750, charges 6 000
    expect(b.net).toBe(45000 - 6750 - 6000);
    expect(b.due).toBe(b.net - 10000);
  });
});

describe('relevés Wave et Orange Money', () => {
  const sheet = [
    ['Relevé marchand'],
    ['Date', 'Type', 'Montant', 'Numéro', 'Nom', 'ID de transaction'],
    ['21/12/2026 07:12', 'Paiement reçu', '15 000', '771234567', 'MOUSSA DIOP', 'T-AAA'],
    ['21/12/2026 08:00', 'Retrait', '5 000', '771234567', '', 'T-BBB'],
    ['21/12/2026 09:30', 'Paiement reçu', '12000', '+221 70 000 00 00', 'INCONNU', 'T-CCC'],
    ['22/12/2026', 'Paiement reçu', '15000', '00221771234567', 'MOUSSA', 'T-DDD'],
  ];
  it('garde les entrées et lit les montants', () => {
    const r = parseMoneyStatement(sheet);
    expect(r.error).toBeNull();
    expect(r.skipped).toBe(1);
    expect(r.lines.map((l) => [l.date, l.amount, l.ref])).toEqual([['2026-12-21', 15000, 'T-AAA'], ['2026-12-21', 12000, 'T-CCC'], ['2026-12-22', 15000, 'T-DDD']]);
  });
  it('signale un fichier sans colonnes reconnues', () => {
    expect(parseMoneyStatement([['a', 'b'], ['1', '2']]).error).toMatch(/introuvables/);
  });
  it('rapproche par numéro et écarte les doublons', () => {
    expect(phoneKey('+221 77 123 45 67')).toBe('771234567');
    const lines = parseMoneyStatement(sheet).lines;
    const payments = [{ id: 'p', contractId: 'c1', paidOn: '2026-12-22', amount: 15000, method: 'wave' as const, reference: 'T-DDD', note: null, createdBy: null, createdAt: '' }];
    const m = matchMoneyLines(lines, 'wave', { contracts: [contract({})], drivers: [driver({})], payments });
    expect(m.map((x) => x.status)).toEqual(['ok', 'inconnu', 'doublon']);
    expect(m[0].contractId).toBe('c1');
    expect(m[0].importRef).toBe('wave:T-AAA');
    // Déjà importé une première fois
    const again = matchMoneyLines(lines, 'wave', { contracts: [contract({})], drivers: [driver({})], payments: [{ ...payments[0], reference: null, importRef: 'wave:T-AAA' }] });
    expect(again[0].status).toBe('doublon');
  });
});

describe('contrat écrit', () => {
  it('reprend les conditions, l’équipe, le garant et le mandat', () => {
    const arts = vtcContractArticles(contract({ shift: 'nuit', lateFee: 1000, graceDays: 2, formula: 'location_vente', totalPrice: 6000000, charges: { carburant: 'chauffeur' } }), {
      vehicle: vehicle({ transportLicense: 'LT-77' }), driver: driver({ guarantorName: 'Awa Diop', guarantorRelation: 'sœur' }), owner: owner({}),
      manager: 'Teranga Auto', money: (n) => `${n} F`, dayNames: ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'], charges: [['carburant', 'Carburant']],
    });
    const text = arts.map((a) => `${a.title}: ${a.body}`).join('\n');
    expect(text).toContain('pour le compte de Mamadou Ba');
    expect(text).toContain('15000 F par jour');
    expect(text).toContain('dimanche');
    expect(text).toContain('équipe de nuit');
    expect(text).toContain('6000000 F');
    expect(text).toContain('Awa Diop');
    expect(text).toContain('LT-77');
    expect(text).toContain('Carburant : le chauffeur');
  });
});
