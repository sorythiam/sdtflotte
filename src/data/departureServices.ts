// Sorties partagées : création, affectation du véhicule, inscriptions, encaissements et factures.

import { blockedReason } from '../domain/vtcRelease';
import type { VtcAdjustment } from '../domain/types';
import { buildCreditNote, type BillingSettings, type Invoice } from '../domain/billing';
import {
  buildBookingInvoice, buildHotelStatement, driverDepartureConflict, fillOf, invoicesOf, listPrice, nextDepartureNumber, samePhone, seatsOf,
  validateDeparture, vehicleDepartureConflict, type Departure, type DepartureBooking, type DeparturePayment, type Payer,
} from '../domain/departures';
import { normalizeFlight } from '../domain/flight';
import { blocking, findConflicts, retardMessage, isActive, overlaps } from '../domain/rules';
import { driverBlocker, type DriverAbsence } from '../domain/drivers';
import { vtcOverlap } from '../domain/vtc';
import type { Client, Driver, Maintenance, PaymentMethod, Reservation, Vehicle, VtcContract } from '../domain/types';
import type { Store } from './store';
import { issueInvoice } from './services';

export interface DepartureSnapshot {
  departures: Departure[];
  departure_bookings: DepartureBooking[];
  reservations: Reservation[];
  maintenances: Maintenance[];
  vehicles: Vehicle[];
  clients: Client[];
  invoices: Invoice[];
  drivers?: Driver[];
  driver_absences?: DriverAbsence[];
  vtc_contracts?: VtcContract[];
  vtc_adjustments?: VtcAdjustment[];
}

export type DepartureInput = Omit<Departure, 'id' | 'number' | 'createdAt'>;

/** Véhicule et chauffeur libres sur la période (locations, entretiens, autres sorties). */
function checkCrew(snap: DepartureSnapshot, d: Pick<Departure, 'vehicleId' | 'driverId' | 'start' | 'end' | 'status'>, ignoreId?: string) {
  if (d.status === 'annulee' || d.status === 'terminee') return;
  if (d.vehicleId) {
    const veh = snap.vehicles.find((v) => v.id === d.vehicleId);
    if (veh?.outOfService) throw new Error('Ce véhicule est hors service.');
    const vtc = vtcOverlap(d.vehicleId, d.start, d.end, snap.vtc_contracts, snap.vtc_adjustments);
    if (vtc) throw new Error(`Ce véhicule est ${blockedReason(d.vehicleId, d.start, d.end, snap.vtc_contracts, snap.vtc_adjustments)} (contrat ${vtc.number}).`);
    const c = blocking(findConflicts(d.vehicleId, d.start, d.end, snap.reservations, snap.maintenances, undefined, [], new Date()))[0];
    if (c) throw new Error(c.kind === 'retard' ? `${retardMessage(c)}.` : c.kind === 'maintenance' ? `Véhicule en entretien sur cette période (${c.label}).` : `Véhicule déjà loué sur cette période (contrat ${c.label}).`);
    const o = vehicleDepartureConflict(d.vehicleId, d.start, d.end, snap.departures, ignoreId);
    if (o) throw new Error(`Véhicule déjà affecté à la sortie ${o.label} (${o.number}).`);
  }
  if (d.driverId) {
    const dr = snap.drivers?.find((x) => x.id === d.driverId);
    if (dr) {
      const blocker = driverBlocker(dr, snap.vehicles.find((v) => v.id === d.vehicleId), d.start, d.end, snap.driver_absences ?? [], snap.vtc_contracts ?? []);
      if (blocker) throw new Error(blocker);
    }
    const r = snap.reservations.find((x) => x.driverId === d.driverId && isActive(x) && overlaps(d.start, d.end, x.start, x.end));
    if (r) throw new Error(`Ce chauffeur conduit déjà sur cette période (contrat ${r.number}).`);
    const o = driverDepartureConflict(d.driverId, d.start, d.end, snap.departures, ignoreId);
    if (o) throw new Error(`Ce chauffeur conduit déjà la sortie ${o.label} (${o.number}).`);
  }
}

