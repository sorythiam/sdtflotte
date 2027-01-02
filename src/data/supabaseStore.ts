import type { AiRequest, AiResponse } from '../domain/ai';
import { startAdTracking, trackSignup } from '../lib/tracking';
import { markNewSpace } from '../lib/newSpace';
import type { FleetMode } from '../domain/fleetInterne';
import type { FeedbackInput, FeedbackRow } from '../domain/feedback';
import { currencyForCountry, setCurrency, toCurrencyCode } from '../domain/currency';
import { storagePath } from '../domain/photos';
import { defaultDailyDigest } from '../domain/alerts';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { AuditEntry, Invitation, Member, Organization, Role, SubscriptionRequest, TableName } from '../domain/types';
import type { SubscriptionPayment } from '../domain/saas';
import type { CustomTariff, MetierPaye } from '../domain/pricing';
import type { CheckoutInput, NewRow, OrgPatch, Row, SessionInfo, SignupContact, StaffLinkInput, Store, SubscriptionActivation, CurrencyStatus } from './store';
import type { FollowStatus, SignupRow } from '../domain/platform';
import type { BookingRequest, BookingRequestInput, BookingStatus, PublicBookingInfo } from '../domain/booking';
import type { DepositMethod, PortalClient, PortalInfo } from '../domain/portal';
import { camelRows, type DriverPortalInfo } from '../domain/driverPortal';
import type { PublicDepartures, SeatRequest } from '../domain/publicDepartures';
import type { Expense, VtcAdjustment, VtcContract, VtcPayment } from '../domain/types';

// Colonnes dont le nom diffère entre l'application (camelCase) et la base (snake_case).
const toSnake = (k: string) => k.replace(/[A-Z]/g, (m) => '_' + m.toLowerCase());
const toCamel = (k: string) => k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

function rowToApp<T>(r: Record<string, unknown>): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) {
    if (k === 'org_id' || k === 'provider_ref') continue;
    out[toCamel(k)] = v;
  }
  return out as T;
}

function appToRow(r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) {
    if (k === 'id') continue;
    out[toSnake(k)] = v;
  }
  return out;
}

/** Messages d'erreur Postgres traduits pour l'utilisateur. */
function friendly(e: { message?: string; code?: string } | null): Error {
  const msg = e?.message ?? 'Erreur inconnue';
  if (msg.includes('reservations_no_overlap')) {
    return new Error('Ce véhicule est déjà réservé sur cette période.');
  }
  if (msg.includes('request_vehicle_busy')) {
    return new Error('Ce véhicule est déjà pris sur cette période (demande, location ou sortie).');
  }
  if (msg.includes('departure_vehicle_busy')) {
    return new Error('Ce véhicule est déjà pris sur cette période (location ou sortie).');
  }
  if (e?.code === '23505') return new Error('Cet élément existe déjà (doublon).');
  if (msg.includes('row-level security')) return new Error("Votre profil n'a pas le droit de faire cette action.");
  return new Error(msg);
}

const PHOTO_BUCKET = 'vehicle-photos';
const INSPECTION_BUCKET = 'inspection-photos';
const CLIENT_DOC_BUCKET = 'client-documents';
const RECEIPT_BUCKET = 'expense-receipts';

/** Compte l'inscription (Vercel, Meta, LinkedIn) une seule fois par utilisateur, même si la page est rechargée. */
function countSignupOnce(userId: string) {
  try {
    const key = `yoonfleet-signup-counted-${userId}`;
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, '1');
  } catch {
    /* navigation privée : on compte quand même */
  }
  startAdTracking();
  trackSignup();
}

export class SupabaseStore implements Store {
  readonly mode = 'supabase' as const;
  private sb: SupabaseClient;
  private orgId: string | null = null;
  private creatingOrg = false;

  constructor(url: string, anonKey: string) {
    this.sb = createClient(url, anonKey);
  }

