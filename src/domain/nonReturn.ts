// Procédure de non-retour : un véhicule qui ne revient pas à l'heure suit des étapes graduées, de
// l'appel au client jusqu'au dossier de plainte. Chaque action notée est datée : c'est la preuve des
// démarches faites, utile à l'assureur et aux forces de l'ordre.

import type { Client, Reservation, Vehicle } from './types';

export type OverdueAction = 'appel_client' | 'message_client' | 'appel_contact' | 'message_contact' | 'deplacement' | 'assureur' | 'plainte' | 'note';

export const OVERDUE_ACTION_LABEL: Record<OverdueAction, string> = {
  appel_client: 'Appel au client',
  message_client: 'Message au client',
  appel_contact: 'Appel au second contact',
  message_contact: 'Message au second contact',
  deplacement: 'Recherche sur place',
  assureur: 'Assureur prévenu',
  plainte: 'Plainte déposée',
  note: 'Note',
};

export interface OverdueEntry {
  at: string; // ISO
  action: OverdueAction;
  note: string | null;
  by: string | null;
  reached?: boolean | null; // la personne a-t-elle répondu
}

export type OverdueStage = 0 | 1 | 2 | 3;

export interface OverdueStep {
  stage: 1 | 2 | 3;
  after: number; // heures après l'heure de retour prévue
  title: string;
  todo: string;
  actions: OverdueAction[];
}

export const OVERDUE_STEPS: OverdueStep[] = [
  { stage: 1, after: 1, title: 'Une heure de retard', todo: 'Appelez le client et envoyez-lui un message courtois : nouvel horaire ou prolongation à payer.', actions: ['appel_client', 'message_client'] },
  { stage: 2, after: 6, title: 'Six heures de retard', todo: 'Le client ne répond pas ou ne revient pas : contactez son second contact (ou le responsable de l’entreprise), envoyez un message ferme, regardez le GPS si le véhicule en a un.', actions: ['appel_contact', 'message_contact', 'deplacement'] },
  { stage: 3, after: 24, title: 'Vingt-quatre heures de retard', todo: 'Prévenez votre assureur et déposez plainte à la police ou à la gendarmerie avec le dossier de plainte imprimé.', actions: ['assureur', 'plainte'] },
];

const HOUR = 3600000;

/** Où en est le retard : heures écoulées depuis l'heure prévue et étape atteinte. */
export function overdueStatus(r: Pick<Reservation, 'status' | 'end'>, now: Date): { hours: number; stage: OverdueStage } {
  if (r.status !== 'en_cours') return { hours: 0, stage: 0 };
  const hours = (now.getTime() - Date.parse(r.end)) / HOUR;
  if (hours < 1) return { hours: Math.max(0, hours), stage: 0 };
  const stage = (hours >= 24 ? 3 : hours >= 6 ? 2 : 1) as OverdueStage;
  return { hours, stage };
}

/** Durée du retard en clair : « 3 h », « 1 j 4 h ». */
export function lateText(hours: number): string {
  const h = Math.floor(hours);
  if (h < 24) return `${h} h`;
  const d = Math.floor(h / 24);
  const rest = h % 24;
  return rest ? `${d} j ${rest} h` : `${d} j`;
}

/** Une étape est faite quand au moins une de ses actions est notée. */
export function stepDone(step: OverdueStep, log: OverdueEntry[]): boolean {
  return log.some((e) => step.actions.includes(e.action));
}

/** Personne à joindre en second : le second contact du particulier, le contact de l'entreprise. */
export function secondContact(c: Client | undefined): { name: string; phone: string; relation: string | null } | null {
  if (!c) return null;
  if (c.refName && c.refPhone) return { name: c.refName, phone: c.refPhone, relation: c.refRelation ?? null };
  if (c.kind === 'entreprise' && c.contactPhone) return { name: c.contactName || c.name, phone: c.contactPhone, relation: c.contactRole ?? 'Contact de l’entreprise' };
  return null;
}

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const dmy = (iso: string) => new Date(iso).toLocaleDateString('fr-FR');

/** Messages WhatsApp prêts à envoyer selon l'étape : courtois, puis ferme, puis au second contact. */
export function overdueMessages(r: Reservation, c: Client | undefined, v: Vehicle | undefined, orgName: string, orgPhone: string | null) {
  const car = v ? `${v.brand} ${v.model} (${v.plate})` : 'le véhicule';
  const who = c?.kind === 'entreprise' ? (c.contactName || c.name) : c?.name ?? '';
  const call = orgPhone ? ` Joignez-nous au ${orgPhone}.` : '';
  const sc = secondContact(c);
  return {
    courtois: `Bonjour ${who}, c'est ${orgName}. Le retour de ${car} était prévu le ${dmy(r.end)} à ${hhmm(r.end)}. Pouvez-vous nous dire à quelle heure vous le ramenez ? Si vous souhaitez prolonger, nous préparons la prolongation.${call}`,
    ferme: `Bonjour ${who}, ${orgName}. ${car} (contrat ${r.number}) devait être rendu le ${dmy(r.end)} à ${hhmm(r.end)} et nous restons sans nouvelles. Merci de le ramener aujourd'hui ou de nous appeler immédiatement. Sans réponse, nous engagerons la procédure prévue au contrat, plainte comprise.${call}`,
    contact: sc ? `Bonjour ${sc.name}, c'est ${orgName}. ${c?.name ?? 'Notre client'} vous a indiqué comme contact. Il loue chez nous ${car}, qui devait être rendu le ${dmy(r.end)} à ${hhmm(r.end)}, et nous n'arrivons pas à le joindre. Pouvez-vous lui demander de nous rappeler au plus vite ?${call}` : null,
  };
}

/** Faits à reprendre dans le dossier de plainte, dans l'ordre chronologique. */
export function complaintTimeline(r: Reservation, log: OverdueEntry[], departureAt: string | null) {
  const facts: { at: string; text: string }[] = [];
  facts.push({ at: departureAt ?? r.start, text: `Remise du véhicule au client (contrat ${r.number})${r.mileageOut != null ? `, compteur à ${r.mileageOut.toLocaleString('fr-FR')} km` : ''}.` });
  facts.push({ at: r.end, text: 'Heure de retour prévue au contrat. Le véhicule n’a pas été rendu.' });
  for (const e of [...log].sort((a, b) => a.at.localeCompare(b.at))) {
    const reach = e.reached === true ? ' La personne a répondu.' : e.reached === false ? ' Sans réponse.' : '';
    facts.push({ at: e.at, text: `${OVERDUE_ACTION_LABEL[e.action]}.${reach}${e.note ? ` ${e.note}` : ''}` });
  }
  return facts;
}

/** Ajoute une entrée au journal, en refusant une note trop longue. */
export function addOverdueEntry(log: OverdueEntry[] | null | undefined, e: OverdueEntry): OverdueEntry[] {
  const note = e.note?.trim() ? e.note.trim().slice(0, 500) : null;
  return [...(log ?? []), { ...e, note }].slice(-100);
}
