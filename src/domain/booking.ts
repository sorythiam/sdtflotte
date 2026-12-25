import { validateFlight, type TransferKind } from './flight';
// Réservation en ligne : page publique de l'entreprise, demandes validées par un agent.

import { isActive, overlaps } from './rules';
import type { Client, Maintenance, Reservation, Vehicle } from './types';

export type BookingStatus = 'nouvelle' | 'acceptee' | 'refusee';

export interface BookingRequest {
  id: string;
  category: string;
  start: string;
  end: string;
  withDriver: boolean;
  name: string;
  phone: string;
  email: string | null;
  message: string | null;
  companyName?: string | null; // réservation pour le compte d'une entreprise
  companyTaxId?: string | null; // NINEA ou équivalent, facultatif
  passengers?: number | null;
  transferKind?: TransferKind | null; // transfert aéroport
  flightNumber?: string | null;
  flightAt?: string | null;
  quantity?: number; // nombre de véhicules demandés (même catégorie)
  status: BookingStatus;
  reservationId: string | null;
  declineReason: string | null;
  createdAt: string;
}

export type BookingRequestInput = Pick<BookingRequest, 'category' | 'start' | 'end' | 'withDriver' | 'name' | 'phone' | 'email' | 'message' | 'companyName' | 'companyTaxId' | 'passengers' | 'transferKind' | 'flightNumber' | 'flightAt' | 'quantity'>;

export interface PublicCategory {
  category: string;
  daily: number;
  weekly: number;
  monthly: number;
  driverDaily: number;
  kmPerDay: number;
  extraKm: number;
  caution: number;
  vehicles: number; // véhicules en service dans la catégorie
  models: string[]; // quelques modèles, « ou similaire »
  photos?: string[]; // photos des véhicules de la catégorie, couverture d'abord
  seats?: number | null; // plus grand nombre de places de la catégorie, chauffeur compris
  luggage?: number | null;
  driverRequired?: boolean; // toujours avec chauffeur (bus, minibus)
}

export interface PublicBookingInfo {
  name: string;
  logo: string | null;
  phone: string;
  email: string;
  address: string;
  city: string;
  currency?: string;
  categories: PublicCategory[];
}

/** Adresse de la page : minuscules, chiffres et tirets, 3 à 40 caractères. */
export function slugify(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
}

export const SLUG_RE = /^[a-z0-9][a-z0-9-]{2,39}$/;

/** Nombre de véhicules libres par catégorie sur la période. */
export function availableByCategory(
  vehicles: Vehicle[],
  reservations: Reservation[],
  maintenances: Maintenance[],
  start: string,
  end: string,
  passengers?: number | null,
  vtc?: { vehicleId: string; status: string; startDate: string; endDate: string | null }[],
  departures?: { vehicleId: string | null; status: string; start: string; end: string }[],
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const v of vehicles) {
    if (v.outOfService) continue;
    out[v.category] ??= 0;
    if (passengers && v.seats && v.seats < passengers) continue; // trop petit pour le groupe
    // Confié à un chauffeur VTC : pas louable.
    if (vtc?.some((c) => c.vehicleId === v.id && (c.status === 'actif' || c.status === 'suspendu') && c.startDate <= end.slice(0, 10) && (!c.endDate || c.endDate >= start.slice(0, 10)))) continue;
    const busy =
      reservations.some((r) => r.vehicleId === v.id && isActive(r) && overlaps(start, end, r.start, r.end)) ||
      maintenances.some((m) => m.vehicleId === v.id && overlaps(start, end, m.start, m.end)) ||
      // Affecté à une excursion ou une navette sur la période.
      !!departures?.some((d) => d.vehicleId === v.id && (d.status === 'ouverte' || d.status === 'confirmee') && overlaps(start, end, d.start, d.end));
    if (!busy) out[v.category] += 1;
  }
  return out;
}

/** Contrôles de la demande ; renvoie le message d'erreur ou null. Mêmes règles côté base. */
export function validateBookingRequest(r: BookingRequestInput, now: Date): string | null {
  const s = Date.parse(r.start);
  const e = Date.parse(r.end);
  if (!r.category) return 'Choisissez un type de véhicule.';
  if (!Number.isFinite(s) || !Number.isFinite(e)) return 'Indiquez les dates de départ et de retour.';
  if (s < now.getTime() - 3600000) return 'La date de départ est déjà passée.';
  if (e <= s) return 'La date de retour doit être après la date de départ.';
  if (e - s > 180 * 86400000) return 'Pour plus de 6 mois, contactez directement l’agence.';
  if (r.quantity != null && !(Number.isInteger(r.quantity) && r.quantity >= 1 && r.quantity <= 20)) return 'Nombre de véhicules : de 1 à 20. Au-delà, contactez directement l’agence.';
  const name = r.name.trim();
  if (name.length < 2 || name.length > 120) return 'Indiquez votre nom.';
  const digits = r.phone.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return 'Indiquez un numéro de téléphone valide.';
  if (r.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r.email.trim())) return 'Adresse email invalide.';
  if ((r.message ?? '').length > 1000) return 'Message trop long (1 000 caractères maximum).';
  if (r.companyName != null) {
    const c = r.companyName.trim();
    if (c.length < 2 || c.length > 160) return 'Indiquez le nom de l’entreprise.';
  }
  if ((r.companyTaxId ?? '').length > 40) return 'Identifiant fiscal trop long.';
  if (r.passengers != null && !(Number.isInteger(r.passengers) && r.passengers >= 1 && r.passengers <= 99)) return 'Nombre de passagers invalide.';
  return validateFlight(r, r.start);
}

