// supabase/functions/daily-digest/source.ts
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

// src/domain/currency.ts
var CURRENCIES = {
  XOF: { code: "XOF", label: "FCFA", name: "Franc CFA d’Afrique de l’Ouest (FCFA)", step: 100, saasRate: 1, saasStep: 1, onlinePayment: true },
  XAF: { code: "XAF", label: "FCFA", name: "Franc CFA d’Afrique centrale (FCFA)", step: 100, saasRate: 1, saasStep: 1, onlinePayment: true },
  GNF: { code: "GNF", label: "GNF", name: "Franc guinéen (GNF)", step: 1e3, saasRate: 15, saasStep: 5e3, onlinePayment: false },
  MRU: { code: "MRU", label: "MRU", name: "Ouguiya mauritanien (MRU)", step: 10, saasRate: 0.07, saasStep: 50, onlinePayment: false }
};
var current = "XOF";
function cur() {
  return CURRENCIES[current].label;
}

// src/domain/rules.ts
var DAY_MS = 24 * 60 * 60 * 1e3;
var ACTIVE_STATUSES = ["reservee", "en_cours"];
function isActive(r) {
  return ACTIVE_STATUSES.includes(r.status);
}
function isLate(r, now) {
  return r.status === "en_cours" && Date.parse(r.end) < now.getTime();
}
function lateDays(r, now) {
  if (!isLate(r, now)) return 0;
  return Math.ceil((now.getTime() - Date.parse(r.end)) / DAY_MS);
}
function balanceDue(r, payments, invoices = []) {
  const mine = payments.filter((p) => p.reservationId === r.id && p.status === "paye");
  const paid = mine.filter((p) => p.kind === "acompte" || p.kind === "solde" || p.kind === "frais").reduce((s, p) => s + p.amount, 0) - mine.filter((p) => p.kind === "remboursement").reduce((s, p) => s + p.amount, 0);
  const inv = invoices.filter((i) => i.reservationId === r.id);
  const owed = inv.length ? inv.reduce((s, i) => s + i.totalTtc, 0) : r.total + (r.fees ?? 0);
  return Math.max(0, owed - paid);
}
function cautionHeld(reservationId, payments) {
  const mine = payments.filter((p) => p.reservationId === reservationId && p.status === "paye");
  const inn = mine.filter((p) => p.kind === "caution").reduce((s, p) => s + p.amount, 0);
  const out = mine.filter((p) => p.kind === "remboursement_caution").reduce((s, p) => s + p.amount, 0);
  return Math.max(0, inn - out);
}
function expiryAlerts(vehicles, now, withinDays = 30) {
  const out = [];
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  for (const v of vehicles) {
    const docs = [
      ["assurance", v.insuranceExpiry],
      ["visite technique", v.inspectionExpiry],
      ["vignette", v.vignetteExpiry]
    ];
    for (const [document, date] of docs) {
      if (!date) continue;
      const daysLeft = Math.round((Date.parse(date + "T00:00:00Z") - today) / DAY_MS);
      if (daysLeft <= withinDays) out.push({ vehicleId: v.id, document, date, daysLeft });
    }
  }
  return out.sort((a, b) => a.daysLeft - b.daysLeft);
}

// src/domain/tariff.ts
function passengerSeats(v, withDriver) {
  if (!v.seats) return null;
  return Math.max(0, v.seats - (withDriver || v.driverRequired ? 1 : 0));
}

// src/domain/departures.ts
var DAY = 864e5;
var pad = (n) => String(n).padStart(2, "0");
var frDay = (iso) => iso.slice(0, 10).split("-").reverse().join("/");
var isLive = (d) => d.status === "ouverte" || d.status === "confirmee";
var seatsOf = (b) => b.adults + b.children;
var holdsSeats = (b) => b.status !== "annulee";
function seatLimit(d, vehicle) {
  const v = vehicle ? passengerSeats(vehicle, true) : null;
  return v != null ? Math.min(d.capacity, v) : d.capacity;
}
function fillOf(d, bookings, vehicle) {
  const mine = bookings.filter((b) => b.departureId === d.id && holdsSeats(b));
  const booked = mine.reduce((n, b) => n + seatsOf(b), 0);
  const limit = seatLimit(d, vehicle);
  return {
    booked,
    limit,
    left: Math.max(0, limit - booked),
    bookings: mine.length,
    revenue: mine.reduce((n, b) => n + b.total, 0),
    belowMin: d.minPax != null && booked < d.minPax,
    over: booked > limit
  };
}
function invoicesOf(bookingId, invoices) {
  const credited = new Set(invoices.filter((i) => i.kind === "avoir" && i.relatedInvoiceId).map((i) => i.relatedInvoiceId));
  return invoices.filter((i) => i.kind !== "avoir" && !credited.has(i.id) && (i.bookingIds ?? []).includes(bookingId));
}
function paidOnBooking(bookingId, payments) {
  return payments.filter((p) => p.bookingId === bookingId).reduce((n, p) => n + (p.kind === "remboursement" ? -p.amount : p.amount), 0);
}
function owedByPassenger(b, invoices) {
  if (b.payer === "hotel") return 0;
  const inv = invoicesOf(b.id, invoices);
  if (inv.length) return inv.reduce((n, i) => n + i.totalTtc, 0);
  return b.status === "annulee" ? 0 : b.total;
}
function bookingBalance(b, invoices, payments) {
  const owed = owedByPassenger(b, invoices);
  const paid = paidOnBooking(b.id, payments);
  return { owed, paid, remaining: Math.max(0, owed - paid), refund: Math.max(0, paid - owed) };
}
function paidOnInvoice(invoiceId, payments) {
  return payments.filter((p) => p.invoiceId === invoiceId).reduce((n, p) => n + (p.kind === "remboursement" ? -p.amount : p.amount), 0);
}
function departureAlerts(departures, bookings, vehicles, invoices, payments, now, hhmm2 = (iso) => `${new Date(iso).getHours()}h${pad(new Date(iso).getMinutes())}`) {
  const t = now.getTime();
  const out = [];
  for (const d of departures.filter((x) => isLive(x) && Date.parse(x.start) > t && Date.parse(x.start) - t <= 2 * DAY)) {
    const v = vehicles.find((x) => x.id === d.vehicleId);
    const f = fillOf(d, bookings, v);
    const when = `${frDay(d.start)} à ${hhmm2(d.start)}`;
    const soon = Date.parse(d.start) - t < DAY;
    if (f.booked === 0) continue;
    if (!d.vehicleId) {
      out.push({
        id: `sortie-vehicule:${d.id}`,
        departureId: d.id,
        kind: "sortie_sans_vehicule",
        level: soon ? "urgent" : "attention",
        title: `Sortie sans véhicule : ${d.label}`,
        detail: `${when} · ${f.booked} place${f.booked > 1 ? "s" : ""} vendue${f.booked > 1 ? "s" : ""} sur ${d.capacity}. Affectez un véhicule et un chauffeur.`
      });
    } else if (f.over) {
      out.push({
        id: `sortie-complete:${d.id}`,
        departureId: d.id,
        kind: "sortie_complete",
        level: "urgent",
        title: `Plus d’inscrits que de places : ${d.label}`,
        detail: `${when} · ${f.booked} inscrits pour ${f.limit} places. Prenez un véhicule plus grand ou un second véhicule.`
      });
    }
    if (f.belowMin) {
      out.push({
        id: `sortie-seuil:${d.id}`,
        departureId: d.id,
        kind: "sortie_seuil",
        level: "attention",
        title: `Seuil non atteint : ${d.label}`,
        detail: `${when} · ${f.booked} inscrits sur ${d.minPax} minimum. Prenez un véhicule plus petit ou reportez la sortie.`
      });
    }
    if (soon) {
      const due = bookings.filter((b) => b.departureId === d.id && b.status === "confirmee" && bookingBalance(b, invoices, payments).remaining > 0);
      if (due.length) {
        const sum = due.reduce((n, b) => n + bookingBalance(b, invoices, payments).remaining, 0);
        out.push({
          id: `sortie-soldes:${d.id}`,
          departureId: d.id,
          kind: "sortie_soldes",
          level: "info",
          title: `${due.length} solde${due.length > 1 ? "s" : ""} à encaisser : ${d.label}`,
          detail: `${when} · ${new Intl.NumberFormat("fr-FR").format(sum).replace(/ | /g, " ")} ${cur()} restent à payer, à encaisser au ramassage.`
        });
      }
    }
  }
  return out;
}
function departureMargin(d, bookings) {
  const mine = bookings.filter((b) => b.departureId === d.id && holdsSeats(b));
  const pax = mine.reduce((n, b) => n + seatsOf(b), 0);
  const revenue = mine.reduce((n, b) => n + b.total, 0);
  const fixed = Math.max(0, d.fixedCost ?? 0);
  const per = Math.max(0, d.perPaxCost ?? 0);
  const variable = per * pax;
  const cost = fixed + variable;
  const margin = revenue - cost;
  const avgPrice = pax > 0 ? Math.round(revenue / pax) : d.priceAdult || null;
  const unit = (avgPrice ?? 0) - per;
  const breakEven = fixed === 0 ? per > 0 && unit <= 0 ? null : 0 : unit > 0 ? Math.ceil(fixed / unit) : null;
  const verdict = fixed === 0 && per === 0 ? "sans_cout" : margin >= 0 && pax > 0 ? "rentable" : "sous_seuil";
  return {
    pax,
    revenue,
    fixed,
    variable,
    cost,
    margin,
    marginRate: revenue > 0 ? Math.round(margin / revenue * 100) : null,
    avgPrice,
    breakEven,
    missing: breakEven === null ? 0 : Math.max(0, breakEven - pax),
    verdict
  };
}

// src/domain/excursionIncome.ts
var DAY2 = 864e5;
var day = (t) => new Date(t).toISOString().slice(0, 10);
var done = (d, now) => d.status === "terminee" || d.status !== "annulee" && Date.parse(d.end) <= now.getTime();
function collectedOn(d, bookings, payments, invoices) {
  const mine = bookings.filter((b) => b.departureId === d.id && b.status !== "annulee");
  let total = 0;
  for (const b of mine) {
    total += payments.filter((p) => p.bookingId === b.id).reduce((n, p) => n + (p.kind === "remboursement" ? -p.amount : p.amount), 0);
    if (b.payer === "hotel") {
      for (const inv of invoicesOf(b.id, invoices)) {
        const share = inv.totalTtc > 0 ? Math.min(1, paidOnInvoice(inv.id, payments) / inv.totalTtc) : 0;
        total += share * b.total;
      }
    }
  }
  return Math.round(total);
}
function excursionsOf(vehicleId, input, from, to, now) {
  const bookings = input.departure_bookings ?? [];
  const payments = input.departure_payments ?? [];
  const invoices = input.invoices ?? [];
  const list = (input.departures ?? []).filter((d) => d.vehicleId === vehicleId && done(d, now) && Date.parse(d.start) >= from && Date.parse(d.start) < to);
  const dayKeys = /* @__PURE__ */ new Set();
  let revenue = 0;
  let costs = 0;
  let days = 0;
  const intervals = [];
  for (const d of list) {
    revenue += collectedOn(d, bookings, payments, invoices);
    costs += departureMargin(d, bookings).cost;
    const s = Date.parse(d.start);
    const e = Date.parse(d.end);
    intervals.push([s, e]);
    days += Math.max(0, e - s) / DAY2;
    if ((d.fixedCost ?? 0) > 0) for (let t = Date.parse(day(s) + "T00:00:00Z"); t <= e; t += DAY2) dayKeys.add(day(t));
  }
  return { count: list.length, revenue, costs, days, intervals, dayKeys };
}
function countedTwice(e, x) {
  return (e.kind === "carburant" || e.kind === "peage") && x.dayKeys.has(e.date);
}

// src/domain/expenses.ts
var EXPENSE_KINDS = [
  ["carburant", "Carburant"],
  ["reparation", "Réparation"],
  ["pieces", "Pièces"],
  ["pneus", "Pneus"],
  ["assurance", "Assurance"],
  ["taxes", "Vignette et taxes"],
  ["amende", "Amende"],
  ["peage", "Péage"],
  ["lavage", "Lavage"],
  ["autre", "Autre"]
];
var expenseLabel = Object.fromEntries(EXPENSE_KINDS);

// src/domain/reports.ts
function overlapMs(aStart, aEnd, bStart, bEnd) {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
}
function counted(r) {
  return r.status === "en_cours" || r.status === "terminee" || r.status === "reservee";
}
function revenueInPeriod(r, p) {
  if (!counted(r)) return 0;
  const s = Date.parse(r.start);
  const e = Date.parse(r.end);
  const ps = Date.parse(p.from);
  const pe = Date.parse(p.to);
  const span = e - s;
  const base = span > 0 ? r.total * overlapMs(s, e, ps, pe) / span : 0;
  const fees = r.fees && e >= ps && e < pe ? r.fees : 0;
  return base + fees;
}

// src/domain/vtcPlus.ts
function transportPaperAlerts(vehicles, now, within = 30) {
  const t = Date.parse(now.toISOString().slice(0, 10) + "T00:00:00Z");
  const out = [];
  for (const v of vehicles) {
    if (v.outOfService) continue;
    const papers = [
      ["licence", "Licence de transport", v.transportLicenseExpiry],
      ["carte", "Carte de taxi", v.taxiCardExpiry]
    ];
    for (const [paper, label, expiry] of papers) {
      if (!expiry) continue;
      const days = Math.round((Date.parse(expiry + "T00:00:00Z") - t) / 864e5);
      if (days <= within) out.push({ vehicleId: v.id, plate: v.plate, paper, label, expiry, expired: days < 0, days });
    }
  }
  return out.sort((a, b) => a.days - b.days);
}

