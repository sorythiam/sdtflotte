import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ErrorBox, Logo } from '../components/ui';
import { dateLong, money } from '../domain/format';
import { BILLING_LABEL, BILLING_WORDS, METIER_PAYE_LABEL, METIERS_PAYES, OFFER, offerQuote, type MetierPaye, type Offre, type OfferLine, type PayBilling } from '../domain/pricing';
import {
  activeTariff, changeQuote, checkoutQuote, metierActive, offerName, paymentLabel, paymentStatusLabel, quoteInCurrency, SAAS_ISSUER, SAAS_VAT_RATE,
  subscriptionStatus, subStateLabel, type CheckoutQuote, type SubscriptionPayment,
} from '../domain/saas';
import { currentCurrency, saasPrice } from '../domain/currency';
import { useData } from '../state/DataContext';

const SUPPORT = (import.meta.env.VITE_SUPPORT_WHATSAPP as string | undefined)?.replace(/\D/g, '') || null;

/** Prix de la grille Yoon Fleet dans la devise de l'entreprise (identique en FCFA). */
const pm = (fcfa: number) => money(saasPrice(fcfa, currentCurrency().code));
const inCurrency = <T extends CheckoutQuote>(q: T): T => quoteInCurrency(q, currentCurrency().code);

/** Lien WhatsApp vers le conseiller (inscrits seulement), message prêt. */
function advisorLink(text: string): string | null {
  return SUPPORT ? `https://wa.me/${SUPPORT}?text=${encodeURIComponent(text)}` : null;
}

function usePayments() {
  const { store, can } = useData();
  const [payments, setPayments] = useState<SubscriptionPayment[]>([]);
  const load = useCallback(async () => {
    if (!can('direction')) return;
    try {
      setPayments(await store.listSubscriptionPayments());
    } catch {
      setPayments([]);
    }
  }, [store, can]);
  useEffect(() => void load(), [load]);
  return { payments, reload: load };
}

const asMetiers = (list: readonly string[] | undefined): MetierPaye[] => METIERS_PAYES.filter((m) => (list ?? []).includes(m));

