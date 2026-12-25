// supabase/functions/billing/source.ts
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

// src/domain/pricing.ts
var PLAN_INFO = {
  essentiel: {
    label: "Essentiel",
    perVehicleYear: 24e3,
    minVehicles: 5,
    users: "3 utilisateurs",
    summary: "Flotte, clients, r\xE9servations, contrats, planning, paiements"
  },
  pro: {
    label: "Pro",
    perVehicleYear: 36e3,
    minVehicles: 10,
    users: "Utilisateurs illimit\xE9s",
    summary: "Essentiel + maintenance, frais au retour"
  },
  entreprise: {
    label: "Entreprise",
    perVehicleYear: 48e3,
    minVehicles: 30,
    users: "Utilisateurs illimit\xE9s",
    summary: "Pro + support prioritaire"
  }
};
var MONTHLY_SURCHARGE = 0.2;
var VOLUME_THRESHOLD = 100;
var VOLUME_DISCOUNT = 0.2;
var QUOTE_LIMIT = 100;
function priceFor(plan, vehicles, billing = "annuel") {
  const info = PLAN_INFO[plan];
  const n = Math.max(0, Math.floor(vehicles));
  const billedVehicles = Math.max(n, info.minVehicles);
  const full = Math.min(billedVehicles, VOLUME_THRESHOLD);
  const extra = Math.max(0, billedVehicles - VOLUME_THRESHOLD);
  const yearly = Math.round(full * info.perVehicleYear + extra * info.perVehicleYear * (1 - VOLUME_DISCOUNT));
  const perMonth = billing === "mensuel" ? Math.round(yearly * (1 + MONTHLY_SURCHARGE) / 12) : Math.round(yearly / 12);
  return { plan, vehicles: n, billedVehicles, yearly, perMonth, billing, onQuote: billedVehicles > QUOTE_LIMIT };
}

