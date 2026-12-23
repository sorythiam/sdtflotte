// Sorties partagées : excursions et navettes aéroport vendues à la place.
//
// Une sortie = un véhicule (affecté tard), une date, plusieurs inscriptions. Chaque inscription
// (une personne ou une famille) paie pour elle et reçoit sa facture, ou est facturée à son hôtel
// sur un relevé groupé. Les prix sont hors taxes, comme les locations : la TVA s'ajoute sur la facture.

import { billTo, termsFor, type BillingSettings, type Invoice, type InvoiceLine, type NewInvoice } from './billing';
import { cur } from './currency';
import { passengerSeats } from './tariff';
import type { Client, PaymentMethod, Vehicle } from './types';

export type DepartureKind = 'excursion' | 'navette_arrivee' | 'navette_depart' | 'autre';
export type DepartureStatus = 'ouverte' | 'confirmee' | 'terminee' | 'annulee';
export type Pricing = 'place' | 'adulte_enfant';
export type SeatStatus = 'confirmee' | 'annulee' | 'absent';
export type Payer = 'passager' | 'hotel';

export interface Departure {
  id: string;
  number: string; // SO-2026-0001
  kind: DepartureKind;
  label: string; // « Excursion Lac Rose », « Navette AIBD 14 h 30 »
  destination: string | null;
  meetingPoint: string | null;
  start: string; // ISO date-heure
  end: string;
  vehicleId: string | null; // affecté la veille ou le jour même
  driverId: string | null;
  capacity: number; // places à vendre
  minPax: number | null; // seuil de rentabilité
  pricing: Pricing;
  priceAdult: number; // prix par place, ou prix adulte
  priceChild: number | null;
  status: DepartureStatus;
  notes: string | null;
  createdAt: string;
  online?: boolean; // ouverte à la réservation en ligne (lien de l'agence, QR code d'hôtel)
  fixedCost?: number; // coûts du départ quel que soit le remplissage : véhicule, chauffeur, guide, carburant
  perPaxCost?: number; // coûts par personne : entrées, repas, pirogue…
}

export interface DepartureBooking {
  id: string;
  departureId: string;
  clientId: string; // fiche client du passager (nom et téléphone)
  name: string;
  phone: string;
  hotel: string | null;
  room: string | null;
  adults: number;
  children: number;
  listTotal: number; // prix catalogue
  total: number; // prix convenu
  payer: Payer;
  hotelClientId: string | null; // hôtel partenaire qui paie (fiche client entreprise)
  flightNumber: string | null;
  flightAt: string | null;
  pickupAt: string | null;
  pickupOrder: number | null;
  status: SeatStatus;
  notes: string | null;
  createdAt: string;
  source?: 'agence' | 'en_ligne';
  depositMethod?: 'wave' | 'orange_money' | null; // acompte déclaré par le client en ligne, à vérifier
  depositRef?: string | null;
  depositAmount?: number | null;
}

export interface DeparturePayment {
  id: string;
  bookingId: string | null; // paiement du passager
  invoiceId: string | null; // règlement d'un relevé d'hôtel
  kind: 'paiement' | 'remboursement';
  amount: number;
  method: PaymentMethod;
  reference: string | null;
  paidAt: string;
  createdAt: string;
}

export const KINDS: [DepartureKind, string][] = [
  ['excursion', 'Excursion'],
  ['navette_arrivee', 'Navette aéroport, arrivée'],
  ['navette_depart', 'Navette aéroport, départ'],
  ['autre', 'Autre sortie'],
];
export const kindLabel = (k: DepartureKind) => KINDS.find(([x]) => x === k)?.[1] ?? 'Sortie';
export const isShuttle = (k: DepartureKind) => k === 'navette_arrivee' || k === 'navette_depart';

export const STATUSES: Record<DepartureStatus, [string, string]> = {
  ouverte: ['Inscriptions ouvertes', ''],
  confirmee: ['Confirmée', 'badge-success'],
  terminee: ['Terminée', 'badge-muted'],
  annulee: ['Annulée', 'badge-danger'],
};

const DAY = 86400000;
const pad = (n: number) => String(n).padStart(2, '0');
const frDay = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

