// Flotte interne : demandes de véhicule, affectation, départ et retour (carnet de bord).
// Les mêmes contrôles sont refaits par la base (déclencheurs de la migration 040).

import type { VtcAdjustment } from '../domain/types';
import { driverBlocker, type DriverAbsence } from '../domain/drivers';
import { seatsFit, validateRequest, type RequestInput, type VehicleRequest, type VehicleTrip } from '../domain/fleetInterne';
import { blocking, findConflicts } from '../domain/rules';
import type { Driver, Maintenance, Reservation, Vehicle, VtcContract } from '../domain/types';
import { vtcOverlap } from '../domain/vtc';
import type { SessionInfo, Store } from './store';

export interface FleetSnapshot {
  vehicles: Vehicle[];
  drivers: Driver[];
  reservations: Reservation[];
  maintenances: Maintenance[];
  vtc_contracts: VtcContract[];
  vtc_adjustments?: VtcAdjustment[];
  driver_absences: DriverAbsence[];
  vehicle_requests: VehicleRequest[];
  vehicle_trips: VehicleTrip[];
  blocks: { id: string; number: string; label: string; vehicleId: string | null; status: string; start: string; end: string }[];
}

export function nextRequestNumber(existing: string[], year: number): string {
  const head = `DV-${year}-`;
  const max = existing.filter((n) => n.startsWith(head)).map((n) => parseInt(n.slice(head.length), 10)).filter(Number.isFinite).reduce((a, b) => Math.max(a, b), 0);
  return head + String(max + 1).padStart(4, '0');
}

/** Nom affiché du demandeur : son nom s'il est connu, sinon le début de son adresse. */
export const personName = (s: Pick<SessionInfo, 'displayName' | 'userEmail'>) => s.displayName?.trim() || s.userEmail.split('@')[0];

export async function createVehicleRequest(
  store: Store,
  snap: Pick<FleetSnapshot, 'vehicle_requests'>,
  session: SessionInfo,
  input: RequestInput & { notes?: string | null; withDriver: boolean; unitId: string | null },
  onBehalf?: { name: string },
  now = new Date(),
): Promise<VehicleRequest> {
  const err = validateRequest(input, now);
  if (err) throw new Error(err);
  const year = new Date(input.start).getUTCFullYear();
  const created = await store.insert('vehicle_requests', {
    number: nextRequestNumber(snap.vehicle_requests.map((r) => r.number), year),
    requesterId: onBehalf ? null : session.userId,
    requesterName: onBehalf ? onBehalf.name.trim() : personName(session),
    unitId: input.unitId,
    start: input.start,
    end: input.end,
    purpose: input.purpose.trim(),
    destination: input.destination.trim(),
    passengers: input.passengers,
    withDriver: input.withDriver,
    status: 'en_attente',
    decidedBy: null,
    decidedAt: null,
    decisionNote: null,
    vehicleId: null,
    driverId: null,
    vehicleLabel: null,
    notes: input.notes?.trim() || null,
  } as Omit<VehicleRequest, 'id'>);
  void store.notifyFleet(created.id, 'nouvelle');
  return created;
}

/** Validation ou refus par le responsable, puis l'e-mail au gestionnaire ou à l'employé. */
export async function decideVehicleRequest(store: Store, id: string, approve: boolean, note: string | null): Promise<void> {
  await store.decideVehicleRequest(id, approve, note);
  void store.notifyFleet(id, approve ? 'validee' : 'refusee');
}

/** Pourquoi ce véhicule ne peut pas être affecté à cette demande, ou null s'il convient. */
export function vehicleBlocker(v: Vehicle, req: Pick<VehicleRequest, 'id' | 'start' | 'end' | 'passengers' | 'withDriver'>, snap: FleetSnapshot): string | null {
  if (v.outOfService) return 'hors service';
  if (!seatsFit(v.seats, req.passengers, req.withDriver)) return `${v.seats} places seulement`;
  if (vtcOverlap(v.id, req.start, req.end, snap.vtc_contracts, snap.vtc_adjustments)) return 'confié à un chauffeur VTC';
  const others = snap.blocks.filter((b) => b.id !== req.id);
  const c = blocking(findConflicts(v.id, req.start, req.end, snap.reservations, snap.maintenances, undefined, others, new Date()));
  if (c.length) return c[0].kind === 'retard' ? 'pas encore rentré' : c[0].kind === 'maintenance' ? `en entretien (${c[0].label})` : `déjà pris (${c[0].label})`;
  return null;
}

export function driverRequestBlocker(d: Driver, v: Vehicle | undefined, req: Pick<VehicleRequest, 'id' | 'start' | 'end'>, snap: FleetSnapshot): string | null {
  const b = driverBlocker(d, v, req.start, req.end, snap.driver_absences, snap.vtc_contracts);
  if (b) return b;
  const busy = snap.vehicle_requests.find((r) => r.id !== req.id && r.driverId === d.id && (r.status === 'affectee' || r.status === 'en_cours') && r.start < req.end && req.start < r.end);
  return busy ? `${d.name} conduit déjà pour la demande ${busy.number}.` : null;
}

