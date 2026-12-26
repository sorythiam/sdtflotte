// Compléments du module VTC : équipes de chauffeurs, dossier du chauffeur, papiers de transport,
// gestion pour le compte d'investisseurs et rapprochement des relevés Wave / Orange Money.
// Yoon Fleet enregistre ; il n'encaisse ni ne reverse aucun argent.

import { countedTwice, excursionsOf, type ExcursionInput } from './excursionIncome';
import { revenueInPeriod } from './reports';
import { parseDate, type Cell } from './importer';
import { parseNumber } from './fuelImport';
import type {
  Driver, Expense, Maintenance, OwnerPayout, PaymentMethod, Reservation, Vehicle, VehicleOwner, VtcContract, VtcPayment, VtcShift,
} from './types';

// ---------------------------------------------------------------- équipes

export const SHIFT_LABEL: Record<VtcShift, string> = { jour: 'Équipe de jour', nuit: 'Équipe de nuit', relais: 'Relais' };
export const SHIFT_SHORT: Record<VtcShift, string> = { jour: 'Jour', nuit: 'Nuit', relais: 'Relais' };

/**
 * Contrat actif qui empêche ce nouveau contrat sur le véhicule. Même règle que la base :
 * plusieurs contrats actifs seulement si chacun a son équipe, et jamais deux « jour » ni deux « nuit ».
 */
export function shiftClash<T extends Pick<VtcContract, 'id' | 'vehicleId' | 'status' | 'shift'>>(
  contracts: T[],
  vehicleId: string,
  shift: VtcShift | null | undefined,
  excludeId?: string,
): T | undefined {
  return contracts.find(
    (c) => c.vehicleId === vehicleId && c.status === 'actif' && c.id !== excludeId
      && (!c.shift || !shift || (c.shift === shift && shift !== 'relais')),
  );
}

/** Équipes encore libres sur un véhicule. */
export function freeShifts(contracts: VtcContract[], vehicleId: string, excludeId?: string): VtcShift[] {
  return (['jour', 'nuit', 'relais'] as VtcShift[]).filter((s) => !shiftClash(contracts, vehicleId, s, excludeId));
}

/** Chauffeurs actifs sur un véhicule (plusieurs quand le véhicule tourne en équipes). */
export function vehicleCrew(contracts: VtcContract[], vehicleId: string): VtcContract[] {
  const order: Record<string, number> = { jour: 0, nuit: 1, relais: 2 };
  return contracts
    .filter((c) => c.vehicleId === vehicleId && c.status === 'actif')
    .sort((a, b) => (order[a.shift ?? ''] ?? 3) - (order[b.shift ?? ''] ?? 3));
}

// ---------------------------------------------------------------- dossier du chauffeur

export const DRIVER_DOCS: { slot: keyof NonNullable<Driver['documents']>; label: string }[] = [
  { slot: 'piece', label: 'Pièce d’identité' },
  { slot: 'permis', label: 'Permis de conduire' },
  { slot: 'garantPiece', label: 'Pièce du garant' },
  { slot: 'engagement', label: 'Engagement du garant signé' },
  { slot: 'autre', label: 'Autre document' },
];

/** Ce qui manque au dossier d'un chauffeur VTC avant de lui confier un véhicule. */
export function dossierGaps(d: Driver): string[] {
  const gaps: string[] = [];
  if (!d.idNumber) gaps.push('numéro de pièce d’identité');
  if (!d.licenseNumber) gaps.push('numéro de permis');
  if (!d.address) gaps.push('adresse');
  if (!d.emergencyName || !d.emergencyPhone) gaps.push('contact d’urgence');
  if (!d.guarantorName || !d.guarantorPhone) gaps.push('garant');
  if (!d.documents?.piece) gaps.push('scan de la pièce');
  if (!d.documents?.permis) gaps.push('scan du permis');
  return gaps;
}