// src/domain/saas.ts
var SAAS_VAT_RATE = 18;
var MIN_PAYMENT = 200;
var VTC_MODULE = { label: "Module Chauffeurs VTC", monthlyHt: 25e3, yearlyHt: 25e3 * 12 };
function vtcQuote(billing, vtcUntil, now, vatRate = 0) {
  const baseHt = billing === "annuel" ? VTC_MODULE.yearlyHt : VTC_MODULE.monthlyHt;
  const start = vtcUntil && Date.parse(vtcUntil) > now.getTime() ? new Date(vtcUntil).toISOString() : now.toISOString();
  const vat = Math.round(baseHt * vatRate / 100);
  return {
    plan: "essentiel",
    billing,
    vehicles: 1,
    baseHt,
    creditHt: 0,
    amountHt: baseHt,
    vatRate,
    vat,
    amountTtc: baseHt + vat,
    periodStart: start,
    periodEnd: addPeriod(start, billing),
    error: null
  };
}
function addPeriod(fromIso, billing) {
  const d = new Date(fromIso);
  const day = d.getUTCDate();
  if (billing === "annuel") d.setUTCFullYear(d.getUTCFullYear() + 1);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  if (d.getUTCDate() !== day) d.setUTCDate(0);
  return d.toISOString();
}
function checkoutQuote(input, current, now, vatRate = 0) {
  const q = priceFor(input.plan, input.vehicles, input.billing);
  const baseHt = input.billing === "annuel" ? q.yearly : q.perMonth;
  let creditHt = 0;
  const last = current.last;
  if (current.paidUntil && last?.periodStart && last.periodEnd && Date.parse(current.paidUntil) > now.getTime()) {
    const span = Date.parse(last.periodEnd) - Date.parse(last.periodStart);
    const left = Math.min(span, Date.parse(current.paidUntil) - now.getTime());
    const paidValue = last.amountHt + last.creditHt;
    if (span > 0 && left > 0) creditHt = Math.round(paidValue * left / span / 100) * 100;
  }
  creditHt = Math.min(creditHt, baseHt);
  const amountHt = baseHt - creditHt;
  const vat = Math.round(amountHt * vatRate / 100);
  const start = now.toISOString();
  let error = null;
  if (q.onQuote) error = "Au-del\xE0 de 100 v\xE9hicules, l\u2019abonnement se fait sur devis : \xE9crivez-nous et un conseiller vous fait une offre.";
  else if (!(input.vehicles >= 1)) error = "Indiquez votre nombre de v\xE9hicules.";
  else if (amountHt + vat < MIN_PAYMENT)
    error = "Votre abonnement en cours couvre d\xE9j\xE0 cette formule. Choisissez plus de v\xE9hicules ou une formule sup\xE9rieure, ou renouvelez \xE0 l\u2019\xE9ch\xE9ance.";
  return {
    plan: input.plan,
    billing: input.billing,
    vehicles: q.billedVehicles,
    baseHt,
    creditHt,
    amountHt,
    vatRate,
    vat,
    amountTtc: amountHt + vat,
    periodStart: start,
    periodEnd: addPeriod(start, input.billing),
    error
  };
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
async function lastPaid(orgId) {
  const { data } = await admin.from("subscription_payments").select("*").eq("org_id", orgId).eq("status", "payee").eq("item", "abonnement").order("paid_at", { ascending: false }).limit(1).maybeSingle();
  return data ? toApp(data) : null;
}
async function checkout(req, body) {
  const who = await caller(req);
  if (who.role !== "admin") throw new HttpError(403, "Seul l\u2019administrateur du compte peut payer l\u2019abonnement.");
  if (!providerReady()) throw new HttpError(503, "Le paiement en ligne n\u2019est pas encore activ\xE9. Envoyez une demande d\u2019activation, nous vous recontactons.");
  const item = body.item === "vtc" ? "vtc" : "abonnement";
  const billing = body.billing === "mensuel" ? "mensuel" : "annuel";
  const { data: org } = await admin.from("organizations").select("id, name, country, currency, plan, paid_until, vtc_until, contract").eq("id", who.orgId).single();
  if (org && org.currency && !["XOF", "XAF"].includes(org.currency)) {
    throw new HttpError(400, "Dans votre pays, l\u2019abonnement se r\xE8gle avec votre conseiller Yoon Fleet. Envoyez une demande d\u2019activation.");
  }
  let plan = body.plan;
  let q;
  if (item === "vtc") {
    plan = org?.plan ?? "essentiel";
    q = vtcQuote(billing, org?.vtc_until ?? null, /* @__PURE__ */ new Date(), VAT_RATE);
  } else {
    if (!PLAN_INFO[plan]) throw new HttpError(400, "Formule inconnue.");
    const vehicles = Math.floor(Number(body.vehicles));
    q = checkoutQuote({ plan, vehicles, billing }, { paidUntil: org?.paid_until ?? null, last: await lastPaid(who.orgId) }, /* @__PURE__ */ new Date(), VAT_RATE);
    if (q.error) throw new HttpError(400, q.error);
  }
  const { data: pay, error } = await admin.from("subscription_payments").insert({
    org_id: who.orgId,
    item,
    plan,
    vehicles: q.vehicles,
    billing,
    base_ht: q.baseHt,
    credit_ht: q.creditHt,
    amount_ht: q.amountHt,
    vat_rate: q.vatRate,
    vat: q.vat,
    amount_ttc: q.amountTtc,
    provider: PROVIDER,
    status: "en_attente",
    created_by: who.email
  }).select("*").single();
  if (error || !pay) throw new HttpError(500, "Impossible de pr\xE9parer le paiement.");
  const label = item === "vtc" ? `Yoon Fleet ${VTC_MODULE.label}, ${billing === "annuel" ? "1 an" : "1 mois"}` : `Yoon Fleet ${PLAN_INFO[plan].label}, ${q.vehicles} v\xE9hicules, ${billing === "annuel" ? "1 an" : "1 mois"}`;
  const back = `${APP_URL}/abonnement/retour?paiement=${pay.id}`;
  try {
    const { ref, url } = PROVIDER === "bictorys" ? await bictorysCreate(pay.id, q.amountTtc, back, { name: org?.contract?.legalName || org?.name || "", email: who.email, phone: org?.contract?.phone ?? "", country: org?.country ?? "SN" }) : await paydunyaCreate(pay.id, q.amountTtc, back, `${label} \u2014 ${org?.name ?? ""}`, label, who.orgId);
    await admin.from("subscription_payments").update({ provider_ref: ref }).eq("id", pay.id);
    return { paymentId: pay.id, url };
  } catch (e) {
    await admin.from("subscription_payments").update({ status: "echouee", raw: { error: String(e) } }).eq("id", pay.id);
    throw new HttpError(502, "Le service de paiement a refus\xE9 la demande. R\xE9essayez dans un instant.");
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
  SN: { cc: '221', nsn: 9 }, CI: { cc: '225', nsn: 10 }, BF: { cc: '226', nsn: 8 },
  ML: { cc: '223', nsn: 8 }, TG: { cc: '228', nsn: 8 }, BJ: { cc: '229', nsn: 10 },
};
// Numéro au format +indicatif, selon le pays de l'entreprise. Jamais l'indicatif d'un autre pays :
// pays sans règle ou numéro incohérent → rien, la page de paiement demandera le numéro.
var e164 = (phone, country) => {
  const raw = phone.trim();
  const d = raw.replace(/\D/g, '');
  if (!d) return undefined;
  if (raw.startsWith('+')) return `+${d}`;
  if (d.startsWith('00')) return `+${d.slice(2)}`;
  const r = PHONE_RULES[country];
  if (!r) return undefined;
  if (d.length === r.nsn) return `+${r.cc}${d}`;
  if (country === 'BJ' && d.length === 8) return `+22901${d}`;
  if (d.startsWith(r.cc) && d.length === r.cc.length + r.nsn) return `+${d}`;
  return undefined;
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
    return json({ error: "Action inconnue" }, 400, origin);
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error(e);
    return json({ error: e instanceof Error ? e.message : "Erreur" }, status, origin);
  }
});
