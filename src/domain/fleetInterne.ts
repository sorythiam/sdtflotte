// Mode « flotte interne » : entreprises, ONG et institutions qui mettent leurs véhicules à disposition
// de leurs employés, sans les louer. Demande → validation par le responsable du service →
// affectation par le gestionnaire de parc → départ et retour notés dans le carnet de bord.

import type { Role } from './types';

export type FleetMode = 'location' | 'interne';

export interface OrgUnit {
  id: string;
  name: string;
  managerUserId: string | null;
}

export type RequestStatus = 'en_attente' | 'validee' | 'refusee' | 'affectee' | 'en_cours' | 'terminee' | 'annulee';

export const REQUEST_STATUS_LABEL: Record<RequestStatus, string> = {
  en_attente: 'À valider',
  validee: 'Validée, à affecter',
  refusee: 'Refusée',
  affectee: 'Véhicule affecté',
  en_cours: 'En sortie',
  terminee: 'Terminée',
  annulee: 'Annulée',
};

export interface VehicleRequest {
  id: string;
  number: string;
  requesterId: string | null;
  requesterName: string;
  unitId: string | null;
  start: string;
  end: string;
  purpose: string;
  destination: string;
  passengers: number;
  withDriver: boolean;
  status: RequestStatus;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  vehicleId: string | null;
  driverId: string | null;
  /** Véhicule (et chauffeur) affectés, en clair pour l'employé qui ne voit pas la flotte. */
  vehicleLabel: string | null;
  notes: string | null;
  createdAt?: string;
}

export interface VehicleTrip {
  id: string;
  vehicleId: string;
  requestId: string | null;
  driverName: string;
  driverId: string | null;
  unitId: string | null;
  purpose: string;
  destination: string;
  startedAt: string;
  endedAt: string | null;
  kmStart: number;
  kmEnd: number | null;
  notes: string | null;
}

/** Libellés des rôles selon le métier : le gestionnaire de parc remplace l'agent de location. */
export function roleLabelFor(role: Role, mode: FleetMode): string {
  if (mode === 'interne') {
    const m: Partial<Record<Role, string>> = { agent: 'Gestionnaire de parc', employe: 'Employé' };
    if (m[role]) return m[role]!;
  }
  const base: Record<Role, string> = {
    admin: 'Administrateur', direction: 'Direction', agent: 'Agent de location', comptable: 'Comptabilité', mecanicien: 'Mécanicien', employe: 'Employé',
  };
  return base[role];
}

/** Peut gérer le parc : affecter, faire partir, faire rentrer. */
export const managesFleet = (role: Role) => role === 'admin' || role === 'direction' || role === 'agent';

/** Peut valider ou refuser cette demande : la direction, ou le responsable du service. */
export function canDecide(r: Pick<VehicleRequest, 'status' | 'unitId'>, role: Role, userId: string, units: OrgUnit[]): boolean {
  if (r.status !== 'en_attente') return false;
  if (role === 'admin' || role === 'direction') return true;
  return !!r.unitId && units.some((u) => u.id === r.unitId && u.managerUserId === userId);
}

export const canCancel = (r: Pick<VehicleRequest, 'status' | 'requesterId'>, role: Role, userId: string) =>
  (r.status === 'en_attente' || r.status === 'validee' || r.status === 'affectee') && (r.requesterId === userId || managesFleet(role));

/** Demandes qui bloquent un véhicule, au format des sorties pour les contrôles de disponibilité existants. */
export function requestBlocks(requests: VehicleRequest[]) {
  return requests
    .filter((r) => r.vehicleId && (r.status === 'affectee' || r.status === 'en_cours'))
    .map((r) => ({ id: r.id, number: r.number, label: `Demande ${r.requesterName}`, vehicleId: r.vehicleId, status: 'confirmee', start: r.start, end: r.end }));
}

export interface RequestInput {
  start: string;
  end: string;
  purpose: string;
  destination: string;
  passengers: number;
}

/** Contrôle d'une demande avant envoi ; renvoie le message d'erreur ou null. */
export function validateRequest(i: RequestInput, now: Date): string | null {
  if (!i.start || !i.end || Number.isNaN(Date.parse(i.start)) || Number.isNaN(Date.parse(i.end))) return 'Indiquez le départ et le retour.';
  if (Date.parse(i.end) <= Date.parse(i.start)) return 'Le retour doit être après le départ.';
  if (Date.parse(i.end) < now.getTime()) return 'Cette période est déjà passée.';
  if (!i.purpose.trim()) return 'Indiquez le motif de la sortie.';
  if (!i.destination.trim()) return 'Indiquez la destination.';
  if (!Number.isInteger(i.passengers) || i.passengers < 1 || i.passengers > 100) return 'Nombre de passagers invalide.';
  return null;
}

/** File d'attente de la page : ce qui demande une action de cet utilisateur, dans l'ordre. */
export function requestQueues(requests: VehicleRequest[], role: Role, userId: string, units: OrgUnit[]) {
  const byStart = (a: VehicleRequest, b: VehicleRequest) => a.start.localeCompare(b.start);
  return {
    toDecide: requests.filter((r) => canDecide(r, role, userId, units)).sort(byStart),
    toAssign: managesFleet(role) ? requests.filter((r) => r.status === 'validee').sort(byStart) : [],
    toStart: managesFleet(role) ? requests.filter((r) => r.status === 'affectee').sort(byStart) : [],
    out: managesFleet(role) ? requests.filter((r) => r.status === 'en_cours').sort(byStart) : [],
    mine: requests.filter((r) => r.requesterId === userId).sort((a, b) => b.start.localeCompare(a.start)),
  };
}

/** Un véhicule convient-il : places assises (chauffeur compris) pour les passagers, plus le chauffeur s'il y en a un. */
export function seatsFit(seats: number | null | undefined, passengers: number, withDriver: boolean): boolean {
  if (!seats) return true;
  return passengers + (withDriver ? 1 : 0) <= seats;
}

/** Kilomètres parcourus d'une sortie, null tant qu'elle n'est pas rentrée. */
export const tripKm = (t: Pick<VehicleTrip, 'kmStart' | 'kmEnd'>) => (t.kmEnd === null ? null : t.kmEnd - t.kmStart);

/** Carnet de bord filtré et totaux par véhicule, pour la période. */
export function logbook(trips: VehicleTrip[], from: string, to: string, vehicleId?: string) {
  const rows = trips
    .filter((t) => t.startedAt.slice(0, 10) >= from && t.startedAt.slice(0, 10) <= to && (!vehicleId || t.vehicleId === vehicleId))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const km = rows.reduce((a, t) => a + (tripKm(t) ?? 0), 0);
  return { rows, km, count: rows.length, open: rows.filter((t) => t.endedAt === null).length };
}

/** Carnet de bord au format CSV (séparateur point-virgule, lu tel quel par Excel en français). */
export function logbookCsv(rows: VehicleTrip[], plateOf: (id: string) => string, unitOf: (id: string | null) => string): string {
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const d = (iso: string | null) => (iso ? new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '');
  const head = ['Véhicule', 'Conducteur', 'Service', 'Motif', 'Destination', 'Départ', 'Retour', 'Km départ', 'Km retour', 'Km parcourus'];
  const lines = rows.map((t) => [q(plateOf(t.vehicleId)), q(t.driverName), q(unitOf(t.unitId)), q(t.purpose), q(t.destination), d(t.startedAt), d(t.endedAt), t.kmStart, t.kmEnd ?? '', tripKm(t) ?? ''].join(';'));
  return '\ufeff' + [head.join(';'), ...lines].join('\r\n');
}