/** Part du dossier remplie, de 0 à 100. */
export function dossierScore(d: Driver): number {
  const total = 7;
  return Math.round(((total - dossierGaps(d).length) / total) * 100);
}

// ---------------------------------------------------------------- papiers de transport

export interface PaperAlert {
  vehicleId: string;
  plate: string;
  paper: 'licence' | 'carte';
  label: string;
  expiry: string;
  expired: boolean;
  days: number;
}

/** Licence de transport et carte de taxi : expirées ou qui expirent dans `within` jours. */
export function transportPaperAlerts(vehicles: Vehicle[], now: Date, within = 30): PaperAlert[] {
  const t = Date.parse(now.toISOString().slice(0, 10) + 'T00:00:00Z');
  const out: PaperAlert[] = [];
  for (const v of vehicles) {
    if (v.outOfService) continue;
    const papers: [PaperAlert['paper'], string, string | null | undefined][] = [
      ['licence', 'Licence de transport', v.transportLicenseExpiry],
      ['carte', 'Carte de taxi', v.taxiCardExpiry],
    ];
    for (const [paper, label, expiry] of papers) {
      if (!expiry) continue;
      const days = Math.round((Date.parse(expiry + 'T00:00:00Z') - t) / 86400000);
      if (days <= within) out.push({ vehicleId: v.id, plate: v.plate, paper, label, expiry, expired: days < 0, days });
    }
  }
  return out.sort((a, b) => a.days - b.days);
}

// ---------------------------------------------------------------- gestion pour le compte d'investisseurs

export interface StatementInput extends ExcursionInput {
  vehicles: Vehicle[];
  vtc_contracts: VtcContract[];
  vtc_payments: VtcPayment[];
  expenses: Expense[];
  maintenances: Maintenance[];
  reservations: Reservation[];
  owner_payouts: OwnerPayout[];
}

export interface StatementLine {
  vehicleId: string;
  plate: string;
  label: string;
  vtc: number; // versements des chauffeurs reçus sur la période
  rental: number; // locations courte durée
  excursions: number; // excursions et navettes encaissées, coûts des sorties déduits dans `costs`
  costs: number; // dépenses et entretiens à la charge du propriétaire
  commission: number;
  net: number;
}

export interface OwnerStatement {
  lines: StatementLine[];
  income: number;
  costs: number;
  commission: number;
  net: number; // à reverser pour la période
  paid: number; // reversé pendant la période
  months: number;
}

const inDay = (d: string, from: string, to: string) => d.slice(0, 10) >= from && d.slice(0, 10) <= to;

/** Mois couverts par la période, au prorata des jours de chaque mois calendaire (décembre entier = 1). */
export function monthsBetween(from: string, to: string): number {
  let total = 0;
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7)) - 1;
  const end = Date.parse(to + 'T00:00:00Z');
  const start = Date.parse(from + 'T00:00:00Z');
  if (end < start) return 0;
  for (;;) {
    const first = Date.UTC(y, m, 1);
    if (first > end) break;
    const next = Date.UTC(y, m + 1, 1);
    const dim = (next - first) / 86400000;
    const a = Math.max(first, start);
    const b = Math.min(next - 86400000, end);
    total += ((b - a) / 86400000 + 1) / dim;
    m += 1;
    if (m === 12) { m = 0; y += 1; }
  }
  return Math.round(total * 100) / 100;
}

/**
 * Relevé d'un propriétaire sur la période : recettes de ses véhicules, charges qu'il supporte,
 * commission du gestionnaire (pourcentage des recettes ou forfait par véhicule et par mois) et net à reverser.
 */
