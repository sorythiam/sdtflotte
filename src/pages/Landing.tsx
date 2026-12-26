import { TRIAL_DAYS, TRIAL_VEHICLES } from '../domain/saas';
import { useEffect, useRef, useState } from 'react';
import { Logo } from '../components/ui';
import { utmFrom } from '../domain/platform';
import { PLAN_INFO } from '../domain/pricing';
import { COUNTRIES } from '../domain/countries';
import { startAdTracking, trackTrialClick } from '../lib/tracking';

const SUPPORT = (import.meta.env.VITE_SUPPORT_WHATSAPP as string | undefined)?.replace(/\D/g, '') || null;
const EMAIL = 'contact@yoonfleet.com';
const fmt = (n: number) => new Intl.NumberFormat('fr-FR').format(n);

type Pain = { pain: string; answer: string };

const PAINS: Pain[] = [
  { pain: 'Le client réserve et ne vient pas', answer: 'Il paie l’acompte sur votre Wave ou votre Orange Money avant d’arriver. Le véhicule n’est plus bloqué pour rien.' },
  { pain: 'Des dégâts contestés au retour', answer: 'État des lieux en photos, kilométrage et carburant, signé par le client au départ et au retour.' },
  { pain: 'Le carburant qui part sans explication', answer: 'Chaque plein avec son ticket en photo et la consommation de chaque véhicule : les écarts se voient tout de suite.' },
  { pain: 'Aucune idée de ce que rapporte chaque véhicule', answer: 'Revenus, dépenses, marge et taux d’occupation, véhicule par véhicule.' },
];

const VTC_PAINS: Pain[] = [
  { pain: 'Les versements qui manquent', answer: 'Le versement attendu de chaque chauffeur, jour après jour. Vous voyez qui est en retard et de combien, et la relance WhatsApp part en un clic.' },
  { pain: '« J’ai déjà payé, patron »', answer: 'Chaque versement est enregistré et le chauffeur reçoit son reçu sur WhatsApp. Plus de discussion sur ce qui a été versé.' },
  { pain: 'Les espèces qui ne remontent pas', answer: 'Vous voyez l’argent liquide reçu par chaque encaisseur et pas encore remis, à tout moment.' },
  { pain: 'La location-vente tenue au cahier', answer: 'La part du véhicule déjà payée, la date de fin au rythme réel du chauffeur, la caution et les pénalités de retard, calculées pour vous.' },
];

const COMPANY_PAINS: Pain[] = [
  { pain: 'Qui a pris le véhicule, et pour quoi ?', answer: 'Chaque employé demande un véhicule en ligne, son responsable valide, le gestionnaire de parc affecte. Plus de clés données sans trace.' },
  { pain: 'Un carnet de bord que personne ne tient', answer: 'Départ et retour notés en un clic, avec le kilométrage, la destination et le motif. Export prêt pour l’audit ou le bailleur.' },
  { pain: 'Le carburant qui part sans explication', answer: 'Chaque plein avec son ticket en photo, la consommation de chaque véhicule et l’import des relevés de cartes carburant.' },
  { pain: 'Combien coûte la flotte à chaque service ?', answer: 'Carburant, entretien et dépenses répartis par service ou par projet financé, comparés au budget de chacun. Et le bilan carbone calculé à partir des pleins, prêt pour votre rapport RSE.' },
];

const TOURISM_PAINS: Pain[] = [
  { pain: 'Une excursion, quinze clients, quinze factures', answer: 'Vendez vos excursions à la place, au tarif adulte et enfant ou au prix unique. Chaque client reçoit sa propre facture.' },
  { pain: 'Des navettes aéroport à moitié vides', answer: 'Yoon Fleet vous propose de regrouper dans le même véhicule les clients dont les vols arrivent à la même heure.' },
  { pain: 'L’hôtel paie pour ses clients', answer: 'Les inscriptions réglées par l’hôtel s’ajoutent à son relevé du mois, avec le détail par client et par sortie.' },
  { pain: 'Le chauffeur ne sait pas qui prendre, ni où', answer: 'Sa feuille de route sur téléphone : ordre de prise en charge, hôtels, chambres, heures et montants à encaisser, avec un bouton pour appeler.' },
];