/** Détail d'un devis : une ligne par élément, mise en service incluse. */
function QuoteLines({ lines, months }: { lines: OfferLine[]; months: number }) {
  return (
    <ul className="quote-lines">
      {lines.map((l) => (
        <li key={`${l.kind}-${l.metier ?? ''}`}>
          <span>
            {l.label}
            {l.kind === 'vehicule' && <> : {l.qty} × {pm(l.unitMonthHt)} × {months} mois</>}
            {l.kind === 'metier' && !l.included && <> : {pm(l.unitMonthHt)} × {months} mois</>}
          </span>
          <span className="num">{l.kind === 'mise_en_service' || l.included ? 'incluse' : `${pm(l.totalHt)} HT`}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Page Abonnement et tarifs de l'application (les prix ne se voient qu'une fois inscrit) :
 * état, calculateur 6 ou 12 mois, ajout en cours de période, offre Flotte d'entreprise, factures.
 * Sert aussi d'écran de fin d'essai : les métiers utilisés pendant l'essai sont déjà cochés.
 */
export function Subscription() {
  const { session, data, now, can } = useData();
  const org = session!.org;
  const admin = can();
  const { payments } = usePayments();
  const status = subscriptionStatus(org, now);
  const active = data.vehicles.filter((v) => !v.outOfService).length;
  const paying = !!org.paidUntil && Date.parse(org.paidUntil) > now.getTime();
  const interne = org.fleetMode === 'interne' || org.offre === 'entreprise';
  const paid = asMetiers(org.metiersPayes);

  return (
    <>
      <header className="page-head">
        <div>
          <span className="small muted"><Link to="/parametres">Paramètres</Link></span>
          <h1>Abonnement</h1>
        </div>
      </header>

      <section className="card" aria-labelledby="etat">
        <h2 id="etat">Votre abonnement</h2>
        <dl className="facts">
          <div><dt>Offre</dt><dd>{offerName(org)} <span className={`badge ${subStateLabel[status.state][1]}`}>{subStateLabel[status.state][0]}</span></dd></div>
          <div><dt>Véhicules</dt><dd>{active} en service sur {org.vehicleQuota} prévus</dd></div>
          <div><dt>{org.paidUntil ? 'Payé jusqu’au' : status.state === 'offert' ? 'Échéance' : 'Fin de l’essai'}</dt><dd>{status.until ? dateLong(status.until) : 'Aucune'}</dd></div>
          {org.billingCycle && <div><dt>Durée</dt><dd>{BILLING_LABEL[org.billingCycle]}</dd></div>}
          {org.offre === 'metiers' && (
            <div><dt>Métiers</dt><dd>Location comprise{paid.length ? `, ${paid.map((m) => METIER_PAYE_LABEL[m]).join(', ')}` : ''}</dd></div>
          )}
        </dl>
        <Link className="small" to="/abonnement/conditions">Conditions d’abonnement</Link>
        {org.paidUntil && !org.offre && paying && (
          <p className="small muted" style={{ margin: 0 }}>
            Votre abonnement actuel court jusqu’au {dateLong(org.paidUntil)} à son ancien prix. À son renouvellement, il passe à la nouvelle offre, pour 6 ou 12 mois.
          </p>
        )}
      </section>

      {admin ? (
        <>
          {paying && org.offre === 'metiers' && <ChangeCard />}
          {!interne && <PeriodCard />}
          <EntrepriseCard primary={interne} />
        </>
      ) : (
        <p className="notice">Seul l’administrateur du compte peut payer ou changer l’abonnement.</p>
      )}

      {payments.length > 0 && (
        <section className="card" aria-labelledby="historique">
          <h2 id="historique">Paiements et factures</h2>
          <div className="table-wrap">
            <table className="data m-stack">
              <thead><tr><th>Date</th><th>Désignation</th><th className="right">Montant</th><th>Statut</th><th>Facture</th></tr></thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td data-label="Date">{dateLong(p.paidAt ?? p.createdAt)}</td>
                    <td className="m-title">{paymentLabel(p)}</td>
                    <td className="right num" data-label="Montant">{money(p.amountTtc, 'FCFA')}</td>
                    <td data-label="Statut"><span className={`badge ${paymentStatusLabel[p.status][1]}`}>{paymentStatusLabel[p.status][0]}</span></td>
                    <td data-label="Facture">{p.invoiceNumber ? <Link to={`/abonnement/facture/${p.id}`}>{p.invoiceNumber}</Link> : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}

/** Calculateur et paiement d'une période de 6 ou 12 mois (premier paiement, fin d'essai, renouvellement). */
function PeriodCard() {
  const { session, data, now, store } = useData();
  const org = session!.org;
  const [params] = useSearchParams();
  const active = data.vehicles.filter((v) => !v.outOfService).length;
  const tariff = activeTariff(org, now);
  // Fin d'essai : les métiers utilisés pendant l'essai, déjà cochés ; renouvellement : ceux payés.
  const initialMetiers = org.offre ? asMetiers(org.metiersPayes) : asMetiers(org.activites);
  const [billing, setBilling] = useState<PayBilling>(org.billingCycle === 'semestriel' ? 'semestriel' : 'annuel');
  const [vehicles, setVehicles] = useState(Math.max(active, org.paidUntil ? org.vehicleQuota : 0, OFFER.minVehicles));
  const [metiers, setMetiers] = useState<MetierPaye[]>(initialMetiers);
  const [error, setError] = useState<string | null>(null);
  const [fallback, setFallback] = useState(false);
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const online = currentCurrency().onlinePayment;
  const q = inCurrency(checkoutQuote({ vehicles, metiers, billing }, { paidUntil: org.paidUntil ?? null, tariff }, now, SAAS_VAT_RATE));
  const other = offerQuote({ vehicles, metiers, billing: billing === 'annuel' ? 'semestriel' : 'annuel', tariff, now });
  const ttcPerMonth = q.amountTtc / (billing === 'annuel' ? 12 : 6);
  const renewing = !!org.paidUntil;

  useEffect(() => {
    if (params.get('renouveler') === '1') document.getElementById('payer')?.scrollIntoView({ block: 'start' });
  }, [params]);

  const toggle = (m: MetierPaye) => setMetiers((list) => (list.includes(m) ? list.filter((x) => x !== m) : [...list, m]));
  const metierPrice = (m: MetierPaye) => {
    const l = offerQuote({ vehicles, metiers: [m], billing, tariff, now }).lines.find((x) => x.metier === m)!;
    return l.included ? 'inclus' : `+ ${pm(l.unitMonthHt)} HT / mois`;
  };

  async function pay(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const { url } = await store.startCheckout({ kind: 'periode', offre: 'metiers', vehicles, metiers, billing });
      window.location.assign(url);
    } catch (err) {
      const msg = (err as Error).message;
      setError(msg);
      if (/pas encore activé/.test(msg)) setFallback(true);
      setBusy(false);
    }
  }
  async function requestActivation() {
    setError(null);
    try {
      await store.requestSubscription({ plan: q.plan, offre: 'metiers', metiers, kind: 'activation', vehicles: q.vehicles, billing, amount: q.amountTtc, contactPhone: phone || null });
      setFallback(false);
      setError('Demande envoyée : l’équipe Yoon Fleet vous recontacte rapidement.');
    } catch (err) {
      setError((err as Error).message);
    }
  }
  const advisorText = `Bonjour, je souhaite activer Yoon Fleet pour ${q.vehicles} véhicules${metiers.length ? ` (${metiers.map((m) => METIER_PAYE_LABEL[m]).join(', ')})` : ''}, ${BILLING_LABEL[billing]}, ${money(q.amountTtc)} pour ${org.name}.`;

  return (
    <section className="card" aria-labelledby="payer">
      <h2 id="payer">{renewing ? 'Renouveler pour 6 ou 12 mois' : 'Choisir votre durée et payer'}</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Un prix par véhicule, location comprise, plus le forfait de chaque métier ajouté. Payé d’avance pour 6 ou 12 mois : ni relance, ni paiement chaque mois.
        {renewing && org.paidUntil && Date.parse(org.paidUntil) > now.getTime() && <> La nouvelle période commence à votre échéance du {dateLong(org.paidUntil)} : vous ne perdez aucun jour.</>}
      </p>
      <form className="stack" onSubmit={pay}>
        <div className="tabs" role="group" aria-label="Durée">
          <button type="button" aria-pressed={billing === 'annuel'} onClick={() => setBilling('annuel')}>12 mois · le meilleur prix</button>
          <button type="button" aria-pressed={billing === 'semestriel'} onClick={() => setBilling('semestriel')}>6 mois</button>
        </div>
        <div className="grid-2">
          <label className="field">
            Nombre de véhicules
            <input type="number" min={1} max={10000} required value={vehicles} onChange={(e) => setVehicles(Number(e.target.value))} />
            <span className="hint">Vous en avez {active} en service. Minimum facturé : {OFFER.minVehicles} véhicules. {pm(q.lines[0].unitMonthHt)} HT par véhicule et par mois.</span>
          </label>
          <fieldset className="metier-pick">
            <legend>Vos métiers</legend>
            <label className="check"><input type="checkbox" checked disabled /> Location de véhicules <span className="small muted">comprise</span></label>
            {METIERS_PAYES.map((m) => (
              <label key={m} className="check">
                <input type="checkbox" checked={metiers.includes(m)} onChange={() => toggle(m)} /> {METIER_PAYE_LABEL[m]} <span className="small muted">{metierPrice(m)}</span>
              </label>
            ))}
            {vehicles >= OFFER.largeFleetFrom && <span className="hint">À partir de {OFFER.largeFleetFrom} véhicules, chaque métier est à {pm(billing === 'annuel' ? OFFER.metierMonthHtLarge : Math.round(OFFER.metierMonthHtLarge * 1.1))} HT par mois.</span>}
          </fieldset>
        </div>
        <div className="notice quote-box">
          <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', alignItems: 'baseline' }}>
            <span>
              <span className="quote-big">{money(q.amountTtc)}</span>
              <span className="small"> TTC pour {BILLING_WORDS[billing]}</span>
            </span>
            <span className="small">soit {pm(q.perMonthHt)} HT par mois ({money(Math.round(ttcPerMonth))} TTC)</span>
          </div>
          <QuoteLines lines={q.lines} months={billing === 'annuel' ? 12 : 6} />
          <span className="small">
            Total {money(q.amountHt)} HT{q.vat > 0 && <> + TVA {q.vatRate} % : {money(q.vat)}</>} · Période du {dateLong(q.periodStart)} au {dateLong(q.periodEnd)}
          </span>
          <strong className="small">Installation et configuration incluses.</strong>
          {billing === 'semestriel' && other.totalHt / 12 < q.perMonthHt && (
            <span className="small">Sur 12 mois : {pm(other.perMonthHt)} HT par mois, le meilleur prix.</span>
          )}
        </div>
        {q.error && <div className="error">{q.error}</div>}
        <ErrorBox error={error} />
        {(fallback || !online) && (
          <div className="stack">
            <label className="field">
              Téléphone pour vous recontacter (WhatsApp de préférence)
              <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+221 77 000 00 00" />
            </label>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <button type="button" className={online ? 'btn' : 'btn btn-primary'} disabled={!!q.error} onClick={requestActivation}>Envoyer une demande d’activation</button>
              {!online && advisorLink(advisorText) && <a className="btn btn-ghost" target="_blank" rel="noreferrer" href={advisorLink(advisorText)!}>Écrire au conseiller sur WhatsApp</a>}
            </div>
          </div>
        )}
        {online && (
          <>
            <button className="btn btn-primary" disabled={busy || !!q.error}>{busy ? 'Ouverture du paiement…' : `Payer ${money(q.amountTtc)}`}</button>
            <p className="xs muted" style={{ margin: 0 }}>Wave, Orange Money ou carte bancaire. L’abonnement s’active dès la confirmation et la facture est disponible aussitôt.</p>
          </>
        )}
      </form>
    </section>
  );
}

/** En cours de période : ajouter des véhicules ou un métier, au prorata des jours restants. */
function ChangeCard() {
  const { session, now, store, setSession, toast } = useData();
  const org = session!.org;
  const tariff = activeTariff(org, now);
  const paid = asMetiers(org.metiersPayes);
  const [vehicles, setVehicles] = useState(org.vehicleQuota);
  const [metiers, setMetiers] = useState<MetierPaye[]>(paid);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const online = currentCurrency().onlinePayment;
  const changed = vehicles !== org.vehicleQuota || metiers.length !== paid.length || metiers.some((m) => !paid.includes(m));
  const q = useMemo(() => inCurrency(changeQuote({ vehicles, metiers }, {
    paidUntil: org.paidUntil ?? null, billing: org.billingCycle, offre: org.offre, vehicles: org.vehicleQuota, metiers: paid, tariff,
  }, now, SAAS_VAT_RATE)), [vehicles, metiers, org, paid, tariff, now]);
  const toggle = (m: MetierPaye) => setMetiers((list) => (list.includes(m) ? list.filter((x) => x !== m) : [...list, m]));

  async function pay() {
    setError(null);
    setBusy(true);
    try {
      const { url } = await store.startCheckout({ kind: 'ajout', vehicles, metiers });
      window.location.assign(url);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }
  async function tryIt(m: MetierPaye) {
    setError(null);
    try {
      await store.startMetierTrial(m);
      setSession(await store.session());
      toast(`${METIER_PAYE_LABEL[m]} : essai de ${OFFER.metierTrialDays} jours commencé.`);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <section className="card" aria-labelledby="modifier">
      <h2 id="modifier">Modifier pendant la période</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Véhicules ou métier ajoutés : facturés au prorata des jours restants jusqu’au {dateLong(org.paidUntil!)}, sans nouvelle période.
        Une baisse ou l’arrêt d’un métier est pris en compte au renouvellement, sans remboursement ; ses données restent consultables et exportables.
      </p>
      <div className="grid-2">
        <label className="field">
          Nombre de véhicules
          <input type="number" min={1} max={10000} value={vehicles} onChange={(e) => setVehicles(Number(e.target.value))} />
        </label>
        <fieldset className="metier-pick">
          <legend>Métiers</legend>
          {METIERS_PAYES.map((m) => {
            const trial = org.metierTrials?.[m];
            const trying = !paid.includes(m) && trial && Date.parse(trial) > now.getTime();
            return (
              <span key={m} className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
                <label className="check"><input type="checkbox" checked={metiers.includes(m)} onChange={() => toggle(m)} /> {METIER_PAYE_LABEL[m]}</label>
                {trying && <span className="badge badge-muted">Essai jusqu’au {dateLong(trial!)}</span>}
                {!paid.includes(m) && !trial && !metierActive(org, m, now) && (
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => void tryIt(m)}>Essayer {OFFER.metierTrialDays} jours</button>
                )}
              </span>
            );
          })}
        </fieldset>
      </div>
      {changed && (
        <div className="notice quote-box">
          {q.error ? <span>{q.error}</span> : (
            <>
              <span><span className="quote-big">{money(q.amountTtc)}</span><span className="small"> TTC jusqu’au {dateLong(q.periodEnd)}</span></span>
              <span className="small">Nouvelle configuration au prorata : {money(q.baseHt)} HT − configuration actuelle au prorata : {money(q.creditHt)} HT{q.vat > 0 && <> + TVA {q.vatRate} %</>}</span>
            </>
          )}
        </div>
      )}
      <ErrorBox error={error} />
      {changed && !q.error && (online
        ? <button type="button" className="btn btn-primary" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={() => void pay()}>{busy ? 'Ouverture du paiement…' : `Payer l’ajout, ${money(q.amountTtc)}`}</button>
        : <span className="small muted">Dans votre pays, l’ajout se règle avec votre conseiller : écrivez à contact@yoonfleet.com.</span>)}
    </section>
  );
}

/** Offre à part : Flotte d'entreprise, 12 mois, sur devis. */
function EntrepriseCard({ primary }: { primary: boolean }) {
  const { session, data, store } = useData();
  const org = session!.org;
  const [open, setOpen] = useState(false);
  const [vehicles, setVehicles] = useState(Math.max(data.vehicles.length, OFFER.minVehicles));
  const [phone, setPhone] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const q = offerQuote({ offre: 'entreprise', vehicles, billing: 'annuel' });

  async function ask(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      await store.requestSubscription({ plan: 'entreprise', offre: 'entreprise', metiers: [], kind: 'devis', vehicles: q.billedVehicles, billing: 'annuel', amount: q.totalHt, contactPhone: phone || null });
      setOpen(false);
      setMsg('Demande de devis envoyée : l’équipe Yoon Fleet vous recontacte avec le devis et le lien de paiement.');
    } catch (err) {
      setMsg((err as Error).message);
    }
  }

  return (
    <section className="card" aria-labelledby="entreprise">
      <h2 id="entreprise">Flotte d’entreprise</h2>
      <p style={{ margin: 0 }}>
        Véhicules de service mis à disposition de vos employés : demandes validées, carnet de bord, coûts par service et par projet, rapport de contrôle et bilan carbone.
      </p>
      <p style={{ margin: 0 }}>
        <strong className="num">{pm(OFFER.entrepriseVehicleMonthHt)} HT</strong> par véhicule et par mois, contrat de 12 mois, par devis et bon de commande.
        Paramétrage standard inclus. Pilote payant de {OFFER.pilotMonths} mois sur {OFFER.pilotVehicles} véhicules possible, déduit du contrat en cas de signature.
        {org.offre === 'entreprise' && org.paidUntil && <> Votre contrat court jusqu’au {dateLong(org.paidUntil)}.</>}
      </p>
      {msg && <p className="notice" role="status" style={{ margin: 0 }}>{msg}</p>}
      {open ? (
        <form className="stack" onSubmit={ask}>
          <div className="grid-2">
            <label className="field">Nombre de véhicules<input type="number" min={1} max={10000} required value={vehicles} onChange={(e) => setVehicles(Number(e.target.value))} /></label>
            <label className="field">Téléphone pour vous recontacter<input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+221 77 000 00 00" /></label>
          </div>
          <span className="small">Estimation : {pm(q.totalHt)} HT pour 12 mois, {q.billedVehicles} véhicules. Le devis confirme le montant.</span>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <button className="btn btn-primary">Envoyer la demande</button>
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>Annuler</button>
          </div>
        </form>
      ) : (
        <button type="button" className={`btn${primary ? ' btn-primary' : ''}`} style={{ alignSelf: 'flex-start' }} onClick={() => setOpen(true)}>Demander un devis</button>
      )}
    </section>
  );
}

/** Retour de la page de paiement : on vérifie auprès du prestataire jusqu'à la confirmation. */
export function PaymentReturn() {
  const { store, setSession, refresh } = useData();
  const [params] = useSearchParams();
  const id = params.get('paiement') ?? '';
  const cancelled = params.get('annule') === '1';
  const [p, setP] = useState<SubscriptionPayment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    if (!id) return;
    let live = true;
    let timer = 0;
    const check = async (n: number) => {
      try {
        const r = await store.confirmPayment(id);
        if (!live) return;
        setP(r);
        setTries(n);
        if (r.status === 'payee') {
          setSession(await store.session());
          await refresh();
        } else if (r.status === 'en_attente' && !cancelled && n < 40) timer = window.setTimeout(() => void check(n + 1), 3000);
      } catch (e) {
        if (live) setError((e as Error).message);
      }
    };
    void check(0);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [id, cancelled, store, setSession, refresh]);

  return (
    <section className="card" style={{ maxWidth: 560, margin: '24px auto' }}>
      <h1 style={{ margin: 0 }}>Paiement de l’abonnement</h1>
      <ErrorBox error={error} />
      {!p && !error && <p>Vérification du paiement…</p>}
      {p?.status === 'payee' && (
        <>
          <p style={{ margin: 0 }}>
            <strong>Merci, paiement reçu.</strong>{' '}
            {p.item === 'ajout'
              ? <>Votre ajout est actif jusqu’à la fin de la période, le {p.periodEnd ? dateLong(p.periodEnd) : '—'}.</>
              : <>Votre abonnement de {BILLING_WORDS[p.billing]} est actif pour {p.vehicles} véhicules, du {p.periodStart ? dateLong(p.periodStart) : '—'} au {p.periodEnd ? dateLong(p.periodEnd) : '—'}.</>}
          </p>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <Link className="btn btn-primary" to="/">Retour à l’accueil</Link>
            <Link className="btn" to={`/abonnement/facture/${p.id}`}>Voir la facture {p.invoiceNumber}</Link>
          </div>
        </>
      )}
      {p?.status === 'en_attente' && (
        <p style={{ margin: 0 }}>
          {cancelled
            ? 'Paiement interrompu. Rien n’a été débité.'
            : tries >= 40
              ? 'Le paiement n’est pas encore confirmé. S’il a été débité, l’abonnement s’activera dès la confirmation : revenez sur cette page dans quelques minutes.'
              : 'En attente de la confirmation du paiement. Si on vous le demande, validez sur votre téléphone (Wave, Orange Money)…'}
        </p>
      )}
      {(p?.status === 'annulee' || p?.status === 'echouee') && <p style={{ margin: 0 }}>Le paiement n’a pas abouti. Rien n’a été débité.</p>}
      {p && p.status !== 'payee' && <Link className="btn" to="/abonnement">Retour à l’abonnement</Link>}
    </section>
  );
}

/** Mode démo : imite la page du prestataire de paiement. */
export function TestCheckout() {
  const { store } = useData();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const id = params.get('paiement') ?? '';
  const [p, setP] = useState<SubscriptionPayment | null>(null);
  useEffect(() => void store.confirmPayment(id).then(setP).catch(() => setP(null)), [store, id]);
  if (!store.simulatePayment) return <p className="notice">Page réservée à la démonstration.</p>;
  const go = async (paid: boolean) => {
    await store.simulatePayment!(id, paid);
    nav(`/abonnement/retour?paiement=${id}${paid ? '' : '&annule=1'}`);
  };
  return (
    <section className="card" style={{ maxWidth: 480, margin: '24px auto' }}>
      <span className="badge badge-muted" style={{ alignSelf: 'flex-start' }}>Démonstration : aucun argent réel</span>
      <h1 style={{ margin: 0 }}>Page de paiement</h1>
      {p && <p style={{ margin: 0 }}>{paymentLabel(p)} : <strong>{money(p.amountTtc, 'FCFA')}</strong></p>}
      <p className="small muted" style={{ margin: 0 }}>En production, c’est ici la page sécurisée du prestataire, avec Wave, Orange Money et carte bancaire.</p>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <button className="btn btn-primary" onClick={() => void go(true)}>Payer avec Wave</button>
        <button className="btn btn-ghost" onClick={() => void go(false)}>Annuler</button>
      </div>
    </section>
  );
}

/** Facture d'abonnement émise par Yoon Fleet au loueur. */
export function SaasInvoicePage() {
  const { id } = useParams();
  const { session } = useData();
  const { payments } = usePayments();
  const p = payments.find((x) => x.id === id);
  const org = session!.org;
  const c = org.contract ?? {};
  if (!p) return <div className="card"><p>Facture introuvable.</p><Link to="/abonnement">Retour à l’abonnement</Link></div>;
  if (!p.invoiceNumber) return <div className="card"><p>Ce paiement n’a pas de facture : il n’a pas abouti.</p><Link to="/abonnement">Retour</Link></div>;
  const period = `Période du ${dateLong(p.periodStart!)} au ${dateLong(p.periodEnd!)}`;
  const duration = p.item === 'ajout' ? 'ajout au prorata des jours restants' : `durée : ${BILLING_WORDS[p.billing]}`;
  const legacy = !p.lines?.length;
  const offre: Offre = p.offre ?? 'metiers';
  return (
    <>
      <header className="page-head no-print">
        <div>
          <span className="small muted"><Link to="/abonnement">Abonnement</Link></span>
          <h1>Facture {p.invoiceNumber}</h1>
        </div>
        <button className="btn btn-dark" onClick={() => window.print()}>Imprimer ou enregistrer en PDF</button>
      </header>
      <article className="paper">
        <header className="ct-head">
          <div className="ct-brand">
            <Logo size={44} />
            <div>
              <div className="ct-org">{SAAS_ISSUER.name}</div>
              <div className="ct-small">{SAAS_ISSUER.website}<br />{SAAS_ISSUER.email}</div>
            </div>
          </div>
          <div className="ct-title">
            <div>Facture</div>
            <strong>N° {p.invoiceNumber}</strong>
            <div className="ct-small">Émise le {dateLong(p.paidAt!)}<br />Payée le {dateLong(p.paidAt!)}</div>
          </div>
        </header>
        <div className="ct-grid">
          <section>
            <h3>Facturé à</h3>
            <div style={{ fontWeight: 600 }}>{c.legalName || org.name}</div>
            <div className="ct-small">{[c.address, c.city].filter(Boolean).join(', ')}{c.registration && <><br />{c.registration}</>}{c.email && <><br />{c.email}</>}</div>
          </section>
          <section>
            <h3>Paiement</h3>
            <dl className="ct-dl"><dt>Moyen</dt><dd>En ligne ({({ bictorys: 'Bictorys', paydunya: 'PayDunya', simulation: 'démonstration' } as Record<string, string>)[p.provider] ?? p.provider})</dd><dt>Statut</dt><dd>Payée</dd></dl>
          </section>
        </div>
        <table className="ct-table">
          <thead><tr><th>Désignation</th><th className="right">Montant HT</th></tr></thead>
          <tbody>
            <tr><td colSpan={2}><strong>{offre === 'entreprise' ? 'Yoon Fleet, flotte d’entreprise' : 'Abonnement Yoon Fleet'}</strong> · {period} ({duration})</td></tr>
            {legacy ? (
              <tr><td>{paymentLabel(p)}</td><td className="right">{money(p.baseHt, 'FCFA')}</td></tr>
            ) : (
              p.lines!.map((l) => (
                <tr key={`${l.kind}-${l.metier ?? ''}`}>
                  <td>
                    {l.kind === 'mise_en_service' ? 'Mise en service : incluse' : l.label}
                    {l.kind === 'vehicule' && ` : ${l.qty} × ${money(l.unitMonthHt, 'FCFA')} × ${l.months} mois`}
                    {l.kind === 'metier' && (l.included ? ' : inclus' : ` : ${money(l.unitMonthHt, 'FCFA')} × ${l.months} mois`)}
                    {p.item === 'ajout' && l.kind !== 'mise_en_service' && ', au prorata'}
                  </td>
                  <td className="right">{l.kind === 'mise_en_service' || l.included ? 'Incluse' : money(l.totalHt, 'FCFA')}</td>
                </tr>
              ))
            )}
            {p.creditHt > 0 && (
              <tr><td>{p.item === 'ajout' ? 'Déduction : configuration déjà payée, au prorata' : 'Déduction : période précédente payée'}</td><td className="right">−{money(p.creditHt, 'FCFA')}</td></tr>
            )}
          </tbody>
        </table>
        <table className="ct-table ct-money" style={{ width: '55%', marginLeft: 'auto' }}>
          <tbody>
            <tr><td>Total HT</td><td>{money(p.amountHt, 'FCFA')}</td></tr>
            <tr><td>{p.vatRate ? `TVA ${p.vatRate} %` : 'TVA'}</td><td>{p.vatRate ? money(p.vat, 'FCFA') : 'Non applicable'}</td></tr>
            <tr className="ct-total"><td>Total payé</td><td>{money(p.amountTtc, 'FCFA')}</td></tr>
          </tbody>
        </table>
        <p className="ct-legal" style={{ marginTop: 'auto' }}>
          {SAAS_ISSUER.name} est édité par {SAAS_ISSUER.legalName}, {SAAS_ISSUER.address} · {SAAS_ISSUER.registration}{!p.vatRate && ' · TVA non applicable.'}
        </p>
      </article>
    </>
  );
}

/** Conditions générales d'abonnement (dans l'application : les prix ne sont pas publics). */
export function SubscriptionTerms() {
  const p = (n: number) => `${money(n, 'FCFA')} HT`;
  return (
    <>
      <header className="page-head">
        <div>
          <span className="small muted"><Link to="/abonnement">Abonnement</Link></span>
          <h1>Conditions d’abonnement</h1>
        </div>
        <button className="btn no-print" onClick={() => window.print()}>Imprimer</button>
      </header>
      <article className="card terms">
        <p className="small muted" style={{ margin: 0 }}>En vigueur au 2 janvier 2027.</p>
        <h2>1. Prix</h2>
        <p>
          L’abonnement se compose d’un prix par véhicule, location comprise, compté une seule fois quel que soit son usage, et d’un forfait pour chaque métier
          ajouté. Sur 12 mois : {p(OFFER.vehicleMonthHt)} par véhicule et par mois ; métier Chauffeurs VTC {p(OFFER.metierMonthHt.vtc)} par mois ; métier
          Excursions et navettes {p(OFFER.metierMonthHt.tourisme)} par mois ; à partir du {OFFER.largeFleetFrom}e véhicule, {p(OFFER.metierMonthHtLarge)} par
          mois pour chaque métier. Sur 6 mois, ces prix sont majorés de {Math.round(OFFER.semestrielMarkup * 100)} %. Minimum facturé : {OFFER.minVehicles} véhicules.
          Au-delà de {OFFER.quoteLimit} véhicules, l’abonnement se fait sur devis.
        </p>
        <p>
          Flotte d’entreprise (offre à part, non cumulable avec les métiers) : {p(OFFER.entrepriseVehicleMonthHt)} par véhicule et par mois, contrat de 12 mois,
          par devis et bon de commande. Un pilote payant de {OFFER.pilotMonths} mois sur {OFFER.pilotVehicles} véhicules est possible ; il est déduit du contrat
          en cas de signature. Le paramétrage standard est inclus ; la formation sur site fait l’objet d’un devis.
        </p>
        <p><strong>Mise en service (installation et configuration) : incluse</strong>, pour toutes les offres et toutes les durées.</p>
        <p>Les prix s’entendent hors taxes ; la TVA de {SAAS_VAT_RATE} % s’ajoute. Dans les pays sans paiement en ligne, les montants sont convertis dans la monnaie du compte.</p>
        <h2>2. Durée et paiement</h2>
        <p>
          L’abonnement est payé d’avance pour 6 ou 12 mois, en une seule fois, par Wave, Orange Money ou carte bancaire. Il n’existe pas de paiement mensuel.
          La période commence le jour du paiement, ou à l’échéance en cours en cas de renouvellement, et dure exactement 6 ou 12 mois. Les métiers payés ont la même échéance.
        </p>
        <h2>3. Changements pendant la période</h2>
        <p>
          Des véhicules ou un métier ajoutés sont facturés au prorata des jours restants jusqu’à l’échéance, sans nouvelle période. Une baisse du nombre de
          véhicules ou l’arrêt d’un métier prennent effet au renouvellement, sans remboursement ; les données du métier arrêté restent consultables et exportables.
          Après l’essai gratuit, un nouveau métier peut s’essayer {OFFER.metierTrialDays} jours, une seule fois.
        </p>
        <h2>4. Renouvellement et échéance</h2>
        <p>
          Des rappels sont envoyés par e-mail 30, 15 et 3 jours avant l’échéance, avec le lien de paiement. Sans renouvellement, l’accès est suspendu après un
          délai de grâce de 7 jours ; les données restent conservées, consultables et exportables, et ne sont jamais supprimées.
        </p>
        <h2>5. Arrêt anticipé</h2>
        <p>Un abonnement arrêté avant son échéance n’est pas remboursé ; l’accès complet reste ouvert jusqu’à la fin de la période payée.</p>
        <p className="ct-legal">{SAAS_ISSUER.name} est édité par {SAAS_ISSUER.legalName}, {SAAS_ISSUER.address} · {SAAS_ISSUER.registration} · {SAAS_ISSUER.email}</p>
      </article>
    </>
  );
}