export const isLive = (d: Pick<Departure, 'status'>) => d.status === 'ouverte' || d.status === 'confirmee';
export const seatsOf = (b: Pick<DepartureBooking, 'adults' | 'children'>) => b.adults + b.children;
/** Une inscription annulée libère ses places ; un absent les a occupées (et reste dû). */
export const holdsSeats = (b: Pick<DepartureBooking, 'status'>) => b.status !== 'annulee';

export function nextDepartureNumber(existing: string[], year: number): string {
  const head = `SO-${year}-`;
  const max = existing.filter((n) => n.startsWith(head)).map((n) => parseInt(n.slice(head.length), 10)).filter(Number.isFinite).reduce((a, b) => Math.max(a, b), 0);
  return head + String(max + 1).padStart(4, '0');
}

/** Prix catalogue d'une inscription. */
export function listPrice(d: Pick<Departure, 'pricing' | 'priceAdult' | 'priceChild'>, adults: number, children: number): number {
  if (d.pricing === 'place') return (adults + children) * d.priceAdult;
  return adults * d.priceAdult + children * (d.priceChild ?? d.priceAdult);
}

export function validateDeparture(d: Pick<Departure, 'label' | 'start' | 'end' | 'capacity' | 'minPax' | 'pricing' | 'priceAdult' | 'priceChild'>): string | null {
  if (!d.label.trim()) return 'Donnez un nom à la sortie (ex. Excursion Lac Rose).';
  if (!(Date.parse(d.end) > Date.parse(d.start))) return 'L’heure de retour doit être après l’heure de départ.';
  if (!Number.isInteger(d.capacity) || d.capacity < 1 || d.capacity > 100) return 'Le nombre de places doit être entre 1 et 100.';
  if (d.minPax != null && (d.minPax < 1 || d.minPax > d.capacity)) return 'Le seuil minimum doit être entre 1 et le nombre de places.';
  if (!(d.priceAdult >= 0)) return 'Indiquez le prix.';
  if (d.pricing === 'adulte_enfant' && d.priceChild == null) return 'Indiquez le prix enfant.';
  return null;
}

/** Places que la sortie peut vraiment vendre : celles prévues, limitées par le véhicule affecté. */
export function seatLimit(d: Pick<Departure, 'capacity'>, vehicle?: Pick<Vehicle, 'seats' | 'driverRequired'> | null): number {
  const v = vehicle ? passengerSeats(vehicle, true) : null;
  return v != null ? Math.min(d.capacity, v) : d.capacity;
}

export interface Fill {
  booked: number; // places prises
  limit: number;
  left: number;
  bookings: number; // inscriptions actives
  revenue: number; // prix convenus des inscriptions actives
  belowMin: boolean;
  over: boolean; // plus d'inscrits que de places
}

export function fillOf(d: Departure, bookings: DepartureBooking[], vehicle?: Pick<Vehicle, 'seats' | 'driverRequired'> | null): Fill {
  const mine = bookings.filter((b) => b.departureId === d.id && holdsSeats(b));
  const booked = mine.reduce((n, b) => n + seatsOf(b), 0);
  const limit = seatLimit(d, vehicle);
  return {
    booked, limit, left: Math.max(0, limit - booked), bookings: mine.length,
    revenue: mine.reduce((n, b) => n + b.total, 0),
    belowMin: d.minPax != null && booked < d.minPax, over: booked > limit,
  };
}

// ---------------------------------------------------------------- factures et encaissements

/** Factures encore valables (non annulées par un avoir) qui couvrent une inscription. */
export function invoicesOf(bookingId: string, invoices: Invoice[]): Invoice[] {
  const credited = new Set(invoices.filter((i) => i.kind === 'avoir' && i.relatedInvoiceId).map((i) => i.relatedInvoiceId));
  return invoices.filter((i) => i.kind !== 'avoir' && !credited.has(i.id) && (i.bookingIds ?? []).includes(bookingId));
}

export function paidOnBooking(bookingId: string, payments: DeparturePayment[]): number {
  return payments.filter((p) => p.bookingId === bookingId).reduce((n, p) => n + (p.kind === 'remboursement' ? -p.amount : p.amount), 0);
}