type MenuLink = { label: string; href: string; desc?: string };
type Menu = { key: string; label: string; columns: { title?: string; links: MenuLink[] }[]; foot?: MenuLink };

/** Menu du haut, rangé comme les grands logiciels de flotte : par métier, par fonction, par usage, par pays. */
const MENUS: Menu[] = [
  {
    key: 'solutions', label: 'Solutions',
    columns: [{ links: [
      { label: 'Location de véhicules', href: '#fonctions', desc: 'Réservations, acomptes, contrats, états des lieux et rentabilité par véhicule.' },
      { label: 'Propriétaires de VTC', href: '#vtc', desc: 'Versements des chauffeurs, reçus, location-vente et investisseurs.' },
      { label: 'Entreprises, ONG, institutions', href: '#entreprises', desc: 'Demandes de véhicule, carnet de bord, coûts par service et bilan carbone.' },
      { label: 'Agences de tourisme', href: '#tourisme', desc: 'Excursions et navettes vendues à la place, réservables en ligne.' },
    ] }],
  },
  {
    key: 'fonctions', label: 'Fonctionnalités',
    columns: [
      { title: 'Opérations', links: [
        { label: 'Réservations et planning', href: '#f-operations' },
        { label: 'Contrats et états des lieux photo', href: '#f-operations' },
        { label: 'Réservation en ligne', href: '#f-operations' },
        { label: 'Chauffeurs et missions', href: '#f-operations' },
      ] },
      { title: 'Argent', links: [
        { label: 'Acomptes Wave et Orange Money', href: '#f-argent' },
        { label: 'Factures et export SYSCOHADA', href: '#f-argent' },
        { label: 'Versements VTC', href: '#f-argent' },
        { label: 'Rentabilité par véhicule', href: '#f-argent' },
      ] },
      { title: 'Contrôle', links: [
        { label: 'Carburant et anomalies', href: '#f-controle' },
        { label: 'Entretien et documents', href: '#f-controle' },
        { label: 'Amendes et conducteur', href: '#f-controle' },
        { label: 'Rapport de contrôle et bilan carbone', href: '#f-controle' },
      ] },
      { title: 'Copilote', links: [
        { label: 'Conseils du jour', href: '#f-copilote' },
        // « Saisie par photo ou vocal » : à remettre quand le copilote sera activé (interrupteur app_flags.copilote).
        { label: 'Messages WhatsApp prêts', href: '#f-copilote' },
        { label: 'E-mail de 7 h', href: '#f-copilote' },
      ] },
    ],
  },
  {
    key: 'usages', label: 'Usages',
    columns: [{ links: [
      { label: 'Arrêter les pertes de carburant', href: '#u-carburant' },
      { label: 'Ne plus subir les non-retours', href: '#u-nonretour' },
      { label: 'Retrouver le conducteur d’une amende', href: '#u-amendes' },
      { label: 'Encaisser les versements VTC', href: '#u-versements' },
      { label: 'Remplir excursions et navettes', href: '#u-excursions' },
      { label: 'Rendre compte à un bailleur', href: '#u-bailleur' },
    ] }],
  },
  {
    key: 'pays', label: 'Pays',
    columns: [
      { title: 'Franc CFA (XOF)', links: COUNTRIES.slice(0, 8).map(([, n]) => ({ label: n, href: '#pays' })) },
      { title: 'Franc CFA (XAF)', links: COUNTRIES.slice(8, 14).map(([, n]) => ({ label: n, href: '#pays' })) },
      { title: 'Autres devises', links: [{ label: 'Guinée (franc guinéen)', href: '#pays' }, { label: 'Mauritanie (ouguiya)', href: '#pays' }] },
    ],
  },
];

