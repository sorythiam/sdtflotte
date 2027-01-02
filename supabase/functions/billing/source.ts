// Fonction « billing » : abonnement Yoon Fleet en libre-service.
//   checkout   : calcule le montant (côté serveur, il fait foi), crée le paiement et la page de paiement
//                6 ou 12 mois (période), ou ajout en cours de période au prorata ; jamais un mois
//   staff_link : lien de paiement préparé par l'équipe (console) pour un client : 6 ou 12 mois, devis entreprise, pilote
//   confirm    : revérifie un paiement auprès du prestataire et active l'abonnement s'il est payé
//   webhook  : notification (IPN) de PayDunya, revérifiée de la même façon
// Rien n'est jamais validé sur la seule parole du navigateur ou de la notification :
// c'est l'appel « confirm » de PayDunya, avec nos clés, qui fait foi.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { BILLING_FROM, changeQuote, checkoutQuote, SAAS_VAT_RATE, type CheckoutQuote, type SubscriptionPayment } from '../../../src/domain/saas';
import { BILLING_LABEL, METIERS_PAYES, type Billing, type CustomTariff, type MetierPaye, type Offre } from '../../../src/domain/pricing';
import { paymentConfirmationEmail } from '../../../src/domain/billingEmails';
import type { Plan } from '../../../src/domain/types';

declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (r: Request) => Response | Promise<Response>): void };

const env = (k: string) => Deno.env.get(k) ?? '';
const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
const PD_KEYS = { master: env('PAYDUNYA_MASTER_KEY'), private: env('PAYDUNYA_PRIVATE_KEY'), token: env('PAYDUNYA_TOKEN') };
const PD_LIVE = env('PAYDUNYA_MODE') === 'live';
const PD_BASE = PD_LIVE ? 'https://app.paydunya.com/api/v1' : 'https://app.paydunya.com/sandbox-api/v1';
const BX = { api: env('BICTORYS_API_KEY'), priv: env('BICTORYS_PRIVATE_KEY'), hook: env('BICTORYS_WEBHOOK_SECRET') };
const BX_BASE = env('BICTORYS_MODE') === 'live' ? 'https://api.bictorys.com' : 'https://api.test.bictorys.com';
const bxReady = () => !!BX.api;
/** Prestataire des nouveaux paiements : Bictorys par défaut, PayDunya si seul configuré. */
const PROVIDER = (env('BILLING_PROVIDER') || (bxReady() ? 'bictorys' : 'paydunya')) as 'bictorys' | 'paydunya';
const providerReady = () => (PROVIDER === 'bictorys' ? bxReady() : pdReady());
const APP_URL = (env('APP_URL') || 'https://www.yoonfleet.com').replace(/\/$/, '');
const VAT_RATE = Number(env('SAAS_VAT_RATE') || SAAS_VAT_RATE);
const ALLOWED_ORIGINS = [APP_URL, 'https://www.yoonfleet.com', 'https://yoonfleet.com', 'https://yoonfleet.vercel.app', 'http://localhost:5173', 'http://localhost:4173'];

const cors = (origin: string | null) => ({
  'Access-Control-Allow-Origin': origin && ALLOWED_ORIGINS.includes(origin) ? origin : APP_URL,
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  Vary: 'Origin',
});
const json = (body: unknown, status: number, origin: string | null) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...cors(origin) } });

const pdHeaders = () => ({
  'Content-Type': 'application/json',
  'PAYDUNYA-MASTER-KEY': PD_KEYS.master,
  'PAYDUNYA-PRIVATE-KEY': PD_KEYS.private,
  'PAYDUNYA-TOKEN': PD_KEYS.token,
});
const pdReady = () => !!(PD_KEYS.master && PD_KEYS.private && PD_KEYS.token);