  async session(): Promise<SessionInfo | null> {
    const { data } = await this.sb.auth.getUser();
    const user = data.user;
    if (!user) return null;
    const { data: m, error } = await this.sb
      .from('memberships')
      .select('role, daily_digest, unit_id, display_name, organizations(*)')
      .eq('user_id', user.id)
      .limit(1)
      .maybeSingle();
    if (error) throw friendly(error);
    if (!m) {
      // Première connexion : on rejoint d'abord l'entreprise qui a invité cette adresse,
      // sinon on crée l'entreprise demandée à l'inscription.
      if (this.creatingOrg) return null;
      this.creatingOrg = true;
      try {
        const { data: joined, error: e1 } = await this.sb.rpc('accept_invitations');
        if (e1) throw friendly(e1);
        if (!joined) {
          const meta = user.user_metadata as { org_name?: string; country?: string; currency?: string; contact_name?: string; contact_phone?: string; source?: string; wa_optin?: boolean; fleet_mode?: string; activite?: string };
          if (!meta?.org_name) return null;
          const { error: e2 } = await this.sb.rpc('create_organization', {
            p_name: meta.org_name, p_country: meta.country ?? 'SN', p_currency: meta.currency ?? currencyForCountry(meta.country ?? 'SN'),
            p_contact_name: meta.contact_name ?? null, p_contact_phone: meta.contact_phone ?? null, p_source: meta.source ?? null,
          });
          if (e2) throw friendly(e2);
          // Entreprise réellement créée : c'est la conversion que les publicités doivent compter, une seule fois.
          countSignupOnce(user.id);
          // Accord WhatsApp coché à l'inscription : sans effet bloquant si l'enregistrement échoue.
          if (meta.wa_optin) await this.sb.rpc('set_whatsapp_optin', { p_optin: true }).then(() => undefined, () => undefined);
          if (meta.fleet_mode === 'interne') await this.sb.rpc('set_fleet_mode', { p_mode: 'interne' }).then(() => undefined, () => undefined);
          // Activité choisie : sans effet bloquant (la colonne arrive avec la migration 046).
          if (meta.activite) await this.sb.rpc('set_org_activite', { p_activite: meta.activite }).then(() => undefined, () => undefined);
          markNewSpace();
        }
      } finally {
        this.creatingOrg = false;
      }
      return this.session();
    }
    const o = (m as unknown as { organizations: Record<string, unknown> }).organizations;
    this.orgId = o.id as string;
    const org: Organization = {
      id: o.id as string,
      name: o.name as string,
      country: o.country as string,
      currency: toCurrencyCode(o.currency as string),
      plan: o.plan as Organization['plan'],
      vehicleQuota: o.vehicle_quota as number,
      trialEndsAt: (o.trial_ends_at as string) ?? null,
      paidUntil: (o.paid_until as string) ?? null,
      billingCycle: (o.billing_cycle as Organization['billingCycle']) ?? null,
      vtcUntil: (o.vtc_until as string) ?? null,
      tourismeUntil: (o.tourisme_until as string) ?? null,
      offre: (o.offre as Organization['offre']) ?? null,
      metiersPayes: Array.isArray(o.metiers_payes) ? (o.metiers_payes as string[]) : [],
      metierTrials: (o.metier_trials as Organization['metierTrials']) ?? null,
      tarif: await this.sb.rpc('my_tarif').then((r) => (r.error ? null : ((r.data as Organization['tarif']) ?? null)), () => null),
      contract: (o.contract as Organization['contract']) ?? null,
      billing: (o.billing as Organization['billing']) ?? null,
      bookingSlug: (o.booking_slug as string) ?? null,
      bookingEnabled: !!o.booking_enabled,
      fleetMode: o.fleet_mode === 'interne' ? 'interne' : 'location',
      activite: (o.activite as Organization['activite']) ?? null,
      activites: Array.isArray(o.activites) ? (o.activites as string[]) : [],
    };
    const mm = m as { role: Role; daily_digest: boolean | null; unit_id?: string | null; display_name?: string | null };
    return { userId: user.id, userEmail: user.email ?? '', role: mm.role, org, dailyDigest: mm.daily_digest ?? defaultDailyDigest(mm.role), unitId: mm.unit_id ?? null, displayName: mm.display_name ?? null };
  }

  async signIn(email: string, password: string): Promise<void> {
    const { error } = await this.sb.auth.signInWithPassword({ email, password });
    if (error) throw new Error('Email ou mot de passe incorrect.');
  }

