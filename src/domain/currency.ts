// Devise de travail d'une entreprise, choisie à l'inscription. Tous les montants de
// l'application (tarifs, contrats, factures, rapports) sont saisis et affichés dans cette
// devise, sans conversion. Le XOF et le XAF ont la même valeur et s'affichent « FCFA ».

export type CurrencyCode = 'XOF' | 'XAF' | 'GNF' | 'MRU';

export interface CurrencyInfo {
  code: CurrencyCode;
  label: string; // ce qui suit chaque montant
  name: string; // nom proposé à l'inscription
  /** Pas d'arrondi des prix calculés (saisons, prix fondateur…). */
  step: number;
  /**
   * Prix Yoon Fleet dans cette devise pour 1 FCFA de la grille. Taux arrondis, à revoir
   * si le cours bouge beaucoup : 1 EUR = 655,957 FCFA ≈ 9 800 GNF ≈ 46 MRU.
   */
  saasRate: number;
  /** Pas d'arrondi des prix de la grille Yoon Fleet convertie. */
  saasStep: number;
  /** Paiement en ligne de l'abonnement possible (sinon : par le conseiller). */
  onlinePayment: boolean;
}

export const CURRENCIES: Record<CurrencyCode, CurrencyInfo> = {
  XOF: { code: 'XOF', label: 'FCFA', name: 'Franc CFA d’Afrique de l’Ouest (FCFA)', step: 100, saasRate: 1, saasStep: 1, onlinePayment: true },
  XAF: { code: 'XAF', label: 'FCFA', name: 'Franc CFA d’Afrique centrale (FCFA)', step: 100, saasRate: 1, saasStep: 1, onlinePayment: true },
  GNF: { code: 'GNF', label: 'GNF', name: 'Franc guinéen (GNF)', step: 1000, saasRate: 15, saasStep: 5000, onlinePayment: false },
  MRU: { code: 'MRU', label: 'MRU', name: 'Ouguiya mauritanien (MRU)', step: 10, saasRate: 0.07, saasStep: 50, onlinePayment: false },
};

const CENTRAL = ['CM', 'GA', 'CG', 'TD', 'CF', 'GQ'];

/** Devise proposée par défaut selon le pays. */
export function currencyForCountry(country: string): CurrencyCode {
  if (country === 'GN') return 'GNF';
  if (country === 'MR') return 'MRU';
  return CENTRAL.includes(country) ? 'XAF' : 'XOF';
}

/** Lit un code venu de la base ; les anciennes valeurs (« FCFA », vide) valent XOF. */
export function toCurrencyCode(v: string | null | undefined): CurrencyCode {
  return v && v in CURRENCIES ? (v as CurrencyCode) : 'XOF';
}

let current: CurrencyCode = 'XOF';

/** Devise de l'entreprise affichée ; fixée à l'ouverture de la session ou d'une page publique. */
export function setCurrency(code: string | null | undefined): void {
  current = toCurrencyCode(code);
}

export function currentCurrency(): CurrencyInfo {
  return CURRENCIES[current];
}

/** « FCFA », « GNF » ou « MRU ». */
export function cur(): string {
  return CURRENCIES[current].label;
}

/** Arrondit un prix calculé au pas de la devise courante. */
export function roundPrice(n: number): number {
  const s = CURRENCIES[current].step;
  return Math.round(n / s) * s;
}

/** Prix de la grille Yoon Fleet (en FCFA) converti dans une devise. */
export function saasPrice(fcfa: number, code: CurrencyCode): number {
  const c = CURRENCIES[code];
  if (c.saasRate === 1) return fcfa;
  return Math.max(c.saasStep, Math.round((fcfa * c.saasRate) / c.saasStep) * c.saasStep);
}
