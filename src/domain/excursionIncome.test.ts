import { describe, expect, it } from 'vitest';
import type { Invoice } from './billing';
import type { Departure, DepartureBooking, DeparturePayment } from './departures';
import { collectedOn, excursionsOf, unionDays } from './excursionIncome';
import { computeProfitability } from './profitability';
import type { Expense, Reservation, Vehicle, VtcAdjustment, VtcContract, VtcPayment } from './types';
import { ownerStatement } from './vtcPlus';
import { computeInsights } from './insights';

const now = new Date('2026-12-26T12:00:00Z');
const period = { from: '2026-12-01T00:00:00Z', to: '2026-12-26T00:00:00Z' };
const veh: Vehicle = { id: 'v', plate: 'DK-1', brand: 'Toyota', model: 'Hiace', category: 'Minibus', year: 2022, fuel: 'diesel', mileage: 80000, outOfService: false, insuranceExpiry: null, inspectionExpiry: null, vignetteExpiry: null, ownerId: 'o', createdAt: '2026-01-01T00:00:00Z' } as Vehicle;
const dep = (x: Partial<Departure> = {}): Departure => ({
  id: 'so', number: 'SO-1', kind: 'excursion', label: 'Lac Rose', destination: null, meetingPoint: null, start: '2026-12-10T08:00:00Z', end: '2026-12-10T18:00:00Z',
  vehicleId: 'v', driverId: null, capacity: 14, minPax: null, pricing: 'par_place', priceAdult: 30000, priceChild: null, status: 'terminee', notes: null, createdAt: '',
  fixedCost: 40000, perPaxCost: 5000, ...x,
} as Departure);
const bk = (x: Partial<DepartureBooking> = {}): DepartureBooking => ({
  id: 'b', departureId: 'so', clientId: 'c', name: 'A', phone: '1', hotel: null, room: null, adults: 3, children: 0, listTotal: 90000, total: 90000,
  payer: 'passager', hotelClientId: null, flightNumber: null, flightAt: null, pickupAt: null, pickupOrder: null, status: 'confirmee', notes: null, createdAt: '', ...x,
});
const pay = (bookingId: string | null, amount: number, x: Partial<DeparturePayment> = {}): DeparturePayment => ({ id: bookingId + String(amount), bookingId, invoiceId: null, kind: 'paiement', amount, method: 'wave', reference: null, paidAt: '2026-12-10T09:00:00Z', createdAt: '', ...x });
const fuel = (date: string, amount: number): Expense => ({ id: date + amount, vehicleId: 'v', date, kind: 'carburant', amount, label: null, mileage: null, reservationId: null });
const res: Reservation = { id: 'r', number: 'LOC-1', vehicleId: 'v', clientId: 'c', start: '2026-12-03T08:00:00Z', end: '2026-12-05T08:00:00Z', withDriver: false, status: 'terminee', dailyRate: 50000, total: 100000, caution: 0, fees: 0, mileageOut: null, mileageIn: null, notes: null, createdAt: '' };
const vtc: VtcContract = { id: 'k', number: 'VTC-1', vehicleId: 'v', driverId: 'd', formula: 'versement', platform: null, dailyAmount: 15000, restDays: [], startDate: '2026-12-01', endDate: null, caution: 0, totalPrice: null, charges: {}, status: 'actif', notes: null, createdAt: '' };
const freed: VtcAdjustment[] = ['2026-12-03', '2026-12-04', '2026-12-10'].map((day) => ({ id: day, contractId: 'k', kind: 'jour_offert', day, amount: 0, note: 'Véhicule libéré : location', createdBy: null, createdAt: '', libere: true }));
const vp: VtcPayment[] = [{ id: 'p', contractId: 'k', paidOn: '2026-12-15', amount: 150000, method: 'wave', reference: null, note: null, createdBy: null, createdAt: '' }];

const base = {
  vehicles: [veh], reservations: [res], maintenances: [], expenses: [fuel('2026-12-10', 20000), fuel('2026-12-12', 25000)],
  vtc_contracts: [vtc], vtc_payments: vp, vtc_adjustments: freed,
  departures: [dep(), dep({ id: 'so2', number: 'SO-2', status: 'annulee' }), dep({ id: 'so3', number: 'SO-3', start: '2026-12-28T08:00:00Z', end: '2026-12-28T18:00:00Z', status: 'confirmee' })],
  departure_bookings: [bk()], departure_payments: [pay('b', 90000)], invoices: [] as Invoice[],
};

describe('excursions dans la rentabilité (lot C)', () => {
  it('compte l’encaissé des sorties faites et leurs coûts', () => {
    const x = excursionsOf('v', base, Date.parse(period.from), Date.parse(period.to), now);
    expect(x.count).toBe(1); // annulée et à venir exclues
    expect(x.revenue).toBe(90000);
    expect(x.costs).toBe(40000 + 3 * 5000);
  });
  it('relevé d’hôtel : la part réglée de la facture', () => {
    const b = bk({ payer: 'hotel', hotelClientId: 'h' });
    const inv = { id: 'f', kind: 'facture', bookingIds: ['b'], totalTtc: 90000, relatedInvoiceId: null } as unknown as Invoice;
    expect(collectedOn(dep(), [b], [pay(null, 45000, { invoiceId: 'f' })], [inv])).toBe(45000);
  });
  it('détail par métier, sans double compte des dépenses ni des jours', () => {
    const [l] = computeProfitability(base, period, now);
    expect(l.rentalRevenue).toBe(100000);
    expect(l.vtcRevenue).toBe(150000);
    expect(l.excursionRevenue).toBe(90000);
    expect(l.revenue).toBe(340000);
    // Le carburant du jour de la sortie est dans son coût fixe : compté une fois.
    expect(l.expenses).toBe(25000);
    expect(l.costs).toBe(25000 + 55000);
    // Les jours libérés ne comptent pas en VTC ; un jour partagé ne compte qu'une fois.
    expect(l.vtcDays).toBeCloseTo(25 - 3, 5);
    expect(l.occupancy).toBeLessThanOrEqual(1);
    expect(unionDays([[0, 2 * 86400000], [86400000, 3 * 86400000]], 0, 10 * 86400000)).toBe(3);
  });
  it('même total dans le relevé du propriétaire et les conseils du copilote', () => {
    const [l] = computeProfitability(base, period, now);
    const owner = { id: 'o', name: 'Awa', commissionKind: 'pourcentage', commissionRate: 0, createdAt: '2026-01-01' } as never;
    const st = ownerStatement(owner, { ...base, owner_payouts: [] }, '2026-12-01', '2026-12-25');
    expect(st.lines[0].excursions).toBe(l.excursionRevenue);
    expect(st.income).toBe(l.revenue);
    expect(st.costs).toBe(l.costs);
    // Copilote : véhicule à perte si on oubliait les excursions ; avec elles, la marge est la même.
    const ins = computeInsights({ orgName: 'X', clients: [], payments: [], rates: [], plans: [], drivers: [], ...base }, now);
    expect(ins.every((i) => !i.title.includes('coûte plus'))).toBe(true);
  });
});