/** Montant dû par le passager : facture TTC si émise, sinon le prix convenu. Rien si facturé à l'hôtel. */
export function owedByPassenger(b: DepartureBooking, invoices: Invoice[]): number {
  if (b.payer === 'hotel') return 0;
  const inv = invoicesOf(b.id, invoices);
  if (inv.length) return inv.reduce((n, i) => n + i.totalTtc, 0);
  return b.status === 'annulee' ? 0 : b.total;
}

export function bookingBalance(b: DepartureBooking, invoices: Invoice[], payments: DeparturePayment[]) {
  const owed = owedByPassenger(b, invoices);
  const paid = paidOnBooking(b.id, payments);
  return { owed, paid, remaining: Math.max(0, owed - paid), refund: Math.max(0, paid - owed) };
}

function lineLabel(d: Departure) {
  return `${d.label}, ${frDay(d.start)} à ${new Date(d.start).getHours()}h${pad(new Date(d.start).getMinutes())}`;
}

function bookingLines(d: Departure, b: DepartureBooking, withName: boolean): InvoiceLine[] {
  const who = withName ? ` · ${b.name}${b.room ? `, ch. ${b.room}` : ''}` : '';
  const lines: InvoiceLine[] = [];
  if (d.pricing === 'adulte_enfant' && b.children > 0) {
    if (b.adults > 0) lines.push({ label: `${lineLabel(d)}, adulte${who}`, quantity: b.adults, unit: 'place', unitPrice: d.priceAdult, amount: b.adults * d.priceAdult });
    const pc = d.priceChild ?? d.priceAdult;
    lines.push({ label: `${lineLabel(d)}, enfant${who}`, quantity: b.children, unit: 'place', unitPrice: pc, amount: b.children * pc });
  } else {
    const n = seatsOf(b);
    const unit = Math.round(b.listTotal / n);
    lines.push({ label: `${lineLabel(d)}${who}`, quantity: n, unit: 'place', unitPrice: unit, amount: b.listTotal });
  }
  const delta = b.total - b.listTotal;
  if (delta !== 0) lines.push({ label: `${delta < 0 ? 'Remise accordée' : 'Supplément'}${who}`, quantity: 1, unit: 'forfait', unitPrice: delta, amount: delta });
  return lines;
}

function totalsOf(lines: InvoiceLine[], s: BillingSettings) {
  const totalHt = lines.reduce((n, l) => n + l.amount, 0);
  const vatRate = s.vatEnabled ? s.vatRate : 0;
  const vat = Math.round((totalHt * vatRate) / 100);
  return { totalHt, vatRate, vat, totalTtc: totalHt + vat };
}

/** Facture individuelle d'un passager, payable avant la sortie. */
export function buildBookingInvoice(d: Departure, b: DepartureBooking, client: Client, s: BillingSettings, now: Date): NewInvoice {
  const lines = bookingLines(d, b, false);
  const t = totalsOf(lines, s);
  const issue = isoDay(now);
  const due = d.start.slice(0, 10) < issue ? issue : d.start.slice(0, 10);
  return {
    reservationId: null, bookingIds: [b.id], clientId: client.id, kind: 'facture', issueDate: issue, dueDate: due, lines, ...t,
    depositDue: 0, terms: 'Payable avant le départ', billTo: billTo(client), relatedInvoiceId: null, createdAt: now.toISOString(),
  };
}

/** Inscriptions d'un hôtel encore à facturer sur la période (sorties non annulées). */
export function unbilledForHotel(hotelId: string, bookings: DepartureBooking[], departures: Departure[], invoices: Invoice[], from: string, to: string): { booking: DepartureBooking; departure: Departure }[] {
  return bookings
    .filter((b) => b.payer === 'hotel' && b.hotelClientId === hotelId && b.status !== 'annulee' && invoicesOf(b.id, invoices).length === 0)
    .map((b) => ({ booking: b, departure: departures.find((d) => d.id === b.departureId)! }))
    .filter((x) => x.departure && x.departure.status !== 'annulee' && x.departure.start.slice(0, 10) >= from && x.departure.start.slice(0, 10) <= to)
    .sort((a, b) => a.departure.start.localeCompare(b.departure.start) || a.booking.name.localeCompare(b.booking.name));
}

