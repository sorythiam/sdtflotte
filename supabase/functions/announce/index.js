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
  const subject = `${name ? `${name}, vos` : "Vos"} clients peuvent maintenant réserver seuls chez ${p.orgName}`;
  const help = waShown ? `Une question ? Écrivez-nous sur WhatsApp au ${waShown}, on vous répond rapidement.` : "Une question ? Répondez simplement à cet e-mail.";
  const text = [
    hello,
    "",
    `Une bonne nouvelle pour ${p.orgName} : vos clients peuvent désormais réserver un véhicule directement en ligne, à toute heure, sans vous appeler.`,
    "",
    `Votre lien de réservation est prêt : ${link}`,
    "",
    "Partagez-le sur WhatsApp, Facebook, Instagram ou dans votre signature e-mail. Le client choisit ses dates et son type de véhicule. La demande arrive aussitôt dans Yoon Fleet, rubrique « Demandes », et vous n’avez plus qu’à l’accepter. Fini les réservations perdues parce que personne n’a décroché.",
    "",
    `Voir mes demandes : ${requests}`,
    "",
    help,
    "",
    "L’équipe Yoon Fleet"
  ].join("\n");
  const html = `<!doctype html><html lang="fr"><body style="margin:0;background:#F0E9DB;font-family:Arial,Helvetica,sans-serif;color:#1F1A14">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#FBF8F1;border-radius:14px;overflow:hidden">
<tr><td style="padding:24px 28px;background:#1F1A14;border-bottom:4px dashed #F7C21B">
<div style="font-size:22px;font-weight:bold;color:#F0E9DB">yoon <span style="color:#F7C21B">fleet</span></div>
<div style="font-size:13px;color:#D9CDB7;margin-top:4px">${esc(p.orgName)} · nouveauté</div></td></tr>
<tr><td style="padding:28px 28px 8px">
<p style="margin:0 0 12px;font-size:16px">${esc(hello)}</p>
<p style="margin:0 0 12px;font-size:15px;line-height:1.55">Une bonne nouvelle pour ${esc(p.orgName)} : vos clients peuvent désormais <strong>réserver un véhicule directement en ligne</strong>, à toute heure, sans vous appeler.</p>
</td></tr>
<tr><td style="padding:4px 28px 8px"><a href="${esc(link)}"><img src="${esc(base)}/email/reservation-en-ligne.jpg" width="544" alt="Vos clients réservent seuls, même à minuit : la demande arrive directement dans Yoon Fleet" style="display:block;width:100%;max-width:544px;height:auto;border-radius:10px;border:1px solid #D9CDB7"></a></td></tr>
<tr><td style="padding:12px 28px 8px"><div style="background:#FFF6D6;border:1px solid #B58A00;border-radius:12px;padding:16px 18px">
<div style="font-size:13px;font-weight:bold;letter-spacing:.04em;text-transform:uppercase;color:#7A5600;margin-bottom:6px">Votre lien de réservation est prêt</div>
<a href="${esc(link)}" style="font-size:17px;font-weight:bold;color:#1F1A14;word-break:break-all">${esc(shown)}</a></div></td></tr>
<tr><td style="padding:12px 28px 8px;font-size:15px;line-height:1.55">Partagez-le sur WhatsApp, Facebook, Instagram ou dans votre signature e-mail. Le client choisit ses dates et son type de véhicule. La demande arrive aussitôt dans Yoon Fleet, rubrique « Demandes », et vous n’avez plus qu’à l’accepter. Fini les réservations perdues parce que personne n’a décroché.</td></tr>
<tr><td style="padding:16px 28px 8px"><a href="${esc(requests)}" style="display:inline-block;background:#F7C21B;color:#1F1A14;text-decoration:none;padding:14px 24px;border-radius:10px;font-weight:bold;font-size:16px">Voir mes demandes</a></td></tr>
<tr><td style="padding:16px 28px 24px;font-size:14px;line-height:1.5">${wa ? `Une question ? <a href="https://wa.me/${wa}" style="color:#7A5600;font-weight:bold">Écrivez-nous sur WhatsApp au ${esc(waShown)}</a>, on vous répond rapidement.` : "Une question ? Répondez simplement à cet e-mail."}<br><br>L’équipe Yoon Fleet</td></tr>
<tr><td style="padding:14px 28px;background:#F0E9DB;font-size:12px;color:#5C5244">Vous recevez ce message en tant qu’utilisatrice ou utilisateur de l’espace ${esc(p.orgName)} sur Yoon Fleet.</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}
function sortiesEmail(p) {
  const base = p.appUrl.replace(/\/$/, "");
  const name = p.firstName?.trim() || null;
  const hello = name ? `Bonjour ${name},` : "Bonjour,";
  const planning = `${base}/planning/sorties`;
  const wa = p.whatsapp?.replace(/\D/g, "") || null;
  const waShown = wa ? `+${wa.slice(0, 3)} ${wa.slice(3, 5)} ${wa.slice(5, 8)} ${wa.slice(8, 10)} ${wa.slice(10)}`.trim() : null;
  const subject = `${name ? `${name}, vos` : "Vos"} excursions et navettes se gèrent maintenant dans Yoon Fleet`;
  const points = [
    ["Une sortie, plusieurs clients", "Lac Rose, Bandia, navette AIBD : des clients de plusieurs hôtels dans le même véhicule, chacun paie pour lui et reçoit sa facture."],
    ["Ou l’hôtel paie", "les clients de l’hôtel sont regroupés sur un seul relevé en fin de mois."],
    ["Vos prix", "adulte et enfant, ou prix unique par place, modifiables quand vous négociez."],
    ["Navettes par vol", "Yoon Fleet regroupe les voyageurs dont les vols arrivent à la même heure."],
    ["Feuille de route du chauffeur", "hôtels, chambres, ordre de ramassage et soldes à encaisser à bord."],
    ["Planning des sorties", "inscrits et taux de remplissage de chaque excursion, avec une alerte la veille si le seuil n’est pas atteint."]
  ];
  const member = p.member !== false;
  const help = waShown ? `On crée ensemble votre prochaine excursion ? 15 minutes suffisent : écrivez-nous sur WhatsApp au ${waShown}.` : "On crée ensemble votre prochaine excursion ? Répondez simplement à cet e-mail.";
  const access = member ? "" : "Vous n’avez pas encore votre accès ? Répondez à cet e-mail, nous le créons pour vous.";
  const footer = member ? `Vous recevez ce message en tant qu’utilisatrice ou utilisateur de l’espace ${p.orgName} sur Yoon Fleet.` : `Vous recevez ce message car ${p.orgName} gère sa flotte avec Yoon Fleet.`;
  const text = [
    hello,
    "",
    `Suite à notre rencontre, Yoon Fleet gère désormais ce que ${p.orgName} nous a demandé : les excursions et les navettes aéroport vendues à la place.`,
    "",
    ...points.map(([t, d]) => `- ${t} : ${d}`),
    "",
    `Voir le planning des sorties : ${planning}`,
    ...access ? ["", access] : [],
    "",
    help,
    "",
    "L’équipe Yoon Fleet"
  ].join("\n");
  const html = `<!doctype html><html lang="fr"><body style="margin:0;background:#F0E9DB;font-family:Arial,Helvetica,sans-serif;color:#1F1A14">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#FBF8F1;border-radius:14px;overflow:hidden">
