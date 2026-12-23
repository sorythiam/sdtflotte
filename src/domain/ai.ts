// Copilote Yoon Fleet : saisie par message ou par la voix, lecture des photos, import du cahier.
// Partagé entre l'application et la fonction serveur ai-assist. L'IA propose, l'humain confirme :
// rien n'est enregistré sans « Confirmer ». Ce module ne fait aucun appel réseau.

import type { Cell } from './importer';
import type { Plan } from './types';

export type AiMode = 'saisie' | 'photo' | 'import' | 'rediger' | 'etat';
export type ImportKind = 'vehicles' | 'clients' | 'drivers';

export interface AiImage { mediaType: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf'; data: string } // base64

export interface AiRequest {
  orgId: string;
  mode: AiMode;
  text?: string;
  images?: AiImage[];
  importKind?: ImportKind;
  today: string; // AAAA-MM-JJ, jour local du gérant
  /** rediger : consigne (« plus court », « plus ferme », « réponds à cette demande »…) */
  instruction?: string;
  /** etat : nombre de photos du départ ; les suivantes sont celles du retour */
  departCount?: number;
}

export type ActionType = 'versement_vtc' | 'depense' | 'kilometrage' | 'echeance' | 'permis' | 'reservation' | 'question';
export type DocKey = 'assurance' | 'visite' | 'vignette' | 'licence' | 'carte_taxi';
export type PayMethod = 'especes' | 'wave' | 'orange_money' | 'free_money' | 'carte' | 'virement' | 'cheque';

export interface AiAction {
  type: ActionType;
  confidence: 'haute' | 'moyenne' | 'basse';
  note?: string | null;
  // versement VTC
  contractId?: string | null;
  amount?: number | null;
  method?: PayMethod | null;
  date?: string | null; // AAAA-MM-JJ
  reference?: string | null;
  // dépense, plein, kilométrage, échéance
  vehicleId?: string | null;
  expenseKind?: string | null;
  label?: string | null;
  liters?: number | null;
  mileage?: number | null;
  chargedTo?: 'proprietaire' | 'chauffeur' | null;
  document?: DocKey | null;
  expiry?: string | null;
  // permis (chauffeur ou client)
  driverId?: string | null;
  clientId?: string | null;
  licenseNumber?: string | null;
  // réservation (ouvre le formulaire prérempli)
  clientName?: string | null;
  clientPhone?: string | null;
  start?: string | null; // AAAA-MM-JJTHH:MM, heure locale
  end?: string | null;
  withDriver?: boolean | null;
  // question à poser au gérant quand l'IA ne peut pas trancher
  question?: string | null;
}

export interface AiResult {
  summary: string;
  actions: AiAction[];
}

export interface AiImportResult {
  summary: string;
  rows: Record<string, string | number | null>[];
}

export interface AiDamage { zone: string; description: string; severity: 'leger' | 'moyen' | 'important'; photo: number | null }
export interface AiInspection { summary: string; damages: AiDamage[]; uncertain: string | null }

export interface AiResponse {
  logId: string | null; result?: AiResult; imported?: AiImportResult; draft?: string; inspection?: AiInspection; error?: string; remaining?: number;
}

// ---------------------------------------------------------------- contexte envoyé au modèle

export interface AiContext {
  vehicles: { id: string; plate: string; brand: string; model: string; mileage: number }[];
  drivers: { id: string; name: string; phone: string }[];
  clients: { id: string; name: string; phone: string }[];
  contracts: { id: string; number: string; driverId: string; vehicleId: string; dailyAmount: number }[];
}

/** Contexte compact : le minimum pour reconnaître un véhicule, un chauffeur ou un client. */
export function contextText(ctx: AiContext): string {
  const v = ctx.vehicles.map((x) => `${x.id} | ${x.plate} | ${x.brand} ${x.model} | ${x.mileage} km`).join('\n');
  const d = ctx.drivers.map((x) => `${x.id} | ${x.name} | ${x.phone}`).join('\n');
  const c = ctx.contracts.map((x) => {
    const dr = ctx.drivers.find((y) => y.id === x.driverId)?.name ?? '?';
    const ve = ctx.vehicles.find((y) => y.id === x.vehicleId)?.plate ?? '?';
    return `${x.id} | ${x.number} | ${dr} | ${ve} | ${x.dailyAmount}/jour`;
  }).join('\n');
  const cl = ctx.clients.slice(0, 300).map((x) => `${x.id} | ${x.name} | ${x.phone}`).join('\n');
  return [
    `VÉHICULES (id | immatriculation | modèle | compteur)\n${v || 'aucun'}`,
    `CHAUFFEURS (id | nom | téléphone)\n${d || 'aucun'}`,
    `CONTRATS VTC ACTIFS (id | numéro | chauffeur | véhicule | versement)\n${c || 'aucun'}`,
    `CLIENTS (id | nom | téléphone)\n${cl || 'aucun'}`,
  ].join('\n\n');
}

// ---------------------------------------------------------------- consignes

const COMMON = `Tu es le copilote de Yoon Fleet, logiciel de gestion de flotte et de location de véhicules en Afrique de l'Ouest (Sénégal surtout). Montants en francs CFA, sans décimales. « 10 000 », « 10 mille », « 10k » = 10000. « Wave », « OM » = Orange Money, « cash » = espèces. Tu ne fais que proposer : le gérant confirme chaque proposition. N'invente jamais d'identifiant : utilise uniquement les id listés, sinon laisse le champ vide et pose une question. Les dates sont au format AAAA-MM-JJ ; « hier », « lundi » se calculent depuis la date du jour. Réponds en français simple.`;

export function systemPrompt(mode: AiMode, today: string, importKind?: ImportKind): string {
  if (mode === 'rediger') {
    return `${COMMON}

Date du jour : ${today}.
Le gérant te donne un message à envoyer (WhatsApp ou SMS) à un client, un chauffeur ou un propriétaire, et une consigne. Réécris-le avec l'outil « rediger » : même sens, mêmes montants, dates et noms, aucune promesse ni information ajoutée. Ton chaleureux et professionnel, phrases courtes, tutoiement seulement s'il est déjà dans le brouillon, 600 caractères au plus, pas d'émoji sauf s'il y en a dans le brouillon.`;
  }
  if (mode === 'etat') {
    return `${COMMON}

Le gérant compare l'état d'un véhicule au départ et au retour d'une location. Les premières photos sont celles du départ, les suivantes celles du retour (le message précise combien). Avec l'outil « etat », liste seulement les dégâts visibles au retour qui n'apparaissent pas au départ : zone (ex. pare-choc avant droit), description courte, gravité (leger, moyen, important) et numéro de la photo du retour qui le montre (1 = première photo du retour). Si les angles ou la lumière ne permettent pas de comparer une zone, dis-le dans « uncertain ». N'invente rien : en cas de doute, ne le classe pas comme dégât. Le gérant vérifie toujours lui-même.`;
  }
  if (mode === 'saisie') {
    return `${COMMON}

Date du jour : ${today}.
Le gérant dicte ou écrit une ou plusieurs opérations. Pour chacune, propose une action avec l'outil « proposer » :
- versement_vtc : un chauffeur VTC a versé de l'argent (contractId du contrat actif du chauffeur, amount, method, date).
- depense : carburant, réparation, pièces, pneus, assurance, taxes, amende, péage, lavage, autre (vehicleId, expenseKind parmi carburant, reparation, pieces, pneus, assurance, taxes, amende, peage, lavage, autre ; amount ; liters pour un plein ; mileage si donné ; chargedTo « chauffeur » seulement si le gérant le dit).
- kilometrage : nouveau compteur d'un véhicule (vehicleId, mileage).
- echeance : nouvelle date d'assurance, visite technique, vignette, licence de transport ou carte de taxi (vehicleId, document, expiry).
- reservation : un client prend un véhicule (vehicleId, clientId si connu sinon clientName et clientPhone, start et end en AAAA-MM-JJTHH:MM, withDriver). Sans heure, prends 09:00.
- question : quand il manque une information indispensable (montant, véhicule, chauffeur ambigu…), une seule question courte.
Confiance : haute si tout est explicite, moyenne si tu as déduit un élément, basse si tu hésites.`;
  }
  if (mode === 'photo') {
    return `${COMMON}

Date du jour : ${today}.
Le gérant envoie la photo d'un document. Reconnais-le et propose les actions avec l'outil « proposer » :
- ticket ou reçu de carburant : depense avec expenseKind carburant, amount (total payé), liters, date, label = nom de la station ; vehicleId si l'immatriculation ou le texte du gérant l'indique.
- facture de garage, de pièces, de pneus, de lavage, de péage, amende : depense du bon type.
- compteur kilométrique (tableau de bord) : kilometrage avec mileage (nombre entier, sans les décimales du totaliseur partiel).
- attestation d'assurance, certificat de visite technique, vignette, licence de transport, carte de taxi : echeance avec document et expiry (date de fin de validité), vehicleId d'après l'immatriculation.
- carte grise : echeance seulement si une date de validité y figure, sinon question pour dire ce qui a été lu (immatriculation, marque, modèle, première mise en circulation).
- permis de conduire : permis avec licenseNumber et expiry (date de fin de validité), driverId ou clientId d'après le nom.
Si la photo est illisible ou n'est pas un document de flotte, une seule action question qui le dit.`;
  }
  const fields = importKind === 'clients'
    ? 'name (nom ou raison sociale), phone, kind (Particulier ou Entreprise), email, idNumber, licenseExpiry (JJ/MM/AAAA), address, city'
    : importKind === 'drivers'
      ? 'name, phone, licenseNumber, licenseCategory, licenseExpiry (JJ/MM/AAAA)'
      : 'plate (immatriculation), brand (marque), model (modèle), category (catégorie : Citadine, Berline, SUV, 4x4, Minibus, Utilitaire…), year, fuel (Essence, Diesel, Hybride, Électrique), mileage, insuranceExpiry, inspectionExpiry, vignetteExpiry (dates en JJ/MM/AAAA)';
  return `${COMMON}

Date du jour : ${today}.
Le gérant envoie la photo de son cahier, un tableau ou une liste copiée de WhatsApp. Recopie chaque ${importKind === 'clients' ? 'client' : importKind === 'drivers' ? 'chauffeur' : 'véhicule'} trouvé avec l'outil « importer », une ligne par élément, avec les champs : ${fields}. Laisse vide ce qui n'est pas écrit, n'invente rien. Corrige l'orthographe évidente des marques (Toyta → Toyota) et mets les immatriculations au format DK-1234-AB quand c'est clairement une plaque sénégalaise. Ignore les lignes barrées ou les totaux.`;
}

// ---------------------------------------------------------------- outils (réponse structurée)

const nullable = (t: string, extra: Record<string, unknown> = {}) => ({ type: [t, 'null'], ...extra });

export const PROPOSE_TOOL = {
  name: 'proposer',
  description: 'Propose au gérant les opérations à enregistrer. Il confirmera chacune.',
  input_schema: {
    type: 'object',
    required: ['summary', 'actions'],
    properties: {
      summary: { type: 'string', description: 'Une phrase qui résume ce que tu as compris.' },
      actions: {
        type: 'array',
        maxItems: 10,
        items: {
          type: 'object',
          required: ['type', 'confidence'],
          properties: {
            type: { type: 'string', enum: ['versement_vtc', 'depense', 'kilometrage', 'echeance', 'permis', 'reservation', 'question'] },
            confidence: { type: 'string', enum: ['haute', 'moyenne', 'basse'] },
            note: nullable('string'),
            contractId: nullable('string'), amount: nullable('number'),
            method: nullable('string', { enum: ['especes', 'wave', 'orange_money', 'free_money', 'carte', 'virement', 'cheque', null] }),
            date: nullable('string'), reference: nullable('string'),
            vehicleId: nullable('string'), expenseKind: nullable('string'), label: nullable('string'),
            liters: nullable('number'), mileage: nullable('number'),
            chargedTo: nullable('string', { enum: ['proprietaire', 'chauffeur', null] }),
            document: nullable('string', { enum: ['assurance', 'visite', 'vignette', 'licence', 'carte_taxi', null] }),
            expiry: nullable('string'), driverId: nullable('string'), clientId: nullable('string'), licenseNumber: nullable('string'),
            clientName: nullable('string'), clientPhone: nullable('string'), start: nullable('string'), end: nullable('string'),
            withDriver: nullable('boolean'), question: nullable('string'),
          },
        },
      },
    },
  },
} as const;

export const IMPORT_TOOL = {
  name: 'importer',
  description: 'Recopie les éléments trouvés, une ligne par élément.',
  input_schema: {
    type: 'object',
    required: ['summary', 'rows'],
    properties: {
      summary: { type: 'string', description: 'Ce que tu as trouvé, et ce qui était illisible.' },
      rows: { type: 'array', maxItems: 300, items: { type: 'object', additionalProperties: { type: ['string', 'number', 'null'] } } },
    },
  },
} as const;

export const REDIGER_TOOL = {
  name: 'rediger',
  description: 'Renvoie le message réécrit, prêt à envoyer.',
  input_schema: { type: 'object', required: ['text'], properties: { text: { type: 'string', maxLength: 1200 } } },
} as const;

export const ETAT_TOOL = {
  name: 'etat',
  description: 'Nouveaux dégâts constatés au retour par rapport au départ.',
  input_schema: {
    type: 'object',
    required: ['summary', 'damages'],
    properties: {
      summary: { type: 'string' },
      damages: {
        type: 'array', maxItems: 20,
        items: {
          type: 'object', required: ['zone', 'description', 'severity'],
          properties: {
            zone: { type: 'string' }, description: { type: 'string' },
            severity: { type: 'string', enum: ['leger', 'moyen', 'important'] }, photo: { type: ['number', 'null'] },
          },
        },
      },
      uncertain: { type: ['string', 'null'] },
    },
  },
} as const;

/** Constat de l'IA nettoyé : textes bornés, gravité connue, numéro de photo valide. */
export function sanitizeInspection(raw: unknown, returnCount: number): AiInspection {
  const r = (raw ?? {}) as { summary?: unknown; damages?: unknown; uncertain?: unknown };
  const damages = (Array.isArray(r.damages) ? r.damages : []).slice(0, 20).map((d: Record<string, unknown>) => ({
    zone: str(d.zone, 80) ?? 'Zone non précisée',
    description: str(d.description, 200) ?? '',
    severity: (['leger', 'moyen', 'important'].includes(String(d.severity)) ? d.severity : 'moyen') as AiDamage['severity'],
    photo: typeof d.photo === 'number' && d.photo >= 1 && d.photo <= returnCount ? Math.round(d.photo) : null,
  })).filter((d) => d.description);
  return { summary: str(r.summary, 400) ?? (damages.length ? 'Nouveaux dégâts possibles.' : 'Aucun nouveau dégât visible.'), damages, uncertain: str(r.uncertain, 400) };
}

// ---------------------------------------------------------------- contrôle des propositions

const EXPENSE_KINDS = ['carburant', 'reparation', 'pieces', 'pneus', 'assurance', 'taxes', 'amende', 'peage', 'lavage', 'autre'];
const METHODS: PayMethod[] = ['especes', 'wave', 'orange_money', 'free_money', 'carte', 'virement', 'cheque'];
const DOCS: DocKey[] = ['assurance', 'visite', 'vignette', 'licence', 'carte_taxi'];
const isDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
const isStamp = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s) && !Number.isNaN(Date.parse(s.slice(0, 16)));
const num = (n: unknown, max = 1e10) => (typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= max ? n : null);
const str = (s: unknown, max = 200) => (typeof s === 'string' && s.trim() ? s.trim().slice(0, max) : null);

