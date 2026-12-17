import { describe, expect, it } from 'vitest';
import { DEFAULT_BILLING, type Invoice } from './billing';
import {
  bookingBalance, buildBookingInvoice, buildHotelStatement, departureAlerts, departureInvoiceState, fillOf, invoicesOf, listPrice, matchShuttles,
  nextDepartureNumber, pickupList, unbilledForHotel, vehicleDepartureConflict, type Departure, type DepartureBooking, type DeparturePayment,
} from './departures';
import type { Client } from './types';

const now = new Date('2026-12-17T08:00:00Z');
const dep = (x: Partial<Departure> = {}): Departure => ({
  id: 'so-1', number: 'SO-2026-0001', kind: 'excursion', label: 'Excursion Lac Rose', destination: null, meetingPoint: null,
  start: '2026-12-18T08:00:00Z', end: '2026-12-18T17:00:00Z', vehicleId: 'v-1', driverId: null, capacity: 14, minPax: 6,
  pricing: 'adulte_enfant', priceAdult: 25000, priceChild: 15000, status: 'ouverte', notes: null, createdAt: now.toISOString(), ...x,
});
const bk = (x: Partial<DepartureBooking> = {}): DepartureBooking => ({
  id: 'b-1', departureId: 'so-1', clientId: 'c-1', name: 'Claire Martin', phone: '+33612345678', hotel: 'Lamantin', room: '214', adults: 2, children: 1,
  listTotal: 65000, total: 65000, payer: 'passager', hotelClientId: null, flightNumber: null, flightAt: null, pickupAt: null, pickupOrder: null,
  status: 'confirmee', notes: null, createdAt: now.toISOString(), ...x,
});
const client = (x: Partial<Client> = {}): Client => ({ id: 'c-1', name: 'Claire Martin', phone: '+33612345678', kind: 'particulier', email: null, idNumber: null, licenseExpiry: null, score: 'fiable', ...x });
const vehicles = [{ id: 'v-1', seats: 15, driverRequired: true }, { id: 'v-2', seats: 8, driverRequired: true }];

describe('prix et remplissage', () => {
  it('calcule le prix par place ou adulte et enfant', () => {
    expect(listPrice(dep(), 2, 1)).toBe(65000);
    expect(listPrice(dep({ pricing: 'place', priceAdult: 20000 }), 2, 1)).toBe(60000);
    expect(listPrice(dep({ priceChild: null }), 1, 1)).toBe(50000);
  });
  it('compte les places, limitées par le véhicule, sans les annulations', () => {
    const f = fillOf(dep(), [bk(), bk({ id: 'b-2', adults: 4, children: 0 }), bk({ id: 'b-3', status: 'annulee' })], vehicles[0]);
    expect(f).toMatchObject({ booked: 7, limit: 14, left: 7, bookings: 2, belowMin: false, over: false });
    expect(fillOf(dep(), [bk({ adults: 8 })], vehicles[1])).toMatchObject({ limit: 7, over: true });
  });
  it('numérote les sorties SO-AAAA-NNNN', () => {
    expect(nextDepartureNumber(['SO-2026-0001', 'SO-2026-0007', 'SO-2025-0009'], 2026)).toBe('SO-2026-0008');
  });
});