export async function createDeparture(store: Store, snap: DepartureSnapshot, input: DepartureInput, now = new Date()): Promise<Departure> {
  const err = validateDeparture(input);
  if (err) throw new Error(err);
  checkCrew(snap, input);
  const number = nextDepartureNumber(snap.departures.map((d) => d.number), new Date(input.start).getFullYear());
  return store.insert('departures', { ...input, label: input.label.trim(), number, createdAt: now.toISOString() });
}

export async function updateDeparture(store: Store, snap: DepartureSnapshot, d: Departure, patch: Partial<DepartureInput>): Promise<Departure> {
  const next = { ...d, ...patch };
  const err = validateDeparture(next);
  if (err) throw new Error(err);
  checkCrew(snap, next, d.id);
  const v = snap.vehicles.find((x) => x.id === next.vehicleId);
  const f = fillOf(next, snap.departure_bookings, v);
  if (patch.capacity != null && f.booked > next.capacity) throw new Error(`${f.booked} places sont déjà vendues : la capacité ne peut pas descendre en dessous.`);
  if (patch.vehicleId && patch.vehicleId !== d.vehicleId && f.over) throw new Error(`Ce véhicule n’a que ${f.limit} places passagers pour ${f.booked} inscrits : choisissez un véhicule plus grand ou répartissez les clients sur deux sorties.`);
  return store.update('departures', d.id, patch);
}

export interface BookingInput {
  name: string;
  phone: string;
  hotel: string | null;
  room: string | null;
  adults: number;
  children: number;
  total?: number; // prix convenu ; par défaut le prix catalogue
  payer: Payer;
  hotelClientId: string | null;
  flightNumber?: string | null;
  flightAt?: string | null;
  pickupAt?: string | null;
  pickupOrder?: number | null;
  notes?: string | null;
}

/** Fiche client du passager : retrouvée par son téléphone, sinon créée (nom et téléphone suffisent). */
async function passengerClient(store: Store, snap: DepartureSnapshot, name: string, phone: string): Promise<Client> {
  const found = snap.clients.find((c) => c.kind === 'particulier' && samePhone(c.phone, phone));
  if (found) return found;
  return store.insert('clients', { name: name.trim(), phone: phone.trim(), kind: 'particulier', email: null, idNumber: null, licenseExpiry: null, score: 'fiable' } as never) as unknown as Promise<Client>;
}

function checkBooking(input: BookingInput) {
  if (!input.name.trim()) throw new Error('Indiquez le nom du client.');
  if (input.phone.replace(/\D/g, '').length < 6) throw new Error('Indiquez un numéro de téléphone valable.');
  if (!(input.adults >= 0 && input.children >= 0 && input.adults + input.children >= 1)) throw new Error('Indiquez au moins une place.');
  if (input.payer === 'hotel' && !input.hotelClientId) throw new Error('Choisissez l’hôtel qui paie (fiche client entreprise).');
  if (input.total != null && !(input.total >= 0)) throw new Error('Le prix convenu doit être positif.');
}

export async function addBooking(store: Store, snap: DepartureSnapshot, d: Departure, input: BookingInput, now = new Date()): Promise<DepartureBooking> {
  checkBooking(input);
  if (d.status === 'annulee' || d.status === 'terminee') throw new Error('Cette sortie n’accepte plus d’inscriptions.');
  const v = snap.vehicles.find((x) => x.id === d.vehicleId);
  const f = fillOf(d, snap.departure_bookings, v);
  const seats = input.adults + input.children;
  if (seats > f.left) throw new Error(f.left ? `Il ne reste que ${f.left} place${f.left > 1 ? 's' : ''} sur cette sortie.` : 'Cette sortie est complète.');
  const client = await passengerClient(store, snap, input.name, input.phone);
  const list = listPrice(d, input.adults, input.children);
  return store.insert('departure_bookings', {
    departureId: d.id, clientId: client.id, name: input.name.trim(), phone: input.phone.trim(), hotel: input.hotel?.trim() || null, room: input.room?.trim() || null,
    adults: input.adults, children: input.children, listTotal: list, total: input.total != null ? Math.round(input.total) : list,
    payer: input.payer, hotelClientId: input.payer === 'hotel' ? input.hotelClientId : null,
    flightNumber: input.flightNumber ? normalizeFlight(input.flightNumber) : null, flightAt: input.flightAt || null,
    pickupAt: input.pickupAt || null, pickupOrder: input.pickupOrder ?? null, status: 'confirmee', notes: input.notes?.trim() || null, createdAt: now.toISOString(),
  });
}

