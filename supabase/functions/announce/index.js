// supabase/functions/announce/source.ts
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

// src/domain/activation.ts
var esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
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
<div style="font-size:13px;color:#D9CDB7;margin-top:4px">${esc(p.orgName)} \xB7 nouveaut\xE9</div></td></tr>
<tr><td style="padding:28px 28px 8px">
<p style="margin:0 0 12px;font-size:16px">${esc(hello)}</p>
<p style="margin:0 0 12px;font-size:15px;line-height:1.55">Une bonne nouvelle pour ${esc(p.orgName)} : vos clients peuvent d\xE9sormais <strong>r\xE9server un v\xE9hicule directement en ligne</strong>, \xE0 toute heure, sans vous appeler.</p>
</td></tr>
<tr><td style="padding:4px 28px 8px"><a href="${esc(link)}"><img src="${esc(base)}/email/reservation-en-ligne.jpg" width="544" alt="Vos clients r\xE9servent seuls, m\xEAme \xE0 minuit : la demande arrive directement dans Yoon Fleet" style="display:block;width:100%;max-width:544px;height:auto;border-radius:10px;border:1px solid #D9CDB7"></a></td></tr>
<tr><td style="padding:12px 28px 8px"><div style="background:#FFF6D6;border:1px solid #B58A00;border-radius:12px;padding:16px 18px">
<div style="font-size:13px;font-weight:bold;letter-spacing:.04em;text-transform:uppercase;color:#7A5600;margin-bottom:6px">Votre lien de r\xE9servation est pr\xEAt</div>
<a href="${esc(link)}" style="font-size:17px;font-weight:bold;color:#1F1A14;word-break:break-all">${esc(shown)}</a></div></td></tr>
<tr><td style="padding:12px 28px 8px;font-size:15px;line-height:1.55">Partagez-le sur WhatsApp, Facebook, Instagram ou dans votre signature e-mail. Le client choisit ses dates et son type de v\xE9hicule. La demande arrive aussit\xF4t dans Yoon Fleet, rubrique \xAB Demandes \xBB, et vous n\u2019avez plus qu\u2019\xE0 l\u2019accepter. Fini les r\xE9servations perdues parce que personne n\u2019a d\xE9croch\xE9.</td></tr>
<tr><td style="padding:16px 28px 8px"><a href="${esc(requests)}" style="display:inline-block;background:#F7C21B;color:#1F1A14;text-decoration:none;padding:14px 24px;border-radius:10px;font-weight:bold;font-size:16px">Voir mes demandes</a></td></tr>
<tr><td style="padding:16px 28px 24px;font-size:14px;line-height:1.5">${wa ? `Une question ? <a href="https://wa.me/${wa}" style="color:#7A5600;font-weight:bold">\xC9crivez-nous sur WhatsApp au ${esc(waShown)}</a>, on vous r\xE9pond rapidement.` : "Une question ? R\xE9pondez simplement \xE0 cet e-mail."}<br><br>L\u2019\xE9quipe Yoon Fleet</td></tr>
<tr><td style="padding:14px 28px;background:#F0E9DB;font-size:12px;color:#5C5244">Vous recevez ce message en tant qu\u2019utilisatrice ou utilisateur de l\u2019espace ${esc(p.orgName)} sur Yoon Fleet.</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}

// supabase/functions/announce/source.ts
var json = (body, status = 200) => new Response(JSON.stringify(body, null, 2), { status, headers: { "Content-Type": "application/json" } });
Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST attendu" }, 405);
  const sb = createClient(Deno.env.get("SUPABASE_URL"), Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  const { data: ok } = await sb.rpc("daily_digest_secret_ok", { p: req.headers.get("x-cron-secret") ?? "" });
  if (ok !== true) return json({ error: "Non autoris\xE9" }, 401);
  const body = await req.json().catch(() => ({}));
  if (body.kind !== "booking-link") return json({ error: "kind inconnu" }, 400);
  if (!body.userEmail) return json({ error: "userEmail requis" }, 400);
  const apiKey = Deno.env.get("RESEND_API_KEY");
  const dryRun = body.dryRun === true || !apiKey;
  const from = Deno.env.get("ALERTS_FROM") ?? "Yoon Fleet <onboarding@resend.dev>";
  const appUrl = Deno.env.get("APP_URL") ?? "https://www.yoonfleet.com";
  let ms;
  if (body.orgId) ms = [{ org_id: body.orgId, email: body.userEmail, first_name: body.firstName ?? null }];
  else {
    const { data, error } = await sb.from("memberships").select("org_id, email, first_name").ilike("email", body.userEmail);
    if (error) return json({ error: error.message }, 500);
    ms = data;
  }
  const results = [];
  for (const m of ms ?? []) {
    const { data: org } = await sb.from("organizations").select("name, booking_slug, booking_enabled").eq("id", m.org_id).single();
    if (!org) continue;
    if (!org.booking_enabled || !org.booking_slug) {
      results.push({ org: org.name, to: m.email, skipped: "r\xE9servation en ligne inactive" });
      continue;
    }
    const mail = bookingLinkEmail({ orgName: org.name, email: m.email, firstName: m.first_name, slug: org.booking_slug, appUrl, whatsapp: Deno.env.get("SUPPORT_WHATSAPP") ?? "221775363145" });
    if (dryRun) {
      results.push({ org: org.name, to: m.email, subject: mail.subject, simulated: true });
      continue;
    }
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [m.email], cc: body.cc ? [body.cc] : void 0, reply_to: Deno.env.get("SUPPORT_EMAIL") ?? "contact@yoonfleet.com", subject: mail.subject, html: mail.html, text: mail.text })
    });
    const out = await res.json().catch(() => ({}));
    results.push(res.ok ? { org: org.name, to: m.email, cc: body.cc, subject: mail.subject, sent: true, id: out.id } : { org: org.name, to: m.email, error: out.message ?? `HTTP ${res.status}` });
  }
  return json({ dryRun, results });
});