/**
 * Nettoie la réponse du modèle : identifiants inconnus retirés, montants et dates vérifiés.
 * Une action à laquelle il manque l'essentiel devient une question, jamais une écriture.
 */
export function sanitizeResult(raw: unknown, ctx: AiContext, today: string): AiResult {
  const r = (raw ?? {}) as { summary?: unknown; actions?: unknown };
  const ids = {
    v: new Set(ctx.vehicles.map((x) => x.id)), d: new Set(ctx.drivers.map((x) => x.id)),
    c: new Set(ctx.clients.map((x) => x.id)), k: new Set(ctx.contracts.map((x) => x.id)),
  };
  const keep = (set: Set<string>, id: unknown) => (typeof id === 'string' && set.has(id) ? id : null);
  const out: AiAction[] = [];
  for (const a of (Array.isArray(r.actions) ? r.actions : []).slice(0, 10) as Record<string, unknown>[]) {
    const confidence = a.confidence === 'haute' || a.confidence === 'moyenne' ? a.confidence : 'basse';
    const base = { confidence, note: str(a.note, 300) } as AiAction;
    const ask = (q: string) => out.push({ type: 'question', confidence: 'basse', question: q });
    switch (a.type) {
      case 'versement_vtc': {
        const contractId = keep(ids.k, a.contractId);
        const amount = num(a.amount, 1e8);
        if (!contractId || !amount) { ask(str(a.question) ?? 'Pour quel chauffeur et quel montant ?'); break; }
        out.push({ ...base, type: 'versement_vtc', contractId, amount: Math.round(amount), method: METHODS.includes(a.method as PayMethod) ? (a.method as PayMethod) : 'especes', date: isDay(a.date) ? (a.date as string) : today, reference: str(a.reference, 80) });
        break;
      }
      case 'depense': {
        const vehicleId = keep(ids.v, a.vehicleId);
        const amount = num(a.amount, 1e9);
        if (!amount) { ask(str(a.question) ?? 'Quel est le montant de la dépense ?'); break; }
        out.push({
          ...base, type: 'depense', vehicleId, amount: Math.round(amount),
          expenseKind: EXPENSE_KINDS.includes(String(a.expenseKind)) ? String(a.expenseKind) : 'autre',
          date: isDay(a.date) ? (a.date as string) : today, label: str(a.label, 120),
          liters: num(a.liters, 2000) ? Math.round((a.liters as number) * 100) / 100 : null,
          mileage: num(a.mileage, 5e6) ? Math.round(a.mileage as number) : null,
          chargedTo: a.chargedTo === 'chauffeur' ? 'chauffeur' : null,
          confidence: vehicleId ? confidence : 'basse',
        });
        break;
      }
      case 'kilometrage': {
        const vehicleId = keep(ids.v, a.vehicleId);
        const mileage = num(a.mileage, 5e6);
        if (!mileage) { ask(str(a.question) ?? 'Quel kilométrage ?'); break; }
        out.push({ ...base, type: 'kilometrage', vehicleId, mileage: Math.round(mileage), confidence: vehicleId ? confidence : 'basse' });
        break;
      }
      case 'echeance': {
        const vehicleId = keep(ids.v, a.vehicleId);
        if (!DOCS.includes(a.document as DocKey) || !isDay(a.expiry)) { ask(str(a.question) ?? 'Quel document et quelle date de fin de validité ?'); break; }
        out.push({ ...base, type: 'echeance', vehicleId, document: a.document as DocKey, expiry: a.expiry as string, confidence: vehicleId ? confidence : 'basse' });
        break;
      }
      case 'permis': {
        const driverId = keep(ids.d, a.driverId);
        const clientId = driverId ? null : keep(ids.c, a.clientId);
        if (!isDay(a.expiry) && !str(a.licenseNumber)) { ask(str(a.question) ?? 'Le permis est-il lisible ?'); break; }
        out.push({ ...base, type: 'permis', driverId, clientId, licenseNumber: str(a.licenseNumber, 40), expiry: isDay(a.expiry) ? (a.expiry as string) : null, clientName: str(a.clientName, 120), confidence: driverId || clientId ? confidence : 'basse' });
        break;
      }
      case 'reservation': {
        out.push({
          ...base, type: 'reservation', vehicleId: keep(ids.v, a.vehicleId), clientId: keep(ids.c, a.clientId),
          clientName: str(a.clientName, 120), clientPhone: str(a.clientPhone, 30),
          start: isStamp(a.start) ? (a.start as string).slice(0, 16) : null, end: isStamp(a.end) ? (a.end as string).slice(0, 16) : null,
          withDriver: a.withDriver === true,
        });
        break;
      }
      case 'question':
        ask(str(a.question, 300) ?? 'Pouvez-vous préciser ?');
        break;
      default:
        break;
    }
  }
  return { summary: str(r.summary, 400) ?? (out.length ? 'Voici ce que j’ai compris.' : 'Je n’ai rien trouvé à enregistrer.'), actions: out };
}