const FEATURES: { id: string; title: string; items: [string, string][] }[] = [
  { id: 'f-operations', title: 'Opérations', items: [
    ['Réservations et planning', 'Disponibilité vérifiée, doubles réservations bloquées, planning par véhicule.'],
    ['Contrats et états des lieux', 'Contrat imprimable, photos, kilométrage et carburant signés au départ et au retour.'],
    ['Réservation en ligne', 'Votre page de réservation et vos excursions, avec QR code pour les hôtels.'],
    ['Chauffeurs et missions', 'Chauffeurs, feuilles de route, demandes de véhicule et carnet de bord.'],
  ] },
  { id: 'f-argent', title: 'Argent', items: [
    ['Acomptes et cautions', 'Payés sur votre Wave ou votre Orange Money : Yoon Fleet n’encaisse jamais.'],
    ['Factures et comptabilité', 'Factures, relevés, export SYSCOHADA pour Sage ou Odoo.'],
    ['Versements VTC', 'Solde de chaque chauffeur au jour le jour, reçus, import des relevés Wave.'],
    ['Rentabilité', 'Revenus, dépenses, marge et occupation par véhicule et par départ.'],
  ] },
  { id: 'f-controle', title: 'Contrôle', items: [
    ['Carburant', 'Tickets en photo, consommation, pleins impossibles et kilomètres non justifiés signalés.'],
    ['Entretien et documents', 'Entretiens prévus, assurance, visite technique et vignette avec alertes.'],
    ['Amendes', 'Le conducteur retrouvé par l’heure du PV, la preuve et la refacturation prêtes.'],
    ['Rapport et bilan carbone', 'Rapport de contrôle du mois et émissions de CO2, à imprimer.'],
  ] },
  { id: 'f-copilote', title: 'Copilote', items: [
    ['Conseils du jour', 'Véhicule qui perd de l’argent, chauffeur en retard, prix à revoir : expliqués en une phrase.'],
    // ['Saisie par photo ou vocal', …] : à remettre à l'activation du copilote.
    ['Messages prêts', 'Relances, reçus et rappels WhatsApp écrits pour vous.'],
    ['E-mail de 7 h', 'Chaque matin, ce qui demande votre attention aujourd’hui.'],
  ] },
];

const START: { activite: string; label: string }[] = [
  { activite: 'location', label: 'Location de véhicules' },
  { activite: 'vtc', label: 'Véhicules VTC' },
  { activite: 'tourisme', label: 'Tourisme, excursions et navettes' },
  { activite: 'interne', label: 'Flotte d’entreprise' },
];

const USES: { id: string; title: string; text: string; href: string }[] = [
  { id: 'u-carburant', title: 'Arrêter les pertes de carburant', text: 'Un plein plus gros que le réservoir, deux pleins le même jour, des kilomètres roulés sans mission : Yoon Fleet le signale et l’explique.', href: '#f-controle' },
  { id: 'u-nonretour', title: 'Ne plus subir les non-retours', text: 'Dossier client vérifié avant la remise des clés, alertes à 1 h, 6 h et 24 h de retard, dossier de plainte prêt à imprimer.', href: '#fonctions' },
  { id: 'u-amendes', title: 'Retrouver le conducteur d’une amende', text: 'La date et l’heure du PV suffisent : client, chauffeur VTC selon son équipe ou employé, avec la preuve.', href: '#f-controle' },
  { id: 'u-versements', title: 'Encaisser les versements VTC', text: 'Le chauffeur voit son solde sur son téléphone, le propriétaire sait qui doit combien chaque matin.', href: '#vtc' },
  { id: 'u-excursions', title: 'Remplir excursions et navettes', text: 'Places restantes en ligne, QR code à la réception des hôtels, marge et seuil de rentabilité par départ.', href: '#tourisme' },
  { id: 'u-bailleur', title: 'Rendre compte à un bailleur', text: 'Carnet de bord, coûts par projet, rapport de contrôle mensuel et bilan carbone, prêts pour l’audit.', href: '#entreprises' },
];

