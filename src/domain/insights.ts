// Conseils du copilote : prévenir plutôt que constater. Calculés sur les données du compte, sans IA
// (donc sans coût) ; chaque conseil s'explique en une phrase et propose une action, parfois un message
// prêt à envoyer. Les alertes (échéances, retards, impayés) restent dans alerts.ts : ici, ce qui demande
// du recul sur plusieurs semaines.

import { countedTwice, excursionsOf, type ExcursionInput } from './excursionIncome';
import { planDue } from './maintenancePlan';
import { revenueInPeriod } from './reports';
import { isActive } from './rules';
import type {
  Client, Expense, Maintenance, MaintenancePlan, Payment, Rate, Reservation, Vehicle, VtcAdjustment, VtcContract, VtcPayment,
} from './types';
import { vtcDay } from './vtc';
import { ANOMALY_LABEL, fleetAnomalies } from './control';
import type { VehicleTrip } from './fleetInterne';

export type InsightKind =
  | 'vehicule_deficitaire' | 'vtc_regularite' | 'immobilisations' | 'weekend_libre' | 'reservation_risque'
  | 'prix_hausse' | 'prix_baisse' | 'achat' | 'entretien_prevu' | 'budget_service' | 'client_dormant' | 'anomalie_flotte';

export interface Insight {
  id: string;
  kind: InsightKind;
  level: 'action' | 'idee'; // action : à traiter ; idée : pour gagner plus
  title: string;
  why: string; // une phrase qui explique le calcul
  link?: string;
  linkLabel?: string;
  message?: { to: string; phone: string; text: string }; // brouillon prêt à envoyer sur WhatsApp
  amount?: number; // montant en jeu, pour trier
}

export interface InsightInput extends ExcursionInput {
  orgName: string;
  vehicles: Vehicle[];
  clients: Client[];
  reservations: Reservation[];
  payments: Payment[];
  maintenances: Maintenance[];
  expenses: Expense[];
  rates: Rate[];
  plans: MaintenancePlan[];
  vtc_contracts: VtcContract[];
  vtc_payments: VtcPayment[];
  vtc_adjustments: VtcAdjustment[];
  drivers: { id: string; name: string; phone: string }[];
  units?: { id: string; name: string; monthlyBudget?: number | null }[];
  unitSpend?: { unitId: string; spent: number }[]; // coûts du mois en cours par service (flotte interne)
  trips?: VehicleTrip[]; // carnet de bord (flotte interne) : kilomètres non justifiés, pleins sans sortie
  interne?: boolean;
}

const DAY = 86400000;
const ymd = (t: number) => new Date(t).toISOString().slice(0, 10);
const fmt = (n: number) => Math.round(n).toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ');
const F = (n: number) => `${fmt(n)} F`;
const dm = (iso: string) => iso.slice(8, 10) + '/' + iso.slice(5, 7);