export function ownerStatement(owner: VehicleOwner, input: StatementInput, from: string, to: string): OwnerStatement {
  const vehicles = input.vehicles.filter((v) => v.ownerId === owner.id);
  const months = monthsBetween(from, to);
  const p = { from: from + 'T00:00:00Z', to: to + 'T23:59:59.999Z' };
  const lines: StatementLine[] = vehicles.map((v) => {
    const contracts = new Set(input.vtc_contracts.filter((c) => c.vehicleId === v.id).map((c) => c.id));
    const vtc = input.vtc_payments.filter((x) => contracts.has(x.contractId) && inDay(x.paidOn, from, to)).reduce((s, x) => s + x.amount, 0);
    const rental = Math.round(input.reservations.filter((r) => r.vehicleId === v.id).reduce((s, r) => s + revenueInPeriod(r, p), 0));
    // Même règle que la rentabilité : sorties faites, encaissé, et leurs coûts (lot C).
    const exc = excursionsOf(v.id, input, Date.parse(p.from), Date.parse(p.to), new Date(Math.min(Date.now(), Date.parse(p.to))));
    const costs =
      input.expenses.filter((e) => e.vehicleId === v.id && e.chargedTo !== 'chauffeur' && inDay(e.date, from, to) && !countedTwice(e, exc)).reduce((s, e) => s + e.amount, 0)
      + input.maintenances.filter((m) => m.vehicleId === v.id && inDay(m.start, from, to)).reduce((s, m) => s + (m.cost ?? 0), 0)
      + exc.costs;
    const excursions = exc.revenue;
    const income = vtc + rental + excursions;
    const commission = owner.commissionKind === 'pourcentage'
      ? Math.round((income * owner.commissionRate) / 100)
      : Math.round(owner.commissionRate * months);
    return { vehicleId: v.id, plate: v.plate, label: `${v.brand} ${v.model}`, vtc, rental, excursions, costs, commission, net: income - costs - commission };
  });
  const sum = (k: keyof Pick<StatementLine, 'vtc' | 'rental' | 'excursions' | 'costs' | 'commission' | 'net'>) => lines.reduce((s, l) => s + l[k], 0);
  const paid = input.owner_payouts.filter((x) => x.ownerId === owner.id && inDay(x.paidOn, from, to)).reduce((s, x) => s + x.amount, 0);
  return { lines, income: sum('vtc') + sum('rental') + sum('excursions'), costs: sum('costs'), commission: sum('commission'), net: sum('net'), paid, months };
}

/** Solde à reverser depuis le premier mouvement : net cumulé moins tout ce qui a déjà été reversé. */
export function ownerBalance(owner: VehicleOwner, input: StatementInput, today: string): { due: number; paid: number; net: number; since: string } {
  const ids = new Set(input.vehicles.filter((v) => v.ownerId === owner.id).map((v) => v.id));
  const contracts = new Set(input.vtc_contracts.filter((c) => ids.has(c.vehicleId)).map((c) => c.id));
  const dates = [
    ...input.vtc_payments.filter((x) => contracts.has(x.contractId)).map((x) => x.paidOn),
    ...input.reservations.filter((r) => ids.has(r.vehicleId)).map((r) => r.start.slice(0, 10)),
    ...input.expenses.filter((e) => ids.has(e.vehicleId)).map((e) => e.date),
    owner.createdAt.slice(0, 10),
  ].filter(Boolean).sort();
  const since = dates[0] ?? today;
  const st = ownerStatement(owner, input, since, today);
  const paid = input.owner_payouts.filter((x) => x.ownerId === owner.id).reduce((s, x) => s + x.amount, 0);
  return { due: st.net - paid, paid, net: st.net, since };
}

export function commissionText(o: Pick<VehicleOwner, 'commissionKind' | 'commissionRate'>, money: (n: number) => string): string {
  return o.commissionKind === 'pourcentage' ? `${o.commissionRate} % des recettes` : `${money(o.commissionRate)} par véhicule et par mois`;
}