/** Utilisateur connecté et son entreprise ; seul l'administrateur paie. */
async function caller(req: Request): Promise<{ userId: string; email: string; orgId: string; role: string }> {
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data, error } = await admin.auth.getUser(jwt);
  if (error || !data.user) throw new HttpError(401, 'Session expirée, reconnectez-vous.');
  const { data: m } = await admin.from('memberships').select('org_id, role').eq('user_id', data.user.id).limit(1).maybeSingle();
  if (!m) throw new HttpError(403, 'Aucune entreprise rattachée à ce compte.');
  return { userId: data.user.id, email: data.user.email ?? '', orgId: m.org_id as string, role: m.role as string };
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const toApp = (r: Record<string, unknown>): SubscriptionPayment => ({
  id: r.id as string, plan: r.plan as Plan, vehicles: r.vehicles as number, billing: r.billing as Billing,
  item: r.item as SubscriptionPayment['item'], offre: (r.offre as Offre) ?? null, metiers: (r.metiers as MetierPaye[]) ?? [], lines: (r.lines as SubscriptionPayment['lines']) ?? null,
  baseHt: r.base_ht as number, creditHt: r.credit_ht as number, amountHt: r.amount_ht as number, vatRate: Number(r.vat_rate),
  vat: r.vat as number, amountTtc: r.amount_ttc as number, provider: r.provider as string, status: r.status as SubscriptionPayment['status'],
  periodStart: (r.period_start as string) ?? null, periodEnd: (r.period_end as string) ?? null, invoiceNumber: (r.invoice_number as string) ?? null,
  paidAt: (r.paid_at as string) ?? null, createdBy: (r.created_by as string) ?? null, createdAt: r.created_at as string,
});
const publicRow = (r: Record<string, unknown>) => {
  const { provider_ref: _ref, raw: _raw, org_id: _org, ...rest } = r;
  return rest;
};

const asMetiers = (v: unknown): MetierPaye[] => (Array.isArray(v) ? METIERS_PAYES.filter((m) => v.includes(m)) : []);
const asBilling = (v: unknown, staff: boolean): Billing | null =>
  v === 'annuel' || v === 'semestriel' ? v : staff && v === 'pilote' ? 'pilote' : null;

/** Tarif propre au client (posé par l'équipe), lu côté serveur. */
async function tariffOf(orgId: string): Promise<CustomTariff | null> {
  const { data } = await admin.from('org_tarifs').select('tarif').eq('org_id', orgId).maybeSingle();
  return (data?.tarif as CustomTariff) ?? null;
}

type OrgRow = {
  id: string; name: string; country: string; currency: string; plan: string; paid_until: string | null; billing_cycle: Billing | null;
  offre: Offre | null; metiers_payes: string[] | null; vehicle_quota: number; contract: { legalName?: string; phone?: string } | null;
};

/** Montant qui fait foi : période de 6 ou 12 mois, ou ajout au prorata. */
async function quoteFor(org: OrgRow, body: Record<string, unknown>, staff: boolean): Promise<CheckoutQuote> {
  const billing = asBilling(body.billing, staff);
  const vehicles = Math.floor(Number(body.vehicles));
  const metiers = asMetiers(body.metiers);
  const offre: Offre = body.offre === 'entreprise' ? 'entreprise' : 'metiers';
  const tariff = await tariffOf(org.id);
  const now = new Date();
  if (body.kind === 'ajout') {
    return changeQuote({ vehicles, metiers }, {
      paidUntil: org.paid_until, billing: org.billing_cycle, offre: org.offre, vehicles: org.vehicle_quota, metiers: asMetiers(org.metiers_payes), tariff,
    }, now, VAT_RATE);
  }
  if (!billing) throw new HttpError(400, 'Choisissez une durée de 6 ou 12 mois.');
  const q = checkoutQuote({ offre, vehicles, metiers, billing }, { paidUntil: org.paid_until, tariff }, now, VAT_RATE, { staff });
  // Pilote de la flotte d'entreprise déduit du contrat annuel signé ensuite (une seule fois).
  if (staff && body.deductPilot === true && offre === 'entreprise' && billing === 'annuel') {
    const { data: pilots } = await admin.from('subscription_payments').select('amount_ht, paid_at').eq('org_id', org.id).eq('status', 'payee').eq('billing', 'pilote').order('paid_at', { ascending: false }).limit(1);
    const pilot = pilots?.[0];
    if (pilot) {
      const { count } = await admin.from('subscription_payments').select('id', { count: 'exact', head: true }).eq('org_id', org.id).eq('status', 'payee')
        .eq('offre', 'entreprise').eq('billing', 'annuel').gt('paid_at', pilot.paid_at as string);
      if (!count) {
        const creditHt = Math.min(q.baseHt, pilot.amount_ht as number);
        const amountHt = q.baseHt - creditHt;
        const vat = Math.round((amountHt * q.vatRate) / 100);
        return { ...q, creditHt, amountHt, vat, amountTtc: amountHt + vat };
      }
    }
  }
  return q;
}

