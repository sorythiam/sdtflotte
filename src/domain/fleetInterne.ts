// Mode « flotte interne » : entreprises, ONG et institutions qui mettent leurs véhicules à disposition
// de leurs employés, sans les louer. Demande → validation par le responsable du service →
// affectation par le gestionnaire de parc → départ et retour notés dans le carnet de bord.

import type { Role } from './types';

export type FleetMode = 'location' | 'interne';

export interface OrgUnit {
  id: string;
  name: string;
  managerUserId: string | null;
  /** Service de l'entreprise ou projet financé (bailleur). */
  kind?: 'service' | 'projet';
  /** Budget mensuel de flotte (carburant, entretien, dépenses), dans la devise de l'entreprise. */
  monthlyBudget?: number | null;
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

// ——— Coût par service ou par projet ———
// Les dépenses (carburant, entretien, autres) sont rattachées aux véhicules. Elles sont réparties
// entre les services au prorata des kilomètres que chacun a parcourus avec le véhicule sur la
// période (carnet de bord). Un véhicule qui a coûté sans aucune sortie notée reste « non réparti ».

export interface CostInput {
  vehicles: { id: string; plate: string }[];
  expenses: { vehicleId: string; date: string; kind: string; amount: number; chargedTo?: string }[];
  maintenances: { vehicleId: string; start: string; cost: number }[];
  trips: VehicleTrip[];
  units: OrgUnit[];
}

export interface UnitCost {
  unitId: string | null; // null : sorties sans service
  name: string;
  km: number;
  trips: number;
  fuel: number;
  maintenance: number;
  other: number;
  total: number;
  budget: number | null; // budget de la période (mensuel × nombre de mois)
}

/** Nombre de mois couverts par la période (au moins 1), pour ramener le budget mensuel à la période. */
export function monthsIn(from: string, to: string): number {
  const a = new Date(from + 'T00:00:00Z');
  const b = new Date(to + 'T00:00:00Z');
  const days = Math.round((b.getTime() - a.getTime()) / 86400000) + 1;
  return Math.max(1, Math.round((days / 30.44) * 10) / 10);
}

export function unitCosts(input: CostInput, from: string, to: string) {
  const inP = (d: string) => d.slice(0, 10) >= from && d.slice(0, 10) <= to;
  // Coûts de chaque véhicule sur la période, par nature
  const veh = new Map<string, { fuel: number; maintenance: number; other: number }>();
  const add = (id: string, k: 'fuel' | 'maintenance' | 'other', n: number) => {
    const c = veh.get(id) ?? { fuel: 0, maintenance: 0, other: 0 };
    c[k] += n;
    veh.set(id, c);
  };
  for (const e of input.expenses) if (inP(e.date) && e.chargedTo !== 'chauffeur') add(e.vehicleId, e.kind === 'carburant' ? 'fuel' : e.kind === 'reparation' || e.kind === 'pneus' || e.kind === 'pieces' ? 'maintenance' : 'other', e.amount);
  for (const m of input.maintenances) if (inP(m.start)) add(m.vehicleId, 'maintenance', m.cost);

  // Kilomètres de chaque véhicule par service
  const kmBy = new Map<string, Map<string | null, { km: number; trips: number }>>();
  for (const t of input.trips) {
    if (!inP(t.startedAt) || t.kmEnd === null) continue;
    const m = kmBy.get(t.vehicleId) ?? new Map();
    const cur = m.get(t.unitId) ?? { km: 0, trips: 0 };
    cur.km += t.kmEnd - t.kmStart;
    cur.trips += 1;
    m.set(t.unitId, cur);
    kmBy.set(t.vehicleId, m);
  }

  const months = monthsIn(from, to);
  const lines = new Map<string | null, UnitCost>();
  const line = (unitId: string | null): UnitCost => {
    let l = lines.get(unitId);
    if (!l) {
      const u = input.units.find((x) => x.id === unitId);
      l = { unitId, name: u?.name ?? 'Sans service', km: 0, trips: 0, fuel: 0, maintenance: 0, other: 0, total: 0, budget: u?.monthlyBudget ? Math.round(u.monthlyBudget * months) : null };
      lines.set(unitId, l);
    }
    return l;
  };
  for (const u of input.units) line(u.id);
  const unallocated: { vehicleId: string; plate: string; total: number }[] = [];

  for (const [vid, c] of veh) {
    const total = c.fuel + c.maintenance + c.other;
    const shares = kmBy.get(vid);
    const kmAll = shares ? [...shares.values()].reduce((a, s) => a + s.km, 0) : 0;
    if (!shares || kmAll <= 0) {
      if (total > 0) unallocated.push({ vehicleId: vid, plate: input.vehicles.find((v) => v.id === vid)?.plate ?? '—', total });
      continue;
    }
    for (const [uid, s] of shares) {
      const r = s.km / kmAll;
      const l = line(uid);
      l.fuel += c.fuel * r;
      l.maintenance += c.maintenance * r;
      l.other += c.other * r;
    }
  }
  for (const [vid, shares] of kmBy) {
    void vid;
    for (const [uid, s] of shares) {
      const l = line(uid);
      l.km += s.km;
      l.trips += s.trips;
    }
  }
  const out = [...lines.values()].map((l) => {
    const fuel = Math.round(l.fuel), maintenance = Math.round(l.maintenance), other = Math.round(l.other);
    return { ...l, fuel, maintenance, other, total: fuel + maintenance + other };
  });
  out.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  const allocated = out.reduce((a, l) => a + l.total, 0);
  return { lines: out, unallocated: unallocated.sort((a, b) => b.total - a.total), allocated, unallocatedTotal: unallocated.reduce((a, u) => a + u.total, 0), months };
}

/** Coût au kilomètre d'une ligne, null sans kilomètre. */
export const costPerKm = (l: Pick<UnitCost, 'total' | 'km'>) => (l.km > 0 ? Math.round(l.total / l.km) : null);