const FAQ: { q: string; a: string }[] = [
  { q: 'Est-ce que Yoon Fleet encaisse l’argent de mes clients ?', a: 'Jamais. Vos clients paient directement sur votre Wave, votre Orange Money ou votre compte. Vous confirmez vous-même la réception.' },
  { q: 'Faut-il un ordinateur ?', a: 'Non. Yoon Fleet fonctionne sur téléphone, tablette et ordinateur. Les états des lieux se font même sans réseau, après une première ouverture avec connexion : les photos partent dès que la connexion revient.' },
  { q: 'Je n’ai pas le temps de tout saisir.', a: 'Un conseiller vous appelle après l’inscription et saisit vos véhicules avec vous, à partir de votre Excel ou de votre cahier. Comptez vingt minutes.' },
  { q: 'Mes données m’appartiennent-elles ?', a: 'Oui. Vous les exportez à tout moment : clients, contrats, factures et journal comptable SYSCOHADA, pour Sage ou Odoo.' },
  { q: 'Et après l’essai ?', a: `Vous choisissez une formule et payez par Wave, Orange Money ou carte. Sans abonnement, l’accès est suspendu mais vos données sont conservées : elles réapparaissent dès le paiement. Aucune carte bancaire n’est demandée pour l’essai, qui dure ${TRIAL_DAYS} jours et couvre jusqu’à ${TRIAL_VEHICLES} véhicules.` },
  { q: 'Dans quels pays ?', a: 'Yoon Fleet s’utilise en ligne, depuis n’importe quel pays. À l’inscription, vous choisissez votre devise ; toute l’application travaille ensuite dans cette devise. Devises disponibles aujourd’hui : franc CFA (XOF et XAF), franc guinéen (GNF) et ouguiya (MRU). D’autres arrivent.' },
];

/** Page d'accueil publique de yoonfleet.com : là où arrivent les publicités.
 *  yoonfleet.com/tourisme ouvre la même page sur la section des agences de tourisme. */
