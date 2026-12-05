import { describe, expect, it } from 'vitest';
import { csatScore, npsScore, pmfScore, shouldAskFeedback, themeCounts, themesOf, toneOf, validateFeedback, type FeedbackRow } from './feedback';

const row = (orgId: string, at: string, f: Partial<FeedbackRow>): FeedbackRow => ({
  id: `${orgId}-${at}`, orgId, orgName: orgId, country: 'SN', email: null, createdAt: at, pmf: null, nps: null, csat: null, message: null, page: null, ...f,
});

describe('avis des loueurs', () => {
  it('mesure la part de « très déçu », une réponse par entreprise (la plus récente)', () => {
    const rows = [
      row('a', '2026-12-01', { pmf: 'pas_decu' }),
      row('a', '2026-12-10', { pmf: 'tres_decu' }),
      row('b', '2026-12-02', { pmf: 'un_peu_decu' }),
      row('c', '2026-12-03', { nps: 9 }),
    ];
    expect(pmfScore(rows)).toEqual({ pct: 50, answered: 2 });
    expect(pmfScore([])).toEqual({ pct: null, answered: 0 });
  });

  it('calcule le score de recommandation', () => {
    const rows = [row('a', '1', { nps: 10 }), row('b', '1', { nps: 9 }), row('c', '1', { nps: 7 }), row('d', '1', { nps: 3 })];
    expect(npsScore(rows)).toEqual({ score: 25, answered: 4 });
  });

  it('refuse un avis vide ou une note hors échelle', () => {
    expect(validateFeedback({ pmf: null, nps: null, message: '  ', page: null })).toMatch(/au moins une/);
    expect(validateFeedback({ pmf: null, nps: 11, message: null, page: null })).toMatch(/0 à 10/);
    expect(validateFeedback({ pmf: null, nps: null, message: 'Un rappel la veille', page: null })).toBeNull();
  });

  it('invite à donner son avis après 10 jours d’utilisation, une seule fois', () => {
    const now = new Date('2026-12-20T10:00:00Z');
    // Essai de 20 jours : fin le 5 janvier = début le 16 décembre (4 jours d'utilisation).
    expect(shouldAskFeedback('2027-01-05T10:00:00Z', now, false)).toBe(false);
    expect(shouldAskFeedback('2026-12-26T10:00:00Z', now, false)).toBe(true); // 14 jours
    expect(shouldAskFeedback('2026-12-26T10:00:00Z', now, true)).toBe(false);
  });

  it('calcule la satisfaction : part de 4 et 5, la note la plus récente par entreprise', () => {
    const rows = [row('a', '1', { csat: 2 }), row('a', '2', { csat: 5 }), row('b', '1', { csat: 4 }), row('c', '1', { csat: 3 }), row('d', '1', { nps: 8 })];
    expect(csatScore(rows)).toEqual({ pct: 67, answered: 3 });
    expect(validateFeedback({ pmf: null, nps: null, csat: 6, message: null, page: null })).toMatch(/1 à 5/);
    expect(validateFeedback({ pmf: null, nps: null, csat: 4, message: null, page: null })).toBeNull();
  });

  it('classe les messages par thème, sans faux positifs sur les mots voisins', () => {
    expect(themesOf('Il manque un rappel WhatsApp la veille du retour')).toEqual(expect.arrayContaining(['fonction', 'support']));
    expect(themesOf('L’import Excel des clients a été compliqué')).toContain('prise_en_main');
    expect(themesOf('Excellent outil, merci !')).toEqual(['eloge']);
    expect(themesOf('L’application est lente le matin')).toContain('bug');
    expect(themesOf('Trop cher pour 5 véhicules')).toContain('prix');
    expect(themesOf('Le client paie l’acompte par Wave')).toContain('paiement');
    expect(themesOf('')).toEqual([]);
  });

  it('donne la tonalité d’un avis, les notes avant les mots', () => {
    expect(toneOf({ pmf: 'tres_decu', nps: 10, csat: 5, message: null })).toBe('positif');
    expect(toneOf({ pmf: null, nps: 3, csat: 1, message: 'merci quand même' })).toBe('negatif');
    expect(toneOf({ pmf: null, nps: null, csat: null, message: 'Bug à la facture' })).toBe('negatif');
    expect(toneOf({ pmf: null, nps: null, csat: null, message: 'RAS' })).toBe('neutre');
  });

  it('compte les thèmes du plus cité au moins cité', () => {
    const t = themeCounts([{ message: 'trop cher' }, { message: 'prix élevé, merci' }, { message: 'bug' }]);
    expect(t[0]).toEqual({ theme: 'prix', count: 2 });
  });
});
