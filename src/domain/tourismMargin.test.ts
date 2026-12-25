import { describe, expect, it } from 'vitest';
import { departureMargin, excursionsUrl, type DepartureBooking } from './departures';
import { seatPrice, validateSeatRequest } from './publicDepartures';

const dep = { id: 'd1', pricing: 'adulte_enfant' as const, priceAdult: 25000, priceChild: 15000, fixedCost: 120000, perPaxCost: 5000 };
const b = (adults: number, children: number, total: number, status: DepartureBooking['status'] = 'confirmee') => ({ departureId: 'd1', adults, children, total, status }) as DepartureBooking;

describe('marge et seuil de rentabilité d’un départ', () => {
  it('calcule la marge et les personnes manquantes', () => {
    const m = departureMargin(dep, [b(2, 0, 50000), b(1, 1, 40000), b(1, 0, 25000, 'annulee')]);
    expect(m).toMatchObject({ pax: 4, revenue: 90000, fixed: 120000, variable: 20000, cost: 140000, margin: -50000, verdict: 'sous_seuil' });
    // prix moyen 22 500, moins 5 000 par personne : 17 500 couvrent les coûts fixes à partir de 7 personnes
    expect(m.avgPrice).toBe(22500);
    expect(m.breakEven).toBe(7);
    expect(m.missing).toBe(3);
  });

  it('un départ rempli est rentable', () => {
    const m = departureMargin(dep, [b(8, 0, 200000)]);
    expect(m.verdict).toBe('rentable');
    expect(m.margin).toBe(40000);
    expect(m.marginRate).toBe(20);
  });

  it('sans coûts renseignés, pas de verdict', () => {
    expect(departureMargin({ ...dep, fixedCost: 0, perPaxCost: 0 }, [b(2, 0, 50000)]).verdict).toBe('sans_cout');
  });

  it('signale un prix qui ne couvre pas le coût par personne', () => {
    expect(departureMargin({ ...dep, perPaxCost: 30000 }, [b(2, 0, 50000)]).breakEven).toBeNull();
  });

  it('le lien d’un hôtel porte son nom', () => {
    expect(excursionsUrl('https://www.yoonfleet.com/', 'dle', 'Hôtel Lamantin')).toBe('https://www.yoonfleet.com/x/dle?hotel=H%C3%B4tel%20Lamantin');
    expect(excursionsUrl('https://www.yoonfleet.com', 'dle')).toBe('https://www.yoonfleet.com/x/dle');
  });
});

describe('inscription en ligne', () => {
  const r = { departureId: 'd1', name: 'Claire Martin', phone: '+33 6 12 34 56 78', hotel: '', room: '', adults: 2, children: 1, depositMethod: null, depositRef: '' };
  it('calcule le prix', () => {
    expect(seatPrice(dep, 2, 1)).toBe(65000);
    expect(seatPrice({ ...dep, pricing: 'place' }, 2, 1)).toBe(75000);
  });
  it('refuse plus de personnes que de places, et un acompte sans référence', () => {
    expect(validateSeatRequest(r, 5)).toBeNull();
    expect(validateSeatRequest(r, 2)).toMatch(/2 places/);
    expect(validateSeatRequest({ ...r, depositMethod: 'wave', depositRef: '12' }, 5)).toMatch(/référence/);
    expect(validateSeatRequest({ ...r, phone: '12' }, 5)).toMatch(/téléphone/);
  });
});
