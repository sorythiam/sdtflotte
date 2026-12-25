import { describe, expect, it } from 'vitest';
import { DemoStore } from '../data/demoStore';
import { assignVehicleRequest, createVehicleRequest, endTrip, nextRequestNumber, startTrip, vehicleBlocker, type FleetSnapshot } from '../data/fleetServices';
import type { SessionInfo } from '../data/store';
import { canCancel, canDecide, logbook, logbookCsv, requestBlocks, requestQueues, roleLabelFor, seatsFit, validateRequest, type VehicleRequest } from './fleetInterne';
import { findConflicts } from './rules';

const NOW = new Date('2026-12-21T10:00:00Z');
const req = (x: Partial<VehicleRequest>): VehicleRequest => ({
  id: 'q', number: 'DV-2026-0001', requesterId: 'u-awa', requesterName: 'Awa', unitId: 'u-projets', start: '2026-12-22T08:00:00Z', end: '2026-12-22T18:00:00Z',
  purpose: 'Visite chantier', destination: 'Thiès', passengers: 2, withDriver: false, status: 'en_attente', decidedBy: null, decidedAt: null,
  decisionNote: null, vehicleId: null, driverId: null, vehicleLabel: null, notes: null, ...x,
});
const units = [{ id: 'u-projets', name: 'Projets', managerUserId: 'u-chef' }];

describe('flotte interne : règles', () => {
  it('le responsable du service ou la direction valide, pas les autres', () => {
    expect(canDecide(req({}), 'employe', 'u-chef', units)).toBe(true);
    expect(canDecide(req({}), 'employe', 'u-awa', units)).toBe(false);
    expect(canDecide(req({}), 'agent', 'u-x', units)).toBe(false);
    expect(canDecide(req({}), 'direction', 'u-x', units)).toBe(true);
    expect(canDecide(req({ status: 'validee' }), 'direction', 'u-x', units)).toBe(false);
  });
  it('files d’attente selon le profil', () => {
    const list = [req({ id: 'a' }), req({ id: 'b', status: 'validee' }), req({ id: 'c', status: 'affectee', vehicleId: 'v' }), req({ id: 'd', status: 'en_cours', vehicleId: 'v2' })];
    const g = requestQueues(list, 'agent', 'u-g', units);
    expect([g.toDecide.length, g.toAssign.length, g.toStart.length, g.out.length]).toEqual([0, 1, 1, 1]);
    const chef = requestQueues(list, 'employe', 'u-chef', units);
    expect(chef.toDecide.map((r) => r.id)).toEqual(['a']);
    expect(chef.toAssign).toEqual([]);
    expect(requestQueues(list, 'employe', 'u-awa', units).mine).toHaveLength(4);
  });
  it('annulation : le demandeur ou le gestionnaire, avant le départ', () => {
    expect(canCancel(req({}), 'employe', 'u-awa')).toBe(true);
    expect(canCancel(req({}), 'employe', 'u-autre')).toBe(false);
    expect(canCancel(req({ status: 'en_cours' }), 'agent', 'u-g')).toBe(false);
  });
  it('une demande affectée bloque le véhicule pour les locations et les sorties', () => {
    const blocks = requestBlocks([req({ status: 'affectee', vehicleId: 'v-1' }), req({ id: 'z', status: 'refusee', vehicleId: 'v-1' })]);
    expect(blocks).toHaveLength(1);
    expect(findConflicts('v-1', '2026-12-22T12:00:00Z', '2026-12-23T12:00:00Z', [], [], undefined, blocks)).toHaveLength(1);
    expect(findConflicts('v-1', '2026-12-23T12:00:00Z', '2026-12-24T12:00:00Z', [], [], undefined, blocks)).toHaveLength(0);
  });
  it('contrôles de saisie, places, libellés', () => {
    expect(validateRequest({ start: '2026-12-22T08:00:00Z', end: '2026-12-22T07:00:00Z', purpose: 'x', destination: 'y', passengers: 1 }, NOW)).toMatch(/après/);
    expect(validateRequest({ start: '2026-12-22T08:00:00Z', end: '2026-12-22T18:00:00Z', purpose: ' ', destination: 'y', passengers: 1 }, NOW)).toMatch(/motif/);
    expect(validateRequest({ start: '2026-12-22T08:00:00Z', end: '2026-12-22T18:00:00Z', purpose: 'x', destination: 'y', passengers: 1 }, NOW)).toBeNull();
    expect(seatsFit(5, 5, true)).toBe(false);
    expect(seatsFit(5, 4, true)).toBe(true);
    expect(seatsFit(5, 5, false)).toBe(true);
    expect(roleLabelFor('agent', 'interne')).toBe('Gestionnaire de parc');
    expect(roleLabelFor('agent', 'location')).toBe('Agent de location');
    expect(nextRequestNumber(['DV-2026-0009', 'DV-2025-0042'], 2026)).toBe('DV-2026-0010');
  });
  it('carnet de bord : période, kilomètres, export', () => {
    const trips = [
      { id: '1', vehicleId: 'v', requestId: null, driverName: 'Awa', driverId: null, unitId: null, purpose: 'Visite', destination: 'Thiès', startedAt: '2026-12-05T08:00:00Z', endedAt: '2026-12-05T17:00:00Z', kmStart: 1000, kmEnd: 1140, notes: null },
      { id: '2', vehicleId: 'v', requestId: null, driverName: 'Awa', driverId: null, unitId: null, purpose: 'Visite', destination: 'Mbour; "port"', startedAt: '2026-12-20T08:00:00Z', endedAt: null, kmStart: 1140, kmEnd: null, notes: null },
      { id: '3', vehicleId: 'v', requestId: null, driverName: 'Awa', driverId: null, unitId: null, purpose: 'x', destination: 'x', startedAt: '2026-11-20T08:00:00Z', endedAt: '2026-11-20T09:00:00Z', kmStart: 900, kmEnd: 950, notes: null },
    ];
    const lb = logbook(trips, '2026-12-01', '2026-12-31');
    expect(lb).toMatchObject({ count: 2, km: 140, open: 1 });
    const csv = logbookCsv(lb.rows, () => 'DK-1', () => '');
    expect(csv.split('\r\n')).toHaveLength(3);
    expect(csv).toContain('"Mbour; ""port"""');
  });
});

