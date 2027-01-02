// Fonction Supabase « daily-digest » : envoie chaque matin le récapitulatif des alertes.
// Source TypeScript ; index.js est produit par `npm run build:functions` (esbuild),
// pour réutiliser exactement les mêmes règles que l'application (src/domain/alerts.ts).
//
// Appel : POST, en-tête x-cron-secret (secret rangé dans le coffre Supabase).
// Corps facultatif : { "dryRun": true, "orgId": "...", "only": "digest" | "nudges", "userEmail": "..." }.
// Après le récapitulatif, relance les membres qui n'utilisent pas leur compte (src/domain/activation.ts).
// Sans RESEND_API_KEY, la fonction calcule tout mais n'envoie rien (simulation).

import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { alertsFor, buildAlerts, COUNTRY_UTC_OFFSET, defaultDailyDigest, digestEmail, localDay } from '../../../src/domain/alerts';
import { nextNudge, nudgeEmail, welcomeEmail } from '../../../src/domain/activation';
import { computeInsights } from '../../../src/domain/insights';
import { reminderDue, renewalReminderEmail, trialEndEmail } from '../../../src/domain/billingEmails';
import { BILLING_FROM, RENEWAL_REMINDER_DAYS } from '../../../src/domain/saas';
import { METIERS_PAYES, type CustomTariff, type MetierPaye, type Offre } from '../../../src/domain/pricing';
import type { Role } from '../../../src/domain/types';

declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (req: Request) => Promise<Response>): void };

