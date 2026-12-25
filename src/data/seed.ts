import type { DepositDeclaration, ReservationPortal } from '../domain/portal';
import type { DriverAbsence } from '../domain/drivers';
import { billingSettings, buildInvoice, nextInvoiceNumber, type Invoice } from '../domain/billing';
import type { Client, Driver, MaintenancePlan, VtcContract, VtcPayment, Expense, Incident, Package, Maintenance, Payment, Rate, Reservation, Tables, Vehicle, Season, VtcAdjustment, FuelCard } from '../domain/types';

// Données d'exemple, recalées sur la date du jour pour que la démo soit toujours parlante.

type Db = { [K in keyof Tables]: Tables[K][] };

function at(base: Date, dayOffset: number, hour: number): string {
  const d = new Date(base);
  d.setDate(d.getDate() + dayOffset);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
}

function day(base: Date, dayOffset: number): string {
  const d = new Date(base);
  d.setDate(d.getDate() + dayOffset);
  return d.toISOString().slice(0, 10);
}

export function seed(now = new Date()): Db {
  const rates: Rate[] = [
    { id: 'rt-cit', category: 'Citadine', daily: 25000, weekly: 22000, monthly: 18000, driverDaily: 10000, kmPerDay: 250, extraKm: 100, caution: 150000 },
    { id: 'rt-ber', category: 'Berline', daily: 35000, weekly: 31000, monthly: 25000, driverDaily: 12000, kmPerDay: 250, extraKm: 120, caution: 200000 },
    { id: 'rt-suv', category: 'SUV', daily: 45000, weekly: 40000, monthly: 32000, driverDaily: 15000, kmPerDay: 250, extraKm: 150, caution: 300000 },
    { id: 'rt-4x4', category: '4x4', daily: 60000, weekly: 54000, monthly: 45000, driverDaily: 15000, kmPerDay: 250, extraKm: 200, caution: 400000 },
    { id: 'rt-mini', category: 'Minibus', daily: 75000, weekly: 68000, monthly: 55000, driverDaily: 20000, kmPerDay: 300, extraKm: 200, caution: 400000, halfDay: 50000 },
    { id: 'rt-bus', category: 'Bus', daily: 180000, weekly: 165000, monthly: 140000, driverDaily: 25000, kmPerDay: 350, extraKm: 400, caution: 0, halfDay: 120000 },
  ];

  const v = (id: string, plate: string, brand: string, model: string, category: string, mileage: number, extra: Partial<Vehicle> = {}): Vehicle => ({
    id, plate, brand, model, category, mileage, year: 2022, fuel: 'diesel', outOfService: false,
    insuranceExpiry: day(now, 200), inspectionExpiry: day(now, 150), vignetteExpiry: day(now, 300), createdAt: at(now, -75, 9), ...extra,
  });
  const vehicles: Vehicle[] = [
    v('v-hilux', 'DK-2210-AB', 'Toyota', 'Hilux', '4x4', 61200, { seats: 5, luggage: 4, vin: 'MR0FB3CD300712245', tankLiters: 80 }),
    v('v-tucson', 'DK-4521-BC', 'Hyundai', 'Tucson', 'SUV', 44210, { seats: 5, luggage: 3 }),
    v('v-prado', 'DK-7788-AF', 'Toyota', 'Prado', '4x4', 52800, { insuranceExpiry: day(now, 7), seats: 7, luggage: 4 }),
    v('v-dzire', 'DK-3305-BD', 'Suzuki', 'Dzire', 'Berline', 23900, { fuel: 'essence', seats: 5, luggage: 2 }),
    v('v-hiace', 'DK-9012-AE', 'Toyota', 'Hiace', 'Minibus', 88100, { seats: 15, luggage: 12, driverRequired: true, tankLiters: 70 }),
    v('v-lc', 'DK-6610-AA', 'Toyota', 'Land Cruiser', '4x4', 97400, { inspectionExpiry: day(now, -3), seats: 7, luggage: 5 }),
    v('v-picanto', 'DK-1188-BE', 'Kia', 'Picanto', 'Citadine', 15300, { fuel: 'essence', seats: 4, luggage: 1, tankLiters: 35 }),
    v('v-celerio', 'DK-7301-BF', 'Suzuki', 'Celerio', 'Citadine', 64200, { fuel: 'essence', seats: 4, luggage: 1, year: 2024, ownerId: 'o-1', transportLicense: 'LT-DK-2291', transportLicenseExpiry: day(now, 12) }),
    v('v-yaris', 'DK-8820-BG', 'Toyota', 'Yaris', 'Berline', 41800, { fuel: 'essence', seats: 5, luggage: 2, year: 2023, createdAt: at(now, -130, 9) }),
    v('v-coaster', 'DK-5050-AG', 'Toyota', 'Coaster', 'Bus', 132500, { seats: 30, luggage: 25, driverRequired: true, year: 2019 }),
  ];

  const c = (id: string, name: string, phone: string, extra: Partial<Client> = {}): Client => ({
    id, name, phone, kind: 'particulier', email: null, idNumber: null, licenseExpiry: day(now, 900), score: 'fiable', ...extra,
  });
  const clients: Client[] = [
    c('c-baobab', 'Baobab Logistique', '+221 33 800 00 01', { kind: 'entreprise', licenseExpiry: null, email: 'compta@baobab-logistique.sn', address: 'Zone industrielle, km 4,5 Bd du Centenaire', city: 'Dakar', taxId: '005871234 2G3', tradeRegister: 'SN-DKR-2016-B-11234', contactName: 'Moussa Sarr', contactRole: 'Responsable logistique', contactPhone: '+221 77 640 12 12', contactEmail: 'm.sarr@baobab-logistique.sn' }),
    c('c-diop', 'Aïssatou Diop', '+221 77 000 00 02', {
      idType: 'cni', idNumber: '1 754 1992 01234', idExpiry: day(now, 1400), birthDate: '1992-04-17', licenseNumber: 'SN-DK-2014-08812', licenseCategory: 'B',
      documents: { idFront: demoDoc('CNI recto'), idBack: demoDoc('CNI verso'), license: demoDoc('Permis'), selfie: demoDoc('Photo') },
      verifiedAt: at(now, -40, 10), verifiedBy: 'agent@exemple.com', refName: 'Ibrahima Diop', refPhone: '+221 77 455 10 10', refRelation: 'Frère',
    }),
    c('c-teranga', 'Mission Teranga Tours', '+221 33 800 00 03', { kind: 'entreprise', licenseExpiry: null, address: 'Avenue Cheikh Anta Diop', city: 'Dakar', taxId: '006120987 2V2', tradeRegister: 'SN-DKR-2019-B-04521', contactName: 'Fatou Diallo', contactRole: 'Directrice des opérations', contactPhone: '+221 78 110 45 45' }),
    c('c-ndiaye', 'Moussa Ndiaye', '+221 76 000 00 04'),
    c('c-fall', 'Ousmane Fall', '+221 78 000 00 05', { score: 'surveiller', scoreReason: 'Deux retours en retard et une rayure non signalée', idType: 'cni', idNumber: '1 761 1988 04411', licenseNumber: 'SN-TH-2010-02231', licenseExpiry: day(now, -12) }),
    c('c-lamantin', 'Hôtel Lamantin Saly', '+221 33 957 07 77', { kind: 'entreprise', licenseExpiry: null, address: 'Saly Portudal', city: 'Mbour', contactName: 'Réception', contactPhone: '+221 33 957 07 77', dueDays: 30 }),
    c('c-martin', 'Claire Martin', '+33 6 12 34 56 78', { licenseExpiry: null }),
    c('c-weber', 'Jonas Weber', '+49 151 2345 6789', { licenseExpiry: null }),
    c('c-sante', 'ONG Santé Plus', '+221 33 800 00 06', { dealDiscount: 10, dealRates: { Minibus: 85000 }, dealTerms: 'Contrat cadre 2026 : minibus à 85 000 FCFA/jour, 10 % sur les autres catégories, facturation mensuelle à 30 jours.', dealUntil: day(now, 220), kind: 'entreprise', licenseExpiry: null, address: 'Sacré-Cœur 3, villa 9012', city: 'Dakar', contactName: 'Dr Aminata Kane', contactRole: 'Coordinatrice', contactPhone: '+221 76 300 88 21' }),
  ];

  const year = now.getFullYear();
  let n = 0;
  const r = (vehicleId: string, clientId: string, s: [number, number], e: [number, number], status: Reservation['status'], dailyRate: number, caution: number): Reservation => {
    const start = at(now, s[0], s[1]);
    const end = at(now, e[0], e[1]);
    const days = Math.max(1, Math.ceil((Date.parse(end) - Date.parse(start)) / 86400000));
    n += 1;
    return {
      id: `r-${n}`, number: `CT-${year}-${String(400 + n).padStart(4, '0')}`, vehicleId, clientId, start, end,
      withDriver: false, status, dailyRate, total: days * dailyRate, caution, fees: 0, mileageOut: status === 'en_cours' ? (vehicles.find((x) => x.id === vehicleId)?.mileage ?? null) : null, mileageIn: null, notes: null, createdAt: at(now, s[0] - 2, 9),
    };
  };
  const reservations: Reservation[] = [
    r('v-hilux', 'c-baobab', [-6, 9], [-1, 18], 'en_cours', 60000, 400000),
    r('v-tucson', 'c-diop', [-3, 12], [0, 12], 'en_cours', 45000, 300000),
    r('v-prado', 'c-teranga', [-4, 8], [0, 17], 'en_cours', 60000, 400000),
    r('v-dzire', 'c-ndiaye', [-2, 10], [2, 10], 'en_cours', 35000, 200000),
    { ...r('v-hiace', 'c-baobab', [-1, 8], [3, 8], 'en_cours', 95000, 400000), withDriver: true, driverId: 'd-1', passengers: 12, itinerary: 'Dakar, Lac Rose, Saly', fuelIncluded: false },
    r('v-tucson', 'c-fall', [4, 9], [7, 18], 'reservee', 45000, 300000),
    { ...r('v-hiace', 'c-sante', [5, 8], [9, 18], 'reservee', 95000, 400000), withDriver: true, driverId: 'd-2', passengers: 14, itinerary: 'Dakar, Kaolack, Tambacounda', missionFees: 60000 },
    r('v-lc', 'c-diop', [3, 9], [6, 18], 'reservee', 60000, 400000),
    r('v-picanto', 'c-ndiaye', [1, 9], [2, 18], 'reservee', 25000, 150000),
    // Transfert aéroport : accueil du client à l'arrivée de son vol, demain.
    {
      ...r('v-prado', 'c-teranga', [1, 14], [1, 17], 'reservee', 30000, 0), withDriver: true, driverId: 'd-2', passengers: 3, formula: 'forfait' as const,
      packageLabel: 'Transfert aéroport AIBD ↔ Dakar', itinerary: 'AIBD → Hôtel Radisson, Dakar', transferKind: 'arrivee' as const, flightNumber: 'AF718', flightAt: at(now, 1, 14),
    },
    // Dossier de groupe : deux véhicules avec chauffeur pour le même circuit d'une agence.
    { ...r('v-prado', 'c-teranga', [12, 8], [15, 18], 'reservee', 60000, 400000), withDriver: true, driverId: 'd-1', passengers: 4, itinerary: 'Dakar, Lompoul, Saint-Louis', groupId: 'g-1' },
    { ...r('v-hilux', 'c-teranga', [12, 8], [15, 18], 'reservee', 60000, 400000), withDriver: true, driverId: 'd-2', passengers: 3, itinerary: 'Dakar, Lompoul, Saint-Louis', groupId: 'g-1' },
  ];

  for (const x of reservations) x.total += x.missionFees ?? 0; // frais de mission inclus dans le total

  const p = (reservationId: string, kind: Payment['kind'], amount: number, method: Payment['method'], status: Payment['status'] = 'paye'): Payment => ({
    id: `p-${reservationId}-${kind}`, reservationId, kind, amount, method, status,
    paidAt: status === 'paye' ? at(now, -3, 11) : null, createdAt: at(now, -3, 11),
  });
  const payments: Payment[] = [];
  for (const res of reservations) {
    // r-6 et r-9 : acompte pas encore reçu (r-9 : déclaré par le client depuis son espace).
    if (res.id === 'r-6' || res.id === 'r-9') continue;
    payments.push(p(res.id, 'acompte', Math.round(res.total / 2), res.id === 'r-1' ? 'virement' : 'wave'));
    if (res.status === 'en_cours') payments.push(p(res.id, 'caution', res.caution, 'orange_money'));
  }
  payments.push(p('r-2', 'solde', reservations[1].total - Math.round(reservations[1].total / 2), 'wave', 'en_attente'));

  const maintenances: Maintenance[] = [
    { id: 'm-1', vehicleId: 'v-lc', label: 'Freins · garage', start: at(now, -4, 8), end: at(now, -1, 18), cost: 185000 },
    { id: 'm-2', vehicleId: 'v-tucson', label: 'Vidange', start: at(now, 1, 8), end: at(now, 1, 18), cost: 45000 },
  ];

  return { rates, vehicles, clients, reservations, payments, maintenances, expenses: seedExpenses(now), invoices: seedInvoices({ rates, vehicles, clients, reservations }, now), inspections: [], incidents: seedIncidents(now), drivers: seedDrivers(now), packages: seedPackages(now), reservation_changes: [], maintenance_plans: seedPlans(now), ...seedVtc(now), seasons: seedSeasons(now), quotes: [], ...seedPortals(reservations, now), driver_absences: seedAbsences(now), fuel_cards: seedFuelCards(), ...seedDepartures(now), org_units: [{ id: 'u-dg', name: 'Direction générale', managerUserId: null }, { id: 'u-terrain', name: 'Opérations terrain', managerUserId: null }], vehicle_requests: [], vehicle_trips: [], vehicle_owners: [{ id: 'o-1', name: 'Mamadou Ba', phone: '+221 77 500 60 70', email: null, commissionKind: 'pourcentage', commissionRate: 15, payoutMethod: 'Wave 77 500 60 70', notes: 'Mandat de gestion signé en octobre.', createdAt: at(now, -70, 9) }], owner_payouts: [{ id: 'op-1', ownerId: 'o-1', paidOn: day(now, -25), amount: 250000, method: 'wave', reference: 'WV-OP-1', periodLabel: 'mois précédent', note: null, createdAt: at(now, -25, 18) }], fines: [], reservation_groups: [{ id: 'g-1', number: `DO-${year}-0001`, clientId: 'c-teranga', label: 'Circuit Lompoul et Saint-Louis', notes: null, createdAt: at(now, -2, 10) }] };
}

