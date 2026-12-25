import { describe, expect, it } from 'vitest';
import { fineMessage, openFines, shiftAt, validateFine, whoHad, type Fine, type HolderInput } from './fines';
import type { Reservation, VtcContract } from './types';

const res = (extra: Partial<Reservation> = {}): Reservation => ({ id: 'r1', number: 'CT-2026-0001', vehicleId: 'v1', clientId: 'c1', start: '2026-12-10T09:00:00', end: '2026-12-12T09:00:00', withDriver: false, status: 'terminee', dailyRate: 30000, total: 60000, caution: 0, fees: 0, mileageOut: null, mileageIn: null, notes: null, createdAt: '2026-12-01T00:00:00', ...extra });
const vtc = (extra: Partial<VtcContract> = {}): VtcContract => ({ id: 'k1', number: 'VTC-2026-0001', vehicleId: 'v2', driverId: 'd1', formula: 'versement', platform: 'Yango', dailyAmount: 15000, restDays: [0], startDate: '2026-11-01', endDate: null, caution: 0, totalPrice: null, charges: {}, status: 'actif', notes: null, createdAt: '2026-11-01T00:00:00', ...extra });
const base: HolderInput = {
  reservations: [res()], inspections: [], clients: [{ id: 'c1', kind: 'particulier', name: 'Awa Ndiaye', phone: '771234567', email: null, idNumber: null, licenseExpiry: null, score: 'fiable' }],
  drivers: [{ id: 'd1', name: 'Modou Sène', phone: '770000001' }, { id: 'd2', name: 'Ibou Faye', phone: '770000002' }],
  vtc_contracts: [vtc(), vtc({ id: 'k2', number: 'VTC-2026-0002', driverId: 'd2' })], trips: [], departures: [],
};

describe('qui avait le véhicule', () => {
  it('retrouve le client de la location qui couvre l’heure du PV', () => {
    const h = whoHad('v1', '2026-12-11T15:30:00', base);
    expect(h).toEqual([expect.objectContaining({ kind: 'client', name: 'Awa Ndiaye', reservationId: 'r1', confidence: 'certain' })]);
    expect(whoHad('v1', '2026-12-13T15:30:00', base)).toEqual([]);
  });

  it('prend les heures réelles des états des lieux quand elles existent', () => {
    const d = { ...base, inspections: [{ id: 'i1', reservationId: 'r1', kind: 'retour', doneAt: '2026-12-12T20:00:00' } as never] };
    expect(whoHad('v1', '2026-12-12T18:00:00', d)).toHaveLength(1);
  });

  it('désigne le chauffeur quand la location est avec chauffeur', () => {
    const d = { ...base, reservations: [res({ withDriver: true, driverId: 'd1' })] };
    expect(whoHad('v1', '2026-12-11T10:00:00', d)[0]).toMatchObject({ kind: 'chauffeur', name: 'Modou Sène' });
  });

  it('départage deux chauffeurs VTC par leur équipe', () => {
    const d = { ...base, vtc_contracts: [vtc({ shift: 'jour' }), vtc({ id: 'k2', driverId: 'd2', shift: 'nuit' })] };
    expect(whoHad('v2', '2026-12-11T10:00:00', d)).toEqual([expect.objectContaining({ name: 'Modou Sène', confidence: 'certain' })]);
    expect(whoHad('v2', '2026-12-11T23:00:00', d)).toEqual([expect.objectContaining({ name: 'Ibou Faye', confidence: 'certain' })]);
  });

  it('sans équipe, propose les deux chauffeurs comme probables', () => {
    const h = whoHad('v2', '2026-12-11T10:00:00', base);
    expect(h.map((x) => x.confidence)).toEqual(['probable', 'probable']);
  });

  it('retrouve l’employé d’une sortie du carnet de bord', () => {
    const d = { ...base, trips: [{ id: 't1', vehicleId: 'v3', requestId: null, driverName: 'Fatou Diallo', driverId: null, unitId: null, purpose: 'Mission', destination: 'Thiès', startedAt: '2026-12-11T08:00:00', endedAt: '2026-12-11T18:00:00', kmStart: 1, kmEnd: 2, notes: null }] };
    expect(whoHad('v3', '2026-12-11T12:00:00', d)[0]).toMatchObject({ kind: 'employe', name: 'Fatou Diallo', tripId: 't1' });
  });

  it('équipe de jour de 6 h à 18 h', () => {
    expect(shiftAt('2026-12-11T06:00:00')).toBe('jour');
    expect(shiftAt('2026-12-11T18:00:00')).toBe('nuit');
  });
});

describe('suivi des amendes', () => {
  const now = new Date('2026-12-20T10:00:00Z');
  it('contrôle la saisie', () => {
    const ok = { vehicleId: 'v1', occurredAt: '2026-12-11T15:30:00', amount: 6000, reference: null, place: null, offence: null, notes: null };
    expect(validateFine(ok, now)).toBeNull();
    expect(validateFine({ ...ok, amount: 0 }, now)).toMatch(/Montant/);
    expect(validateFine({ ...ok, occurredAt: '2027-01-11T15:30:00' }, now)).toMatch(/futur/);
  });

  it('prépare un message au conducteur selon son statut', () => {
    const m = fineMessage({ occurredAt: '2026-12-11T15:30:00', place: 'VDN', offence: 'Excès de vitesse', amount: 6000, reference: 'A-12', dueOn: '2026-12-31' }, { name: 'Modou', kind: 'chauffeur_vtc' }, 'DK-1-AA', 'DLE', (n) => `${n} F`);
    expect(m).toContain('excès de vitesse à VDN');
    expect(m).toContain('PV n° A-12');
    expect(m).toContain('compte de versements');
  });

  it('liste les amendes à suivre, les plus urgentes d’abord', () => {
    const f = (id: string, status: Fine['status'], dueOn: string | null) => ({ id, status, dueOn }) as Fine;
    expect(openFines([f('a', 'payee', '2026-12-01'), f('b', 'designe', '2026-12-30'), f('c', 'a_traiter', '2026-12-22'), f('d', 'refacturee', null)]).map((x) => x.id)).toEqual(['c', 'b', 'd']);
  });
});
