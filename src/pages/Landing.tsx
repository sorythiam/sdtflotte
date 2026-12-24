import { TRIAL_DAYS, TRIAL_VEHICLES } from '../domain/saas';
import { useEffect } from 'react';
import { Logo } from '../components/ui';
import { utmFrom } from '../domain/platform';
import { PLAN_INFO } from '../domain/pricing';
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

const FAQ: { q: string; a: string }[] = [
  { q: 'Est-ce que Yoon Fleet encaisse l’argent de mes clients ?', a: 'Jamais. Vos clients paient directement sur votre Wave, votre Orange Money ou votre compte. Vous confirmez vous-même la réception.' },
  { q: 'Faut-il un ordinateur ?', a: 'Non. Yoon Fleet fonctionne sur téléphone, tablette et ordinateur. Les états des lieux se font même sans réseau et partent dès que la connexion revient.' },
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
    startAdTracking();
  }, []);

  const trial = '/?essai=1';
  const login = '/?connexion=1';
  const wa = SUPPORT ? `https://wa.me/${SUPPORT}?text=${encodeURIComponent('Bonjour, je voudrais en savoir plus sur Yoon Fleet pour mon agence de location.')}` : null;

  return (
    <div className="lp">
      <header className="lp-nav">
        <a href="/" className="lp-brand" aria-label="Yoon Fleet, accueil">
          <Logo inverse={false} size={34} />
          <span className="lp-word">yoon <span>fleet</span></span>
        </a>
        <nav aria-label="Sections">
          <a href="#fonctions">Fonctionnalités</a>
          <a href="#vtc">VTC</a>
          <a href="#entreprises">Entreprises</a>
          <a href="#tourisme">Tourisme</a>
          <a href="#tarifs">Tarifs</a>
          <a href="#questions">FAQs</a>
        </nav>
        <div className="lp-nav-cta">
          <a href={login} className="lp-link">Se connecter</a>
          <a href={trial} onClick={() => trackTrialClick('menu')} className="btn btn-primary btn-sm">Essai gratuit</a>
        </div>
      </header>

      <main id="contenu">
        <section className="lp-hero">
          <div className="lp-hero-text">
            <p className="lp-kicker">N°1 de la gestion de flotte et de la location de véhicules</p>
            <h1>Votre flotte, sur la bonne route.</h1>
            <p className="lp-lead">Chaque véhicule réservé, encaissé et suivi depuis votre téléphone, sans cahier ni Excel.</p>
            <div className="lp-cta">
              <a href={trial} onClick={() => trackTrialClick('haut de page')} className="btn btn-primary">Essai gratuit {TRIAL_DAYS} jours</a>
              {wa && <a href={wa} className="btn" target="_blank" rel="noreferrer">Nous écrire sur WhatsApp</a>}
            </div>
            <p className="lp-small">Sans carte bancaire. Un conseiller vous appelle pour configurer votre espace avec vous.</p>
          </div>
          <figure className="lp-shots">
            <img className="lp-shot-desk" src="/landing/tableau-de-bord-1280.webp" srcSet="/landing/tableau-de-bord-640.webp 640w, /landing/tableau-de-bord-1280.webp 1280w" sizes="(max-width: 900px) 100vw, 560px" decoding="async" alt="Tableau de bord Yoon Fleet : véhicules disponibles, en location, retours du jour et encaissements" width="1280" height="800" />
            <img className="lp-shot-phone" src="/landing/suivi-du-jour-390.webp" loading="lazy" decoding="async" alt="Suivi du jour sur téléphone : départs, retours et relances WhatsApp" width="390" height="780" />
          </figure>
        </section>

        <section className="lp-proof" aria-label="Pour qui">
          <p><strong>Pour les loueurs, les propriétaires de VTC, les entreprises et ONG, et les agences de tourisme.</strong> <a href="#vtc">VTC</a> · <a href="#entreprises">Flotte d’entreprise</a> · <a href="#tourisme">Excursions et navettes</a></p>
        </section>

        <section id="fonctions" className="lp-section">
          <h2>Ce qui vous fait perdre de l’argent, et comment Yoon Fleet le règle</h2>
          <div className="lp-grid lp-grid-2">
            {PAINS.map((p) => (
              <article key={p.pain} className="lp-card">
                <h3>{p.pain}</h3>
                <p>{p.answer}</p>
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
          trial={trial}
          wa={wa}
        />

        <Band
          id="entreprises"
          tone="light"
          tag="Nouveau · Entreprises, ONG, institutions"
          title="La flotte de votre entreprise, sous contrôle."
          sub="Vos véhicules ne se louent pas, ils servent à vos équipes : demandes validées, carnet de bord tenu, coûts suivis par service et par projet."
          pains={COMPANY_PAINS}
          cta="Essayer pour mon entreprise"
          trial="/?essai=1&mode=entreprise"
          wa={wa}
        />

        <Band
          id="tourisme"
          tone="dark"
          tag="Nouveau · Agences de tourisme"
          title="Vos excursions et navettes, remplies et facturées."
          sub="Plusieurs clients, d’un ou de plusieurs hôtels, dans le même véhicule : chacun paie sa place, Yoon Fleet s’occupe du reste."
          pains={TOURISM_PAINS}
          cta="Essayer avec mes excursions"
          trial={trial}
          wa={wa}
        />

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

        <section className="lp-final">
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
