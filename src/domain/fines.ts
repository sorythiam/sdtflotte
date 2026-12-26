// Amendes : à partir de la date et de l'heure du PV, retrouver qui avait le véhicule (client de
// location, chauffeur VTC selon son équipe, employé au carnet de bord, chauffeur d'une excursion),
// préparer la preuve et la refacturer. Yoon Fleet ne paie ni n'encaisse l'amende.

import type { Departure } from './departures';
import type { VehicleTrip } from './fleetInterne';
import type { Inspection } from './inspection';
import type { Client, Driver, Reservation, VtcAdjustment, VtcContract } from './types';
import { freedDays } from './vtcRelease';

export type FineStatus = 'a_traiter' | 'designe' | 'refacturee' | 'payee' | 'contestee';
export type FineHolderKind = 'client' | 'chauffeur_vtc' | 'chauffeur' | 'employe' | 'inconnu';
export type FineSource = 'papier' | 'video' | 'autre';

export const FINE_STATUS_LABEL: Record<FineStatus, string> = {
  a_traiter: 'À traiter',
  designe: 'Conducteur désigné',
  refacturee: 'Refacturée',
  payee: 'Payée',
  contestee: 'Contestée',
};
export const HOLDER_LABEL: Record<FineHolderKind, string> = {
  client: 'Client de location',
  chauffeur_vtc: 'Chauffeur VTC',
  chauffeur: 'Chauffeur de l’entreprise',
  employe: 'Employé (carnet de bord)',
  inconnu: 'Non trouvé',
};

export interface Fine {
  id: string;
  vehicleId: string;
  occurredAt: string; // ISO date-heure de l'infraction
  reference: string | null; // numéro du PV ou de l'avis
  place: string | null;
  offence: string | null; // excès de vitesse, feu rouge, stationnement…
  amount: number;
  dueOn: string | null; // date limite de paiement
  source: FineSource;
  holderKind: FineHolderKind;
  holderName: string | null;
  holderPhone: string | null;
  reservationId: string | null;
  vtcContractId: string | null;
  tripId: string | null;
  departureId: string | null;
  status: FineStatus;
  expenseId: string | null; // dépense « amende » créée pour la refacturation
  notes: string | null;
  createdAt?: string;
}

export interface Holder {
  kind: FineHolderKind;
  name: string;
  phone: string | null;
  reservationId?: string;
  vtcContractId?: string;
  tripId?: string;
  departureId?: string;
  /** Ce qui prouve que cette personne avait le véhicule, en une phrase. */
  proof: string;
  /** certain : la période couvre l'heure ; probable : contrat actif ce jour-là sans équipe précise. */
  confidence: 'certain' | 'probable';
}

export interface HolderInput {
  reservations: Reservation[];
  inspections: Inspection[];
  clients: Client[];
  drivers: Pick<Driver, 'id' | 'name' | 'phone'>[];
  vtc_contracts: VtcContract[];
  trips: VehicleTrip[];
  departures: Departure[];
  /** Jours libérés du VTC (lot C) : le véhicule était alors loué ou en excursion, pas au chauffeur. */
  vtc_adjustments?: Pick<VtcAdjustment, 'contractId' | 'kind' | 'day' | 'libere'>[];
}

const t = (iso: string) => Date.parse(iso);
const dt = (iso: string) => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
/** Équipe de jour de 6 h à 18 h (heure locale du PV, saisie telle quelle), nuit le reste du temps. */
export const shiftAt = (iso: string): 'jour' | 'nuit' => {
  const h = new Date(iso).getHours();
  return h >= 6 && h < 18 ? 'jour' : 'nuit';
};

