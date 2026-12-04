// Import des relevés de cartes carburant (TotalEnergies, Shell, Vivo Energy, Oryx…), en Excel ou CSV.
// Chaque fournisseur a son format : on reconnaît les colonnes par leur nom, on rattache chaque ligne
// à un véhicule (immatriculation, sinon carte rattachée), et on écarte doublons et achats hors carburant.

import { normalizeHeader, normalizePlate, parseDate, type Cell, type ImportIssue, type ImportResult } from './importer';
import type { Expense, FuelCard, Vehicle } from './types';

interface Field {
  key: 'date' | 'amount' | 'liters' | 'card' | 'plate' | 'mileage' | 'station' | 'product' | 'ref';
  title: string;
  aliases: string[];
  example: string | number;
}

export const FUEL_FIELDS: Field[] = [
  { key: 'date', title: 'Date', aliases: ['date', 'datetransaction', 'dateoperation', 'datedelatransaction', 'datedelachat', 'dateheure', 'jour'], example: '15/11/2026' },
  { key: 'card', title: 'Carte', aliases: ['carte', 'numerocarte', 'ncarte', 'nocarte', 'numcarte', 'cardnumber', 'pan', 'badge'], example: '7890 1234 5678 4821' },
  { key: 'plate', title: 'Immatriculation', aliases: ['immatriculation', 'immat', 'plaque', 'matricule', 'vehicule', 'plate'], example: 'DK-2210-AB' },
  { key: 'amount', title: 'Montant', aliases: ['montant', 'montantttc', 'montanttotal', 'total', 'totalttc', 'montantfcfa', 'montantxof', 'valeur', 'amount', 'prixtotal'], example: 52000 },
  { key: 'liters', title: 'Litres', aliases: ['litres', 'litre', 'quantite', 'qte', 'qty', 'volume', 'quantitel', 'quantitelitres', 'nbrelitres'], example: '68,4' },
  { key: 'mileage', title: 'Kilométrage', aliases: ['kilometrage', 'km', 'compteur', 'odometre', 'kmcompteur', 'mileage'], example: 61050 },
  { key: 'product', title: 'Produit', aliases: ['produit', 'carburant', 'article', 'libelleproduit', 'designation', 'product'], example: 'Gasoil' },
  { key: 'station', title: 'Station', aliases: ['station', 'stationservice', 'lieu', 'site', 'pointdevente', 'adresse'], example: 'Total Ngor' },
  { key: 'ref', title: 'N° de transaction', aliases: ['reference', 'ref', 'numerotransaction', 'ntransaction', 'notransaction', 'transaction', 'noticket', 'ticket', 'nticket', 'idtransaction'], example: 'TRX-889102' },
];

export type FuelRow = Omit<Expense, 'id'>;

/** Produits qui ne sont pas du carburant : lubrifiant, lavage, boutique… */
const NOT_FUEL = /lubri|huile|oil|lavage|wash|boutique|shop|gaz|gpl|butane|accessoire|pneu|additif|adblue|cafe|restau/;
const FUEL = /gasoil|gazole|diesel|essence|super|sp9|sansplomb|carbu|fuel|go\b/;

function text(v: Cell): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).trim();
}

/** « 45,50 », « 45.5 », « 52 000 », « 52.000 » → nombre. */
export function parseNumber(v: Cell): number | null | 'invalid' {
  if (v === null || v === undefined || text(v) === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : 'invalid';
  let s = text(v).replace(/[\s  ]/g, '').replace(/(fcfa|xof|xaf|cfa|gnf|mru|l|km)$/i, '');
  // « 52.000 » (milliers) contre « 45.5 » (décimales) : trois chiffres après un point = milliers.
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '');
  s = s.replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : 'invalid';
}

/** Date seule, ou date et heure (« 15/11/2026 08:32 »). */
function parseDay(v: Cell): string | null | 'invalid' {
  if (typeof v === 'string') return parseDate(v.trim().split(/[\sT]+/)[0]);
  return parseDate(v);
}

const plateKey = (p: string) => normalizePlate(p).replace(/[^A-Z0-9]/g, '');
const last4Of = (v: Cell) => text(v).replace(/\D/g, '').slice(-4);

export interface FuelImportCtx {
  vehicles: Pick<Vehicle, 'id' | 'plate'>[];
  cards: FuelCard[];
  expenses: Pick<Expense, 'vehicleId' | 'date' | 'kind' | 'amount' | 'importRef'>[];
  today: string;
}

