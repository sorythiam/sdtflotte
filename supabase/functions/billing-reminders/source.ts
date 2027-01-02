// Fonction Supabase « billing-reminders » : e-mails de l'abonnement, chaque matin.
//   Fin d'essai : 3 jours avant. Renouvellement : 30, 15 et 3 jours avant l'échéance.
// Depuis sales@yoonfleet.com, aux administrateurs du compte, un seul envoi par palier et par échéance
// (table billing_reminders, migration 050). Jamais pour un accès offert (SDT) ni pour un compte dont
// l'équipe suit le tarif à la main (noReminders). Source TypeScript ; index.js est produit par esbuild.
//
// Appel : POST, en-tête x-cron-secret (même secret que daily-digest). Corps facultatif : { "dryRun": true, "orgId": "..." }.
// Sans RESEND_API_KEY, la fonction calcule tout mais n'envoie rien (simulation).

import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { reminderDue, renewalReminderEmail, trialEndEmail } from '../../../src/domain/billingEmails';
import { BILLING_FROM, RENEWAL_REMINDER_DAYS } from '../../../src/domain/saas';
import { METIERS_PAYES, type CustomTariff, type MetierPaye, type Offre } from '../../../src/domain/pricing';

declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (req: Request) => Promise<Response>): void };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body, null, 2), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST attendu' }, 405);
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data: ok } = await sb.rpc('daily_digest_secret_ok', { p: req.headers.get('x-cron-secret') ?? '' });
  if (ok !== true) return json({ error: 'Non autorisé' }, 401);

  const body = (await req.json().catch(() => ({}))) as { dryRun?: boolean; orgId?: string };
  const apiKey = Deno.env.get('RESEND_API_KEY');
  const dryRun = body.dryRun === true || !apiKey;
  const appUrl = Deno.env.get('APP_URL') ?? 'https://www.yoonfleet.com';
  const now = new Date();
  let q = sb.from('organizations').select('id, name, trial_ends_at, paid_until, billing_cycle, offre, metiers_payes, activites, vehicle_quota');
  if (body.orgId) q = q.eq('id', body.orgId);
  const { data: orgs, error } = await q;
  if (error) return json({ error: error.message }, 500);
  const report: unknown[] = [];

  // Abonnement : fin d'essai (3 jours avant) et rappels de renouvellement (30, 15 et 3 jours avant),
  // depuis sales@, aux administrateurs. Un seul envoi par palier et par échéance (billing_reminders).
  // Jamais pour un accès offert (SDT), ni pour un compte dont l'équipe suit le tarif à la main (noReminders).
  const billingFrom = Deno.env.get('BILLING_FROM') ?? BILLING_FROM;
  for (const org of orgs ?? []) {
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
