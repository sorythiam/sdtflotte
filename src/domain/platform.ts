// Console de l'équipe Yoon Fleet : inscriptions, essais et appels d'onboarding.
// Lancement 100 % digital : chaque loueur inscrit est rappelé pour l'aider à démarrer.

export type FollowStatus = 'a_appeler' | 'injoignable' | 'rappeler' | 'onboarde' | 'perdu';

export const FOLLOW_LABEL: Record<FollowStatus, string> = {
  a_appeler: 'À appeler',
  injoignable: 'Injoignable',
  rappeler: 'À rappeler',
  onboarde: 'Accompagné',
  perdu: 'Perdu',
};

export interface SignupRow {
  orgId: string;
  activite?: import('./types').Activite | null;
  fleetMode?: string | null;
  name: string;
  country: string;
  currency?: string; // XOF, XAF, GNF, MRU
  createdAt: string | null;
  plan: string;
  trialEndsAt: string | null;
  paidUntil: string | null;
  contactName: string | null;
  contactPhone: string | null;
  adminEmail: string | null;
  signupSource: string | null;
  vehicles: number;
  clients: number;
  reservations: number;
  members: number;
  lastActivity: string | null;
  status: FollowStatus;
  note: string | null;
  nextCall: string | null;
  followupAt: string | null;
  waOptin?: boolean; // a coché l'accord WhatsApp à l'inscription
  waSteps?: number[]; // messages WhatsApp d'accueil déjà envoyés (0 bienvenue, 1 J+2, 2 J+7)
}

/** Où en est le loueur : du simple compte créé jusqu'à l'abonnement payé. */
export type Stage = 'inscrit' | 'flotte' | 'location' | 'payant';

export const STAGE_LABEL: Record<Stage, string> = {
  inscrit: 'Inscrit',
  flotte: 'Flotte saisie',
  location: 'Première location',
  payant: 'Payant',
};

export function stageOf(r: Pick<SignupRow, 'vehicles' | 'reservations' | 'paidUntil'>, now: Date): Stage {
  if (r.paidUntil && Date.parse(r.paidUntil) > now.getTime()) return 'payant';
  if (r.reservations > 0) return 'location';
  if (r.vehicles > 0) return 'flotte';
  return 'inscrit';
}

/** Heures écoulées depuis l'inscription (null si inconnue). */
export function hoursSince(iso: string | null, now: Date): number | null {
  return iso ? Math.max(0, Math.floor((now.getTime() - Date.parse(iso)) / 3600000)) : null;
}

/** Jours d'essai restants (négatif = essai terminé). */
export function trialDaysLeft(r: Pick<SignupRow, 'trialEndsAt'>, now: Date): number | null {
  return r.trialEndsAt ? Math.ceil((Date.parse(r.trialEndsAt) - now.getTime()) / 86400000) : null;
}

/**
 * Qui appeler en premier : les nouveaux inscrits pas encore appelés (le plus récent d'abord,
 * l'idéal est dans l'heure), puis les rappels du jour, puis les essais qui finissent bientôt
 * sans première location.
 */
export function callPriority(r: SignupRow, now: Date): number {
  const stage = stageOf(r, now);
  if (stage === 'payant' || r.status === 'perdu') return 0;
  const today = now.toISOString().slice(0, 10);
  if (r.status === 'a_appeler') return 300 - Math.min(200, hoursSince(r.createdAt, now) ?? 200);
  if ((r.status === 'rappeler' || r.status === 'injoignable') && (!r.nextCall || r.nextCall <= today)) return 150;
  const left = trialDaysLeft(r, now);
  if (left !== null && left >= 0 && left <= 7 && stage !== 'location') return 120 - left;
  return 10;
}

export interface Funnel {
  signups: number;
  called: number; // joints au moins une fois (accompagné)
  fleet: number; // au moins un véhicule
  firstRental: number; // au moins une réservation
  paying: number;
}

/** Entonnoir sur les inscriptions des `days` derniers jours. */
export function funnel(rows: SignupRow[], now: Date, days = 30): Funnel {
  const since = now.getTime() - days * 86400000;
  const recent = days === Infinity ? rows : rows.filter((r) => r.createdAt && Date.parse(r.createdAt) >= since);
  const st = recent.map((r) => stageOf(r, now));
  return {
    signups: recent.length,
    called: recent.filter((r) => r.status === 'onboarde').length,
    fleet: st.filter((s) => s !== 'inscrit').length,
    firstRental: st.filter((s) => s === 'location' || s === 'payant').length,
    paying: st.filter((s) => s === 'payant').length,
  };
}

export const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);

