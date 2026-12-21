// supabase/functions/fleet-notify/source.ts
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

// src/domain/fleetEmails.ts
var esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
function fleetWhen(start, end, timeZone = "UTC") {
  const d = (iso) => new Date(iso).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone });
  const t = (iso) => new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone });
  return d(start) === d(end) ? `${d(start)}, de ${t(start)} à ${t(end)}` : `du ${d(start)} ${t(start)} au ${d(end)} ${t(end)}`;
}
function fleetEmail(i) {
  const when = fleetWhen(i.start, i.end, i.timeZone);
  const link = `${i.appUrl.replace(/\/$/, "")}/flotte/demandes`;
  const facts = [
    ["Demandeur", `${i.requesterName}${i.unitName ? ` · ${i.unitName}` : ""}`],
    ["Quand", when],
    ["Destination", i.destination],
    ["Motif", i.purpose],
    ["Passagers", `${i.passengers}${i.withDriver ? " · chauffeur demandé" : ""}`]
  ];
  let subject, lead, cta;
  switch (i.event) {
    case "nouvelle":
      subject = `Demande de véhicule à valider : ${i.requesterName}, ${i.destination}`;
      lead = `${i.requesterName} demande un véhicule. Validez ou refusez la demande ${i.number} dans Yoon Fleet.`;
      cta = "Valider ou refuser";
      break;
    case "validee":
      subject = `Véhicule à affecter : ${i.requesterName}, ${i.destination}`;
      lead = `La demande ${i.number} est validée. Affectez-lui un véhicule${i.withDriver ? " et un chauffeur" : ""}.`;
      cta = "Affecter un véhicule";
      break;
    case "refusee":
      subject = `Votre demande de véhicule n’est pas acceptée (${i.destination})`;
      lead = `Votre demande ${i.number} a été refusée${i.decisionNote ? ` : « ${i.decisionNote} »` : "."}`;
      cta = "Voir mes demandes";
      break;
    case "affectee":
      subject = `Votre véhicule pour ${i.destination} : ${i.vehicleLabel ?? "affecté"}`;
      lead = `Un véhicule vous est affecté pour votre mission : ${i.vehicleLabel ?? ""}. Passez prendre les clés auprès du gestionnaire de parc.`;
      facts.splice(0, 1);
      cta = "Voir mes demandes";
      break;
  }
  const rows = facts.map(([k, v]) => `<tr><td style="padding:6px 12px 6px 0;color:#6b6157;white-space:nowrap;vertical-align:top">${esc(k)}</td><td style="padding:6px 0;color:#1F1A14"><strong>${esc(v)}</strong></td></tr>`).join("");
  const html = `<!doctype html><html lang="fr"><body style="margin:0;background:#F0E9DB;font-family:Arial,Helvetica,sans-serif;color:#1F1A14">
<div style="max-width:560px;margin:0 auto;padding:24px 16px">
<p style="font-size:13px;color:#6b6157;margin:0 0 12px">${esc(i.orgName)} · flotte</p>
<div style="background:#fff;border-radius:14px;padding:24px">
<p style="font-size:17px;line-height:1.45;margin:0 0 16px">${esc(lead)}</p>
<table role="presentation" style="border-collapse:collapse;font-size:15px;margin:0 0 20px">${rows}</table>
<a href="${link}" style="display:inline-block;background:#F7C21B;color:#1F1A14;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:10px">${esc(cta)}</a>
</div>
<p style="font-size:12px;color:#6b6157;margin:16px 0 0">Demande ${esc(i.number)} · envoyé par Yoon Fleet pour ${esc(i.orgName)}.</p>
</div></body></html>`;
  const text = [lead, "", ...facts.map(([k, v]) => `${k} : ${v}`), "", `${cta} : ${link}`].join("\n");
  return { subject, html, text };
}

// supabase/functions/fleet-notify/source.ts
var cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
var json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
var STATUS_OF = { nouvelle: ["en_attente"], validee: ["validee"], refusee: ["refusee"], affectee: ["affectee"] };
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST attendu" }, 405);
  const admin = createClient(Deno.env.get("SUPABASE_URL"), Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: u } = await admin.auth.getUser(jwt);
  if (!u?.user) return json({ error: "Non connecté" }, 401);
  const body = await req.json().catch(() => ({}));
  if (!body.requestId || !body.event || !(body.event in STATUS_OF)) return json({ error: "Demande ou événement manquant" }, 400);
  const { data: r } = await admin.from("vehicle_requests").select("*").eq("id", body.requestId).maybeSingle();
  if (!r) return json({ error: "Demande introuvable" }, 404);
  const { data: caller } = await admin.from("memberships").select("role").eq("org_id", r.org_id).eq("user_id", u.user.id).maybeSingle();
  if (!caller) return json({ error: "Non autorisé" }, 403);
  if (!STATUS_OF[body.event].includes(r.status)) return json({ skipped: "état différent" });
  const notified = r.notified ?? [];
  if (notified.includes(body.event)) return json({ skipped: "déjà envoyé" });
  const emailsOf = async (q) => {
    const { data } = await q(admin.from("memberships"));
    return (data ?? []).filter((m) => m.email && m.user_id !== u.user.id).map((m) => m.email);
  };
  let to = [];
  const unit = r.unit_id ? (await admin.from("org_units").select("name, manager_user_id").eq("id", r.unit_id).maybeSingle()).data : null;
  if (body.event === "nouvelle") {
    to = unit?.manager_user_id ? await emailsOf((b) => b.select("email, user_id").eq("org_id", r.org_id).eq("user_id", unit.manager_user_id)) : await emailsOf((b) => b.select("email, user_id").eq("org_id", r.org_id).in("role", ["admin", "direction"]));
  } else if (body.event === "validee") {
    to = await emailsOf((b) => b.select("email, user_id").eq("org_id", r.org_id).eq("role", "agent"));
    if (!to.length) to = await emailsOf((b) => b.select("email, user_id").eq("org_id", r.org_id).in("role", ["admin", "direction"]));
  } else if (r.requester_id) {
    to = await emailsOf((b) => b.select("email, user_id").eq("org_id", r.org_id).eq("user_id", r.requester_id));
  }
  to = [...new Set(to)].slice(0, 10);
  await admin.from("vehicle_requests").update({ notified: [...notified, body.event] }).eq("id", r.id);
  if (!to.length) return json({ skipped: "aucun destinataire" });
  const { data: org } = await admin.from("organizations").select("name").eq("id", r.org_id).single();
  const mail = fleetEmail({
    event: body.event,
    orgName: org?.name ?? "Yoon Fleet",
    appUrl: Deno.env.get("APP_URL") ?? "https://www.yoonfleet.com",
    number: r.number,
    requesterName: r.requester_name,
    unitName: unit?.name ?? null,
    start: r.start,
    end: r.end,
    destination: r.destination,
    purpose: r.purpose,
    passengers: r.passengers,
    withDriver: r.with_driver,
    vehicleLabel: r.vehicle_label,
    decisionNote: r.decision_note
  });
  const apiKey = Deno.env.get("RESEND_API_KEY");
  if (!apiKey) return json({ simulated: true, to, subject: mail.subject });
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: Deno.env.get("ALERTS_FROM") ?? "Yoon Fleet <onboarding@resend.dev>", to, subject: mail.subject, html: mail.html, text: mail.text })
  });
  const out = await res.json().catch(() => ({}));
  return json(res.ok ? { sent: true, to: to.length, id: out.id } : { error: out.message ?? `HTTP ${res.status}` }, res.ok ? 200 : 502);
});
