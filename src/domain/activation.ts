// Relances d'activation : un membre de l'équipe qui n'utilise pas son compte reçoit au plus
// trois e-mails (J+3, J+10, J+17 sans connexion, une semaine d'écart), avec ce que Yoon Fleet lui apporte.

export const NUDGE_DAYS = [3, 10, 17] as const;
/** Délai minimum entre deux relances, même si plusieurs paliers sont atteints d'un coup. */
export const NUDGE_GAP_DAYS = 7;

export interface NudgeCandidate {
  userId: string;
  email: string;
  lastSignInAt: string | null; // dernière connexion ; sinon création du compte
  memberSince: string;
  sent: { step: number; sentAt: string }[]; // relances déjà envoyées
}

/** Prochaine relance due (1, 2 ou 3), ou null. */
export function nextNudge(c: NudgeCandidate, now: Date): number | null {
  const DAY = 86400000;
  const last = Date.parse(c.lastSignInAt ?? c.memberSince);
  // Une connexion après la dernière relance : la personne utilise l'application, on arrête.
  const lastSent = c.sent.reduce((m, s) => Math.max(m, Date.parse(s.sentAt)), 0);
  if (lastSent && last > lastSent) return null;
  const idle = (now.getTime() - last) / DAY;
  const step = c.sent.length + 1;
  if (step > NUDGE_DAYS.length) return null;
  if (idle < NUDGE_DAYS[step - 1]) return null;
  if (lastSent && now.getTime() - lastSent < NUDGE_GAP_DAYS * DAY) return null;
  return step;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const SUBJECTS: Record<number, (org: string, first: string | null) => string> = {
  1: (org, first) => `${first ? `${first}, votre` : 'Votre'} espace Yoon Fleet ${org} vous attend`,
  2: (org) => `${org} : vos locations, vos paiements et votre flotte au même endroit`,
  3: (org) => `Toujours partant pour gérer ${org} sur Yoon Fleet ?`,
};

const INTROS: Record<number, string> = {
  1: 'Votre compte est prêt, mais vous ne l’avez pas encore utilisé. En quelques minutes, vous avez toute l’activité sous les yeux, depuis votre téléphone.',
  2: 'Les agences qui utilisent Yoon Fleet chaque jour gagnent surtout du temps et de la tranquillité : plus de cahier, plus de double réservation, plus de caution oubliée.',
  3: 'C’est notre dernier message de rappel. Votre espace reste ouvert : il vous suffit de vous connecter.',
};

const BENEFITS: [string, string][] = [
  ['Aujourd’hui en un coup d’œil', 'qui part, qui rentre, qui est en retard et qui n’a pas payé.'],
  ['Zéro double réservation', 'le planning bloque un véhicule déjà loué.'],
  ['Contrats et états des lieux photo', 'signés par le client au départ et au retour : fini les rayures contestées.'],
  ['Paiements suivis', 'acomptes Wave et Orange Money, soldes, cautions à rendre, relances WhatsApp en un clic.'],
  ['Flotte sous contrôle', 'entretiens, pneus, carburant et rentabilité de chaque véhicule.'],
];

const STEPS = ['Ouvrez l’écran « Aujourd’hui » pour voir la journée.', 'Enregistrez une réservation en moins d’une minute.', 'Recevez chaque matin vos départs, retours et impayés par e-mail (réglable dans Paramètres).'];

/** E-mail de relance (rappel avec un ton commercial), en texte et en HTML. */
export function nudgeEmail(p: { step: number; orgName: string; email: string; firstName?: string | null; invitedBy?: string | null; appUrl: string }) {
  const base = p.appUrl.replace(/\/$/, '');
  const first = p.firstName?.trim() || null;
  const hello = first ? `Bonjour ${first},` : 'Bonjour,';
  const login = `${base}/?connexion=1`;
  const reset = `${base}/?oubli=1&email=${encodeURIComponent(p.email)}`;
  const subject = SUBJECTS[p.step]?.(p.orgName, first) ?? SUBJECTS[1](p.orgName, first);
  const intro = INTROS[p.step] ?? INTROS[1];
  const by = p.invitedBy ? `${p.invitedBy} a créé votre accès à l’espace ${p.orgName}.` : `Un accès à l’espace ${p.orgName} a été créé pour vous.`;

  const text = [
    hello,
    '',
    `${by} ${intro}`,
    '',
    'Ce que Yoon Fleet fait pour vous :',
    ...BENEFITS.map(([t, d]) => `- ${t} : ${d}`),
    '',
    'Pour bien démarrer :',
    ...STEPS.map((s, i) => `${i + 1}. ${s}`),
    '',
    `Se connecter : ${login}`,
    `Identifiant : ${p.email}`,
    '',
    `Vous ne retrouvez plus votre mot de passe ? Recevez un lien pour en choisir un nouveau : ${reset}`,
    'Votre espace vous attend avec toutes ses données.',
    '',
    'Une question ? Répondez simplement à cet e-mail.',
    '',
    'L’équipe Yoon Fleet',
    '',
    `Vous recevez ce message car un compte Yoon Fleet a été créé pour vous par ${p.orgName}. ${p.step >= 3 ? 'C’est le dernier rappel.' : 'Nous ne vous écrirons plus dès votre première connexion.'}`,
  ].join('\n');

  const html = `<!doctype html><html lang="fr"><body style="margin:0;background:#F0E9DB;font-family:Arial,Helvetica,sans-serif;color:#1F1A14">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#FBF8F1;border-radius:14px;overflow:hidden">
<tr><td style="padding:24px 28px;background:#1F1A14;border-bottom:4px dashed #F7C21B">
<div style="font-size:22px;font-weight:bold;color:#F0E9DB">yoon <span style="color:#F7C21B">fleet</span></div>
<div style="font-size:13px;color:#D9CDB7;margin-top:4px">${esc(p.orgName)}</div></td></tr>
<tr><td style="padding:28px 28px 8px">
<p style="margin:0 0 12px;font-size:16px">${esc(hello)}</p>
<p style="margin:0 0 12px;font-size:15px;line-height:1.55">${esc(by)} ${esc(intro)}</p>
</td></tr>
<tr><td style="padding:4px 28px 8px"><a href="${esc(login)}"><img src="${esc(base)}/email/apercu.jpg" width="544" alt="Le tableau de bord Yoon Fleet : véhicules disponibles, retours du jour, encaissements et alertes" style="display:block;width:100%;max-width:544px;height:auto;border-radius:10px;border:1px solid #D9CDB7"></a></td></tr>
<tr><td style="padding:16px 28px 4px"><div style="font-size:13px;font-weight:bold;letter-spacing:.04em;text-transform:uppercase;color:#7A5600">Ce que Yoon Fleet fait pour vous</div></td></tr>
${BENEFITS.map(([t, d]) => `<tr><td style="padding:6px 28px"><div style="border-left:4px solid #F7C21B;padding:2px 0 2px 12px;font-size:14px;line-height:1.5"><strong>${esc(t)}</strong> : ${esc(d)}</div></td></tr>`).join('\n')}
<tr><td style="padding:20px 28px 4px"><div style="font-size:13px;font-weight:bold;letter-spacing:.04em;text-transform:uppercase;color:#7A5600">Pour bien démarrer, 5 minutes suffisent</div></td></tr>
<tr><td style="padding:4px 28px 8px"><ol style="margin:0;padding-left:20px;font-size:14px;line-height:1.7">${STEPS.map((s) => `<li>${esc(s)}</li>`).join('')}</ol></td></tr>
<tr><td style="padding:20px 28px 8px"><a href="${esc(login)}" style="display:inline-block;background:#F7C21B;color:#1F1A14;text-decoration:none;padding:14px 24px;border-radius:10px;font-weight:bold;font-size:16px">Ouvrir mon espace Yoon Fleet</a>
<div style="font-size:13px;color:#5C5244;margin-top:10px">Identifiant : <strong>${esc(p.email)}</strong></div></td></tr>
<tr><td style="padding:8px 28px 4px"><div style="background:#FFF6D6;border:1px solid #B58A00;border-radius:10px;padding:14px 16px;font-size:14px;line-height:1.5"><strong>Vous ne retrouvez plus votre mot de passe ?</strong> Pas besoin de créer un nouveau compte : <a href="${esc(reset)}" style="color:#7A5600;font-weight:bold">recevez un lien pour en choisir un nouveau</a>. Votre espace vous attend avec toutes ses données.</div></td></tr>
<tr><td style="padding:16px 28px 24px;font-size:14px;line-height:1.5">Une question ? Répondez simplement à cet e-mail, nous vous aidons à démarrer.<br><br>L’équipe Yoon Fleet</td></tr>
<tr><td style="padding:14px 28px;background:#F0E9DB;font-size:12px;color:#5C5244">Vous recevez ce message car un compte Yoon Fleet a été créé pour vous par ${esc(p.orgName)}. ${p.step >= 3 ? 'C’est le dernier rappel.' : 'Nous ne vous écrirons plus dès votre première connexion.'}</td></tr>
</table></td></tr></table></body></html>`;

  return { subject, text, html };
}

/**
 * E-mail d'accueil, le lendemain de l'inscription, à l'administrateur d'un espace encore vide :
 * proposer de l'aide (saisie des véhicules à notre charge, appel de 15 minutes) et rappeler,
 * pour tous, qu'un collègue a peut-être déjà ouvert un espace pour l'entreprise.
 */
export function welcomeEmail(p: { orgName: string; email: string; contactName?: string | null; daysLeft: number; appUrl: string }) {
  const base = p.appUrl.replace(/\/$/, '');
  const name = p.contactName?.trim() || null;
  const hello = name ? `Bonjour ${name},` : 'Bonjour,';
  const links: [string, string, string][] = [
    ['Ajoutez votre premier véhicule', `${base}/vehicules`, '1 minute : la marque, le modèle, l’immatriculation et le prix par jour.'],
    ['Enregistrez une réservation', `${base}/reservations`, 'le planning se remplit et bloque les doubles réservations.'],
    ['Invitez un collègue', `${base}/equipe`, 'chacun garde son propre accès, avec les bons droits.'],
  ];
  const days = `${p.daysLeft} jour${p.daysLeft > 1 ? 's' : ''}`;
  const subject = `${name ? `${name}, on` : 'On'} configure votre espace ${p.orgName} ensemble ?`;

  const text = [
    hello,
    '',
    `Bienvenue sur Yoon Fleet. Votre essai gratuit a commencé : il vous reste ${days} pour tout essayer, sans engagement.`,
    '',
    'Le plus long, c’est la première saisie. Nous pouvons la faire avec vous :',
    '- Envoyez-nous la liste de vos véhicules (une photo de votre cahier, un fichier Excel ou un simple message) en répondant à cet e-mail : nous vous renvoyons un fichier prêt à importer en un clic.',
    '- Vous préférez qu’on vous guide ? Répondez « Appelez-moi » : un conseiller vous appelle pour 15 minutes, au numéro indiqué à l’inscription.',
    '',
    'Ou commencez seule ou seul, en trois étapes :',
    ...links.map(([t, u, d], i) => `${i + 1}. ${t} : ${d} ${u}`),
    '',
    `Votre entreprise utilise peut-être déjà Yoon Fleet ? Si un collègue vous a déjà ouvert un accès, inutile de tout ressaisir : retrouvez cet espace avec « Mot de passe oublié » : ${base}/?oubli=1`,
    '',
    'À très vite,',
    'L’équipe Yoon Fleet',
  ].join('\n');

  const html = `<!doctype html><html lang="fr"><body style="margin:0;background:#F0E9DB;font-family:Arial,Helvetica,sans-serif;color:#1F1A14">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#FBF8F1;border-radius:14px;overflow:hidden">
<tr><td style="padding:24px 28px;background:#1F1A14;border-bottom:4px dashed #F7C21B">
<div style="font-size:22px;font-weight:bold;color:#F0E9DB">yoon <span style="color:#F7C21B">fleet</span></div>
<div style="font-size:13px;color:#D9CDB7;margin-top:4px">${esc(p.orgName)} · essai gratuit, ${esc(days)} restants</div></td></tr>
<tr><td style="padding:28px 28px 8px">
<p style="margin:0 0 12px;font-size:16px">${esc(hello)}</p>
<p style="margin:0 0 12px;font-size:15px;line-height:1.55">Bienvenue sur Yoon Fleet. Votre essai gratuit a commencé : il vous reste <strong>${esc(days)}</strong> pour tout essayer, sans engagement.</p>
</td></tr>
<tr><td style="padding:8px 28px"><div style="background:#FFF6D6;border:1px solid #B58A00;border-radius:12px;padding:16px 18px">
<div style="font-size:15px;font-weight:bold;margin-bottom:8px">Le plus long, c’est la première saisie. Nous pouvons la faire avec vous.</div>
<div style="font-size:14px;line-height:1.55;margin-bottom:8px"><strong>Envoyez-nous la liste de vos véhicules</strong> (une photo de votre cahier, un fichier Excel ou un simple message) en répondant à cet e-mail : nous vous renvoyons un fichier prêt à importer en un clic.</div>
<div style="font-size:14px;line-height:1.55">Vous préférez qu’on vous guide ? Répondez <strong>« Appelez-moi »</strong> : un conseiller vous appelle pour 15 minutes, au numéro indiqué à l’inscription.</div>
</div></td></tr>
<tr><td style="padding:20px 28px 4px"><div style="font-size:13px;font-weight:bold;letter-spacing:.04em;text-transform:uppercase;color:#7A5600">Ou commencez en trois étapes</div></td></tr>
${links.map(([t, u, d], i) => `<tr><td style="padding:6px 28px"><a href="${esc(u)}" style="display:block;text-decoration:none;color:#1F1A14;border-left:4px solid #F7C21B;padding:4px 0 4px 12px;font-size:14px;line-height:1.5"><strong>${i + 1}. ${esc(t)}</strong> : ${esc(d)}</a></td></tr>`).join('\n')}
<tr><td style="padding:20px 28px 8px"><a href="${esc(links[0][1])}" style="display:inline-block;background:#F7C21B;color:#1F1A14;text-decoration:none;padding:14px 24px;border-radius:10px;font-weight:bold;font-size:16px">Ajouter mon premier véhicule</a></td></tr>
<tr><td style="padding:16px 28px 8px;font-size:13px;line-height:1.5;color:#5C5244">Votre entreprise utilise peut-être déjà Yoon Fleet ? Si un collègue vous a déjà ouvert un accès, inutile de tout ressaisir : <a href="${esc(base)}/?oubli=1" style="color:#7A5600;font-weight:bold">retrouvez cet espace avec « Mot de passe oublié »</a>.</td></tr>
<tr><td style="padding:12px 28px 24px;font-size:14px;line-height:1.5">À très vite,<br>L’équipe Yoon Fleet</td></tr>
<tr><td style="padding:14px 28px;background:#F0E9DB;font-size:12px;color:#5C5244">Vous recevez ce message car vous venez de créer l’espace ${esc(p.orgName)} sur Yoon Fleet. Identifiant : ${esc(p.email)}.</td></tr>
</table></td></tr></table></body></html>`;

  return { subject, text, html };
}

/**
 * Annonce ponctuelle, envoyée à la main à un membre précis : le lien de réservation en ligne
 * de son espace, à partager à ses clients. Les demandes arrivent dans « Demandes ».
 */
export function bookingLinkEmail(p: { orgName: string; email: string; firstName?: string | null; slug: string; appUrl: string; whatsapp?: string | null }) {
  const base = p.appUrl.replace(/\/$/, '');
  const name = p.firstName?.trim() || null;
  const hello = name ? `Bonjour ${name},` : 'Bonjour,';
  const link = `${base}/r/${p.slug}`;
  const shown = link.replace(/^https?:\/\/(www\.)?/, '');
  const requests = `${base}/demandes`;
  const wa = p.whatsapp?.replace(/\D/g, '') || null;
  const waShown = wa ? `+${wa.slice(0, 3)} ${wa.slice(3, 5)} ${wa.slice(5, 8)} ${wa.slice(8, 10)} ${wa.slice(10)}`.trim() : null;
  const subject = `${name ? `${name}, vos` : 'Vos'} clients peuvent maintenant réserver seuls chez ${p.orgName}`;
  const help = waShown
    ? `Une question ? Écrivez-nous sur WhatsApp au ${waShown}, on vous répond rapidement.`
    : 'Une question ? Répondez simplement à cet e-mail.';

  const text = [
    hello,
    '',
    `Une bonne nouvelle pour ${p.orgName} : vos clients peuvent désormais réserver un véhicule directement en ligne, à toute heure, sans vous appeler.`,
    '',
    `Votre lien de réservation est prêt : ${link}`,
    '',
    'Partagez-le sur WhatsApp, Facebook, Instagram ou dans votre signature e-mail. Le client choisit ses dates et son type de véhicule. La demande arrive aussitôt dans Yoon Fleet, rubrique « Demandes », et vous n’avez plus qu’à l’accepter. Fini les réservations perdues parce que personne n’a décroché.',
    '',
    `Voir mes demandes : ${requests}`,
    '',
    help,
    '',
    'L’équipe Yoon Fleet',
  ].join('\n');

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
<tr><td style="padding:16px 28px 24px;font-size:14px;line-height:1.5">${wa ? `Une question ? <a href="https://wa.me/${wa}" style="color:#7A5600;font-weight:bold">Écrivez-nous sur WhatsApp au ${esc(waShown!)}</a>, on vous répond rapidement.` : 'Une question ? Répondez simplement à cet e-mail.'}<br><br>L’équipe Yoon Fleet</td></tr>
<tr><td style="padding:14px 28px;background:#F0E9DB;font-size:12px;color:#5C5244">Vous recevez ce message en tant qu’utilisatrice ou utilisateur de l’espace ${esc(p.orgName)} sur Yoon Fleet.</td></tr>
</table></td></tr></table></body></html>`;

  return { subject, text, html };
}

/**
 * Annonce ponctuelle de la rubrique Sorties (excursions et navettes vendues à la place),
 * envoyée à la main à un membre précis.
 */
export function sortiesEmail(p: { orgName: string; firstName?: string | null; appUrl: string; whatsapp?: string | null; member?: boolean }) {
  const base = p.appUrl.replace(/\/$/, '');
  const name = p.firstName?.trim() || null;
  const hello = name ? `Bonjour ${name},` : 'Bonjour,';
  const planning = `${base}/planning/sorties`;
  const wa = p.whatsapp?.replace(/\D/g, '') || null;
  const waShown = wa ? `+${wa.slice(0, 3)} ${wa.slice(3, 5)} ${wa.slice(5, 8)} ${wa.slice(8, 10)} ${wa.slice(10)}`.trim() : null;
  const subject = `${name ? `${name}, vos` : 'Vos'} excursions et navettes se gèrent maintenant dans Yoon Fleet`;
  const points: [string, string][] = [
    ['Une sortie, plusieurs clients', 'Lac Rose, Bandia, navette AIBD : des clients de plusieurs hôtels dans le même véhicule, chacun paie pour lui et reçoit sa facture.'],
    ['Ou l’hôtel paie', 'les clients de l’hôtel sont regroupés sur un seul relevé en fin de mois.'],
    ['Vos prix', 'adulte et enfant, ou prix unique par place, modifiables quand vous négociez.'],
    ['Navettes par vol', 'Yoon Fleet regroupe les voyageurs dont les vols arrivent à la même heure.'],
    ['Feuille de route du chauffeur', 'hôtels, chambres, ordre de ramassage et soldes à encaisser à bord.'],
    ['Planning des sorties', 'inscrits et taux de remplissage de chaque excursion, avec une alerte la veille si le seuil n’est pas atteint.'],
  ];
  const member = p.member !== false;
  const help = waShown ? `On crée ensemble votre prochaine excursion ? 15 minutes suffisent : écrivez-nous sur WhatsApp au ${waShown}.` : 'On crée ensemble votre prochaine excursion ? Répondez simplement à cet e-mail.';
  const access = member ? '' : 'Vous n’avez pas encore votre accès ? Répondez à cet e-mail, nous le créons pour vous.';
  const footer = member ? `Vous recevez ce message en tant qu’utilisatrice ou utilisateur de l’espace ${p.orgName} sur Yoon Fleet.` : `Vous recevez ce message car ${p.orgName} gère sa flotte avec Yoon Fleet.`;

  const text = [
    hello,
    '',
    `Suite à notre rencontre, Yoon Fleet gère désormais ce que ${p.orgName} nous a demandé : les excursions et les navettes aéroport vendues à la place.`,
    '',
    ...points.map(([t, d]) => `- ${t} : ${d}`),
    '',
    `Voir le planning des sorties : ${planning}`,
    ...(access ? ['', access] : []),
    '',
    help,
    '',
    'L’équipe Yoon Fleet',
  ].join('\n');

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
${points.map(([t, d]) => `<tr><td style="padding:6px 28px"><div style="border-left:4px solid #F7C21B;padding:2px 0 2px 12px;font-size:14px;line-height:1.5"><strong>${esc(t)}</strong> : ${esc(d)}</div></td></tr>`).join('\n')}
<tr><td style="padding:20px 28px 8px"><a href="${esc(planning)}" style="display:inline-block;background:#F7C21B;color:#1F1A14;text-decoration:none;padding:14px 24px;border-radius:10px;font-weight:bold;font-size:16px">Voir le planning des sorties</a>${access ? `<div style="font-size:13px;color:#5C5244;margin-top:10px">${esc(access)}</div>` : ''}</td></tr>
<tr><td style="padding:16px 28px 24px;font-size:14px;line-height:1.5">${wa ? `On crée ensemble votre prochaine excursion ? 15 minutes suffisent : <a href="https://wa.me/${wa}" style="color:#7A5600;font-weight:bold">écrivez-nous sur WhatsApp au ${esc(waShown!)}</a>.` : 'On crée ensemble votre prochaine excursion ? Répondez simplement à cet e-mail.'}<br><br>L’équipe Yoon Fleet</td></tr>
<tr><td style="padding:14px 28px;background:#F0E9DB;font-size:12px;color:#5C5244">${esc(footer)}</td></tr>
</table></td></tr></table></body></html>`;

  return { subject, text, html };
}