describe('flotte interne : parcours complet en démo', () => {
  it('demande → validation → affectation → départ → retour, compteur mis à jour', async () => {
    const m = new Map<string, string>();
    const store = new DemoStore({ getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) });
    await store.signIn('awa@exemple.com', 'direction');
    await store.setFleetMode('interne');
    const session = (await store.session()) as SessionInfo;
    expect(session.org.fleetMode).toBe('interne');
    const snap = async (): Promise<FleetSnapshot> => {
      const [vehicles, drivers, reservations, maintenances, vtc_contracts, driver_absences, vehicle_requests, vehicle_trips, departures] = await Promise.all([
        store.list('vehicles'), store.list('drivers'), store.list('reservations'), store.list('maintenances'), store.list('vtc_contracts'),
        store.list('driver_absences'), store.list('vehicle_requests'), store.list('vehicle_trips'), store.list('departures'),
      ]);
      return { vehicles, drivers, reservations, maintenances, vtc_contracts, driver_absences, vehicle_requests, vehicle_trips, blocks: [...departures, ...requestBlocks(vehicle_requests)] };
    };
    const start = new Date(Date.now() + 30 * 86400000);
    const end = new Date(start.getTime() + 8 * 3600000);
    const r = await createVehicleRequest(store, await snap(), session, { start: start.toISOString(), end: end.toISOString(), purpose: 'Mission', destination: 'Thiès', passengers: 2, withDriver: false, unitId: 'u-terrain' });
    expect(r.status).toBe('en_attente');
    await store.decideVehicleRequest(r.id, true, null);
    let s = await snap();
    const free = s.vehicles.find((v) => !vehicleBlocker(v, r, s))!;
    const assigned = await assignVehicleRequest(store, s, s.vehicle_requests.find((x) => x.id === r.id)!, free.id, null);
    expect(assigned.status).toBe('affectee');
    expect(assigned.vehicleLabel).toContain(free.plate);
    s = await snap();
    // Le véhicule n'est plus proposé pour une autre demande sur la même période.
    expect(vehicleBlocker(free, { id: 'autre', start: r.start, end: r.end, passengers: 1, withDriver: false }, s)).toMatch(/déjà pris/);
    const trip = await startTrip(store, s, { vehicleId: free.id, driverName: 'Awa', driverId: null, unitId: 'u-terrain', purpose: 'Mission', destination: 'Thiès', kmStart: free.mileage }, s.vehicle_requests.find((x) => x.id === r.id));
    s = await snap();
    await expect(endTrip(store, s, trip, free.mileage - 1, null)).rejects.toThrow(/au moins/);
    await endTrip(store, s, trip, free.mileage + 140, 'RAS');
    s = await snap();
    expect(s.vehicle_requests.find((x) => x.id === r.id)!.status).toBe('terminee');
    expect(s.vehicles.find((v) => v.id === free.id)!.mileage).toBe(free.mileage + 140);
  });
});

