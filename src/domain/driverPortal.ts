// Espace chauffeur par lien : le chauffeur VTC voit le même solde que le propriétaire, ses reçus,
// ses retenues et, en location-vente, ce qu'il reste à payer. Lecture seule, sans compte.

import type { Expense, VtcAdjustment, VtcContract, VtcPayment } from './types';

export interface DriverPortalInfo {
  org: { name: string; phone: string; country: string; currency?: string; wave: string; orangeMoney: string };
  driver: { name: string };
  vehicle: { label: string; plate: string };
  contract: VtcContract;
  payments: VtcPayment[];
  adjustments: VtcAdjustment[];
  expenses: Expense[];
}

/** Jeton du lien : 32 octets aléatoires en hexadécimal (64 caractères). */
export function newPortalToken(): string {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export const driverPortalUrl = (origin: string, token: string) => `${origin.replace(/\/$/, '')}/ch/${token}`;

/** Message WhatsApp qui envoie le lien au chauffeur. */
export function driverPortalMessage(driverName: string, orgName: string, url: string): string {
  return `Bonjour ${driverName}, c'est ${orgName}. Voici votre espace chauffeur : vos versements, vos reçus, ce que vous devez aujourd'hui et ce qui reste. Gardez ce lien pour vous, il est personnel : ${url}`;
}

const toCamel = (k: string) => k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
/** Lignes renvoyées par la base (snake_case) vers les types de l'application. */
export function camelRows<T>(rows: Record<string, unknown>[] | null | undefined): T[] {
  return (rows ?? []).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [toCamel(k), v])) as T);
}