/** Relevé groupé d'un hôtel partenaire : une ligne par client, aux modalités de l'hôtel. */
export function buildHotelStatement(hotel: Client, items: { booking: DepartureBooking; departure: Departure }[], s: BillingSettings, now: Date, period: string): NewInvoice {
  if (!items.length) throw new Error('Aucune inscription à facturer pour cet hôtel sur la période.');
  const lines = items.flatMap((x) => bookingLines(x.departure, x.booking, true));
  const t = totalsOf(lines, s);
  const terms = termsFor(s, hotel);
  const issue = isoDay(now);
  const days = terms.dueDays > 0 ? terms.dueDays : 30;
  return {
    reservationId: null, bookingIds: items.map((x) => x.booking.id), clientId: hotel.id, kind: 'facture', issueDate: issue,
    dueDate: isoDay(new Date(now.getTime() + days * DAY)), lines, ...t, depositDue: 0,
    terms: `Relevé des sorties ${period}, paiement à ${days} jours date de facture`, billTo: billTo(hotel), relatedInvoiceId: null, createdAt: now.toISOString(),
  };
}

export function paidOnInvoice(invoiceId: string, payments: DeparturePayment[]): number {
  return payments.filter((p) => p.invoiceId === invoiceId).reduce((n, p) => n + (p.kind === 'remboursement' ? -p.amount : p.amount), 0);
}

// ---------------------------------------------------------------- navettes aéroport

/** Heure de départ conseillée d'une navette : 1 h après l'atterrissage, ou 3 h avant le décollage. */
export function suggestedShuttleStart(kind: DepartureKind, flightAt: string): string {
  const t = Date.parse(flightAt);
  return new Date(kind === 'navette_depart' ? t - 3 * 3600000 : t + 3600000).toISOString();
}

/** Navettes existantes compatibles avec un vol : même sens, heure proche, des places libres. */
export function matchShuttles(
  kind: DepartureKind, flightAt: string, seats: number, departures: Departure[], bookings: DepartureBooking[], vehicles: Pick<Vehicle, 'id' | 'seats' | 'driverRequired'>[], windowMinutes = 90,
): { departure: Departure; gapMinutes: number; left: number }[] {
  const target = Date.parse(suggestedShuttleStart(kind, flightAt));
  return departures
    .filter((d) => d.kind === kind && isLive(d))
    .map((d) => {
      const v = vehicles.find((x) => x.id === d.vehicleId);
      return { departure: d, gapMinutes: Math.round((Date.parse(d.start) - target) / 60000), left: fillOf(d, bookings, v).left };
    })
    .filter((x) => Math.abs(x.gapMinutes) <= windowMinutes && x.left >= seats)
    .sort((a, b) => Math.abs(a.gapMinutes) - Math.abs(b.gapMinutes));
}

// ---------------------------------------------------------------- feuille de route du chauffeur

/** Passagers à prendre, dans l'ordre de ramassage (ordre saisi, puis heure, puis hôtel). */
export function pickupList(departureId: string, bookings: DepartureBooking[]): DepartureBooking[] {
  return bookings
    .filter((b) => b.departureId === departureId && b.status !== 'annulee')
    .sort((a, b) =>
      (a.pickupOrder ?? 999) - (b.pickupOrder ?? 999)
      || (a.pickupAt ?? a.flightAt ?? '').localeCompare(b.pickupAt ?? b.flightAt ?? '')
      || (a.hotel ?? '').localeCompare(b.hotel ?? '', 'fr')
      || a.name.localeCompare(b.name, 'fr'));
}

// ---------------------------------------------------------------- alertes de la veille

export interface DepartureAlert {
  id: string;
  departureId: string;
  level: 'urgent' | 'attention' | 'info';
  kind: 'sortie_sans_vehicule' | 'sortie_seuil' | 'sortie_complete' | 'sortie_soldes';
  title: string;
  detail: string;
}