// src/domain/verification.ts
var day2 = (iso) => Date.parse(iso.slice(0, 10) + "T00:00:00Z");
function age(birth, now) {
  const b = /* @__PURE__ */ new Date(birth + "T00:00:00Z");
  let a = now.getUTCFullYear() - b.getUTCFullYear();
  if (now.getUTCMonth() < b.getUTCMonth() || now.getUTCMonth() === b.getUTCMonth() && now.getUTCDate() < b.getUTCDate()) a--;
  return a;
}
function verificationOf(c, now, minAge = 0) {
  const issues = [];
  const docs = c.documents ?? {};
  const today = day2(now.toISOString());
  if (!c.idNumber) issues.push("Numéro de la pièce d’identité");
  if (!docs.idFront) issues.push("Photo de la pièce d’identité");
  if (!c.licenseNumber) issues.push("Numéro du permis");
  if (!c.licenseExpiry) issues.push("Date de validité du permis");
  if (!docs.license) issues.push("Photo du permis");
  if (c.kind !== "entreprise" && !(c.refName && c.refPhone)) issues.push("Second contact joignable (nom et téléphone d’un proche)");
  const expired = [];
  if (c.idExpiry && day2(c.idExpiry) < today) expired.push("Pièce d’identité expirée");
  if (c.licenseExpiry && day2(c.licenseExpiry) < today) expired.push("Permis expiré");
  const young = minAge > 0 && c.birthDate && age(c.birthDate, now) < minAge ? [`Conducteur de moins de ${minAge} ans`] : [];
  const blocking = [...expired, ...young];
  const ready = issues.length === 0 && blocking.length === 0;
  if (c.verifiedAt) return { state: blocking.length ? "a_revoir" : "verifie", issues: blocking, ready };
  return { state: blocking.length ? "a_revoir" : "incomplet", issues: [...blocking, ...issues.map((i) => `Manque : ${i.charAt(0).toLowerCase()}${i.slice(1)}`)], ready };
}
var LATE_MARGIN = 2 * 3600 * 1e3;

// src/domain/maintenancePlan.ts
var SOON_KM = 1e3;
var SOON_DAYS = 15;
function addMonths(iso, months) {
  const d = /* @__PURE__ */ new Date(iso + "T00:00:00Z");
  const day5 = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day5, last));
  return d.toISOString().slice(0, 10);
}
function planDue(plan, vehicle, now) {
  const nextKm = plan.everyKm ? (plan.lastKm ?? 0) + plan.everyKm : null;
  const base = plan.lastDate ?? plan.createdAt.slice(0, 10);
  const nextDate = plan.everyMonths ? addMonths(base, plan.everyMonths) : null;
  const kmLeft = nextKm !== null ? nextKm - vehicle.mileage : null;
  const today = Date.parse(now.toISOString().slice(0, 10) + "T00:00:00Z");
  const daysLeft = nextDate ? Math.round((Date.parse(nextDate + "T00:00:00Z") - today) / 864e5) : null;
  const over = kmLeft !== null && kmLeft < 0 || daysLeft !== null && daysLeft < 0;
  const soon = !over && (kmLeft !== null && kmLeft <= SOON_KM || daysLeft !== null && daysLeft <= SOON_DAYS);
  const fmt3 = (n) => n.toLocaleString("fr-FR");
  const parts = [];
  if (kmLeft !== null) parts.push(kmLeft < 0 ? `dépassé de ${fmt3(-kmLeft)} km` : `dans ${fmt3(kmLeft)} km`);
  if (daysLeft !== null) parts.push(daysLeft < 0 ? `en retard de ${-daysLeft} jour(s)` : daysLeft === 0 ? "aujourd’hui" : `dans ${daysLeft} jour(s)`);
  return { plan, nextKm, nextDate, kmLeft, daysLeft, state: over ? "depasse" : soon ? "bientot" : "ok", text: parts.join(" ou ") };
}

// src/domain/vtc.ts
var DAY3 = 864e5;
var isoDay = (d) => d.toISOString().slice(0, 10);
var parse = (iso) => Date.parse(iso.slice(0, 10) + "T00:00:00Z");
var isRestDay = (c, day5) => c.restDays.includes(new Date(parse(day5)).getUTCDay());
var mineOf = (rows, id) => (rows ?? []).filter((r) => r.contractId === id);
function isDueDay(c, day5, offDays) {
  return day5 >= c.startDate && (!c.endDate || day5 <= c.endDate) && !isRestDay(c, day5) && !offDays.has(day5);
}
function vtcBalance(c, payments, expenses, now, adjustments = []) {
  const today = isoDay(now);
  const active = c.status === "actif" || c.status === "suspendu";
  const until = active ? today : c.endDate ?? today;
  const adj = mineOf(adjustments, c.id);
  const offDays = new Set(adj.filter((a) => a.kind === "jour_offert").map((a) => a.day));
  const mine = mineOf(payments, c.id).slice().sort((x, y) => x.paidOn.localeCompare(y.paidOn));
  let expectedDays = 0;
  let penalties = 0;
  const fee = Math.max(0, c.lateFee ?? 0);
  const grace = Math.max(0, c.graceDays ?? 2);
  let k = 0;
  let paidCum = 0;
  const end = c.endDate && c.endDate < until ? c.endDate : until;
  for (let t = parse(c.startDate); t <= parse(end); t += DAY3) {
    const day5 = isoDay(new Date(t));
    const arrears = expectedDays * c.dailyAmount - paidCum;
    while (k < mine.length && mine[k].paidOn <= day5) paidCum += mine[k++].amount;
    if (!isDueDay(c, day5, offDays)) continue;
    if (fee > 0 && arrears > grace * c.dailyAmount) penalties += fee;
    expectedDays++;
  }
  const daysOff = [...offDays].filter((d) => d >= c.startDate && d <= end && !isRestDay(c, d)).length;
  const expected = expectedDays * c.dailyAmount;
  const paid = mine.reduce((s, p) => s + p.amount, 0);
  const charges = expenses.filter((e) => e.vtcContractId === c.id && e.chargedTo === "chauffeur").reduce((s, e) => s + e.amount, 0);
  const sum = (kind) => adj.filter((a) => a.kind === kind).reduce((s, a) => s + a.amount, 0);
  const advances = sum("avance");
  const retained = sum("retenue_caution");
  const credits = sum("remise") + retained;
  const balance = expected + charges + penalties + advances - credits - paid;
  const todayDue = c.status === "actif" && isDueDay(c, today, offDays) ? c.dailyAmount : 0;
  const paidToday = mine.filter((p) => p.paidOn === today).reduce((s, p) => s + p.amount, 0);
  const lastPaidOn = mine.length ? mine[mine.length - 1].paidOn : null;
  const from = isoDay(new Date(Math.max(parse(c.startDate), parse(today) - 29 * DAY3)));
  let windowDays = 0;
  for (let t = parse(from); t <= parse(end); t += DAY3) if (isDueDay(c, isoDay(new Date(t)), offDays)) windowDays++;
  const windowPaid = mine.filter((p) => p.paidOn >= from && p.paidOn <= today).reduce((s, p) => s + p.amount, 0);
  const regularity2 = windowDays ? Math.min(1, windowPaid / (windowDays * c.dailyAmount)) : 1;
  let progress = null;
  let remainingPrice = null;
  let estimatedEnd = null;
  if (c.formula === "location_vente" && c.totalPrice) {
    const towardVehicle = Math.max(0, paid + credits - charges - penalties - advances);
    progress = Math.min(1, towardVehicle / c.totalPrice);
    remainingPrice = Math.max(0, c.totalPrice - towardVehicle);
    const perWeek = c.dailyAmount * (7 - new Set(c.restDays).size);
    if (perWeek > 0) estimatedEnd = isoDay(new Date(parse(today) + Math.ceil(remainingPrice / perWeek * 7) * DAY3));
  }
  return {
    expectedDays,
    expected,
    charges,
    penalties,
    advances,
    credits,
    paid,
    balance,
    daysBehind: balance > 0 ? Math.ceil(balance / c.dailyAmount) : 0,
    todayDue,
    paidToday,
    lastPaidOn,
    regularity: regularity2,
    progress,
    remainingPrice,
    estimatedEnd,
    daysOff,
    cautionLeft: Math.max(0, c.caution - retained)
  };
}
function vtcDay(c, payments, adjustments, day5) {
  const offDays = new Set(mineOf(adjustments, c.id).filter((a) => a.kind === "jour_offert").map((a) => a.day));
  const paid = mineOf(payments, c.id).filter((p) => p.paidOn === day5).reduce((s, p) => s + p.amount, 0);
  if (day5 < c.startDate || c.endDate && day5 > c.endDate || c.status === "termine" || c.status === "transfere") return { due: 0, paid, state: "hors_contrat" };
  if (offDays.has(day5)) return { due: 0, paid, state: "non_du" };
  if (isRestDay(c, day5) || c.status !== "actif") return { due: 0, paid, state: "repos" };
  const due = c.dailyAmount;
  return { due, paid, state: paid >= due ? "paye" : paid > 0 ? "partiel" : "non_paye" };
}

// src/domain/fuel.ts
var PAYMENTS = [
  ["especes", "Espèces"],
  ["carte_carburant", "Carte carburant"],
  ["mobile_money", "Mobile money"],
  ["virement", "Virement"],
  ["autre", "Autre"]
];
var paymentLabel = Object.fromEntries(PAYMENTS);
var ANOMALY_RATIO = 1.25;
var MIN_HISTORY = 3;
var MAX_SEGMENT_KM = 5e3;
var isFuel = (e) => e.kind === "carburant";
var liters = (e) => e.liters == null ? null : Number(e.liters);
function fuelSegments(expenses, vehicleId) {
  const fills = expenses.filter((e) => isFuel(e) && e.vehicleId === vehicleId).sort((a, b) => a.date.localeCompare(b.date) || (a.mileage ?? 0) - (b.mileage ?? 0));
  const out = [];
  let anchor = null;
  let accL = 0;
  let accAmount = 0;
  for (const f of fills) {
    const l = liters(f);
    if (l == null || f.mileage == null) {
      anchor = null;
      continue;
    }
    if (anchor && f.mileage <= (anchor.mileage ?? 0)) {
      anchor = f.fullTank === false ? null : f;
      accL = 0;
      accAmount = 0;
      continue;
    }
    if (!anchor) {
      if (f.fullTank !== false) {
        anchor = f;
        accL = 0;
        accAmount = 0;
      }
      continue;
    }
    accL += l;
    accAmount += f.amount;
    if (f.fullTank !== false) {
      const km = f.mileage - (anchor.mileage ?? 0);
      if (km > 0 && km <= MAX_SEGMENT_KM && accL > 0) {
        out.push({ vehicleId, fromKm: anchor.mileage ?? 0, toKm: f.mileage, km, liters: round2(accL), amount: accAmount, date: f.date, per100: round1(accL / km * 100) });
      }
      anchor = f;
      accL = 0;
      accAmount = 0;
    }
  }
  return out;
}
function fuelAnomaly(expenses, vehicleId) {
  const segs = fuelSegments(expenses, vehicleId);
  if (segs.length < MIN_HISTORY + 1) return null;
  const last = segs[segs.length - 1];
  const usual = median(segs.slice(0, -1).slice(-10).map((s) => s.per100));
  if (usual <= 0 || last.per100 < usual * ANOMALY_RATIO) return null;
  return { vehicleId, segment: last, usual, excess: Math.round((last.per100 / usual - 1) * 100) };
}
function cardSpend(expenses, cardId, month) {
  return expenses.filter((e) => e.fuelCardId === cardId && e.date.startsWith(month)).reduce((n, e) => n + e.amount, 0);
}
var cardName = (c) => `${c.provider} ···· ${c.last4}${c.label ? ` · ${c.label}` : ""}`;
function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
var round1 = (n) => Math.round(n * 10) / 10;
var round2 = (n) => Math.round(n * 100) / 100;

// src/domain/alerts.ts
var DAY4 = 864e5;
var OPS = ["direction", "agent"];
var FIN = ["direction", "comptable"];
var FLEET = ["direction", "agent", "mecanicien"];
var fcfa = (n) => `${new Intl.NumberFormat("fr-FR").format(Math.round(n)).replace(/ | /g, " ")} ${cur()}`;
var COUNTRY_UTC_OFFSET = {
  SN: 0,
  CI: 0,
  GN: 0,
  MR: 0,
  ML: 0,
  BF: 0,
  TG: 0,
  GM: 0,
  GW: 0,
  SL: 0,
  LR: 0,
  GH: 0,
  BJ: 60,
  NE: 60,
  CM: 60,
  GA: 60,
  CG: 60,
  TD: 60,
  CF: 60,
  GQ: 60,
  NG: 60,
  MA: 60,
  TN: 60,
  DZ: 60,
  CD: 60
};
function localDay(now, offsetMin) {
  const local = now.getTime() + offsetMin * 6e4;
  const start = Math.floor(local / DAY4) * DAY4 - offsetMin * 6e4;
  return { start, end: start + DAY4 };
}
function hhmm(iso, offsetMin) {
  const d = new Date(Date.parse(iso) + offsetMin * 6e4);
  return `${String(d.getUTCHours()).padStart(2, "0")}h${String(d.getUTCMinutes()).padStart(2, "0")}`;
}
function dmy(isoDate) {
  const [y, m, d] = isoDate.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}