/** Crée le paiement en attente et la page du prestataire. */
async function createPayment(org: OrgRow, q: CheckoutQuote, createdBy: string, payerEmail: string) {
  const { data: pay, error } = await admin.from('subscription_payments').insert({
    org_id: org.id, item: q.item, plan: q.plan, offre: q.offre, metiers: q.metiers, lines: q.lines, vehicles: q.vehicles, billing: q.billing,
    base_ht: q.baseHt, credit_ht: q.creditHt, amount_ht: q.amountHt, vat_rate: q.vatRate, vat: q.vat, amount_ttc: q.amountTtc,
    provider: PROVIDER, status: 'en_attente', created_by: createdBy,
  }).select('*').single();
  if (error || !pay) throw new HttpError(500, 'Impossible de préparer le paiement.');
  const what = q.offre === 'entreprise' ? 'Flotte d’entreprise' : 'Yoon Fleet';
  const label = q.item === 'ajout'
    ? `${what}, ajout jusqu’au ${q.periodEnd.slice(0, 10)}, ${q.vehicles} véhicules`
    : `${what}, ${q.vehicles} véhicules, ${BILLING_LABEL[q.billing]}`;
  const back = `${APP_URL}/abonnement/retour?paiement=${pay.id}`;
  try {
    const { ref, url } = PROVIDER === 'bictorys'
      ? await bictorysCreate(pay.id as string, q.amountTtc, back, { name: org.contract?.legalName || org.name || '', email: payerEmail, phone: org.contract?.phone ?? '', country: org.country ?? 'SN' })
      : await paydunyaCreate(pay.id as string, q.amountTtc, back, `${label} — ${org.name ?? ''}`, label, org.id);
    await admin.from('subscription_payments').update({ provider_ref: ref }).eq('id', pay.id);
    return { paymentId: pay.id as string, url };
  } catch (e) {
    await admin.from('subscription_payments').update({ status: 'echouee', raw: { error: String(e) } }).eq('id', pay.id);
    throw new HttpError(502, 'Le service de paiement a refusé la demande. Réessayez dans un instant.');
  }
}

const ORG_COLS = 'id, name, country, currency, plan, paid_until, billing_cycle, offre, metiers_payes, vehicle_quota, contract';

async function checkout(req: Request, body: Record<string, unknown>) {
  const who = await caller(req);
  if (who.role !== 'admin') throw new HttpError(403, 'Seul l’administrateur du compte peut payer l’abonnement.');
  if (!providerReady()) throw new HttpError(503, 'Le paiement en ligne n’est pas encore activé. Envoyez une demande d’activation, nous vous recontactons.');
  if (body.item === 'vtc') throw new HttpError(400, 'Le module VTC est maintenant un métier de l’abonnement : ajoutez-le depuis la page Abonnement.');
  const { data: org } = await admin.from('organizations').select(ORG_COLS).eq('id', who.orgId).single();
  if (!org) throw new HttpError(404, 'Entreprise introuvable.');
  // Grille en FCFA : les comptes en GNF ou MRU règlent l'abonnement avec leur conseiller.
  if (org.currency && !['XOF', 'XAF'].includes(org.currency)) {
    throw new HttpError(400, 'Dans votre pays, l’abonnement se règle avec votre conseiller Yoon Fleet. Envoyez une demande d’activation.');
  }
  const q = await quoteFor(org as OrgRow, body, false);
  if (q.error) throw new HttpError(400, q.error);
  return createPayment(org as OrgRow, q, who.email, who.email);
}