  async signUp(email: string, password: string, orgName: string, country: string, contact?: SignupContact): Promise<{ confirmation: boolean }> {
    const meta = orgName
      ? { org_name: orgName, country, currency: contact?.currency ?? currencyForCountry(country), ...(contact ? { contact_name: contact.contactName, contact_phone: contact.contactPhone, source: contact.source ?? undefined, wa_optin: contact.waOptin === true, fleet_mode: contact.activite === 'interne' ? 'interne' : contact.fleetMode ?? 'location', activite: contact.activite ?? undefined } : {}) }
      : {};
    const { data, error } = await this.sb.auth.signUp({
      email,
      password,
      options: { data: meta, emailRedirectTo: window.location.origin },
    });
    if (error) throw friendly(error);
    // Avec confirmation par e-mail : pas encore de session, l'entreprise sera créée à la première connexion.
    // Sans confirmation : session() crée l'entreprise à partir des métadonnées.
    return { confirmation: !data.session };
  }

  async setActivites(activites: string[], principal: string): Promise<void> {
    const { error } = await this.sb.rpc('set_org_activites', { p_activites: activites, p_principal: principal });
    if (error) throw friendly(error);
  }

  async currencyStatus(): Promise<CurrencyStatus> {
    const { data, error } = await this.sb.rpc('currency_change_status');
    // Avant la migration 046 : la devise reste fixée, comme avant.
    if (error) return { locked: true, ratesModified: false };
    const d = data as { locked?: boolean; ratesModified?: boolean };
    return { locked: d.locked !== false, ratesModified: d.ratesModified === true };
  }

  async changeCurrency(currency: string, confirm: boolean): Promise<void> {
    const { error } = await this.sb.rpc('change_currency', { p_currency: currency, p_confirm: confirm });
    if (error) {
      if (error.message.includes('TARIFS_MODIFIES')) throw new Error('TARIFS_MODIFIES');
      throw friendly(error);
    }
  }

  async resendConfirmation(email: string): Promise<void> {
    const { error } = await this.sb.auth.resend({ type: 'signup', email, options: { emailRedirectTo: window.location.origin } });
    if (error) throw friendly(error);
  }

  async signOut(): Promise<void> {
    await this.sb.auth.signOut();
    this.orgId = null;
  }

  async list<T extends TableName>(table: T): Promise<Row<T>[]> {
    const { data, error } = await this.sb.from(table).select('*');
    if (error) throw friendly(error);
    return (data ?? []).map((r) => rowToApp<Row<T>>(r));
  }

  async insert<T extends TableName>(table: T, row: NewRow<T>): Promise<Row<T>> {
    if (!this.orgId) throw new Error('Session expirée, reconnectez-vous.');
    const payload = { ...appToRow(row as Record<string, unknown>), org_id: this.orgId };
    const { data, error } = await this.sb.from(table).insert(payload).select('*').single();
    if (error) throw friendly(error);
    return rowToApp<Row<T>>(data);
  }

  async update<T extends TableName>(table: T, id: string, patch: Partial<NewRow<T>>): Promise<Row<T>> {
    const { data, error } = await this.sb
      .from(table)
      .update(appToRow(patch as Record<string, unknown>))
      .eq('id', id)
      .select('*')
      .single();
    if (error) throw friendly(error);
    return rowToApp<Row<T>>(data);
  }

  async remove(table: TableName, id: string): Promise<void> {
    const { error } = await this.sb.from(table).delete().eq('id', id);
    if (error) throw friendly(error);
  }

  // ---------------------------------------------------------------- équipe
  async listMembers(): Promise<Member[]> {
    const { data, error } = await this.sb.from('memberships').select('user_id, email, role, unit_id, display_name').eq('org_id', this.orgId);
    if (error) throw friendly(error);
    return (data ?? []).map((r) => ({ userId: r.user_id as string, email: (r.email as string) ?? '', role: r.role as Role, unitId: (r.unit_id as string) ?? null, displayName: (r.display_name as string) ?? null }));
  }

  async listInvitations(): Promise<Invitation[]> {
    const { data, error } = await this.sb
      .from('invitations')
      .select('*')
      .eq('org_id', this.orgId)
      .is('accepted_at', null)
      .order('created_at', { ascending: false });
    if (error) throw friendly(error);
    return (data ?? []).map((r) => rowToApp<Invitation>(r));
  }

  async invite(email: string, role: Role, extra?: { unitId?: string | null; displayName?: string | null }): Promise<Invitation> {
    if (!this.orgId) throw new Error('Session expirée, reconnectez-vous.');
    const { data, error } = await this.sb
      .from('invitations')
      .insert({ org_id: this.orgId, email: email.trim().toLowerCase(), role, unit_id: extra?.unitId ?? null, display_name: extra?.displayName?.trim() || null })
      .select('*')
      .single();
    if (error) {
      if (error.code === '23505') throw new Error('Une invitation est déjà en attente pour cette adresse.');
      throw friendly(error);
    }
    return rowToApp<Invitation>(data);
  }