export function parseFuelStatement(sheet: Cell[][], ctx: FuelImportCtx): ImportResult<FuelRow> & { unknownCards: string[] } {
  // Les relevés commencent souvent par un titre ou les coordonnées du client : l'en-tête est la
  // première ligne (parmi les 20 premières) où l'on reconnaît au moins deux colonnes.
  const known = (h: string) => FUEL_FIELDS.some((f) => h === normalizeHeader(f.title) || f.aliases.includes(h));
  let headerIndex = sheet.slice(0, 20).findIndex((r) => r.map(normalizeHeader).filter(known).length >= 2);
  if (headerIndex < 0) headerIndex = sheet.findIndex((r) => r.some((c) => text(c) !== ''));
  const header = (sheet[headerIndex] ?? []).map(normalizeHeader);
  const col: Partial<Record<Field['key'], number>> = {};
  for (const f of FUEL_FIELDS) {
    const i = header.findIndex((h) => h === normalizeHeader(f.title) || f.aliases.includes(h));
    if (i >= 0) col[f.key] = i;
  }
  const missingColumns: string[] = [];
  if (col.date === undefined) missingColumns.push('Date');
  if (col.amount === undefined) missingColumns.push('Montant');
  if (col.card === undefined && col.plate === undefined) missingColumns.push('Carte ou Immatriculation');
  const out = { rows: [] as FuelRow[], errors: [] as ImportIssue[], skipped: [] as ImportIssue[], missingColumns, unknownCards: [] as string[] };
  if (missingColumns.length) return out;

  const byPlate = new Map(ctx.vehicles.map((v) => [plateKey(v.plate), v.id]));
  const seenRefs = new Set(ctx.expenses.map((e) => e.importRef).filter(Boolean) as string[]);
  const manual = new Set(ctx.expenses.filter((e) => e.kind === 'carburant' && !e.importRef).map((e) => `${e.vehicleId}|${e.date}|${Math.round(e.amount)}`));
  const unknown = new Set<string>();
  const get = (r: Cell[], k: Field['key']) => (col[k] === undefined ? undefined : r[col[k]!]);

  sheet.slice(headerIndex + 1).forEach((r, i) => {
    const line = headerIndex + i + 2;
    if (!r.some((c) => text(c) !== '')) return;
    const product = normalizeHeader(get(r, 'product'));
    if (product && NOT_FUEL.test(product) && !FUEL.test(product)) return out.skipped.push({ line, message: `achat hors carburant (${text(get(r, 'product'))})` });

    const date = parseDay(get(r, 'date') as Cell);
    const amount = parseNumber(get(r, 'amount') as Cell);
    const liters = parseNumber(get(r, 'liters') as Cell);
    const mileage = parseNumber(get(r, 'mileage') as Cell);
    const problems: string[] = [];
    if (date === null || date === 'invalid') problems.push('date illisible');
    else if (date > ctx.today) problems.push('date dans le futur');
    if (amount === null || amount === 'invalid') problems.push('montant illisible');
    else if (amount <= 0) return out.skipped.push({ line, message: 'montant nul ou négatif (avoir, rechargement de la carte)' });
    if (liters === 'invalid' || (typeof liters === 'number' && (liters <= 0 || liters > 2000))) problems.push('litres illisibles');
    if (mileage === 'invalid' || (typeof mileage === 'number' && mileage < 0)) problems.push('kilométrage illisible');

    // Véhicule : l'immatriculation d'abord, sinon le véhicule de la carte.
    const last4 = col.card !== undefined ? last4Of(get(r, 'card') as Cell) : '';
    const cards = last4 ? ctx.cards.filter((c) => c.last4 === last4) : [];
    const card = cards.length === 1 ? cards[0] : null;
    if (last4 && cards.length === 0) unknown.add(last4);
    const plateText = text(get(r, 'plate') as Cell);
    let vehicleId = plateText ? byPlate.get(plateKey(plateText)) ?? null : null;
    if (plateText && !vehicleId) problems.push(`immatriculation « ${plateText} » inconnue`);
    if (!plateText) {
      if (cards.length > 1) problems.push(`plusieurs cartes finissent par ${last4} : indiquez l’immatriculation`);
      else if (card?.vehicleId) vehicleId = card.vehicleId;
      else if (card) problems.push(`carte ···· ${last4} rattachée à aucun véhicule : rattachez-la ou ajoutez l’immatriculation`);
      else if (last4) problems.push(`carte ···· ${last4} inconnue : ajoutez-la dans Cartes carburant`);
      else problems.push('ni carte ni immatriculation');
    }
    if (problems.length) return out.errors.push({ line, message: problems.join(', ') });

    const refText = text(get(r, 'ref') as Cell);
    const importRef = (refText ? `ref:${refText}` : `${date}|${last4 || plateKey(plateText)}|${amount}|${liters ?? ''}|${mileage ?? ''}`).slice(0, 200);
    if (seenRefs.has(importRef)) return out.skipped.push({ line, message: 'déjà importée' });
    if (manual.has(`${vehicleId}|${date}|${Math.round(amount as number)}`)) return out.skipped.push({ line, message: 'plein déjà saisi à la main (même véhicule, même jour, même montant)' });
    seenRefs.add(importRef);

    const station = text(get(r, 'station') as Cell);
    out.rows.push({
      vehicleId: vehicleId!,
      date: date as string,
      kind: 'carburant',
      amount: Math.round(amount as number),
      label: (station || (card ? `Carte ${card.provider}` : 'Relevé carte carburant')).slice(0, 200),
      mileage: typeof mileage === 'number' ? Math.round(mileage) : null,
      reservationId: null,
      liters: typeof liters === 'number' ? Math.round(liters * 100) / 100 : null,
      fullTank: true,
      payment: 'carte_carburant',
      fuelCardId: card?.id ?? null,
      importRef,
    });
  });
  out.unknownCards = [...unknown];
  return out;
}