/** Factures des réservations d'exemple, numérotées dans l'ordre de création. */
export function seedInvoices(db: { rates: Rate[]; vehicles: Vehicle[]; clients: Client[]; reservations: Reservation[] }, now = new Date()): Invoice[] {
  const s = billingSettings('Dakar Location Express', null);
  const out: Invoice[] = [];
  for (const r of [...db.reservations].sort((a, b) => a.start.localeCompare(b.start))) {
    const c = db.clients.find((x) => x.id === r.clientId);
    if (!c) continue;
    const v = db.vehicles.find((x) => x.id === r.vehicleId);
    const issueAt = new Date(Math.min(Date.parse(r.start) - 2 * 86400000, now.getTime()));
    const inv = buildInvoice(r, c, v, db.rates.find((x) => x.category === v?.category), s, issueAt);
    out.push({ ...inv, id: `inv-${r.id}`, number: nextInvoiceNumber(out.map((i) => i.number), 'FA', issueAt.getFullYear()) });
  }
  return out;
}

/** Quelques dépenses sur les trois derniers mois, pour des rapports parlants. */
export function seedExpenses(now = new Date()): Expense[] {
  const e = (id: string, vehicleId: string, d: number, kind: Expense['kind'], amount: number, label: string | null, mileage: number | null = null, liters: number | null = null, fuelCardId: string | null = null): Expense => ({
    id, vehicleId, date: day(now, d), kind, amount, label, mileage, reservationId: null,
    ...(kind === 'carburant' ? { liters, fullTank: true, payment: fuelCardId ? 'carte_carburant' as const : 'especes' as const, fuelCardId } : {}),
  });
  return [
    e('e-1', 'v-hilux', -5, 'carburant', 52000, 'Plein gasoil, Total Ngor', 61050, 68.4, 'fc-1'),
    e('e-2', 'v-hiace', -2, 'carburant', 68000, 'Plein gasoil', 88020, 89.5, 'fc-2'),
    // Historique du Hilux : consommation habituelle autour de 11 L/100, puis un écart à vérifier.
    e('e-11', 'v-hilux', -26, 'carburant', 50000, 'Plein gasoil', 59100, 65.8, 'fc-1'),
    e('e-12', 'v-hilux', -21, 'carburant', 43000, 'Plein gasoil', 59600, 56.6, 'fc-1'),
    e('e-13', 'v-hilux', -16, 'carburant', 41000, 'Plein gasoil', 60080, 53.9, 'fc-1'),
    e('e-14', 'v-hilux', -11, 'carburant', 42000, 'Plein gasoil', 60570, 55.3, 'fc-1'),
    e('e-15', 'v-hiace', -12, 'carburant', 66000, 'Plein gasoil', 87250, 86.8, 'fc-2'),
    e('e-3', 'v-prado', -9, 'pneus', 340000, '4 pneus Bridgestone', 52400),
    e('e-4', 'v-dzire', -12, 'lavage', 5000, null),
    e('e-5', 'v-lc', -20, 'reparation', 95000, 'Alternateur', 97100),
    e('e-6', 'v-tucson', -15, 'amende', 15000, 'Stationnement Plateau'),
    e('e-7', 'v-hilux', -33, 'pieces', 48000, 'Plaquettes avant'),
    e('e-8', 'v-picanto', -40, 'carburant', 25000, 'Plein super', 15100, 28.1),
    e('e-9', 'v-hiace', -45, 'peage', 7000, 'Autoroute Dakar-AIBD aller-retour'),
    e('e-10', 'v-prado', -60, 'taxes', 60000, 'Vignette'),
  ];
}