// ---------------------------------------------------------------- import

export const IMPORT_TITLES: Record<ImportKind, Record<string, string>> = {
  vehicles: {
    plate: 'Immatriculation', brand: 'Marque', model: 'Modèle', category: 'Catégorie', year: 'Année', fuel: 'Carburant', mileage: 'Kilométrage',
    insuranceExpiry: 'Assurance valable jusqu’au', inspectionExpiry: 'Visite technique jusqu’au', vignetteExpiry: 'Vignette jusqu’au',
  },
  clients: {
    name: 'Nom ou raison sociale', phone: 'Téléphone', kind: 'Type (particulier ou entreprise)', email: 'Email', idNumber: 'N° pièce d’identité',
    licenseExpiry: 'Permis valable jusqu’au', address: 'Adresse', city: 'Ville',
  },
  drivers: { name: 'Nom', phone: 'Téléphone', licenseNumber: 'N° de permis', licenseCategory: 'Catégories', licenseExpiry: 'Permis valable jusqu’au' },
};

/** Lignes lues par l'IA → tableau au format du modèle d'import, pour réutiliser la revue habituelle. */
export function importRowsToSheet(kind: ImportKind, rows: Record<string, unknown>[]): Cell[][] {
  const titles = IMPORT_TITLES[kind];
  const keys = Object.keys(titles);
  return [
    keys.map((k) => titles[k]),
    ...rows.map((r) => keys.map((k) => {
      const v = r[k];
      return v === null || v === undefined ? '' : typeof v === 'number' ? v : String(v).trim();
    })),
  ];
}

// ---------------------------------------------------------------- quotas

/** Appels IA inclus par mois. Pro et essai : usage confortable ; Essentiel : quota réduit. */
export function aiQuota(plan: Plan, trial: boolean): number {
  if (trial) return 150;
  return plan === 'essentiel' ? 60 : plan === 'pro' ? 600 : 2000;
}

export const DOC_FIELD: Record<DocKey, 'insuranceExpiry' | 'inspectionExpiry' | 'vignetteExpiry' | 'transportLicenseExpiry' | 'taxiCardExpiry'> = {
  assurance: 'insuranceExpiry', visite: 'inspectionExpiry', vignette: 'vignetteExpiry', licence: 'transportLicenseExpiry', carte_taxi: 'taxiCardExpiry',
};
export const DOC_LABEL: Record<DocKey, string> = {
  assurance: 'Assurance', visite: 'Visite technique', vignette: 'Vignette', licence: 'Licence de transport', carte_taxi: 'Carte de taxi',
};
