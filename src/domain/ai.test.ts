import { describe, expect, it } from 'vitest';
import { aiQuota, contextText, importRowsToSheet, sanitizeResult, systemPrompt, type AiContext } from './ai';
import { demoAssist } from './aiDemo';
import { parseClients, parseVehicles } from './importer';

const ctx: AiContext = {
  vehicles: [{ id: 'v1', plate: 'DK-1000-AA', brand: 'Suzuki', model: 'Celerio', mileage: 52000 }],
  drivers: [{ id: 'd1', name: 'Modou Faye', phone: '+221 77 655 12 90' }],
  clients: [{ id: 'c1', name: 'Awa Diop', phone: '+221 77 000 00 00' }],
  contracts: [{ id: 'k1', number: 'VTC-2026-0001', driverId: 'd1', vehicleId: 'v1', dailyAmount: 15000 }],
};
const today = '2026-12-22';

describe('contrôle des propositions du copilote', () => {
  it('garde un versement complet et met les valeurs par défaut', () => {
    const r = sanitizeResult({ summary: 'ok', actions: [{ type: 'versement_vtc', confidence: 'haute', contractId: 'k1', amount: 15000.4, method: 'wave' }] }, ctx, today);
    expect(r.actions).toEqual([expect.objectContaining({ type: 'versement_vtc', contractId: 'k1', amount: 15000, method: 'wave', date: today })]);
  });
  it('n’accepte jamais un identifiant inventé', () => {
    const r = sanitizeResult({ actions: [
      { type: 'versement_vtc', confidence: 'haute', contractId: 'inventé', amount: 10000 },
      { type: 'depense', confidence: 'haute', vehicleId: 'v999', amount: 5000, expenseKind: 'carburant' },
    ] }, ctx, today);
    expect(r.actions[0].type).toBe('question');
    expect(r.actions[1]).toMatchObject({ type: 'depense', vehicleId: null, confidence: 'basse' });
  });
  it('vérifie montants, dates et types de document', () => {
    const r = sanitizeResult({ actions: [
      { type: 'depense', confidence: 'haute', vehicleId: 'v1', amount: -3, expenseKind: 'carburant' },
      { type: 'echeance', confidence: 'haute', vehicleId: 'v1', document: 'assurance', expiry: '31/12/2027' },
      { type: 'echeance', confidence: 'haute', vehicleId: 'v1', document: 'visite', expiry: '2027-06-30' },
      { type: 'depense', confidence: 'moyenne', vehicleId: 'v1', amount: 31000, expenseKind: 'bidon', liters: 40, date: 'hier' },
      { type: 'inconnu' },
    ] }, ctx, today);
    expect(r.actions.map((a) => a.type)).toEqual(['question', 'question', 'echeance', 'depense']);
    expect(r.actions[3]).toMatchObject({ expenseKind: 'autre', date: today, liters: 40 });
  });
  it('réservation : heures locales et client inconnu gardé par son nom', () => {
    const r = sanitizeResult({ actions: [{ type: 'reservation', confidence: 'moyenne', vehicleId: 'v1', clientName: 'M. Diop', start: '2027-01-03T09:00', end: '2027-01-07T18:00:00', withDriver: true }] }, ctx, today);
    expect(r.actions[0]).toMatchObject({ clientId: null, clientName: 'M. Diop', start: '2027-01-03T09:00', end: '2027-01-07T18:00', withDriver: true });
  });
  it('limite à 10 actions et résume toujours', () => {
    const r = sanitizeResult({ actions: Array.from({ length: 20 }, () => ({ type: 'question', question: 'x' })) }, ctx, today);
    expect(r.actions).toHaveLength(10);
    expect(sanitizeResult(null, ctx, today).summary).toMatch(/rien/i);
  });
});

describe('consignes et contexte', () => {
  it('donne au modèle les identifiants et la date', () => {
    const t = contextText(ctx);
    expect(t).toContain('k1 | VTC-2026-0001 | Modou Faye | DK-1000-AA | 15000/jour');
    expect(systemPrompt('saisie', today)).toContain(today);
    expect(systemPrompt('import', today, 'clients')).toContain('phone');
  });
  it('quotas par formule', () => {
    expect(aiQuota('essentiel', false)).toBeLessThan(aiQuota('pro', false));
    expect(aiQuota('essentiel', true)).toBe(150);
  });
});

describe('import du cahier', () => {
  it('les lignes lues passent par la revue habituelle', () => {
    const sheet = importRowsToSheet('vehicles', [
      { plate: 'DK-9001-ZZ', brand: 'Toyota', model: 'Corolla', category: 'Berline', year: 2019, mileage: 98000 },
      { plate: 'DK-9002-ZZ', brand: 'Hyundai', model: 'H1', category: 'Inconnue' },
    ]);
    const r = parseVehicles(sheet, { categories: ['Berline'], existingPlates: [], quota: 50, activeCount: 0 });
    expect(r.missingColumns).toEqual([]);
    expect(r.rows).toHaveLength(1);
    expect(r.errors).toHaveLength(1);
    const c = parseClients(importRowsToSheet('clients', [{ name: 'Awa Diop', phone: '77 123 45 67', kind: 'Particulier' }]), { existingPhones: [] });
    expect(c.rows[0]).toMatchObject({ name: 'Awa Diop' });
  });
});

describe('copilote de démonstration', () => {
  it('reconnaît un versement et un plein', () => {
    const r = demoAssist({ orgId: 'x', mode: 'saisie', today, text: 'Modou a versé 15 000 par Wave\nPlein de 40 litres pour la Celerio à 31 000' }, ctx);
    expect(r.result!.actions).toEqual([
      expect.objectContaining({ type: 'versement_vtc', contractId: 'k1', amount: 15000, method: 'wave' }),
      expect.objectContaining({ type: 'depense', vehicleId: 'v1', amount: 31000, liters: 40, expenseKind: 'carburant' }),
    ]);
  });
});