export function Landing() {
  useEffect(() => {
    document.title = 'Yoon Fleet · N°1 de la gestion de flotte et de la location de véhicules';
    // yoonfleet.com/vtc et /tourisme (liens des publicités dédiées) : la page s'ouvre sur la bonne section.
    const target = window.location.pathname.match(/^\/(vtc|tourisme|entreprises)\/?$/)?.[1] ?? window.location.hash.slice(1);
    if (target === 'vtc' || target === 'tourisme' || target === 'entreprises') window.setTimeout(() => document.getElementById(target)?.scrollIntoView({ block: 'start' }), 50);
    const utm = utmFrom(window.location.search);
    try {
      if (utm) sessionStorage.setItem('yoonfleet-utm', utm);
    } catch {
      /* navigation privée */
    }
    // Balises publicitaires chargées après l'affichage, pour ne pas ralentir la page.
    const w = window as Window & { requestIdleCallback?: (cb: () => void) => number };
    if (w.requestIdleCallback) w.requestIdleCallback(() => startAdTracking());
    else window.setTimeout(startAdTracking, 1500);
  }, []);

  const trial = '/essai';
  const login = '/?connexion=1';
  // Message WhatsApp prérempli selon la section d'où vient la personne.
  const waFor = (activity: string) => (SUPPORT ? `https://wa.me/${SUPPORT}?text=${encodeURIComponent(`Bonjour, je voudrais en savoir plus sur Yoon Fleet pour ${activity}.`)}` : null);
  const wa = waFor('mon agence de location');

  return (
    <div className="lp">
      <TopNav trial={trial} login={login} />

      <main id="contenu">
        <section className="lp-hero">
          <div className="lp-hero-text">
            <p className="lp-kicker">N°1 de la gestion de flotte et de la location de véhicules</p>
            <h1>Votre flotte, sur la bonne route.</h1>
            <p className="lp-lead">Chaque véhicule réservé, encaissé et suivi depuis votre téléphone, sans cahier ni Excel.</p>
            <div className="lp-cta">
              <a href={trial} onClick={() => trackTrialClick('haut de page')} className="btn btn-primary">Essayer gratuitement {TRIAL_DAYS} jours</a>
            </div>
            <p className="lp-small">Sans carte bancaire. Un conseiller vous appelle pour configurer votre espace avec vous.</p>
            <nav className="lp-start" aria-label="Commencer par votre activité">
              <p>Ou commencez par votre activité</p>
              <ul>
                {START.map((s) => (
                  <li key={s.activite}><a href={`/essai?activite=${s.activite}`} onClick={() => trackTrialClick(`activité ${s.activite}`)}>{s.label}<span aria-hidden="true">→</span></a></li>
                ))}
              </ul>
              {wa && <a href={wa} className="lp-start-wa" target="_blank" rel="noreferrer">Une question ? Écrivez-nous sur WhatsApp</a>}
            </nav>
          </div>
          <figure className="lp-shots">
            <img className="lp-shot-desk" src="/landing/tableau-de-bord-1280.webp" srcSet="/landing/tableau-de-bord-640.webp 640w, /landing/tableau-de-bord-800.webp 800w, /landing/tableau-de-bord-1280.webp 1280w" sizes="(max-width: 900px) 92vw, 560px" fetchPriority="high" decoding="async" alt="Tableau de bord Yoon Fleet : véhicules disponibles, en location, retours du jour et encaissements" width="1280" height="800" />
            <img className="lp-shot-phone" src="/landing/suivi-du-jour-390.webp" loading="lazy" decoding="async" alt="Suivi du jour sur téléphone : départs, retours et relances WhatsApp" width="390" height="780" />
          </figure>
        </section>

        <section className="lp-proof" aria-label="Pour qui">
          <p><strong>Pour les agences de location, les propriétaires de VTC, les entreprises et ONG, et les agences de tourisme.</strong> <a href="#vtc">VTC</a> · <a href="#entreprises">Flotte d’entreprise</a> · <a href="#tourisme">Excursions et navettes</a></p>
        </section>

        <section id="fonctions" className="lp-section">
          <p className="lp-tag">Agences de location</p>
          <h2>Ce qui vous fait perdre de l’argent, et comment Yoon Fleet le règle</h2>
          <div className="lp-grid lp-grid-2">
            {PAINS.map((p) => (
              <article key={p.pain} className="lp-card lp-before-after">
                <p className="lp-before"><span>Avant</span>{p.pain}</p>
                <p className="lp-after"><span>Avec Yoon Fleet</span>{p.answer}</p>
              </article>
            ))}
          </div>
        </section>

        <Band
          id="vtc"
          tone="ocre"
          tag="Propriétaires de VTC"
          title="Vos chauffeurs versent, vous le voyez."
          sub="Yango, Heetch ou Uber : chaque véhicule confié à un chauffeur, avec son versement du jour, son reçu et son solde."
          pains={VTC_PAINS}
          cta="Essayer avec mes chauffeurs"
          trial="/essai?activite=vtc"
          wa={waFor('mon activité VTC')}
        />

        <Band
          id="entreprises"
          tone="light"
          tag="Nouveau · Entreprises, ONG, institutions"
          title="La flotte de votre entreprise, sous contrôle."
          sub="Vos véhicules ne se louent pas, ils servent à vos équipes : demandes validées, carnet de bord tenu, coûts suivis par service et par projet."
          pains={COMPANY_PAINS}
          cta="Essayer pour mon entreprise"
          trial="/essai?activite=interne"
          wa={waFor('mon entreprise')}
        />

        <Band
          id="tourisme"
          tone="dark"
          tag="Nouveau · Agences de tourisme"
          title="Vos excursions et navettes, remplies et facturées."
          sub="Plusieurs clients, d’un ou de plusieurs hôtels, dans le même véhicule : chacun paie sa place, Yoon Fleet s’occupe du reste."
          pains={TOURISM_PAINS}
          cta="Essayer avec mes excursions"
          trial="/essai?activite=tourisme"
          wa={waFor('mon agence de tourisme')}
        />

        <section id="fonctionnalites" className="lp-section" aria-labelledby="fonctionnalites-titre">
          <h2 id="fonctionnalites-titre">Toutes les fonctionnalités, dans une seule application</h2>
          <p className="lp-sub">Sur téléphone, tablette et ordinateur. Location, VTC, excursions ou flotte d’entreprise : une seule application.</p>
          <div className="lp-features">
            {FEATURES.map((g) => (
              <div key={g.id} id={g.id} className="lp-feature-group">
                <h3>{g.title}</h3>
                <ul>
                  {g.items.map(([t, d]) => <li key={t}><strong>{t}</strong><span>{d}</span></li>)}
                </ul>
              </div>
            ))}
          </div>
        </section>

        <section id="usages" className="lp-section lp-uses-wrap" aria-labelledby="usages-titre">
          <h2 id="usages-titre">Ce que nos clients règlent avec Yoon Fleet</h2>
          <div className="lp-uses">
            {USES.map((u) => (
              <a key={u.id} id={u.id} href={u.href} className="lp-use">
                <strong>{u.title}</strong>
                <span>{u.text}</span>
              </a>
            ))}
          </div>
        </section>

        <section className="lp-section lp-steps-wrap">
          <h2>Démarrer prend une journée, pas un mois</h2>
          <ol className="lp-steps">
            <li><strong>Vous créez votre espace</strong><span>En deux minutes, avec le nom de votre agence et votre numéro WhatsApp.</span></li>
            <li><strong>Un conseiller vous appelle</strong><span>Dans l’heure, aux heures ouvrables : on saisit vos véhicules et vos tarifs ensemble.</span></li>
            <li><strong>Votre première location</strong><span>Réservation, contrat et lien client envoyés par WhatsApp, pendant l’appel.</span></li>
          </ol>
        </section>

        <section id="tarifs" className="lp-section">
          <h2>Un prix par véhicule</h2>
          <p className="lp-sub">Prix hors taxes, en abonnement annuel. Paiement au mois possible par mobile money (+20 %). En Guinée et en Mauritanie, prix équivalents en GNF et en MRU.</p>
          <div className="lp-plans">
            {(['essentiel', 'pro', 'entreprise'] as const).map((k) => {
              const p = PLAN_INFO[k];
              return (
                <article key={k} className={`lp-plan${k === 'pro' ? ' lp-plan-main' : ''}`}>
                  {k === 'pro' && <span className="lp-badge">Recommandé</span>}
                  <h3>{p.label}</h3>
                  <p className="lp-price">
                    {k === 'entreprise' && <span className="lp-from">À partir de </span>}
                    <strong>{fmt(Math.round(p.perVehicleYear / 12))} FCFA</strong> par véhicule et par mois
                  </p>
                  <p className="lp-perday">
                    Environ <strong>{fmt(Math.round((p.perVehicleYear * p.minVehicles) / 365 / 50) * 50)} FCFA par jour</strong> pour {p.minVehicles} véhicules
                  </p>
                  <p className="lp-small">
                    soit {fmt(p.perVehicleYear)} FCFA par véhicule et par an · dès {p.minVehicles} véhicules
                    {k === 'entreprise' && <><br />Sur devis au-delà de 100 véhicules</>}
                  </p>
                  <p>{p.summary}</p>
                  <p className="lp-small">{p.users}</p>
                </article>
              );
            })}
          </div>
          <p className="lp-offer">
            <strong>Offre de lancement :</strong> mise en service et formation de votre équipe offertes aux 10 premières agences inscrites (valeur 100 000 FCFA HT). Option chauffeurs VTC : 25 000 FCFA HT par mois.
          </p>
          <div className="lp-cta lp-center">
            <a href={trial} onClick={() => trackTrialClick('tarifs')} className="btn btn-primary">Commencer l’essai gratuit</a>
          </div>
        </section>

        <section id="pays" className="lp-section" aria-labelledby="pays-titre">
          <h2 id="pays-titre">Dans votre pays, dans votre devise</h2>
          <p className="lp-sub">Yoon Fleet s’utilise en ligne. À l’inscription, vous choisissez votre pays : l’application travaille ensuite dans votre devise, avec vos moyens de paiement mobile.</p>
          <div className="lp-countries">
            <div><h3>Franc CFA (XOF)</h3><p>{COUNTRIES.slice(0, 8).map(([, n]) => n).join(' · ')}</p></div>
            <div><h3>Franc CFA (XAF)</h3><p>{COUNTRIES.slice(8, 14).map(([, n]) => n).join(' · ')}</p></div>
            <div><h3>Autres devises</h3><p>Guinée (franc guinéen) · Mauritanie (ouguiya)</p></div>
          </div>
        </section>

        <section id="questions" className="lp-section">
          <h2>Questions fréquentes</h2>
          <div className="lp-faq">
            {FAQ.map((f) => (
              <details key={f.q}>
                <summary>{f.q}</summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
        </section>

        <section id="contact" className="lp-final">
          <h2>Essayez Yoon Fleet sur vos vrais véhicules</h2>
          <p>{TRIAL_DAYS} jours gratuits jusqu’à {TRIAL_VEHICLES} véhicules, accompagnés par un conseiller. Sans carte bancaire.</p>
          <p className="lp-mail">Une question ? Écrivez-nous à <a href={`mailto:${EMAIL}`}>{EMAIL}</a></p>
          <div className="lp-cta lp-center">
            <a href={trial} onClick={() => trackTrialClick('bas de page')} className="btn btn-primary">Créer mon espace</a>
            {wa && <a href={wa} className="btn btn-on-dark" target="_blank" rel="noreferrer">WhatsApp</a>}
          </div>
        </section>
      </main>

      <footer className="lp-foot">
        <span>© {new Date().getFullYear()} Yoon Fleet · <a href={`mailto:${EMAIL}`}>{EMAIL}</a></span>
        <span>Cette page mesure l’efficacité de nos publicités (Meta, LinkedIn). Aucune donnée de vos clients n’est concernée.</span>
      </footer>
    </div>
  );
}

/** Bande d'un métier à part (VTC, tourisme) sur la page d'accueil. */
function Band({ id, tone, tag, title, sub, pains, cta, trial, wa }: { id: string; tone: 'dark' | 'ocre' | 'light'; tag: string; title: string; sub: string; pains: Pain[]; cta: string; trial: string; wa: string | null | undefined }) {
  return (
    <section id={id} className={`lp-band lp-band-${tone}`} aria-labelledby={`${id}-titre`}>
      <div className="lp-band-in">
        <p className="lp-tag">{tag}</p>
        <h2 id={`${id}-titre`}>{title}</h2>
        <p className="lp-sub">{sub}</p>
        <div className="lp-grid lp-grid-2">
          {pains.map((p) => (
            <article key={p.pain} className="lp-card">
              <h3>{p.pain}</h3>
              <p>{p.answer}</p>
            </article>
          ))}
        </div>
        <div className="lp-cta">
          <a href={trial} onClick={() => trackTrialClick(id)} className="btn btn-primary">{cta}</a>
          {wa && <a href={wa} className={`btn ${tone === 'dark' ? 'btn-on-dark' : tone === 'ocre' ? 'btn-on-ocre' : ''}`} target="_blank" rel="noreferrer">En parler sur WhatsApp</a>}
        </div>
      </div>
    </section>
  );
}

/** Menu du haut : métiers, fonctionnalités, usages et pays en menus déroulants, tarifs, démo et contact en liens directs. */
function TopNav({ trial, login }: { trial: string; login: string }) {
  const [open, setOpen] = useState<string | null>(null);
  // Le survol ouvre le menu : un clic juste après (même geste) ne doit pas le refermer.
  const hoverAt = useRef(0);
  const [drawer, setDrawer] = useState(false);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(null); setDrawer(false); } };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, []);
  useEffect(() => {
    document.body.style.overflow = drawer ? 'hidden' : '';
    return () => { document.body.style.overflow = ''; };
  }, [drawer]);
  const go = () => { setOpen(null); setDrawer(false); };
  const direct: MenuLink[] = [
    { label: 'Tarifs', href: '#tarifs' },
    { label: 'Contact', href: '#contact' },
  ];

  return (
    <>
    <header className="lp-nav" ref={ref}>
      <a href="/" className="lp-brand" aria-label="Yoon Fleet, accueil">
        <Logo inverse={false} size={34} />
        <span className="lp-word">yoon <span>fleet</span></span>
      </a>
      <nav aria-label="Menu principal" className="lp-menu">
        {MENUS.map((m) => (
          <div key={m.key} className={`lp-menu-item${open === m.key ? ' is-open' : ''}`} onMouseEnter={() => { hoverAt.current = Date.now(); setOpen(m.key); }} onMouseLeave={() => setOpen((o) => (o === m.key ? null : o))}>
            <button type="button" className="lp-menu-btn" aria-expanded={open === m.key} aria-controls={`menu-${m.key}`} onClick={() => setOpen((o) => (o === m.key && Date.now() - hoverAt.current > 500 ? null : m.key))}>
              {m.label}<span className="lp-caret" aria-hidden="true" />
            </button>
            <div id={`menu-${m.key}`} className={`lp-mega lp-mega-${m.columns.length}`} hidden={open !== m.key}>
              <div className="lp-mega-cols">
                {m.columns.map((c, i) => (
                  <div key={i} className="lp-mega-col">
                    {c.title && <p className="lp-mega-title">{c.title}</p>}
                    <ul>
                      {c.links.map((l) => (
                        <li key={l.label}><a href={l.href} onClick={go}><strong>{l.label}</strong>{l.desc && <span>{l.desc}</span>}</a></li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
              {m.foot && <a className="lp-mega-foot" href={m.foot.href} onClick={go}>{m.foot.label} →</a>}
            </div>
          </div>
        ))}
        {direct.map((l) => <a key={l.label} href={l.href} className="lp-menu-link" onClick={go}>{l.label}</a>)}
      </nav>
      <div className="lp-nav-cta">
        <a href={login} className="lp-link lp-login">Se connecter</a>
        <a href={trial} onClick={() => trackTrialClick('menu')} className="btn btn-sm lp-nav-trial">Essai gratuit</a>
        <button type="button" className="lp-burger" aria-label={drawer ? 'Fermer le menu' : 'Ouvrir le menu'} aria-expanded={drawer} aria-controls="lp-drawer" onClick={() => setDrawer(!drawer)}>
          <span /><span /><span />
        </button>
      </div>

    </header>
      {drawer && (
        <div id="lp-drawer" className="lp-drawer" role="dialog" aria-label="Menu">
          {MENUS.map((m) => (
            <details key={m.key}>
              <summary>{m.label}</summary>
              {m.columns.map((c, i) => (
                <div key={i}>
                  {c.title && <p className="lp-mega-title">{c.title}</p>}
                  <ul>{c.links.map((l) => <li key={l.label}><a href={l.href} onClick={go}>{l.label}</a></li>)}</ul>
                </div>
              ))}
            </details>
          ))}
          {direct.map((l) => <a key={l.label} href={l.href} className="lp-drawer-link" onClick={go}>{l.label}</a>)}
          <a href={login} className="lp-drawer-link" onClick={go}>Se connecter</a>
          <a href={trial} onClick={() => { trackTrialClick('menu mobile'); go(); }} className="btn btn-primary">Essai gratuit {TRIAL_DAYS} jours</a>
        </div>
      )}
    </>
  );
}