/** Message WhatsApp qui accompagne le relevé envoyé au propriétaire. */
export function statementText(owner: VehicleOwner, st: OwnerStatement, period: string, org: string, money: (n: number) => string): string {
  const lines = st.lines.map((l) => `• ${l.plate} : recettes ${money(l.vtc + l.rental + l.excursions)}, charges ${money(l.costs)}, net ${money(l.net)}`);
  return [
    `Bonjour ${owner.name},`,
    `Voici le relevé de vos véhicules pour ${period} :`,
    ...lines,
    `Recettes ${money(st.income)} · charges ${money(st.costs)} · commission ${money(st.commission)}.`,
    `Net à vous reverser : ${money(st.net)}${st.paid ? ` (déjà reversé : ${money(st.paid)})` : ''}.`,
    `${org}`,
  ].join('\n');
}

// ---------------------------------------------------------------- relevés Wave / Orange Money

export type StatementProvider = 'wave' | 'orange_money';

export interface MoneyLine {
  line: number;
  date: string;
  amount: number;
  phone: string; // chiffres seulement
  name: string;
  ref: string;
}

export interface MoneyMatch extends MoneyLine {
  status: 'ok' | 'inconnu' | 'doublon';
  contractId: string | null;
  driverName: string | null;
  importRef: string;
}

const norm = (s: Cell) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
/** Les 9 derniers chiffres : même numéro avec ou sans indicatif +221 / 00221. */
export const phoneKey = (s: string | null | undefined) => (s ?? '').replace(/\D/g, '').slice(-9);

const COLS = {
  date: ['date', 'date et heure', 'horodatage', 'timestamp', 'date de transaction'],
  amount: ['montant', 'amount', 'montant (fcfa)', 'montant net', 'credit', 'crédit', 'montant recu', 'montant reçu'],
  phone: ['numero', 'numéro', 'telephone', 'téléphone', 'contrepartie', 'expediteur', 'expéditeur', 'numero client', 'msisdn', 'de', 'from', 'numero de telephone', 'counterparty mobile'],
  name: ['nom', 'name', 'client', 'nom du client', 'counterparty name', 'nom expediteur'],
  ref: ['id de transaction', 'transaction id', 'id', 'reference', 'référence', 'ref', 'numero de transaction', 'transaction'],
  type: ['type', 'sens', 'nature', 'operation', 'opération'],
};

function findCol(header: string[], keys: string[]): number {
  const h = header.map((x) => norm(x));
  for (const k of keys.map((x) => norm(x))) {
    const i = h.indexOf(k);
    if (i >= 0) return i;
  }
  for (const k of keys.map((x) => norm(x))) {
    const i = h.findIndex((x) => k.length > 3 && x.includes(k));
    if (i >= 0) return i;
  }
  return -1;
}

/** Lit un relevé marchand Wave ou Orange Money (CSV ou Excel) : seules les entrées d'argent sont gardées. */
export function parseMoneyStatement(sheet: Cell[][]): { lines: MoneyLine[]; skipped: number; error: string | null } {
  const headerAt = sheet.findIndex((r) => r.some((c) => COLS.amount.includes(norm(c))) && r.some((c) => COLS.date.includes(norm(c))));
  if (headerAt < 0) return { lines: [], skipped: 0, error: 'Colonnes « Date » et « Montant » introuvables : utilisez l’export du relevé marchand.' };
  const header = sheet[headerAt].map((c) => String(c ?? ''));
  const col = {
    date: findCol(header, COLS.date), amount: findCol(header, COLS.amount), phone: findCol(header, COLS.phone),
    name: findCol(header, COLS.name), ref: findCol(header, COLS.ref), type: findCol(header, COLS.type),
  };
  if (col.phone < 0) return { lines: [], skipped: 0, error: 'Colonne du numéro de téléphone introuvable dans le relevé.' };
  const lines: MoneyLine[] = [];
  let skipped = 0;
  sheet.slice(headerAt + 1).forEach((r, k) => {
    if (r.every((c) => String(c ?? '').trim() === '')) return;
    const rawDate = r[col.date];
    const date = typeof rawDate === 'string' ? parseDate(rawDate.trim().split(/[\sT]+/)[0]) : parseDate(rawDate);
    const amount = parseNumber(r[col.amount]);
    const type = col.type >= 0 ? norm(r[col.type]) : '';
    const outgoing = /retrait|envoi|paiement marchand sortant|debit|débit|sortant|transfert envoye|withdraw|payout/.test(type);
    if (!date || date === 'invalid' || amount === null || amount === 'invalid' || amount <= 0 || outgoing) { skipped += 1; return; }
    const phone = String(r[col.phone] ?? '').replace(/\D/g, '');
    if (phone.length < 8) { skipped += 1; return; }
    lines.push({
      line: headerAt + k + 2, date, amount: Math.round(amount), phone,
      name: col.name >= 0 ? String(r[col.name] ?? '').trim() : '',
      ref: col.ref >= 0 ? String(r[col.ref] ?? '').trim() : '',
    });
  });
  return { lines, skipped, error: null };
}

