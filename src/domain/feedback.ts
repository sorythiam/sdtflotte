import { TRIAL_DAYS } from './saas';
// Avis des loueurs. Deux mesures classiques :
// - adéquation produit-marché (PMF) : part de « très déçu » si Yoon Fleet disparaissait ;
//   au-delà de 40 %, le produit a trouvé son marché ;
// - recommandation (NPS) : % de 9-10 moins % de 0-6, de -100 à +100 ;
// - satisfaction (CSAT) : part de 4 et 5 sur une note de 1 à 5.
// Les messages libres sont classés par thème et par tonalité, sans service externe.

export type Pmf = 'tres_decu' | 'un_peu_decu' | 'pas_decu';

export const PMF_LABEL: Record<Pmf, string> = {
  tres_decu: 'Très déçu',
  un_peu_decu: 'Un peu déçu',
  pas_decu: 'Pas déçu',
};

export interface FeedbackInput {
  pmf: Pmf | null;
  nps: number | null;
  csat?: number | null; // 1 à 5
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
  if (f.csat !== null && f.csat !== undefined && !(Number.isInteger(f.csat) && f.csat >= 1 && f.csat <= 5)) return 'Choisissez une satisfaction de 1 à 5.';
  if ((f.message ?? '').length > 2000) return 'Votre message dépasse 2 000 caractères.';
  if (!f.pmf && f.nps === null && (f.csat ?? null) === null && !(f.message ?? '').trim()) return 'Répondez à au moins une question.';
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
  const started = Date.parse(trialEndsAt) - TRIAL_DAYS * 86400000;
  return now.getTime() - started >= 10 * 86400000;
}

export const CSAT_LABEL: Record<number, string> = { 1: 'Pas du tout', 2: 'Peu', 3: 'Moyennement', 4: 'Satisfait', 5: 'Très satisfait' };
/** Repère courant d'un bon score de satisfaction. */
export const CSAT_TARGET = 80;

/** Part de 4 et 5, une note par entreprise (la plus récente). */
export function csatScore(rows: FeedbackRow[]): { pct: number | null; answered: number } {
  const latest = new Map<string, number>();
  for (const r of [...rows].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) if (r.csat) latest.set(r.orgId, r.csat);
  const notes = [...latest.values()];
  if (!notes.length) return { pct: null, answered: 0 };
  return { pct: Math.round((notes.filter((n) => n >= 4).length / notes.length) * 100), answered: notes.length };
}

// ---------- analyse des messages

export type Theme = 'bug' | 'fonction' | 'prix' | 'prise_en_main' | 'paiement' | 'mobile' | 'support' | 'eloge';

export const THEME_LABEL: Record<Theme, string> = {
  bug: 'Bug, lenteur',
  fonction: 'Fonction demandée',
  prix: 'Prix',
  prise_en_main: 'Prise en main',
  paiement: 'Paiements, factures',
  mobile: 'Téléphone, connexion',
  support: 'Support',
  eloge: 'Compliment',
};

// Racines sans accents, cherchées dans le message mis en minuscules et sans accents.
const THEME_WORDS: Record<Theme, string[]> = {
  bug: ['bug', 'erreur', 'plante', 'bloque', 'marche pas', 'fonctionne pas', 'ne marche', 'lent', 'impossible', 'crash', 'disparu', 'probleme'],
  fonction: ['il manque', 'manque', 'ajouter', 'ajout', 'j\'aimerais', 'il faudrait', 'pourriez', 'possibilite', 'rappel', 'option', 'souhaite', 'besoin de', 'serait bien'],
  prix: ['prix', 'cher', 'tarif', 'cout', 'abonnement', 'remise', 'reduction', 'gratuit'],
  prise_en_main: ['complique', 'difficile', 'comprendre', 'formation', 'import', 'excel=', 'saisie', 'prise en main', 'perdu', 'tutoriel', 'pas clair'],
  paiement: ['wave', 'orange money', 'mobile money', 'acompte', 'caution', 'facture', 'paiement', 'encaiss', 'tva'],
  mobile: ['telephone', 'mobile', 'appli', 'hors connexion', 'reseau', 'connexion', 'internet', 'ecran'],
  support: ['support', 'conseiller', 'assistance', 'reponse', 'aide=', 'whatsapp', 'injoignable'],
  eloge: ['merci', 'super', 'top=', 'bravo', 'pratique', 'sauve', 'genial', 'excellent', 'parfait', 'facile', 'gain de temps'],
};

const NEGATIVE = ['pas content', 'decu', 'nul=', 'mauvais', 'probleme', 'bug', 'erreur', 'lent', 'complique', 'cher', 'impossible', 'perdu'];
const POSITIVE = ['merci', 'super', 'top=', 'bravo', 'pratique', 'genial', 'excellent', 'parfait', 'facile', 'sauve', 'content'];

const plain = (t: string) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’`]/g, "'");

/**
 * Le mot (ou la racine) commence à une frontière : « lent » trouve « lenteur », pas « excellent ».
 * Un mot suivi de « = » doit aussi finir là : « excel= » ne trouve pas « excellent ».
 */
const has = (t: string, w: string) => {
  const whole = w.endsWith('=');
  const word = (whole ? w.slice(0, -1) : w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${word}${whole ? '($|[^a-z0-9])' : ''}`).test(t);
};

/** Thèmes abordés par un message (aucun si vide). */
export function themesOf(message: string | null | undefined): Theme[] {
  const t = plain(message ?? '');
  if (!t.trim()) return [];
  return (Object.keys(THEME_WORDS) as Theme[]).filter((k) => THEME_WORDS[k].some((w) => has(t, w)));
}

export type Tone = 'positif' | 'neutre' | 'negatif';

/** Tonalité d'un avis : les notes d'abord, les mots du message à défaut. */
export function toneOf(r: Pick<FeedbackRow, 'pmf' | 'nps' | 'csat' | 'message'>): Tone {
  let score = 0;
  if (r.csat) score += r.csat >= 4 ? 1 : r.csat <= 2 ? -1 : 0;
  if (r.nps !== null && r.nps !== undefined) score += r.nps >= 9 ? 1 : r.nps <= 6 ? -1 : 0;
  if (r.pmf === 'tres_decu') score += 1;
  if (r.pmf === 'pas_decu') score -= 1;
  const t = plain(r.message ?? '');
  if (t) score += POSITIVE.filter((w) => has(t, w)).length > 0 ? 1 : 0;
  if (t) score -= NEGATIVE.filter((w) => has(t, w)).length > 0 ? 1 : 0;
  return score > 0 ? 'positif' : score < 0 ? 'negatif' : 'neutre';
}

/** Nombre d'avis par thème, du plus cité au moins cité. */
export function themeCounts(rows: Pick<FeedbackRow, 'message'>[]): { theme: Theme; count: number }[] {
  const n = new Map<Theme, number>();
  for (const r of rows) for (const th of themesOf(r.message)) n.set(th, (n.get(th) ?? 0) + 1);
  return [...n.entries()].map(([theme, count]) => ({ theme, count })).sort((a, b) => b.count - a.count);
}