describe('coût par service', () => {
  it('répartit les coûts de chaque véhicule au prorata des km de chaque service, garde le reste non réparti', async () => {
    const { unitCosts, monthsIn } = await import('./fleetInterne');
    const trip = (vehicleId: string, unitId: string | null, km: number, day = '2026-12-10') => ({ id: Math.random().toString(), vehicleId, requestId: null, driverName: 'x', driverId: null, unitId, purpose: 'x', destination: 'x', startedAt: `${day}T08:00:00Z`, endedAt: `${day}T18:00:00Z`, kmStart: 1000, kmEnd: 1000 + km, notes: null });
    const r = unitCosts({
      vehicles: [{ id: 'v1', plate: 'A' }, { id: 'v2', plate: 'B' }],
      expenses: [
        { vehicleId: 'v1', date: '2026-12-05', kind: 'carburant', amount: 100000 },
        { vehicleId: 'v1', date: '2026-12-06', kind: 'peage', amount: 20000 },
        { vehicleId: 'v2', date: '2026-12-06', kind: 'carburant', amount: 50000 },
        { vehicleId: 'v1', date: '2026-11-06', kind: 'carburant', amount: 999999 },
      ],
      maintenances: [{ vehicleId: 'v1', start: '2026-12-15T08:00:00Z', cost: 30000 }],
      trips: [trip('v1', 'p', 300), trip('v1', 'c', 100), trip('v1', 'p', 50, '2026-11-02')],
      units: [{ id: 'p', name: 'Projets', managerUserId: null, monthlyBudget: 100000 }, { id: 'c', name: 'Commercial', managerUserId: null }],
    }, '2026-12-01', '2026-12-31');
    const p = r.lines.find((l) => l.unitId === 'p')!;
    const c = r.lines.find((l) => l.unitId === 'c')!;
    expect(p).toMatchObject({ km: 300, trips: 1, fuel: 75000, maintenance: 22500, other: 15000, total: 112500, budget: 100000 });
    expect(c).toMatchObject({ km: 100, fuel: 25000, total: 37500, budget: null });
    expect(r.unallocated).toEqual([{ vehicleId: 'v2', plate: 'B', total: 50000 }]);
    expect(r.allocated + r.unallocatedTotal).toBe(200000);
    expect(monthsIn('2026-10-01', '2026-12-31')).toBe(3);
  });
});

describe('e-mails des demandes', () => {
  it('chaque étape a son objet et son lien', async () => {
    const { fleetEmail } = await import('./fleetEmails');
    const base = { orgName: 'ONG Sahel', appUrl: 'https://www.yoonfleet.com', number: 'DV-2026-0003', requesterName: 'Awa <Ndiaye>', unitName: 'Projets', start: '2026-12-22T08:00:00Z', end: '2026-12-22T18:00:00Z', destination: 'Thiès', purpose: 'Visite', passengers: 2, withDriver: true, vehicleLabel: 'Toyota Hilux · DK-2210-AB', decisionNote: 'Prendre le minibus' };
    const n = fleetEmail({ ...base, event: 'nouvelle' });
    expect(n.subject).toContain('à valider');
    expect(n.html).toContain('Awa &lt;Ndiaye&gt;');
    expect(n.html).toContain('https://www.yoonfleet.com/flotte/demandes');
    expect(n.text).toContain('de 08:00 à 18:00');
    expect(fleetEmail({ ...base, event: 'refusee' }).text).toContain('Prendre le minibus');
    expect(fleetEmail({ ...base, event: 'affectee' }).subject).toContain('DK-2210-AB');
    expect(fleetEmail({ ...base, event: 'validee' }).subject).toMatch(/^Véhicule à affecter/);
  });
});
