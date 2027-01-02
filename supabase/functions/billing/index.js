// supabase/functions/billing/source.ts
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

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
var BILLING_LABEL = { annuel: "12 mois", semestriel: "6 mois", pilote: "pilote de 3 mois", mensuel: "1 mois" };
var BILLING_WORDS = { annuel: "douze mois", semestriel: "six mois", pilote: "trois mois", mensuel: "un mois" };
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
    label: offre === "entreprise" ? "Flotte d\u2019entreprise, par v\xE9hicule" : "V\xE9hicule, location comprise",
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
    lines.push({ kind: "metier", metier: m, label: `M\xE9tier ${METIER_PAYE_LABEL[m]}, au forfait`, qty: 1, unitMonthHt: unit, months, totalHt: unit * months, included });
  }
  lines.push({ kind: "mise_en_service", label: "Mise en service (installation et configuration)", qty: 1, unitMonthHt: 0, months, totalHt: OFFER.setupFeeHt });
  const perMonthHt = vehicleMonth + lines.filter((l) => l.kind === "metier").reduce((s, l) => s + l.unitMonthHt, 0);
  const totalHt = lines.reduce((s, l) => s + l.totalHt, 0);
  return { offre, billing, months, vehicles: n, billedVehicles, metiers, lines, perMonthHt, totalHt, onQuote: billedVehicles > OFFER.quoteLimit };
}
var LEGACY_PLAN_LABEL = { essentiel: "Essentiel", pro: "Pro", entreprise: "Entreprise" };