/** Premier message WhatsApp au gérant, avant ou après l'appel. */
export function welcomeMessage(r: Pick<SignupRow, 'contactName' | 'name'>, agent: string): string {
  const first = (r.contactName ?? '').trim().split(/\s+/)[0];
  return [
    `Bonjour${first ? ` ${first}` : ''}, ici ${agent} de Yoon Fleet.`,
    `Merci d'avoir créé l'espace ${r.name}. Je vous accompagne pour démarrer : en 20 minutes au téléphone, on saisit vos véhicules et on fait votre première réservation ensemble.`,
    `Quel moment vous arrange aujourd'hui ou demain ?`,
  ].join('\n');
}

/** Messages WhatsApp d'accueil, envoyés à la main depuis la console : bienvenue, J+2, J+7. */
export type WaStep = 0 | 1 | 2;
export const WA_STEP_LABEL: Record<WaStep, string> = { 0: 'Bienvenue', 1: 'Relance J+2', 2: 'Relance J+7' };

/**
 * Le message WhatsApp à envoyer aujourd'hui à cet inscrit, ou null.
 * Bienvenue dès l'inscription ; J+2 s'il n'a toujours aucun véhicule ; J+7 s'il n'a encore fait
 * aucune location et que son essai court encore. Rien pour un payant, un perdu ou un loueur déjà accompagné.
 */
export function waDue(r: SignupRow, now: Date): WaStep | null {
  if (!r.contactPhone || r.status === 'perdu' || r.status === 'onboarde' || stageOf(r, now) === 'payant') return null;
  const sent = new Set(r.waSteps ?? []);
  const h = hoursSince(r.createdAt, now) ?? 0;
  const left = trialDaysLeft(r, now);
  if (left !== null && left < 0) return null;
  if (!sent.has(0)) return h < 24 * 7 ? 0 : null;
  if (!sent.has(1) && h >= 48 && r.vehicles === 0) return 1;
  if (!sent.has(2) && h >= 24 * 7 && r.reservations === 0) return 2;
  return null;
}

/** Texte du message d'accueil de l'étape (bienvenue : le message de l'appel). */
export function waMessage(step: WaStep, r: SignupRow, agent: string, now: Date): string {
  if (step === 0) return welcomeMessage(r, agent);
  const first = (r.contactName ?? '').trim().split(/\s+/)[0];
  const hi = `Bonjour${first ? ` ${first}` : ''}, ici ${agent} de Yoon Fleet.`;
  if (step === 1) return `${hi}\nAvez-vous pu ajouter vos véhicules dans votre espace ${r.name} ? Répondez à ce message, on le fait ensemble en 15 minutes.`;
  const left = Math.max(0, trialDaysLeft(r, now) ?? 0);
  return `${hi}\nIl vous reste ${left} jour${left > 1 ? 's' : ''} d'essai gratuit. Une première location enregistrée suffit pour voir l'acompte Wave, le contrat et l'état des lieux en photos. On vous aide ? Répondez simplement à ce message.`;
}

/** Source publicitaire lisible : « facebook / lancement-dec ». */
export function sourceLabel(s: string | null): string {
  return s ? s.replace(/\|/g, ' / ') : 'Directe';
}

/** Lit utm_source et utm_campaign de l'adresse (publicité d'origine), au format « source|campagne ». */
export function utmFrom(search: string): string | null {
  const p = new URLSearchParams(search);
  const src = (p.get('utm_source') ?? '').trim().slice(0, 40);
  const camp = (p.get('utm_campaign') ?? '').trim().slice(0, 60);
  if (!src && !camp) return null;
  return [src || 'inconnu', camp].filter(Boolean).join('|');
}

// ——— Tableau de bord de la console : toutes les périodes, pas seulement les 30 derniers jours ———

export type Period = 7 | 30 | 90 | 365 | 'tout';
export const PERIOD_LABEL: Record<string, string> = { 7: '7 jours', 30: '30 jours', 90: '90 jours', 365: '12 mois', tout: 'Depuis le début' };

export interface Breakdown { key: string; count: number; paying: number }
export interface Bucket { start: string; count: number }

export interface PlatformStats {
  // Inscriptions de la période et comparaison avec la période précédente de même durée
  signups: number;
  previous: number | null;
  funnel: Funnel;
  bySource: Breakdown[];
  byCountry: Breakdown[];
  series: Bucket[]; // par semaine (ou par mois au-delà de 26 semaines)
  seriesUnit: 'semaine' | 'mois';
  // État de la base aujourd'hui, toutes inscriptions confondues
  total: number;
  paying: number;
  trials: number; // essais en cours
  trialsEnding7: number; // essais qui finissent dans les 7 jours, sans paiement
  expired: number; // essais finis sans paiement
  lost: number;
  active7: number; // au moins une réservation créée dans les 7 derniers jours
  dormant: number; // inscrits depuis 7 jours ou plus, sans aucune activité
  vehicles: number;
  reservations: number;
  mrr: number; // revenu mensuel estimé des payants (FCFA HT, tarif annuel ramené au mois)
  arpa: number | null; // revenu mensuel moyen par payant
  conversion: number; // payants / inscrits arrivés au bout de leur essai
}