var rank = { urgent: 0, attention: 1, info: 2 };
function buildAlerts(input, now, offsetMin = -now.getTimezoneOffset()) {
  const out = [];
  const { start: today, end: tomorrow } = localDay(now, offsetMin);
  const t = now.getTime();
  const vehicle = (id) => input.vehicles.find((v) => v.id === id);
  const client = (id) => input.clients.find((c) => c.id === id);
  const vLabel = (id) => {
    const v = vehicle(id);
    return v ? `${v.brand} ${v.model} (${v.plate})` : "Véhicule";
  };
  const cName = (id) => client(id)?.name ?? "Client";
  for (const r of input.reservations) {
    const s = Date.parse(r.start);
    const e = Date.parse(r.end);
    const link = `/reservations/${r.id}`;
    if (r.status === "en_cours") {
      if (e < t) {
        const d = lateDays(r, now);
        out.push({
          id: `retard:${r.id}`,
          kind: "retard",
          level: "urgent",
          link,
          roles: OPS,
          title: `Retour en retard : ${vLabel(r.vehicleId)}`,
          detail: `${cName(r.clientId)} · contrat ${r.number} · prévu le ${dmy(r.end)} à ${hhmm(r.end, offsetMin)}, ${(t - e) / 36e5 < 24 ? `${Math.floor((t - e) / 36e5)} h` : `${d} jour${d > 1 ? "s" : ""}`} de retard${t - e >= 36e5 ? ` · procédure de non-retour : ${t - e >= 24 * 36e5 ? "dossier de plainte" : t - e >= 6 * 36e5 ? "joindre le second contact" : "appeler le client"}` : ""}`
        });
      } else if (e < tomorrow) {
        out.push({
          id: `retour:${r.id}`,
          kind: "retour_jour",
          level: "info",
          link,
          roles: OPS,
          title: `Retour aujourd’hui à ${hhmm(r.end, offsetMin)} : ${vLabel(r.vehicleId)}`,
          detail: `${cName(r.clientId)} · contrat ${r.number}`
        });
      } else if (e < tomorrow + DAY4) {
        out.push({
          id: `retour-demain:${r.id}`,
          kind: "retour_demain",
          level: "info",
          link,
          roles: OPS,
          title: `Retour demain à ${hhmm(r.end, offsetMin)} : ${vLabel(r.vehicleId)}`,
          detail: `${cName(r.clientId)} · contrat ${r.number} · rappelez le client ou proposez une prolongation`
        });
      }
    }
    if (r.status === "reservee" && s < t + 2 * DAY4) {
      const prev = input.reservations.find((x) => x.id !== r.id && x.vehicleId === r.vehicleId && x.status === "en_cours" && Date.parse(x.end) <= t);
      if (prev) {
        out.push({
          id: `menace:${r.id}`,
          kind: "depart_menace",
          level: "urgent",
          link,
          roles: OPS,
          title: `Départ ${s < tomorrow ? "à" : "le " + dmy(r.start) + " à"} ${hhmm(r.start, offsetMin)} menacé : ${vLabel(r.vehicleId)} pas encore rentré`,
          detail: `${cName(r.clientId)} · contrat ${r.number} · location ${prev.number} en retard depuis le ${dmy(prev.end)}. Relancez le client ou changez de véhicule.`
        });
      }
    }
    if (r.status === "reservee") {
      if (s < today) {
        out.push({
          id: `depart:${r.id}`,
          kind: "depart_non_fait",
          level: "urgent",
          link,
          roles: OPS,
          title: `Départ non enregistré : ${vLabel(r.vehicleId)}`,
          detail: `${cName(r.clientId)} · contrat ${r.number} · départ prévu le ${dmy(r.start)}. Enregistrez le départ ou annulez la réservation.`
        });
      } else if (s < tomorrow) {
        out.push({
          id: `depart:${r.id}`,
          kind: "depart_jour",
          level: "info",
          link,
          roles: OPS,
          title: `Départ aujourd’hui à ${hhmm(r.start, offsetMin)} : ${vLabel(r.vehicleId)}`,
          detail: `${cName(r.clientId)} · contrat ${r.number}`
        });
      }
    }
    if (r.status === "reservee" && s < t + 7 * DAY4 || r.status === "en_cours") {
      const c = client(r.clientId);
      if (c && !r.withDriver && c.licenseExpiry && Date.parse(c.licenseExpiry + "T23:59:59Z") < e) {
        const expired = Date.parse(c.licenseExpiry + "T23:59:59Z") < t;
        out.push({
          id: `permis:${r.id}`,
          kind: "permis",
          level: "urgent",
          link: `/clients/${c.id}`,
          roles: OPS,
          title: `Permis ${expired ? "expiré" : "expirant pendant la location"} : ${c.name}`,
          detail: `Permis valable jusqu’au ${dmy(c.licenseExpiry)} · contrat ${r.number} jusqu’au ${dmy(r.end)}`
        });
      }
      if (c && c.score !== "blacklist" && r.status === "reservee" && !r.withDriver && s < t + 2 * DAY4) {
        const v = verificationOf(c, now);
        if (v.state !== "verifie") {
          out.push({
            id: `dossier:${r.id}`,
            kind: "dossier_client",
            level: s < t + DAY4 ? "urgent" : "attention",
            link: `/clients/${c.id}`,
            roles: OPS,
            title: `Dossier client ${v.state === "a_revoir" ? "à revoir" : "non vérifié"} : ${c.name}`,
            detail: `Départ ${r.number} le ${dmy(r.start)} · ${v.issues[0] ?? "pièces à contrôler"}`
          });
        }
      }
      if (c?.score === "blacklist" && r.status === "reservee") {
        out.push({
          id: `noire:${r.id}`,
          kind: "liste_noire",
          level: "urgent",
          link,
          roles: OPS,
          title: `Client sur liste noire : ${c.name}`,
          detail: `Réservation ${r.number} prévue le ${dmy(r.start)}.`
        });
      }
    }
    if (r.status === "terminee") {
      const due = balanceDue(r, input.payments, input.invoices);
      if (due > 0) {
        out.push({
          id: `impaye:${r.id}`,
          kind: "impaye",
          level: "attention",
          link,
          roles: FIN,
          title: `Solde impayé : ${fcfa(due)}`,
          detail: `${cName(r.clientId)} · contrat ${r.number} terminé le ${dmy(r.end)}`
        });
      }
      const held = cautionHeld(r.id, input.payments);
      if (held > 0 && due <= 0) {
        out.push({
          id: `caution:${r.id}`,
          kind: "caution_a_rendre",
          level: "attention",
          link,
          roles: ["direction", "agent", "comptable"],
          title: `Caution à rendre : ${fcfa(held)}`,
          detail: `${cName(r.clientId)} · contrat ${r.number} terminé le ${dmy(r.end)}`
        });
      }
    }
  }
  for (const a of expiryAlerts(input.vehicles.filter((v) => !v.outOfService), now, 30)) {
    const what2 = a.document === "assurance" ? "Assurance" : a.document === "vignette" ? "Vignette" : "Visite technique";
    out.push({
      id: `doc:${a.vehicleId}:${a.document}`,
      kind: "document",
      level: a.daysLeft <= 7 ? "urgent" : "attention",
      link: "/vehicules",
      roles: FLEET,
      title: a.daysLeft < 0 ? `${what2} expirée : ${vLabel(a.vehicleId)}` : `${what2} à renouveler : ${vLabel(a.vehicleId)}`,
      detail: a.daysLeft < 0 ? `Expirée depuis le ${dmy(a.date)}. Ne pas louer ce véhicule avant renouvellement.` : a.daysLeft === 0 ? `Expire aujourd’hui (${dmy(a.date)}).` : `Expire le ${dmy(a.date)}, dans ${a.daysLeft} jour${a.daysLeft > 1 ? "s" : ""}.`
    });
  }
  for (const a of transportPaperAlerts(input.vehicles, now, 30)) {
    out.push({
      id: `transport:${a.vehicleId}:${a.paper}`,
      kind: "document",
      level: a.days <= 7 ? "urgent" : "attention",
      link: `/vehicules/${a.vehicleId}`,
      roles: FLEET,
      title: a.expired ? `${a.label} expirée : ${vLabel(a.vehicleId)}` : `${a.label} à renouveler : ${vLabel(a.vehicleId)}`,
      detail: a.expired ? `Expirée depuis le ${dmy(a.expiry)}. Le chauffeur ne doit pas rouler pour une plateforme avant renouvellement.` : a.days === 0 ? `Expire aujourd’hui (${dmy(a.expiry)}).` : `Expire le ${dmy(a.expiry)}, dans ${a.days} jour${a.days > 1 ? "s" : ""}.`
    });
  }
  for (const m of input.maintenances) {
    const s = Date.parse(m.start);
    if (s >= today && s < tomorrow) {
      out.push({
        id: `entretien:${m.id}`,
        kind: "entretien_jour",
        level: "info",
        link: "/maintenance",
        roles: ["direction", "mecanicien"],
        title: `Entretien aujourd’hui : ${vLabel(m.vehicleId)}`,
        detail: `${m.label} à ${hhmm(m.start, offsetMin)}`
      });
    }
  }
  for (const p of input.plans ?? []) {
    if (!p.active) continue;
    const v = vehicle(p.vehicleId);
    if (!v || v.outOfService) continue;
    const d = planDue(p, v, now);
    if (d.state === "ok") continue;
    out.push({
      id: `plan:${p.id}`,
      kind: "entretien_a_prevoir",
      level: d.state === "depasse" ? "attention" : "info",
      link: `/maintenance`,
      roles: ["direction", "mecanicien"],
      title: `${p.label} ${d.state === "depasse" ? "à faire" : "à prévoir"} : ${vLabel(p.vehicleId)}`,
      detail: `Échéance ${d.text}`
    });
  }
  if (input.vtc) {
    for (const c of input.vtc.contracts) {
      if (c.status !== "actif") continue;
      const b = vtcBalance(c, input.vtc.payments, input.vtc.expenses, now, input.vtc.adjustments);
      if (b.daysBehind < 2) continue;
      const name = input.vtc.drivers.find((d) => d.id === c.driverId)?.name ?? "Chauffeur";
      out.push({
        id: `vtc:${c.id}`,
        kind: "vtc_retard",
        level: b.daysBehind >= 5 ? "urgent" : "attention",
        link: `/vtc/${c.id}`,
        roles: ["direction", "agent", "comptable"],
        title: `Versements VTC en retard : ${name}`,
        detail: `${fcfa(b.balance)} dus (${b.daysBehind} jours) · ${vLabel(c.vehicleId)}${b.lastPaidOn ? ` · dernier versement le ${dmy(b.lastPaidOn)}` : ""}`
      });
    }
  }
  for (const b of input.bookingRequests ?? []) {
    if (b.status !== "nouvelle") continue;
    const soon = Date.parse(b.start) - t < 2 * DAY4;
    out.push({
      id: `demande:${b.id}`,
      kind: "demande_en_ligne",
      level: soon ? "urgent" : "attention",
      link: "/demandes",
      roles: OPS,
      title: `Demande en ligne à traiter : ${b.companyName ? `${b.companyName} (${b.name})` : b.name}`,
      detail: `${b.category} du ${dmy(b.start)} au ${dmy(b.end)}${soon ? " · départ dans moins de 48 h" : ""}`
    });
  }
  for (const dr of (input.drivers ?? []).filter((x) => x.active && x.licenseExpiry)) {
    const exp = Date.parse(dr.licenseExpiry + "T23:59:59Z");
    const mission = input.reservations.find((r) => r.driverId === dr.id && (r.status === "reservee" || r.status === "en_cours") && Date.parse(r.end) > exp);
    if (exp < t || mission || exp - t < 30 * DAY4) {
      out.push({
        id: `permis-chauffeur:${dr.id}`,
        kind: "permis_chauffeur",
        level: exp < t || mission ? "urgent" : "attention",
        link: "/chauffeurs",
        roles: OPS,
        title: exp < t ? `Permis expiré : ${dr.name}` : mission ? `Permis de ${dr.name} expiré avant la fin d’une mission` : `Permis de ${dr.name} à renouveler`,
        detail: `${exp < t ? "Expiré le" : "Valable jusqu’au"} ${dmy(dr.licenseExpiry)}${mission ? ` · contrat ${mission.number} jusqu’au ${dmy(mission.end)} : changez de chauffeur` : ""}`
      });
    }
  }
  for (const d of input.declarations ?? []) {
    const r = input.reservations.find((x) => x.id === d.reservationId);
    if (d.status !== "declare" || !r || r.status === "annulee") continue;
    out.push({
      id: `acompte:${d.id}`,
      kind: "acompte_declare",
      level: Date.parse(r.start) - t < DAY4 ? "urgent" : "attention",
      link: `/reservations/${r.id}`,
      roles: ["direction", "agent", "comptable"],
      title: `Acompte déclaré à vérifier : ${fcfa(d.amount)}`,
      detail: `${cName(r.clientId)} · ${d.method === "wave" ? "Wave" : "Orange Money"} réf. ${d.reference} · contrat ${r.number}`
    });
  }
  if (input.sorties) {
    const x = input.sorties;
    for (const a of departureAlerts(x.departures, x.bookings, input.vehicles, x.invoices, x.payments, now, (iso) => hhmm(iso, offsetMin))) {
      out.push({ id: a.id, kind: a.kind, level: a.level, title: a.title, detail: a.detail, link: `/sorties/${a.departureId}`, roles: OPS });
    }
  }
  if (input.fuel) {
    const recent = new Date(t - 30 * DAY4).toISOString().slice(0, 10);
    for (const v of input.vehicles) {
      const a = fuelAnomaly(input.fuel.expenses, v.id);
      if (!a || a.segment.date < recent) continue;
      out.push({
        id: `conso:${v.id}:${a.segment.date}`,
        kind: "conso_anormale",
        level: "attention",
        link: "/carburant",
        roles: FIN.concat("mecanicien"),
        title: `Consommation anormale : ${vLabel(v.id)}`,
        detail: `${a.segment.per100} L/100 km sur les ${a.segment.km} derniers km, contre ${a.usual} habituellement (+${a.excess} %) : fuite, panne ou plein détourné ?`
      });
    }
    const month = new Date(t + offsetMin * 6e4).toISOString().slice(0, 7);
    for (const c of input.fuel.cards.filter((x) => x.active && x.monthlyLimit)) {
      const spent = cardSpend(input.fuel.expenses, c.id, month);
      if (spent < (c.monthlyLimit ?? 0)) continue;
      out.push({
        id: `carte:${c.id}:${month}`,
        kind: "carte_plafond",
        level: "attention",
        link: "/carburant",
        roles: FIN,
        title: `Carte carburant au-dessus du plafond : ${cardName(c)}`,
        detail: `${fcfa(spent)} ce mois-ci pour un plafond de ${fcfa(c.monthlyLimit ?? 0)}${c.vehicleId ? ` · ${vLabel(c.vehicleId)}` : ""}`
      });
    }
  }
  return out.sort((a, b) => rank[a.level] - rank[b.level] || a.title.localeCompare(b.title, "fr"));
}
function defaultDailyDigest(role) {
  return role === "admin" || role === "direction" || role === "agent";
}
function alertsFor(alerts, role) {
  return role === "admin" ? alerts : alerts.filter((a) => a.roles.includes(role));
}
var esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
var sectionTitle = {
  urgent: "À traiter en priorité",
  attention: "À suivre",
  info: "Au programme aujourd’hui"
};
var sectionColor = { urgent: "#B42318", attention: "#B54708", info: "#7A5600" };
function digestEmail(orgName, alerts, appUrl, dateLabel, tips = []) {
  if (alerts.length === 0 && tips.length === 0) return null;
  const urgent = alerts.filter((a) => a.level === "urgent").length;
  const subject = urgent ? `${urgent} alerte${urgent > 1 ? "s" : ""} urgente${urgent > 1 ? "s" : ""} · ${orgName} · ${dateLabel}` : `Votre journée · ${orgName} · ${dateLabel}`;
  const base = appUrl.replace(/\/$/, "");
  const levels = ["urgent", "attention", "info"];
  const text = [
    `Yoon Fleet · ${orgName} · ${dateLabel}`,
    "",
    ...levels.flatMap((l) => {
      const list = alerts.filter((a) => a.level === l);
      if (!list.length) return [];
      return [sectionTitle[l].toUpperCase(), ...list.map((a) => `- ${a.title}
  ${a.detail}
  ${base}${a.link}`), ""];
    }),
    ...tips.length ? ["CONSEILS DU COPILOTE", ...tips.map((t) => `- ${t.title}
  ${t.why}${t.link ? `
  ${base}${t.link}` : ""}`), ""] : [],
    `Ouvrir Yoon Fleet : ${base}/alertes`,
    "Pour ne plus recevoir ce récapitulatif : Paramètres > Notifications."
  ].join("\n");
  const html = `<!doctype html><html lang="fr"><body style="margin:0;background:#F5F0E6;font-family:Arial,Helvetica,sans-serif;color:#1D2939">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:12px">
<tr><td style="padding:24px 28px;background:#1F1A14;border-radius:12px 12px 0 0;color:#F0E9DB;border-bottom:4px dashed #F7C21B">
<div style="font-size:20px;font-weight:bold">yoon <span style="color:#F7C21B">fleet</span></div>
<div style="font-size:14px;opacity:.85;margin-top:4px">${esc(orgName)} · ${esc(dateLabel)}</div></td></tr>
${levels.map((l) => {
    const list = alerts.filter((a) => a.level === l);
    if (!list.length) return "";
    return `<tr><td style="padding:20px 28px 4px"><div style="font-size:13px;font-weight:bold;letter-spacing:.04em;text-transform:uppercase;color:${sectionColor[l]}">${sectionTitle[l]} (${list.length})</div></td></tr>
${list.map(
      (a) => `<tr><td style="padding:8px 28px"><a href="${esc(base + a.link)}" style="text-decoration:none;color:#1D2939;display:block;border-left:3px solid ${sectionColor[l]};padding:4px 0 4px 12px">
<div style="font-size:15px;font-weight:bold">${esc(a.title)}</div><div style="font-size:13px;color:#475467;margin-top:2px">${esc(a.detail)}</div></a></td></tr>`
    ).join("\n")}`;
  }).join("\n")}
${tips.length ? `<tr><td style="padding:20px 28px 4px"><div style="font-size:13px;font-weight:bold;letter-spacing:.04em;text-transform:uppercase;color:#B54708">Conseils du copilote (${tips.length})</div></td></tr>
${tips.map((t) => `<tr><td style="padding:8px 28px"><a href="${esc(base + (t.link ?? "/conseils"))}" style="text-decoration:none;color:#1D2939;display:block;border-left:3px solid #F7C21B;padding:4px 0 4px 12px">
<div style="font-size:15px;font-weight:bold">${esc(t.title)}</div><div style="font-size:13px;color:#475467;margin-top:2px">${esc(t.why)}</div></a></td></tr>`).join("\n")}` : ""}
<tr><td style="padding:24px 28px"><a href="${esc(base)}/alertes" style="display:inline-block;background:#F7C21B;color:#1F1A14;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:bold">Ouvrir Yoon Fleet</a></td></tr>
<tr><td style="padding:0 28px 24px;font-size:12px;color:#667085">Vous recevez ce récapitulatif car il est activé dans votre compte. Pour l’arrêter : Paramètres, puis Notifications.</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}

// src/domain/activation.ts
var NUDGE_DAYS = [3, 10, 17];
var NUDGE_GAP_DAYS = 7;
function nextNudge(c, now) {
  const DAY7 = 864e5;
  const last = Date.parse(c.lastSignInAt ?? c.memberSince);
  const lastSent = c.sent.reduce((m, s) => Math.max(m, Date.parse(s.sentAt)), 0);
  if (lastSent && last > lastSent) return null;
  const idle = (now.getTime() - last) / DAY7;
  const step = c.sent.length + 1;
  if (step > NUDGE_DAYS.length) return null;
  if (idle < NUDGE_DAYS[step - 1]) return null;
  if (lastSent && now.getTime() - lastSent < NUDGE_GAP_DAYS * DAY7) return null;
  return step;
}
var esc2 = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
var SUBJECTS = {
  1: (org, first) => `${first ? `${first}, votre` : "Votre"} espace Yoon Fleet ${org} vous attend`,
  2: (org) => `${org} : vos locations, vos paiements et votre flotte au même endroit`,
  3: (org) => `Toujours partant pour gérer ${org} sur Yoon Fleet ?`
};
var INTROS = {
  1: "Votre compte est prêt, mais vous ne l’avez pas encore utilisé. En quelques minutes, vous avez toute l’activité sous les yeux, depuis votre téléphone.",
  2: "Les agences qui utilisent Yoon Fleet chaque jour gagnent surtout du temps et de la tranquillité : plus de cahier, plus de double réservation, plus de caution oubliée.",
  3: "C’est notre dernier message de rappel. Votre espace reste ouvert : il vous suffit de vous connecter."
};
var BENEFITS = [
  ["Aujourd’hui en un coup d’œil", "qui part, qui rentre, qui est en retard et qui n’a pas payé."],
  ["Zéro double réservation", "le planning bloque un véhicule déjà loué."],
  ["Contrats et états des lieux photo", "signés par le client au départ et au retour : fini les rayures contestées."],
  ["Paiements suivis", "acomptes Wave et Orange Money, soldes, cautions à rendre, relances WhatsApp en un clic."],
  ["Flotte sous contrôle", "entretiens, pneus, carburant et rentabilité de chaque véhicule."]
];
var STEPS = ["Ouvrez l’écran « Aujourd’hui » pour voir la journée.", "Enregistrez une réservation en moins d’une minute.", "Recevez chaque matin vos départs, retours et impayés par e-mail (réglable dans Paramètres)."];
function nudgeEmail(p) {
  const base = p.appUrl.replace(/\/$/, "");
  const first = p.firstName?.trim() || null;
  const hello = first ? `Bonjour ${first},` : "Bonjour,";
  const login = `${base}/?connexion=1`;
  const reset = `${base}/?oubli=1&email=${encodeURIComponent(p.email)}`;
  const subject = SUBJECTS[p.step]?.(p.orgName, first) ?? SUBJECTS[1](p.orgName, first);
  const intro = INTROS[p.step] ?? INTROS[1];
  const by = p.invitedBy ? `${p.invitedBy} a créé votre accès à l’espace ${p.orgName}.` : `Un accès à l’espace ${p.orgName} a été créé pour vous.`;
  const text = [
    hello,
    "",
    `${by} ${intro}`,
    "",
    "Ce que Yoon Fleet fait pour vous :",
    ...BENEFITS.map(([t, d]) => `- ${t} : ${d}`),
    "",
    "Pour bien démarrer :",
    ...STEPS.map((s, i) => `${i + 1}. ${s}`),
    "",
    `Se connecter : ${login}`,
    `Identifiant : ${p.email}`,
    "",
    `Vous ne retrouvez plus votre mot de passe ? Recevez un lien pour en choisir un nouveau : ${reset}`,
    "Votre espace vous attend avec toutes ses données.",
    "",
    "Une question ? Répondez simplement à cet e-mail.",
    "",
    "L’équipe Yoon Fleet",
    "",
    `Vous recevez ce message car un compte Yoon Fleet a été créé pour vous par ${p.orgName}. ${p.step >= 3 ? "C’est le dernier rappel." : "Nous ne vous écrirons plus dès votre première connexion."}`
  ].join("\n");
  const html = `<!doctype html><html lang="fr"><body style="margin:0;background:#F0E9DB;font-family:Arial,Helvetica,sans-serif;color:#1F1A14">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#FBF8F1;border-radius:14px;overflow:hidden">
<tr><td style="padding:24px 28px;background:#1F1A14;border-bottom:4px dashed #F7C21B">
<div style="font-size:22px;font-weight:bold;color:#F0E9DB">yoon <span style="color:#F7C21B">fleet</span></div>
<div style="font-size:13px;color:#D9CDB7;margin-top:4px">${esc2(p.orgName)}</div></td></tr>
<tr><td style="padding:28px 28px 8px">
<p style="margin:0 0 12px;font-size:16px">${esc2(hello)}</p>
<p style="margin:0 0 12px;font-size:15px;line-height:1.55">${esc2(by)} ${esc2(intro)}</p>
</td></tr>
<tr><td style="padding:4px 28px 8px"><a href="${esc2(login)}"><img src="${esc2(base)}/email/apercu.jpg" width="544" alt="Le tableau de bord Yoon Fleet : véhicules disponibles, retours du jour, encaissements et alertes" style="display:block;width:100%;max-width:544px;height:auto;border-radius:10px;border:1px solid #D9CDB7"></a></td></tr>
<tr><td style="padding:16px 28px 4px"><div style="font-size:13px;font-weight:bold;letter-spacing:.04em;text-transform:uppercase;color:#7A5600">Ce que Yoon Fleet fait pour vous</div></td></tr>
${BENEFITS.map(([t, d]) => `<tr><td style="padding:6px 28px"><div style="border-left:4px solid #F7C21B;padding:2px 0 2px 12px;font-size:14px;line-height:1.5"><strong>${esc2(t)}</strong> : ${esc2(d)}</div></td></tr>`).join("\n")}
<tr><td style="padding:20px 28px 4px"><div style="font-size:13px;font-weight:bold;letter-spacing:.04em;text-transform:uppercase;color:#7A5600">Pour bien démarrer, 5 minutes suffisent</div></td></tr>
<tr><td style="padding:4px 28px 8px"><ol style="margin:0;padding-left:20px;font-size:14px;line-height:1.7">${STEPS.map((s) => `<li>${esc2(s)}</li>`).join("")}</ol></td></tr>
<tr><td style="padding:20px 28px 8px"><a href="${esc2(login)}" style="display:inline-block;background:#F7C21B;color:#1F1A14;text-decoration:none;padding:14px 24px;border-radius:10px;font-weight:bold;font-size:16px">Ouvrir mon espace Yoon Fleet</a>
<div style="font-size:13px;color:#5C5244;margin-top:10px">Identifiant : <strong>${esc2(p.email)}</strong></div></td></tr>
<tr><td style="padding:8px 28px 4px"><div style="background:#FFF6D6;border:1px solid #B58A00;border-radius:10px;padding:14px 16px;font-size:14px;line-height:1.5"><strong>Vous ne retrouvez plus votre mot de passe ?</strong> Pas besoin de créer un nouveau compte : <a href="${esc2(reset)}" style="color:#7A5600;font-weight:bold">recevez un lien pour en choisir un nouveau</a>. Votre espace vous attend avec toutes ses données.</div></td></tr>
<tr><td style="padding:16px 28px 24px;font-size:14px;line-height:1.5">Une question ? Répondez simplement à cet e-mail, nous vous aidons à démarrer.<br><br>L’équipe Yoon Fleet</td></tr>
<tr><td style="padding:14px 28px;background:#F0E9DB;font-size:12px;color:#5C5244">Vous recevez ce message car un compte Yoon Fleet a été créé pour vous par ${esc2(p.orgName)}. ${p.step >= 3 ? "C’est le dernier rappel." : "Nous ne vous écrirons plus dès votre première connexion."}</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}
function welcomeEmail(p) {
  const base = p.appUrl.replace(/\/$/, "");
  const name = p.contactName?.trim() || null;
  const hello = name ? `Bonjour ${name},` : "Bonjour,";
  const links = [
    ["Ajoutez votre premier véhicule", `${base}/vehicules`, "1 minute : la marque, le modèle, l’immatriculation et le prix par jour."],
    ["Enregistrez une réservation", `${base}/reservations`, "le planning se remplit et bloque les doubles réservations."],
    ["Invitez un collègue", `${base}/equipe`, "chacun garde son propre accès, avec les bons droits."]
  ];
  const days = `${p.daysLeft} jour${p.daysLeft > 1 ? "s" : ""}`;
  const subject = `${name ? `${name}, on` : "On"} configure votre espace ${p.orgName} ensemble ?`;
  const text = [
    hello,
    "",
    `Bienvenue sur Yoon Fleet. Votre essai gratuit a commencé : il vous reste ${days} pour tout essayer, sans engagement.`,
    "",
    "Le plus long, c’est la première saisie. Nous pouvons la faire avec vous :",
    "- Envoyez-nous la liste de vos véhicules (une photo de votre cahier, un fichier Excel ou un simple message) en répondant à cet e-mail : nous vous renvoyons un fichier prêt à importer en un clic.",
    "- Vous préférez qu’on vous guide ? Répondez « Appelez-moi » : un conseiller vous appelle pour 15 minutes, au numéro indiqué à l’inscription.",
    "",
    "Ou commencez seule ou seul, en trois étapes :",
    ...links.map(([t, u, d], i) => `${i + 1}. ${t} : ${d} ${u}`),
    "",
    `Votre entreprise utilise peut-être déjà Yoon Fleet ? Si un collègue vous a déjà ouvert un accès, inutile de tout ressaisir : retrouvez cet espace avec « Mot de passe oublié » : ${base}/?oubli=1`,
    "",
    "À très vite,",
    "L’équipe Yoon Fleet"
  ].join("\n");
  const html = `<!doctype html><html lang="fr"><body style="margin:0;background:#F0E9DB;font-family:Arial,Helvetica,sans-serif;color:#1F1A14">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#FBF8F1;border-radius:14px;overflow:hidden">
<tr><td style="padding:24px 28px;background:#1F1A14;border-bottom:4px dashed #F7C21B">
<div style="font-size:22px;font-weight:bold;color:#F0E9DB">yoon <span style="color:#F7C21B">fleet</span></div>
<div style="font-size:13px;color:#D9CDB7;margin-top:4px">${esc2(p.orgName)} · essai gratuit, ${esc2(days)} restants</div></td></tr>
<tr><td style="padding:28px 28px 8px">
<p style="margin:0 0 12px;font-size:16px">${esc2(hello)}</p>
<p style="margin:0 0 12px;font-size:15px;line-height:1.55">Bienvenue sur Yoon Fleet. Votre essai gratuit a commencé : il vous reste <strong>${esc2(days)}</strong> pour tout essayer, sans engagement.</p>
</td></tr>
<tr><td style="padding:8px 28px"><div style="background:#FFF6D6;border:1px solid #B58A00;border-radius:12px;padding:16px 18px">
<div style="font-size:15px;font-weight:bold;margin-bottom:8px">Le plus long, c’est la première saisie. Nous pouvons la faire avec vous.</div>
<div style="font-size:14px;line-height:1.55;margin-bottom:8px"><strong>Envoyez-nous la liste de vos véhicules</strong> (une photo de votre cahier, un fichier Excel ou un simple message) en répondant à cet e-mail : nous vous renvoyons un fichier prêt à importer en un clic.</div>
<div style="font-size:14px;line-height:1.55">Vous préférez qu’on vous guide ? Répondez <strong>« Appelez-moi »</strong> : un conseiller vous appelle pour 15 minutes, au numéro indiqué à l’inscription.</div>
</div></td></tr>
<tr><td style="padding:20px 28px 4px"><div style="font-size:13px;font-weight:bold;letter-spacing:.04em;text-transform:uppercase;color:#7A5600">Ou commencez en trois étapes</div></td></tr>
${links.map(([t, u, d], i) => `<tr><td style="padding:6px 28px"><a href="${esc2(u)}" style="display:block;text-decoration:none;color:#1F1A14;border-left:4px solid #F7C21B;padding:4px 0 4px 12px;font-size:14px;line-height:1.5"><strong>${i + 1}. ${esc2(t)}</strong> : ${esc2(d)}</a></td></tr>`).join("\n")}
<tr><td style="padding:20px 28px 8px"><a href="${esc2(links[0][1])}" style="display:inline-block;background:#F7C21B;color:#1F1A14;text-decoration:none;padding:14px 24px;border-radius:10px;font-weight:bold;font-size:16px">Ajouter mon premier véhicule</a></td></tr>
<tr><td style="padding:16px 28px 8px;font-size:13px;line-height:1.5;color:#5C5244">Votre entreprise utilise peut-être déjà Yoon Fleet ? Si un collègue vous a déjà ouvert un accès, inutile de tout ressaisir : <a href="${esc2(base)}/?oubli=1" style="color:#7A5600;font-weight:bold">retrouvez cet espace avec « Mot de passe oublié »</a>.</td></tr>
<tr><td style="padding:12px 28px 24px;font-size:14px;line-height:1.5">À très vite,<br>L’équipe Yoon Fleet</td></tr>
<tr><td style="padding:14px 28px;background:#F0E9DB;font-size:12px;color:#5C5244">Vous recevez ce message car vous venez de créer l’espace ${esc2(p.orgName)} sur Yoon Fleet. Identifiant : ${esc2(p.email)}.</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}

// src/domain/control.ts
var ANOMALY_LABEL = {
  plein_reservoir: "Plein supérieur au réservoir",
  pleins_rapproches: "Pleins trop rapprochés",
  plein_sans_sortie: "Plein sans sortie notée",
  conso_derive: "Consommation en hausse",
  km_non_justifies: "Kilomètres non justifiés",
  compteur_recule: "Compteur incohérent"
};
var TANK_MARGIN = 1.05;
var CLOSE_FILL_KM = 150;
var GAP_KM = 30;
var DRIFT_RATIO = 1.25;
var DAY5 = 864e5;
var day3 = (iso) => iso.slice(0, 10);
var daysBetween = (a, b) => Math.round((Date.parse(day3(b)) - Date.parse(day3(a))) / DAY5);
var fmt = (n) => Math.round(n).toLocaleString("fr-FR").replace(/\u202f|\u00a0/g, " ");
var dm = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
function fleetAnomalies(input, from, to) {
  const out = [];
  const inP = (d) => day3(d) >= from && day3(d) <= to;
  for (const v of input.vehicles) {
    const fills = input.expenses.filter((e) => e.kind === "carburant" && e.vehicleId === v.id).sort((a, b) => a.date.localeCompare(b.date) || (a.mileage ?? 0) - (b.mileage ?? 0));
    const trips = input.trips.filter((t) => t.vehicleId === v.id).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    if (v.tankLiters && v.tankLiters > 0) {
      for (const f of fills) {
        const l = f.liters == null ? null : Number(f.liters);
        if (l != null && l > v.tankLiters * TANK_MARGIN && inP(f.date)) {
          out.push({
            id: `reservoir:${f.id}`,
            kind: "plein_reservoir",
            level: "haute",
            vehicleId: v.id,
            date: f.date,
            liters: l,
            amount: f.amount,
            expenseIds: [f.id],
            text: `${v.plate} : ${fmt(l)} L mis le ${dm(f.date)} pour un réservoir de ${fmt(v.tankLiters)} L. Vérifiez le ticket et le véhicule réellement servi.`
          });
        }
      }
    }
    for (let i = 1; i < fills.length; i++) {
      const a = fills[i - 1], b = fills[i];
      if (!inP(b.date) || daysBetween(a.date, b.date) > 1) continue;
      const km = a.mileage != null && b.mileage != null ? b.mileage - a.mileage : null;
      if (km !== null && km >= CLOSE_FILL_KM) continue;
      const liters2 = (Number(a.liters) || 0) + (Number(b.liters) || 0);
      out.push({
        id: `rapproches:${a.id}:${b.id}`,
        kind: "pleins_rapproches",
        level: "moyenne",
        vehicleId: v.id,
        date: b.date,
        amount: a.amount + b.amount,
        km: km ?? void 0,
        liters: liters2 || void 0,
        expenseIds: [a.id, b.id],
        text: `${v.plate} : deux pleins le ${dm(a.date)}${a.date !== b.date ? ` et le ${dm(b.date)}` : ""}${km !== null ? `, ${fmt(km)} km entre les deux` : ", kilométrage non noté"}. Un plein à cheval sur deux tickets ou du carburant détourné ?`
      });
    }
    if (input.interne && trips.length > 0) {
      for (const f of fills) {
        if (!inP(f.date)) continue;
        const covered = trips.some((t) => day3(t.startedAt) <= f.date && day3(t.endedAt ?? (/* @__PURE__ */ new Date()).toISOString()) >= f.date);
        if (!covered) {
          out.push({
            id: `sanssortie:${f.id}`,
            kind: "plein_sans_sortie",
            level: "moyenne",
            vehicleId: v.id,
            date: f.date,
            amount: f.amount,
            expenseIds: [f.id],
            text: `${v.plate} : plein de ${fmt(f.amount)} F le ${dm(f.date)}, aucune sortie notée au carnet de bord ce jour-là.`
          });
        }
      }
    }
    const segs = fuelSegments(input.expenses, v.id);
    for (let i = MIN_HISTORY; i < segs.length; i++) {
      const s = segs[i];
      if (!inP(s.date)) continue;
      const usual = median2(segs.slice(Math.max(0, i - 10), i).map((x) => x.per100));
      if (usual > 0 && s.per100 >= usual * DRIFT_RATIO) {
        const excess = Math.round((s.per100 / usual - 1) * 100);
        out.push({
          id: `derive:${v.id}:${s.toKm}`,
          kind: "conso_derive",
          level: excess >= 50 ? "haute" : "moyenne",
          vehicleId: v.id,
          date: s.date,
          km: s.km,
          liters: s.liters,
          amount: s.amount,
          text: `${v.plate} : ${s.per100.toLocaleString("fr-FR")} L/100 km sur ${fmt(s.km)} km jusqu'au ${dm(s.date)}, contre ${usual.toLocaleString("fr-FR")} d'habitude (+${excess} %). Fuite, panne, conduite ou carburant à vérifier.`
        });
      }
    }
    if (input.interne) {
      for (let i = 1; i < trips.length; i++) {
        const a = trips[i - 1], b = trips[i];
        if (a.kmEnd === null || !inP(b.startedAt)) continue;
        const gap = b.kmStart - a.kmEnd;
        if (gap > GAP_KM) {
          out.push({
            id: `km:${a.id}:${b.id}`,
            kind: "km_non_justifies",
            level: gap > 200 ? "haute" : "moyenne",
            vehicleId: v.id,
            date: day3(b.startedAt),
            km: gap,
            tripIds: [a.id, b.id],
            text: `${v.plate} : ${fmt(gap)} km roulés entre le retour du ${dm(a.endedAt ?? a.startedAt)} (${fmt(a.kmEnd)} km) et le départ du ${dm(b.startedAt)} (${fmt(b.kmStart)} km), sans sortie notée.`
          });
        } else if (gap < -5) {
          out.push({
            id: `compteur:${a.id}:${b.id}`,
            kind: "compteur_recule",
            level: "moyenne",
            vehicleId: v.id,
            date: day3(b.startedAt),
            km: gap,
            tripIds: [a.id, b.id],
            text: `${v.plate} : départ du ${dm(b.startedAt)} noté à ${fmt(b.kmStart)} km, moins que le retour précédent (${fmt(a.kmEnd)} km). Erreur de saisie à corriger.`
          });
        }
      }
      const last = trips[trips.length - 1];
      if (last && last.kmEnd !== null && last.endedAt && v.mileage - last.kmEnd > GAP_KM && inP(to)) {
        const gap = v.mileage - last.kmEnd;
        out.push({
          id: `kmdernier:${last.id}:${v.mileage}`,
          kind: "km_non_justifies",
          level: gap > 200 ? "haute" : "moyenne",
          vehicleId: v.id,
          date: to,
          km: gap,
          tripIds: [last.id],
          text: `${v.plate} : compteur à ${fmt(v.mileage)} km, ${fmt(gap)} km de plus qu'au dernier retour noté (${dm(last.endedAt)}).`
        });
      }
    }
    for (let i = 1; i < fills.length; i++) {
      const a = fills[i - 1], b = fills[i];
      if (a.mileage != null && b.mileage != null && b.mileage < a.mileage && inP(b.date)) {
        out.push({
          id: `compteurplein:${b.id}`,
          kind: "compteur_recule",
          level: "moyenne",
          vehicleId: v.id,
          date: b.date,
          expenseIds: [a.id, b.id],
          text: `${v.plate} : plein du ${dm(b.date)} noté à ${fmt(b.mileage)} km, moins que le plein précédent (${fmt(a.mileage)} km).`
        });
      }
    }
  }
  const rank2 = (a) => a.level === "haute" ? 0 : 1;
  return out.sort((a, b) => rank2(a) - rank2(b) || b.date.localeCompare(a.date));
}
function median2(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// src/domain/insights.ts
var DAY6 = 864e5;
var ymd = (t) => new Date(t).toISOString().slice(0, 10);
var fmt2 = (n) => Math.round(n).toLocaleString("fr-FR").replace(/\u202f|\u00a0/g, " ");
var F = (n) => `${fmt2(n)} F`;
var dm2 = (iso) => iso.slice(8, 10) + "/" + iso.slice(5, 7);
function vehicleMargin(v, input, from, to) {
  const p = { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
  const rental = input.reservations.filter((r) => r.vehicleId === v.id).reduce((s, r) => s + revenueInPeriod(r, p), 0);
  const contracts = new Set(input.vtc_contracts.filter((c) => c.vehicleId === v.id).map((c) => c.id));
  const vtc = input.vtc_payments.filter((x) => contracts.has(x.contractId) && Date.parse(x.paidOn) >= from && Date.parse(x.paidOn) < to).reduce((s, x) => s + x.amount, 0);
  const exc = excursionsOf(v.id, input, from, to, new Date(to));
  const costs = input.expenses.filter((e) => e.vehicleId === v.id && e.chargedTo !== "chauffeur" && Date.parse(e.date) >= from && Date.parse(e.date) < to && !countedTwice(e, exc)).reduce((s, e) => s + e.amount, 0) + input.maintenances.filter((m) => m.vehicleId === v.id && Date.parse(m.start) >= from && Date.parse(m.start) < to).reduce((s, m) => s + m.cost, 0) + exc.costs;
  const income = rental + vtc + exc.revenue;
  return { income, costs, margin: income - costs };
}
function kmPerDay(v, input, now) {
  const since = now.getTime() - 90 * DAY6;
  const pts = [
    ...input.expenses.filter((e) => e.vehicleId === v.id && e.mileage).map((e) => [Date.parse(e.date), e.mileage]),
    ...input.reservations.filter((r) => r.vehicleId === v.id && r.mileageIn).map((r) => [Date.parse(r.end), r.mileageIn])
  ].filter(([t]) => t >= since).sort((a, b) => a[0] - b[0]);
  if (pts.length < 2) return null;
  const [t0, k0] = pts[0];
  const [t1, k1] = pts[pts.length - 1];
  const days = (t1 - t0) / DAY6;
  if (days < 7 || k1 <= k0) return null;
  return (k1 - k0) / days;
}
function regularity(c, input, fromDay, toDay) {
  let due = 0;
  let paid = 0;
  for (let t = fromDay; t < toDay; t += DAY6) {
    const day5 = ymd(t);
    if (day5 < c.startDate || c.endDate && day5 > c.endDate) continue;
    const d = vtcDay(c, input.vtc_payments, input.vtc_adjustments, day5);
    due += d.due;
    paid += Math.min(d.paid, d.due || d.paid);
  }
  return due > 0 ? Math.min(1, paid / due) : null;
}
function computeInsights(input, now) {
  const out = [];
  const t = now.getTime();
  const fleet = input.vehicles.filter((v) => !v.outOfService);
  const plate = (id) => input.vehicles.find((v) => v.id === id)?.plate ?? "";
  for (const v of fleet) {
    const m1 = vehicleMargin(v, input, t - 30 * DAY6, t);
    const m2 = vehicleMargin(v, input, t - 60 * DAY6, t - 30 * DAY6);
    if (m1.margin < 0 && m2.margin < 0 && m1.costs + m2.costs > 0) {
      out.push({
        id: `deficit:${v.id}`,
        kind: "vehicule_deficitaire",
        level: "action",
        amount: -(m1.margin + m2.margin),
        title: `${v.brand} ${v.model} (${v.plate}) coûte plus qu’il ne rapporte depuis 2 mois`,
        why: `Sur 60 jours : ${F(m1.income + m2.income)} de recettes pour ${F(m1.costs + m2.costs)} de dépenses et d’entretien, soit ${F(-(m1.margin + m2.margin))} de perte. Mettez-le davantage en location ou en VTC, revoyez son prix, ou envisagez de le vendre.`,
        link: `/vehicules/${v.id}`,
        linkLabel: "Voir le véhicule"
      });
    }
  }
  const today0 = Date.parse(ymd(t) + "T00:00:00Z");
  for (const c of input.vtc_contracts.filter((x) => x.status === "actif")) {
    const recent = regularity(c, input, today0 - 14 * DAY6, today0);
    const before = regularity(c, input, today0 - 42 * DAY6, today0 - 14 * DAY6);
    if (recent === null || before === null) continue;
    if (recent < 0.75 && before - recent >= 0.2) {
      const d = input.drivers.find((x) => x.id === c.driverId);
      out.push({
        id: `regularite:${c.id}`,
        kind: "vtc_regularite",
        level: "action",
        title: `${d?.name ?? c.number} verse de moins en moins régulièrement`,
        why: `${Math.round(recent * 100)} % des versements dus ces 14 derniers jours, contre ${Math.round(before * 100)} % les 4 semaines d’avant. Mieux vaut en parler maintenant que d’attendre que la dette grossisse.`,
        link: `/vtc/${c.id}`,
        linkLabel: "Voir le contrat",
        message: d?.phone ? {
          to: d.name,
          phone: d.phone,
          text: `Bonjour ${d.name.split(" ")[0]}, j’ai remarqué que les versements sont moins réguliers ces deux dernières semaines. Est-ce que tout va bien avec le véhicule ou le travail ? Passe me voir qu’on en parle. ${input.orgName}`
        } : void 0
      });
    }
  }
  for (const v of fleet) {
    const ms = input.maintenances.filter((m) => m.vehicleId === v.id && Date.parse(m.start) >= t - 90 * DAY6 && Date.parse(m.start) <= t);
    if (ms.length >= 3) {
      const days = ms.reduce((s, m) => s + Math.max(0.5, (Date.parse(m.end) - Date.parse(m.start)) / DAY6), 0);
      const cost = ms.reduce((s, m) => s + m.cost, 0);
      out.push({
        id: `immo:${v.id}`,
        kind: "immobilisations",
        level: "action",
        amount: cost,
        title: `${v.plate} est passé ${ms.length} fois au garage en 3 mois`,
        why: `${fmt2(days)} jour(s) d’immobilisation et ${F(cost)} de réparations. Une panne qui revient mérite un diagnostic complet, ou un autre garage.`,
        link: `/vehicules/${v.id}`,
        linkLabel: "Historique d’entretien"
      });
    }
  }
  for (const p of input.plans.filter((x) => x.active)) {
    const v = fleet.find((x) => x.id === p.vehicleId);
    if (!v) continue;
    const due = planDue(p, v, now);
    if (due.state !== "ok" || due.kmLeft === null) continue;
    const pace = kmPerDay(v, input, now);
    if (!pace) continue;
    const days = Math.round(due.kmLeft / pace);
    if (days <= 21) {
      const when = ymd(t + days * DAY6);
      out.push({
        id: `entretien:${p.id}`,
        kind: "entretien_prevu",
        level: "action",
        title: `${p.label} de ${v.plate} à prévoir vers le ${dm2(when)}`,
        why: `Encore ${fmt2(due.kmLeft)} km, et le véhicule roule environ ${fmt2(pace)} km par jour. Réservez le garage maintenant pour éviter de bloquer une location.`,
        link: "/maintenance",
        linkLabel: "Planifier"
      });
    }
  }
  for (const r of input.reservations.filter((x) => x.status === "reservee")) {
    const s = Date.parse(r.start);
    if (s < t || s > t + 3 * DAY6) continue;
    const c = input.clients.find((x) => x.id === r.clientId);
    const paid = input.payments.filter((p) => p.reservationId === r.id && p.status === "paye" && (p.kind === "acompte" || p.kind === "solde")).reduce((x, p) => x + p.amount, 0);
    const watch = c?.score === "surveiller";
    if (paid === 0 && c?.kind !== "entreprise" || watch) {
      const v = plate(r.vehicleId);
      out.push({
        id: `risque:${r.id}`,
        kind: "reservation_risque",
        level: "action",
        amount: r.total,
        title: `Réservation ${r.number} (${c?.name ?? "client"}) : ${paid === 0 ? "aucun acompte reçu" : "client à surveiller"}`,
        why: `Départ le ${dm2(r.start.slice(0, 10))} pour ${F(r.total)}${paid === 0 ? ", sans rien d’encaissé" : ""}. ${paid === 0 ? "Demandez un acompte pour confirmer, sinon le véhicule risque de rester bloqué pour rien." : "Vérifiez sa pièce et demandez la caution avant de remettre les clés."}`,
        link: `/reservations/${r.id}`,
        linkLabel: "Voir la réservation",
        message: c?.phone && paid === 0 ? {
          to: c.name,
          phone: c.phone,
          text: `Bonjour ${c.name}, votre location du ${dm2(r.start.slice(0, 10))} (${v}) est bien notée. Pour la confirmer, merci de verser un acompte par Wave ou Orange Money. À très vite, ${input.orgName}`
        } : void 0
      });
    }
  }
  const dow = now.getUTCDay();
  const sat = today0 + (6 - dow) * DAY6;
  if (dow >= 3 && dow <= 6) {
    const satStart = new Date(sat).toISOString();
    const sunEnd = new Date(sat + 2 * DAY6).toISOString();
    const busy = /* @__PURE__ */ new Set([
      ...input.reservations.filter((r) => isActive(r) && r.start < sunEnd && r.end > satStart).map((r) => r.vehicleId),
      ...input.vtc_contracts.filter((c) => c.status === "actif").map((c) => c.vehicleId),
      ...input.maintenances.filter((m) => m.start < sunEnd && m.end > satStart).map((m) => m.vehicleId)
    ]);
    const free = fleet.filter((v) => !busy.has(v.id));
    if (free.length >= 2) {
      const corp = input.clients.filter((c) => c.kind === "entreprise" && c.score !== "blacklist");
      out.push({
        id: `weekend:${ymd(sat)}`,
        kind: "weekend_libre",
        level: "idee",
        title: `${free.length} véhicules libres ce week-end`,
        why: `${free.slice(0, 4).map((v) => `${v.model} ${v.plate}`).join(", ")}${free.length > 4 ? ` et ${free.length - 4} autre(s)` : ""}. ${corp.length ? `Relancez vos ${corp.length} client(s) entreprise ou vos habitués.` : "Proposez-les à vos habitués ou en statut WhatsApp."}`,
        link: "/planning",
        linkLabel: "Voir le planning",
        message: {
          to: "vos clients",
          phone: "",
          text: `Bonjour, ${input.orgName} a encore des véhicules disponibles ce week-end (${[...new Set(free.map((v) => v.model))].slice(0, 3).join(", ")}). Pour un déplacement, un événement ou une sortie en famille, réservez dès maintenant en répondant à ce message.`
        }
      });
    }
  }
  const p30 = { from: new Date(t - 30 * DAY6).toISOString(), to: now.toISOString() };
  const cats = /* @__PURE__ */ new Map();
  for (const v of fleet) {
    const rented = input.reservations.filter((r) => r.vehicleId === v.id && isActive(r) && r.start < p30.to && r.end > p30.from).reduce((s, r) => s + Math.max(0, Math.min(Date.parse(r.end), t) - Math.max(Date.parse(r.start), t - 30 * DAY6)) / DAY6, 0);
    const inVtc = input.vtc_contracts.some((c) => c.vehicleId === v.id && c.status === "actif");
    if (inVtc) continue;
    const cur2 = cats.get(v.category) ?? { n: 0, days: 0, revenue: 0 };
    cur2.n += 1;
    cur2.days += Math.min(30, rented);
    cur2.revenue += input.reservations.filter((r) => r.vehicleId === v.id).reduce((s, r) => s + revenueInPeriod(r, p30), 0);
    cats.set(v.category, cur2);
  }
  for (const [cat, c] of cats) {
    const occ = c.days / (c.n * 30);
    const rate = input.rates.find((r) => r.category === cat);
    if (!rate) continue;
    if (occ >= 0.85) {
      const up = Math.round(rate.daily * 1.1 / 500) * 500;
      out.push({
        id: `prix+:${cat}`,
        kind: "prix_hausse",
        level: "idee",
        title: `${cat} : presque toujours louée, le prix peut monter`,
        why: `${Math.round(occ * 100)} % d’occupation sur 30 jours. Passer de ${F(rate.daily)} à ${F(up)} par jour rapporterait environ ${F((up - rate.daily) * c.days)} de plus par mois au même rythme.`,
        link: "/tarifs",
        linkLabel: "Modifier le tarif",
        amount: (up - rate.daily) * c.days
      });
    } else if (occ <= 0.25 && c.n >= 2) {
      out.push({
        id: `prix-:${cat}`,
        kind: "prix_baisse",
        level: "idee",
        title: `${cat} : ${c.n} véhicules peu loués`,
        why: `${Math.round(occ * 100)} % d’occupation sur 30 jours. Une offre à la semaine, un prix plus bas ou un passage en VTC d’un des véhicules rapporterait plus que de le laisser au parking.`,
        link: "/tarifs",
        linkLabel: "Voir les tarifs"
      });
    }
  }
  const perCat = /* @__PURE__ */ new Map();
  for (const v of fleet) {
    const m = vehicleMargin(v, input, t - 90 * DAY6, t);
    const cur2 = perCat.get(v.category) ?? { n: 0, revenue: 0 };
    cur2.n += 1;
    cur2.revenue += m.margin;
    perCat.set(v.category, cur2);
  }
  const ranked = [...perCat.entries()].map(([cat, x]) => ({ cat, perMonth: x.revenue / x.n / 3 })).filter((x) => x.perMonth !== 0).sort((a, b) => b.perMonth - a.perMonth);
  if (ranked.length >= 2 && ranked[0].perMonth > 0 && ranked[0].perMonth >= 1.5 * Math.max(1, ranked[ranked.length - 1].perMonth)) {
    const best = ranked[0];
    const worst = ranked[ranked.length - 1];
    out.push({
      id: `achat:${best.cat}`,
      kind: "achat",
      level: "idee",
      title: `Prochain achat : plutôt un véhicule ${best.cat}`,
      why: `Sur 3 mois, un véhicule ${best.cat} vous laisse en moyenne ${F(best.perMonth)} par mois après dépenses, contre ${F(worst.perMonth)} pour un véhicule ${worst.cat}. Calcul sur vos propres locations, versements VTC, dépenses et entretiens.`,
      link: "/rentabilite",
      linkLabel: "Voir la rentabilité"
    });
  }
  for (const u of input.units ?? []) {
    if (!u.monthlyBudget) continue;
    const spent = input.unitSpend?.find((x) => x.unitId === u.id)?.spent ?? 0;
    const dayOfMonth = now.getUTCDate();
    const daysIn = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
    const projected = dayOfMonth >= 5 ? spent / dayOfMonth * daysIn : spent;
    if (projected > u.monthlyBudget * 1.05) {
      out.push({
        id: `budget:${u.id}`,
        kind: "budget_service",
        level: "action",
        amount: projected - u.monthlyBudget,
        title: `${u.name} va dépasser son budget véhicules`,
        why: `${F(spent)} dépensés au ${dayOfMonth} du mois ; à ce rythme, ${F(projected)} en fin de mois pour un budget de ${F(u.monthlyBudget)}.`,
        link: "/flotte/couts",
        linkLabel: "Voir les coûts"
      });
    }
  }
  const byClient = /* @__PURE__ */ new Map();
  for (const r of input.reservations.filter((x) => x.status === "terminee" || x.status === "en_cours" || x.status === "reservee")) {
    const cur2 = byClient.get(r.clientId) ?? { total: 0, last: 0, n: 0 };
    cur2.total += r.total;
    cur2.n += 1;
    cur2.last = Math.max(cur2.last, Date.parse(r.end));
    byClient.set(r.clientId, cur2);
  }
  const dormant = [...byClient.entries()].filter(([, x]) => x.n >= 2 && x.last < t - 90 * DAY6 && x.last > t - 365 * DAY6).sort((a, b) => b[1].total - a[1].total).slice(0, 3);
  for (const [cid, x] of dormant) {
    const c = input.clients.find((y) => y.id === cid);
    if (!c || c.score === "blacklist") continue;
    out.push({
      id: `dormant:${cid}`,
      kind: "client_dormant",
      level: "idee",
      amount: x.total,
      title: `${c.name} n’a pas loué depuis ${Math.round((t - x.last) / DAY6 / 30)} mois`,
      why: `${x.n} locations pour ${F(x.total)} au total. Un petit message suffit souvent à faire revenir un bon client.`,
      link: `/clients/${cid}`,
      linkLabel: "Voir le client",
      message: c.phone ? {
        to: c.name,
        phone: c.contactPhone || c.phone,
        text: `Bonjour ${c.contactName || c.name}, cela fait un moment ! ${input.orgName} a des véhicules disponibles si vous avez un déplacement prévu. Je vous fais un bon prix en souvenir de nos précédentes locations. Bonne journée.`
      } : void 0
    });
  }
  const anomalies = fleetAnomalies({ vehicles: input.vehicles, expenses: input.expenses, trips: input.trips ?? [], interne: !!input.interne }, ymd(t - 30 * DAY6), ymd(t));
  if (anomalies.length > 0) {
    const top = anomalies[0];
    const high = anomalies.filter((a) => a.level === "haute").length;
    out.push({
      id: `anomalies:${ymd(t).slice(0, 7)}`,
      kind: "anomalie_flotte",
      level: "action",
      amount: anomalies.reduce((n, a) => n + (a.amount ?? 0), 0),
      title: `${anomalies.length} anomalie${anomalies.length > 1 ? "s" : ""} de carburant ou de compteur à vérifier${high ? `, dont ${high} importante${high > 1 ? "s" : ""}` : ""}`,
      why: `Sur 30 jours. La plus nette : ${ANOMALY_LABEL[top.kind].toLowerCase()}. ${top.text}`,
      link: "/controle",
      linkLabel: "Voir le rapport de contrôle"
    });
  }
  return out.sort((a, b) => a.level === b.level ? (b.amount ?? 0) - (a.amount ?? 0) : a.level === "action" ? -1 : 1);
}

// src/domain/pricing.ts
var METIERS_PAYES = ["vtc", "tourisme"];
var OFFER = {
  /** Véhicule, location comprise, compté une seule fois quel que soit son usage. */
  vehicleMonthHt: 3500,
  /** Forfait de chaque métier, tant que la flotte ne dépasse pas `largeFleetFrom - 1` véhicules. */
  metierMonthHt: { vtc: 1e4, tourisme: 2e4 },
  /** Forfait de chaque métier à partir du 21e véhicule facturé. */
  metierMonthHtLarge: 3e4,
  largeFleetFrom: 21,
  /** Flotte d'entreprise, par véhicule (offre à part, non cumulable avec les métiers). */
  entrepriseVehicleMonthHt: 4500,
  /** Paiement pour 6 mois : prix de base majoré de ce pourcentage. */
  semestrielMarkup: 0.1,
  /** Minimum de véhicules facturés. */
  minVehicles: 5,
  /** Mise en service (installation et configuration) : incluse. */
  setupFeeHt: 0,
  /** Remise de volume : -20 % sur chaque véhicule au-delà du 100e ; au-delà de 100, sur devis. */
  volumeThreshold: 100,
  volumeDiscount: 0.2,
  quoteLimit: 100,
  /** Après l'essai, un nouveau métier s'essaie gratuitement ce nombre de jours, une seule fois. */
  metierTrialDays: 7,
  /** Pilote payant de la flotte d'entreprise (déduit du contrat en cas de signature). */
  pilotVehicles: 10,
  pilotMonths: 3
};
var BILLING_MONTHS = { annuel: 12, semestriel: 6, pilote: OFFER.pilotMonths, mensuel: 1 };
var METIER_PAYE_LABEL = { vtc: "Chauffeurs VTC", tourisme: "Excursions et navettes" };
function tariffActive(t, now) {
  return !!t && (!t.until || Date.parse(t.until) > now.getTime());
}
function unitFor(baseMonthHt, billing) {
  return billing === "semestriel" ? Math.round(baseMonthHt * (1 + OFFER.semestrielMarkup)) : baseMonthHt;
}
function offerQuote(input) {
  const offre = input.offre ?? "metiers";
  const billing = input.billing;
  const months = BILLING_MONTHS[billing];
  const n = Math.max(0, Math.floor(Number.isFinite(input.vehicles) ? input.vehicles : 0));
  const billedVehicles = billing === "pilote" ? Math.max(n, OFFER.pilotVehicles) : Math.max(n, OFFER.minVehicles);
  const t = tariffActive(input.tariff, input.now ?? /* @__PURE__ */ new Date()) ? input.tariff : null;
  const lines = [];
  const vBase = offre === "entreprise" ? OFFER.entrepriseVehicleMonthHt : t?.vehicleMonthHt ?? OFFER.vehicleMonthHt;
  const vUnit = unitFor(vBase, billing);
  const full = Math.min(billedVehicles, OFFER.volumeThreshold);
  const extra = Math.max(0, billedVehicles - OFFER.volumeThreshold);
  const vehicleMonth = full * vUnit + Math.round(extra * vUnit * (1 - OFFER.volumeDiscount));
  lines.push({
    kind: "vehicule",
    label: offre === "entreprise" ? "Flotte d’entreprise, par véhicule" : "Véhicule, location comprise",
    qty: billedVehicles,
    unitMonthHt: vUnit,
    months,
    totalHt: vehicleMonth * months
  });
  const metiers = offre === "entreprise" ? [] : METIERS_PAYES.filter((m) => (input.metiers ?? []).includes(m));
  for (const m of metiers) {
    const included = !!t?.included?.includes(m);
    const base = billedVehicles >= OFFER.largeFleetFrom ? OFFER.metierMonthHtLarge : t?.metierMonthHt?.[m] ?? OFFER.metierMonthHt[m];
    const unit = included ? 0 : unitFor(base, billing);
    lines.push({ kind: "metier", metier: m, label: `Métier ${METIER_PAYE_LABEL[m]}, au forfait`, qty: 1, unitMonthHt: unit, months, totalHt: unit * months, included });
  }
  lines.push({ kind: "mise_en_service", label: "Mise en service (installation et configuration)", qty: 1, unitMonthHt: 0, months, totalHt: OFFER.setupFeeHt });
  const perMonthHt = vehicleMonth + lines.filter((l) => l.kind === "metier").reduce((s, l) => s + l.unitMonthHt, 0);
  const totalHt = lines.reduce((s, l) => s + l.totalHt, 0);
  return { offre, billing, months, vehicles: n, billedVehicles, metiers, lines, perMonthHt, totalHt, onQuote: billedVehicles > OFFER.quoteLimit };
}

// src/domain/saas.ts
var RENEWAL_REMINDER_DAYS = [30, 15, 3];
var BILLING_FROM = "Yoon Fleet <sales@yoonfleet.com>";
var SAAS_VAT_RATE = 18;

// src/domain/billingEmails.ts
var esc3 = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
var fcfa2 = (n) => `${new Intl.NumberFormat("fr-FR").format(Math.round(n)).replace(/[\u202f\u00a0]/g, " ")} FCFA`;
var day4 = (iso) => new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(iso));
var ttc = (ht) => ht + Math.round(ht * SAAS_VAT_RATE / 100);
function shell(p) {
  return `<!doctype html><html lang="fr"><body style="margin:0;background:#F0E9DB;font-family:Arial,Helvetica,sans-serif;color:#1F1A14">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#FBF8F1;border-radius:14px;overflow:hidden">
<tr><td style="padding:24px 28px;background:#1F1A14;border-bottom:4px dashed #F7C21B">
<div style="font-size:22px;font-weight:bold;color:#F0E9DB">yoon <span style="color:#F7C21B">fleet</span></div>
<div style="font-size:13px;color:#D9CDB7;margin-top:4px">${esc3(p.orgName)} · ${esc3(p.tag)}</div></td></tr>
<tr><td style="padding:28px 28px 8px">${p.paragraphs.map((x) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.55">${x}</p>`).join("")}</td></tr>
${p.box ? `<tr><td style="padding:8px 28px"><div style="background:#FFF6D6;border:1px solid #B58A00;border-radius:12px;padding:16px 18px;font-size:14px;line-height:1.6">${p.box.join("<br>")}</div></td></tr>` : ""}
${p.cta ? `<tr><td style="padding:20px 28px 8px"><a href="${esc3(p.cta[1])}" style="display:inline-block;background:#F7C21B;color:#1F1A14;text-decoration:none;padding:14px 24px;border-radius:10px;font-weight:bold;font-size:16px">${esc3(p.cta[0])}</a></td></tr>` : ""}
<tr><td style="padding:16px 28px 24px;font-size:14px;line-height:1.5">L’équipe Yoon Fleet</td></tr>
<tr><td style="padding:14px 28px;background:#F0E9DB;font-size:12px;color:#5C5244">${esc3(p.footer)}</td></tr>
</table></td></tr></table></body></html>`;
}
function prices(c) {
  const year = offerQuote({ offre: c.offre ?? "metiers", vehicles: c.vehicles, metiers: c.metiers, billing: "annuel", tariff: c.tariff, now: c.now });
  const half = offerQuote({ offre: c.offre ?? "metiers", vehicles: c.vehicles, metiers: c.metiers, billing: "semestriel", tariff: c.tariff, now: c.now });
  return { year, half, lines: [
    `12 mois, le meilleur prix : ${fcfa2(year.totalHt)} HT, soit ${fcfa2(ttc(year.totalHt))} TTC`,
    ...c.offre === "entreprise" ? [] : [`6 mois : ${fcfa2(half.totalHt)} HT, soit ${fcfa2(ttc(half.totalHt))} TTC`],
    "Installation et configuration incluses."
  ] };
}
var what = (vehicles, metiers) => `${vehicles} véhicule${vehicles > 1 ? "s" : ""}, location comprise${metiers.length ? `, ${metiers.map((m) => METIER_PAYE_LABEL[m]).join(" et ")}` : ""}`;
function trialEndEmail(p) {
  const base = p.appUrl.replace(/\/$/, "");
  const { lines } = prices({ vehicles: p.vehicles, metiers: p.metiers, now: p.now });
  const when = p.daysLeft <= 0 ? "aujourd’hui" : `dans ${p.daysLeft} jour${p.daysLeft > 1 ? "s" : ""}`;
  const subject = `Votre essai Yoon Fleet se termine ${when}`;
  const intro = `Votre essai gratuit de ${p.orgName} se termine ${when}. Pour continuer sans interruption, choisissez 6 ou 12 mois et payez en ligne par Wave, Orange Money ou carte : l’accès reste ouvert aussitôt.`;
  const config = `Pour ${what(p.vehicles, p.metiers)} (modifiable avant de payer) :`;
  const keep = "Vos données sont conservées quoi qu’il arrive : sans abonnement, elles restent consultables et exportables, jamais supprimées.";
  const url = `${base}/abonnement`;
  const text = ["Bonjour,", "", intro, "", config, ...lines.map((l) => `- ${l}`), "", `Choisir ma durée et payer : ${url}`, "", keep, "", "L’équipe Yoon Fleet"].join("\n");
  const html = shell({ orgName: p.orgName, tag: `essai gratuit, fin ${when}`, paragraphs: ["Bonjour,", esc3(intro), esc3(config)], box: lines.map(esc3), cta: ["Choisir ma durée et payer", url], footer: `${keep} Identifiant : ${p.email}.` });
  return { subject, text, html };
}
function renewalReminderEmail(p) {
  const base = p.appUrl.replace(/\/$/, "");
  const { lines } = prices({ offre: p.offre, vehicles: p.vehicles, metiers: p.metiers, tariff: p.tariff, now: p.now });
  const subject = `Votre abonnement Yoon Fleet se termine le ${day4(p.periodEnd)}`;
  const intro = `Votre abonnement de ${p.orgName} se termine le ${day4(p.periodEnd)}, dans ${p.daysLeft} jours. Renouvelez en ligne : la nouvelle période commence à l’échéance, vous ne perdez aucun jour.`;
  const config = `Votre configuration actuelle : ${p.offre === "entreprise" ? `flotte d’entreprise, ${p.vehicles} véhicules` : what(p.vehicles, p.metiers)}. Vous pouvez changer le nombre de véhicules et les métiers avant de payer.`;
  const keep = "Sans renouvellement, vos données restent consultables et exportables : elles ne sont jamais supprimées.";
  const url = `${base}/abonnement?renouveler=1`;
  const text = ["Bonjour,", "", intro, "", config, ...lines.map((l) => `- ${l}`), "", `Renouveler : ${url}`, "", keep, "", "L’équipe Yoon Fleet"].join("\n");
  const html = shell({ orgName: p.orgName, tag: `échéance le ${day4(p.periodEnd)}`, paragraphs: ["Bonjour,", esc3(intro), esc3(config)], box: lines.map(esc3), cta: ["Renouveler mon abonnement", url], footer: keep });
  return { subject, text, html };
}
function reminderDue(periodEnd, now, sent, steps = [30, 15, 3]) {
  const daysLeft = Math.ceil((Date.parse(periodEnd) - now.getTime()) / 864e5);
  if (daysLeft <= 0) return null;
  const due = [...steps].sort((a, b) => a - b).find((s) => daysLeft <= s);
  return due !== void 0 && !sent.includes(due) ? due : null;
}

// supabase/functions/daily-digest/source.ts
var camel = (s) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
var toApp = (rows) => (rows ?? []).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [camel(k), v])));
var json = (body, status = 200) => new Response(JSON.stringify(body, null, 2), { status, headers: { "Content-Type": "application/json" } });
Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST attendu" }, 405);
  const sb = createClient(Deno.env.get("SUPABASE_URL"), Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  const { data: ok } = await sb.rpc("daily_digest_secret_ok", { p: req.headers.get("x-cron-secret") ?? "" });
  if (ok !== true) return json({ error: "Non autorisé" }, 401);
  const body = await req.json().catch(() => ({}));
  const apiKey = Deno.env.get("RESEND_API_KEY");
  const dryRun = body.dryRun === true || !apiKey;
  const from = Deno.env.get("ALERTS_FROM") ?? "Yoon Fleet <onboarding@resend.dev>";
  const appUrl = Deno.env.get("APP_URL") ?? "https://www.yoonfleet.com";
  const now = /* @__PURE__ */ new Date();
  let q = sb.from("organizations").select("id, name, country, currency, created_at, trial_ends_at, paid_until, billing_cycle, offre, metiers_payes, activites, vehicle_quota, contact_name, fleet_mode");
  if (body.orgId) q = q.eq("id", body.orgId);
  const { data: orgs, error } = await q;
  if (error) return json({ error: error.message }, 500);
  const report = [];
  for (const org of body.only === "nudges" || body.only === "billing" ? [] : orgs ?? []) {
    const { data: members } = await sb.from("memberships").select("user_id, email, role, daily_digest").eq("org_id", org.id);
    const recipients = (members ?? []).filter((m) => m.email && (m.daily_digest ?? defaultDailyDigest(m.role)));
    if (recipients.length === 0) continue;
    const since = new Date(now.getTime() - 180 * 864e5).toISOString();
    const [vehicles, clients, reservations, payments, maintenances, requests, plans, invoices, fuelExpenses, fuelCards, departures, bookings, depPayments] = await Promise.all([
      sb.from("vehicles").select("*").eq("org_id", org.id),
      sb.from("clients").select("*").eq("org_id", org.id),
      sb.from("reservations").select("*").eq("org_id", org.id).or(`status.in.(reservee,en_cours),and(status.eq.terminee,end.gte.${since})`),
      sb.from("payments").select("*").eq("org_id", org.id),
      sb.from("maintenances").select("*").eq("org_id", org.id).gte("start", new Date(now.getTime() - 2 * 864e5).toISOString()),
      sb.from("booking_requests").select("id, status, name, category, start, end, created_at").eq("org_id", org.id).eq("status", "nouvelle"),
      sb.from("maintenance_plans").select("*").eq("org_id", org.id).eq("active", true),
      sb.from("invoices").select("id, reservation_id, booking_ids, kind, related_invoice_id, total_ttc, due_date").eq("org_id", org.id),
      // Carburant : un an de pleins suffit pour la consommation habituelle de chaque véhicule.
      sb.from("expenses").select("id, vehicle_id, date, kind, amount, mileage, liters, full_tank, fuel_card_id").eq("org_id", org.id).eq("kind", "carburant").gte("date", new Date(now.getTime() - 400 * 864e5).toISOString().slice(0, 10)),
      sb.from("fuel_cards").select("*").eq("org_id", org.id).eq("active", true),
      // Sorties partagées des 48 prochaines heures (excursions, navettes) et leurs inscrits.
      sb.from("departures").select("*").eq("org_id", org.id).in("status", ["ouverte", "confirmee"]).gte("start", now.toISOString()).lte("start", new Date(now.getTime() + 2 * 864e5).toISOString()),
      sb.from("departure_bookings").select("*").eq("org_id", org.id),
      sb.from("departure_payments").select("*").eq("org_id", org.id)
    ]);
    const failed = [vehicles, clients, reservations, payments, maintenances, requests, plans, invoices].find((r) => r.error);
    const fuel = fuelExpenses.error || fuelCards.error ? void 0 : { expenses: toApp(fuelExpenses.data), cards: toApp(fuelCards.data) };
    if (failed) {
      report.push({ org: org.name, error: failed.error.message });
      continue;
    }
    const offset = COUNTRY_UTC_OFFSET[org.country] ?? 0;
    const all = buildAlerts(
      {
        vehicles: toApp(vehicles.data),
        clients: toApp(clients.data),
        reservations: toApp(reservations.data),
        payments: toApp(payments.data),
        maintenances: toApp(maintenances.data),
        bookingRequests: toApp(requests.data),
        plans: toApp(plans.data),
        invoices: toApp(invoices.data),
        fuel,
        // Table absente ou erreur : le récapitulatif part sans les sorties.
        sorties: departures.error || bookings.error || depPayments.error ? void 0 : { departures: toApp(departures.data), bookings: toApp(bookings.data), payments: toApp(depPayments.data), invoices: toApp(invoices.data) }
      },
      now,
      offset
    );
    const day5 = new Date(localDay(now, offset).start + offset * 6e4).toISOString().slice(0, 10);
    const dateLabel = day5.split("-").reverse().join("/");
    let tips = [];
    try {
      const d90 = new Date(now.getTime() - 120 * 864e5);
      const [m90, e90, rates, vc, vp, va, drv, allRes, trips, dep90] = await Promise.all([
        sb.from("maintenances").select("*").eq("org_id", org.id).gte("start", d90.toISOString()),
        sb.from("expenses").select("id, vehicle_id, date, kind, amount, mileage, charged_to, liters, full_tank").eq("org_id", org.id).gte("date", d90.toISOString().slice(0, 10)),
        sb.from("rates").select("*").eq("org_id", org.id),
        sb.from("vtc_contracts").select("*").eq("org_id", org.id).in("status", ["actif", "suspendu"]),
        sb.from("vtc_payments").select("id, contract_id, paid_on, amount").eq("org_id", org.id).gte("paid_on", d90.toISOString().slice(0, 10)),
        sb.from("vtc_adjustments").select("*").eq("org_id", org.id),
        sb.from("drivers").select("id, name, phone").eq("org_id", org.id),
        sb.from("reservations").select("*").eq("org_id", org.id).neq("status", "annulee").gte("end", new Date(now.getTime() - 365 * 864e5).toISOString()),
        // Carnet de bord (flotte interne) : kilomètres non justifiés et pleins sans sortie.
        sb.from("vehicle_trips").select("*").eq("org_id", org.id).gte("started_at", d90.toISOString()),
        // Excursions faites : comptées dans la marge des véhicules, comme dans l'application (lot C).
        sb.from("departures").select("*").eq("org_id", org.id).neq("status", "annulee").gte("start", d90.toISOString())
      ]);
      const bad = [m90, e90, rates, vc, vp, drv, allRes].find((r) => r.error);
      if (!bad) {
        const ins = computeInsights({
          orgName: org.name,
          vehicles: toApp(vehicles.data),
          clients: toApp(clients.data),
          reservations: toApp(allRes.data),
          payments: toApp(payments.data),
          maintenances: toApp(m90.data),
          expenses: toApp(e90.data),
          rates: toApp(rates.data),
          plans: toApp(plans.data),
          vtc_contracts: toApp(vc.data),
          vtc_payments: toApp(vp.data),
          vtc_adjustments: va.error ? [] : toApp(va.data),
          drivers: toApp(drv.data),
          trips: trips.error ? [] : toApp(trips.data),
          ...dep90.error || bookings.error || depPayments.error ? {} : { departures: toApp(dep90.data), departure_bookings: toApp(bookings.data), departure_payments: toApp(depPayments.data), invoices: toApp(invoices.data) },
          interne: org.fleet_mode === "interne"
        }, now);
        tips = ins.slice(0, 3).map((i) => ({ title: i.title, why: i.why, link: i.link }));
      }
    } catch {
      tips = [];
    }
    for (const m of recipients) {
      const mail = digestEmail(org.name, alertsFor(all, m.role), appUrl, dateLabel, m.role === "admin" || m.role === "direction" ? tips : []);
      if (!mail) {
        report.push({ org: org.name, to: m.email, skipped: "rien à signaler" });
        continue;
      }
      if (dryRun) {
        report.push({ org: org.name, to: m.email, subject: mail.subject, simulated: true });
        continue;
      }
      const { data: claimed } = await sb.from("digest_log").upsert({ org_id: org.id, user_id: m.user_id, sent_on: day5, alerts: alertsFor(all, m.role).length }, { onConflict: "org_id,user_id,sent_on", ignoreDuplicates: true }).select("user_id");
      if (!claimed?.length) {
        report.push({ org: org.name, to: m.email, skipped: "déjà envoyé aujourd’hui" });
        continue;
      }
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to: [m.email], subject: mail.subject, html: mail.html, text: mail.text })
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) {
        await sb.from("digest_log").delete().match({ org_id: org.id, user_id: m.user_id, sent_on: day5 });
        report.push({ org: org.name, to: m.email, error: out.message ?? `HTTP ${res.status}` });
        continue;
      }
      await sb.from("digest_log").update({ provider_id: out.id ?? null }).match({ org_id: org.id, user_id: m.user_id, sent_on: day5 });
      report.push({ org: org.name, to: m.email, subject: mail.subject, sent: true });
    }
  }
  async function send(org, m, step, mail) {
    const kind = step === 0 ? { welcome: true } : { nudge: step };
    if (dryRun) return { org: org.name, to: m.email, ...kind, subject: mail.subject, simulated: true };
    const { data: claimed } = await sb.from("nudge_log").upsert({ org_id: org.id, user_id: m.user_id, step }, { onConflict: "user_id,step", ignoreDuplicates: true }).select("user_id");
    if (!claimed?.length) return { org: org.name, to: m.email, ...kind, skipped: "déjà envoyé" };
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [m.email], reply_to: Deno.env.get("SUPPORT_EMAIL") ?? "contact@yoonfleet.com", subject: mail.subject, html: mail.html, text: mail.text })
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      await sb.from("nudge_log").delete().match({ user_id: m.user_id, step });
      return { org: org.name, to: m.email, ...kind, error: out.message ?? `HTTP ${res.status}` };
    }
    await sb.from("nudge_log").update({ provider_id: out.id ?? null }).match({ user_id: m.user_id, step });
    return { org: org.name, to: m.email, ...kind, subject: mail.subject, sent: true };
  }
  for (const org of body.only === "digest" || body.only === "billing" ? [] : orgs ?? []) {
    const [{ data: members, error: mErr }, { data: logs, error: lErr }] = await Promise.all([
      sb.from("memberships").select("user_id, email, role, created_at, first_name").eq("org_id", org.id),
      sb.from("nudge_log").select("user_id, step, sent_at").eq("org_id", org.id)
    ]);
    const age2 = now.getTime() - Date.parse(org.created_at);
    const { count: vehicleCount } = await sb.from("vehicles").select("id", { count: "exact", head: true }).eq("org_id", org.id);
    if (mErr || lErr) {
      report.push({ org: org.name, nudges: `indisponible : ${(mErr ?? lErr).message}` });
      continue;
    }
    for (const m of members ?? []) {
      if (!m.email || body.userEmail && m.email.toLowerCase() !== body.userEmail.toLowerCase()) continue;
      const { data: u } = await sb.auth.admin.getUserById(m.user_id);
      const mine = (logs ?? []).filter((l) => l.user_id === m.user_id);
      if (m.role === "admin" && vehicleCount === 0 && age2 >= 20 * 36e5 && age2 <= 3 * 864e5 && !mine.some((l) => l.step === 0)) {
        const daysLeft = org.trial_ends_at ? Math.max(0, Math.ceil((Date.parse(org.trial_ends_at) - now.getTime()) / 864e5)) : 0;
        const mail2 = welcomeEmail({ orgName: org.name, email: m.email, contactName: org.contact_name, daysLeft, appUrl });
        report.push(await send(org, m, 0, mail2));
      }
      const welcomed = mine.find((l) => l.step === 0);
      if (welcomed && now.getTime() - Date.parse(welcomed.sent_at) < 7 * 864e5) continue;
      const sent = mine.filter((l) => l.step >= 1).map((l) => ({ step: l.step, sentAt: l.sent_at }));
      const step = nextNudge({ userId: m.user_id, email: m.email, lastSignInAt: u?.user?.last_sign_in_at ?? null, memberSince: m.created_at, sent }, now);
      if (!step) continue;
      const mail = nudgeEmail({ step, orgName: org.name, email: m.email, firstName: m.first_name, appUrl });
      report.push(await send(org, m, step, mail));
    }
  }
  const billingFrom = Deno.env.get("BILLING_FROM") ?? BILLING_FROM;
  for (const org of body.only === "digest" || body.only === "nudges" ? [] : orgs ?? []) {
    const trial = !org.paid_until && org.trial_ends_at ? org.trial_ends_at : null;
    const end = org.paid_until ?? trial;
    if (!end) continue;
    const { data: tarifRow } = await sb.from("org_tarifs").select("tarif").eq("org_id", org.id).maybeSingle();
    const tariff = tarifRow?.tarif ?? null;
    if (tariff?.noReminders) continue;
    const { data: logs } = await sb.from("billing_reminders").select("days").eq("org_id", org.id).eq("period_end", end);
    const sent = (logs ?? []).map((l) => l.days);
    const step = trial ? reminderDue(end, now, sent, [3]) : reminderDue(end, now, sent, RENEWAL_REMINDER_DAYS);
    if (!step) continue;
    const { data: admins } = await sb.from("memberships").select("email").eq("org_id", org.id).eq("role", "admin");
    const to = (admins ?? []).map((m) => m.email).filter(Boolean);
    if (!to.length) continue;
    const daysLeft = Math.ceil((Date.parse(end) - now.getTime()) / 864e5);
    const pick = (list) => METIERS_PAYES.filter((m) => Array.isArray(list) && list.includes(m));
    const { count: vehicleCount } = await sb.from("vehicles").select("id", { count: "exact", head: true }).eq("org_id", org.id).eq("out_of_service", false);
    const mail = trial ? trialEndEmail({ orgName: org.name, email: to[0], daysLeft, vehicles: Math.max(vehicleCount ?? 0, 1), metiers: pick(org.activites), appUrl, now }) : renewalReminderEmail({
      orgName: org.name,
      daysLeft,
      periodEnd: end,
      offre: org.offre ?? null,
      vehicles: org.vehicle_quota,
      metiers: pick(org.metiers_payes),
      tariff,
      billing: org.billing_cycle,
      appUrl,
      now
    });
    const kind = trial ? { trialEnd: step } : { renewal: step };
    if (dryRun) {
      report.push({ org: org.name, to, ...kind, subject: mail.subject, simulated: true });
      continue;
    }
    const { data: claimed } = await sb.from("billing_reminders").upsert({ org_id: org.id, period_end: end, days: step }, { onConflict: "org_id,period_end,days", ignoreDuplicates: true }).select("days");
    if (!claimed?.length) continue;
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: billingFrom, to, reply_to: "sales@yoonfleet.com", subject: mail.subject, html: mail.html, text: mail.text })
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      await sb.from("billing_reminders").delete().match({ org_id: org.id, period_end: end, days: step });
      report.push({ org: org.name, to, ...kind, error: out.message ?? `HTTP ${res.status}` });
    } else report.push({ org: org.name, to, ...kind, subject: mail.subject, sent: true });
  }
  return json({ dryRun, at: now.toISOString(), results: report });
});