/**
 * Sorties des 48 prochaines heures : pas de véhicule, seuil non atteint (changer de véhicule ou
 * reporter), plus d'inscrits que de places, soldes à encaisser à bord le jour même.
 */
export function departureAlerts(
  departures: Departure[], bookings: DepartureBooking[], vehicles: Pick<Vehicle, 'id' | 'seats' | 'driverRequired'>[],
  invoices: Invoice[], payments: DeparturePayment[], now: Date, hhmm: (iso: string) => string = (iso) => `${new Date(iso).getHours()}h${pad(new Date(iso).getMinutes())}`,
): DepartureAlert[] {
  const t = now.getTime();
  const out: DepartureAlert[] = [];
  for (const d of departures.filter((x) => isLive(x) && Date.parse(x.start) > t && Date.parse(x.start) - t <= 2 * DAY)) {
    const v = vehicles.find((x) => x.id === d.vehicleId);
    const f = fillOf(d, bookings, v);
    const when = `${frDay(d.start)} à ${hhmm(d.start)}`;
    const soon = Date.parse(d.start) - t < DAY;
    if (f.booked === 0) continue;
    if (!d.vehicleId) {
      out.push({ id: `sortie-vehicule:${d.id}`, departureId: d.id, kind: 'sortie_sans_vehicule', level: soon ? 'urgent' : 'attention',
        title: `Sortie sans véhicule : ${d.label}`, detail: `${when} · ${f.booked} place${f.booked > 1 ? 's' : ''} vendue${f.booked > 1 ? 's' : ''} sur ${d.capacity}. Affectez un véhicule et un chauffeur.` });
    } else if (f.over) {
      out.push({ id: `sortie-complete:${d.id}`, departureId: d.id, kind: 'sortie_complete', level: 'urgent',
        title: `Plus d’inscrits que de places : ${d.label}`, detail: `${when} · ${f.booked} inscrits pour ${f.limit} places. Prenez un véhicule plus grand ou un second véhicule.` });
    }
    if (f.belowMin) {
      out.push({ id: `sortie-seuil:${d.id}`, departureId: d.id, kind: 'sortie_seuil', level: 'attention',
        title: `Seuil non atteint : ${d.label}`, detail: `${when} · ${f.booked} inscrits sur ${d.minPax} minimum. Prenez un véhicule plus petit ou reportez la sortie.` });
    }
    if (soon) {
      const due = bookings.filter((b) => b.departureId === d.id && b.status === 'confirmee' && bookingBalance(b, invoices, payments).remaining > 0);
      if (due.length) {
        const sum = due.reduce((n, b) => n + bookingBalance(b, invoices, payments).remaining, 0);
        out.push({ id: `sortie-soldes:${d.id}`, departureId: d.id, kind: 'sortie_soldes', level: 'info',
          title: `${due.length} solde${due.length > 1 ? 's' : ''} à encaisser : ${d.label}`, detail: `${when} · ${new Intl.NumberFormat('fr-FR').format(sum).replace(/ | /g, ' ')} ${cur()} restent à payer, à encaisser au ramassage.` });
      }
    }
  }
  return out;
}

/** État de paiement d'une facture de sortie (passager : ses paiements ; relevé d'hôtel : ses règlements). */
export function departureInvoiceState(inv: Invoice, invoices: Invoice[], payments: DeparturePayment[], now: Date): { status: import('./billing').PayStatus; remaining: number } {
  const credited = invoices.some((i) => i.kind === 'avoir' && i.relatedInvoiceId === inv.id);
  if (credited) return { status: 'annulee', remaining: 0 };
  const ids = inv.bookingIds ?? [];
  const paid = ids.length === 1 && payments.some((p) => p.bookingId === ids[0]) ? paidOnBooking(ids[0], payments) : paidOnInvoice(inv.id, payments);
  const remaining = Math.max(0, inv.totalTtc - paid);
  const status = paid > inv.totalTtc ? 'trop_percu' : remaining === 0 ? 'payee' : inv.dueDate < isoDay(now) ? 'en_retard' : paid > 0 ? 'acompte' : 'non_payee';
  return { status, remaining };
}