  async cancelInvitation(id: string): Promise<void> {
    const { error } = await this.sb.from('invitations').delete().eq('id', id);
    if (error) throw friendly(error);
  }

  async updateMemberRole(userId: string, role: Role): Promise<void> {
    const { error } = await this.sb.from('memberships').update({ role }).eq('org_id', this.orgId).eq('user_id', userId);
    if (error) throw friendly(error);
  }

  async updateMemberUnit(userId: string, unitId: string | null, displayName?: string | null): Promise<void> {
    const patch: Record<string, unknown> = { unit_id: unitId };
    if (displayName !== undefined) patch.display_name = displayName?.trim() || null;
    const { error } = await this.sb.from('memberships').update(patch).eq('org_id', this.orgId).eq('user_id', userId);
    if (error) throw friendly(error);
  }

  async setFleetMode(mode: FleetMode): Promise<void> {
    const { error } = await this.sb.rpc('set_fleet_mode', { p_mode: mode });
    if (error) throw friendly(error);
  }

  async decideVehicleRequest(id: string, approve: boolean, note: string | null): Promise<void> {
    const { error } = await this.sb.rpc('decide_vehicle_request', { p_id: id, p_approve: approve, p_note: note });
    if (error) throw friendly(error);
  }

  async notifyFleet(requestId: string, event: 'nouvelle' | 'validee' | 'refusee' | 'affectee'): Promise<void> {
    await this.sb.functions.invoke('fleet-notify', { body: { requestId, event } }).catch(() => undefined);
  }

  async aiAssist(req: Omit<AiRequest, 'orgId'>): Promise<AiResponse> {
    if (!this.orgId) throw new Error('Session expirée');
    const { data, error } = await this.sb.functions.invoke('ai-assist', { body: { ...req, orgId: this.orgId } });
    if (error) {
      // Message lisible renvoyé par la fonction (quota atteint, photo manquante…)
      const ctx = (error as { context?: Response }).context;
      const body = ctx && typeof ctx.json === 'function' ? await ctx.json().catch(() => null) : null;
      throw new Error((body as AiResponse | null)?.error ?? 'Le copilote est indisponible pour le moment. La saisie manuelle reste possible.');
    }
    return data as AiResponse;
  }

  async aiAvailable(): Promise<boolean> {
    const { data, error } = await this.sb.rpc('ai_enabled');
    return !error && data === true;
  }

  async aiOutcome(logId: string, outcome: 'accepte' | 'corrige' | 'partiel' | 'ignore', accepted: number): Promise<void> {
    await this.sb.rpc('ai_set_outcome', { p_id: logId, p_outcome: outcome, p_accepted: accepted });
  }

  async cancelVehicleRequest(id: string): Promise<void> {
    const { error } = await this.sb.rpc('cancel_vehicle_request', { p_id: id });
    if (error) throw friendly(error);
  }

  async removeMember(userId: string): Promise<void> {
    const { error } = await this.sb.from('memberships').delete().eq('org_id', this.orgId).eq('user_id', userId);
    if (error) throw friendly(error);
  }

  // ---------------------------------------------------------------- paramètres
  async updateOrganization(patch: OrgPatch): Promise<void> {
    const row: Record<string, unknown> = {};
    if (patch.booking) {
      row.booking_slug = patch.booking.slug;
      row.booking_enabled = patch.booking.enabled;
    }
    if (patch.contract !== undefined) row.contract = patch.contract;
    if (patch.billing !== undefined) row.billing = patch.billing;
    if (patch.name !== undefined) row.name = patch.name.trim();
    if (patch.country !== undefined) row.country = patch.country;
    const { error } = await this.sb.from('organizations').update(row).eq('id', this.orgId);
    if (error) {
      if (patch.booking && error.code === '23505') throw new Error('Cette adresse est déjà prise par une autre entreprise. Choisissez-en une autre.');
      if (patch.booking && error.code === '23514') throw new Error('Adresse invalide : 3 à 40 caractères, lettres minuscules, chiffres et tirets.');
      if (error.code === '23514') throw new Error(patch.contract ? 'Réglages du contrat trop volumineux : choisissez un logo plus léger.' : 'Le nom doit faire entre 2 et 120 caractères.');
      throw friendly(error);
    }
  }

