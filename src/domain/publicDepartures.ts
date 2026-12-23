// Réservation d'excursions en ligne : ce que voit le visiteur, sans compte.

import type { DepartureKind, Pricing } from './departures';

export interface PublicDeparture {
  id: string;
  kind: DepartureKind;
  label: string;
  destination: string | null;
  meetingPoint: string | null;
  start: string;
  end: string;
  pricing: Pricing;
  priceAdult: number;
  priceChild: number | null;
  seatsLeft: number;
}

export interface PublicDepartures {
  org: { name: string; phone: string; logo: string | null; country: string; currency?: string; wave: string; orangeMoney: string; depositPercent: number };
  departures: PublicDeparture[];
}

export interface SeatRequest {
  departureId: string;
  name: string;
  phone: string;
  hotel: string;
  room: string;
  adults: number;
  children: number;
  depositMethod: 'wave' | 'orange_money' | null;
  depositRef: string;
}

/** Contrôle côté navigateur, repris par la base. */
export function validateSeatRequest(r: SeatRequest, seatsLeft: number): string | null {
  if (r.name.trim().length < 2) return 'Indiquez votre nom.';
  const digits = r.phone.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return 'Indiquez un numéro de téléphone valide.';
  const n = r.adults + r.children;
  if (!Number.isInteger(r.adults) || !Number.isInteger(r.children) || r.adults < 0 || r.children < 0 || n < 1 || n > 20) return 'Indiquez le nombre de personnes (20 au plus).';
  if (n > seatsLeft) return `Il ne reste que ${seatsLeft} place${seatsLeft > 1 ? 's' : ''}.`;
  if (r.depositMethod && r.depositRef.trim().length < 4) return 'Indiquez la référence du paiement (au moins 4 caractères), ou ne déclarez pas d’acompte.';
  return null;
}

export const seatPrice = (d: Pick<PublicDeparture, 'pricing' | 'priceAdult' | 'priceChild'>, adults: number, children: number) =>
  d.pricing === 'place' ? (adults + children) * d.priceAdult : adults * d.priceAdult + children * (d.priceChild ?? d.priceAdult);