/** Retrouve un client existant par téléphone (9 derniers chiffres) ou par email. */
export function matchClient(clients: Client[], phone: string, email: string | null): Client | undefined {
  const tail = phone.replace(/\D/g, '').slice(-9);
  return (
    (tail.length >= 8
      ? clients.find((c) => [c.phone, c.contactPhone].some((p) => p && p.replace(/\D/g, '').slice(-9) === tail))
      : undefined) ??
    (email
      ? clients.find((c) => [c.email, c.contactEmail].some((m) => m && m.toLowerCase() === email.trim().toLowerCase()))
      : undefined)
  );
}

/**
 * Règles de numérotation par pays (recommandation UIT-T E.164 et plans nationaux publiés à l'UIT) :
 * `nsn` = longueur(s) du numéro national significatif, celui qui suit l'indicatif ;
 * `trunk` = le 0 initial composé dans le pays disparaît à l'international (Maroc, Gabon).
 * Côte d'Ivoire (ARTCI, 31 janvier 2021), Bénin (ARCEP Bénin, 30 novembre 2024) et Congo : le 0 initial
 * fait partie du numéro et se garde après l'indicatif (+225 07…, +229 01…, +242 06…).
 * Gabon (ARCEP Gabon, 6 avril 2024) : 9 chiffres composés dans le pays, dont un 0 qui disparaît à l'international.
 */
export const PHONE_RULES: Record<string, { cc: string; nsn: number[]; trunk?: boolean; example: string }> = {
  SN: { cc: '221', nsn: [9], example: '77 123 45 67' },
  CI: { cc: '225', nsn: [10], example: '07 01 02 03 04' },
  GN: { cc: '224', nsn: [9], example: '621 12 34 56' },
  MR: { cc: '222', nsn: [8], example: '22 12 34 56' },
  ML: { cc: '223', nsn: [8], example: '76 12 34 56' },
  BF: { cc: '226', nsn: [8], example: '70 12 34 56' },
  BJ: { cc: '229', nsn: [10], example: '01 97 12 34 56' },
  TG: { cc: '228', nsn: [8], example: '90 12 34 56' },
  NE: { cc: '227', nsn: [8], example: '96 12 34 56' },
  CM: { cc: '237', nsn: [9], example: '6 71 23 45 67' },
  GA: { cc: '241', nsn: [8], trunk: true, example: '074 12 34 56' },
  CG: { cc: '242', nsn: [9], example: '06 123 4567' },
  GW: { cc: '245', nsn: [9], example: '955 01 23 45' },
  TD: { cc: '235', nsn: [8], example: '66 12 34 56' },
  CF: { cc: '236', nsn: [8], example: '70 12 34 56' },
  GQ: { cc: '240', nsn: [9], example: '222 12 34 56' },
  MA: { cc: '212', nsn: [9], trunk: true, example: '06 12 34 56 78' },
};

/** Indicatif d'un pays (sans +), dérivé des règles. */
export const COUNTRY_CALLING_CODE: Record<string, string> = Object.fromEntries(Object.entries(PHONE_RULES).map(([k, r]) => [k, r.cc]));

/**
 * Numéro au format international, chiffres seuls sans « + » (ex. 221771234567).
 * « + » ou « 00 » en tête : déjà international. Sinon on ajoute l'indicatif du pays, sauf si le numéro
 * le contient déjà avec la bonne longueur. Pays inconnu : le numéro est rendu tel quel.
 */
export function internationalDigits(phone: string, country: string): string {
  const raw = phone.trim();
  let d = raw.replace(/\D/g, '');
  if (raw.startsWith('+')) return d;
  if (d.startsWith('00')) return d.slice(2);
  const rule = PHONE_RULES[country];
  if (!rule) return d;
  if (rule.trunk && d.startsWith('0') && rule.nsn.includes(d.length - 1)) d = d.slice(1);
  if (rule.nsn.includes(d.length)) return rule.cc + d;
  // Bénin : ancien numéro à 8 chiffres, le préfixe 01 a été ajouté devant chaque numéro.
  if (country === 'BJ' && d.length === 8) return rule.cc + '01' + d;
  if (d.startsWith(rule.cc)) {
    const rest = d.slice(rule.cc.length);
    if (rule.nsn.includes(rest.length)) return d;
    if (rule.trunk && rest.startsWith('0') && rule.nsn.includes(rest.length - 1)) return rule.cc + rest.slice(1);
  }
  return rule.cc + d;
}

/** Le numéro a-t-il la bonne longueur pour ce pays (une fois l'indicatif retiré) ? Pays inconnu : 8 chiffres au moins. */
export function phoneLooksComplete(phone: string, country: string): boolean {
  const rule = PHONE_RULES[country];
  const d = internationalDigits(phone, country);
  if (!rule) return d.length >= 8;
  return d.startsWith(rule.cc) && rule.nsn.includes(d.length - rule.cc.length);
}

/** Lien WhatsApp avec un message prérempli. `country` : pays de l'entreprise (code ISO, ex. « SN »), obligatoire. */
export function whatsappLink(phone: string, text: string, country: string): string {
  return `https://wa.me/${internationalDigits(phone, country)}?text=${encodeURIComponent(text)}`;
}