<tr><td style="padding:24px 28px;background:#1F1A14;border-bottom:4px dashed #F7C21B">
<div style="font-size:22px;font-weight:bold;color:#F0E9DB">yoon <span style="color:#F7C21B">fleet</span></div>
<div style="font-size:13px;color:#D9CDB7;margin-top:4px">${esc(p.orgName)} · nouveauté</div></td></tr>
<tr><td style="padding:28px 28px 8px">
<p style="margin:0 0 12px;font-size:16px">${esc(hello)}</p>
<p style="margin:0 0 12px;font-size:15px;line-height:1.55">Suite à notre rencontre, Yoon Fleet gère désormais ce que ${esc(p.orgName)} nous a demandé : <strong>les excursions et les navettes aéroport vendues à la place</strong>.</p>
</td></tr>
<tr><td style="padding:4px 28px 8px"><a href="${esc(planning)}"><img src="${esc(base)}/email/sorties.jpg" width="544" alt="Une excursion, plusieurs clients, chacun sa facture" style="display:block;width:100%;max-width:544px;height:auto;border-radius:10px;border:1px solid #D9CDB7"></a></td></tr>
${points.map(([t, d]) => `<tr><td style="padding:6px 28px"><div style="border-left:4px solid #F7C21B;padding:2px 0 2px 12px;font-size:14px;line-height:1.5"><strong>${esc(t)}</strong> : ${esc(d)}</div></td></tr>`).join("\n")}
<tr><td style="padding:20px 28px 8px"><a href="${esc(planning)}" style="display:inline-block;background:#F7C21B;color:#1F1A14;text-decoration:none;padding:14px 24px;border-radius:10px;font-weight:bold;font-size:16px">Voir le planning des sorties</a>${access ? `<div style="font-size:13px;color:#5C5244;margin-top:10px">${esc(access)}</div>` : ""}</td></tr>
<tr><td style="padding:16px 28px 24px;font-size:14px;line-height:1.5">${wa ? `On crée ensemble votre prochaine excursion ? 15 minutes suffisent : <a href="https://wa.me/${wa}" style="color:#7A5600;font-weight:bold">écrivez-nous sur WhatsApp au ${esc(waShown)}</a>.` : "On crée ensemble votre prochaine excursion ? Répondez simplement à cet e-mail."}<br><br>L’équipe Yoon Fleet</td></tr>
<tr><td style="padding:14px 28px;background:#F0E9DB;font-size:12px;color:#5C5244">${esc(footer)}</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}

