import { describe, expect, it } from 'vitest';
import { npsScore, pmfScore, shouldAskFeedback, validateFeedback, type FeedbackRow } from './feedback';

const row = (orgId: string, at: string, f: Partial<FeedbackRow>): FeedbackRow => ({
  id: `${orgId}-${at}`, orgId, orgName: orgId, country: 'SN', email: null, createdAt: at, pmf: null, nps: null, message: null, page: null, ...f,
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
    expect(shouldAskFeedback('2027-01-15T10:00:00Z', now, false)).toBe(false); // 4 jours d'essai
    expect(shouldAskFeedback('2027-01-05T10:00:00Z', now, false)).toBe(true); // 14 jours
    expect(shouldAskFeedback('2027-01-05T10:00:00Z', now, true)).toBe(false);
  });
});