// src/domain/saas.ts
var BILLING_FROM = "Yoon Fleet <sales@yoonfleet.com>";
var SAAS_VAT_RATE = 18;
var MIN_PAYMENT = 200;
function addMonths(fromIso, months) {
  const d = new Date(fromIso);
  const day2 = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day2, last));
  return d.toISOString();
}
function addPeriod(fromIso, billing) {
  return addMonths(fromIso, BILLING_MONTHS[billing]);
}
var planForOffre = (o) => o === "entreprise" ? "entreprise" : "pro";
var vatOf = (ht, rate) => Math.round(ht * rate / 100);
function checkoutQuote(input, current, now, vatRate = 0, opts = {}) {
  const offre = input.offre ?? "metiers";
  const q = offerQuote({ offre, vehicles: input.vehicles, metiers: input.metiers, billing: input.billing, tariff: current.tariff, now });
  const start = current.paidUntil && Date.parse(current.paidUntil) > now.getTime() ? new Date(current.paidUntil).toISOString() : now.toISOString();
  let error = null;
  if (input.billing === "mensuel") error = "Le paiement au mois n\u2019existe plus : choisissez 6 ou 12 mois.";
  else if (!opts.staff && input.billing === "pilote") error = "Le pilote se met en place avec l\u2019\xE9quipe Yoon Fleet.";
  else if (offre === "entreprise" && input.billing === "semestriel") error = "La flotte d\u2019entreprise se souscrit pour 12 mois.";
  else if (offre === "entreprise" && !opts.staff) error = "La flotte d\u2019entreprise se souscrit sur devis : demandez-le, l\u2019\xE9quipe vous envoie le lien de paiement.";
  else if (!(input.vehicles >= 1)) error = "Indiquez votre nombre de v\xE9hicules.";
  else if (q.onQuote) error = "Au-del\xE0 de 100 v\xE9hicules, l\u2019abonnement se fait sur devis : \xE9crivez-nous et un conseiller vous fait une offre.";
  const vat = vatOf(q.totalHt, vatRate);
  return {
    item: "abonnement",
    offre,
    plan: planForOffre(offre),
    billing: input.billing,
    vehicles: q.billedVehicles,
    metiers: q.metiers,
    lines: q.lines,
    perMonthHt: q.perMonthHt,
    baseHt: q.totalHt,
    creditHt: 0,
    amountHt: q.totalHt,
    vatRate,
    vat,
    amountTtc: q.totalHt + vat,
    periodStart: start,
    periodEnd: addPeriod(start, input.billing),
    error
  };
}
function changeQuote(input, current, now, vatRate = 0) {
  const billing = current.billing && current.billing !== "mensuel" ? current.billing : "annuel";
  const offre = current.offre ?? "metiers";
  const end = current.paidUntil ?? now.toISOString();
  const span = Date.parse(end) - Date.parse(addMonths(end, -BILLING_MONTHS[billing]));
  const left = Math.max(0, Date.parse(end) - now.getTime());
  const ratio = span > 0 ? Math.min(1, left / span) : 0;
  const next = offerQuote({ offre, vehicles: input.vehicles, metiers: input.metiers, billing, tariff: current.tariff, now });
  const prev = offerQuote({ offre, vehicles: current.vehicles, metiers: current.metiers, billing, tariff: current.tariff, now });
  const round100 = (x) => Math.round(x / 100) * 100;
  const baseHt = round100(next.totalHt * ratio);
  const creditHt = Math.min(baseHt, round100(prev.totalHt * ratio));
  const amountHt = baseHt - creditHt;
  const lines = next.lines.map((l) => ({ ...l, totalHt: round100(l.totalHt * ratio) }));
  let error = null;
  if (!current.paidUntil || left <= 0) error = "Aucune p\xE9riode pay\xE9e en cours : choisissez une dur\xE9e de 6 ou 12 mois.";
  else if (!current.offre) error = "Votre abonnement actuel suit l\u2019ancienne grille : les changements se font \xE0 son renouvellement.";
  else if (next.onQuote) error = "Au-del\xE0 de 100 v\xE9hicules, l\u2019abonnement se fait sur devis : \xE9crivez-nous.";
  else if (input.vehicles < current.vehicles || current.metiers.some((m) => !input.metiers.includes(m)))
    error = "Une baisse du nombre de v\xE9hicules ou l\u2019arr\xEAt d\u2019un m\xE9tier est pris en compte au renouvellement, sans remboursement.";
  else if (amountHt + vatOf(amountHt, vatRate) < MIN_PAYMENT) error = "Rien \xE0 payer : ajoutez des v\xE9hicules ou un m\xE9tier.";
  const vat = vatOf(amountHt, vatRate);
  return {
    item: "ajout",
    offre,
    plan: planForOffre(offre),
    billing,
    vehicles: next.billedVehicles,
    metiers: next.metiers,
    lines,
    perMonthHt: next.perMonthHt,
    baseHt,
    creditHt,
    amountHt,
    vatRate,
    vat,
    amountTtc: amountHt + vat,
    periodStart: now.toISOString(),
    periodEnd: end,
    error
  };
}
function paymentLabel(p) {
  if (p.item === "vtc") return "Module Chauffeurs VTC (ancienne offre)";
  const what = p.offre === "entreprise" ? "Flotte d\u2019entreprise" : p.offre ? "Yoon Fleet" : `Yoon Fleet, ancienne formule ${LEGACY_PLAN_LABEL[p.plan]}`;
  const mets = (p.metiers ?? []).map((m) => METIER_PAYE_LABEL[m]).join(", ");
  return `${p.item === "ajout" ? "Ajout en cours de p\xE9riode \xB7 " : ""}${what} \xB7 ${p.vehicles} v\xE9hicules${mets ? ` \xB7 ${mets}` : ""} \xB7 ${BILLING_LABEL[p.billing]}`;
}