// supabase/functions/announce/source.ts
var json = (body, status = 200) => new Response(JSON.stringify(body, null, 2), { status, headers: { "Content-Type": "application/json" } });
Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST attendu" }, 405);
  const sb = createClient(Deno.env.get("SUPABASE_URL"), Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  const { data: ok } = await sb.rpc("daily_digest_secret_ok", { p: req.headers.get("x-cron-secret") ?? "" });
  if (ok !== true) return json({ error: "Non autorisé" }, 401);
  const body = await req.json().catch(() => ({}));
  if (body.kind !== "booking-link" && body.kind !== "sorties") return json({ error: "kind inconnu" }, 400);
  if (!body.userEmail) return json({ error: "userEmail requis" }, 400);
  const apiKey = Deno.env.get("RESEND_API_KEY");
  const dryRun = body.dryRun === true || !apiKey;
  const from = Deno.env.get("ALERTS_FROM") ?? "Yoon Fleet <onboarding@resend.dev>";
  const appUrl = Deno.env.get("APP_URL") ?? "https://www.yoonfleet.com";
  let ms;
  if (body.orgId) ms = [{ org_id: body.orgId, email: body.userEmail, first_name: body.firstName ?? null, member: body.member === true }];
  else {
    const { data, error } = await sb.from("memberships").select("org_id, email, first_name").ilike("email", body.userEmail);
    if (error) return json({ error: error.message }, 500);
    ms = data;
  }
  const results = [];
  for (const m of ms ?? []) {
    const { data: org } = await sb.from("organizations").select("name, booking_slug, booking_enabled").eq("id", m.org_id).single();
    if (!org) continue;
    const whatsapp = Deno.env.get("SUPPORT_WHATSAPP") ?? "221775363145";
    if (body.kind === "booking-link" && (!org.booking_enabled || !org.booking_slug)) {
      results.push({ org: org.name, to: m.email, skipped: "réservation en ligne inactive" });
      continue;
    }
    const mail = body.kind === "sorties" ? sortiesEmail({ orgName: org.name, firstName: m.first_name, appUrl, whatsapp, member: m.member !== false }) : bookingLinkEmail({ orgName: org.name, email: m.email, firstName: m.first_name, slug: org.booking_slug, appUrl, whatsapp });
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
