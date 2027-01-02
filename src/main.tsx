import { useMetier } from './state/useMetier';
import { lazy, StrictMode, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { inject } from '@vercel/analytics';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Login } from './pages/Login';
import { Trial, trialRedirectTarget } from './pages/Trial';
import { hasNewSpace } from './lib/newSpace';
import { Landing } from './pages/Landing';
import { NewPassword } from './pages/NewPassword';
import { MetierGate, VtcGate } from './components/VtcGate';
import { DataProvider, useData } from './state/DataContext';
// Polices hébergées avec l'application (pas d'appel à Google Fonts) : jeu latin seulement.
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import '@fontsource/archivo/latin-600.css';
import '@fontsource/archivo/latin-700.css';
import '@fontsource/archivo/latin-800.css';
import './styles/app.css';

// Après une mise en ligne, un onglet resté ouvert demande des fichiers de l'ancienne version,
// qui n'existent plus : la page restait blanche. On recharge alors une fois pour prendre la nouvelle.
window.addEventListener('vite:preloadError', (event) => {
  const key = 'yoonfleet-reloaded-at';
  const last = Number(sessionStorage.getItem(key) ?? 0);
  if (Date.now() - last < 60_000) return; // déjà rechargé il y a moins d'une minute : on n'insiste pas
  event.preventDefault();
  sessionStorage.setItem(key, String(Date.now()));
  window.location.reload();
});
// Pages chargées à la demande : premier affichage plus rapide sur un petit téléphone en 3G.
const pages = {
  Clients: () => import('./pages/Clients'),
  FleetHome: () => import('./pages/FleetHome'),
  FleetRequests: () => import('./pages/FleetRequests'),
  Logbook: () => import('./pages/Logbook'),
  Units: () => import('./pages/Units'),
  FleetCosts: () => import('./pages/FleetCosts'),
  VehicleDetail: () => import('./pages/VehicleDetail'),
  Drivers: () => import('./pages/Drivers'),
  Vtc: () => import('./pages/Vtc'),
  VtcDetail: () => import('./pages/VtcDetail'),
  VtcContractPaper: () => import('./pages/VtcContractPaper'),
  Owners: () => import('./pages/Owners'),
  DriverDetail: () => import('./pages/DriverDetail'),
  Insights: () => import('./components/Insights'),
  AuditLog: () => import('./pages/AuditLog'),
  ClientDetail: () => import('./pages/ClientDetail'),
  Team: () => import('./pages/Team'),
  Settings: () => import('./pages/Settings'),
  Reports: () => import('./pages/Reports'),
  Contract: () => import('./pages/Contract'),
  PublicBooking: () => import('./pages/PublicBooking'),
  ClientPortal: () => import('./pages/ClientPortal'),
  DriverPortal: () => import('./pages/DriverPortal'),
  PublicExcursions: () => import('./pages/PublicExcursions'),
  BookingRequests: () => import('./pages/BookingRequests'),
  Expenses: () => import('./pages/Expenses'),
  Fuel: () => import('./pages/Fuel'),
  ControlReport: () => import('./pages/ControlReport'),
  Layout: () => import('./components/Layout'),
  Dashboard: () => import('./pages/Dashboard'),
  StaffConsole: () => import('./pages/StaffConsole'),
  Carbon: () => import('./pages/Carbon'),
  ComplaintPaper: () => import('./pages/ComplaintPaper'),
  Fines: () => import('./pages/Fines'),
  FineProof: () => import('./pages/FineProof'),
  Departures: () => import('./pages/Departures'),
  DeparturePlanning: () => import('./pages/DeparturePlanning'),
  Invoices: () => import('./pages/Invoices'),
  InvoicePage: () => import('./pages/Invoice'),
  InspectionPage: () => import('./pages/InspectionPage'),
  Maintenance: () => import('./pages/Maintenance'),
  Planning: () => import('./pages/Planning'),
  Rates: () => import('./pages/Rates'),
  ReservationDetail: () => import('./pages/ReservationDetail'),
  Reservations: () => import('./pages/Reservations'),
  Vehicles: () => import('./pages/Vehicles'),
  Quotes: () => import('./pages/Quotes'),
  Subscription: () => import('./pages/Subscription'),
  QuotePage: () => import('./pages/QuotePage'),
  GroupPage: () => import('./pages/GroupPage'),
  PlatformConsole: () => import('./pages/PlatformConsole'),
  Profitability: () => import('./pages/Profitability'),
};
const Clients = lazy(() => pages.Clients().then((m) => ({ default: m.Clients })));
const FleetHome = lazy(() => pages.FleetHome().then((m) => ({ default: m.FleetHome })));
const FleetRequests = lazy(() => pages.FleetRequests().then((m) => ({ default: m.FleetRequests })));
const Logbook = lazy(() => pages.Logbook().then((m) => ({ default: m.Logbook })));
const Units = lazy(() => pages.Units().then((m) => ({ default: m.Units })));
const FleetCosts = lazy(() => pages.FleetCosts().then((m) => ({ default: m.FleetCosts })));
const VehicleDetail = lazy(() => pages.VehicleDetail().then((m) => ({ default: m.VehicleDetail })));
const Drivers = lazy(() => pages.Drivers().then((m) => ({ default: m.Drivers })));
const Vtc = lazy(() => pages.Vtc().then((m) => ({ default: m.Vtc })));
const VtcDetail = lazy(() => pages.VtcDetail().then((m) => ({ default: m.VtcDetail })));
const VtcContractPaper = lazy(() => pages.VtcContractPaper().then((m) => ({ default: m.VtcContractPaper })));
const Owners = lazy(() => pages.Owners().then((m) => ({ default: m.Owners })));
const OwnerDetail = lazy(() => pages.Owners().then((m) => ({ default: m.OwnerDetail })));
const InsightsPage = lazy(() => pages.Insights().then((m) => ({ default: m.InsightsPage })));
const DriverDetail = lazy(() => pages.DriverDetail().then((m) => ({ default: m.DriverDetail })));
const AuditLog = lazy(() => pages.AuditLog().then((m) => ({ default: m.AuditLog })));
const ClientDetail = lazy(() => pages.ClientDetail().then((m) => ({ default: m.ClientDetail })));
const Team = lazy(() => pages.Team().then((m) => ({ default: m.Team })));
const Settings = lazy(() => pages.Settings().then((m) => ({ default: m.Settings })));
const Reports = lazy(() => pages.Reports().then((m) => ({ default: m.Reports })));
const Contract = lazy(() => pages.Contract().then((m) => ({ default: m.Contract })));
const PublicBooking = lazy(() => pages.PublicBooking().then((m) => ({ default: m.PublicBooking })));
const ClientPortal = lazy(() => pages.ClientPortal().then((m) => ({ default: m.ClientPortal })));
const PublicExcursions = lazy(() => pages.PublicExcursions().then((m) => ({ default: m.PublicExcursions })));
const DriverPortal = lazy(() => pages.DriverPortal().then((m) => ({ default: m.DriverPortal })));
const BookingRequests = lazy(() => pages.BookingRequests().then((m) => ({ default: m.BookingRequests })));
const Expenses = lazy(() => pages.Expenses().then((m) => ({ default: m.Expenses })));
const Fuel = lazy(() => pages.Fuel().then((m) => ({ default: m.Fuel })));
const Fines = lazy(() => pages.Fines().then((m) => ({ default: m.Fines })));
const FineProof = lazy(() => pages.FineProof().then((m) => ({ default: m.FineProof })));
const ComplaintPaper = lazy(() => pages.ComplaintPaper().then((m) => ({ default: m.ComplaintPaper })));
// Coquille de l'application chargée après connexion : la page d'accueil et le formulaire d'essai n'en ont pas besoin.
const Layout = lazy(() => pages.Layout().then((m) => ({ default: m.Layout })));
const Welcome = lazy(() => import('./pages/Welcome').then((m) => ({ default: m.Welcome })));
const Dashboard = lazy(() => pages.Dashboard().then((m) => ({ default: m.Dashboard })));
const VtcHome = lazy(() => import('./components/VtcHome').then((m) => ({ default: m.VtcHome })));
/** Accueil : celui du métier principal (VTC : les versements du jour). */
function Home() {
  const { principal } = useMetier();
  return principal === 'vtc' ? <VtcHome /> : <Dashboard />;
}
const StaffConsole = lazy(() => pages.StaffConsole().then((m) => ({ default: m.StaffConsole })));
const Carbon = lazy(() => pages.Carbon().then((m) => ({ default: m.Carbon })));
const ControlReportPage = lazy(() => pages.ControlReport().then((m) => ({ default: m.ControlReportPage })));
const DeparturePlanning = lazy(() => pages.DeparturePlanning().then((m) => ({ default: m.DeparturePlanning })));
const Departures = lazy(() => pages.Departures().then((m) => ({ default: m.Departures })));
const DeparturePage = lazy(() => pages.Departures().then((m) => ({ default: m.DeparturePage })));
const DepartureSheet = lazy(() => pages.Departures().then((m) => ({ default: m.DepartureSheet })));
const HotelStatements = lazy(() => pages.Departures().then((m) => ({ default: m.HotelStatements })));
const Invoices = lazy(() => pages.Invoices().then((m) => ({ default: m.Invoices })));
const InvoicePage = lazy(() => pages.InvoicePage().then((m) => ({ default: m.InvoicePage })));
const InspectionPage = lazy(() => pages.InspectionPage().then((m) => ({ default: m.InspectionPage })));
const Maintenance = lazy(() => pages.Maintenance().then((m) => ({ default: m.Maintenance })));
const Planning = lazy(() => pages.Planning().then((m) => ({ default: m.Planning })));
const Rates = lazy(() => pages.Rates().then((m) => ({ default: m.Rates })));
const ReservationDetail = lazy(() => pages.ReservationDetail().then((m) => ({ default: m.ReservationDetail })));
const Reservations = lazy(() => pages.Reservations().then((m) => ({ default: m.Reservations })));
const Vehicles = lazy(() => pages.Vehicles().then((m) => ({ default: m.Vehicles })));
const Subscription = lazy(() => pages.Subscription().then((m) => ({ default: m.Subscription })));
const PaymentReturn = lazy(() => pages.Subscription().then((m) => ({ default: m.PaymentReturn })));
const TestCheckout = lazy(() => pages.Subscription().then((m) => ({ default: m.TestCheckout })));
const SaasInvoicePage = lazy(() => pages.Subscription().then((m) => ({ default: m.SaasInvoicePage })));
const SubscriptionTerms = lazy(() => pages.Subscription().then((m) => ({ default: m.SubscriptionTerms })));
const Quotes = lazy(() => pages.Quotes().then((m) => ({ default: m.Quotes })));
const QuotePage = lazy(() => pages.QuotePage().then((m) => ({ default: m.QuotePage })));
const GroupPage = lazy(() => pages.GroupPage().then((m) => ({ default: m.GroupPage })));
const PlatformConsole = lazy(() => pages.PlatformConsole().then((m) => ({ default: m.PlatformConsole })));
const Profitability = lazy(() => pages.Profitability().then((m) => ({ default: m.Profitability })));

