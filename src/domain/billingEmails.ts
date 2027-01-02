// E-mails de l'abonnement : fin d'essai, confirmation de paiement, rappels de renouvellement.
// Envoyés depuis sales@yoonfleet.com, signés « L'équipe Yoon Fleet ». Mêmes montants que
// l'écran de paiement : ils sont calculés avec offerQuote (src/domain/pricing.ts).

import { BILLING_LABEL, BILLING_WORDS, METIER_PAYE_LABEL, offerQuote, type CustomTariff, type MetierPaye, type Offre } from './pricing';
import { paymentLabel, SAAS_VAT_RATE, type SubscriptionPayment } from './saas';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fcfa = (n: number) => `${new Intl.NumberFormat('fr-FR').format(Math.round(n)).replace(/[\u202f\u00a0]/g, ' ')} FCFA`;
const day = (iso: string) => new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(iso));
const ttc = (ht: number) => ht + Math.round((ht * SAAS_VAT_RATE) / 100);

function shell(p: { orgName: string; tag: string; paragraphs: string[]; box?: string[]; cta?: [string, string]; footer: string }) {
  return `<!doctype html><html lang="fr"><body style="margin:0;background:#F0E9DB;font-family:Arial,Helvetica,sans-serif;color:#1F1A14">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#FBF8F1;border-radius:14px;overflow:hidden">
<tr><td style="padding:24px 28px;background:#1F1A14;border-bottom:4px dashed #F7C21B">
<div style="font-size:22px;font-weight:bold;color:#F0E9DB">yoon <span style="color:#F7C21B">fleet</span></div>
<div style="font-size:13px;color:#D9CDB7;margin-top:4px">${esc(p.orgName)} · ${esc(p.tag)}</div></td></tr>
<tr><td style="padding:28px 28px 8px">${p.paragraphs.map((x) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.55">${x}</p>`).join('')}</td></tr>
${p.box ? `<tr><td style="padding:8px 28px"><div style="background:#FFF6D6;border:1px solid #B58A00;border-radius:12px;padding:16px 18px;font-size:14px;line-height:1.6">${p.box.join('<br>')}</div></td></tr>` : ''}
${p.cta ? `<tr><td style="padding:20px 28px 8px"><a href="${esc(p.cta[1])}" style="display:inline-block;background:#F7C21B;color:#1F1A14;text-decoration:none;padding:14px 24px;border-radius:10px;font-weight:bold;font-size:16px">${esc(p.cta[0])}</a></td></tr>` : ''}
<tr><td style="padding:16px 28px 24px;font-size:14px;line-height:1.5">L’équipe Yoon Fleet</td></tr>
<tr><td style="padding:14px 28px;background:#F0E9DB;font-size:12px;color:#5C5244">${esc(p.footer)}</td></tr>
</table></td></tr></table></body></html>`;
}

/** Les deux prix d'une configuration, TTC, pour les rappels. */
function prices(c: { offre?: Offre | null; vehicles: number; metiers: MetierPaye[]; tariff?: CustomTariff | null; now: Date }) {
  const year = offerQuote({ offre: c.offre ?? 'metiers', vehicles: c.vehicles, metiers: c.metiers, billing: 'annuel', tariff: c.tariff, now: c.now });
  const half = offerQuote({ offre: c.offre ?? 'metiers', vehicles: c.vehicles, metiers: c.metiers, billing: 'semestriel', tariff: c.tariff, now: c.now });
  return { year, half, lines: [
    `12 mois, le meilleur prix : ${fcfa(year.totalHt)} HT, soit ${fcfa(ttc(year.totalHt))} TTC`,
    ...(c.offre === 'entreprise' ? [] : [`6 mois : ${fcfa(half.totalHt)} HT, soit ${fcfa(ttc(half.totalHt))} TTC`]),
    'Installation et configuration incluses.',
  ] };
}

const what = (vehicles: number, metiers: MetierPaye[]) =>
  `${vehicles} véhicule${vehicles > 1 ? 's' : ''}, location comprise${metiers.length ? `, ${metiers.map((m) => METIER_PAYE_LABEL[m]).join(' et ')}` : ''}`;

/** Fin d'essai (3 jours avant) : les métiers utilisés pendant l'essai, déjà choisis, et les deux durées. */
export function trialEndEmail(p: { orgName: string; email: string; daysLeft: number; vehicles: number; metiers: MetierPaye[]; appUrl: string; now: Date }) {
  const base = p.appUrl.replace(/\/$/, '');
  const { lines } = prices({ vehicles: p.vehicles, metiers: p.metiers, now: p.now });
  const when = p.daysLeft <= 0 ? 'aujourd’hui' : `dans ${p.daysLeft} jour${p.daysLeft > 1 ? 's' : ''}`;
  const subject = `Votre essai Yoon Fleet se termine ${when}`;
  const intro = `Votre essai gratuit de ${p.orgName} se termine ${when}. Pour continuer sans interruption, choisissez 6 ou 12 mois et payez en ligne par Wave, Orange Money ou carte : l’accès reste ouvert aussitôt.`;
  const config = `Pour ${what(p.vehicles, p.metiers)} (modifiable avant de payer) :`;
  const keep = 'Vos données sont conservées quoi qu’il arrive : sans abonnement, elles restent consultables et exportables, jamais supprimées.';
  const url = `${base}/abonnement`;
  const text = ['Bonjour,', '', intro, '', config, ...lines.map((l) => `- ${l}`), '', `Choisir ma durée et payer : ${url}`, '', keep, '', 'L’équipe Yoon Fleet'].join('\n');
  const html = shell({ orgName: p.orgName, tag: `essai gratuit, fin ${when}`, paragraphs: ['Bonjour,', esc(intro), esc(config)], box: lines.map(esc), cta: ['Choisir ma durée et payer', url], footer: `${keep} Identifiant : ${p.email}.` });
  return { subject, text, html };
}

/** Confirmation de paiement, avec la période et le détail. */
export function paymentConfirmationEmail(p: { orgName: string; payment: SubscriptionPayment; appUrl: string }) {
  const base = p.appUrl.replace(/\/$/, '');
  const pay = p.payment;
  const period = pay.periodStart && pay.periodEnd ? `du ${day(pay.periodStart)} au ${day(pay.periodEnd)}` : '';
  const subject = `Paiement reçu : Yoon Fleet ${pay.item === 'ajout' ? 'jusqu’au' : 'actif jusqu’au'} ${pay.periodEnd ? day(pay.periodEnd) : ''}`.trim();
  const intro = pay.item === 'ajout'
    ? `Merci, votre ajout est payé. Il est actif tout de suite, jusqu’à la fin de votre période en cours, ${pay.periodEnd ? `le ${day(pay.periodEnd)}` : ''}.`
    : `Merci, votre paiement est bien reçu. Votre abonnement de ${BILLING_WORDS[pay.billing]} est actif ${period}.`;
  const box = [
    paymentLabel(pay),
    ...(pay.lines ?? []).filter((l) => l.kind !== 'mise_en_service').map((l) => `${l.label} : ${l.included ? 'inclus' : fcfa(l.totalHt) + ' HT'}`),
    'Mise en service : incluse',
    `Total payé : ${fcfa(pay.amountTtc)}${pay.vatRate ? ` TTC (TVA ${pay.vatRate} %)` : ''}`,
    pay.invoiceNumber ? `Facture ${pay.invoiceNumber}` : '',
  ].filter(Boolean);
  const url = `${base}/abonnement/facture/${pay.id}`;
  const text = ['Bonjour,', '', intro, '', ...box.map((l) => `- ${l}`), '', `Votre facture : ${url}`, '', 'L’équipe Yoon Fleet'].join('\n');
  const html = shell({ orgName: p.orgName, tag: 'paiement reçu', paragraphs: ['Bonjour,', esc(intro)], box: box.map(esc), cta: ['Voir la facture', url], footer: 'Vous recevez ce message car vous administrez ce compte Yoon Fleet.' });
  return { subject, text, html };
}

/** Rappel de renouvellement (30, 15 et 3 jours avant l'échéance), avec la configuration actuelle, modifiable. */
export function renewalReminderEmail(p: {
  orgName: string; daysLeft: number; periodEnd: string; offre: Offre | null; vehicles: number; metiers: MetierPaye[];
  tariff?: CustomTariff | null; billing: string | null; appUrl: string; now: Date;
}) {
  const base = p.appUrl.replace(/\/$/, '');
  const { lines } = prices({ offre: p.offre, vehicles: p.vehicles, metiers: p.metiers, tariff: p.tariff, now: p.now });
  const subject = `Votre abonnement Yoon Fleet se termine le ${day(p.periodEnd)}`;
  const intro = `Votre abonnement de ${p.orgName} se termine le ${day(p.periodEnd)}, dans ${p.daysLeft} jours. Renouvelez en ligne : la nouvelle période commence à l’échéance, vous ne perdez aucun jour.`;
  const config = `Votre configuration actuelle : ${p.offre === 'entreprise' ? `flotte d’entreprise, ${p.vehicles} véhicules` : what(p.vehicles, p.metiers)}. Vous pouvez changer le nombre de véhicules et les métiers avant de payer.`;
  const keep = 'Sans renouvellement, vos données restent consultables et exportables : elles ne sont jamais supprimées.';
  const url = `${base}/abonnement?renouveler=1`;
  const text = ['Bonjour,', '', intro, '', config, ...lines.map((l) => `- ${l}`), '', `Renouveler : ${url}`, '', keep, '', 'L’équipe Yoon Fleet'].join('\n');
  const html = shell({ orgName: p.orgName, tag: `échéance le ${day(p.periodEnd)}`, paragraphs: ['Bonjour,', esc(intro), esc(config)], box: lines.map(esc), cta: ['Renouveler mon abonnement', url], footer: keep });
  return { subject, text, html };
}

/** Faut-il envoyer un rappel aujourd'hui ? Le palier (30, 15 ou 3 jours) atteint et pas encore envoyé pour cette échéance. */
export function reminderDue(periodEnd: string, now: Date, sent: number[], steps: readonly number[] = [30, 15, 3]): number | null {
  const daysLeft = Math.ceil((Date.parse(periodEnd) - now.getTime()) / 86400000);
  if (daysLeft <= 0) return null;
  // Le plus petit palier atteint ; les paliers plus grands manqués ne sont pas rattrapés.
  const due = [...steps].sort((a, b) => a - b).find((s) => daysLeft <= s);
  return due !== undefined && !sent.includes(due) ? due : null;
}

export { BILLING_LABEL };
