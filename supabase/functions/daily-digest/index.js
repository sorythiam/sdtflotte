// supabase/functions/daily-digest/source.ts
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

// src/domain/currency.ts
var CURRENCIES = {
  XOF: { code: "XOF", label: "FCFA", name: "Franc CFA d\u2019Afrique de l\u2019Ouest (FCFA)", step: 100, saasRate: 1, saasStep: 1, onlinePayment: true },
  XAF: { code: "XAF", label: "FCFA", name: "Franc CFA d\u2019Afrique centrale (FCFA)", step: 100, saasRate: 1, saasStep: 1, onlinePayment: true },
  GNF: { code: "GNF", label: "GNF", name: "Franc guin\xE9en (GNF)", step: 1e3, saasRate: 15, saasStep: 5e3, onlinePayment: false },
  MRU: { code: "MRU", label: "MRU", name: "Ouguiya mauritanien (MRU)", step: 10, saasRate: 0.07, saasStep: 50, onlinePayment: false }
};
var current = "XOF";
function cur() {
  return CURRENCIES[current].label;
}

// src/domain/verification.ts
var day = (iso) => Date.parse(iso.slice(0, 10) + "T00:00:00Z");
function age(birth, now) {
  const b = /* @__PURE__ */ new Date(birth + "T00:00:00Z");
  let a = now.getUTCFullYear() - b.getUTCFullYear();
  if (now.getUTCMonth() < b.getUTCMonth() || now.getUTCMonth() === b.getUTCMonth() && now.getUTCDate() < b.getUTCDate()) a--;
  return a;
}
function verificationOf(c, now, minAge = 0) {
  const issues = [];
  const docs = c.documents ?? {};
  const today = day(now.toISOString());
  if (!c.idNumber) issues.push("Num\xE9ro de la pi\xE8ce d\u2019identit\xE9");
  if (!docs.idFront) issues.push("Photo de la pi\xE8ce d\u2019identit\xE9");
  if (!c.licenseNumber) issues.push("Num\xE9ro du permis");
  if (!c.licenseExpiry) issues.push("Date de validit\xE9 du permis");
  if (!docs.license) issues.push("Photo du permis");
  const expired = [];
  if (c.idExpiry && day(c.idExpiry) < today) expired.push("Pi\xE8ce d\u2019identit\xE9 expir\xE9e");
  if (c.licenseExpiry && day(c.licenseExpiry) < today) expired.push("Permis expir\xE9");
  const young = minAge > 0 && c.birthDate && age(c.birthDate, now) < minAge ? [`Conducteur de moins de ${minAge} ans`] : [];
  const blocking = [...expired, ...young];
  const ready = issues.length === 0 && blocking.length === 0;
  if (c.verifiedAt) return { state: blocking.length ? "a_revoir" : "verifie", issues: blocking, ready };
  return { state: blocking.length ? "a_revoir" : "incomplet", issues: [...blocking, ...issues.map((i) => `Manque : ${i.charAt(0).toLowerCase()}${i.slice(1)}`)], ready };
}
var LATE_MARGIN = 2 * 3600 * 1e3;

// src/domain/rules.ts
var DAY_MS = 24 * 60 * 60 * 1e3;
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

// src/domain/maintenancePlan.ts
var SOON_KM = 1e3;
var SOON_DAYS = 15;
function addMonths(iso, months) {
  const d = /* @__PURE__ */ new Date(iso + "T00:00:00Z");
  const day2 = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day2, last));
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
  const fmt = (n) => n.toLocaleString("fr-FR");
  const parts = [];
  if (kmLeft !== null) parts.push(kmLeft < 0 ? `d\xE9pass\xE9 de ${fmt(-kmLeft)} km` : `dans ${fmt(kmLeft)} km`);
  if (daysLeft !== null) parts.push(daysLeft < 0 ? `en retard de ${-daysLeft} jour(s)` : daysLeft === 0 ? "aujourd\u2019hui" : `dans ${daysLeft} jour(s)`);
  return { plan, nextKm, nextDate, kmLeft, daysLeft, state: over ? "depasse" : soon ? "bientot" : "ok", text: parts.join(" ou ") };
}

