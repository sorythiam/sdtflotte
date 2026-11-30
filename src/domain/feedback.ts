// Avis des loueurs. Deux mesures classiques :
// - adéquation produit-marché (PMF) : part de « très déçu » si Yoon Fleet disparaissait ;
//   au-delà de 40 %, le produit a trouvé son marché ;
// - recommandation (NPS) : % de 9-10 moins % de 0-6, de -100 à +100.

export type Pmf = 'tres_decu' | 'un_peu_decu' | 'pas_decu';

export const PMF_LABEL: Record<Pmf, string> = {
  tres_decu: 'Très déçu',
  un_peu_decu: 'Un peu déçu',
  pas_decu: 'Pas déçu',
};

export interface FeedbackInput {
  pmf: Pmf | null;
  nps: number | null;
  message: string | null;
  page: string | null;
}

export interface FeedbackRow extends FeedbackInput {
  id: string;
  orgId: string;
  orgName: string;
  country: string;
  email: string | null;
  createdAt: string;
}

/** Seuil reconnu d'adéquation produit-marché. */
export const PMF_TARGET = 40;

export function validateFeedback(f: FeedbackInput): string | null {
  if (f.nps !== null && !(Number.isInteger(f.nps) && f.nps >= 0 && f.nps <= 10)) return 'Choisissez une note de 0 à 10.';
  if ((f.message ?? '').length > 2000) return 'Votre message dépasse 2 000 caractères.';
  if (!f.pmf && f.nps === null && !(f.message ?? '').trim()) return 'Répondez à au moins une question.';
  return null;
}

/** Part de « très déçu » parmi ceux qui ont répondu à la question, une réponse par entreprise (la plus récente). */
export function pmfScore(rows: FeedbackRow[]): { pct: number | null; answered: number } {
  const latest = new Map<string, Pmf>();
  for (const r of [...rows].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) if (r.pmf) latest.set(r.orgId, r.pmf);
  const n = latest.size;
  if (!n) return { pct: null, answered: 0 };
  const very = [...latest.values()].filter((v) => v === 'tres_decu').length;
  return { pct: Math.round((very / n) * 100), answered: n };
}

/** Score de recommandation, une note par entreprise (la plus récente). */
export function npsScore(rows: FeedbackRow[]): { score: number | null; answered: number } {
  const latest = new Map<string, number>();
  for (const r of [...rows].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) if (r.nps !== null && r.nps !== undefined) latest.set(r.orgId, r.nps);
  const notes = [...latest.values()];
  if (!notes.length) return { score: null, answered: 0 };
  const pro = notes.filter((n) => n >= 9).length;
  const det = notes.filter((n) => n <= 6).length;
  return { score: Math.round(((pro - det) / notes.length) * 100), answered: notes.length };
}

/** Invitation à donner son avis : après 10 jours d'utilisation, puis plus jamais une fois répondu ou fermée. */
export function shouldAskFeedback(trialEndsAt: string | null | undefined, now: Date, dismissed: boolean): boolean {
  if (dismissed || !trialEndsAt) return false;
  const started = Date.parse(trialEndsAt) - 30 * 86400000;
  return now.getTime() - started >= 10 * 86400000;
}
