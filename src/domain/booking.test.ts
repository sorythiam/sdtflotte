import { describe, expect, it } from 'vitest';
import { availableByCategory, internationalDigits, matchClient, phoneLooksComplete, slugify, SLUG_RE, validateBookingRequest, whatsappLink } from './booking';
import type { Client, Reservation, Vehicle } from './types';

const v = (id: string, category: string, extra: Partial<Vehicle> = {}): Vehicle => ({
  id, plate: id, brand: 'Toyota', model: 'X', year: 2022, category, fuel: 'diesel', mileage: 0, outOfService: false,
  insuranceExpiry: null, inspectionExpiry: null, vignetteExpiry: null, ...extra,
});
const NOW = new Date('2026-11-21T10:00:00Z');
const ok = { category: '4x4', start: '2026-11-25T09:00:00Z', end: '2026-11-28T09:00:00Z', withDriver: false, name: 'Awa Ndiaye', phone: '77 123 45 67', email: null, message: null };

describe('réservation en ligne', () => {
  it('fabrique une adresse de page propre', () => {
    expect(slugify('Sénégal Découverte Touristique')).toBe('senegal-decouverte-touristique');
    expect(slugify("  L'Auto & Cie  ")).toBe('l-auto-cie');
    expect(SLUG_RE.test('sdt')).toBe(true);
    expect(SLUG_RE.test('-sdt')).toBe(false);
  });

  it('compte les véhicules libres par catégorie', () => {
    const vehicles = [v('a', '4x4'), v('b', '4x4'), v('c', '4x4', { outOfService: true }), v('d', 'Berline')];
    const reservations = [
      { vehicleId: 'a', status: 'reservee', start: '2026-11-26T00:00:00Z', end: '2026-11-27T00:00:00Z' },
      { vehicleId: 'd', status: 'annulee', start: '2026-11-26T00:00:00Z', end: '2026-11-27T00:00:00Z' },
    ] as Reservation[];
    const maintenances = [{ id: 'm', vehicleId: 'b', label: 'Vidange', start: '2026-11-30T00:00:00Z', end: '2026-11-30T10:00:00Z', cost: 0 }];
    expect(availableByCategory(vehicles, reservations, maintenances, ok.start, ok.end)).toEqual({ '4x4': 1, Berline: 1 });
  });

  it('valide la demande', () => {
    expect(validateBookingRequest(ok, NOW)).toBeNull();
    expect(validateBookingRequest({ ...ok, start: '2026-11-20T09:00:00Z' }, NOW)).toMatch(/passée/);
    expect(validateBookingRequest({ ...ok, end: ok.start }, NOW)).toMatch(/après/);
    expect(validateBookingRequest({ ...ok, phone: '12' }, NOW)).toMatch(/téléphone/);
    expect(validateBookingRequest({ ...ok, email: 'pas-un-email' }, NOW)).toMatch(/email/);
    expect(validateBookingRequest({ ...ok, companyName: ' ' }, NOW)).toMatch(/entreprise/);
    expect(validateBookingRequest({ ...ok, companyName: 'Baobab Logistique', companyTaxId: '005871234' }, NOW)).toBeNull();
  });

  it('retrouve un client existant', () => {
    const clients = [{ id: 'c1', phone: '+221 77 123 45 67', email: null }, { id: 'c2', phone: '70 000 00 00', email: 'b@x.sn' }] as Client[];
    expect(matchClient(clients, '771234567', null)?.id).toBe('c1');
    expect(matchClient(clients, '76 999 99 99', 'B@x.sn')?.id).toBe('c2');
    expect(matchClient(clients, '76 999 99 99', null)).toBeUndefined();
  });

  it('prépare le lien WhatsApp', () => {
    expect(whatsappLink('77 123 45 67', 'Bonjour', 'SN')).toBe('https://wa.me/221771234567?text=Bonjour');
    expect(whatsappLink('+225 07 07 07 07 07', 'a b', 'SN')).toBe('https://wa.me/2250707070707?text=a%20b');
  });
});