/** Lien de paiement préparé par l'équipe : le client l'ouvre, paie, et son compte s'active. */
async function staffLink(req: Request, body: Record<string, unknown>) {
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: u } = await admin.auth.getUser(jwt);
  if (!u.user) throw new HttpError(401, 'Session expirée, reconnectez-vous.');
  const { data: staff } = await admin.from('platform_staff').select('user_id').eq('user_id', u.user.id).maybeSingle();
  if (!staff) throw new HttpError(403, 'Réservé à l’équipe Yoon Fleet.');
  if (!providerReady()) throw new HttpError(503, 'Le paiement en ligne n’est pas configuré.');
  const { data: org } = await admin.from('organizations').select(ORG_COLS).eq('id', String(body.orgId ?? '')).maybeSingle();
  if (!org) throw new HttpError(404, 'Entreprise introuvable.');
  if (org.currency && !['XOF', 'XAF'].includes(org.currency)) throw new HttpError(400, 'Paiement en ligne en FCFA seulement : activez le compte à réception du paiement.');
  const q = await quoteFor(org as OrgRow, { ...body, kind: 'periode' }, true);
  if (q.error) throw new HttpError(400, q.error);
  const { data: adminMember } = await admin.from('memberships').select('email').eq('org_id', org.id).eq('role', 'admin').limit(1).maybeSingle();
  const out = await createPayment(org as OrgRow, q, u.user.email ?? 'equipe', (adminMember?.email as string) ?? '');
  await admin.from('platform_journal').insert({ by_email: u.user.email, org_id: org.id, action: 'lien_paiement', details: { paymentId: out.paymentId, offre: q.offre, vehicules: q.vehicles, metiers: q.metiers, duree: q.billing, ttc: q.amountTtc } });
  return { ...out, amountTtc: q.amountTtc, amountHt: q.amountHt };
}

/** Confirmation de paiement par e-mail, depuis sales@, aux administrateurs du compte. Jamais bloquant. */
async function sendConfirmation(p: Record<string, unknown>) {
  const key = env('RESEND_API_KEY');
  if (!key) return;
  try {
    const [{ data: org }, { data: admins }] = await Promise.all([
      admin.from('organizations').select('name').eq('id', p.org_id as string).single(),
      admin.from('memberships').select('email').eq('org_id', p.org_id as string).eq('role', 'admin'),
    ]);
    const to = (admins ?? []).map((m) => m.email as string).filter(Boolean);
    if (!to.length) return;
    const mail = paymentConfirmationEmail({ orgName: (org?.name as string) ?? '', payment: toApp(p), appUrl: APP_URL });
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env('BILLING_FROM') || BILLING_FROM, to, reply_to: 'sales@yoonfleet.com', subject: mail.subject, html: mail.html, text: mail.text }),
    });
  } catch (e) {
    console.error('confirmation non envoyée', e);
  }
}

// ---------------------------------------------------------------- PayDunya
async function paydunyaCreate(payId: string, amount: number, back: string, description: string, label: string, orgId: string) {
  const res = await fetch(`${PD_BASE}/checkout-invoice/create`, {
    method: 'POST',
    headers: pdHeaders(),
    body: JSON.stringify({
      invoice: { total_amount: amount, description: description.slice(0, 200), items: { item_0: { name: label, quantity: 1, unit_price: String(amount), total_price: String(amount) } } },
      store: { name: 'Yoon Fleet', website_url: APP_URL },
      custom_data: { payment_id: payId, org_id: orgId },
      actions: { return_url: back, cancel_url: `${back}&annule=1`, callback_url: `${env('SUPABASE_URL')}/functions/v1/billing?ipn=1` },
    }),
  });
  const pd = (await res.json().catch(() => ({}))) as { response_code?: string; response_text?: string; token?: string };
  if (pd.response_code !== '00' || !pd.token || !pd.response_text?.startsWith('http')) throw new Error(`PayDunya ${JSON.stringify(pd).slice(0, 300)}`);
  return { ref: pd.token, url: pd.response_text };
}

