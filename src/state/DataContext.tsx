import type { Departure, DepartureBooking, DeparturePayment } from '../domain/departures';
import { requestBlocks, type OrgUnit, type VehicleRequest, type VehicleTrip } from '../domain/fleetInterne';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { SessionInfo, Store } from '../data/store';
import type { Fine } from '../domain/fines';
import { SupabaseStore } from '../data/supabaseStore';
import type { BookingRequest } from '../domain/booking';
import type { Invoice } from '../domain/billing';
import type { Inspection } from '../domain/inspection';
import type { Client, Driver, Expense, Incident, Maintenance, MaintenancePlan, Package, ReservationChange, VtcContract, VtcPayment, Payment, Rate, Reservation, Role, Vehicle, Season, Quote, VtcAdjustment, FuelCard, VehicleOwner, OwnerPayout } from '../domain/types';
import type { DepositDeclaration, ReservationPortal } from '../domain/portal';
import type { ReservationGroup } from '../domain/groups';
import type { DriverAbsence } from '../domain/drivers';
import { billingSettings } from '../domain/billing';
import { setCurrency } from '../domain/currency';
import { idbGet, idbSet } from '../offline/idb';
import { isNetworkError, onOutboxChange, pending } from '../offline/outbox';
import { syncOutbox } from '../offline/sync';

// Dernière session et dernières données, pour ouvrir l'application sans réseau.
const SESSION_CACHE = 'yoonfleet-session-cache';
const readSessionCache = (): SessionInfo | null => {
  try {
    return JSON.parse(localStorage.getItem(SESSION_CACHE) ?? 'null') as SessionInfo | null;
  } catch {
    return null;
  }
};
const writeSessionCache = (s: SessionInfo | null) => {
  try {
    if (s) localStorage.setItem(SESSION_CACHE, JSON.stringify(s));
    else localStorage.removeItem(SESSION_CACHE);
  } catch {
    /* stockage plein ou interdit : sans conséquence en ligne */
  }
};
const dataKey = (s: SessionInfo) => `data:${s.org.id}:${s.userId}`;

export interface Data {
  vehicles: Vehicle[];
  clients: Client[];
  rates: Rate[];
  reservations: Reservation[];
  payments: Payment[];
  maintenances: Maintenance[];
  expenses: Expense[];
  invoices: Invoice[];
  inspections: Inspection[];
  incidents: Incident[];
  drivers: Driver[];
  packages: Package[];
  reservation_changes: ReservationChange[];
  maintenance_plans: MaintenancePlan[];
  vtc_contracts: VtcContract[];
  vtc_payments: VtcPayment[];
  vtc_adjustments: VtcAdjustment[];
  reservation_portals: ReservationPortal[];
  deposit_declarations: DepositDeclaration[];
  driver_absences: DriverAbsence[];
  fuel_cards: FuelCard[];
  reservation_groups: ReservationGroup[];
  seasons: Season[];
  quotes: Quote[];
  bookingRequests: BookingRequest[];
  departures: Departure[];
  departure_bookings: DepartureBooking[];
  departure_payments: DeparturePayment[];
  org_units: OrgUnit[];
  vehicle_requests: VehicleRequest[];
  vehicle_trips: VehicleTrip[];
  vehicle_owners: VehicleOwner[];
  owner_payouts: OwnerPayout[];
  fines: Fine[];
  /** Sorties et demandes de véhicule affectées : ce qui occupe un véhicule en plus des locations et entretiens. */
  blocks: { id: string; number: string; label: string; vehicleId: string | null; status: string; start: string; end: string }[];
}

const empty: Data = { vehicles: [], clients: [], rates: [], reservations: [], payments: [], maintenances: [], expenses: [], invoices: [], inspections: [], incidents: [], drivers: [], packages: [], reservation_changes: [], maintenance_plans: [], vtc_contracts: [], vtc_payments: [], vtc_adjustments: [], reservation_portals: [], deposit_declarations: [], driver_absences: [], fuel_cards: [], reservation_groups: [], seasons: [], quotes: [], bookingRequests: [], departures: [], departure_bookings: [], departure_payments: [], org_units: [], vehicle_requests: [], vehicle_trips: [], vehicle_owners: [], owner_payouts: [], fines: [], blocks: [] };