/** Rapproche chaque entrée d'argent du contrat VTC actif du chauffeur, par son numéro de téléphone. */
export function matchMoneyLines(
  lines: MoneyLine[],
  provider: StatementProvider,
  ctx: { contracts: VtcContract[]; drivers: Driver[]; payments: VtcPayment[] },
): MoneyMatch[] {
  const byPhone = new Map<string, { contract: VtcContract; driver: Driver }>();
  for (const c of ctx.contracts.filter((x) => x.status === 'actif' || x.status === 'suspendu')) {
    const d = ctx.drivers.find((x) => x.id === c.driverId);
    if (d && phoneKey(d.phone)) byPhone.set(phoneKey(d.phone), { contract: c, driver: d });
  }
  const known = new Set(ctx.payments.map((p) => p.importRef).filter(Boolean) as string[]);
  // Même référence déjà saisie à la main
  const refs = new Set(ctx.payments.map((p) => (p.reference ?? '').trim().toLowerCase()).filter((x) => x.length >= 4));
  const seen = new Set<string>();
  return lines.map((l) => {
    const importRef = `${provider}:${l.ref || `${l.date}:${phoneKey(l.phone)}:${l.amount}`}`;
    const hit = byPhone.get(phoneKey(l.phone));
    const dup = known.has(importRef) || seen.has(importRef) || (!!l.ref && refs.has(l.ref.toLowerCase()));
    seen.add(importRef);
    return {
      ...l, importRef,
      status: dup ? 'doublon' : hit ? 'ok' : 'inconnu',
      contractId: hit?.contract.id ?? null,
      driverName: hit?.driver.name ?? null,
    };
  });
}

export const PROVIDER_METHOD: Record<StatementProvider, PaymentMethod> = { wave: 'wave', orange_money: 'orange_money' };
export const PROVIDER_LABEL: Record<StatementProvider, string> = { wave: 'Wave', orange_money: 'Orange Money' };

// ---------------------------------------------------------------- contrat écrit

export interface ContractArticle { title: string; body: string }

/**
 * Articles du contrat écrit entre le propriétaire (ou le gestionnaire pour son compte) et le chauffeur,
 * générés depuis les conditions du contrat VTC. Modèle de départ à faire relire par un juriste.
 */