type Outcome = { state: 'completed' | 'pending' | 'cancelled' | 'failed'; amount: number | null; reference: string | null; raw: unknown };

async function paydunyaCheck(token: string): Promise<Outcome> {
  const res = await fetch(`${PD_BASE}/checkout-invoice/confirm/${encodeURIComponent(token)}`, { headers: pdHeaders() });
  const pd = (await res.json().catch(() => ({}))) as { status?: string; invoice?: { total_amount?: number | string }; custom_data?: { payment_id?: string } };
  const st = String(pd.status ?? '').toLowerCase();
  const amount = Number(pd.invoice?.total_amount);
  return {
    state: st === 'completed' ? 'completed' : st === 'cancelled' ? 'cancelled' : st === 'failed' ? 'failed' : 'pending',
    amount: Number.isFinite(amount) ? amount : null,
    reference: pd.custom_data?.payment_id ?? null,
    raw: pd,
  };
}

// ---------------------------------------------------------------- Bictorys
const BX_COUNTRIES = ['SN', 'CI', 'BF', 'ML', 'TG', 'BJ'];
const PHONE_RULES: Record<string, { cc: string; nsn: number }> = {
  // Longueur du numéro national après l'indicatif (plans publiés à l'UIT). Côte d'Ivoire et Bénin : le 0 initial se garde.
  SN: { cc: '221', nsn: 9 }, CI: { cc: '225', nsn: 10 }, BF: { cc: '226', nsn: 8 },
  ML: { cc: '223', nsn: 8 }, TG: { cc: '228', nsn: 8 }, BJ: { cc: '229', nsn: 10 },
};
// Numéro au format +indicatif, selon le pays de l'entreprise. Jamais l'indicatif d'un autre pays :
// pays sans règle ou numéro incohérent → rien, la page de paiement demandera le numéro.
const e164 = (phone: string, country: string) => {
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

async function bictorysCreate(payId: string, amount: number, back: string, c: { name: string; email: string; phone: string; country: string }) {
  const country = BX_COUNTRIES.includes(c.country) ? c.country : 'SN';
  const res = await fetch(`${BX_BASE}/pay/v1/charges`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Api-Key': BX.api },
    body: JSON.stringify({
      amount,
      currency: 'XOF',
      country,
      paymentReference: payId,
      successRedirectUrl: back,
      ErrorRedirectUrl: `${back}&annule=1`,
      customerObject: { name: c.name.slice(0, 120) || 'Client Yoon Fleet', email: c.email || undefined, phone: e164(c.phone, c.country), country },
    }),
  });
  // Page hébergée : réponse 202 « CheckoutLinkObject » { link, chargeId, opToken } ;
  // l'API directe renvoie plutôt { transactionId, redirectUrl }.
  const j = (await res.json().catch(() => ({}))) as { transactionId?: string; chargeId?: string; redirectUrl?: string; link?: string };
  const url = j.link || j.redirectUrl;
  const ref = j.chargeId || j.transactionId;
  if (!res.ok || !ref || !url?.startsWith('http')) throw new Error(`Bictorys ${res.status} ${JSON.stringify(j).slice(0, 300)}`);
  return { ref, url };
}

