// Annonces ponctuelles par e-mail, envoyées à la main à un destinataire désigné (jamais en masse).
// Même protection que daily-digest : en-tête x-cron-secret vérifié par daily_digest_secret_ok.
// Corps : { "kind": "booking-link" | "sorties", "userEmail": "...", "cc": "...", "dryRun": true }.
// "orgId" et "firstName" facultatifs : annoncer le lien d'un espace précis à une adresse qui n'en est pas membre.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { bookingLinkEmail, sortiesEmail } from '../../../src/domain/activation';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body, null, 2), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST attendu' }, 405);
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data: ok } = await sb.rpc('daily_digest_secret_ok', { p: req.headers.get('x-cron-secret') ?? '' });
  if (ok !== true) return json({ error: 'Non autorisé' }, 401);

  const body = (await req.json().catch(() => ({}))) as { kind?: string; userEmail?: string; cc?: string; dryRun?: boolean; orgId?: string; firstName?: string; member?: boolean };
  if (body.kind !== 'booking-link' && body.kind !== 'sorties') return json({ error: 'kind inconnu' }, 400);
  if (!body.userEmail) return json({ error: 'userEmail requis' }, 400);
  const apiKey = Deno.env.get('RESEND_API_KEY');
  const dryRun = body.dryRun === true || !apiKey;
  const from = Deno.env.get('ALERTS_FROM') ?? 'Yoon Fleet <onboarding@resend.dev>';
  const appUrl = Deno.env.get('APP_URL') ?? 'https://www.yoonfleet.com';

  let ms: { org_id: string; email: string; first_name: string | null; member?: boolean }[] | null;
  if (body.orgId) ms = [{ org_id: body.orgId, email: body.userEmail, first_name: body.firstName ?? null, member: body.member === true }];
  else {
    const { data, error } = await sb.from('memberships').select('org_id, email, first_name').ilike('email', body.userEmail);
    if (error) return json({ error: error.message }, 500);
    ms = data;
  }
  const results: unknown[] = [];
  for (const m of ms ?? []) {
    const { data: org } = await sb.from('organizations').select('name, booking_slug, booking_enabled').eq('id', m.org_id).single();
    if (!org) continue;
    const whatsapp = Deno.env.get('SUPPORT_WHATSAPP') ?? '221775363145';
    if (body.kind === 'booking-link' && (!org.booking_enabled || !org.booking_slug)) { results.push({ org: org.name, to: m.email, skipped: 'réservation en ligne inactive' }); continue; }
    const mail = body.kind === 'sorties'
      ? sortiesEmail({ orgName: org.name, firstName: m.first_name, appUrl, whatsapp, member: m.member !== false })
      : bookingLinkEmail({ orgName: org.name, email: m.email, firstName: m.first_name, slug: org.booking_slug!, appUrl, whatsapp });
    if (dryRun) { results.push({ org: org.name, to: m.email, subject: mail.subject, simulated: true }); continue; }
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [m.email], cc: body.cc ? [body.cc] : undefined, reply_to: Deno.env.get('SUPPORT_EMAIL') ?? 'contact@yoonfleet.com', subject: mail.subject, html: mail.html, text: mail.text }),
    });
    const out = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    results.push(res.ok ? { org: org.name, to: m.email, cc: body.cc, subject: mail.subject, sent: true, id: out.id } : { org: org.name, to: m.email, error: out.message ?? `HTTP ${res.status}` });
  }
  return json({ dryRun, results });
});