interface Ctx {
  store: Store;
  session: SessionInfo | null;
  data: Data;
  loading: boolean;
  now: Date;
  refresh: () => Promise<void>;
  setSession: (s: SessionInfo | null) => void;
  /** Compte de l'équipe Yoon Fleet connecté sans entreprise : n'ouvre que la console. */
  staffEmail: string | null;
  setStaffEmail: (email: string | null) => void;
  can: (...roles: Role[]) => boolean;
  toast: (msg: string) => void;
  /** Pas de réseau : données de la dernière synchronisation, en lecture. */
  offline: boolean;
  /** Heure des dernières données reçues du serveur (ISO), connue aussi hors connexion. */
  syncedAt: string | null;
  /** États des lieux enregistrés sur le téléphone, en attente d'envoi. */
  outboxCount: number;
  syncNow: () => Promise<void>;
  /** Copilote IA disponible (clé en place, interrupteur activé ; toujours en démo). */
  aiReady: boolean;
}

const DataCtx = createContext<Ctx | null>(null);

/** Démo publique (yoonfleet.com/demo) : données fictives dans le navigateur, sans compte, pour les prospects. */
export const DEMO_FLAG = 'yoonfleet-demo-public';
export function publicDemoRequested(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.location.pathname === '/demo' || new URLSearchParams(window.location.search).has('demo')) {
      sessionStorage.setItem(DEMO_FLAG, '1');
      // « /demo?metier=vtc » : la démo montre le menu et l'accueil de ce métier, pour un prospect.
      const metier = new URLSearchParams(window.location.search).get('metier');
      if (metier === 'vtc' || metier === 'location' || metier === 'tourisme') sessionStorage.setItem('yoonfleet-demo-metier', metier);
      else if (window.location.pathname === '/demo') sessionStorage.removeItem('yoonfleet-demo-metier');
    }
    return sessionStorage.getItem(DEMO_FLAG) === '1';
  } catch {
    return false;
  }
}
export function leavePublicDemo() {
  try { sessionStorage.removeItem(DEMO_FLAG); } catch { /* rien */ }
  window.location.assign('/');
}

/**
 * Démo chargée à la demande : ses données d'exemple (≈ 70 Ko) ne sont téléchargées que par ceux qui
 * ouvrent la démo, pas par chaque visiteur de la page d'accueil. Chaque méthode attend le module puis
 * appelle la vraie démo ; toutes les méthodes de Store renvoient déjà une promesse.
 */
function lazyDemoStore(): Store {
  let real: Promise<Store> | null = null;
  const load = () => (real ??= import('../data/demoStore').then((m) => new m.DemoStore() as Store));
  return new Proxy({} as Store, {
    get(_t, prop) {
      if (prop === 'mode') return 'demo';
      if (prop === 'then') return undefined;
      return (...args: unknown[]) => load().then((st) => {
        const fn = (st as unknown as Record<PropertyKey, unknown>)[prop];
        return typeof fn === 'function' ? (fn as (...a: unknown[]) => unknown).apply(st, args) : fn;
      });
    },
  });
}

function makeStore(): Store {
  if (publicDemoRequested()) return lazyDemoStore();
  const env = import.meta.env;
  const url = (env.VITE_SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL) as string | undefined;
  const key = (env.VITE_SUPABASE_ANON_KEY ?? env.NEXT_PUBLIC_SUPABASE_ANON_KEY) as string | undefined;
  return url && key ? new SupabaseStore(url, key) : lazyDemoStore();
}