export function vtcContractArticles(
  c: VtcContract,
  ctx: { vehicle?: Vehicle; driver?: Driver; owner?: VehicleOwner | null; manager: string; money: (n: number) => string; dayNames: string[]; charges: [string, string][] },
): ContractArticle[] {
  const v = ctx.vehicle;
  const veh = v ? `${v.brand} ${v.model} immatriculé ${v.plate}${v.vin ? `, châssis ${v.vin}` : ''}` : 'le véhicule désigné ci-dessus';
  const rest = c.restDays.length ? c.restDays.map((d) => ctx.dayNames[d]).join(', ') : 'aucun';
  const payer = (who: string) => (who === 'chauffeur' ? 'le chauffeur' : 'le propriétaire');
  const charges = ctx.charges.map(([k, label]) => `${label} : ${payer(c.charges[k as keyof VtcContract['charges']] ?? 'proprietaire')}`).join(' ; ');
  const forWhom = ctx.owner ? `${ctx.manager}, agissant pour le compte de ${ctx.owner.name}, propriétaire du véhicule` : ctx.manager;
  const arts: ContractArticle[] = [
    { title: 'Objet', body: `${forWhom} (ci-après « le propriétaire ») confie au chauffeur ${veh} pour une activité de transport de personnes${c.platform && c.platform !== 'Autre' ? ` sur la plateforme ${c.platform}` : ''}, contre un versement journalier.` },
    { title: 'Durée', body: `Le contrat prend effet le ${frDate(c.startDate)}${c.endDate ? ` et prend fin le ${frDate(c.endDate)}` : ' pour une durée indéterminée'}. Chaque partie peut y mettre fin par écrit avec un préavis de sept jours, sauf faute grave.` },
    { title: 'Versement journalier', body: `Le chauffeur verse ${ctx.money(c.dailyAmount)} par jour travaillé, au plus tard le soir même. Jours de repos sans versement : ${rest}. Chaque versement donne lieu à un reçu.${(c.lateFee ?? 0) > 0 ? ` Au-delà de ${c.graceDays ?? 0} jour(s) de retard, une pénalité de ${ctx.money(c.lateFee!)} par jour s’applique.` : ''}` },
  ];
  if (c.shift) arts.push({ title: 'Équipe', body: `Le chauffeur conduit le véhicule en ${SHIFT_LABEL[c.shift].toLowerCase()}. Il le remet à l’heure convenue au chauffeur de l’autre équipe, propre, avec un niveau de carburant suffisant, et signale tout incident survenu pendant son service.` });
  if (c.formula === 'location_vente' && c.totalPrice) {
    arts.push({ title: 'Location-vente', body: `Les versements s’imputent sur le prix du véhicule fixé à ${ctx.money(c.totalPrice)}. La propriété est transférée au chauffeur lorsque ce prix est entièrement payé, sans retard non régularisé. Jusque-là, le véhicule reste la propriété du propriétaire.` });
  }
  arts.push(
    { title: 'Caution', body: c.caution > 0 ? `Le chauffeur remet une caution de ${ctx.money(c.caution)}, restituée à la fin du contrat après déduction des sommes restant dues et des dégâts constatés.` : 'Aucune caution n’est demandée.' },
    { title: 'Charges', body: `Répartition des charges — ${charges}.` },
    { title: 'Usage et papiers', body: `Le chauffeur conduit lui-même le véhicule, avec un permis valable, et ne le confie à personne d’autre. Il respecte le code de la route et garde à bord les papiers du véhicule${v?.transportLicense ? `, dont la licence de transport n° ${v.transportLicense}` : ''}${v?.taxiCard ? ` et la carte n° ${v.taxiCard}` : ''}. Les amendes reçues pendant son service sont à sa charge.` },
    { title: 'Entretien et pannes', body: 'Le chauffeur présente le véhicule aux entretiens demandés et signale sans délai toute panne, accident ou vol. Il n’engage aucune réparation sans accord, sauf urgence.' },
  );
  if (ctx.driver?.guarantorName) {
    arts.push({ title: 'Garant', body: `${ctx.driver.guarantorName}${ctx.driver.guarantorId ? `, pièce n° ${ctx.driver.guarantorId}` : ''}${ctx.driver.guarantorRelation ? ` (${ctx.driver.guarantorRelation})` : ''}, se porte garant du chauffeur et s’engage à payer les sommes que celui-ci resterait devoir au titre du présent contrat.` });
  }
  arts.push(
    { title: 'Restitution', body: 'À la fin du contrat, le chauffeur restitue le véhicule, ses clés et ses papiers dans l’état où il les a reçus, usure normale exceptée.' },
    { title: 'Litiges', body: 'Les parties cherchent d’abord un accord amiable. À défaut, le tribunal compétent du lieu du siège du propriétaire est saisi.' },
  );
  return arts;
}

function frDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}
