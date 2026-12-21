// E-mails de la flotte interne : nouvelle demande au responsable, demande validée au gestionnaire,
// refus ou véhicule affecté à l'employé. Partagé par l'application et la fonction fleet-notify.

export type FleetEvent = 'nouvelle' | 'validee' | 'refusee' | 'affectee';

export interface FleetMailInput {
  event: FleetEvent;
  orgName: string;
  appUrl: string;
  number: string;
  requesterName: string;
  unitName: string | null;
  start: string;
  end: string;
  destination: string;
  purpose: string;
  passengers: number;
  withDriver: boolean;
  vehicleLabel: string | null;
  decisionNote: string | null;
  /** Fuseau de l'entreprise pour afficher les heures (Afrique de l'Ouest : UTC). */
  timeZone?: string;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function fleetWhen(start: string, end: string, timeZone = 'UTC'): string {
  const d = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone });
  const t = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone });
  return d(start) === d(end) ? `${d(start)}, de ${t(start)} à ${t(end)}` : `du ${d(start)} ${t(start)} au ${d(end)} ${t(end)}`;
}

export function fleetEmail(i: FleetMailInput): { subject: string; html: string; text: string } {
  const when = fleetWhen(i.start, i.end, i.timeZone);
  const link = `${i.appUrl.replace(/\/$/, '')}/flotte/demandes`;
  const facts: [string, string][] = [
    ['Demandeur', `${i.requesterName}${i.unitName ? ` · ${i.unitName}` : ''}`],
    ['Quand', when],
    ['Destination', i.destination],
    ['Motif', i.purpose],
    ['Passagers', `${i.passengers}${i.withDriver ? ' · chauffeur demandé' : ''}`],
  ];
  let subject: string, lead: string, cta: string;
  switch (i.event) {
    case 'nouvelle':
      subject = `Demande de véhicule à valider : ${i.requesterName}, ${i.destination}`;
      lead = `${i.requesterName} demande un véhicule. Validez ou refusez la demande ${i.number} dans Yoon Fleet.`;
      cta = 'Valider ou refuser';
      break;
    case 'validee':
      subject = `Véhicule à affecter : ${i.requesterName}, ${i.destination}`;
      lead = `La demande ${i.number} est validée. Affectez-lui un véhicule${i.withDriver ? ' et un chauffeur' : ''}.`;
      cta = 'Affecter un véhicule';
      break;
    case 'refusee':
      subject = `Votre demande de véhicule n’est pas acceptée (${i.destination})`;
      lead = `Votre demande ${i.number} a été refusée${i.decisionNote ? ` : « ${i.decisionNote} »` : '.'}`;
      cta = 'Voir mes demandes';
      break;
    case 'affectee':
      subject = `Votre véhicule pour ${i.destination} : ${i.vehicleLabel ?? 'affecté'}`;
      lead = `Un véhicule vous est affecté pour votre mission : ${i.vehicleLabel ?? ''}. Passez prendre les clés auprès du gestionnaire de parc.`;
      facts.splice(0, 1);
      cta = 'Voir mes demandes';
      break;
  }
  const rows = facts.map(([k, v]) => `<tr><td style="padding:6px 12px 6px 0;color:#6b6157;white-space:nowrap;vertical-align:top">${esc(k)}</td><td style="padding:6px 0;color:#1F1A14"><strong>${esc(v)}</strong></td></tr>`).join('');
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
  const text = [lead, '', ...facts.map(([k, v]) => `${k} : ${v}`), '', `${cta} : ${link}`].join('\n');
  return { subject, html, text };
}
