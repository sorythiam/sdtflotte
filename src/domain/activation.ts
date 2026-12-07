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