describe('factures', () => {
  it('facture un passager avec ses lignes adulte, enfant et la remise', () => {
    const inv = buildBookingInvoice(dep(), bk({ total: 60000 }), client(), { ...DEFAULT_BILLING, vatEnabled: true }, now);
    expect(inv.bookingIds).toEqual(['b-1']);
    expect(inv.reservationId).toBeNull();
    expect(inv.lines.map((l) => l.amount)).toEqual([50000, 15000, -5000]);
    expect(inv.totalHt).toBe(60000);
    expect(inv.totalTtc).toBe(70800);
  });
  it('regroupe les clients d’un hôtel sur un relevé, sans ceux déjà facturés', () => {
    const hotel = client({ id: 'h-1', name: 'Hôtel Lamantin', kind: 'entreprise', dueDays: 30 });
    const bookings = [bk({ payer: 'hotel', hotelClientId: 'h-1' }), bk({ id: 'b-2', payer: 'hotel', hotelClientId: 'h-1', name: 'Jonas Weber', adults: 2, children: 0, listTotal: 50000, total: 50000 })];
    const billed = { id: 'i-1', kind: 'facture', bookingIds: ['b-2'], relatedInvoiceId: null } as unknown as Invoice;
    const items = unbilledForHotel('h-1', bookings, [dep()], [billed], '2026-12-01', '2026-12-31');
    expect(items.map((x) => x.booking.id)).toEqual(['b-1']);
    const st = buildHotelStatement(hotel, items, DEFAULT_BILLING, now, 'de décembre 2026');
    expect(st.lines.every((l) => l.label.includes('Claire Martin, ch. 214'))).toBe(true);
    expect(st.dueDate).toBe('2027-01-16');
    // Un relevé annulé par avoir libère les inscriptions.
    const credit = { id: 'a-1', kind: 'avoir', relatedInvoiceId: 'i-1', bookingIds: ['b-2'] } as unknown as Invoice;
    expect(invoicesOf('b-2', [billed, credit])).toHaveLength(0);
  });
  it('suit ce que doit un passager et ce qu’il a payé', () => {
    const pays: DeparturePayment[] = [{ id: 'p', bookingId: 'b-1', invoiceId: null, kind: 'paiement', amount: 30000, method: 'wave', reference: null, paidAt: now.toISOString(), createdAt: now.toISOString() }];
    expect(bookingBalance(bk(), [], pays)).toMatchObject({ owed: 65000, paid: 30000, remaining: 35000 });
    expect(bookingBalance(bk({ payer: 'hotel', hotelClientId: 'h' }), [], [])).toMatchObject({ owed: 0, remaining: 0 });
    const inv = { id: 'i-1', kind: 'facture', bookingIds: ['b-1'], totalTtc: 65000, dueDate: '2026-12-18' } as unknown as Invoice;
    expect(departureInvoiceState(inv, [inv], pays, now)).toEqual({ status: 'acompte', remaining: 35000 });
  });
});

describe('navettes et feuille de route', () => {
  it('propose les navettes proches du vol, dans le même sens, avec de la place', () => {
    const ds = [
      dep({ id: 'n-1', kind: 'navette_arrivee', start: '2026-12-18T15:00:00Z', end: '2026-12-18T17:00:00Z' }),
      dep({ id: 'n-2', kind: 'navette_arrivee', start: '2026-12-18T20:00:00Z', end: '2026-12-18T22:00:00Z' }),
      dep({ id: 'n-3', kind: 'navette_depart', start: '2026-12-18T15:00:00Z', end: '2026-12-18T17:00:00Z' }),
    ];
    const m = matchShuttles('navette_arrivee', '2026-12-18T14:20:00Z', 2, ds, [], vehicles);
    expect(m.map((x) => [x.departure.id, x.gapMinutes])).toEqual([['n-1', -20]]);
  });
  it('trie le ramassage par ordre puis par hôtel, sans les annulés', () => {
    const list = pickupList('so-1', [bk({ id: 'a', hotel: 'Royam' }), bk({ id: 'b', hotel: 'Lamantin' }), bk({ id: 'c', pickupOrder: 1, hotel: 'Teranga' }), bk({ id: 'd', status: 'annulee' })]);
    expect(list.map((b) => b.id)).toEqual(['c', 'b', 'a']);
  });
  it('repère un véhicule déjà pris par une sortie', () => {
    expect(vehicleDepartureConflict('v-1', '2026-12-18T10:00:00Z', '2026-12-19T10:00:00Z', [dep()])?.id).toBe('so-1');
    expect(vehicleDepartureConflict('v-1', '2026-12-18T10:00:00Z', '2026-12-19T10:00:00Z', [dep({ status: 'annulee' })])).toBeUndefined();
  });
});

describe('alertes de la veille', () => {
  it('signale le véhicule manquant, le seuil et les soldes du jour', () => {
    const a = departureAlerts([dep({ vehicleId: null, start: '2026-12-17T20:00:00Z', end: '2026-12-17T23:00:00Z' })], [bk()], vehicles, [], [], now);
    expect(a.map((x) => [x.kind, x.level])).toEqual([['sortie_sans_vehicule', 'urgent'], ['sortie_seuil', 'attention'], ['sortie_soldes', 'info']]);
    expect(departureAlerts([dep()], [bk({ adults: 20 })], vehicles, [], [], now).map((x) => x.kind)).toEqual(['sortie_complete']);
    expect(departureAlerts([dep()], [], vehicles, [], [], now)).toEqual([]);
  });
});