/** Une fois l'application affichée, on charge les autres pages en tâche de fond :
 *  elles s'ouvrent ensuite instantanément et restent disponibles hors connexion. */
function usePrefetchPages(enabled: boolean) {
  useEffect(() => {
    // Pas pour les visiteurs de la page d'accueil : sur un réseau mobile lent, chaque octet compte.
    if (!enabled) return;
    const go = () => Object.values(pages).forEach((load) => void load().catch(() => undefined));
    const w = window as Window & { requestIdleCallback?: (cb: () => void) => number };
    const t = w.requestIdleCallback ? w.requestIdleCallback(go) : window.setTimeout(go, 2500);
    return () => { if (!w.requestIdleCallback) window.clearTimeout(t); };
  }, [enabled]);
}

const Loading = () => <div className="page-loading" role="status" aria-label="Chargement" />;


function App() {
  const { session, staffEmail } = useData();
  const { pathname } = useLocation();
  const [, setWelcomeDone] = useState(0);
  // Page publique de réservation : accessible sans compte.
  const pub = pathname.match(/^\/r\/([a-z0-9-]+)\/?$/i);
  usePrefetchPages(!!session);
  if (pathname === '/nouveau-mot-de-passe') return <NewPassword />;
  // yoonfleet.com/tourisme : la page d'accueil ouverte sur la section tourisme (lien des publicités dédiées).
  if (/^\/(tourisme|entreprises)\/?$/.test(pathname)) return <Landing />;
  if (pub) return <Suspense fallback={<Loading />}><PublicBooking slug={pub[1].toLowerCase()} /></Suspense>;
  // Excursions réservables en ligne : lien de l'agence, ou QR code d'un hôtel (?hotel=…).
  const excursions = pathname.match(/^\/x\/([a-z0-9-]+)\/?$/i);
  if (excursions) return <Suspense fallback={<Loading />}><PublicExcursions slug={excursions[1].toLowerCase()} /></Suspense>;
  // Espace client d'une réservation : le lien envoyé par WhatsApp suffit.
  const portal = pathname.match(/^\/c\/([a-f0-9]{64})\/?$/);
  if (portal) return <Suspense fallback={<Loading />}><ClientPortal token={portal[1]} /></Suspense>;
  // Espace chauffeur VTC : solde et reçus, par le lien personnel.
  const driverLink = pathname.match(/^\/ch\/([a-f0-9]{64})\/?$/);
  if (driverLink) return <Suspense fallback={<Loading />}><DriverPortal token={driverLink[1]} /></Suspense>;
  if (!session && staffEmail) return <Suspense fallback={<Loading />}><StaffConsole /></Suspense>;
  if (!session) {
    // yoonfleet.com : la page d'accueil, sauf pour qui vient se connecter, s'inscrire ou rejoindre une équipe.
    const q = new URLSearchParams(window.location.search);
    // Parcours d'essai : /essai, /essai/coordonnees, /essai/email ; lien de confirmation expiré (#error=…).
    if (/^\/essai(\/|$)/.test(pathname) || /error_code=/.test(window.location.hash)) return <Trial />;
    // Anciens liens /?essai=1 (publicités, e-mails) : vers /essai, en gardant les paramètres de campagne.
    if (q.has('essai')) return <Navigate to={trialRedirectTarget(window.location.search)} replace />;
    const wantsForm = ['connexion', 'essai', 'invitation', 'email', 'oubli'].some((k) => q.has(k)) || window.location.hash.includes('access_token');
    // /vtc : la page d'accueil sur la section VTC pour un visiteur ; connecté, c'est la page VTC de l'application.
    if ((pathname === '/' || /^\/vtc\/?$/.test(pathname)) && !wantsForm) return <Landing />;
    return <Login />;
  }
  // Espace tout juste créé : écran d'accueil, une fois.
  if (hasNewSpace() && session.role !== 'employe') {
    return <Suspense fallback={<Loading />}><Welcome onDone={() => setWelcomeDone((n) => n + 1)} /></Suspense>;
  }
  const interne = session.org.fleetMode === 'interne';
  const home = interne ? <FleetHome /> : <Home />;
  // L'employé (flotte interne) ne voit que ses demandes de véhicule.
  if (session.role === 'employe') {
    return (
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<FleetHome />} />
            <Route path="flotte/demandes" element={<FleetRequests />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </Suspense>
    );
  }
  return (
    <Suspense fallback={<Loading />}>
    <Routes>
      <Route element={<Layout />}>
        <Route index element={home} />
        <Route path="flotte/demandes" element={<FleetRequests />} />
        <Route path="flotte/carnet" element={<Logbook />} />
        <Route path="flotte/couts" element={<FleetCosts />} />
        <Route path="services" element={<Units />} />
        <Route path="planning" element={<Planning />} />
        <Route path="reservations" element={<Reservations />} />
        <Route path="abonnement" element={<Subscription />} />
        <Route path="abonnement/retour" element={<PaymentReturn />} />
        <Route path="abonnement/paiement-test" element={<TestCheckout />} />
        <Route path="abonnement/facture/:id" element={<SaasInvoicePage />} />
        <Route path="abonnement/conditions" element={<SubscriptionTerms />} />
        <Route path="devis" element={<Quotes />} />
        <Route path="devis/:id" element={<QuotePage />} />
        <Route path="dossiers/:id" element={<GroupPage />} />
        <Route path="console" element={<PlatformConsole />} />
        <Route path="rentabilite" element={<Profitability />} />
        <Route path="reservations/:id" element={<ReservationDetail />} />
        <Route path="reservations/:id/contrat" element={<Contract />} />
        <Route path="reservations/:id/plainte" element={<ComplaintPaper />} />
        <Route path="reservations/:id/depart" element={<InspectionPage kind="depart" />} />
        <Route path="reservations/:id/retour" element={<InspectionPage kind="retour" />} />
        <Route path="vehicules" element={<Vehicles />} />
        <Route path="vehicules/:id" element={<VehicleDetail />} />
        <Route path="chauffeurs" element={<Drivers />} />
        <Route path="chauffeurs/:id" element={<DriverDetail />} />
        <Route path="conseils" element={<InsightsPage />} />
        <Route path="vtc" element={<VtcGate><Vtc /></VtcGate>} />
        <Route path="vtc/contrats" element={<VtcGate><Vtc /></VtcGate>} />
        <Route path="vtc/caisse" element={<VtcGate><Vtc /></VtcGate>} />
        <Route path="vtc/proprietaires" element={<VtcGate><Owners /></VtcGate>} />
        <Route path="vtc/proprietaires/:id" element={<VtcGate><OwnerDetail /></VtcGate>} />
        <Route path="vtc/:id" element={<VtcGate><VtcDetail /></VtcGate>} />
        <Route path="vtc/:id/contrat" element={<VtcGate><VtcContractPaper /></VtcGate>} />
        <Route path="clients" element={<Clients />} />
        <Route path="clients/:id" element={<ClientDetail />} />
        <Route path="maintenance" element={<Maintenance />} />
        <Route path="tarifs" element={<Rates />} />
        <Route path="equipe" element={<Team />} />
        <Route path="journal" element={<AuditLog />} />
        <Route path="parametres" element={<Settings />} />
        <Route path="parametres/:rubrique" element={<Settings />} />
        <Route path="rapports" element={<Reports />} />
        <Route path="alertes" element={<Navigate to="/" replace />} />
        <Route path="demandes" element={<BookingRequests />} />
        <Route path="depenses" element={<Expenses />} />
        <Route path="carburant" element={<Fuel />} />
        <Route path="controle" element={<ControlReportPage />} />
        <Route path="carbone" element={<Carbon />} />
        <Route path="amendes" element={<Fines />} />
        <Route path="amendes/:id/preuve" element={<FineProof />} />
        <Route path="planning/sorties" element={<MetierGate metier="tourisme"><DeparturePlanning /></MetierGate>} />
        <Route path="sorties" element={<MetierGate metier="tourisme"><Departures /></MetierGate>} />
        <Route path="sorties/releves" element={<MetierGate metier="tourisme"><HotelStatements /></MetierGate>} />
        <Route path="sorties/:id" element={<MetierGate metier="tourisme"><DeparturePage /></MetierGate>} />
        <Route path="sorties/:id/feuille" element={<MetierGate metier="tourisme"><DepartureSheet /></MetierGate>} />
        <Route path="factures" element={<Invoices />} />
        <Route path="factures/:id" element={<InvoicePage />} />
        <Route path="*" element={home} />
      </Route>
    </Routes>
    </Suspense>
  );
}

// Vercel Web Analytics : script servi par le site lui-même (/_vercel/insights), autorisé par la CSP 'self'.
inject();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <DataProvider>
        <App />
      </DataProvider>
    </BrowserRouter>
  </StrictMode>,
);

// Application installable et utilisable sans réseau (production uniquement).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}