  async requestPasswordReset(email: string): Promise<void> {
    const clean = email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clean)) throw new Error('Indiquez une adresse email valide.');
    const { error } = await this.sb.auth.resetPasswordForEmail(clean, { redirectTo: `${window.location.origin}/nouveau-mot-de-passe` });
    // Trop de demandes : on le dit ; pour le reste, on ne révèle pas si le compte existe.
    if (error && /rate|too many|429/i.test(error.message)) throw new Error('Trop de demandes. Réessayez dans quelques minutes.');
  }

  async hasRecoverySession(): Promise<boolean> {
    const { data } = await this.sb.auth.getSession();
    return !!data.session;
  }

  async changePassword(password: string): Promise<void> {
    if (password.length < 8) throw new Error('8 caractères minimum.');
    const { error } = await this.sb.auth.updateUser({ password });
    if (error) throw friendly(error);
  }

  // ---------------------------------------------------------------- réservation en ligne
  async publicBookingInfo(slug: string): Promise<PublicBookingInfo | null> {
    const { data, error } = await this.sb.rpc('public_booking_info', { p_slug: slug });
    if (error) throw friendly(error);
    const info = (data as PublicBookingInfo | null) ?? null;
    setCurrency(info?.currency);
    return info;
  }

  async publicAvailability(slug: string, start: string, end: string, passengers?: number | null): Promise<Record<string, number>> {
    const { data, error } = await this.sb.rpc('public_availability', { p_slug: slug, p_start: start, p_end: end, p_passengers: passengers || null });
    if (error) throw friendly(error);
    return (data as Record<string, number>) ?? {};
  }

  async submitBookingRequest(slug: string, req: BookingRequestInput): Promise<void> {
    const { error } = await this.sb.rpc('submit_booking_request', {
      p_slug: slug, p_category: req.category, p_start: req.start, p_end: req.end, p_with_driver: req.withDriver,
      p_name: req.name, p_phone: req.phone, p_email: req.email, p_message: req.message,
      p_company_name: req.companyName ?? null, p_company_tax_id: req.companyTaxId ?? null, p_passengers: req.passengers ?? null,
      p_transfer_kind: req.transferKind ?? null, p_flight_number: req.flightNumber ?? null, p_flight_at: req.flightAt ?? null,
      p_quantity: req.quantity ?? 1,
    });
    if (error) throw friendly(error);
  }

  // ---------------------------------------------------------------- excursions en ligne
  async publicDepartures(slug: string): Promise<PublicDepartures | null> {
    const { data, error } = await this.sb.rpc('public_departures', { p_slug: slug });
    if (error) throw friendly(error);
    const x = (data as PublicDepartures | null) ?? null;
    setCurrency(x?.org.currency);
    return x;
  }

  async bookDeparture(slug: string, r: SeatRequest): Promise<{ total: number; deposit: number | null; seatsLeft: number }> {
    const { data, error } = await this.sb.rpc('book_departure', {
      p_slug: slug, p_departure: r.departureId, p_name: r.name, p_phone: r.phone, p_hotel: r.hotel || null, p_room: r.room || null,
      p_adults: r.adults, p_children: r.children, p_deposit_method: r.depositMethod, p_deposit_ref: r.depositRef || null,
    });
    if (error) throw friendly(error);
    return data as { total: number; deposit: number | null; seatsLeft: number };
  }

  // ---------------------------------------------------------------- espace chauffeur
  async driverPortal(token: string): Promise<DriverPortalInfo | null> {
    const { data, error } = await this.sb.rpc('driver_portal', { p_token: token });
    if (error) throw friendly(error);
    const x = data as (Omit<DriverPortalInfo, 'contract' | 'payments' | 'adjustments' | 'expenses'> & { contract: Record<string, unknown>; payments: Record<string, unknown>[]; adjustments: Record<string, unknown>[]; expenses: Record<string, unknown>[] }) | null;
    if (!x) return null;
    setCurrency(x.org.currency);
    return { ...x, contract: camelRows<VtcContract>([x.contract])[0], payments: camelRows<VtcPayment>(x.payments), adjustments: camelRows<VtcAdjustment>(x.adjustments), expenses: camelRows<Expense>(x.expenses) };
  }

  // ---------------------------------------------------------------- espace client
  async portalInfo(token: string): Promise<PortalInfo | null> {
    const { data, error } = await this.sb.rpc('portal_info', { p_token: token });
    if (error) throw friendly(error);
    const info = (data as PortalInfo | null) ?? null;
    setCurrency(info?.org.currency);
    return info;
  }

  async portalSubmit(token: string, client: PortalClient, signerName: string, signature: string): Promise<void> {
    const { error } = await this.sb.rpc('portal_submit', { p_token: token, p_client: client, p_signer: signerName, p_signature: signature });
    if (error) throw friendly(error);
  }

  async portalUpload(token: string, info: PortalInfo, slot: 'idFront' | 'idBack' | 'license', image: Blob): Promise<void> {
    const prefix = info.portal.uploadPrefix;
    if (!prefix) throw new Error('Lien expiré, rechargez la page.');
    const path = `${prefix}-${crypto.randomUUID()}.jpg`;
    const { error } = await this.sb.storage.from(CLIENT_DOC_BUCKET).upload(path, image, { contentType: 'image/jpeg', upsert: false });
    if (error) throw new Error(`Envoi de la photo impossible : ${error.message}`);
    const { error: e2 } = await this.sb.rpc('portal_attach', { p_token: token, p_slot: slot, p_path: path });
    if (e2) throw friendly(e2);
  }

  async portalDeclare(token: string, method: DepositMethod, reference: string, amount: number): Promise<void> {
    const { error } = await this.sb.rpc('portal_declare', { p_token: token, p_method: method, p_reference: reference, p_amount: amount });
    if (error) throw friendly(error);
  }

  async listBookingRequests(): Promise<BookingRequest[]> {
    const { data, error } = await this.sb
      .from('booking_requests')
      .select('id, category, start, end, with_driver, name, phone, email, message, company_name, company_tax_id, passengers, transfer_kind, flight_number, flight_at, status, reservation_id, decline_reason, created_at')
      .eq('org_id', this.orgId)
      .order('created_at', { ascending: false })
      .limit(300);
    if (error) throw friendly(error);
    return (data ?? []).map((r) => rowToApp<BookingRequest>(r));
  }

  async updateBookingRequest(id: string, patch: { status: BookingStatus; reservationId?: string | null; declineReason?: string | null }): Promise<void> {
    const row: Record<string, unknown> = { status: patch.status };
    if (patch.reservationId !== undefined) row.reservation_id = patch.reservationId;
    if (patch.declineReason !== undefined) row.decline_reason = patch.declineReason;
    const { error } = await this.sb.from('booking_requests').update(row).eq('id', id);
    if (error) throw friendly(error);
  }

  // ---------------------------------------------------------------- photos des véhicules
  async uploadVehiclePhoto(image: Blob): Promise<string> {
    if (!this.orgId) throw new Error('Session expirée, reconnectez-vous.');
    const path = `${this.orgId}/${crypto.randomUUID()}.jpg`;
    const { error } = await this.sb.storage.from(PHOTO_BUCKET).upload(path, image, { contentType: image.type || 'image/jpeg', cacheControl: '31536000', upsert: false });
    if (error) throw new Error(`Envoi de la photo impossible : ${error.message}`);
    return this.sb.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl;
  }

  async uploadInspectionPhoto(image: Blob, reservationId: string): Promise<string> {
    if (!this.orgId) throw new Error('Session expirée, reconnectez-vous.');
    const path = `${this.orgId}/${reservationId}/${crypto.randomUUID()}.jpg`;
    const { error } = await this.sb.storage.from(INSPECTION_BUCKET).upload(path, image, { contentType: 'image/jpeg', upsert: false });
    if (error) throw new Error(`Envoi de la photo impossible : ${error.message}`);
    return path;
  }

  async inspectionPhotoUrls(paths: string[]): Promise<Record<string, string>> {
    return this.signed(INSPECTION_BUCKET, paths);
  }

  async staffSession(): Promise<string | null> {
    const { data } = await this.sb.auth.getUser();
    if (!data.user) return null;
    return (await this.isPlatformStaff()) ? (data.user.email ?? '') : null;
  }

  async isPlatformStaff(): Promise<boolean> {
    const { data, error } = await this.sb.rpc('is_platform_staff');
    return !error && data === true;
  }

  async listSignups(): Promise<SignupRow[]> {
    const { data, error } = await this.sb.rpc('platform_signups');
    if (error) throw friendly(error);
    return ((data ?? []) as Record<string, unknown>[]).map((r) => rowToApp<SignupRow>(r));
  }

  async setFollowup(orgId: string, status: FollowStatus, note: string | null, nextCall: string | null): Promise<void> {
    const { error } = await this.sb.rpc('platform_set_followup', { p_org: orgId, p_status: status, p_note: note, p_next_call: nextCall });
    if (error) throw friendly(error);
  }

  async markWhatsapp(orgId: string, step: number): Promise<void> {
    const { error } = await this.sb.rpc('platform_wa_mark', { p_org: orgId, p_step: step });
    if (error) throw friendly(error);
  }

  async sendFeedback(f: FeedbackInput): Promise<void> {
    if (!this.orgId) throw new Error('Session expirée, reconnectez-vous.');
    const { error } = await this.sb.from('feedback').insert({
      org_id: this.orgId, pmf: f.pmf, nps: f.nps, csat: f.csat ?? null, message: f.message?.trim() || null, page: f.page?.slice(0, 200) ?? null,
    });
    if (error) throw friendly(error);
  }

  async listFeedback(): Promise<FeedbackRow[]> {
    const { data, error } = await this.sb.rpc('platform_feedback');
    if (error) throw friendly(error);
    return ((data ?? []) as Record<string, unknown>[]).map((r) => rowToApp<FeedbackRow>(r));
  }

  async activateSubscription(orgId: string, a: SubscriptionActivation): Promise<void> {
    const { error } = await this.sb.rpc('platform_activate_offre', {
      p_org: orgId, p_offre: a.offre, p_vehicles: a.vehicles, p_metiers: a.metiers, p_cycle: a.cycle, p_until: a.until, p_note: a.note,
    });
    if (error) throw friendly(error);
  }

  async staffPaymentLink(input: StaffLinkInput): Promise<{ paymentId: string; url: string; amountTtc: number; amountHt: number }> {
    return this.billing({ action: 'staff_link', ...input });
  }

  async setOrgTarif(orgId: string, tarif: CustomTariff | null): Promise<void> {
    const { error } = await this.sb.rpc('platform_set_tarif', { p_org: orgId, p_tarif: tarif ?? {} });
    if (error) throw friendly(error);
  }

  async getOrgTarif(orgId: string): Promise<CustomTariff | null> {
    const { data, error } = await this.sb.from('org_tarifs').select('tarif').eq('org_id', orgId).maybeSingle();
    if (error) throw friendly(error);
    return (data?.tarif as CustomTariff) ?? null;
  }

  async startMetierTrial(m: MetierPaye): Promise<string> {
    const { data, error } = await this.sb.rpc('start_metier_trial', { p_metier: m });
    if (error) throw friendly(error);
    return data as string;
  }

  async listAudit(limit = 200): Promise<AuditEntry[]> {
    const { data, error } = await this.sb
      .from('audit_log')
      .select('id, at, user_email, table_name, row_id, action, label, changes')
      .eq('org_id', this.orgId)
      .order('at', { ascending: false })
      .limit(limit);
    if (error) throw friendly(error);
    return (data ?? []).map((r) => rowToApp<AuditEntry>(r));
  }

  async uploadClientDocument(image: Blob, clientId: string): Promise<string> {
    if (!this.orgId) throw new Error('Session expirée, reconnectez-vous.');
    const path = `${this.orgId}/${clientId}/${crypto.randomUUID()}.jpg`;
    const { error } = await this.sb.storage.from(CLIENT_DOC_BUCKET).upload(path, image, { contentType: 'image/jpeg', upsert: false });
    if (error) throw new Error(`Envoi de la photo impossible : ${error.message}`);
    return path;
  }

  async clientDocumentUrls(paths: string[]): Promise<Record<string, string>> {
    return this.signed(CLIENT_DOC_BUCKET, paths);
  }

  async deleteClientDocument(path: string): Promise<void> {
    if (path.startsWith('data:')) return;
    await this.sb.storage.from(CLIENT_DOC_BUCKET).remove([path]);
  }

  async uploadReceipt(file: Blob): Promise<string> {
    if (!this.orgId) throw new Error('Session expirée, reconnectez-vous.');
    const ext = file.type === 'application/pdf' ? 'pdf' : file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
    const path = `${this.orgId}/${crypto.randomUUID()}.${ext}`;
    const { error } = await this.sb.storage.from(RECEIPT_BUCKET).upload(path, file, { contentType: file.type || 'image/jpeg', upsert: false });
    if (error) throw new Error(`Envoi du justificatif impossible : ${error.message}`);
    return path;
  }

  async receiptUrls(paths: string[]): Promise<Record<string, string>> {
    return this.signed(RECEIPT_BUCKET, paths);
  }

  async deleteReceipt(path: string): Promise<void> {
    if (path.startsWith('data:')) return;
    await this.sb.storage.from(RECEIPT_BUCKET).remove([path]);
  }

  private async signed(bucket: string, paths: string[]): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    const stored = paths.filter((p) => !p.startsWith('data:'));
    for (const p of paths) if (p.startsWith('data:')) out[p] = p;
    if (!stored.length) return out;
    const { data, error } = await this.sb.storage.from(bucket).createSignedUrls(stored, 3600);
    if (error) throw friendly(error);
    for (const d of data ?? []) if (d.path && d.signedUrl) out[d.path] = d.signedUrl;
    return out;
  }

  async deleteVehiclePhoto(url: string): Promise<void> {
    const path = storagePath(url, PHOTO_BUCKET);
    if (!path) return;
    await this.sb.storage.from(PHOTO_BUCKET).remove([path]);
  }

  async setDailyDigest(on: boolean): Promise<void> {
    const { error } = await this.sb.rpc('set_daily_digest', { p_org: this.orgId, p_on: on });
    if (error) throw friendly(error);
  }

  async listSubscriptionRequests(): Promise<SubscriptionRequest[]> {
    const { data, error } = await this.sb
      .from('subscription_requests')
      .select('*')
      .eq('org_id', this.orgId)
      .order('created_at', { ascending: false });
    if (error) throw friendly(error);
    return (data ?? []).map((r) => rowToApp<SubscriptionRequest>(r));
  }

  async requestSubscription(req: Omit<SubscriptionRequest, 'id' | 'status' | 'createdAt'>): Promise<SubscriptionRequest> {
    if (!this.orgId) throw new Error('Session expirée, reconnectez-vous.');
    const { data, error } = await this.sb
      .from('subscription_requests')
      .insert({
        org_id: this.orgId, plan: req.plan, vehicles: req.vehicles, billing: req.billing, amount: req.amount, contact_phone: req.contactPhone,
        offre: req.offre ?? 'metiers', metiers: req.metiers ?? [], kind: req.kind ?? 'activation',
      })
      .select('*')
      .single();
    if (error) throw friendly(error);
    return rowToApp<SubscriptionRequest>(data);
  }

  // ---------------------------------------------------------------- abonnement en libre-service
  private async billing<T>(body: Record<string, unknown>): Promise<T> {
    const { data, error } = await this.sb.functions.invoke('billing', { body });
    if (error) {
      // Le message utile est dans le corps de la réponse.
      let msg = 'Le service de paiement ne répond pas. Réessayez dans un instant.';
      try {
        const ctx = (error as { context?: Response }).context;
        const j = ctx ? await ctx.json() : null;
        if (j?.error) msg = j.error;
      } catch {
        /* corps illisible : message par défaut */
      }
      throw new Error(msg);
    }
    return data as T;
  }

  async startCheckout(input: CheckoutInput): Promise<{ paymentId: string; url: string }> {
    return this.billing({ action: 'checkout', ...input, origin: window.location.origin });
  }

  async confirmPayment(paymentId: string): Promise<SubscriptionPayment> {
    const p = await this.billing<Record<string, unknown>>({ action: 'confirm', paymentId });
    return rowToApp<SubscriptionPayment>(p);
  }

  async vtcHandOver(paymentIds: string[]): Promise<number> {
    const { data, error } = await this.sb.rpc('vtc_hand_over', { p_ids: paymentIds });
    if (error) throw friendly(error);
    return Number(data ?? 0);
  }

  async listSubscriptionPayments(): Promise<SubscriptionPayment[]> {
    const { data, error } = await this.sb.from('subscription_payments').select('*').eq('org_id', this.orgId).order('created_at', { ascending: false });
    if (error) throw friendly(error);
    return (data ?? []).map((r) => rowToApp<SubscriptionPayment>(r));
  }
}