function group(rows: SignupRow[], keyOf: (r: SignupRow) => string, now: Date): Breakdown[] {
  const m = new Map<string, Breakdown>();
  for (const r of rows) {
    const k = keyOf(r);
    const b = m.get(k) ?? { key: k, count: 0, paying: 0 };
    b.count++;
    if (stageOf(r, now) === 'payant') b.paying++;
    m.set(k, b);
  }
  return [...m.values()].sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

/** Début de semaine (lundi, UTC) ou de mois d'une date, au format AAAA-MM-JJ. */
function bucketStart(t: number, unit: 'semaine' | 'mois'): string {
  const d = new Date(t);
  if (unit === 'mois') return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
  const day = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day)).toISOString().slice(0, 10);
}

export function platformStats(rows: SignupRow[], now: Date, period: Period, mrrOf: (r: SignupRow) => number): PlatformStats {
  const t = now.getTime();
  const created = (r: SignupRow) => (r.createdAt ? Date.parse(r.createdAt) : NaN);
  const dated = rows.filter((r) => !Number.isNaN(created(r)));
  const first = dated.reduce((m, r) => Math.min(m, created(r)), t);
  const days = period === 'tout' ? Math.max(1, Math.ceil((t - first) / 86400000)) : period;
  const since = period === 'tout' ? -Infinity : t - days * 86400000;
  const inPeriod = period === 'tout' ? rows : dated.filter((r) => created(r) >= since);
  const previous = period === 'tout' ? null : dated.filter((r) => created(r) >= since - days * 86400000 && created(r) < since).length;

  const unit: 'semaine' | 'mois' = days > 26 * 7 ? 'mois' : 'semaine';
  const counts = new Map<string, number>();
  for (const r of inPeriod) if (!Number.isNaN(created(r))) counts.set(bucketStart(created(r), unit), (counts.get(bucketStart(created(r), unit)) ?? 0) + 1);
  // Toutes les semaines (ou mois) de la période, même vides
  const series: Bucket[] = [];
  const startT = period === 'tout' ? first : since;
  let cur = bucketStart(startT, unit);
  const last = bucketStart(t, unit);
  for (let guard = 0; guard < 120; guard++) {
    series.push({ start: cur, count: counts.get(cur) ?? 0 });
    if (cur >= last) break;
    const d = new Date(cur + 'T00:00:00Z');
    cur = unit === 'mois' ? new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 10) : new Date(d.getTime() + 7 * 86400000).toISOString().slice(0, 10);
  }

  const st = rows.map((r) => stageOf(r, now));
  const payingRows = rows.filter((_, i) => st[i] === 'payant');
  const left = (r: SignupRow) => trialDaysLeft(r, now);
  const trials = rows.filter((r, i) => st[i] !== 'payant' && r.status !== 'perdu' && (left(r) ?? 1) >= 0);
  const ended = rows.filter((r, i) => st[i] === 'payant' || (left(r) !== null && left(r)! < 0));
  const mrr = payingRows.reduce((a, r) => a + mrrOf(r), 0);
  const f = funnel(inPeriod, now, Infinity);

  return {
    signups: inPeriod.length,
    previous,
    funnel: f,
    bySource: group(inPeriod, (r) => sourceLabel(r.signupSource), now),
    byCountry: group(inPeriod, (r) => r.country || '—', now),
    series,
    seriesUnit: unit,
    total: rows.length,
    paying: payingRows.length,
    trials: trials.length,
    trialsEnding7: trials.filter((r) => (left(r) ?? 99) <= 7).length,
    expired: rows.filter((r, i) => st[i] !== 'payant' && left(r) !== null && left(r)! < 0).length,
    lost: rows.filter((r) => r.status === 'perdu').length,
    active7: rows.filter((r) => r.lastActivity && t - Date.parse(r.lastActivity) <= 7 * 86400000).length,
    dormant: rows.filter((r) => r.reservations === 0 && r.vehicles === 0 && (hoursSince(r.createdAt, now) ?? 0) >= 24 * 7).length,
    vehicles: rows.reduce((a, r) => a + r.vehicles, 0),
    reservations: rows.reduce((a, r) => a + r.reservations, 0),
    mrr,
    arpa: payingRows.length ? Math.round(mrr / payingRows.length) : null,
    conversion: pct(payingRows.length, ended.length),
  };
}