function vehicleMargin(v: Vehicle, input: InsightInput, from: number, to: number) {
  const p = { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
  const rental = input.reservations.filter((r) => r.vehicleId === v.id).reduce((s, r) => s + revenueInPeriod(r, p), 0);
  const contracts = new Set(input.vtc_contracts.filter((c) => c.vehicleId === v.id).map((c) => c.id));
  const vtc = input.vtc_payments.filter((x) => contracts.has(x.contractId) && Date.parse(x.paidOn) >= from && Date.parse(x.paidOn) < to).reduce((s, x) => s + x.amount, 0);
  // Excursions : même règle que la rentabilité et le relevé du propriétaire (lot C).
  const exc = excursionsOf(v.id, input, from, to, new Date(to));
  const costs = input.expenses.filter((e) => e.vehicleId === v.id && e.chargedTo !== 'chauffeur' && Date.parse(e.date) >= from && Date.parse(e.date) < to && !countedTwice(e, exc)).reduce((s, e) => s + e.amount, 0)
    + input.maintenances.filter((m) => m.vehicleId === v.id && Date.parse(m.start) >= from && Date.parse(m.start) < to).reduce((s, m) => s + m.cost, 0)
    + exc.costs;
  const income = rental + vtc + exc.revenue;
  return { income, costs, margin: income - costs };
}

/** Kilomètres par jour, d'après les relevés de compteur des 90 derniers jours (pleins, retours de location). */
export function kmPerDay(v: Vehicle, input: Pick<InsightInput, 'expenses' | 'reservations'>, now: Date): number | null {
  const since = now.getTime() - 90 * DAY;
  const pts: [number, number][] = [
    ...input.expenses.filter((e) => e.vehicleId === v.id && e.mileage).map((e) => [Date.parse(e.date), e.mileage!] as [number, number]),
    ...input.reservations.filter((r) => r.vehicleId === v.id && r.mileageIn).map((r) => [Date.parse(r.end), r.mileageIn!] as [number, number]),
  ].filter(([t]) => t >= since).sort((a, b) => a[0] - b[0]);
  if (pts.length < 2) return null;
  const [t0, k0] = pts[0];
  const [t1, k1] = pts[pts.length - 1];
  const days = (t1 - t0) / DAY;
  if (days < 7 || k1 <= k0) return null;
  return (k1 - k0) / days;
}

/** Régularité des versements d'un contrat VTC sur une fenêtre de jours (part du dû effectivement versé). */
function regularity(c: VtcContract, input: InsightInput, fromDay: number, toDay: number): number | null {
  let due = 0;
  let paid = 0;
  for (let t = fromDay; t < toDay; t += DAY) {
    const day = ymd(t);
    if (day < c.startDate || (c.endDate && day > c.endDate)) continue;
    const d = vtcDay(c, input.vtc_payments, input.vtc_adjustments, day);
    due += d.due;
    paid += Math.min(d.paid, d.due || d.paid);
  }
  return due > 0 ? Math.min(1, paid / due) : null;
}

export function computeInsights(input: InsightInput, now: Date): Insight[] {
  const out: Insight[] = [];
  const t = now.getTime();
  const fleet = input.vehicles.filter((v) => !v.outOfService);
  const plate = (id: string) => input.vehicles.find((v) => v.id === id)?.plate ?? '';

  // 1. Véhicule qui coûte plus qu'il ne rapporte, deux mois de suite.
  for (const v of fleet) {
    const m1 = vehicleMargin(v, input, t - 30 * DAY, t);
    const m2 = vehicleMargin(v, input, t - 60 * DAY, t - 30 * DAY);
    if (m1.margin < 0 && m2.margin < 0 && m1.costs + m2.costs > 0) {
      out.push({
        id: `deficit:${v.id}`, kind: 'vehicule_deficitaire', level: 'action', amount: -(m1.margin + m2.margin),
        title: `${v.brand} ${v.model} (${v.plate}) coûte plus qu’il ne rapporte depuis 2 mois`,
        why: `Sur 60 jours : ${F(m1.income + m2.income)} de recettes pour ${F(m1.costs + m2.costs)} de dépenses et d’entretien, soit ${F(-(m1.margin + m2.margin))} de perte. Mettez-le davantage en location ou en VTC, revoyez son prix, ou envisagez de le vendre.`,
        link: `/vehicules/${v.id}`, linkLabel: 'Voir le véhicule',
      });
    }
  }

  // 2. Chauffeur VTC dont la régularité se dégrade.
  const today0 = Date.parse(ymd(t) + 'T00:00:00Z');
  for (const c of input.vtc_contracts.filter((x) => x.status === 'actif')) {
    const recent = regularity(c, input, today0 - 14 * DAY, today0);
    const before = regularity(c, input, today0 - 42 * DAY, today0 - 14 * DAY);
    if (recent === null || before === null) continue;
    if (recent < 0.75 && before - recent >= 0.2) {
      const d = input.drivers.find((x) => x.id === c.driverId);
      out.push({
        id: `regularite:${c.id}`, kind: 'vtc_regularite', level: 'action',
        title: `${d?.name ?? c.number} verse de moins en moins régulièrement`,
        why: `${Math.round(recent * 100)} % des versements dus ces 14 derniers jours, contre ${Math.round(before * 100)} % les 4 semaines d’avant. Mieux vaut en parler maintenant que d’attendre que la dette grossisse.`,
        link: `/vtc/${c.id}`, linkLabel: 'Voir le contrat',
        message: d?.phone ? {
          to: d.name, phone: d.phone,
          text: `Bonjour ${d.name.split(' ')[0]}, j’ai remarqué que les versements sont moins réguliers ces deux dernières semaines. Est-ce que tout va bien avec le véhicule ou le travail ? Passe me voir qu’on en parle. ${input.orgName}`,
        } : undefined,
      });
    }
  }

  // 3. Immobilisations répétées : 3 passages au garage ou plus en 90 jours.
  for (const v of fleet) {
    const ms = input.maintenances.filter((m) => m.vehicleId === v.id && Date.parse(m.start) >= t - 90 * DAY && Date.parse(m.start) <= t);
    if (ms.length >= 3) {
      const days = ms.reduce((s, m) => s + Math.max(0.5, (Date.parse(m.end) - Date.parse(m.start)) / DAY), 0);
      const cost = ms.reduce((s, m) => s + m.cost, 0);
      out.push({
        id: `immo:${v.id}`, kind: 'immobilisations', level: 'action', amount: cost,
        title: `${v.plate} est passé ${ms.length} fois au garage en 3 mois`,
        why: `${fmt(days)} jour(s) d’immobilisation et ${F(cost)} de réparations. Une panne qui revient mérite un diagnostic complet, ou un autre garage.`,
        link: `/vehicules/${v.id}`, linkLabel: 'Historique d’entretien',
      });
    }
  }

  // 4. Entretien prévu d'après le rythme réel du véhicule (avant que l'alerte ne se déclenche).
  for (const p of input.plans.filter((x) => x.active)) {
    const v = fleet.find((x) => x.id === p.vehicleId);
    if (!v) continue;
    const due = planDue(p, v, now);
    if (due.state !== 'ok' || due.kmLeft === null) continue;
    const pace = kmPerDay(v, input, now);
    if (!pace) continue;
    const days = Math.round(due.kmLeft / pace);
    if (days <= 21) {
      const when = ymd(t + days * DAY);
      out.push({
        id: `entretien:${p.id}`, kind: 'entretien_prevu', level: 'action',
        title: `${p.label} de ${v.plate} à prévoir vers le ${dm(when)}`,
        why: `Encore ${fmt(due.kmLeft)} km, et le véhicule roule environ ${fmt(pace)} km par jour. Réservez le garage maintenant pour éviter de bloquer une location.`,
        link: '/maintenance', linkLabel: 'Planifier',
      });
    }
  }

  // 5. Réservation à risque : départ dans les 3 jours, rien encaissé, ou client à surveiller.
  for (const r of input.reservations.filter((x) => x.status === 'reservee')) {
    const s = Date.parse(r.start);
    if (s < t || s > t + 3 * DAY) continue;
    const c = input.clients.find((x) => x.id === r.clientId);
    const paid = input.payments.filter((p) => p.reservationId === r.id && p.status === 'paye' && (p.kind === 'acompte' || p.kind === 'solde')).reduce((x, p) => x + p.amount, 0);
    const watch = c?.score === 'surveiller';
    if ((paid === 0 && c?.kind !== 'entreprise') || watch) {
      const v = plate(r.vehicleId);
      out.push({
        id: `risque:${r.id}`, kind: 'reservation_risque', level: 'action', amount: r.total,
        title: `Réservation ${r.number} (${c?.name ?? 'client'}) : ${paid === 0 ? 'aucun acompte reçu' : 'client à surveiller'}`,
        why: `Départ le ${dm(r.start.slice(0, 10))} pour ${F(r.total)}${paid === 0 ? ', sans rien d’encaissé' : ''}. ${paid === 0 ? 'Demandez un acompte pour confirmer, sinon le véhicule risque de rester bloqué pour rien.' : 'Vérifiez sa pièce et demandez la caution avant de remettre les clés.'}`,
        link: `/reservations/${r.id}`, linkLabel: 'Voir la réservation',
        message: c?.phone && paid === 0 ? {
          to: c.name, phone: c.phone,
          text: `Bonjour ${c.name}, votre location du ${dm(r.start.slice(0, 10))} (${v}) est bien notée. Pour la confirmer, merci de verser un acompte par Wave ou Orange Money. À très vite, ${input.orgName}`,
        } : undefined,
      });
    }
  }

  // 6. Véhicules libres le week-end qui vient : relancer les clients entreprises.
  const dow = now.getUTCDay();
  const sat = today0 + (6 - dow) * DAY; // samedi qui vient (aujourd'hui si on est samedi)
  if (dow >= 3 && dow <= 6) {
    const satStart = new Date(sat).toISOString();
    const sunEnd = new Date(sat + 2 * DAY).toISOString();
    const busy = new Set([
      ...input.reservations.filter((r) => isActive(r) && r.start < sunEnd && r.end > satStart).map((r) => r.vehicleId),
      ...input.vtc_contracts.filter((c) => c.status === 'actif').map((c) => c.vehicleId),
      ...input.maintenances.filter((m) => m.start < sunEnd && m.end > satStart).map((m) => m.vehicleId),
    ]);
    const free = fleet.filter((v) => !busy.has(v.id));
    if (free.length >= 2) {
      const corp = input.clients.filter((c) => c.kind === 'entreprise' && c.score !== 'blacklist');
      out.push({
        id: `weekend:${ymd(sat)}`, kind: 'weekend_libre', level: 'idee',
        title: `${free.length} véhicules libres ce week-end`,
        why: `${free.slice(0, 4).map((v) => `${v.model} ${v.plate}`).join(', ')}${free.length > 4 ? ` et ${free.length - 4} autre(s)` : ''}. ${corp.length ? `Relancez vos ${corp.length} client(s) entreprise ou vos habitués.` : 'Proposez-les à vos habitués ou en statut WhatsApp.'}`,
        link: '/planning', linkLabel: 'Voir le planning',
        message: {
          to: 'vos clients', phone: '',
          text: `Bonjour, ${input.orgName} a encore des véhicules disponibles ce week-end (${[...new Set(free.map((v) => v.model))].slice(0, 3).join(', ')}). Pour un déplacement, un événement ou une sortie en famille, réservez dès maintenant en répondant à ce message.`,
        },
      });
    }
  }

  // 7. Conseils de prix par catégorie (occupation des 30 derniers jours).
  const p30 = { from: new Date(t - 30 * DAY).toISOString(), to: now.toISOString() };
  const cats = new Map<string, { n: number; days: number; revenue: number }>();
  for (const v of fleet) {
    const rented = input.reservations.filter((r) => r.vehicleId === v.id && isActive(r) && r.start < p30.to && r.end > p30.from)
      .reduce((s, r) => s + Math.max(0, Math.min(Date.parse(r.end), t) - Math.max(Date.parse(r.start), t - 30 * DAY)) / DAY, 0);
    const inVtc = input.vtc_contracts.some((c) => c.vehicleId === v.id && c.status === 'actif');
    if (inVtc) continue; // un véhicule en VTC n'est pas à louer
    const cur = cats.get(v.category) ?? { n: 0, days: 0, revenue: 0 };
    cur.n += 1;
    cur.days += Math.min(30, rented);
    cur.revenue += input.reservations.filter((r) => r.vehicleId === v.id).reduce((s, r) => s + revenueInPeriod(r, p30), 0);
    cats.set(v.category, cur);
  }
  for (const [cat, c] of cats) {
    const occ = c.days / (c.n * 30);
    const rate = input.rates.find((r) => r.category === cat);
    if (!rate) continue;
    if (occ >= 0.85) {
      const up = Math.round((rate.daily * 1.1) / 500) * 500;
      out.push({
        id: `prix+:${cat}`, kind: 'prix_hausse', level: 'idee',
        title: `${cat} : presque toujours louée, le prix peut monter`,
        why: `${Math.round(occ * 100)} % d’occupation sur 30 jours. Passer de ${F(rate.daily)} à ${F(up)} par jour rapporterait environ ${F((up - rate.daily) * c.days)} de plus par mois au même rythme.`,
        link: '/tarifs', linkLabel: 'Modifier le tarif', amount: (up - rate.daily) * c.days,
      });
    } else if (occ <= 0.25 && c.n >= 2) {
      out.push({
        id: `prix-:${cat}`, kind: 'prix_baisse', level: 'idee',
        title: `${cat} : ${c.n} véhicules peu loués`,
        why: `${Math.round(occ * 100)} % d’occupation sur 30 jours. Une offre à la semaine, un prix plus bas ou un passage en VTC d’un des véhicules rapporterait plus que de le laisser au parking.`,
        link: '/tarifs', linkLabel: 'Voir les tarifs',
      });
    }
  }

  // 8. Aide à l'achat : catégorie qui rapporte le plus par véhicule (90 jours).
  const perCat = new Map<string, { n: number; revenue: number }>();
  for (const v of fleet) {
    const m = vehicleMargin(v, input, t - 90 * DAY, t);
    const cur = perCat.get(v.category) ?? { n: 0, revenue: 0 };
    cur.n += 1;
    cur.revenue += m.margin;
    perCat.set(v.category, cur);
  }
  const ranked = [...perCat.entries()].map(([cat, x]) => ({ cat, perMonth: x.revenue / x.n / 3 })).filter((x) => x.perMonth !== 0).sort((a, b) => b.perMonth - a.perMonth);
  if (ranked.length >= 2 && ranked[0].perMonth > 0 && ranked[0].perMonth >= 1.5 * Math.max(1, ranked[ranked.length - 1].perMonth)) {
    const best = ranked[0];
    const worst = ranked[ranked.length - 1];
    out.push({
      id: `achat:${best.cat}`, kind: 'achat', level: 'idee',
      title: `Prochain achat : plutôt un véhicule ${best.cat}`,
      why: `Sur 3 mois, un véhicule ${best.cat} vous laisse en moyenne ${F(best.perMonth)} par mois après dépenses, contre ${F(worst.perMonth)} pour un véhicule ${worst.cat}. Calcul sur vos propres locations, versements VTC, dépenses et entretiens.`,
      link: '/rentabilite', linkLabel: 'Voir la rentabilité',
    });
  }

  // 9. Flotte interne : service ou projet qui dépasse son budget.
  for (const u of input.units ?? []) {
    if (!u.monthlyBudget) continue;
    const spent = input.unitSpend?.find((x) => x.unitId === u.id)?.spent ?? 0;
    const dayOfMonth = now.getUTCDate();
    const daysIn = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
    const projected = dayOfMonth >= 5 ? (spent / dayOfMonth) * daysIn : spent;
    if (projected > u.monthlyBudget * 1.05) {
      out.push({
        id: `budget:${u.id}`, kind: 'budget_service', level: 'action', amount: projected - u.monthlyBudget,
        title: `${u.name} va dépasser son budget véhicules`,
        why: `${F(spent)} dépensés au ${dayOfMonth} du mois ; à ce rythme, ${F(projected)} en fin de mois pour un budget de ${F(u.monthlyBudget)}.`,
        link: '/flotte/couts', linkLabel: 'Voir les coûts',
      });
    }
  }

  // 10. Bons clients qui ne louent plus depuis 3 mois.
  const byClient = new Map<string, { total: number; last: number; n: number }>();
  for (const r of input.reservations.filter((x) => x.status === 'terminee' || x.status === 'en_cours' || x.status === 'reservee')) {
    const cur = byClient.get(r.clientId) ?? { total: 0, last: 0, n: 0 };
    cur.total += r.total;
    cur.n += 1;
    cur.last = Math.max(cur.last, Date.parse(r.end));
    byClient.set(r.clientId, cur);
  }
  const dormant = [...byClient.entries()]
    .filter(([, x]) => x.n >= 2 && x.last < t - 90 * DAY && x.last > t - 365 * DAY)
    .sort((a, b) => b[1].total - a[1].total).slice(0, 3);
  for (const [cid, x] of dormant) {
    const c = input.clients.find((y) => y.id === cid);
    if (!c || c.score === 'blacklist') continue;
    out.push({
      id: `dormant:${cid}`, kind: 'client_dormant', level: 'idee', amount: x.total,
      title: `${c.name} n’a pas loué depuis ${Math.round((t - x.last) / DAY / 30)} mois`,
      why: `${x.n} locations pour ${F(x.total)} au total. Un petit message suffit souvent à faire revenir un bon client.`,
      link: `/clients/${cid}`, linkLabel: 'Voir le client',
      message: c.phone ? {
        to: c.name, phone: c.contactPhone || c.phone,
        text: `Bonjour ${c.contactName || c.name}, cela fait un moment ! ${input.orgName} a des véhicules disponibles si vous avez un déplacement prévu. Je vous fais un bon prix en souvenir de nos précédentes locations. Bonne journée.`,
      } : undefined,
    });
  }

  // 11. Anomalies de carburant et de compteur sur les 30 derniers jours.
  const anomalies = fleetAnomalies({ vehicles: input.vehicles, expenses: input.expenses, trips: input.trips ?? [], interne: !!input.interne }, ymd(t - 30 * DAY), ymd(t));
  if (anomalies.length > 0) {
    const top = anomalies[0];
    const high = anomalies.filter((a) => a.level === 'haute').length;
    out.push({
      id: `anomalies:${ymd(t).slice(0, 7)}`, kind: 'anomalie_flotte', level: 'action', amount: anomalies.reduce((n, a) => n + (a.amount ?? 0), 0),
      title: `${anomalies.length} anomalie${anomalies.length > 1 ? 's' : ''} de carburant ou de compteur à vérifier${high ? `, dont ${high} importante${high > 1 ? 's' : ''}` : ''}`,
      why: `Sur 30 jours. La plus nette : ${ANOMALY_LABEL[top.kind].toLowerCase()}. ${top.text}`,
      link: '/controle', linkLabel: 'Voir le rapport de contrôle',
    });
  }

  // Les actions d'abord, puis les idées ; dans chaque groupe, le plus gros montant en jeu.
  return out.sort((a, b) => (a.level === b.level ? (b.amount ?? 0) - (a.amount ?? 0) : a.level === 'action' ? -1 : 1));
}

export const INSIGHT_LABEL: Record<InsightKind, string> = {
  vehicule_deficitaire: 'Rentabilité', vtc_regularite: 'Chauffeur VTC', immobilisations: 'Pannes répétées', weekend_libre: 'Disponibilités',
  reservation_risque: 'Réservation à risque', prix_hausse: 'Prix', prix_baisse: 'Prix', achat: 'Achat', entretien_prevu: 'Entretien',
  budget_service: 'Budget', client_dormant: 'Client à relancer', anomalie_flotte: 'Contrôle',
};
