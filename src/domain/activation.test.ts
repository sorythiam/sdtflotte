import { describe, expect, it } from 'vitest';
import { nextNudge, nudgeEmail } from './activation';

const NOW = new Date('2026-12-05T08:00:00Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86400000).toISOString();
const cand = (lastSignIn: number | null, sent: [number, number][] = [], since = 40) => ({
  userId: 'u', email: 'a@b.sn', lastSignInAt: lastSignIn == null ? null : daysAgo(lastSignIn), memberSince: daysAgo(since),
  sent: sent.map(([step, ago]) => ({ step, sentAt: daysAgo(ago) })),
});

describe('relances d’activation', () => {
  it('première relance après 3 jours sans connexion, pas avant', () => {
    expect(nextNudge(cand(2), NOW)).toBeNull();
    expect(nextNudge(cand(3.5), NOW)).toBe(1);
    expect(nextNudge(cand(null, [], 4), NOW)).toBe(1);
  });
  it('une seule relance à la fois, espacées d’au moins 7 jours', () => {
    expect(nextNudge(cand(11), NOW)).toBe(1);
    expect(nextNudge(cand(11, [[1, 3]]), NOW)).toBeNull();
    expect(nextNudge(cand(11, [[1, 8]]), NOW)).toBe(2);
    expect(nextNudge(cand(18, [[1, 15], [2, 8]]), NOW)).toBe(3);
    expect(nextNudge(cand(16, [[1, 13], [2, 7]]), NOW)).toBeNull();
  });
  it('s’arrête après trois relances, ou dès que la personne se connecte', () => {
    expect(nextNudge(cand(60, [[1, 50], [2, 40], [3, 20]]), NOW)).toBeNull();
    expect(nextNudge(cand(12, [[1, 15]]), NOW)).toBeNull();
  });
  it('e-mail personnalisé, avec le lien de connexion et l’identifiant', () => {
    const m = nudgeEmail({ step: 1, orgName: 'DLE', email: 'coura@exemple.com', firstName: 'Coura', appUrl: 'https://www.yoonfleet.com/' });
    expect(m.subject).toBe('Coura, votre espace Yoon Fleet DLE vous attend');
    expect(m.text).toContain('Bonjour Coura,');
    expect(m.text).toContain('https://www.yoonfleet.com/?connexion=1');
    expect(m.html).toContain('coura@exemple.com');
    // Mot de passe oublié : lien direct vers la réinitialisation, adresse pré-remplie.
    expect(m.text).toContain('https://www.yoonfleet.com/?oubli=1&email=coura%40exemple.com');
    expect(m.html).toContain('Pas besoin de créer un nouveau compte');
    expect(nudgeEmail({ step: 3, orgName: 'DLE', email: 'x@y.sn', appUrl: 'https://www.yoonfleet.com' }).text).toContain('dernier rappel');
  });
});

import { bookingLinkEmail } from './activation';
describe('bookingLinkEmail', () => {
  it('donne le lien de réservation, les demandes et le WhatsApp', () => {
    const m = bookingLinkEmail({ orgName: 'DLE', email: 'a@b.sn', firstName: 'Coura', slug: 'dle', appUrl: 'https://www.yoonfleet.com/', whatsapp: '221775363145' });
    expect(m.subject).toBe('Coura, vos clients peuvent maintenant réserver seuls chez DLE');
    expect(m.text).toContain('https://www.yoonfleet.com/r/dle');
    expect(m.html).toContain('yoonfleet.com/r/dle');
    expect(m.html).toContain('https://www.yoonfleet.com/demandes');
    expect(m.html).toContain('wa.me/221775363145');
    expect(m.text).toContain('+221 77 536 31 45');
  });
});