describe('disponibilités et sorties', () => {
  it('ne propose pas un véhicule affecté à une excursion', async () => {
    const { availableByCategory } = await import('./booking');
    const v = [{ id: 'v-1', plate: 'A', brand: 'Toyota', model: 'Hiace', year: null, category: 'Minibus', fuel: 'diesel', mileage: 0, outOfService: false, insuranceExpiry: null, inspectionExpiry: null, vignetteExpiry: null, seats: 15 }] as never;
    const dep = [{ vehicleId: 'v-1', status: 'confirmee', start: '2026-12-20T08:00:00Z', end: '2026-12-20T17:00:00Z' }];
    expect(availableByCategory(v, [], [], '2026-12-20T10:00:00Z', '2026-12-21T10:00:00Z', null, [], dep)).toEqual({ Minibus: 0 });
    expect(availableByCategory(v, [], [], '2026-12-21T10:00:00Z', '2026-12-22T10:00:00Z', null, [], dep)).toEqual({ Minibus: 1 });
    expect(availableByCategory(v, [], [], '2026-12-20T10:00:00Z', '2026-12-21T10:00:00Z', null, [], [{ ...dep[0], status: 'annulee' }])).toEqual({ Minibus: 1 });
  });
});

describe('numéro international selon le pays', () => {
  const cases: [string, string, string][] = [
    // pays, saisie, attendu
    ['SN', '77 123 45 67', '221771234567'],
    ['SN', '221 77 123 45 67', '221771234567'],
    ['SN', '+221 77 123 45 67', '221771234567'],
    ['SN', '00221771234567', '221771234567'],
    ['BF', '70 12 34 56', '22670123456'],
    ['BF', '226 70 12 34 56', '22670123456'],
    ['BF', '+226 70 12 34 56', '22670123456'],
    ['BF', '0022670123456', '22670123456'],
    ['CI', '07 01 02 03 04', '2250701020304'],
    ['CI', '225 07 01 02 03 04', '2250701020304'],
    ['CI', '+225 07 01 02 03 04', '2250701020304'],
    ['CI', '002250701020304', '2250701020304'],
    ['BJ', '01 97 12 34 56', '2290197123456'],
    ['BJ', '229 01 97 12 34 56', '2290197123456'],
    ['BJ', '+229 01 97 12 34 56', '2290197123456'],
    ['BJ', '97 12 34 56', '2290197123456'],
    ['GN', '621 12 34 56', '224621123456'],
    ['GN', '+224 621 12 34 56', '224621123456'],
    ['GN', '00224621123456', '224621123456'],
    ['CM', '6 71 23 45 67', '237671234567'],
    ['CM', '237671234567', '237671234567'],
    ['CM', '+237 6 71 23 45 67', '237671234567'],
    ['GA', '074 12 34 56', '24174123456'],
    ['GA', '+241 74 12 34 56', '24174123456'],
    ['GA', '241 074 12 34 56', '24174123456'],
    ['MA', '06 12 34 56 78', '212612345678'],
    ['CG', '06 123 4567', '242061234567'],
  ];
  it.each(cases)('%s « %s » → %s', (country, input, out) => {
    expect(internationalDigits(input, country)).toBe(out);
  });
  it('un numéro burkinabè ne reçoit plus l’indicatif du Sénégal', () => {
    expect(whatsappLink('70 12 34 56', 'x', 'BF')).toBe('https://wa.me/22670123456?text=x');
  });
  it('repère un numéro incomplet', () => {
    expect(phoneLooksComplete('77 123 45 6', 'SN')).toBe(false);
    expect(phoneLooksComplete('77 123 45 67', 'SN')).toBe(true);
    expect(phoneLooksComplete('07 01 02 03', 'CI')).toBe(false);
    expect(phoneLooksComplete('+225 07 01 02 03 04', 'CI')).toBe(true);
  });
});