export async function assignVehicleRequest(store: Store, snap: FleetSnapshot, req: VehicleRequest, vehicleId: string, driverId: string | null): Promise<VehicleRequest> {
  if (req.status !== 'validee' && req.status !== 'affectee') throw new Error('Seule une demande validée peut recevoir un véhicule.');
  const v = snap.vehicles.find((x) => x.id === vehicleId);
  if (!v) throw new Error('Choisissez un véhicule.');
  const vb = vehicleBlocker(v, req, snap);
  if (vb) throw new Error(`${v.plate} : ${vb}.`);
  const d = driverId ? snap.drivers.find((x) => x.id === driverId) : undefined;
  if (driverId && !d) throw new Error('Chauffeur inconnu.');
  if (d) {
    const db = driverRequestBlocker(d, v, req, snap);
    if (db) throw new Error(db);
  }
  const label = `${v.brand} ${v.model} · ${v.plate}${d ? ` · chauffeur ${d.name}${d.phone ? ` (${d.phone})` : ''}` : ''}`;
  const done = await store.update('vehicle_requests', req.id, { status: 'affectee', vehicleId, driverId: d?.id ?? null, vehicleLabel: label.slice(0, 80) });
  if (req.status === 'validee') void store.notifyFleet(req.id, 'affectee');
  return done;
}

/** Départ : la sortie entre dans le carnet de bord avec le kilométrage au compteur. */
export async function startTrip(
  store: Store,
  snap: FleetSnapshot,
  t: { vehicleId: string; driverName: string; driverId: string | null; unitId: string | null; purpose: string; destination: string; kmStart: number; startedAt?: string },
  req?: VehicleRequest,
): Promise<VehicleTrip> {
  const v = snap.vehicles.find((x) => x.id === t.vehicleId);
  if (!v) throw new Error('Véhicule inconnu.');
  if (snap.vehicle_trips.some((x) => x.vehicleId === t.vehicleId && x.endedAt === null)) throw new Error(`${v.plate} est déjà en sortie : notez d’abord son retour.`);
  if (!Number.isInteger(t.kmStart) || t.kmStart < 0) throw new Error('Kilométrage de départ invalide.');
  if (t.kmStart < v.mileage) throw new Error(`Le compteur de ${v.plate} indiquait déjà ${v.mileage.toLocaleString('fr-FR')} km.`);
  if (!t.driverName.trim()) throw new Error('Indiquez le conducteur.');
  if (!t.purpose.trim() || !t.destination.trim()) throw new Error('Indiquez le motif et la destination.');
  if (req && req.status !== 'affectee') throw new Error('Cette demande n’a pas de véhicule affecté.');
  const trip = await store.insert('vehicle_trips', {
    vehicleId: t.vehicleId,
    requestId: req?.id ?? null,
    driverName: t.driverName.trim(),
    driverId: t.driverId,
    unitId: t.unitId,
    purpose: t.purpose.trim(),
    destination: t.destination.trim(),
    startedAt: t.startedAt ?? new Date().toISOString(),
    endedAt: null,
    kmStart: t.kmStart,
    kmEnd: null,
    notes: null,
  } as Omit<VehicleTrip, 'id'>);
  if (req) await store.update('vehicle_requests', req.id, { status: 'en_cours' });
  return trip;
}

/** Retour : kilométrage au compteur, la demande se termine et le compteur du véhicule avance. */
export async function endTrip(store: Store, snap: FleetSnapshot, trip: VehicleTrip, kmEnd: number, notes: string | null, endedAt?: string): Promise<VehicleTrip> {
  if (trip.endedAt) throw new Error('Ce retour est déjà noté.');
  if (!Number.isInteger(kmEnd) || kmEnd < trip.kmStart) throw new Error(`Le kilométrage de retour doit être au moins ${trip.kmStart.toLocaleString('fr-FR')} km.`);
  if (kmEnd - trip.kmStart > 5000) throw new Error('Plus de 5 000 km pour une sortie : vérifiez le compteur.');
  const done = await store.update('vehicle_trips', trip.id, { endedAt: endedAt ?? new Date().toISOString(), kmEnd, notes: notes?.trim() || null });
  const v = snap.vehicles.find((x) => x.id === trip.vehicleId);
  // En production, la base avance le compteur elle-même (déclencheur trip_mileage).
  if (store.mode === 'demo' && v && kmEnd > v.mileage) await store.update('vehicles', v.id, { mileage: kmEnd });
  if (trip.requestId) {
    const req = snap.vehicle_requests.find((r) => r.id === trip.requestId);
    if (req && req.status === 'en_cours') await store.update('vehicle_requests', req.id, { status: 'terminee' });
  }
  return done;
}