const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
// deno-lint-ignore no-explicit-any
const toApp = (rows: any[] | null) => (rows ?? []).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [camel(k), v])));
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body, null, 2), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST attendu' }, 405);
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

  const { data: ok } = await sb.rpc('daily_digest_secret_ok', { p: req.headers.get('x-cron-secret') ?? '' });
  if (ok !== true) return json({ error: 'Non autorisé' }, 401);

  const body = (await req.json().catch(() => ({}))) as { dryRun?: boolean; orgId?: string; only?: 'digest' | 'nudges' | 'billing'; userEmail?: string };
  const apiKey = Deno.env.get('RESEND_API_KEY');
  const dryRun = body.dryRun === true || !apiKey;
  const from = Deno.env.get('ALERTS_FROM') ?? 'Yoon Fleet <onboarding@resend.dev>';
  const appUrl = Deno.env.get('APP_URL') ?? 'https://www.yoonfleet.com';
  const now = new Date();

  let q = sb.from('organizations').select('id, name, country, currency, created_at, trial_ends_at, paid_until, billing_cycle, offre, metiers_payes, activites, vehicle_quota, contact_name, fleet_mode');
  if (body.orgId) q = q.eq('id', body.orgId);
  const { data: orgs, error } = await q;
  if (error) return json({ error: error.message }, 500);

  const report: unknown[] = [];
  for (const org of body.only === 'nudges' || body.only === 'billing' ? [] : orgs ?? []) {
    const { data: members } = await sb.from('memberships').select('user_id, email, role, daily_digest').eq('org_id', org.id);
    const recipients = (members ?? []).filter((m) => m.email && (m.daily_digest ?? defaultDailyDigest(m.role as Role)));
    if (recipients.length === 0) continue;

    const since = new Date(now.getTime() - 180 * 86400000).toISOString();
    const [vehicles, clients, reservations, payments, maintenances, requests, plans, invoices, fuelExpenses, fuelCards, departures, bookings, depPayments] = await Promise.all([
      sb.from('vehicles').select('*').eq('org_id', org.id),
      sb.from('clients').select('*').eq('org_id', org.id),
      sb.from('reservations').select('*').eq('org_id', org.id).or(`status.in.(reservee,en_cours),and(status.eq.terminee,end.gte.${since})`),
      sb.from('payments').select('*').eq('org_id', org.id),
      sb.from('maintenances').select('*').eq('org_id', org.id).gte('start', new Date(now.getTime() - 2 * 86400000).toISOString()),
      sb.from('booking_requests').select('id, status, name, category, start, end, created_at').eq('org_id', org.id).eq('status', 'nouvelle'),
      sb.from('maintenance_plans').select('*').eq('org_id', org.id).eq('active', true),
      sb.from('invoices').select('id, reservation_id, booking_ids, kind, related_invoice_id, total_ttc, due_date').eq('org_id', org.id),
      // Carburant : un an de pleins suffit pour la consommation habituelle de chaque véhicule.
      sb.from('expenses').select('id, vehicle_id, date, kind, amount, mileage, liters, full_tank, fuel_card_id').eq('org_id', org.id).eq('kind', 'carburant').gte('date', new Date(now.getTime() - 400 * 86400000).toISOString().slice(0, 10)),
      sb.from('fuel_cards').select('*').eq('org_id', org.id).eq('active', true),
      // Sorties partagées des 48 prochaines heures (excursions, navettes) et leurs inscrits.
      sb.from('departures').select('*').eq('org_id', org.id).in('status', ['ouverte', 'confirmee']).gte('start', now.toISOString()).lte('start', new Date(now.getTime() + 2 * 86400000).toISOString()),
      sb.from('departure_bookings').select('*').eq('org_id', org.id),
      sb.from('departure_payments').select('*').eq('org_id', org.id),
    ]);
    const failed = [vehicles, clients, reservations, payments, maintenances, requests, plans, invoices].find((r) => r.error);
    // Sans le module carburant (migration non appliquée), le récapitulatif part quand même.
    const fuel = fuelExpenses.error || fuelCards.error ? undefined : { expenses: toApp(fuelExpenses.data) as never, cards: toApp(fuelCards.data) as never };
    if (failed) {
      report.push({ org: org.name, error: failed.error!.message });
      continue;
    }

    const offset = COUNTRY_UTC_OFFSET[org.country] ?? 0;
    const all = buildAlerts(
      {
        vehicles: toApp(vehicles.data) as never,
        clients: toApp(clients.data) as never,
        reservations: toApp(reservations.data) as never,
        payments: toApp(payments.data) as never,
        maintenances: toApp(maintenances.data) as never,
        bookingRequests: toApp(requests.data) as never,
        plans: toApp(plans.data) as never,
        invoices: toApp(invoices.data) as never,
        fuel,
        // Table absente ou erreur : le récapitulatif part sans les sorties.
        sorties: departures.error || bookings.error || depPayments.error ? undefined : { departures: toApp(departures.data) as never, bookings: toApp(bookings.data) as never, payments: toApp(depPayments.data) as never, invoices: toApp(invoices.data) as never },
      },
      now,
      offset,
    );
    const day = new Date(localDay(now, offset).start + offset * 60000).toISOString().slice(0, 10);
    const dateLabel = day.split('-').reverse().join('/');

    // Conseils du copilote (calculés, sans IA) : les 3 premiers, pour la direction. En cas d'erreur, l'e-mail part sans.
    let tips: { title: string; why: string; link?: string }[] = [];
    try {
      const d90 = new Date(now.getTime() - 120 * 86400000);
      const [m90, e90, rates, vc, vp, va, drv, allRes, trips, dep90] = await Promise.all([
        sb.from('maintenances').select('*').eq('org_id', org.id).gte('start', d90.toISOString()),
        sb.from('expenses').select('id, vehicle_id, date, kind, amount, mileage, charged_to, liters, full_tank').eq('org_id', org.id).gte('date', d90.toISOString().slice(0, 10)),
        sb.from('rates').select('*').eq('org_id', org.id),
        sb.from('vtc_contracts').select('*').eq('org_id', org.id).in('status', ['actif', 'suspendu']),
        sb.from('vtc_payments').select('id, contract_id, paid_on, amount').eq('org_id', org.id).gte('paid_on', d90.toISOString().slice(0, 10)),
        sb.from('vtc_adjustments').select('*').eq('org_id', org.id),
        sb.from('drivers').select('id, name, phone').eq('org_id', org.id),
        sb.from('reservations').select('*').eq('org_id', org.id).neq('status', 'annulee').gte('end', new Date(now.getTime() - 365 * 86400000).toISOString()),
        // Carnet de bord (flotte interne) : kilomètres non justifiés et pleins sans sortie.
        sb.from('vehicle_trips').select('*').eq('org_id', org.id).gte('started_at', d90.toISOString()),
        // Excursions faites : comptées dans la marge des véhicules, comme dans l'application (lot C).
        sb.from('departures').select('*').eq('org_id', org.id).neq('status', 'annulee').gte('start', d90.toISOString()),
      ]);
      const bad = [m90, e90, rates, vc, vp, drv, allRes].find((r) => r.error);
      if (!bad) {
        const ins = computeInsights({
          orgName: org.name,
          vehicles: toApp(vehicles.data) as never, clients: toApp(clients.data) as never, reservations: toApp(allRes.data) as never,
          payments: toApp(payments.data) as never, maintenances: toApp(m90.data) as never, expenses: toApp(e90.data) as never,
          rates: toApp(rates.data) as never, plans: toApp(plans.data) as never, vtc_contracts: toApp(vc.data) as never,
          vtc_payments: toApp(vp.data) as never, vtc_adjustments: (va.error ? [] : toApp(va.data)) as never, drivers: toApp(drv.data) as never,
          trips: (trips.error ? [] : toApp(trips.data)) as never,
          ...(dep90.error || bookings.error || depPayments.error ? {} : { departures: toApp(dep90.data) as never, departure_bookings: toApp(bookings.data) as never, departure_payments: toApp(depPayments.data) as never, invoices: toApp(invoices.data) as never }),
          interne: (org as { fleet_mode?: string }).fleet_mode === 'interne',
        }, now);
        tips = ins.slice(0, 3).map((i) => ({ title: i.title, why: i.why, link: i.link }));
      }
    } catch {
      tips = [];
    }

    for (const m of recipients) {
      const mail = digestEmail(org.name, alertsFor(all, m.role as Role), appUrl, dateLabel, m.role === 'admin' || m.role === 'direction' ? tips : []);
      if (!mail) {
        report.push({ org: org.name, to: m.email, skipped: 'rien à signaler' });
        continue;
      }
      if (dryRun) {
        report.push({ org: org.name, to: m.email, subject: mail.subject, simulated: true });
        continue;
      }
      // Un seul envoi par personne et par jour, même si la tâche est relancée.
      const { data: claimed } = await sb
        .from('digest_log')
        .upsert({ org_id: org.id, user_id: m.user_id, sent_on: day, alerts: alertsFor(all, m.role as Role).length }, { onConflict: 'org_id,user_id,sent_on', ignoreDuplicates: true })
        .select('user_id');
      if (!claimed?.length) {
        report.push({ org: org.name, to: m.email, skipped: 'déjà envoyé aujourd’hui' });
        continue;
      }
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [m.email], subject: mail.subject, html: mail.html, text: mail.text }),
      });
      const out = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
      if (!res.ok) {
        await sb.from('digest_log').delete().match({ org_id: org.id, user_id: m.user_id, sent_on: day });
        report.push({ org: org.name, to: m.email, error: out.message ?? `HTTP ${res.status}` });
        continue;
      }
      await sb.from('digest_log').update({ provider_id: out.id ?? null }).match({ org_id: org.id, user_id: m.user_id, sent_on: day });
      report.push({ org: org.name, to: m.email, subject: mail.subject, sent: true });
    }
  }

  // Envoi d'une relance ou de l'accueil (étape 0), noté au journal avant l'envoi pour ne jamais doubler.
  async function send(org: { id: string; name: string }, m: { user_id: string; email: string }, step: number, mail: { subject: string; html: string; text: string }) {
    const kind = step === 0 ? { welcome: true } : { nudge: step };
    if (dryRun) return { org: org.name, to: m.email, ...kind, subject: mail.subject, simulated: true };
    const { data: claimed } = await sb
      .from('nudge_log')
      .upsert({ org_id: org.id, user_id: m.user_id, step }, { onConflict: 'user_id,step', ignoreDuplicates: true })
      .select('user_id');
    if (!claimed?.length) return { org: org.name, to: m.email, ...kind, skipped: 'déjà envoyé' };
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [m.email], reply_to: Deno.env.get('SUPPORT_EMAIL') ?? 'contact@yoonfleet.com', subject: mail.subject, html: mail.html, text: mail.text }),
    });
    const out = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok) {
      await sb.from('nudge_log').delete().match({ user_id: m.user_id, step });
      return { org: org.name, to: m.email, ...kind, error: out.message ?? `HTTP ${res.status}` };
    }
    await sb.from('nudge_log').update({ provider_id: out.id ?? null }).match({ user_id: m.user_id, step });
    return { org: org.name, to: m.email, ...kind, subject: mail.subject, sent: true };
  }

  // Relances d'activation : au plus trois e-mails à un membre qui ne se connecte pas.
  for (const org of body.only === 'digest' || body.only === 'billing' ? [] : orgs ?? []) {
    const [{ data: members, error: mErr }, { data: logs, error: lErr }] = await Promise.all([
      sb.from('memberships').select('user_id, email, role, created_at, first_name').eq('org_id', org.id),
      sb.from('nudge_log').select('user_id, step, sent_at').eq('org_id', org.id),
    ]);
    // Accueil : le lendemain de l'inscription (entre 20 h et 3 jours), à l'administrateur d'un espace encore vide.
    const age = now.getTime() - Date.parse(org.created_at);
    const { count: vehicleCount } = await sb.from('vehicles').select('id', { count: 'exact', head: true }).eq('org_id', org.id);
    if (mErr || lErr) {
      report.push({ org: org.name, nudges: `indisponible : ${(mErr ?? lErr)!.message}` });
      continue;
    }
    for (const m of members ?? []) {
      if (!m.email || (body.userEmail && m.email.toLowerCase() !== body.userEmail.toLowerCase())) continue;
      const { data: u } = await sb.auth.admin.getUserById(m.user_id);
      const mine = (logs ?? []).filter((l) => l.user_id === m.user_id);
      if (m.role === 'admin' && vehicleCount === 0 && age >= 20 * 3600000 && age <= 3 * 86400000 && !mine.some((l) => l.step === 0)) {
        const daysLeft = org.trial_ends_at ? Math.max(0, Math.ceil((Date.parse(org.trial_ends_at) - now.getTime()) / 86400000)) : 0;
        const mail = welcomeEmail({ orgName: org.name, email: m.email, contactName: org.contact_name, daysLeft, appUrl });
        report.push(await send(org, m, 0, mail));
      }
      // Pas de relance dans la semaine qui suit l'accueil.
      const welcomed = mine.find((l) => l.step === 0);
      if (welcomed && now.getTime() - Date.parse(welcomed.sent_at) < 7 * 86400000) continue;
      const sent = mine.filter((l) => l.step >= 1).map((l) => ({ step: l.step as number, sentAt: l.sent_at as string }));
      const step = nextNudge({ userId: m.user_id, email: m.email, lastSignInAt: u?.user?.last_sign_in_at ?? null, memberSince: m.created_at, sent }, now);
      if (!step) continue;
      const mail = nudgeEmail({ step, orgName: org.name, email: m.email, firstName: m.first_name, appUrl });
      report.push(await send(org, m, step, mail));
    }
  }

  // Abonnement : fin d'essai (3 jours avant) et rappels de renouvellement (30, 15 et 3 jours avant),
  // depuis sales@, aux administrateurs. Un seul envoi par palier et par échéance (billing_reminders).
  // Jamais pour un accès offert (SDT), ni pour un compte dont l'équipe suit le tarif à la main (noReminders).
  const billingFrom = Deno.env.get('BILLING_FROM') ?? BILLING_FROM;
  for (const org of body.only === 'digest' || body.only === 'nudges' ? [] : orgs ?? []) {
    const trial = !org.paid_until && org.trial_ends_at ? (org.trial_ends_at as string) : null;
    const end = (org.paid_until as string | null) ?? trial;
    if (!end) continue;
    const { data: tarifRow } = await sb.from('org_tarifs').select('tarif').eq('org_id', org.id).maybeSingle();
    const tariff = (tarifRow?.tarif as (CustomTariff & { noReminders?: boolean }) | null) ?? null;
    if (tariff?.noReminders) continue;
    const { data: logs } = await sb.from('billing_reminders').select('days').eq('org_id', org.id).eq('period_end', end);
    const sent = (logs ?? []).map((l) => l.days as number);
    const step = trial ? reminderDue(end, now, sent, [3]) : reminderDue(end, now, sent, RENEWAL_REMINDER_DAYS);
    if (!step) continue;
    const { data: admins } = await sb.from('memberships').select('email').eq('org_id', org.id).eq('role', 'admin');
    const to = (admins ?? []).map((m) => m.email as string).filter(Boolean);
    if (!to.length) continue;
    const daysLeft = Math.ceil((Date.parse(end) - now.getTime()) / 86400000);
    const pick = (list: unknown) => METIERS_PAYES.filter((m) => Array.isArray(list) && list.includes(m)) as MetierPaye[];
    const { count: vehicleCount } = await sb.from('vehicles').select('id', { count: 'exact', head: true }).eq('org_id', org.id).eq('out_of_service', false);
    const mail = trial
      ? trialEndEmail({ orgName: org.name, email: to[0], daysLeft, vehicles: Math.max(vehicleCount ?? 0, 1), metiers: pick(org.activites), appUrl, now })
      : renewalReminderEmail({
          orgName: org.name, daysLeft, periodEnd: end, offre: (org.offre as Offre | null) ?? null, vehicles: org.vehicle_quota as number,
          metiers: pick(org.metiers_payes), tariff, billing: org.billing_cycle as string | null, appUrl, now,
        });
    const kind = trial ? { trialEnd: step } : { renewal: step };
    if (dryRun) { report.push({ org: org.name, to, ...kind, subject: mail.subject, simulated: true }); continue; }
    const { data: claimed } = await sb.from('billing_reminders')
      .upsert({ org_id: org.id, period_end: end, days: step }, { onConflict: 'org_id,period_end,days', ignoreDuplicates: true }).select('days');
    if (!claimed?.length) continue;
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: billingFrom, to, reply_to: 'sales@yoonfleet.com', subject: mail.subject, html: mail.html, text: mail.text }),
    });
    const out = (await res.json().catch(() => ({}))) as { message?: string };
    if (!res.ok) {
      await sb.from('billing_reminders').delete().match({ org_id: org.id, period_end: end, days: step });
      report.push({ org: org.name, to, ...kind, error: out.message ?? `HTTP ${res.status}` });
    } else report.push({ org: org.name, to, ...kind, subject: mail.subject, sent: true });
  }

  return json({ dryRun, at: now.toISOString(), results: report });
});
