// Flotte interne : e-mails des demandes de véhicule, appelés par l'application juste après l'action.
// Corps : { "requestId": "...", "event": "nouvelle" | "validee" | "refusee" | "affectee" }.
// Chaque événement n'est envoyé qu'une fois par demande (colonne notified), et seulement si la
// demande est bien dans l'état correspondant : rien à gagner à appeler la fonction à la main.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { fleetEmail, type FleetEvent } from '../../../src/domain/fleetEmails';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const STATUS_OF: Record<FleetEvent, string[]> = { nouvelle: ['en_attente'], validee: ['validee'], refusee: ['refusee'], affectee: ['affectee'] };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST attendu' }, 405);
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: u } = await admin.auth.getUser(jwt);
  if (!u?.user) return json({ error: 'Non connecté' }, 401);

  const body = (await req.json().catch(() => ({}))) as { requestId?: string; event?: FleetEvent };
  if (!body.requestId || !body.event || !(body.event in STATUS_OF)) return json({ error: 'Demande ou événement manquant' }, 400);
  const { data: r } = await admin.from('vehicle_requests').select('*').eq('id', body.requestId).maybeSingle();
  if (!r) return json({ error: 'Demande introuvable' }, 404);
  const { data: caller } = await admin.from('memberships').select('role').eq('org_id', r.org_id).eq('user_id', u.user.id).maybeSingle();
  if (!caller) return json({ error: 'Non autorisé' }, 403);
  if (!STATUS_OF[body.event].includes(r.status)) return json({ skipped: 'état différent' });
  const notified: string[] = r.notified ?? [];
  if (notified.includes(body.event)) return json({ skipped: 'déjà envoyé' });

  // Destinataires
  const emailsOf = async (q: (b: ReturnType<typeof admin.from>) => unknown) => {
    const { data } = (await q(admin.from('memberships'))) as { data: { email: string | null; user_id: string }[] | null };
    return (data ?? []).filter((m) => m.email && m.user_id !== u.user!.id).map((m) => m.email!);
  };
  let to: string[] = [];
  const unit = r.unit_id ? (await admin.from('org_units').select('name, manager_user_id').eq('id', r.unit_id).maybeSingle()).data : null;
  if (body.event === 'nouvelle') {
    to = unit?.manager_user_id
      ? await emailsOf((b) => b.select('email, user_id').eq('org_id', r.org_id).eq('user_id', unit.manager_user_id))
      : await emailsOf((b) => b.select('email, user_id').eq('org_id', r.org_id).in('role', ['admin', 'direction']));
  } else if (body.event === 'validee') {
    to = await emailsOf((b) => b.select('email, user_id').eq('org_id', r.org_id).eq('role', 'agent'));
    if (!to.length) to = await emailsOf((b) => b.select('email, user_id').eq('org_id', r.org_id).in('role', ['admin', 'direction']));
  } else if (r.requester_id) {
    to = await emailsOf((b) => b.select('email, user_id').eq('org_id', r.org_id).eq('user_id', r.requester_id));
  }
  to = [...new Set(to)].slice(0, 10);

  await admin.from('vehicle_requests').update({ notified: [...notified, body.event] }).eq('id', r.id);
  if (!to.length) return json({ skipped: 'aucun destinataire' });

  const { data: org } = await admin.from('organizations').select('name').eq('id', r.org_id).single();
  const mail = fleetEmail({
    event: body.event, orgName: org?.name ?? 'Yoon Fleet', appUrl: Deno.env.get('APP_URL') ?? 'https://www.yoonfleet.com',
    number: r.number, requesterName: r.requester_name, unitName: unit?.name ?? null, start: r.start, end: r.end,
    destination: r.destination, purpose: r.purpose, passengers: r.passengers, withDriver: r.with_driver,
    vehicleLabel: r.vehicle_label, decisionNote: r.decision_note,
  });
  const apiKey = Deno.env.get('RESEND_API_KEY');
  if (!apiKey) return json({ simulated: true, to, subject: mail.subject });
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: Deno.env.get('ALERTS_FROM') ?? 'Yoon Fleet <onboarding@resend.dev>', to, subject: mail.subject, html: mail.html, text: mail.text }),
  });
  const out = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
  return json(res.ok ? { sent: true, to: to.length, id: out.id } : { error: out.message ?? `HTTP ${res.status}` }, res.ok ? 200 : 502);
});
