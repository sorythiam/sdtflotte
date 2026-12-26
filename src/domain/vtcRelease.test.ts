import { describe, expect, it } from 'vitest';
import type { VtcAdjustment, VtcContract } from './types';
import { whoHad } from './fines';
import { blockedReason, bookingsOn, freedDays, periods, releaseMessage, releasePlan, vtcBlocking } from './vtcRelease';
import { inVtc, vtcBalance, vtcDay, vtcOverlap } from './vtc';

const c = (x: Partial<VtcContract> = {}): VtcContract => ({
  id: 'c', number: 'VTC-2026-0001', vehicleId: 'v', driverId: 'd', formula: 'versement', platform: 'Yango', dailyAmount: 15000,
  restDays: [0], startDate: '2026-11-02', endDate: null, caution: 0, totalPrice: null, charges: {}, status: 'actif', notes: null, createdAt: '', ...x,
});
const adj = (day: string, libere = true, contractId = 'c'): VtcAdjustment => ({ id: contractId + day, contractId, kind: 'jour_offert', day, amount: 0, note: libere ? 'Véhicule libéré : location' : 'Véhicule au garage', createdBy: null, createdAt: '', libere });
const money = (n: number) => `${n.toLocaleString('fr-FR')} FCFA`;

describe('libérer un véhicule VTC (lot C)', () => {
  const freed = [adj('2026-12-03'), adj('2026-12-04')];
  it('le véhicule est libre par jours entiers, sur les jours libérés seulement', () => {
    expect(vtcOverlap('v', '2026-12-03T09:00:00Z', '2026-12-04T18:00:00Z', [c()], freed)).toBeUndefined();
    expect(vtcOverlap('v', '2026-12-03T09:00:00Z', '2026-12-05T10:00:00Z', [c()], freed)?.id).toBe('c');
    expect(vtcOverlap('v', '2026-12-03T09:00:00Z', '2026-12-04T18:00:00Z', [c()])?.id).toBe('c');
    expect(blockedReason('v', '2026-12-03T09:00:00Z', '2026-12-05T10:00:00Z', [c()], freed)).toContain('du 03/12/2026 au 04/12/2026 seulement');
    expect(inVtc('v', [c()], '2026-12-03', freed)).toBeUndefined();
    expect(inVtc('v', [c()], '2026-12-05', freed)?.id).toBe('c');
  });
  it('un jour simplement offert (garage) ne libère pas le véhicule', () => {
    expect(vtcBlocking('v', '2026-12-03', '2026-12-03', [c()], [adj('2026-12-03', false)])?.id).toBe('c');
  });
  it('rien n’est dû les jours libérés : même solde partout', () => {
    const now = new Date('2026-12-05T18:00:00Z');
    const avec = vtcBalance(c({ startDate: '2026-12-01' }), [], [], now, freed);
    const sans = vtcBalance(c({ startDate: '2026-12-01' }), [], [], now);
    expect(sans.balance - avec.balance).toBe(30000);
    expect(vtcDay(c(), [], freed, '2026-12-03').state).toBe('non_du');
  });
  it('aperçu : jours sans versement et montant, repos exclu', () => {
    // 5 au 7 décembre 2026 : samedi, dimanche (repos), lundi.
    const p = releasePlan('v', '2026-12-05', '2026-12-07', [c()], []);
    expect(p).toHaveLength(1);
    expect(p[0].days).toEqual(['2026-12-05', '2026-12-06', '2026-12-07']);
    expect(p[0].dueDays).toEqual(['2026-12-05', '2026-12-07']);
    expect(p[0].amount).toBe(30000);
    // Un jour déjà non dû (garage) n'est pas compté deux fois.
    expect(releasePlan('v', '2026-12-05', '2026-12-07', [c()], [adj('2026-12-05', false)])[0].amount).toBe(15000);
  });
  it('véhicule partagé jour et nuit : les deux contrats sont libérés ensemble, sinon il reste pris', () => {
    const jour = c({ id: 'j', shift: 'jour' });
    const nuit = c({ id: 'n', shift: 'nuit', driverId: 'd2', dailyAmount: 10000 });
    const plan = releasePlan('v', '2026-12-03', '2026-12-03', [jour, nuit], []);
    expect(plan.map((p) => p.contract.id)).toEqual(['j', 'n']);
    expect(plan.reduce((s, p) => s + p.amount, 0)).toBe(25000);
    expect(vtcBlocking('v', '2026-12-03', '2026-12-03', [jour, nuit], [adj('2026-12-03', true, 'j')])?.id).toBe('n');
    expect(vtcBlocking('v', '2026-12-03', '2026-12-03', [jour, nuit], [adj('2026-12-03', true, 'j'), adj('2026-12-03', true, 'n')])).toBeUndefined();
  });
  it('annuler : refusé si une location ou une sortie est prévue', () => {
    const r = [{ vehicleId: 'v', status: 'reservee', start: '2026-12-04T08:00:00Z', end: '2026-12-04T20:00:00Z', number: 'LOC-1' }];
    expect(bookingsOn('v', ['2026-12-03', '2026-12-04'], r, [])).toEqual(['location LOC-1']);
    expect(bookingsOn('v', ['2026-12-03'], r, [])).toEqual([]);
    expect(periods(freedDays('c', [...freed, adj('2026-12-10')]))).toEqual([
      { from: '2026-12-03', to: '2026-12-04', days: ['2026-12-03', '2026-12-04'] },
      { from: '2026-12-10', to: '2026-12-10', days: ['2026-12-10'] },
    ]);
  });
  it('message WhatsApp au chauffeur', () => {
    const m = releaseMessage('Modou Faye', 'DK-7301-BF', '2026-12-03', '2026-12-04', 30000, 'SDT', money);
    expect(m).toContain('Bonjour Modou');
    expect(m).toContain('du 03/12/2026 au 04/12/2026');
    expect(m).toContain('Aucun versement');
  });
  it('amende pendant une période libérée : pas au chauffeur VTC', () => {
    const input = { reservations: [], inspections: [], clients: [], drivers: [{ id: 'd', name: 'Modou', phone: '77' }], vtc_contracts: [c()], trips: [], departures: [] };
    expect(whoHad('v', '2026-12-03T10:00:00', input).map((h) => h.kind)).toEqual(['chauffeur_vtc']);
    expect(whoHad('v', '2026-12-03T10:00:00', { ...input, vtc_adjustments: freed })).toEqual([]);
  });
});