/** Modifie une inscription non facturée (places, prix, ramassage). Une inscription facturée ne change que pour le ramassage. */
export async function updateBooking(store: Store, snap: DepartureSnapshot, d: Departure, b: DepartureBooking, input: BookingInput): Promise<DepartureBooking> {
  checkBooking(input);
  const billed = invoicesOf(b.id, snap.invoices).length > 0;
  const pickup = { hotel: input.hotel?.trim() || null, room: input.room?.trim() || null, pickupAt: input.pickupAt || null, pickupOrder: input.pickupOrder ?? null,
    flightNumber: input.flightNumber ? normalizeFlight(input.flightNumber) : null, flightAt: input.flightAt || null, notes: input.notes?.trim() || null, phone: input.phone.trim() };
  if (billed) {
    const seats = input.adults + input.children;
    if (seats !== seatsOf(b) || (input.total ?? b.total) !== b.total || input.payer !== b.payer) throw new Error('Cette inscription est déjà facturée : annulez-la (avoir) pour changer les places, le prix ou le payeur.');
    return store.update('departure_bookings', b.id, pickup);
  }
  const v = snap.vehicles.find((x) => x.id === d.vehicleId);
  const f = fillOf(d, snap.departure_bookings.filter((x) => x.id !== b.id), v);
  if (input.adults + input.children > f.left) throw new Error(`Il ne reste que ${f.left} place${f.left > 1 ? 's' : ''} sur cette sortie.`);
  const list = listPrice(d, input.adults, input.children);
  return store.update('departure_bookings', b.id, {
    ...pickup, name: input.name.trim(), adults: input.adults, children: input.children, listTotal: list,
    total: input.total != null ? Math.round(input.total) : list,
    payer: input.payer, hotelClientId: input.payer === 'hotel' ? input.hotelClientId : null,
  });
}

/** Annule une inscription : libère les places ; sa facture éventuelle est annulée par un avoir. */
export async function cancelBooking(store: Store, snap: DepartureSnapshot, b: DepartureBooking, now = new Date()): Promise<void> {
  const inv = invoicesOf(b.id, snap.invoices);
  for (const i of inv) {
    if ((i.bookingIds ?? []).length > 1) throw new Error(`Cette inscription figure sur le relevé ${i.number} de l’hôtel : annulez d’abord le relevé (avoir).`);
    await issueInvoice(store, buildCreditNote(i, now, 'Annulation de l’inscription'));
  }
  await store.update('departure_bookings', b.id, { status: 'annulee' });
}

export async function recordDeparturePayment(
  store: Store,
  p: { bookingId?: string | null; invoiceId?: string | null; amount: number; method: PaymentMethod; reference?: string | null; kind?: 'paiement' | 'remboursement' },
  now = new Date(),
): Promise<DeparturePayment> {
  if (!(p.amount > 0)) throw new Error('Indiquez le montant reçu.');
  if (!p.bookingId === !p.invoiceId) throw new Error('Paiement sans inscription ni relevé.');
  return store.insert('departure_payments', {
    bookingId: p.bookingId ?? null, invoiceId: p.invoiceId ?? null, kind: p.kind ?? 'paiement', amount: Math.round(p.amount), method: p.method,
    reference: p.reference?.trim() || null, paidAt: now.toISOString(), createdAt: now.toISOString(),
  });
}

export async function invoiceBooking(store: Store, s: BillingSettings, snap: DepartureSnapshot, d: Departure, b: DepartureBooking, now = new Date()): Promise<Invoice> {
  if (b.payer === 'hotel') throw new Error('Cette inscription est facturée à l’hôtel, sur son relevé.');
  if (invoicesOf(b.id, snap.invoices).length) throw new Error('Cette inscription a déjà sa facture.');
  const client = snap.clients.find((c) => c.id === b.clientId);
  if (!client) throw new Error('Fiche client introuvable.');
  return issueInvoice(store, buildBookingInvoice(d, b, client, s, now));
}

export async function invoiceHotel(store: Store, s: BillingSettings, hotel: Client, items: { booking: DepartureBooking; departure: Departure }[], period: string, now = new Date()): Promise<Invoice> {
  return issueInvoice(store, buildHotelStatement(hotel, items, s, now, period));
}
