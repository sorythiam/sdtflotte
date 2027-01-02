import { describe, expect, it } from 'vitest';
import { addMonths, addPeriod, canTryMetier, changeQuote, checkoutQuote, metierActive, paymentLabel, quoteInCurrency, subscriptionStatus, vtcModuleActive } from './saas';

const now = new Date('2026-11-24T10:00:00Z');

describe('état de l’abonnement', () => {
  it('essai, renouvellement à 15 jours, délai de grâce puis suspension', () => {
    expect(subscriptionStatus({ trialEndsAt: '2026-12-21T10:00:00Z', paidUntil: null }, now).state).toBe('essai');
    expect(subscriptionStatus({ trialEndsAt: '2026-11-20T10:00:00Z', paidUntil: null }, now).state).toBe('grace');
    expect(subscriptionStatus({ trialEndsAt: '2026-11-10T10:00:00Z', paidUntil: null }, now).state).toBe('bloque');
    expect(subscriptionStatus({ trialEndsAt: null, paidUntil: '2027-06-01T00:00:00Z', billingCycle: 'annuel' }, now).state).toBe('actif');
    expect(subscriptionStatus({ trialEndsAt: null, paidUntil: '2026-12-20T00:00:00Z', billingCycle: 'semestriel' }, now).state).toBe('actif');
    expect(subscriptionStatus({ trialEndsAt: null, paidUntil: '2026-12-08T00:00:00Z', billingCycle: 'annuel' }, now).state).toBe('a_renouveler');
    expect(subscriptionStatus({ trialEndsAt: null, paidUntil: null }, now).state).toBe('offert');
  });
  it('6 ou 12 mois exactement, même jour du mois, fin de mois comprise', () => {
    expect(addPeriod('2026-11-24T10:00:00.000Z', 'annuel')).toBe('2027-11-24T10:00:00.000Z');
    expect(addPeriod('2026-11-24T10:00:00.000Z', 'semestriel')).toBe('2027-05-24T10:00:00.000Z');
    expect(addPeriod('2026-08-31T10:00:00.000Z', 'semestriel')).toBe('2027-02-28T10:00:00.000Z');
    expect(addPeriod('2027-08-31T10:00:00.000Z', 'semestriel')).toBe('2028-02-29T10:00:00.000Z');
    expect(addPeriod('2028-02-29T10:00:00.000Z', 'annuel')).toBe('2029-02-28T10:00:00.000Z');
    expect(addMonths('2027-03-31T00:00:00.000Z', -6)).toBe('2026-09-30T00:00:00.000Z');
  });
});

describe('paiement d’une période', () => {
  it('premier paiement : 6 mois, minimum compris, TVA 18 %, mise en service incluse', () => {
    const q = checkoutQuote({ vehicles: 5, metiers: ['vtc'], billing: 'semestriel' }, { paidUntil: null }, now, 18);
    expect(q).toMatchObject({ vehicles: 5, amountHt: 181500, amountTtc: 214170, creditHt: 0, error: null, plan: 'pro', offre: 'metiers' });
    expect(q.periodStart).toBe(now.toISOString());
    expect(q.periodEnd).toBe('2027-05-24T10:00:00.000Z');
    expect(q.lines.map((l) => l.kind)).toEqual(['vehicule', 'metier', 'mise_en_service']);
  });
  it('aucun paiement d’un mois, même demandé', () => {
    expect(checkoutQuote({ vehicles: 10, metiers: [], billing: 'mensuel' }, { paidUntil: null }, now).error).toMatch(/6 ou 12 mois/);
  });
  it('renouvellement : la nouvelle période part de l’échéance en cours', () => {
    const q = checkoutQuote({ vehicles: 10, metiers: [], billing: 'annuel' }, { paidUntil: '2026-12-10T00:00:00.000Z' }, now, 18);
    expect(q.periodStart).toBe('2026-12-10T00:00:00.000Z');
    expect(q.periodEnd).toBe('2027-12-10T00:00:00.000Z');
    expect(q.amountTtc).toBe(495600);
  });
  it('renouvellement d’un ancien abonnement Pro mensuel : nouvelle grille, 6 ou 12 mois', () => {
    const legacy = { trialEndsAt: null, paidUntil: '2026-12-02T15:03:00.000Z', billingCycle: 'mensuel' as const, offre: null };
    expect(subscriptionStatus(legacy, now).state).toBe('actif');
    const q = checkoutQuote({ vehicles: 10, metiers: ['tourisme'], billing: 'semestriel' }, { paidUntil: legacy.paidUntil }, now, 18);
    expect(q.error).toBeNull();
    expect(q.amountHt).toBe((38500 + 22000) * 6);
    expect(q.periodStart).toBe(legacy.paidUntil);
    expect(q.periodEnd).toBe('2027-06-02T15:03:00.000Z');
    // Tant que l'ancien abonnement court, il garde ses règles : excursions comprises.
    expect(metierActive(legacy, 'tourisme', now)).toBe(true);
    expect(changeQuote({ vehicles: 12, metiers: [] }, { paidUntil: legacy.paidUntil, billing: 'mensuel', offre: null, vehicles: 10, metiers: [] }, now).error).toMatch(/ancienne grille/);
  });
  it('la flotte d’entreprise se souscrit sur devis, pour 12 mois', () => {
    expect(checkoutQuote({ offre: 'entreprise', vehicles: 30, metiers: [], billing: 'annuel' }, { paidUntil: null }, now).error).toMatch(/devis/);
    expect(checkoutQuote({ offre: 'entreprise', vehicles: 30, metiers: [], billing: 'semestriel' }, { paidUntil: null }, now, 18, { staff: true }).error).toMatch(/12 mois/);
    const q = checkoutQuote({ offre: 'entreprise', vehicles: 30, metiers: [], billing: 'annuel' }, { paidUntil: null }, now, 18, { staff: true });
    expect(q).toMatchObject({ error: null, amountHt: 1620000, amountTtc: 1911600, plan: 'entreprise' });
  });
  it('tarif par client appliqué au montant', () => {
    const q = checkoutQuote({ vehicles: 10, metiers: ['tourisme'], billing: 'annuel' }, { paidUntil: null, tariff: { included: ['tourisme'] } }, now, 18);
    expect(q.amountHt).toBe(420000);
  });
});