// src/domain/billingEmails.ts
var esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
var fcfa = (n) => `${new Intl.NumberFormat("fr-FR").format(Math.round(n)).replace(/[\u202f\u00a0]/g, " ")} FCFA`;
var day = (iso) => new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(iso));
function shell(p) {
  return `<!doctype html><html lang="fr"><body style="margin:0;background:#F0E9DB;font-family:Arial,Helvetica,sans-serif;color:#1F1A14">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#FBF8F1;border-radius:14px;overflow:hidden">
<tr><td style="padding:24px 28px;background:#1F1A14;border-bottom:4px dashed #F7C21B">
<div style="font-size:22px;font-weight:bold;color:#F0E9DB">yoon <span style="color:#F7C21B">fleet</span></div>
<div style="font-size:13px;color:#D9CDB7;margin-top:4px">${esc(p.orgName)} \xB7 ${esc(p.tag)}</div></td></tr>
<tr><td style="padding:28px 28px 8px">${p.paragraphs.map((x) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.55">${x}</p>`).join("")}</td></tr>
${p.box ? `<tr><td style="padding:8px 28px"><div style="background:#FFF6D6;border:1px solid #B58A00;border-radius:12px;padding:16px 18px;font-size:14px;line-height:1.6">${p.box.join("<br>")}</div></td></tr>` : ""}
${p.cta ? `<tr><td style="padding:20px 28px 8px"><a href="${esc(p.cta[1])}" style="display:inline-block;background:#F7C21B;color:#1F1A14;text-decoration:none;padding:14px 24px;border-radius:10px;font-weight:bold;font-size:16px">${esc(p.cta[0])}</a></td></tr>` : ""}
<tr><td style="padding:16px 28px 24px;font-size:14px;line-height:1.5">L\u2019\xE9quipe Yoon Fleet</td></tr>
<tr><td style="padding:14px 28px;background:#F0E9DB;font-size:12px;color:#5C5244">${esc(p.footer)}</td></tr>
</table></td></tr></table></body></html>`;
}
function paymentConfirmationEmail(p) {
  const base = p.appUrl.replace(/\/$/, "");
  const pay = p.payment;
  const period = pay.periodStart && pay.periodEnd ? `du ${day(pay.periodStart)} au ${day(pay.periodEnd)}` : "";
  const subject = `Paiement re\xE7u : Yoon Fleet ${pay.item === "ajout" ? "jusqu\u2019au" : "actif jusqu\u2019au"} ${pay.periodEnd ? day(pay.periodEnd) : ""}`.trim();
  const intro = pay.item === "ajout" ? `Merci, votre ajout est pay\xE9. Il est actif tout de suite, jusqu\u2019\xE0 la fin de votre p\xE9riode en cours, ${pay.periodEnd ? `le ${day(pay.periodEnd)}` : ""}.` : `Merci, votre paiement est bien re\xE7u. Votre abonnement de ${BILLING_WORDS[pay.billing]} est actif ${period}.`;
  const box = [
    paymentLabel(pay),
    ...(pay.lines ?? []).filter((l) => l.kind !== "mise_en_service").map((l) => `${l.label} : ${l.included ? "inclus" : fcfa(l.totalHt) + " HT"}`),
    "Mise en service : incluse",
    `Total pay\xE9 : ${fcfa(pay.amountTtc)}${pay.vatRate ? ` TTC (TVA ${pay.vatRate} %)` : ""}`,
    pay.invoiceNumber ? `Facture ${pay.invoiceNumber}` : ""
  ].filter(Boolean);
  const url = `${base}/abonnement/facture/${pay.id}`;
  const text = ["Bonjour,", "", intro, "", ...box.map((l) => `- ${l}`), "", `Votre facture : ${url}`, "", "L\u2019\xE9quipe Yoon Fleet"].join("\n");
  const html = shell({ orgName: p.orgName, tag: "paiement re\xE7u", paragraphs: ["Bonjour,", esc(intro)], box: box.map(esc), cta: ["Voir la facture", url], footer: "Vous recevez ce message car vous administrez ce compte Yoon Fleet." });
  return { subject, text, html };
}

// supabase/functions/billing/source.ts
var env = (k) => Deno.env.get(k) ?? "";
var admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
var PD_KEYS = { master: env("PAYDUNYA_MASTER_KEY"), private: env("PAYDUNYA_PRIVATE_KEY"), token: env("PAYDUNYA_TOKEN") };
var PD_LIVE = env("PAYDUNYA_MODE") === "live";
var PD_BASE = PD_LIVE ? "https://app.paydunya.com/api/v1" : "https://app.paydunya.com/sandbox-api/v1";
var BX = { api: env("BICTORYS_API_KEY"), priv: env("BICTORYS_PRIVATE_KEY"), hook: env("BICTORYS_WEBHOOK_SECRET") };
var BX_BASE = env("BICTORYS_MODE") === "live" ? "https://api.bictorys.com" : "https://api.test.bictorys.com";
var bxReady = () => !!BX.api;
var PROVIDER = env("BILLING_PROVIDER") || (bxReady() ? "bictorys" : "paydunya");
var providerReady = () => PROVIDER === "bictorys" ? bxReady() : pdReady();
var APP_URL = (env("APP_URL") || "https://www.yoonfleet.com").replace(/\/$/, "");
var VAT_RATE = Number(env("SAAS_VAT_RATE") || SAAS_VAT_RATE);
var ALLOWED_ORIGINS = [APP_URL, "https://www.yoonfleet.com", "https://yoonfleet.com", "https://yoonfleet.vercel.app", "http://localhost:5173", "http://localhost:4173"];
var cors = (origin) => ({
  "Access-Control-Allow-Origin": origin && ALLOWED_ORIGINS.includes(origin) ? origin : APP_URL,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  Vary: "Origin"
});
var json = (body, status, origin) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...cors(origin) } });
var pdHeaders = () => ({
  "Content-Type": "application/json",
  "PAYDUNYA-MASTER-KEY": PD_KEYS.master,
  "PAYDUNYA-PRIVATE-KEY": PD_KEYS.private,
  "PAYDUNYA-TOKEN": PD_KEYS.token
});
var pdReady = () => !!(PD_KEYS.master && PD_KEYS.private && PD_KEYS.token);
async function caller(req) {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data, error } = await admin.auth.getUser(jwt);
  if (error || !data.user) throw new HttpError(401, "Session expir\xE9e, reconnectez-vous.");
  const { data: m } = await admin.from("memberships").select("org_id, role").eq("user_id", data.user.id).limit(1).maybeSingle();
  if (!m) throw new HttpError(403, "Aucune entreprise rattach\xE9e \xE0 ce compte.");
  return { userId: data.user.id, email: data.user.email ?? "", orgId: m.org_id, role: m.role };
}
var HttpError = class extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
};
var toApp = (r) => ({
  id: r.id,
  plan: r.plan,
  vehicles: r.vehicles,
  billing: r.billing,
  item: r.item,
  offre: r.offre ?? null,
  metiers: r.metiers ?? [],
  lines: r.lines ?? null,
  baseHt: r.base_ht,
  creditHt: r.credit_ht,
  amountHt: r.amount_ht,
  vatRate: Number(r.vat_rate),
  vat: r.vat,
  amountTtc: r.amount_ttc,
  provider: r.provider,
  status: r.status,
  periodStart: r.period_start ?? null,
  periodEnd: r.period_end ?? null,
  invoiceNumber: r.invoice_number ?? null,
  paidAt: r.paid_at ?? null,
  createdBy: r.created_by ?? null,
  createdAt: r.created_at
});
var publicRow = (r) => {
  const { provider_ref: _ref, raw: _raw, org_id: _org, ...rest } = r;
  return rest;
};
var asMetiers = (v) => Array.isArray(v) ? METIERS_PAYES.filter((m) => v.includes(m)) : [];
var asBilling = (v, staff) => v === "annuel" || v === "semestriel" ? v : staff && v === "pilote" ? "pilote" : null;
async function tariffOf(orgId) {
  const { data } = await admin.from("org_tarifs").select("tarif").eq("org_id", orgId).maybeSingle();
  return data?.tarif ?? null;
}
async function quoteFor(org, body, staff) {
  const billing = asBilling(body.billing, staff);
  const vehicles = Math.floor(Number(body.vehicles));
  const metiers = asMetiers(body.metiers);
  const offre = body.offre === "entreprise" ? "entreprise" : "metiers";
  const tariff = await tariffOf(org.id);
  const now = /* @__PURE__ */ new Date();
  if (body.kind === "ajout") {
    return changeQuote({ vehicles, metiers }, {
      paidUntil: org.paid_until,
      billing: org.billing_cycle,
      offre: org.offre,
      vehicles: org.vehicle_quota,
      metiers: asMetiers(org.metiers_payes),
      tariff
    }, now, VAT_RATE);
  }
  if (!billing) throw new HttpError(400, "Choisissez une dur\xE9e de 6 ou 12 mois.");
  const q = checkoutQuote({ offre, vehicles, metiers, billing }, { paidUntil: org.paid_until, tariff }, now, VAT_RATE, { staff });
  if (staff && body.deductPilot === true && offre === "entreprise" && billing === "annuel") {
    const { data: pilots } = await admin.from("subscription_payments").select("amount_ht, paid_at").eq("org_id", org.id).eq("status", "payee").eq("billing", "pilote").order("paid_at", { ascending: false }).limit(1);
    const pilot = pilots?.[0];
    if (pilot) {
      const { count } = await admin.from("subscription_payments").select("id", { count: "exact", head: true }).eq("org_id", org.id).eq("status", "payee").eq("offre", "entreprise").eq("billing", "annuel").gt("paid_at", pilot.paid_at);
      if (!count) {
        const creditHt = Math.min(q.baseHt, pilot.amount_ht);
        const amountHt = q.baseHt - creditHt;
        const vat = Math.round(amountHt * q.vatRate / 100);
        return { ...q, creditHt, amountHt, vat, amountTtc: amountHt + vat };
      }
    }
  }
  return q;
}
async function createPayment(org, q, createdBy, payerEmail) {
  const { data: pay, error } = await admin.from("subscription_payments").insert({
    org_id: org.id,
    item: q.item,
    plan: q.plan,
    offre: q.offre,
    metiers: q.metiers,
    lines: q.lines,
    vehicles: q.vehicles,
    billing: q.billing,
    base_ht: q.baseHt,
    credit_ht: q.creditHt,
    amount_ht: q.amountHt,
    vat_rate: q.vatRate,
    vat: q.vat,
    amount_ttc: q.amountTtc,
    provider: PROVIDER,
    status: "en_attente",
    created_by: createdBy
  }).select("*").single();
  if (error || !pay) throw new HttpError(500, "Impossible de pr\xE9parer le paiement.");
  const what = q.offre === "entreprise" ? "Flotte d\u2019entreprise" : "Yoon Fleet";
  const label = q.item === "ajout" ? `${what}, ajout jusqu\u2019au ${q.periodEnd.slice(0, 10)}, ${q.vehicles} v\xE9hicules` : `${what}, ${q.vehicles} v\xE9hicules, ${BILLING_LABEL[q.billing]}`;
  const back = `${APP_URL}/abonnement/retour?paiement=${pay.id}`;
  try {
    const { ref, url } = PROVIDER === "bictorys" ? await bictorysCreate(pay.id, q.amountTtc, back, { name: org.contract?.legalName || org.name || "", email: payerEmail, phone: org.contract?.phone ?? "", country: org.country ?? "SN" }) : await paydunyaCreate(pay.id, q.amountTtc, back, `${label} \u2014 ${org.name ?? ""}`, label, org.id);
    await admin.from("subscription_payments").update({ provider_ref: ref }).eq("id", pay.id);
    return { paymentId: pay.id, url };
  } catch (e) {
    await admin.from("subscription_payments").update({ status: "echouee", raw: { error: String(e) } }).eq("id", pay.id);
    throw new HttpError(502, "Le service de paiement a refus\xE9 la demande. R\xE9essayez dans un instant.");
  }
}
var ORG_COLS = "id, name, country, currency, plan, paid_until, billing_cycle, offre, metiers_payes, vehicle_quota, contract";
async function checkout(req, body) {
  const who = await caller(req);
  if (who.role !== "admin") throw new HttpError(403, "Seul l\u2019administrateur du compte peut payer l\u2019abonnement.");
  if (!providerReady()) throw new HttpError(503, "Le paiement en ligne n\u2019est pas encore activ\xE9. Envoyez une demande d\u2019activation, nous vous recontactons.");
  if (body.item === "vtc") throw new HttpError(400, "Le module VTC est maintenant un m\xE9tier de l\u2019abonnement : ajoutez-le depuis la page Abonnement.");
  const { data: org } = await admin.from("organizations").select(ORG_COLS).eq("id", who.orgId).single();
  if (!org) throw new HttpError(404, "Entreprise introuvable.");
  if (org.currency && !["XOF", "XAF"].includes(org.currency)) {
    throw new HttpError(400, "Dans votre pays, l\u2019abonnement se r\xE8gle avec votre conseiller Yoon Fleet. Envoyez une demande d\u2019activation.");
  }
  const q = await quoteFor(org, body, false);
  if (q.error) throw new HttpError(400, q.error);
  return createPayment(org, q, who.email, who.email);
}
async function staffLink(req, body) {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: u } = await admin.auth.getUser(jwt);
  if (!u.user) throw new HttpError(401, "Session expir\xE9e, reconnectez-vous.");
  const { data: staff } = await admin.from("platform_staff").select("user_id").eq("user_id", u.user.id).maybeSingle();
  if (!staff) throw new HttpError(403, "R\xE9serv\xE9 \xE0 l\u2019\xE9quipe Yoon Fleet.");
  if (!providerReady()) throw new HttpError(503, "Le paiement en ligne n\u2019est pas configur\xE9.");
  const { data: org } = await admin.from("organizations").select(ORG_COLS).eq("id", String(body.orgId ?? "")).maybeSingle();
  if (!org) throw new HttpError(404, "Entreprise introuvable.");
  if (org.currency && !["XOF", "XAF"].includes(org.currency)) throw new HttpError(400, "Paiement en ligne en FCFA seulement : activez le compte \xE0 r\xE9ception du paiement.");
  const q = await quoteFor(org, { ...body, kind: "periode" }, true);
  if (q.error) throw new HttpError(400, q.error);
  const { data: adminMember } = await admin.from("memberships").select("email").eq("org_id", org.id).eq("role", "admin").limit(1).maybeSingle();
  const out = await createPayment(org, q, u.user.email ?? "equipe", adminMember?.email ?? "");
  await admin.from("platform_journal").insert({ by_email: u.user.email, org_id: org.id, action: "lien_paiement", details: { paymentId: out.paymentId, offre: q.offre, vehicules: q.vehicles, metiers: q.metiers, duree: q.billing, ttc: q.amountTtc } });
  return { ...out, amountTtc: q.amountTtc, amountHt: q.amountHt };
}
async function sendConfirmation(p) {
  const key = env("RESEND_API_KEY");
  if (!key) return;
  try {
    const [{ data: org }, { data: admins }] = await Promise.all([
      admin.from("organizations").select("name").eq("id", p.org_id).single(),
      admin.from("memberships").select("email").eq("org_id", p.org_id).eq("role", "admin")
    ]);
    const to = (admins ?? []).map((m) => m.email).filter(Boolean);
    if (!to.length) return;
    const mail = paymentConfirmationEmail({ orgName: org?.name ?? "", payment: toApp(p), appUrl: APP_URL });
    await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: env("BILLING_FROM") || BILLING_FROM, to, reply_to: "sales@yoonfleet.com", subject: mail.subject, html: mail.html, text: mail.text })
    });
  } catch (e) {
    console.error("confirmation non envoy\xE9e", e);
  }
}
async function paydunyaCreate(payId, amount, back, description, label, orgId) {
  const res = await fetch(`${PD_BASE}/checkout-invoice/create`, {
    method: "POST",
    headers: pdHeaders(),
    body: JSON.stringify({
      invoice: { total_amount: amount, description: description.slice(0, 200), items: { item_0: { name: label, quantity: 1, unit_price: String(amount), total_price: String(amount) } } },
      store: { name: "Yoon Fleet", website_url: APP_URL },
      custom_data: { payment_id: payId, org_id: orgId },
      actions: { return_url: back, cancel_url: `${back}&annule=1`, callback_url: `${env("SUPABASE_URL")}/functions/v1/billing?ipn=1` }
    })
  });
  const pd = await res.json().catch(() => ({}));
  if (pd.response_code !== "00" || !pd.token || !pd.response_text?.startsWith("http")) throw new Error(`PayDunya ${JSON.stringify(pd).slice(0, 300)}`);
  return { ref: pd.token, url: pd.response_text };
}
async function paydunyaCheck(token) {
  const res = await fetch(`${PD_BASE}/checkout-invoice/confirm/${encodeURIComponent(token)}`, { headers: pdHeaders() });
  const pd = await res.json().catch(() => ({}));
  const st = String(pd.status ?? "").toLowerCase();
  const amount = Number(pd.invoice?.total_amount);
  return {
    state: st === "completed" ? "completed" : st === "cancelled" ? "cancelled" : st === "failed" ? "failed" : "pending",
    amount: Number.isFinite(amount) ? amount : null,
    reference: pd.custom_data?.payment_id ?? null,
    raw: pd
  };
}
var BX_COUNTRIES = ["SN", "CI", "BF", "ML", "TG", "BJ"];
var PHONE_RULES = {
  // Longueur du numéro national après l'indicatif (plans publiés à l'UIT). Côte d'Ivoire et Bénin : le 0 initial se garde.
  SN: { cc: "221", nsn: 9 },
  CI: { cc: "225", nsn: 10 },
  BF: { cc: "226", nsn: 8 },
  ML: { cc: "223", nsn: 8 },
  TG: { cc: "228", nsn: 8 },
  BJ: { cc: "229", nsn: 10 }
};
var e164 = (phone, country) => {
  const raw = phone.trim();
  const d = raw.replace(/\D/g, "");
  if (!d) return void 0;
  if (raw.startsWith("+")) return `+${d}`;
  if (d.startsWith("00")) return `+${d.slice(2)}`;
  const r = PHONE_RULES[country];
  if (!r) return void 0;
  if (d.length === r.nsn) return `+${r.cc}${d}`;
  if (country === "BJ" && d.length === 8) return `+22901${d}`;
  if (d.startsWith(r.cc) && d.length === r.cc.length + r.nsn) return `+${d}`;
  return void 0;
};
async function bictorysCreate(payId, amount, back, c) {
  const country = BX_COUNTRIES.includes(c.country) ? c.country : "SN";
  const res = await fetch(`${BX_BASE}/pay/v1/charges`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Api-Key": BX.api },
    body: JSON.stringify({
      amount,
      currency: "XOF",
      country,
      paymentReference: payId,
      successRedirectUrl: back,
      ErrorRedirectUrl: `${back}&annule=1`,
      customerObject: { name: c.name.slice(0, 120) || "Client Yoon Fleet", email: c.email || void 0, phone: e164(c.phone, c.country), country }
    })
  });
  const j = await res.json().catch(() => ({}));
  const url = j.link || j.redirectUrl;
  const ref = j.chargeId || j.transactionId;
  if (!res.ok || !ref || !url?.startsWith("http")) throw new Error(`Bictorys ${res.status} ${JSON.stringify(j).slice(0, 300)}`);
  return { ref, url };
}
function bictorysState(raw) {
  const st = String(raw ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (["succeeded", "success", "successful", "authorized", "completed", "paid", "reussi", "succes"].includes(st)) return "completed";
  if (["cancelled", "canceled", "expired", "expire"].includes(st)) return "cancelled";
  if (["failed", "reversed", "echoue", "error"].includes(st)) return "failed";
  return "pending";
}
async function bictorysCheck(transactionId) {
  const url = `${BX_BASE}/pay/v1/transactions/${encodeURIComponent(transactionId)}/status`;
  let res = await fetch(url, { headers: { "X-Api-Key": BX.api } });
  if ((res.status === 401 || res.status === 403) && BX.priv) res = await fetch(url, { headers: { "X-API-Key": BX.priv } });
  const j = await res.json().catch(() => ({}));
  const amount = Number(j.amount);
  return {
    state: bictorysState(j.status),
    // La réponse courte du statut peut omettre le montant : on ne le contrôle que s'il est donné.
    amount: Number.isFinite(amount) && amount > 0 ? amount : null,
    reference: j.paymentReference ?? null,
    raw: { httpStatus: res.status, ...j }
  };
}
async function bictorysAuthentic(req, raw) {
  if (!BX.hook) return false;
  const sig = req.headers.get("X-Webhook-Signature");
  const ts = req.headers.get("X-Webhook-Timestamp");
  if (sig && ts) {
    const t = Number(ts) > 1e12 ? Number(ts) : Number(ts) * 1e3;
    if (!Number.isFinite(t) || Math.abs(Date.now() - t) > 5 * 60 * 1e3) return false;
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(BX.hook), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${ts}.${raw}`)));
    const hex = [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
    return safeEqual(hex, sig.replace(/^sha256=/, "").toLowerCase());
  }
  return safeEqual(req.headers.get("X-Secret-Key") ?? "", BX.hook);
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
async function settle(payId, hint) {
  const { data: pay } = await admin.from("subscription_payments").select("*").eq("id", payId).maybeSingle();
  if (!pay) throw new HttpError(404, "Paiement introuvable.");
  if (pay.status !== "en_attente" || !pay.provider_ref) return pay;
  let o;
  if (pay.provider === "bictorys") o = await bictorysCheck(pay.provider_ref);
  else if (pay.provider === "paydunya") o = await paydunyaCheck(pay.provider_ref);
  else return pay;
  if (o.state === "pending" && hint && hint.state !== "pending") o = hint;
  if (o.state === "completed") {
    if (o.reference && o.reference !== pay.id) throw new HttpError(409, "Paiement incoh\xE9rent.");
    if (o.amount !== null && o.amount < pay.amount_ttc) {
      await admin.from("subscription_payments").update({ status: "echouee", raw: o.raw }).eq("id", pay.id);
      throw new HttpError(409, "Montant re\xE7u diff\xE9rent du montant attendu. Contactez Yoon Fleet.");
    }
    const { data: done, error } = await admin.rpc("activate_subscription", { p_id: pay.id, p_raw: o.raw });
    if (error) throw new HttpError(500, "Paiement re\xE7u, mais l\u2019activation a \xE9chou\xE9. Contactez Yoon Fleet.");
    if (done && done.offre) await sendConfirmation(done);
    return done;
  }
  if (o.state === "cancelled" || o.state === "failed") {
    const { data } = await admin.from("subscription_payments").update({ status: o.state === "cancelled" ? "annulee" : "echouee", raw: o.raw }).eq("id", pay.id).select("*").single();
    return data ?? pay;
  }
  await admin.from("subscription_payments").update({ raw: o.raw }).eq("id", pay.id);
  return pay;
}
async function confirm(req, body) {
  const who = await caller(req);
  const id = String(body.paymentId ?? "");
  const { data: pay } = await admin.from("subscription_payments").select("org_id").eq("id", id).maybeSingle();
  if (!pay || pay.org_id !== who.orgId) throw new HttpError(404, "Paiement introuvable.");
  return publicRow(await settle(id));
}
async function paydunyaWebhook(text) {
  let token = "";
  try {
    const j = JSON.parse(text);
    token = j?.data?.invoice?.token ?? j?.invoice?.token ?? j?.token ?? "";
  } catch {
    const f = new URLSearchParams(text);
    token = f.get("data[invoice][token]") ?? f.get("invoice_token") ?? f.get("token") ?? "";
  }
  if (!token) return;
  const { data: pay } = await admin.from("subscription_payments").select("id").eq("provider", "paydunya").eq("provider_ref", token).maybeSingle();
  if (pay) await settle(pay.id);
}
async function bictorysWebhook(req, text) {
  if (!await bictorysAuthentic(req, text)) {
    console.log("webhook bictorys non authentifi\xE9", text.slice(0, 500));
    return;
  }
  let j = {};
  try {
    j = JSON.parse(text);
  } catch {
    return;
  }
  console.log("webhook bictorys", text.slice(0, 1500));
  const d = j.data && typeof j.data === "object" ? j.data : j;
  const ids = [d.id, d.chargeId, j.id, j.chargeId].filter((x) => typeof x === "string" && x.length > 0);
  const refs = [d.paymentReference, d.reference, j.paymentReference].filter((x) => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x));
  let payId = null;
  for (const id of ids) {
    const { data } = await admin.from("subscription_payments").select("id").eq("provider", "bictorys").eq("provider_ref", id).maybeSingle();
    if (data) {
      payId = data.id;
      break;
    }
  }
  for (const r of refs) {
    if (payId) break;
    const { data } = await admin.from("subscription_payments").select("id").eq("provider", "bictorys").eq("id", r).maybeSingle();
    if (data) payId = data.id;
  }
  if (!payId) return;
  const event = String(j.event ?? "").toLowerCase();
  const amount = Number(d.amount);
  const state = event.endsWith(".successful") || event.endsWith(".success") ? "completed" : event.endsWith(".failed") ? "failed" : bictorysState(d.status);
  await settle(payId, { state, amount: Number.isFinite(amount) && amount > 0 ? amount : null, reference: refs.includes(payId) ? payId : null, raw: j });
}
Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(origin) });
  if (req.method !== "POST") return json({ error: "M\xE9thode non permise" }, 405, origin);
  try {
    const ipn = new URL(req.url).searchParams.get("ipn");
    if (ipn) {
      const text = await req.text();
      try {
        if (ipn === "bictorys") await bictorysWebhook(req, text);
        else await paydunyaWebhook(text);
      } catch (e) {
        console.error(e);
      }
      return json({ ok: true }, 200, origin);
    }
    const body = await req.json().catch(() => ({}));
    if (body.action === "checkout") return json(await checkout(req, body), 200, origin);
    if (body.action === "confirm") return json(await confirm(req, body), 200, origin);
    if (body.action === "staff_link") return json(await staffLink(req, body), 200, origin);
    return json({ error: "Action inconnue" }, 400, origin);
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error(e);
    return json({ error: e instanceof Error ? e.message : "Erreur" }, status, origin);
  }
});
