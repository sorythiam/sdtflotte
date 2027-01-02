import { describe, expect, it } from 'vitest';
import { paymentConfirmationEmail, reminderDue, renewalReminderEmail, trialEndEmail } from './billingEmails';
import { checkoutQuote, type SubscriptionPayment } from './saas';

const now = new Date('2027-01-10T08:00:00Z');
const banned = /mensuel|par mois seulement|Essentiel|\bPro\b|Entreprise \(formule|100 000/;

describe('rappels de renouvellement', () => {
  it('30, 15 puis 3 jours avant l’échéance, un seul envoi par palier', () => {
    expect(reminderDue('2027-02-25T00:00:00Z', now, [])).toBeNull(); // 46 jours
    expect(reminderDue('2027-02-09T00:00:00Z', now, [])).toBe(30);
    expect(reminderDue('2027-02-09T00:00:00Z', now, [30])).toBeNull();
    expect(reminderDue('2027-01-25T00:00:00Z', now, [30])).toBe(15);
    expect(reminderDue('2027-01-12T00:00:00Z', now, [30, 15])).toBe(3);
    expect(reminderDue('2027-01-12T00:00:00Z', now, [30, 15, 3])).toBeNull();
    expect(reminderDue('2027-01-09T00:00:00Z', now, [])).toBeNull(); // échéance passée
  });
  it('reprend véhicules et métiers, les deux durées, le lien, sans mensuel', () => {
    const m = renewalReminderEmail({ orgName: 'Dakar Loc', daysLeft: 15, periodEnd: '2027-01-25T00:00:00Z', offre: 'metiers', vehicles: 10, metiers: ['tourisme'], billing: 'annuel', appUrl: 'https://www.yoonfleet.com', now });
    expect(m.subject).toContain('25 janvier 2027');
    expect(m.text).toContain('10 véhicules, location comprise, Excursions et navettes');
    expect(m.text).toContain('778 800 FCFA TTC'); // 12 mois
    expect(m.text).toContain('6 mois');
    expect(m.text).toContain('Installation et configuration incluses');
    expect(m.text).toContain('https://www.yoonfleet.com/abonnement?renouveler=1');
    expect(m.text).toContain('L’équipe Yoon Fleet');
    expect(m.text + m.html).not.toMatch(banned);
  });
});

describe('fin d’essai', () => {
  it('métiers de l’essai, 6 ou 12 mois, mise en service incluse', () => {
    const m = trialEndEmail({ orgName: 'Dakar Loc', email: 'a@b.sn', daysLeft: 3, vehicles: 5, metiers: ['vtc'], appUrl: 'https://www.yoonfleet.com', now });
    expect(m.subject).toBe('Votre essai Yoon Fleet se termine dans 3 jours');
    expect(m.text).toContain('Chauffeurs VTC');
    expect(m.text).toContain('214 170 FCFA TTC'); // 6 mois, 5 véhicules + VTC
    expect(m.text).toContain('Installation et configuration incluses');
    expect(m.text + m.html).not.toMatch(banned);
  });
});

describe('confirmation de paiement', () => {
  it('période, lignes, mise en service incluse, facture', () => {
    const q = checkoutQuote({ vehicles: 10, metiers: ['vtc'], billing: 'semestriel' }, { paidUntil: null }, now, 18);
    const pay: SubscriptionPayment = {
      id: 'p1', item: 'abonnement', plan: 'pro', offre: 'metiers', metiers: q.metiers, lines: q.lines, vehicles: q.vehicles, billing: q.billing,
      baseHt: q.baseHt, creditHt: 0, amountHt: q.amountHt, vatRate: 18, vat: q.vat, amountTtc: q.amountTtc, provider: 'bictorys', status: 'payee',
      periodStart: q.periodStart, periodEnd: q.periodEnd, invoiceNumber: 'YF-2027-0001', paidAt: now.toISOString(), createdBy: null, createdAt: now.toISOString(),
    };
    const m = paymentConfirmationEmail({ orgName: 'Dakar Loc', payment: pay, appUrl: 'https://www.yoonfleet.com' });
    expect(m.text).toContain('six mois');
    expect(m.text).toContain('du 10 janvier 2027 au 10 juillet 2027');
    expect(m.text).toContain('Mise en service : incluse');
    expect(m.text).toContain('350 460 FCFA TTC');
    expect(m.text).toContain('YF-2027-0001');
    expect(m.text + m.html).not.toMatch(banned);
  });
});