// src/domain/vtc.ts
var DAY = 864e5;
var isoDay = (d) => d.toISOString().slice(0, 10);
var parse = (iso) => Date.parse(iso.slice(0, 10) + "T00:00:00Z");
var isRestDay = (c, day2) => c.restDays.includes(new Date(parse(day2)).getUTCDay());
var mineOf = (rows, id) => (rows ?? []).filter((r) => r.contractId === id);
function isDueDay(c, day2, offDays) {
  return day2 >= c.startDate && (!c.endDate || day2 <= c.endDate) && !isRestDay(c, day2) && !offDays.has(day2);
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
  for (let t = parse(c.startDate); t <= parse(end); t += DAY) {
    const day2 = isoDay(new Date(t));
    const arrears = expectedDays * c.dailyAmount - paidCum;
    while (k < mine.length && mine[k].paidOn <= day2) paidCum += mine[k++].amount;
    if (!isDueDay(c, day2, offDays)) continue;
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
  const from = isoDay(new Date(Math.max(parse(c.startDate), parse(today) - 29 * DAY)));
  let windowDays = 0;
  for (let t = parse(from); t <= parse(end); t += DAY) if (isDueDay(c, isoDay(new Date(t)), offDays)) windowDays++;
  const windowPaid = mine.filter((p) => p.paidOn >= from && p.paidOn <= today).reduce((s, p) => s + p.amount, 0);
  const regularity = windowDays ? Math.min(1, windowPaid / (windowDays * c.dailyAmount)) : 1;
  let progress = null;
  let remainingPrice = null;
  let estimatedEnd = null;
  if (c.formula === "location_vente" && c.totalPrice) {
    const towardVehicle = Math.max(0, paid + credits - charges - penalties - advances);
    progress = Math.min(1, towardVehicle / c.totalPrice);
    remainingPrice = Math.max(0, c.totalPrice - towardVehicle);
    const perWeek = c.dailyAmount * (7 - new Set(c.restDays).size);
    if (perWeek > 0) estimatedEnd = isoDay(new Date(parse(today) + Math.ceil(remainingPrice / perWeek * 7) * DAY));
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
    regularity,
    progress,
    remainingPrice,
    estimatedEnd,
    daysOff,
    cautionLeft: Math.max(0, c.caution - retained)
  };
}

// src/domain/fuel.ts
var PAYMENTS = [
  ["especes", "Esp\xE8ces"],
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
var cardName = (c) => `${c.provider} \xB7\xB7\xB7\xB7 ${c.last4}${c.label ? ` \xB7 ${c.label}` : ""}`;
function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
var round1 = (n) => Math.round(n * 10) / 10;
var round2 = (n) => Math.round(n * 100) / 100;

// src/domain/alerts.ts
var DAY2 = 864e5;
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
  const start = Math.floor(local / DAY2) * DAY2 - offsetMin * 6e4;
  return { start, end: start + DAY2 };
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
    return v ? `${v.brand} ${v.model} (${v.plate})` : "V\xE9hicule";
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
          detail: `${cName(r.clientId)} \xB7 contrat ${r.number} \xB7 pr\xE9vu le ${dmy(r.end)} \xE0 ${hhmm(r.end, offsetMin)}, ${d} jour${d > 1 ? "s" : ""} de retard`
        });
      } else if (e < tomorrow) {
        out.push({
          id: `retour:${r.id}`,
          kind: "retour_jour",
          level: "info",
          link,
          roles: OPS,
          title: `Retour aujourd\u2019hui \xE0 ${hhmm(r.end, offsetMin)} : ${vLabel(r.vehicleId)}`,
          detail: `${cName(r.clientId)} \xB7 contrat ${r.number}`
        });
      } else if (e < tomorrow + DAY2) {
        out.push({
          id: `retour-demain:${r.id}`,
          kind: "retour_demain",
          level: "info",
          link,
          roles: OPS,
          title: `Retour demain \xE0 ${hhmm(r.end, offsetMin)} : ${vLabel(r.vehicleId)}`,
          detail: `${cName(r.clientId)} \xB7 contrat ${r.number} \xB7 rappelez le client ou proposez une prolongation`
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
          title: `D\xE9part non enregistr\xE9 : ${vLabel(r.vehicleId)}`,
          detail: `${cName(r.clientId)} \xB7 contrat ${r.number} \xB7 d\xE9part pr\xE9vu le ${dmy(r.start)}. Enregistrez le d\xE9part ou annulez la r\xE9servation.`
        });
      } else if (s < tomorrow) {
        out.push({
          id: `depart:${r.id}`,
          kind: "depart_jour",
          level: "info",
          link,
          roles: OPS,
          title: `D\xE9part aujourd\u2019hui \xE0 ${hhmm(r.start, offsetMin)} : ${vLabel(r.vehicleId)}`,
          detail: `${cName(r.clientId)} \xB7 contrat ${r.number}`
        });
      }
    }
    if (r.status === "reservee" && s < t + 7 * DAY2 || r.status === "en_cours") {
      const c = client(r.clientId);
      if (c && !r.withDriver && c.licenseExpiry && Date.parse(c.licenseExpiry + "T23:59:59Z") < e) {
        const expired = Date.parse(c.licenseExpiry + "T23:59:59Z") < t;
        out.push({
          id: `permis:${r.id}`,
          kind: "permis",
          level: "urgent",
          link: `/clients/${c.id}`,
          roles: OPS,
          title: `Permis ${expired ? "expir\xE9" : "expirant pendant la location"} : ${c.name}`,
          detail: `Permis valable jusqu\u2019au ${dmy(c.licenseExpiry)} \xB7 contrat ${r.number} jusqu\u2019au ${dmy(r.end)}`
        });
      }
      if (c && c.score !== "blacklist" && r.status === "reservee" && !r.withDriver && s < t + 2 * DAY2) {
        const v = verificationOf(c, now);
        if (v.state !== "verifie") {
          out.push({
            id: `dossier:${r.id}`,
            kind: "dossier_client",
            level: s < t + DAY2 ? "urgent" : "attention",
            link: `/clients/${c.id}`,
            roles: OPS,
            title: `Dossier client ${v.state === "a_revoir" ? "\xE0 revoir" : "non v\xE9rifi\xE9"} : ${c.name}`,
            detail: `D\xE9part ${r.number} le ${dmy(r.start)} \xB7 ${v.issues[0] ?? "pi\xE8ces \xE0 contr\xF4ler"}`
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
          detail: `R\xE9servation ${r.number} pr\xE9vue le ${dmy(r.start)}.`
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
          title: `Solde impay\xE9 : ${fcfa(due)}`,
          detail: `${cName(r.clientId)} \xB7 contrat ${r.number} termin\xE9 le ${dmy(r.end)}`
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
          title: `Caution \xE0 rendre : ${fcfa(held)}`,
          detail: `${cName(r.clientId)} \xB7 contrat ${r.number} termin\xE9 le ${dmy(r.end)}`
        });
      }
    }
  }
  for (const a of expiryAlerts(input.vehicles.filter((v) => !v.outOfService), now, 30)) {
    const what = a.document === "assurance" ? "Assurance" : a.document === "vignette" ? "Vignette" : "Visite technique";
    out.push({
      id: `doc:${a.vehicleId}:${a.document}`,
      kind: "document",
      level: a.daysLeft <= 7 ? "urgent" : "attention",
      link: "/vehicules",
      roles: FLEET,
      title: a.daysLeft < 0 ? `${what} expir\xE9e : ${vLabel(a.vehicleId)}` : `${what} \xE0 renouveler : ${vLabel(a.vehicleId)}`,
      detail: a.daysLeft < 0 ? `Expir\xE9e depuis le ${dmy(a.date)}. Ne pas louer ce v\xE9hicule avant renouvellement.` : a.daysLeft === 0 ? `Expire aujourd\u2019hui (${dmy(a.date)}).` : `Expire le ${dmy(a.date)}, dans ${a.daysLeft} jour${a.daysLeft > 1 ? "s" : ""}.`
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
        title: `Entretien aujourd\u2019hui : ${vLabel(m.vehicleId)}`,
        detail: `${m.label} \xE0 ${hhmm(m.start, offsetMin)}`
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
      title: `${p.label} ${d.state === "depasse" ? "\xE0 faire" : "\xE0 pr\xE9voir"} : ${vLabel(p.vehicleId)}`,
      detail: `\xC9ch\xE9ance ${d.text}`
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
        detail: `${fcfa(b.balance)} dus (${b.daysBehind} jours) \xB7 ${vLabel(c.vehicleId)}${b.lastPaidOn ? ` \xB7 dernier versement le ${dmy(b.lastPaidOn)}` : ""}`
      });
    }
  }
  for (const b of input.bookingRequests ?? []) {
    if (b.status !== "nouvelle") continue;
    const soon = Date.parse(b.start) - t < 2 * DAY2;
    out.push({
      id: `demande:${b.id}`,
      kind: "demande_en_ligne",
      level: soon ? "urgent" : "attention",
      link: "/demandes",
      roles: OPS,
      title: `Demande en ligne \xE0 traiter : ${b.companyName ? `${b.companyName} (${b.name})` : b.name}`,
      detail: `${b.category} du ${dmy(b.start)} au ${dmy(b.end)}${soon ? " \xB7 d\xE9part dans moins de 48 h" : ""}`
    });
  }
  for (const dr of (input.drivers ?? []).filter((x) => x.active && x.licenseExpiry)) {
    const exp = Date.parse(dr.licenseExpiry + "T23:59:59Z");
    const mission = input.reservations.find((r) => r.driverId === dr.id && (r.status === "reservee" || r.status === "en_cours") && Date.parse(r.end) > exp);
    if (exp < t || mission || exp - t < 30 * DAY2) {
      out.push({
        id: `permis-chauffeur:${dr.id}`,
        kind: "permis_chauffeur",
        level: exp < t || mission ? "urgent" : "attention",
        link: "/chauffeurs",
        roles: OPS,
        title: exp < t ? `Permis expir\xE9 : ${dr.name}` : mission ? `Permis de ${dr.name} expir\xE9 avant la fin d\u2019une mission` : `Permis de ${dr.name} \xE0 renouveler`,
        detail: `${exp < t ? "Expir\xE9 le" : "Valable jusqu\u2019au"} ${dmy(dr.licenseExpiry)}${mission ? ` \xB7 contrat ${mission.number} jusqu\u2019au ${dmy(mission.end)} : changez de chauffeur` : ""}`
      });
    }
  }
  for (const d of input.declarations ?? []) {
    const r = input.reservations.find((x) => x.id === d.reservationId);
    if (d.status !== "declare" || !r || r.status === "annulee") continue;
    out.push({
      id: `acompte:${d.id}`,
      kind: "acompte_declare",
      level: Date.parse(r.start) - t < DAY2 ? "urgent" : "attention",
      link: `/reservations/${r.id}`,
      roles: ["direction", "agent", "comptable"],
      title: `Acompte d\xE9clar\xE9 \xE0 v\xE9rifier : ${fcfa(d.amount)}`,
      detail: `${cName(r.clientId)} \xB7 ${d.method === "wave" ? "Wave" : "Orange Money"} r\xE9f. ${d.reference} \xB7 contrat ${r.number}`
    });
  }
  if (input.fuel) {
    const recent = new Date(t - 30 * DAY2).toISOString().slice(0, 10);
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
        detail: `${a.segment.per100} L/100 km sur les ${a.segment.km} derniers km, contre ${a.usual} habituellement (+${a.excess} %) : fuite, panne ou plein d\xE9tourn\xE9 ?`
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
        detail: `${fcfa(spent)} ce mois-ci pour un plafond de ${fcfa(c.monthlyLimit ?? 0)}${c.vehicleId ? ` \xB7 ${vLabel(c.vehicleId)}` : ""}`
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
  urgent: "\xC0 traiter en priorit\xE9",
  attention: "\xC0 suivre",
  info: "Au programme aujourd\u2019hui"
};
var sectionColor = { urgent: "#B42318", attention: "#B54708", info: "#7A5600" };
function digestEmail(orgName, alerts, appUrl, dateLabel) {
  if (alerts.length === 0) return null;
  const urgent = alerts.filter((a) => a.level === "urgent").length;
  const subject = urgent ? `${urgent} alerte${urgent > 1 ? "s" : ""} urgente${urgent > 1 ? "s" : ""} \xB7 ${orgName} \xB7 ${dateLabel}` : `Votre journ\xE9e \xB7 ${orgName} \xB7 ${dateLabel}`;
  const base = appUrl.replace(/\/$/, "");
  const levels = ["urgent", "attention", "info"];
  const text = [
    `Yoon Fleet \xB7 ${orgName} \xB7 ${dateLabel}`,
    "",
    ...levels.flatMap((l) => {
      const list = alerts.filter((a) => a.level === l);
      if (!list.length) return [];
      return [sectionTitle[l].toUpperCase(), ...list.map((a) => `- ${a.title}
  ${a.detail}
  ${base}${a.link}`), ""];
    }),
    `Ouvrir Yoon Fleet : ${base}/alertes`,
    "Pour ne plus recevoir ce r\xE9capitulatif : Param\xE8tres > Notifications."
  ].join("\n");
  const html = `<!doctype html><html lang="fr"><body style="margin:0;background:#F5F0E6;font-family:Arial,Helvetica,sans-serif;color:#1D2939">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:12px">
<tr><td style="padding:24px 28px;background:#1F1A14;border-radius:12px 12px 0 0;color:#F0E9DB;border-bottom:4px dashed #F7C21B">
<div style="font-size:20px;font-weight:bold">yoon <span style="color:#F7C21B">fleet</span></div>
<div style="font-size:14px;opacity:.85;margin-top:4px">${esc(orgName)} \xB7 ${esc(dateLabel)}</div></td></tr>
${levels.map((l) => {
    const list = alerts.filter((a) => a.level === l);
    if (!list.length) return "";
    return `<tr><td style="padding:20px 28px 4px"><div style="font-size:13px;font-weight:bold;letter-spacing:.04em;text-transform:uppercase;color:${sectionColor[l]}">${sectionTitle[l]} (${list.length})</div></td></tr>
${list.map(
      (a) => `<tr><td style="padding:8px 28px"><a href="${esc(base + a.link)}" style="text-decoration:none;color:#1D2939;display:block;border-left:3px solid ${sectionColor[l]};padding:4px 0 4px 12px">
<div style="font-size:15px;font-weight:bold">${esc(a.title)}</div><div style="font-size:13px;color:#475467;margin-top:2px">${esc(a.detail)}</div></a></td></tr>`
    ).join("\n")}`;
  }).join("\n")}
<tr><td style="padding:24px 28px"><a href="${esc(base)}/alertes" style="display:inline-block;background:#F7C21B;color:#1F1A14;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:bold">Ouvrir Yoon Fleet</a></td></tr>
<tr><td style="padding:0 28px 24px;font-size:12px;color:#667085">Vous recevez ce r\xE9capitulatif car il est activ\xE9 dans votre compte. Pour l\u2019arr\xEAter : Param\xE8tres, puis Notifications.</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}

// src/domain/activation.ts
var NUDGE_DAYS = [3, 10, 17];
var NUDGE_GAP_DAYS = 7;
function nextNudge(c, now) {
  const DAY3 = 864e5;
  const last = Date.parse(c.lastSignInAt ?? c.memberSince);
  const lastSent = c.sent.reduce((m, s) => Math.max(m, Date.parse(s.sentAt)), 0);
  if (lastSent && last > lastSent) return null;
  const idle = (now.getTime() - last) / DAY3;
  const step = c.sent.length + 1;
  if (step > NUDGE_DAYS.length) return null;
  if (idle < NUDGE_DAYS[step - 1]) return null;
  if (lastSent && now.getTime() - lastSent < NUDGE_GAP_DAYS * DAY3) return null;
  return step;
}
var esc2 = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
var SUBJECTS = {
  1: (org, first) => `${first ? `${first}, votre` : "Votre"} espace Yoon Fleet ${org} vous attend`,
  2: (org) => `${org} : vos locations, vos paiements et votre flotte au m\xEAme endroit`,
  3: (org) => `Toujours partant pour g\xE9rer ${org} sur Yoon Fleet ?`
};
var INTROS = {
  1: "Votre compte est pr\xEAt, mais vous ne l\u2019avez pas encore utilis\xE9. En quelques minutes, vous avez toute l\u2019activit\xE9 sous les yeux, depuis votre t\xE9l\xE9phone.",
  2: "Les agences qui utilisent Yoon Fleet chaque jour gagnent surtout du temps et de la tranquillit\xE9 : plus de cahier, plus de double r\xE9servation, plus de caution oubli\xE9e.",
  3: "C\u2019est notre dernier message de rappel. Votre espace reste ouvert : il vous suffit de vous connecter."
};
var BENEFITS = [
  ["Aujourd\u2019hui en un coup d\u2019\u0153il", "qui part, qui rentre, qui est en retard et qui n\u2019a pas pay\xE9."],
  ["Z\xE9ro double r\xE9servation", "le planning bloque un v\xE9hicule d\xE9j\xE0 lou\xE9."],
  ["Contrats et \xE9tats des lieux photo", "sign\xE9s par le client au d\xE9part et au retour : fini les rayures contest\xE9es."],
  ["Paiements suivis", "acomptes Wave et Orange Money, soldes, cautions \xE0 rendre, relances WhatsApp en un clic."],
  ["Flotte sous contr\xF4le", "entretiens, pneus, carburant et rentabilit\xE9 de chaque v\xE9hicule."]
];
var STEPS = ["Ouvrez l\u2019\xE9cran \xAB Aujourd\u2019hui \xBB pour voir la journ\xE9e.", "Enregistrez une r\xE9servation en moins d\u2019une minute.", "Recevez chaque matin vos d\xE9parts, retours et impay\xE9s par e-mail (r\xE9glable dans Param\xE8tres)."];
function nudgeEmail(p) {
  const base = p.appUrl.replace(/\/$/, "");
  const first = p.firstName?.trim() || null;
  const hello = first ? `Bonjour ${first},` : "Bonjour,";
  const login = `${base}/?connexion=1`;
  const reset = `${base}/?oubli=1&email=${encodeURIComponent(p.email)}`;
  const subject = SUBJECTS[p.step]?.(p.orgName, first) ?? SUBJECTS[1](p.orgName, first);
  const intro = INTROS[p.step] ?? INTROS[1];
  const by = p.invitedBy ? `${p.invitedBy} a cr\xE9\xE9 votre acc\xE8s \xE0 l\u2019espace ${p.orgName}.` : `Un acc\xE8s \xE0 l\u2019espace ${p.orgName} a \xE9t\xE9 cr\xE9\xE9 pour vous.`;
  const text = [
    hello,
    "",
    `${by} ${intro}`,
    "",
    "Ce que Yoon Fleet fait pour vous :",
    ...BENEFITS.map(([t, d]) => `- ${t} : ${d}`),
    "",
    "Pour bien d\xE9marrer :",
    ...STEPS.map((s, i) => `${i + 1}. ${s}`),
    "",
    `Se connecter : ${login}`,
    `Identifiant : ${p.email}`,
    "",
    `Vous ne retrouvez plus votre mot de passe ? Recevez un lien pour en choisir un nouveau : ${reset}`,
    "Votre espace vous attend avec toutes ses donn\xE9es.",
    "",
    "Une question ? R\xE9pondez simplement \xE0 cet e-mail.",
    "",
    "L\u2019\xE9quipe Yoon Fleet",
    "",
    `Vous recevez ce message car un compte Yoon Fleet a \xE9t\xE9 cr\xE9\xE9 pour vous par ${p.orgName}. ${p.step >= 3 ? "C\u2019est le dernier rappel." : "Nous ne vous \xE9crirons plus d\xE8s votre premi\xE8re connexion."}`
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
<tr><td style="padding:4px 28px 8px"><a href="${esc2(login)}"><img src="${esc2(base)}/email/apercu.jpg" width="544" alt="Le tableau de bord Yoon Fleet : v\xE9hicules disponibles, retours du jour, encaissements et alertes" style="display:block;width:100%;max-width:544px;height:auto;border-radius:10px;border:1px solid #D9CDB7"></a></td></tr>
<tr><td style="padding:16px 28px 4px"><div style="font-size:13px;font-weight:bold;letter-spacing:.04em;text-transform:uppercase;color:#7A5600">Ce que Yoon Fleet fait pour vous</div></td></tr>
${BENEFITS.map(([t, d]) => `<tr><td style="padding:6px 28px"><div style="border-left:4px solid #F7C21B;padding:2px 0 2px 12px;font-size:14px;line-height:1.5"><strong>${esc2(t)}</strong> : ${esc2(d)}</div></td></tr>`).join("\n")}
<tr><td style="padding:20px 28px 4px"><div style="font-size:13px;font-weight:bold;letter-spacing:.04em;text-transform:uppercase;color:#7A5600">Pour bien d\xE9marrer, 5 minutes suffisent</div></td></tr>
<tr><td style="padding:4px 28px 8px"><ol style="margin:0;padding-left:20px;font-size:14px;line-height:1.7">${STEPS.map((s) => `<li>${esc2(s)}</li>`).join("")}</ol></td></tr>
<tr><td style="padding:20px 28px 8px"><a href="${esc2(login)}" style="display:inline-block;background:#F7C21B;color:#1F1A14;text-decoration:none;padding:14px 24px;border-radius:10px;font-weight:bold;font-size:16px">Ouvrir mon espace Yoon Fleet</a>
<div style="font-size:13px;color:#5C5244;margin-top:10px">Identifiant : <strong>${esc2(p.email)}</strong></div></td></tr>
<tr><td style="padding:8px 28px 4px"><div style="background:#FFF6D6;border:1px solid #B58A00;border-radius:10px;padding:14px 16px;font-size:14px;line-height:1.5"><strong>Vous ne retrouvez plus votre mot de passe ?</strong> Pas besoin de cr\xE9er un nouveau compte : <a href="${esc2(reset)}" style="color:#7A5600;font-weight:bold">recevez un lien pour en choisir un nouveau</a>. Votre espace vous attend avec toutes ses donn\xE9es.</div></td></tr>
<tr><td style="padding:16px 28px 24px;font-size:14px;line-height:1.5">Une question ? R\xE9pondez simplement \xE0 cet e-mail, nous vous aidons \xE0 d\xE9marrer.<br><br>L\u2019\xE9quipe Yoon Fleet</td></tr>
<tr><td style="padding:14px 28px;background:#F0E9DB;font-size:12px;color:#5C5244">Vous recevez ce message car un compte Yoon Fleet a \xE9t\xE9 cr\xE9\xE9 pour vous par ${esc2(p.orgName)}. ${p.step >= 3 ? "C\u2019est le dernier rappel." : "Nous ne vous \xE9crirons plus d\xE8s votre premi\xE8re connexion."}</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}
function welcomeEmail(p) {
  const base = p.appUrl.replace(/\/$/, "");
  const name = p.contactName?.trim() || null;
  const hello = name ? `Bonjour ${name},` : "Bonjour,";
  const links = [
    ["Ajoutez votre premier v\xE9hicule", `${base}/vehicules`, "1 minute : la marque, le mod\xE8le, l\u2019immatriculation et le prix par jour."],
    ["Enregistrez une r\xE9servation", `${base}/reservations`, "le planning se remplit et bloque les doubles r\xE9servations."],
    ["Invitez un coll\xE8gue", `${base}/equipe`, "chacun garde son propre acc\xE8s, avec les bons droits."]
  ];
  const days = `${p.daysLeft} jour${p.daysLeft > 1 ? "s" : ""}`;
  const subject = `${name ? `${name}, on` : "On"} configure votre espace ${p.orgName} ensemble ?`;
  const text = [
    hello,
    "",
    `Bienvenue sur Yoon Fleet. Votre essai gratuit a commenc\xE9 : il vous reste ${days} pour tout essayer, sans engagement.`,
    "",
    "Le plus long, c\u2019est la premi\xE8re saisie. Nous pouvons la faire avec vous :",
    "- Envoyez-nous la liste de vos v\xE9hicules (une photo de votre cahier, un fichier Excel ou un simple message) en r\xE9pondant \xE0 cet e-mail : nous vous renvoyons un fichier pr\xEAt \xE0 importer en un clic.",
    "- Vous pr\xE9f\xE9rez qu\u2019on vous guide ? R\xE9pondez \xAB Appelez-moi \xBB : un conseiller vous appelle pour 15 minutes, au num\xE9ro indiqu\xE9 \xE0 l\u2019inscription.",
    "",
    "Ou commencez seule ou seul, en trois \xE9tapes :",
    ...links.map(([t, u, d], i) => `${i + 1}. ${t} : ${d} ${u}`),
    "",
    `Votre entreprise utilise peut-\xEAtre d\xE9j\xE0 Yoon Fleet ? Si un coll\xE8gue vous a d\xE9j\xE0 ouvert un acc\xE8s, inutile de tout ressaisir : retrouvez cet espace avec \xAB Mot de passe oubli\xE9 \xBB : ${base}/?oubli=1`,
    "",
    "\xC0 tr\xE8s vite,",
    "L\u2019\xE9quipe Yoon Fleet"
  ].join("\n");
  const html = `<!doctype html><html lang="fr"><body style="margin:0;background:#F0E9DB;font-family:Arial,Helvetica,sans-serif;color:#1F1A14">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#FBF8F1;border-radius:14px;overflow:hidden">
<tr><td style="padding:24px 28px;background:#1F1A14;border-bottom:4px dashed #F7C21B">
<div style="font-size:22px;font-weight:bold;color:#F0E9DB">yoon <span style="color:#F7C21B">fleet</span></div>
<div style="font-size:13px;color:#D9CDB7;margin-top:4px">${esc2(p.orgName)} \xB7 essai gratuit, ${esc2(days)} restants</div></td></tr>
<tr><td style="padding:28px 28px 8px">
<p style="margin:0 0 12px;font-size:16px">${esc2(hello)}</p>
<p style="margin:0 0 12px;font-size:15px;line-height:1.55">Bienvenue sur Yoon Fleet. Votre essai gratuit a commenc\xE9 : il vous reste <strong>${esc2(days)}</strong> pour tout essayer, sans engagement.</p>
</td></tr>
<tr><td style="padding:8px 28px"><div style="background:#FFF6D6;border:1px solid #B58A00;border-radius:12px;padding:16px 18px">
<div style="font-size:15px;font-weight:bold;margin-bottom:8px">Le plus long, c\u2019est la premi\xE8re saisie. Nous pouvons la faire avec vous.</div>
<div style="font-size:14px;line-height:1.55;margin-bottom:8px"><strong>Envoyez-nous la liste de vos v\xE9hicules</strong> (une photo de votre cahier, un fichier Excel ou un simple message) en r\xE9pondant \xE0 cet e-mail : nous vous renvoyons un fichier pr\xEAt \xE0 importer en un clic.</div>
<div style="font-size:14px;line-height:1.55">Vous pr\xE9f\xE9rez qu\u2019on vous guide ? R\xE9pondez <strong>\xAB Appelez-moi \xBB</strong> : un conseiller vous appelle pour 15 minutes, au num\xE9ro indiqu\xE9 \xE0 l\u2019inscription.</div>
</div></td></tr>
<tr><td style="padding:20px 28px 4px"><div style="font-size:13px;font-weight:bold;letter-spacing:.04em;text-transform:uppercase;color:#7A5600">Ou commencez en trois \xE9tapes</div></td></tr>
${links.map(([t, u, d], i) => `<tr><td style="padding:6px 28px"><a href="${esc2(u)}" style="display:block;text-decoration:none;color:#1F1A14;border-left:4px solid #F7C21B;padding:4px 0 4px 12px;font-size:14px;line-height:1.5"><strong>${i + 1}. ${esc2(t)}</strong> : ${esc2(d)}</a></td></tr>`).join("\n")}
<tr><td style="padding:20px 28px 8px"><a href="${esc2(links[0][1])}" style="display:inline-block;background:#F7C21B;color:#1F1A14;text-decoration:none;padding:14px 24px;border-radius:10px;font-weight:bold;font-size:16px">Ajouter mon premier v\xE9hicule</a></td></tr>
<tr><td style="padding:16px 28px 8px;font-size:13px;line-height:1.5;color:#5C5244">Votre entreprise utilise peut-\xEAtre d\xE9j\xE0 Yoon Fleet ? Si un coll\xE8gue vous a d\xE9j\xE0 ouvert un acc\xE8s, inutile de tout ressaisir : <a href="${esc2(base)}/?oubli=1" style="color:#7A5600;font-weight:bold">retrouvez cet espace avec \xAB Mot de passe oubli\xE9 \xBB</a>.</td></tr>
<tr><td style="padding:12px 28px 24px;font-size:14px;line-height:1.5">\xC0 tr\xE8s vite,<br>L\u2019\xE9quipe Yoon Fleet</td></tr>
<tr><td style="padding:14px 28px;background:#F0E9DB;font-size:12px;color:#5C5244">Vous recevez ce message car vous venez de cr\xE9er l\u2019espace ${esc2(p.orgName)} sur Yoon Fleet. Identifiant : ${esc2(p.email)}.</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}
function bookingLinkEmail(p) {
  const base = p.appUrl.replace(/\/$/, "");
  const name = p.firstName?.trim() || null;
  const hello = name ? `Bonjour ${name},` : "Bonjour,";
  const link = `${base}/r/${p.slug}`;
  const shown = link.replace(/^https?:\/\/(www\.)?/, "");
  const requests = `${base}/demandes`;
  const wa = p.whatsapp?.replace(/\D/g, "") || null;
  const waShown = wa ? `+${wa.slice(0, 3)} ${wa.slice(3, 5)} ${wa.slice(5, 8)} ${wa.slice(8, 10)} ${wa.slice(10)}`.trim() : null;
  const subject = `${name ? `${name}, vos` : "Vos"} clients peuvent maintenant r\xE9server seuls chez ${p.orgName}`;
  const help = waShown ? `Une question ? \xC9crivez-nous sur WhatsApp au ${waShown}, on vous r\xE9pond rapidement.` : "Une question ? R\xE9pondez simplement \xE0 cet e-mail.";
  const text = [
    hello,
    "",
    `Une bonne nouvelle pour ${p.orgName} : vos clients peuvent d\xE9sormais r\xE9server un v\xE9hicule directement en ligne, \xE0 toute heure, sans vous appeler.`,
    "",
    `Votre lien de r\xE9servation est pr\xEAt : ${link}`,
    "",
    "Partagez-le sur WhatsApp, Facebook, Instagram ou dans votre signature e-mail. Le client choisit ses dates et son type de v\xE9hicule. La demande arrive aussit\xF4t dans Yoon Fleet, rubrique \xAB Demandes \xBB, et vous n\u2019avez plus qu\u2019\xE0 l\u2019accepter. Fini les r\xE9servations perdues parce que personne n\u2019a d\xE9croch\xE9.",
    "",
    `Voir mes demandes : ${requests}`,
    "",
    help,
    "",
    "L\u2019\xE9quipe Yoon Fleet"
  ].join("\n");
  const html = `<!doctype html><html lang="fr"><body style="margin:0;background:#F0E9DB;font-family:Arial,Helvetica,sans-serif;color:#1F1A14">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#FBF8F1;border-radius:14px;overflow:hidden">
<tr><td style="padding:24px 28px;background:#1F1A14;border-bottom:4px dashed #F7C21B">
<div style="font-size:22px;font-weight:bold;color:#F0E9DB">yoon <span style="color:#F7C21B">fleet</span></div>
<div style="font-size:13px;color:#D9CDB7;margin-top:4px">${esc2(p.orgName)} \xB7 nouveaut\xE9</div></td></tr>
<tr><td style="padding:28px 28px 8px">
<p style="margin:0 0 12px;font-size:16px">${esc2(hello)}</p>
<p style="margin:0 0 12px;font-size:15px;line-height:1.55">Une bonne nouvelle pour ${esc2(p.orgName)} : vos clients peuvent d\xE9sormais <strong>r\xE9server un v\xE9hicule directement en ligne</strong>, \xE0 toute heure, sans vous appeler.</p>
</td></tr>
<tr><td style="padding:4px 28px 8px"><a href="${esc2(link)}"><img src="${esc2(base)}/email/reservation-en-ligne.jpg" width="544" alt="Vos clients r\xE9servent seuls, m\xEAme \xE0 minuit : la demande arrive directement dans Yoon Fleet" style="display:block;width:100%;max-width:544px;height:auto;border-radius:10px;border:1px solid #D9CDB7"></a></td></tr>
<tr><td style="padding:12px 28px 8px"><div style="background:#FFF6D6;border:1px solid #B58A00;border-radius:12px;padding:16px 18px">
<div style="font-size:13px;font-weight:bold;letter-spacing:.04em;text-transform:uppercase;color:#7A5600;margin-bottom:6px">Votre lien de r\xE9servation est pr\xEAt</div>
<a href="${esc2(link)}" style="font-size:17px;font-weight:bold;color:#1F1A14;word-break:break-all">${esc2(shown)}</a></div></td></tr>
<tr><td style="padding:12px 28px 8px;font-size:15px;line-height:1.55">Partagez-le sur WhatsApp, Facebook, Instagram ou dans votre signature e-mail. Le client choisit ses dates et son type de v\xE9hicule. La demande arrive aussit\xF4t dans Yoon Fleet, rubrique \xAB Demandes \xBB, et vous n\u2019avez plus qu\u2019\xE0 l\u2019accepter. Fini les r\xE9servations perdues parce que personne n\u2019a d\xE9croch\xE9.</td></tr>
<tr><td style="padding:16px 28px 8px"><a href="${esc2(requests)}" style="display:inline-block;background:#F7C21B;color:#1F1A14;text-decoration:none;padding:14px 24px;border-radius:10px;font-weight:bold;font-size:16px">Voir mes demandes</a></td></tr>
<tr><td style="padding:16px 28px 24px;font-size:14px;line-height:1.5">${wa ? `Une question ? <a href="https://wa.me/${wa}" style="color:#7A5600;font-weight:bold">\xC9crivez-nous sur WhatsApp au ${esc2(waShown)}</a>, on vous r\xE9pond rapidement.` : "Une question ? R\xE9pondez simplement \xE0 cet e-mail."}<br><br>L\u2019\xE9quipe Yoon Fleet</td></tr>
<tr><td style="padding:14px 28px;background:#F0E9DB;font-size:12px;color:#5C5244">Vous recevez ce message en tant qu\u2019utilisatrice ou utilisateur de l\u2019espace ${esc2(p.orgName)} sur Yoon Fleet.</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}

// supabase/functions/daily-digest/source.ts
var camel = (s) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
var toApp = (rows) => (rows ?? []).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [camel(k), v])));
var json = (body, status = 200) => new Response(JSON.stringify(body, null, 2), { status, headers: { "Content-Type": "application/json" } });
Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST attendu" }, 405);
  const sb = createClient(Deno.env.get("SUPABASE_URL"), Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  const { data: ok } = await sb.rpc("daily_digest_secret_ok", { p: req.headers.get("x-cron-secret") ?? "" });
  if (ok !== true) return json({ error: "Non autoris\xE9" }, 401);
  const body = await req.json().catch(() => ({}));
  const apiKey = Deno.env.get("RESEND_API_KEY");
  const dryRun = body.dryRun === true || !apiKey;
  const from = Deno.env.get("ALERTS_FROM") ?? "Yoon Fleet <onboarding@resend.dev>";
  const appUrl = Deno.env.get("APP_URL") ?? "https://www.yoonfleet.com";
  const now = /* @__PURE__ */ new Date();
  let q = sb.from("organizations").select("id, name, country, created_at, trial_ends_at, contact_name, booking_slug, booking_enabled");
  if (body.orgId) q = q.eq("id", body.orgId);
  const { data: orgs, error } = await q;
  if (error) return json({ error: error.message }, 500);
  const report = [];
  if (body.only === "booking-link") {
    if (!body.userEmail) return json({ error: "userEmail requis" }, 400);
    const { data: ms } = await sb.from("memberships").select("org_id, email, first_name").ilike("email", body.userEmail);
    for (const m of ms ?? []) {
      const org = (orgs ?? []).find((o) => o.id === m.org_id);
      if (!org) continue;
      if (!org.booking_enabled || !org.booking_slug) {
        report.push({ org: org.name, to: m.email, skipped: "r\xE9servation en ligne inactive" });
        continue;
      }
      const mail = bookingLinkEmail({ orgName: org.name, email: m.email, firstName: m.first_name, slug: org.booking_slug, appUrl, whatsapp: Deno.env.get("SUPPORT_WHATSAPP") ?? "221775363145" });
      if (dryRun) {
        report.push({ org: org.name, to: m.email, subject: mail.subject, simulated: true });
        continue;
      }
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to: [m.email], cc: body.cc ? [body.cc] : void 0, reply_to: Deno.env.get("SUPPORT_EMAIL") ?? "contact@yoonfleet.com", subject: mail.subject, html: mail.html, text: mail.text })
      });
      const out = await res.json().catch(() => ({}));
      report.push(res.ok ? { org: org.name, to: m.email, cc: body.cc, subject: mail.subject, sent: true, id: out.id } : { org: org.name, to: m.email, error: out.message ?? `HTTP ${res.status}` });
    }
    return json({ dryRun, at: now.toISOString(), results: report });
  }
  for (const org of body.only === "nudges" ? [] : orgs ?? []) {
    const { data: members } = await sb.from("memberships").select("user_id, email, role, daily_digest").eq("org_id", org.id);
    const recipients = (members ?? []).filter((m) => m.email && (m.daily_digest ?? defaultDailyDigest(m.role)));
    if (recipients.length === 0) continue;
    const since = new Date(now.getTime() - 180 * 864e5).toISOString();
    const [vehicles, clients, reservations, payments, maintenances, requests, plans, invoices, fuelExpenses, fuelCards] = await Promise.all([
      sb.from("vehicles").select("*").eq("org_id", org.id),
      sb.from("clients").select("*").eq("org_id", org.id),
      sb.from("reservations").select("*").eq("org_id", org.id).or(`status.in.(reservee,en_cours),and(status.eq.terminee,end.gte.${since})`),
      sb.from("payments").select("*").eq("org_id", org.id),
      sb.from("maintenances").select("*").eq("org_id", org.id).gte("start", new Date(now.getTime() - 2 * 864e5).toISOString()),
      sb.from("booking_requests").select("id, status, name, category, start, end, created_at").eq("org_id", org.id).eq("status", "nouvelle"),
      sb.from("maintenance_plans").select("*").eq("org_id", org.id).eq("active", true),
      sb.from("invoices").select("reservation_id, total_ttc").eq("org_id", org.id),
      // Carburant : un an de pleins suffit pour la consommation habituelle de chaque véhicule.
      sb.from("expenses").select("id, vehicle_id, date, kind, amount, mileage, liters, full_tank, fuel_card_id").eq("org_id", org.id).eq("kind", "carburant").gte("date", new Date(now.getTime() - 400 * 864e5).toISOString().slice(0, 10)),
      sb.from("fuel_cards").select("*").eq("org_id", org.id).eq("active", true)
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
        fuel
      },
      now,
      offset
    );
    const day2 = new Date(localDay(now, offset).start + offset * 6e4).toISOString().slice(0, 10);
    const dateLabel = day2.split("-").reverse().join("/");
    for (const m of recipients) {
      const mail = digestEmail(org.name, alertsFor(all, m.role), appUrl, dateLabel);
      if (!mail) {
        report.push({ org: org.name, to: m.email, skipped: "rien \xE0 signaler" });
        continue;
      }
      if (dryRun) {
        report.push({ org: org.name, to: m.email, subject: mail.subject, simulated: true });
        continue;
      }
      const { data: claimed } = await sb.from("digest_log").upsert({ org_id: org.id, user_id: m.user_id, sent_on: day2, alerts: alertsFor(all, m.role).length }, { onConflict: "org_id,user_id,sent_on", ignoreDuplicates: true }).select("user_id");
      if (!claimed?.length) {
        report.push({ org: org.name, to: m.email, skipped: "d\xE9j\xE0 envoy\xE9 aujourd\u2019hui" });
        continue;
      }
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to: [m.email], subject: mail.subject, html: mail.html, text: mail.text })
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) {
        await sb.from("digest_log").delete().match({ org_id: org.id, user_id: m.user_id, sent_on: day2 });
        report.push({ org: org.name, to: m.email, error: out.message ?? `HTTP ${res.status}` });
        continue;
      }
      await sb.from("digest_log").update({ provider_id: out.id ?? null }).match({ org_id: org.id, user_id: m.user_id, sent_on: day2 });
      report.push({ org: org.name, to: m.email, subject: mail.subject, sent: true });
    }
  }
  async function send(org, m, step, mail) {
    const kind = step === 0 ? { welcome: true } : { nudge: step };
    if (dryRun) return { org: org.name, to: m.email, ...kind, subject: mail.subject, simulated: true };
    const { data: claimed } = await sb.from("nudge_log").upsert({ org_id: org.id, user_id: m.user_id, step }, { onConflict: "user_id,step", ignoreDuplicates: true }).select("user_id");
    if (!claimed?.length) return { org: org.name, to: m.email, ...kind, skipped: "d\xE9j\xE0 envoy\xE9" };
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
  for (const org of body.only === "digest" ? [] : orgs ?? []) {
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
  return json({ dryRun, at: now.toISOString(), results: report });
});