export function seedFuelCards(): FuelCard[] {
  return [
    { id: 'fc-1', provider: 'TotalEnergies', label: 'Hilux', last4: '4821', vehicleId: 'v-hilux', driverId: null, monthlyLimit: 250000, active: true, createdAt: '2026-01-05T09:00:00Z' },
    { id: 'fc-2', provider: 'TotalEnergies', label: 'Hiace navettes', last4: '7390', vehicleId: 'v-hiace', driverId: null, monthlyLimit: 300000, active: true, createdAt: '2026-01-05T09:00:00Z' },
  ];
}

/** Image d'exemple pour les pièces des clients en démo. */
function demoDoc(label: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" rx="24" fill="#d9cdb7"/><rect x="32" y="32" width="150" height="190" rx="12" fill="#1f1a14" opacity=".25"/><rect x="210" y="60" width="360" height="22" rx="6" fill="#1f1a14" opacity=".3"/><rect x="210" y="110" width="280" height="22" rx="6" fill="#1f1a14" opacity=".2"/><rect x="210" y="160" width="320" height="22" rx="6" fill="#1f1a14" opacity=".2"/><text x="32" y="340" font-family="sans-serif" font-size="40" font-weight="700" fill="#1f1a14">${label} · exemple</text></svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

export function seedIncidents(now = new Date()): Incident[] {
  const d = (n: number) => day(now, n);
  return [
    { id: 'inc-1', clientId: 'c-fall', reservationId: null, kind: 'retard', severity: 'mineur', occurredOn: d(-95), amount: 25000, note: 'Retour avec 5 heures de retard, sans prévenir.', createdBy: 'agent@exemple.com', createdAt: at(now, -95, 18) },
    { id: 'inc-2', clientId: 'c-fall', reservationId: null, kind: 'dommage', severity: 'mineur', occurredOn: d(-60), amount: 40000, note: 'Rayure portière arrière droite, non signalée au retour.', createdBy: 'agent@exemple.com', createdAt: at(now, -60, 17) },
  ];
}

export function seedDrivers(now = new Date()): Driver[] {
  const d = (id: string, name: string, phone: string, licenseCategory: string, licenseExpiry: string): Driver => ({
    id, name, phone, licenseNumber: `SN-${id.toUpperCase()}-2012`, licenseCategory, licenseExpiry, active: true, notes: null, createdAt: now.toISOString(),
  });
  const pape = { idNumber: '1 754 1990 01234', address: 'Parcelles Assainies, unité 14, Dakar', emergencyName: 'Fatou Diallo', emergencyPhone: '+221 77 300 11 22', guarantorName: 'Oumar Diallo', guarantorPhone: '+221 76 444 55 66', guarantorId: '1 620 1975 00456', guarantorRelation: 'oncle' };
  return [d('d-4', 'Modou Faye', '+221 77 655 12 90', 'B', day(now, 700)), { ...d('d-5', 'Pape Diallo', '+221 78 120 45 67', 'B', day(now, 1100)), ...pape }, d('d-1', 'Mamadou Sarr', '+221 77 410 22 10', 'B, D', day(now, 600)), d('d-2', 'Ibrahima Ba', '+221 76 520 33 41', 'B, C, D', day(now, 25)), d('d-3', 'Cheikh Ndour', '+221 78 230 44 05', 'B', day(now, 900))];
}

export function seedPackages(now = new Date()): Package[] {
  const k = (id: string, label: string, category: string, price: number, hours: number): Package => ({ id, label, category, price, hours, active: true, createdAt: now.toISOString() });
  return [
    k('k-1', 'Transfert aéroport AIBD ↔ Dakar', 'Berline', 30000, 3),
    k('k-2', 'Transfert aéroport AIBD ↔ Dakar', 'Minibus', 60000, 3),
    k('k-3', 'Transfert AIBD ↔ Saly', 'Minibus', 75000, 4),
    k('k-4', 'Excursion journée Lac Rose', '4x4', 90000, 9),
    k('k-5', 'Excursion journée Lac Rose', 'Bus', 250000, 9),
  ];
}

export function seedPlans(now = new Date()): MaintenancePlan[] {
  const p = (id: string, vehicleId: string, label: string, everyKm: number | null, everyMonths: number | null, lastKm: number | null, lastDays: number): MaintenancePlan => ({
    id, vehicleId, label, everyKm, everyMonths, lastKm, lastDate: day(now, lastDays), active: true, createdAt: at(now, -400, 9),
  });
  return [
    p('pl-1', 'v-hiace', 'Vidange moteur et filtre', 10000, 6, 78600, -150), // dépassé
    p('pl-2', 'v-hilux', 'Vidange moteur et filtre', 10000, 6, 51700, -100), // bientôt (500 km)
    p('pl-3', 'v-coaster', 'Révision complète', 30000, 12, 110000, -200),
    p('pl-4', 'v-tucson', 'Climatisation', null, 12, null, -355), // dans 10 jours
    p('pl-5', 'v-hilux', 'Pneus', 50000, 60, 12500, -900), // dépassé : pneus à changer
  ];
}

/** Deux contrats VTC : un versement simple irrégulier, une location-vente régulière. */
export function seedVtc(now = new Date()): { vtc_contracts: VtcContract[]; vtc_payments: VtcPayment[]; vtc_adjustments: VtcAdjustment[] } {
  const contracts: VtcContract[] = [
    {
      id: 'vtc-1', number: 'VTC-2026-0001', vehicleId: 'v-celerio', driverId: 'd-4', formula: 'versement', platform: 'Yango',
      dailyAmount: 15000, restDays: [0], startDate: day(now, -60), endDate: null, caution: 100000, totalPrice: null,
      charges: { vidange: 'proprietaire', pneus: 'proprietaire', reparation: 'proprietaire', assurance: 'proprietaire', carburant: 'chauffeur', amende: 'chauffeur', degats: 'chauffeur', lavage: 'chauffeur' },
      status: 'actif', notes: null, createdAt: at(now, -60, 9), lateFee: 1000, graceDays: 2, shift: 'jour',
    },
    {
      id: 'vtc-2', number: 'VTC-2026-0002', vehicleId: 'v-yaris', driverId: 'd-5', formula: 'location_vente', platform: 'Heetch',
      dailyAmount: 18000, restDays: [0], startDate: day(now, -120), endDate: null, caution: 200000, totalPrice: 5400000,
      charges: { vidange: 'chauffeur', pneus: 'chauffeur', reparation: 'proprietaire', assurance: 'proprietaire', carburant: 'chauffeur', amende: 'chauffeur', degats: 'chauffeur', lavage: 'chauffeur' },
      status: 'actif', notes: 'Propriété transférée à la fin du paiement, carte grise au nom du chauffeur.', createdAt: at(now, -120, 9),
    },
  ];
  const payments: VtcPayment[] = [];
  let n = 0;
  for (const c of contracts) {
    const start = Date.parse(c.startDate + 'T00:00:00Z');
    for (let t = start; t < Date.parse(day(now, 0) + 'T00:00:00Z'); t += 86400000) {
      const d = new Date(t);
      if (c.restDays.includes(d.getUTCDay())) continue;
      const k = Math.round((t - start) / 86400000);
      // Le premier chauffeur saute un jour de temps en temps, surtout ces deux dernières semaines.
      if (c.id === 'vtc-1' && (k % 11 === 5 || k > 46 && k % 3 === 0)) continue;
      payments.push({
        id: `vp-${++n}`, contractId: c.id, paidOn: d.toISOString().slice(0, 10), amount: c.dailyAmount,
        method: k % 4 === 0 ? 'especes' : 'wave', reference: k % 4 === 0 ? null : `WV${100000 + n}`, note: null, createdBy: 'awa.agent@exemple.com', createdAt: d.toISOString(),
        collectedBy: k % 4 === 0 ? (k % 8 === 0 ? 'Ibou (collecteur)' : 'awa.agent@exemple.com') : 'awa.agent@exemple.com',
        // Les espèces anciennes ont été remises ; celles de la dernière semaine sont encore dans la caisse des encaisseurs.
        handedAt: k % 4 === 0 && t < Date.parse(day(now, -7) + 'T00:00:00Z') ? d.toISOString() : null,
      });
    }
  }
  const adjustments: VtcAdjustment[] = [
    { id: 'va-1', contractId: 'vtc-1', kind: 'jour_offert', day: day(now, -20), amount: 0, note: 'Véhicule au garage', createdBy: 'direction@exemple.com', createdAt: at(now, -20, 18) },
    { id: 'va-2', contractId: 'vtc-1', kind: 'jour_offert', day: day(now, -19), amount: 0, note: 'Véhicule au garage', createdBy: 'direction@exemple.com', createdAt: at(now, -20, 18) },
    { id: 'va-3', contractId: 'vtc-2', kind: 'avance', day: day(now, -30), amount: 25000, note: 'Avance pour la visite technique', createdBy: 'direction@exemple.com', createdAt: at(now, -30, 10) },
  ];
  return { vtc_contracts: contracts, vtc_payments: payments, vtc_adjustments: adjustments };
}

export function seedSeasons(now = new Date()): Season[] {
  const y = now.getFullYear();
  const s = (id: string, label: string, startDate: string, endDate: string, percent: number): Season => ({ id, label, startDate, endDate, recurring: true, percent, active: true, createdAt: now.toISOString() });
  return [
    s('se-1', 'Haute saison', `${y}-11-15`, `${y + 1}-04-15`, 15),
    s('se-2', 'Fêtes de fin d’année', `${y}-12-20`, `${y + 1}-01-05`, 25),
    s('se-3', 'Basse saison', `${y}-07-01`, `${y}-09-30`, -10),
  ];
}

/** Espace client : un lien déjà envoyé et un acompte Wave déclaré, à vérifier. */
export function seedPortals(reservations: Reservation[], now = new Date()): { reservation_portals: ReservationPortal[]; deposit_declarations: DepositDeclaration[] } {
  const r9 = reservations.find((r) => r.id === 'r-9');
  if (!r9) return { reservation_portals: [], deposit_declarations: [] };
  const ago = (h: number) => new Date(now.getTime() - h * 3600000).toISOString();
  return {
    reservation_portals: [{ id: 'pt-1', reservationId: 'r-9', token: 'd'.repeat(64), createdAt: ago(20), createdBy: 'awa.agent@exemple.com', openedAt: ago(18), submittedAt: null, signerName: null, signature: null, signedAt: null }],
    deposit_declarations: [{ id: 'dd-1', reservationId: 'r-9', amount: Math.round(r9.total / 2), method: 'wave', reference: 'T_8F2KQ7WX', declaredAt: ago(2), status: 'declare' }],
  };
}

/** Un chauffeur en congé la semaine prochaine. */
export function seedAbsences(now = new Date()): DriverAbsence[] {
  const d = (n: number) => {
    const x = new Date(now.getFullYear(), now.getMonth(), now.getDate() + n);
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  };
  return [{ id: 'da-1', driverId: 'd-3', kind: 'conge', startDate: d(10), endDate: d(14), note: 'Congé annuel', createdAt: now.toISOString() }];
}

/** Sorties d'exemple : une excursion au Lac Rose dans 4 jours, une navette AIBD demain à affecter. */
export function seedDepartures(now = new Date()) {
  const ex = { id: 'so-1', number: `SO-${now.getFullYear()}-0001`, kind: 'excursion' as const, label: 'Excursion Lac Rose', destination: 'Lac Rose, village peul, dunes', meetingPoint: null,
    start: at(now, 4, 8), end: at(now, 4, 17), vehicleId: 'v-hiace', driverId: 'd-1', capacity: 14, minPax: 6, pricing: 'adulte_enfant' as const, priceAdult: 25000, priceChild: 15000,
    status: 'confirmee' as const, notes: 'Déjeuner inclus au campement.', createdAt: at(now, -3, 10), online: true, fixedCost: 95000, perPaxCost: 6000 };
  const sh = { id: 'so-2', number: `SO-${now.getFullYear()}-0002`, kind: 'navette_arrivee' as const, label: 'Navette AIBD → Saly', destination: 'Saly', meetingPoint: 'AIBD, sortie des arrivées',
    start: at(now, 1, 15), end: at(now, 1, 17), vehicleId: null, driverId: null, capacity: 14, minPax: null, pricing: 'place' as const, priceAdult: 15000, priceChild: null,
    status: 'ouverte' as const, notes: null, createdAt: at(now, -2, 9) };
  const b = (id: string, departureId: string, clientId: string, name: string, phone: string, hotel: string | null, room: string | null, adults: number, children: number, listTotal: number, extra: Partial<import('../domain/departures').DepartureBooking> = {}) => ({
    id, departureId, clientId, name, phone, hotel, room, adults, children, listTotal, total: listTotal, payer: 'passager' as const, hotelClientId: null,
    flightNumber: null, flightAt: null, pickupAt: null, pickupOrder: null, status: 'confirmee' as const, notes: null, createdAt: at(now, -2, 11), ...extra });
  return {
    departures: [ex, sh],
    departure_bookings: [
      b('sb-1', 'so-1', 'c-martin', 'Claire Martin', '+33 6 12 34 56 78', 'Hôtel Lamantin Saly', '214', 2, 1, 65000, { pickupOrder: 1 }),
      b('sb-2', 'so-1', 'c-weber', 'Jonas Weber', '+49 151 2345 6789', 'Hôtel Lamantin Saly', '108', 2, 0, 50000, { payer: 'hotel', hotelClientId: 'c-lamantin', pickupOrder: 1 }),
      b('sb-3', 'so-2', 'c-weber', 'Jonas Weber', '+49 151 2345 6789', 'Hôtel Lamantin Saly', null, 2, 0, 30000, { flightNumber: 'SN205', flightAt: at(now, 1, 14) }),
    ],
    departure_payments: [{ id: 'sp-1', bookingId: 'sb-1', invoiceId: null, kind: 'paiement' as const, amount: 30000, method: 'wave' as const, reference: 'T_LR2025', paidAt: at(now, -2, 12), createdAt: at(now, -2, 12) }],
  };
}