/** Statuts Bictorys : la documentation emploie tantôt l'anglais, tantôt le français. */
function bictorysState(raw: unknown): Outcome['state'] {
  const st = String(raw ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (['succeeded', 'success', 'successful', 'authorized', 'completed', 'paid', 'reussi', 'succes'].includes(st)) return 'completed';
  if (['cancelled', 'canceled', 'expired', 'expire'].includes(st)) return 'cancelled';
  if (['failed', 'reversed', 'echoue', 'error'].includes(st)) return 'failed';
  return 'pending';
}

async function bictorysCheck(transactionId: string): Promise<Outcome> {
  const url = `${BX_BASE}/pay/v1/transactions/${encodeURIComponent(transactionId)}/status`;
  let res = await fetch(url, { headers: { 'X-Api-Key': BX.api } });
  if ((res.status === 401 || res.status === 403) && BX.priv) res = await fetch(url, { headers: { 'X-API-Key': BX.priv } });
  const j = (await res.json().catch(() => ({}))) as { status?: string; amount?: number | string; paymentReference?: string };
  const amount = Number(j.amount);
  return {
    state: bictorysState(j.status),
    // La réponse courte du statut peut omettre le montant : on ne le contrôle que s'il est donné.
    amount: Number.isFinite(amount) && amount > 0 ? amount : null,
    reference: j.paymentReference ?? null,
    raw: { httpStatus: res.status, ...j },
  };
}

/** Webhook Bictorys : signature HMAC si activée, sinon clé secrète en en-tête. */
async function bictorysAuthentic(req: Request, raw: string): Promise<boolean> {
  if (!BX.hook) return false;
  const sig = req.headers.get('X-Webhook-Signature');
  const ts = req.headers.get('X-Webhook-Timestamp');
  if (sig && ts) {
    const t = Number(ts) > 1e12 ? Number(ts) : Number(ts) * 1000;
    if (!Number.isFinite(t) || Math.abs(Date.now() - t) > 5 * 60 * 1000) return false;
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(BX.hook), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${ts}.${raw}`)));
    const hex = [...mac].map((b) => b.toString(16).padStart(2, '0')).join('');
    return safeEqual(hex, sig.replace(/^sha256=/, '').toLowerCase());
  }
  return safeEqual(req.headers.get('X-Secret-Key') ?? '', BX.hook);
}
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/** Demande l'état au prestataire et met le paiement à jour. Seul cet appel, avec nos clés, fait foi. */
async function settle(payId: string, hint?: Outcome) {
  const { data: pay } = await admin.from('subscription_payments').select('*').eq('id', payId).maybeSingle();
  if (!pay) throw new HttpError(404, 'Paiement introuvable.');
  if (pay.status !== 'en_attente' || !pay.provider_ref) return pay;
  let o: Outcome;
  if (pay.provider === 'bictorys') o = await bictorysCheck(pay.provider_ref);
  else if (pay.provider === 'paydunya') o = await paydunyaCheck(pay.provider_ref);
  else return pay;
  // Notification authentifiée qui annonce un résultat que l'API de statut ne reflète pas encore.
  if (o.state === 'pending' && hint && hint.state !== 'pending') o = hint;
  if (o.state === 'completed') {
    if (o.reference && o.reference !== pay.id) throw new HttpError(409, 'Paiement incohérent.');
    if (o.amount !== null && o.amount < pay.amount_ttc) {
      await admin.from('subscription_payments').update({ status: 'echouee', raw: o.raw }).eq('id', pay.id);
      throw new HttpError(409, 'Montant reçu différent du montant attendu. Contactez Yoon Fleet.');
    }
    const { data: done, error } = await admin.rpc('activate_subscription', { p_id: pay.id, p_raw: o.raw });
    if (error) throw new HttpError(500, 'Paiement reçu, mais l’activation a échoué. Contactez Yoon Fleet.');
    if (done && (done as Record<string, unknown>).offre) await sendConfirmation(done as Record<string, unknown>);
    return done;
  }
  if (o.state === 'cancelled' || o.state === 'failed') {
    const { data } = await admin.from('subscription_payments').update({ status: o.state === 'cancelled' ? 'annulee' : 'echouee', raw: o.raw }).eq('id', pay.id).select('*').single();
    return data ?? pay;
  }
  await admin.from('subscription_payments').update({ raw: o.raw }).eq('id', pay.id); // pour le diagnostic
  return pay; // en cours : le client n'a pas encore validé sur son téléphone
}

async function confirm(req: Request, body: Record<string, unknown>) {
  const who = await caller(req);
  const id = String(body.paymentId ?? '');
  const { data: pay } = await admin.from('subscription_payments').select('org_id').eq('id', id).maybeSingle();
  if (!pay || pay.org_id !== who.orgId) throw new HttpError(404, 'Paiement introuvable.');
  return publicRow(await settle(id));
}

/** IPN PayDunya : formulaire « data[invoice][token]=… » ou JSON. On ne garde que le jeton, puis on revérifie. */
async function paydunyaWebhook(text: string) {
  let token = '';
  try {
    const j = JSON.parse(text);
    token = j?.data?.invoice?.token ?? j?.invoice?.token ?? j?.token ?? '';
  } catch {
    const f = new URLSearchParams(text);
    token = f.get('data[invoice][token]') ?? f.get('invoice_token') ?? f.get('token') ?? '';
  }
  if (!token) return;
  const { data: pay } = await admin.from('subscription_payments').select('id').eq('provider', 'paydunya').eq('provider_ref', token).maybeSingle();
  if (pay) await settle(pay.id as string);
}

/** Webhook Bictorys : authentifié par la clé secrète, puis revérifié auprès de l'API de statut. */
async function bictorysWebhook(req: Request, text: string) {
  if (!(await bictorysAuthentic(req, text))) {
    console.log('webhook bictorys non authentifié', text.slice(0, 500));
    return;
  }
  let j: Record<string, unknown> = {};
  try {
    j = JSON.parse(text);
  } catch {
    return;
  }
  console.log('webhook bictorys', text.slice(0, 1500));
  // Deux formats documentés : à plat { id, status, paymentReference, amount } ou { event, data: { id, status, reference, amount } }.
  const d = (j.data && typeof j.data === 'object' ? j.data : j) as Record<string, unknown>;
  const ids = [d.id, d.chargeId, j.id, j.chargeId].filter((x): x is string => typeof x === 'string' && x.length > 0);
  const refs = [d.paymentReference, d.reference, j.paymentReference].filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x));
  let payId: string | null = null;
  for (const id of ids) {
    const { data } = await admin.from('subscription_payments').select('id').eq('provider', 'bictorys').eq('provider_ref', id).maybeSingle();
    if (data) { payId = data.id as string; break; }
  }
  for (const r of refs) {
    if (payId) break;
    const { data } = await admin.from('subscription_payments').select('id').eq('provider', 'bictorys').eq('id', r).maybeSingle();
    if (data) payId = data.id as string;
  }
  if (!payId) return;
  const event = String(j.event ?? '').toLowerCase();
  const amount = Number(d.amount);
  const state = event.endsWith('.successful') || event.endsWith('.success') ? 'completed' : event.endsWith('.failed') ? 'failed' : bictorysState(d.status);
  await settle(payId, { state, amount: Number.isFinite(amount) && amount > 0 ? amount : null, reference: refs.includes(payId) ? payId : null, raw: j });
}

Deno.serve(async (req) => {
  const origin = req.headers.get('Origin');
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(origin) });
  if (req.method !== 'POST') return json({ error: 'Méthode non permise' }, 405, origin);
  try {
    const ipn = new URL(req.url).searchParams.get('ipn');
    if (ipn) {
      const text = await req.text();
      // Toujours 200 : le prestataire n'a rien à apprendre de nos erreurs internes.
      try {
        if (ipn === 'bictorys') await bictorysWebhook(req, text);
        else await paydunyaWebhook(text);
      } catch (e) {
        console.error(e);
      }
      return json({ ok: true }, 200, origin);
    }
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    if (body.action === 'checkout') return json(await checkout(req, body), 200, origin);
    if (body.action === 'confirm') return json(await confirm(req, body), 200, origin);
    if (body.action === 'staff_link') return json(await staffLink(req, body), 200, origin);
    return json({ error: 'Action inconnue' }, 400, origin);
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error(e);
    return json({ error: e instanceof Error ? e.message : 'Erreur' }, status, origin);
  }
});