describe('ajout en cours de période (prorata)', () => {
  // Abonnement de 12 mois du 24 mai 2026 au 24 mai 2027 ; on est le 24 novembre : la moitié reste.
  const current = { paidUntil: '2027-05-24T10:00:00.000Z', billing: 'annuel' as const, offre: 'metiers' as const, vehicles: 10, metiers: [] as ('vtc' | 'tourisme')[] };
  it('ajout du métier VTC : le forfait au prorata des jours restants, échéance inchangée', () => {
    const q = changeQuote({ vehicles: 10, metiers: ['vtc'] }, current, now, 18);
    expect(q.error).toBeNull();
    expect(q.periodEnd).toBe(current.paidUntil);
    // 10 000 × 12 × 181/365 ≈ 59 500
    expect(q.amountHt).toBeGreaterThan(58000);
    expect(q.amountHt).toBeLessThan(61000);
    expect(q.baseHt - q.creditHt).toBe(q.amountHt);
    expect(q.amountTtc).toBe(q.amountHt + Math.round((q.amountHt * 18) / 100));
  });
  it('de 20 à 21 véhicules avec deux métiers : les forfaits passent à 30 000', () => {
    const c = { ...current, vehicles: 20, metiers: ['vtc', 'tourisme'] as ('vtc' | 'tourisme')[] };
    const q = changeQuote({ vehicles: 21, metiers: ['vtc', 'tourisme'] }, c, now);
    // écart mensuel : 3 500 + 20 000 + 10 000 = 33 500, × 12 × moitié
    expect(q.amountHt).toBeGreaterThan(195000);
    expect(q.amountHt).toBeLessThan(205000);
  });
  it('une baisse attend le renouvellement, sans remboursement', () => {
    expect(changeQuote({ vehicles: 8, metiers: [] }, current, now).error).toMatch(/renouvellement/);
    expect(changeQuote({ vehicles: 10, metiers: [] }, { ...current, metiers: ['vtc'] }, now).error).toMatch(/renouvellement/);
  });
});

describe('métiers payants', () => {
  const paid = { trialEndsAt: null, paidUntil: '2027-06-01T00:00:00Z', billingCycle: 'annuel' as const, offre: 'metiers' as const };
  it('inclus pendant l’essai et l’accès offert, payés ensuite, même échéance', () => {
    expect(metierActive({ trialEndsAt: '2026-12-21T00:00:00Z', paidUntil: null }, 'tourisme', now)).toBe(true);
    expect(metierActive({ trialEndsAt: null, paidUntil: null }, 'vtc', now)).toBe(true); // SDT : accès offert
    expect(metierActive(paid, 'vtc', now)).toBe(false);
    expect(metierActive(paid, 'tourisme', now)).toBe(false);
    expect(metierActive({ ...paid, tourismeUntil: paid.paidUntil }, 'tourisme', now)).toBe(true);
    expect(vtcModuleActive({ ...paid, vtcUntil: '2026-12-24T00:00:00Z' }, now)).toBe(true); // ancien module VTC repris
  });
  it('un nouveau métier s’essaie 7 jours, une seule fois, sur un compte payant', () => {
    expect(canTryMetier(paid, 'vtc', now)).toBe(true);
    expect(canTryMetier({ trialEndsAt: '2026-12-21T00:00:00Z', paidUntil: null }, 'vtc', now)).toBe(false);
    const trying = { ...paid, metierTrials: { vtc: '2026-11-30T10:00:00Z' } };
    expect(metierActive(trying, 'vtc', now)).toBe(true);
    expect(canTryMetier(trying, 'vtc', now)).toBe(false);
    expect(metierActive(trying, 'vtc', new Date('2026-12-01T00:00:00Z'))).toBe(false);
  });
});

describe('devise', () => {
  it('conversion en GNF d’un semestriel : TVA recalculée sur le montant converti', () => {
    const q = checkoutQuote({ vehicles: 10, metiers: ['vtc'], billing: 'semestriel' }, { paidUntil: null }, now, 18);
    const g = quoteInCurrency(q, 'GNF');
    expect(g.amountHt).toBe(297000 * 15);
    expect(g.vat).toBe(Math.round((297000 * 15 * 18) / 100));
    expect(g.amountTtc).toBe(g.amountHt + g.vat);
    expect(quoteInCurrency(q, 'XOF')).toBe(q);
  });
});

describe('désignation', () => {
  it('nouvelle offre, ajout et ancienne formule', () => {
    expect(paymentLabel({ item: 'abonnement', offre: 'metiers', plan: 'pro', vehicles: 10, metiers: ['vtc'], billing: 'semestriel' })).toBe('Yoon Fleet · 10 véhicules · Chauffeurs VTC · 6 mois');
    expect(paymentLabel({ item: 'abonnement', offre: null, plan: 'essentiel', vehicles: 5, metiers: [], billing: 'mensuel' })).toMatch(/ancienne formule Essentiel/);
  });
});