export function DataProvider({ children }: { children: ReactNode }) {
  const store = useMemo(makeStore, []);
  const [session, setSessionRaw] = useState<SessionInfo | null>(null);
  const [aiReady, setAiReady] = useState(false);
  useEffect(() => {
    if (!session || session.role === 'employe') { setAiReady(false); return; }
    let live = true;
    store.aiAvailable().then((ok) => { if (live) setAiReady(ok); }).catch(() => undefined);
    return () => { live = false; };
  }, [session, store]);
  // Tous les montants s'affichent dans la devise de l'entreprise ouverte.
  const setSessionState = useCallback((s: SessionInfo | null) => {
    setCurrency(s?.org.currency);
    setSessionRaw(s);
  }, []);
  const [syncedAt, setSyncedAt] = useState<string | null>(null);
  const [offline, setOffline] = useState(() => typeof navigator !== 'undefined' && navigator.onLine === false);
  const [outboxCount, setOutboxCount] = useState(0);
  const setSession = useCallback(
    (s: SessionInfo | null) => {
      setSessionState(s);
      if (store.mode === 'supabase') writeSessionCache(s);
    },
    [store],
  );
  const [booting, setBooting] = useState(true);
  const [staffEmail, setStaffEmail] = useState<string | null>(null);
  const [data, setData] = useState<Data>(empty);
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [vehicles, clients, rates, reservations, payments, maintenances, expenses, invoices, inspections, incidents, drivers, packages, reservation_changes, maintenance_plans, vtc_contracts, vtc_payments, vtc_adjustments, reservation_portals, deposit_declarations, driver_absences, fuel_cards, reservation_groups, seasons, quotes, bookingRequests, departures, departure_bookings, departure_payments, org_units, vehicle_requests, vehicle_trips, vehicle_owners, owner_payouts, fines] = await Promise.all([
        store.list('vehicles'),
        store.list('clients'),
        store.list('rates'),
        store.list('reservations'),
        store.list('payments'),
        store.list('maintenances'),
        store.list('expenses'),
        store.list('invoices'),
        store.list('inspections'),
        store.list('incidents').catch(() => [] as Incident[]),
        store.list('drivers').catch(() => [] as Driver[]),
        store.list('packages').catch(() => [] as Package[]),
        store.list('reservation_changes').catch(() => [] as ReservationChange[]),
        store.list('maintenance_plans').catch(() => [] as MaintenancePlan[]),
        store.list('vtc_contracts').catch(() => [] as VtcContract[]),
        store.list('vtc_payments').catch(() => [] as VtcPayment[]),
        store.list('vtc_adjustments').catch(() => [] as VtcAdjustment[]),
        store.list('reservation_portals').catch(() => [] as ReservationPortal[]),
        store.list('deposit_declarations').catch(() => [] as DepositDeclaration[]),
        store.list('driver_absences').catch(() => [] as DriverAbsence[]),
        store.list('fuel_cards').catch(() => [] as FuelCard[]),
        store.list('reservation_groups').catch(() => [] as ReservationGroup[]),
        store.list('seasons').catch(() => [] as Season[]),
        store.list('quotes').catch(() => [] as Quote[]),
        // Réservées à la direction et aux agents : les autres profils reçoivent une liste vide.
        store.listBookingRequests().catch(() => [] as BookingRequest[]),
        store.list('departures').catch(() => [] as Departure[]),
        store.list('departure_bookings').catch(() => [] as DepartureBooking[]),
        store.list('departure_payments').catch(() => [] as DeparturePayment[]),
        store.list('org_units').catch(() => [] as OrgUnit[]),
        store.list('vehicle_requests').catch(() => [] as VehicleRequest[]),
        store.list('vehicle_trips').catch(() => [] as VehicleTrip[]),
        store.list('vehicle_owners').catch(() => [] as VehicleOwner[]),
        store.list('owner_payouts').catch(() => [] as OwnerPayout[]),
        store.list('fines').catch(() => [] as Fine[]),
      ]);
      const fresh = { vehicles, clients, rates, reservations, payments, maintenances, expenses, invoices, inspections, incidents, drivers, packages, reservation_changes, maintenance_plans, vtc_contracts, vtc_payments, vtc_adjustments, reservation_portals, deposit_declarations, driver_absences, fuel_cards, reservation_groups, seasons, quotes, bookingRequests, departures, departure_bookings, departure_payments, org_units, vehicle_requests, vehicle_trips, vehicle_owners, owner_payouts, fines, blocks: [...departures, ...requestBlocks(vehicle_requests)] };
      setData(fresh);
      setOffline(navigator.onLine === false);
      const at = new Date();
      setNow(at);
      setSyncedAt(at.toISOString());
      if (session && store.mode === 'supabase') void idbSet('cache', dataKey(session), { ...fresh, syncedAt: at.toISOString() }).catch(() => undefined);
    } catch (e) {
      // Pas de réseau : on affiche la dernière copie gardée sur l'appareil.
      if (session && isNetworkError(e)) {
        const cached = await idbGet<Data & { syncedAt?: string }>('cache', dataKey(session)).catch(() => undefined);
        if (cached) {
          setSyncedAt(cached.syncedAt ?? null);
          setData({ ...empty, ...cached, blocks: [...(cached.departures ?? []), ...requestBlocks(cached.vehicle_requests ?? [])] });
          setOffline(true);
          return;
        }
      }
      throw e;
    } finally {
      setLoading(false);
    }
  }, [store, session]);

  useEffect(() => {
    const cached = store.mode === 'supabase' ? readSessionCache() : null;
    store
      .session()
      // Démo publique : connexion directe en profil direction, sans formulaire.
      .then((s) => (!s && store.mode === 'demo' && publicDemoRequested() ? store.signIn('demo@yoonfleet.com', 'direction').then(() => store.session()) : s))
      .then((s) => {
        // Sans réseau, la vérification échoue : on reprend la dernière session connue.
        if (!s && cached && !navigator.onLine) {
          setSessionState(cached);
          setOffline(true);
        } else {
          setSession(s);
          if (!s) return store.staffSession().then(setStaffEmail).catch(() => undefined);
        }
      })
      .catch(() => {
        if (cached) {
          setSessionState(cached);
          setOffline(true);
        } else setSession(null);
      })
      .finally(() => setBooting(false));
  }, [store, setSession]);

  // File d'envoi : compteur, et envoi automatique dès que le réseau revient.
  const billing = useCallback(
    () => ({ settings: billingSettings(session?.org.name ?? '', session?.org.billing), clients: data.clients, vehicles: data.vehicles, rates: data.rates, invoices: data.invoices }),
    [session, data],
  );
  const countOutbox = useCallback(async () => {
    setOutboxCount(session ? (await pending(session.org.id)).length : 0);
  }, [session]);
  useEffect(() => {
    void countOutbox();
    return onOutboxChange(() => void countOutbox());
  }, [countOutbox]);

  const syncNow = useCallback(async () => {
    if (!session || !navigator.onLine) return;
    // La session est revérifiée en ligne avant d'écrire (elle fixe l'entreprise côté serveur).
    const s = await store.session().catch(() => null);
    if (!s) return;
    if (offline) setSessionState(s);
    if (!(await pending(s.org.id)).length) {
      if (offline) await refresh().catch(() => undefined);
      return;
    }
    const res = await syncOutbox(store, s.org.id, billing);
    await refresh().catch(() => undefined);
    if (res.sent) toast(`${res.sent} état(s) des lieux envoyé(s)`);
    else if (res.error && !isNetworkError(new Error(res.error))) toast(`Envoi impossible : ${res.error}`);
  }, [session, store, offline, refresh, billing]);

  useEffect(() => {
    const goOnline = () => void syncNow();
    const goOffline = () => setOffline(true);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    const t = setInterval(() => {
      if (navigator.onLine && outboxCount > 0) void syncNow();
    }, 30_000);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
      clearInterval(t);
    };
  }, [syncNow, outboxCount]);

  useEffect(() => {
    if (session) void refresh().catch(() => undefined);
    else setData(empty);
  }, [session, refresh]);

  // L'heure avance : retards et retours du jour restent justes sans recharger.
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);

  const toast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg(null), 3500);
  }, []);

  const can = useCallback(
    (...roles: Role[]) => !!session && (session.role === 'admin' || roles.includes(session.role)),
    [session],
  );

  if (booting) return null;

  return (
    <DataCtx.Provider value={{ store, session, data, loading, now, refresh, setSession, staffEmail, setStaffEmail, can, toast, offline, syncedAt, outboxCount, syncNow, aiReady }}>
      {children}
      {toastMsg && (
        <div className="toast" role="status">
          {toastMsg}
        </div>
      )}
    </DataCtx.Provider>
  );
}

export function useData(): Ctx {
  const c = useContext(DataCtx);
  if (!c) throw new Error('useData hors de DataProvider');
  return c;
}
