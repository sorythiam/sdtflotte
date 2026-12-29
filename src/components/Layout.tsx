import { vtcBalance } from '../domain/vtc';
import { Copilot } from './Copilot';
import { Tour } from './Tour';
import { FeedbackDialog } from './FeedbackDialog';
import { AccountMenu } from './AccountMenu';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { alertsFor, buildAlerts } from '../domain/alerts';
import type { DemoStore } from '../data/demoStore';
import { leavePublicDemo, publicDemoRequested, useData } from '../state/DataContext';
import { bottomKeys, icons, sectionOf, visibleTabs, type Section } from './nav';
import { useMetier } from '../state/useMetier';
import { requestQueues } from '../domain/fleetInterne';
import { Logo, Wordmark } from './ui';
import { LockScreen, SubscriptionBanner } from './SubscriptionBanner';
import { subscriptionStatus, vtcModuleActive } from '../domain/saas';

const planLabel = { essentiel: 'Essentiel', pro: 'Pro', entreprise: 'Entreprise' };
/** Sections de la barre du bas sur téléphone ; les autres vont dans « Plus ». */

export function Layout() {
  const { session, store, setSession, data, now, refresh, toast, offline, outboxCount, syncNow } = useData();
  const nav = useNavigate();
  const { pathname } = useLocation();
  const [sheet, setSheet] = useState(false);
  const alerts = useMemo(() => (session && session.role !== 'employe' ? alertsFor(buildAlerts({ ...data, plans: data.maintenance_plans, declarations: data.deposit_declarations, drivers: data.drivers, fuel: { expenses: data.expenses, cards: data.fuel_cards }, sorties: { departures: data.departures, bookings: data.departure_bookings, payments: data.departure_payments, invoices: data.invoices }, vtc: session && !vtcModuleActive(session.org, now) ? undefined : { contracts: data.vtc_contracts, payments: data.vtc_payments, expenses: data.expenses, drivers: data.drivers, adjustments: data.vtc_adjustments } }, now), session.role) : []), [data, now, session]);
  useEffect(() => setSheet(false), [pathname]);
  useEffect(() => {
    if (!sheet) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setSheet(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sheet]);
  if (!session) return null;

  const role = session.role;
  const mode = session.org.fleetMode ?? 'location';
  const q = mode === 'interne' ? requestQueues(data.vehicle_requests, role, session.userId, data.org_units) : null;
  const pendingVehicleRequests = q ? q.toDecide.length + q.toAssign.length : 0;
  const urgent = alerts.filter((a) => a.level === 'urgent').length;
  const pendingRequests = role === 'admin' || role === 'direction' || role === 'agent' ? data.bookingRequests.filter((r) => r.status === 'nouvelle').length : 0;
  const { org } = session;
  const trialDays = org.trialEndsAt && !org.paidUntil ? Math.ceil((Date.parse(org.trialEndsAt) - now.getTime()) / 86400000) : null;
  // Onglets : l'onglet actif est ramené au centre ; un fondu au bord indique qu'il en reste.
  const subnavRef = useRef<HTMLElement>(null);
  const [subMore, setSubMore] = useState(false);
  const checkSubnav = () => {
    const n = subnavRef.current;
    setSubMore(!!n && n.scrollWidth - n.clientWidth - n.scrollLeft > 8);
  };
  useEffect(() => {
    const n = subnavRef.current;
    const on = n?.querySelector<HTMLElement>('a.active, a[aria-current="page"]');
    if (n && on) n.scrollLeft = on.offsetLeft - (n.clientWidth - on.offsetWidth) / 2;
    checkSubnav();
  }, [pathname]);
  const { sections: menuAll, principal, visible: metiers } = useMetier();
  const locked = store.mode === 'supabase' && subscriptionStatus(org, now).state === 'bloque' && !/^\/(abonnement|parametres)(\/|$)/.test(pathname);

  const sections = menuAll.filter((s) => visibleTabs(s, role, mode).length > 0);
  const current = sectionOf(pathname, menuAll);
  const BOTTOM = bottomKeys(principal);
  const tabs = visibleTabs(current, role, mode);
  // Un onglet porte déjà le nom de la page : le grand titre identique est masqué à l'écran
  // (gardé pour les lecteurs d'écran), le contenu remonte d'une ligne.
  const tabLabels = tabs.length > 1 ? tabs.map((t) => t.label).join('|') : '';
  useEffect(() => {
    const main = document.getElementById('contenu');
    if (!main) return;
    const labels = tabLabels ? tabLabels.split('|') : [];
    const mark = () => {
      main.querySelectorAll('.page-head h1').forEach((h) => {
        const dup = labels.includes((h.textContent ?? '').trim());
        h.classList.toggle('title-dup', dup);
        h.closest('.page-head')?.classList.toggle('page-head-dup', dup);
      });
    };
    mark();
    const mo = new MutationObserver(mark);
    mo.observe(main, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, [tabLabels, pathname]);
  const bottom = sections.filter((s) => BOTTOM.includes(s.key));
  const more = sections.filter((s) => !BOTTOM.includes(s.key));
  const moreActive = more.some((s) => s.key === current.key);

  // Menu VTC : chauffeurs qui n'ont pas encore versé ce qui est attendu aujourd'hui.
  const unpaid = principal === 'vtc'
    ? data.vtc_contracts.filter((c) => c.status === 'actif' || c.status === 'suspendu').map((c) => vtcBalance(c, data.vtc_payments, data.expenses, now, data.vtc_adjustments)).filter((b) => b.todayDue > 0 && b.paidToday < b.todayDue).length
    : 0;
  const badge = (kind?: 'alerts' | 'requests' | 'vrequests' | 'unpaid') => {
    if (kind === 'unpaid' && unpaid > 0)
      return <span className="nav-count" aria-label={`${unpaid} chauffeur(s) n’ont pas encore versé aujourd’hui`}>{unpaid}</span>;
    if (kind === 'vrequests' && pendingVehicleRequests > 0)
      return <span className="nav-count" aria-label={`${pendingVehicleRequests} demande(s) de véhicule à traiter`}>{pendingVehicleRequests}</span>;
    if (kind === 'alerts' && alerts.length > 0)
      return (
        <span className={`nav-count${urgent ? ' urgent' : ''}`} aria-label={`${alerts.length} alerte(s), dont ${urgent} urgente(s)`}>
          {urgent || alerts.length}
        </span>
      );
    if (kind === 'requests' && pendingRequests > 0)
      return <span className="nav-count" aria-label={`${pendingRequests} demande(s) en ligne à traiter`}>{pendingRequests}</span>;
    return null;
  };
  const isActive = (s: Section) => s.key === current.key;
  const first = (s: Section) => visibleTabs(s, role, mode)[0].to;

  async function logout() {
    await store.signOut();
    setSession(null);
    nav('/?connexion=1');
  }
  async function resetDemo() {
    await (store as unknown as DemoStore).reset();
    await refresh();
    toast('Données d’exemple rechargées');
  }

  const orgLogo = org.contract?.logo ?? null;
  const [staff, setStaff] = useState(false);
  const [askFeedback, setAskFeedback] = useState(false);
  useEffect(() => {
    let live = true;
    store.isPlatformStaff().then((ok) => live && setStaff(ok)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [store, session.userEmail]);
  const planLine = (
    <>
      Formule {planLabel[org.plan]} · {data.vehicles.length}/{org.vehicleQuota} véhicules
      {trialDays !== null && trialDays >= 0 && <> · essai : {trialDays} jour{trialDays > 1 ? 's' : ''}</>}
    </>
  );
  const menu = (
    <AccountMenu
      email={session.userEmail}
      role={role}
      orgName={org.name}
      planLine={planLine}
      staff={staff}
      demo={store.mode === 'demo'}
      onFeedback={() => { setSheet(false); setAskFeedback(true); }}
      onLogout={() => void logout()}
      onResetDemo={() => void resetDemo()}
    />
  );
  // Cloche : mène aux alertes de l'accueil.
  const goAlerts = () => window.setTimeout(() => document.getElementById('alertes')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  const bell = (
    <NavLink to="/" className="bell" data-tour="alertes" onClick={goAlerts} aria-label={alerts.length ? `Alertes : ${alerts.length}, dont ${urgent} urgente(s)` : 'Alertes : aucune'} title="Alertes">
      {icons.bell}
      {alerts.length > 0 && <span className={`bell-count${urgent ? ' urgent' : ''}`} aria-hidden="true">{urgent || alerts.length}</span>}
    </NavLink>
  );

  return (
    <div className="shell">
      <a className="skip" href="#contenu">Aller au contenu</a>
      {askFeedback && <FeedbackDialog onClose={() => setAskFeedback(false)} />}

      {/* Ordinateur : barre latérale fixe */}
      <aside className="side no-print">
        <div className="brand">
          <Logo />
          <Wordmark />
        </div>
        <div className="org-brand" title={org.name}>
          {orgLogo && <img src={orgLogo} alt="" />}
          <span className="org-brand-name">{org.name}</span>
        </div>
        <nav className="nav" aria-label="Navigation principale">
          {sections.map((s) => (
            <Link key={s.key} to={first(s)} data-tour={`nav-${s.key}`} className={isActive(s) ? 'active' : undefined} aria-current={isActive(s) ? 'page' : undefined} title={s.label}>
              <span className="nav-label">
                {s.icon}
                {s.label}
              </span>
              {badge(s.badge)}
            </Link>
          ))}
          {metiers && (role === 'admin' || role === 'direction') && (
            <NavLink to="/parametres/activites" className="nav-add">
              <span className="nav-label"><span aria-hidden="true" className="nav-add-plus">+</span>Ajouter une activité</span>
            </NavLink>
          )}
        </nav>
        <div className="side-foot">
          <span>{planLine}</span>
          <span className="copyright">© {new Date().getFullYear()} Yoon Fleet</span>
        </div>
      </aside>

      <div className="main-col">
        {/* Téléphone : barre du haut fixe */}
        <header className="topbar no-print">
          <NavLink to="/" className="topbar-brand" aria-label="Accueil">
            <Logo />
          </NavLink>
          <span className="topbar-title">{current.label}</span>
          {orgLogo && <img className="topbar-org" src={orgLogo} alt={org.name} />}
          {!locked && <Copilot variant="top" />}
          {bell}
          {menu}
        </header>

        {/* Ordinateur et tablette : barre du compte en haut à droite */}
        <header className="userbar no-print">
          {bell}
          <button type="button" className="userbar-avis" onClick={() => setAskFeedback(true)}>
            {icons.chat}
            <span>Votre avis</span>
          </button>
          {menu}
        </header>

        {/* Onglets de la section, fixes en haut au défilement */}
        {tabs.length > 1 && (
          <nav ref={subnavRef} className="subnav no-print" data-more={subMore || undefined} onScroll={checkSubnav} aria-label={`Rubriques ${current.label}`}>
            {tabs.map((t) => (
              <NavLink key={t.to} to={t.to} end={tabs.some((o) => o.to !== t.to && o.to.startsWith(t.to + '/'))} className={({ isActive }) => (isActive || t.match?.some((m) => pathname === m || pathname.startsWith(m + '/')) ? 'active' : undefined)}>
                {t.label}
                {badge(t.badge)}
              </NavLink>
            ))}
          </nav>
        )}

        <main className="main" id="contenu">
          {store.mode === 'demo' && (
            <div className="notice no-print">
              <strong>Mode démo.</strong> Les données sont fictives et restent dans ce navigateur.
              {publicDemoRequested() && <> <button type="button" className="btn btn-sm btn-ghost" onClick={leavePublicDemo}>Quitter la démo</button></>}
            </div>
          )}
          {(offline || outboxCount > 0) && (
            <div className={`sync-banner no-print${offline ? ' off' : ''}`} role="status">
              <span>
                {offline ? <strong>Hors connexion.</strong> : null}{' '}
                {offline && 'Vous voyez les données de la dernière synchronisation. Les états des lieux restent possibles et sont gardés sur le téléphone. '}
                {outboxCount > 0 && <>{outboxCount} état{outboxCount > 1 ? 's' : ''} des lieux en attente d’envoi.</>}
              </span>
              {!offline && outboxCount > 0 && <button className="btn btn-sm" onClick={() => void syncNow()}>Envoyer maintenant</button>}
            </div>
          )}
          <SubscriptionBanner org={org} role={role} now={now} />
          {locked ? (
            <LockScreen org={org} role={role} />
          ) : (
            <Suspense fallback={<div className="page-loading" role="status" aria-label="Chargement" />}>
              <Outlet />
            </Suspense>
          )}
        </main>
        {!locked && <Copilot />}
        {!locked && <Tour />}
      </div>

      {/* Téléphone : barre du bas */}
      <nav className="bottombar no-print" aria-label="Navigation principale">
        {bottom.map((s) => (
          <Link key={s.key} to={first(s)} data-tour={`nav-${s.key}`} className={isActive(s) ? 'active' : undefined} aria-current={isActive(s) ? 'page' : undefined}>
            <span className="bb-icon">
              {s.icon}
              {badge(s.badge)}
            </span>
            <span>{s.short ?? s.label}</span>
          </Link>
        ))}
        <button type="button" className={moreActive || sheet ? 'active' : undefined} aria-expanded={sheet} aria-controls="plus" onClick={() => setSheet((v) => !v)}>
          <span className="bb-icon">{icons.more}</span>
          <span>Plus</span>
        </button>
      </nav>

      {sheet && (
        <div className="sheet-backdrop no-print" onClick={() => setSheet(false)}>
          <div className="sheet" id="plus" role="dialog" aria-label="Plus" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-grip" aria-hidden="true" />
            <nav className="sheet-nav" aria-label="Autres rubriques">
              {more.map((s) => (
                <Link key={s.key} to={first(s)} className={isActive(s) ? 'active' : undefined} aria-current={isActive(s) ? 'page' : undefined}>
                  {s.icon}
                  <span>{s.label}</span>
                  {badge(s.badge)}
                </Link>
              ))}
              {metiers && (role === 'admin' || role === 'direction') && (
                <NavLink to="/parametres/activites"><span aria-hidden="true" className="nav-add-plus">+</span><span>Ajouter une activité</span></NavLink>
              )}
            </nav>
          </div>
        </div>
      )}
    </div>
  );
}
