import { describe, expect, it } from 'vitest';
import { addOverdueEntry, complaintTimeline, lateText, OVERDUE_STEPS, overdueMessages, overdueStatus, secondContact, stepDone } from './nonReturn';
import type { Client, Reservation } from './types';

const r = { id: 'r1', number: 'CT-2026-0042', vehicleId: 'v1', clientId: 'c1', start: '2026-12-20T09:00:00Z', end: '2026-12-22T09:00:00Z', withDriver: false, status: 'en_cours', dailyRate: 30000, total: 60000, caution: 150000, fees: 0, mileageOut: 41000, mileageIn: null, notes: null, createdAt: '2026-12-19T10:00:00Z' } as Reservation;
const client: Client = { id: 'c1', kind: 'particulier', name: 'Awa Ndiaye', phone: '771234567', email: null, idNumber: null, licenseExpiry: null, score: 'fiable', refName: 'Moussa Ndiaye', refPhone: '770000000', refRelation: 'Frère' };
const at = (h: number) => new Date(Date.parse(r.end) + h * 3600000);

describe('procédure de non-retour', () => {
  it('franchit les étapes à 1 h, 6 h et 24 h de retard', () => {
    expect(overdueStatus(r, at(0.5)).stage).toBe(0);
    expect(overdueStatus(r, at(1)).stage).toBe(1);
    expect(overdueStatus(r, at(7)).stage).toBe(2);
    expect(overdueStatus(r, at(30)).stage).toBe(3);
    expect(overdueStatus({ ...r, status: 'terminee' }, at(30)).stage).toBe(0);
  });

  it('écrit la durée du retard', () => {
    expect(lateText(3.4)).toBe('3 h');
    expect(lateText(28)).toBe('1 j 4 h');
    expect(lateText(48)).toBe('2 j');
  });

  it('une étape est faite dès qu’une de ses démarches est notée', () => {
    const log = addOverdueEntry([], { at: at(2).toISOString(), action: 'appel_client', note: '  promet 18 h ', by: 'agent@exemple.com', reached: true });
    expect(log[0].note).toBe('promet 18 h');
    expect(stepDone(OVERDUE_STEPS[0], log)).toBe(true);
    expect(stepDone(OVERDUE_STEPS[1], log)).toBe(false);
  });

  it('prend le second contact du particulier, ou le contact de l’entreprise', () => {
    expect(secondContact(client)).toEqual({ name: 'Moussa Ndiaye', phone: '770000000', relation: 'Frère' });
    expect(secondContact({ ...client, refName: null, kind: 'entreprise', contactName: 'Fatou', contactPhone: '780000000', contactRole: 'DAF' })).toEqual({ name: 'Fatou', phone: '780000000', relation: 'DAF' });
    expect(secondContact({ ...client, refName: null })).toBeNull();
  });

  it('prépare des messages courtois, fermes et au second contact', () => {
    const m = overdueMessages(r, client, { brand: 'Toyota', model: 'Yaris', plate: 'DK-1-AA' } as never, 'DLE', '77 000 00 00');
    expect(m.courtois).toContain('Toyota Yaris (DK-1-AA)');
    expect(m.ferme).toContain('CT-2026-0042');
    expect(m.ferme).toContain('plainte');
    expect(m.contact).toContain('Moussa Ndiaye');
  });

  it('reprend les démarches dans la chronologie de la plainte', () => {
    const log = [
      { at: at(7).toISOString(), action: 'appel_contact' as const, note: null, by: null, reached: false },
      { at: at(2).toISOString(), action: 'appel_client' as const, note: 'Messagerie', by: null, reached: false },
    ];
    const f = complaintTimeline(r, log, '2026-12-20T09:15:00Z');
    expect(f.map((x) => x.text)).toEqual([
      'Remise du véhicule au client (contrat CT-2026-0042), compteur à 41 000 km.'.replace('41 000', (41000).toLocaleString('fr-FR')),
      'Heure de retour prévue au contrat. Le véhicule n’a pas été rendu.',
      'Appel au client. Sans réponse. Messagerie',
      'Appel au second contact. Sans réponse.',
    ]);
  });
});