/** Clé de suivi d'une facture : son contrat, ou la facture elle-même pour une sortie. */
export const invoiceKey = (i: Pick<Invoice, 'id' | 'reservationId'>) => i.reservationId ?? `inv:${i.id}`;

const overlapsIso = (a: string, b: string, c: string, d: string) => Date.parse(a) < Date.parse(d) && Date.parse(c) < Date.parse(b);

/** Sortie qui occupe déjà ce véhicule sur la période. */
export function vehicleDepartureConflict(vehicleId: string, start: string, end: string, departures: Departure[], ignoreId?: string): Departure | undefined {
  return departures.find((d) => d.id !== ignoreId && d.vehicleId === vehicleId && isLive(d) && overlapsIso(start, end, d.start, d.end));
}

/** Sortie que ce chauffeur conduit déjà sur la période. */
export function driverDepartureConflict(driverId: string, start: string, end: string, departures: Departure[], ignoreId?: string): Departure | undefined {
  return departures.find((d) => d.id !== ignoreId && d.driverId === driverId && isLive(d) && overlapsIso(start, end, d.start, d.end));
}

/** Même personne : téléphones identiques une fois les espaces et le « + » retirés. */
export const samePhone = (a: string, b: string) => {
  const n = (x: string) => x.replace(/\D/g, '').replace(/^00/, '');
  return n(a).length >= 6 && n(a) === n(b);
};

// ——— Marge et seuil de rentabilité par départ ———

export interface DepartureMargin {
  pax: number; // personnes inscrites (absents compris : ils ont payé leur place)
  revenue: number; // prix convenus, hors taxes
  fixed: number;
  variable: number;
  cost: number;
  margin: number;
  marginRate: number | null; // marge sur le chiffre d'affaires, en %
  avgPrice: number | null; // prix moyen par personne
  breakEven: number | null; // personnes nécessaires pour couvrir les coûts ; null si un prix ne couvre pas le coût par personne
  missing: number; // personnes manquantes pour atteindre le seuil
  verdict: 'rentable' | 'sous_seuil' | 'sans_cout';
}

/** Marge d'un départ et nombre de personnes nécessaires pour couvrir ses coûts. */
export function departureMargin(d: Pick<Departure, 'id' | 'fixedCost' | 'perPaxCost' | 'pricing' | 'priceAdult' | 'priceChild'>, bookings: DepartureBooking[]): DepartureMargin {
  const mine = bookings.filter((b) => b.departureId === d.id && holdsSeats(b));
  const pax = mine.reduce((n, b) => n + seatsOf(b), 0);
  const revenue = mine.reduce((n, b) => n + b.total, 0);
  const fixed = Math.max(0, d.fixedCost ?? 0);
  const per = Math.max(0, d.perPaxCost ?? 0);
  const variable = per * pax;
  const cost = fixed + variable;
  const margin = revenue - cost;
  // Prix moyen : celui des inscrits, sinon le prix catalogue adulte.
  const avgPrice = pax > 0 ? Math.round(revenue / pax) : d.priceAdult || null;
  const unit = (avgPrice ?? 0) - per;
  const breakEven = fixed === 0 ? (per > 0 && unit <= 0 ? null : 0) : unit > 0 ? Math.ceil(fixed / unit) : null;
  const verdict: DepartureMargin['verdict'] = fixed === 0 && per === 0 ? 'sans_cout' : margin >= 0 && pax > 0 ? 'rentable' : 'sous_seuil';
  return {
    pax, revenue, fixed, variable, cost, margin, marginRate: revenue > 0 ? Math.round((margin / revenue) * 100) : null,
    avgPrice, breakEven, missing: breakEven === null ? 0 : Math.max(0, breakEven - pax), verdict,
  };
}

/** Lien public des excursions de l'agence, éventuellement au nom d'un hôtel (QR code posé à la réception). */
export function excursionsUrl(origin: string, slug: string, hotel?: string | null): string {
  const base = `${origin.replace(/\/$/, '')}/x/${slug}`;
  return hotel && hotel.trim() ? `${base}?hotel=${encodeURIComponent(hotel.trim())}` : base;
}