/** Qui avait le véhicule à cette date et à cette heure, le plus sûr d'abord. */
export function whoHad(vehicleId: string, at: string, d: HolderInput, now: Date = new Date()): Holder[] {
  const x = t(at);
  const out: Holder[] = [];
  const driver = (id: string | null | undefined) => d.drivers.find((y) => y.id === id);

  // Location : de la remise des clés au retour (états des lieux s'ils existent, sinon dates du contrat).
  for (const r of d.reservations) {
    if (r.vehicleId !== vehicleId || r.status === 'annulee' || r.status === 'reservee') continue;
    const dep = d.inspections.find((i) => i.reservationId === r.id && i.kind === 'depart');
    const ret = d.inspections.find((i) => i.reservationId === r.id && i.kind === 'retour');
    const from = t(dep?.doneAt ?? r.start);
    const to = ret ? t(ret.doneAt) : r.status === 'en_cours' ? now.getTime() : t(r.end);
    if (x < from || x > to) continue;
    const c = d.clients.find((y) => y.id === r.clientId);
    const period = `du ${dt(dep?.doneAt ?? r.start)} au ${ret ? dt(ret.doneAt) : r.status === 'en_cours' ? 'retour (toujours en cours)' : dt(r.end)}`;
    if (r.withDriver && r.driverId) {
      const dr = driver(r.driverId);
      out.push({ kind: 'chauffeur', name: dr?.name ?? 'Chauffeur', phone: dr?.phone ?? null, reservationId: r.id, confidence: 'certain', proof: `Chauffeur de la location ${r.number} (client ${c?.name ?? '—'}), ${period}.` });
    } else {
      out.push({ kind: 'client', name: c?.name ?? 'Client', phone: c ? (c.kind === 'entreprise' ? c.contactPhone || c.phone : c.phone) : null, reservationId: r.id, confidence: 'certain', proof: `Locataire du véhicule, contrat ${r.number} ${period}${dep ? ', état des lieux de départ signé' : ''}.` });
    }
  }

  // Sorties du carnet de bord (flotte interne)
  for (const tr of d.trips) {
    if (tr.vehicleId !== vehicleId) continue;
    const to = tr.endedAt ? t(tr.endedAt) : now.getTime();
    if (x < t(tr.startedAt) || x > to) continue;
    const dr = driver(tr.driverId);
    out.push({ kind: tr.driverId ? 'chauffeur' : 'employe', name: tr.driverName, phone: dr?.phone ?? null, tripId: tr.id, confidence: 'certain', proof: `Sortie notée au carnet de bord du ${dt(tr.startedAt)}${tr.endedAt ? ` au ${dt(tr.endedAt)}` : ' (non rentrée)'} : ${tr.purpose}, vers ${tr.destination}.` });
  }

  // Excursions et navettes
  for (const dp of d.departures) {
    if (dp.vehicleId !== vehicleId || dp.status === 'annulee' || x < t(dp.start) || x > t(dp.end)) continue;
    const dr = driver(dp.driverId);
    out.push({ kind: 'chauffeur', name: dr?.name ?? 'Chauffeur non désigné', phone: dr?.phone ?? null, departureId: dp.id, confidence: dr ? 'certain' : 'probable', proof: `Chauffeur de la sortie ${dp.number} « ${dp.label} », du ${dt(dp.start)} au ${dt(dp.end)}.` });
  }

  // Contrats VTC actifs ce jour-là ; l'équipe départage jour et nuit.
  if (out.length === 0) {
    const day = at.slice(0, 10);
    const active = d.vtc_contracts.filter((c) => c.vehicleId === vehicleId && c.startDate <= day && (!c.endDate || c.endDate >= day) && c.status !== 'transfere' && !freedDays(c.id, d.vtc_adjustments).has(day));
    const shift = shiftAt(at);
    const exact = active.filter((c) => c.shift === shift);
    const pool = exact.length ? exact : active;
    for (const c of pool) {
      const dr = driver(c.driverId);
      const certain = pool.length === 1 && (exact.length === 1 || !c.shift || c.shift === shift);
      out.push({
        kind: 'chauffeur_vtc', name: dr?.name ?? 'Chauffeur VTC', phone: dr?.phone ?? null, vtcContractId: c.id, confidence: certain ? 'certain' : 'probable',
        proof: `Contrat VTC ${c.number} actif depuis le ${c.startDate.split('-').reverse().join('/')}${c.shift ? `, équipe de ${c.shift === 'relais' ? 'relais' : c.shift}` : ''}${c.signedAt ? ', contrat signé' : ''}.`,
      });
    }
  }
  return out.sort((a, b) => (a.confidence === b.confidence ? 0 : a.confidence === 'certain' ? -1 : 1));
}

/** Contrôle d'une amende avant enregistrement ; renvoie le message d'erreur ou null. */
export function validateFine(f: Pick<Fine, 'vehicleId' | 'occurredAt' | 'amount' | 'reference' | 'place' | 'offence' | 'notes'>, now: Date): string | null {
  if (!f.vehicleId) return 'Choisissez le véhicule.';
  if (!f.occurredAt || Number.isNaN(t(f.occurredAt))) return 'Indiquez la date et l’heure de l’infraction.';
  if (t(f.occurredAt) > now.getTime() + 3600000) return 'La date de l’infraction est dans le futur.';
  if (!Number.isInteger(f.amount) || f.amount <= 0 || f.amount > 10000000) return 'Montant de l’amende invalide.';
  if ((f.reference ?? '').length > 60 || (f.place ?? '').length > 120 || (f.offence ?? '').length > 120) return 'Un des champs est trop long.';
  if ((f.notes ?? '').length > 1000) return 'Note trop longue (1 000 caractères maximum).';
  return null;
}

/** Message WhatsApp au conducteur désigné, pour lui demander de régler ou de s'expliquer. */
export function fineMessage(f: Pick<Fine, 'occurredAt' | 'place' | 'offence' | 'amount' | 'reference' | 'dueOn'>, h: Pick<Holder, 'name' | 'kind'>, plate: string, orgName: string, money: (n: number) => string): string {
  const what = f.offence ? f.offence.toLowerCase() : 'une infraction';
  const where = f.place ? ` à ${f.place}` : '';
  const ref = f.reference ? ` (PV n° ${f.reference})` : '';
  const due = f.dueOn ? ` à régler avant le ${f.dueOn.split('-').reverse().join('/')}` : '';
  const pay = h.kind === 'chauffeur_vtc' ? 'Le montant est ajouté à votre compte de versements.' : h.kind === 'client' ? 'Conformément au contrat de location, ce montant vous est refacturé.' : 'Merci de passer nous voir pour la régler.';
  return `Bonjour ${h.name}, c'est ${orgName}. Nous avons reçu une amende pour ${what}${where} le ${dt(f.occurredAt)}, avec le véhicule ${plate}${ref} : ${money(f.amount)}${due}. Vous aviez le véhicule à ce moment-là. ${pay} Si vous contestez, répondez-nous avec vos explications.`;
}

/** Amendes à suivre : non réglées et non contestées, les plus proches de l'échéance d'abord. */
export function openFines(fines: Fine[]): Fine[] {
  return fines.filter((f) => f.status !== 'payee' && f.status !== 'contestee').sort((a, b) => (a.dueOn ?? '9999').localeCompare(b.dueOn ?? '9999'));
}
