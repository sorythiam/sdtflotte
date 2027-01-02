import type { AiRequest, AiResponse } from '../domain/ai';
import type { FleetMode } from '../domain/fleetInterne';
import type { FeedbackInput, FeedbackRow } from '../domain/feedback';
import type { BillingSettings } from '../domain/billing';
import type { BookingRequest, BookingRequestInput, BookingStatus, PublicBookingInfo } from '../domain/booking';
import type { ContractSettings } from '../domain/contract';
import type { AuditEntry, Invitation, Member, Organization, Role, SubscriptionRequest, TableName, Tables, Activite } from '../domain/types';
import type { SubscriptionPayment } from '../domain/saas';
import type { Billing, CustomTariff, MetierPaye, Offre, PayBilling } from '../domain/pricing';
import type { DepositMethod, PortalClient, PortalInfo } from '../domain/portal';
import type { FollowStatus, SignupRow } from '../domain/platform';

export type Row<T extends TableName> = Tables[T];
export type NewRow<T extends TableName> = Omit<Tables[T], 'id'>;

/** Coordonnées du gérant laissées à l'inscription, et publicité d'origine. */
export interface SignupContact {
  contactName: string;
  contactPhone: string;
  source: string | null;
  currency?: string; // XOF, XAF, GNF ou MRU
  waOptin?: boolean; // accepte les messages WhatsApp de Yoon Fleet
  fleetMode?: FleetMode; // loueur ou flotte interne
  activite?: Activite; // activité choisie à l'inscription
}

/** Devise : encore modifiable (aucun montant saisi) ? tarifs d'exemple déjà modifiés ? */
export interface CurrencyStatus {
  locked: boolean;
  ratesModified: boolean;
}

export interface SessionInfo {
  userId: string;
  userEmail: string;
  role: Role;
  org: Organization;
  /** Reçoit le récapitulatif des alertes par email chaque matin. */
  dailyDigest: boolean;
  /** Flotte interne : service et nom de la personne connectée. */
  unitId?: string | null;
  displayName?: string | null;
}

/** Ce que l'application attend d'une source de données : le mode démo ou Supabase. */
export interface Store {
  readonly mode: 'demo' | 'supabase';
  session(): Promise<SessionInfo | null>;
  signIn(email: string, password: string): Promise<void>;
  /**
   * orgName vide : la personne rejoint une entreprise qui l'a invitée.
   * `confirmation: true` : compte créé, l'adresse doit être confirmée par le lien reçu (ce n'est pas une erreur).
   */
  signUp(email: string, password: string, orgName: string, country: string, contact?: SignupContact): Promise<{ confirmation: boolean }>;
  /** Renvoie l'e-mail de confirmation d'inscription. */
  resendConfirmation(email: string): Promise<void>;
  /** « Mes activités » : métiers affichés dans le menu et métier principal (lot A). */
  setActivites(activites: string[], principal: string): Promise<void>;
  /** État de la devise (lot 3). */
  currencyStatus(): Promise<CurrencyStatus>;
  /** Change la devise tant qu'aucun montant n'existe ; `confirm` remplace des tarifs déjà modifiés. Erreur « TARIFS_MODIFIES » sinon. */
  changeCurrency(currency: string, confirm: boolean): Promise<void>;
  signOut(): Promise<void>;
  list<T extends TableName>(table: T): Promise<Row<T>[]>;
  insert<T extends TableName>(table: T, row: NewRow<T>): Promise<Row<T>>;
  update<T extends TableName>(table: T, id: string, patch: Partial<NewRow<T>>): Promise<Row<T>>;
  remove(table: TableName, id: string): Promise<void>;
  // Équipe
  listMembers(): Promise<Member[]>;
  listInvitations(): Promise<Invitation[]>;
  invite(email: string, role: Role, extra?: { unitId?: string | null; displayName?: string | null }): Promise<Invitation>;
  /** Flotte interne : service et nom d'un membre. */
  updateMemberUnit(userId: string, unitId: string | null, displayName?: string | null): Promise<void>;
  cancelInvitation(id: string): Promise<void>;
  updateMemberRole(userId: string, role: Role): Promise<void>;
  removeMember(userId: string): Promise<void>;
  // Paramètres
  updateOrganization(patch: OrgPatch): Promise<void>;
  changePassword(password: string): Promise<void>;
  /** Envoie un lien de réinitialisation du mot de passe (ne dit pas si le compte existe). */
  requestPasswordReset(email: string): Promise<void>;
  /** Le lien de réinitialisation a-t-il ouvert une session de récupération ? */
  hasRecoverySession(): Promise<boolean>;
  setDailyDigest(on: boolean): Promise<void>;
  /** Métier de l'entreprise : loueur ou flotte interne. */
  setFleetMode(mode: FleetMode): Promise<void>;
  /** Flotte interne : le responsable du service ou la direction valide ou refuse une demande. */
  decideVehicleRequest(id: string, approve: boolean, note: string | null): Promise<void>;
  /** Flotte interne : le demandeur (ou le gestionnaire) annule une demande pas encore partie. */
  cancelVehicleRequest(id: string): Promise<void>;
  /** Flotte interne : e-mail lié à une étape de la demande (sans effet bloquant s'il échoue). */
  notifyFleet(requestId: string, event: 'nouvelle' | 'validee' | 'refusee' | 'affectee'): Promise<void>;
  /** Copilote : propositions de l'IA (rien n'est enregistré). Erreur lisible si quota atteint ou service indisponible. */
  aiAssist(req: Omit<AiRequest, 'orgId'>): Promise<AiResponse>;
  /** Copilote disponible (clé de l'IA en place et interrupteur activé). */
  aiAvailable(): Promise<boolean>;
  /** Copilote : ce que le gérant a fait des propositions (mesure de la qualité). */
  aiOutcome(logId: string, outcome: 'accepte' | 'corrige' | 'partiel' | 'ignore', accepted: number): Promise<void>;
  // Photos des véhicules : envoi d'une image déjà réduite, renvoie son adresse publique
  uploadVehiclePhoto(image: Blob): Promise<string>;
  deleteVehiclePhoto(url: string): Promise<void>;
  // État des lieux : photos dans un espace privé, affichées par liens temporaires
  uploadInspectionPhoto(image: Blob, reservationId: string): Promise<string>;
  inspectionPhotoUrls(paths: string[]): Promise<Record<string, string>>;
  // Pièces des clients (identité, permis, photo) : espace privé, liens temporaires
  uploadClientDocument(image: Blob, clientId: string): Promise<string>;
  // Justificatifs des dépenses (ticket, facture) : espace privé, liens temporaires
  uploadReceipt(file: Blob): Promise<string>;
  receiptUrls(paths: string[]): Promise<Record<string, string>>;
  deleteReceipt(path: string): Promise<void>;
  // Journal des actions (direction)
  listAudit(limit?: number): Promise<AuditEntry[]>;
  // Console de l'équipe Yoon Fleet : inscriptions et appels d'onboarding
  isPlatformStaff(): Promise<boolean>;
  listSignups(): Promise<SignupRow[]>;
  setFollowup(orgId: string, status: FollowStatus, note: string | null, nextCall: string | null): Promise<void>;
  /** Console : un message WhatsApp d'accueil (0 bienvenue, 1 J+2, 2 J+7) est parti. */
  markWhatsapp(orgId: string, step: number): Promise<void>;
  /** Compte de l'équipe Yoon Fleet sans entreprise : son email, sinon null. Il n'ouvre que la console. */
  staffSession(): Promise<string | null>;
  /** Avis d'un utilisateur sur Yoon Fleet (lu seulement par l'équipe Yoon Fleet). */
  sendFeedback(f: FeedbackInput): Promise<void>;
  /** Équipe Yoon Fleet : tous les avis reçus. */
  listFeedback(): Promise<FeedbackRow[]>;
  /** Équipe Yoon Fleet : abonnement réglé au conseiller (hors paiement en ligne), 6 ou 12 mois ou pilote. */
  activateSubscription(orgId: string, a: SubscriptionActivation): Promise<void>;
  /** Équipe Yoon Fleet : lien de paiement préparé pour un client (6 ou 12 mois, devis entreprise, pilote). */
  staffPaymentLink(input: StaffLinkInput): Promise<{ paymentId: string; url: string; amountTtc: number; amountHt: number }>;
  /** Compte équipe contact@yoonfleet.com : tarif propre à un client (null = grille normale). */
  setOrgTarif(orgId: string, tarif: CustomTariff | null): Promise<void>;
  /** Équipe Yoon Fleet : tarif propre à un client, s'il existe. */
  getOrgTarif(orgId: string): Promise<CustomTariff | null>;
  /** Administrateur d'un compte payant : essai de 7 jours d'un nouveau métier, une seule fois. */
  startMetierTrial(m: MetierPaye): Promise<string>;
  clientDocumentUrls(paths: string[]): Promise<Record<string, string>>;
  deleteClientDocument(path: string): Promise<void>;
  // Réservation en ligne : pages publiques (sans connexion) et traitement des demandes
  publicBookingInfo(slug: string): Promise<PublicBookingInfo | null>;
  publicAvailability(slug: string, start: string, end: string, passengers?: number | null): Promise<Record<string, number>>;
  submitBookingRequest(slug: string, req: BookingRequestInput): Promise<void>;
  listBookingRequests(): Promise<BookingRequest[]>;
  updateBookingRequest(id: string, patch: { status: BookingStatus; reservationId?: string | null; declineReason?: string | null }): Promise<void>;
  listSubscriptionRequests(): Promise<SubscriptionRequest[]>;
  requestSubscription(req: Omit<SubscriptionRequest, 'id' | 'status' | 'createdAt'>): Promise<SubscriptionRequest>;
  // Abonnement en libre-service
  /** Crée le paiement et renvoie la page de paiement (Wave, Orange Money, carte). */
  startCheckout(input: CheckoutInput): Promise<{ paymentId: string; url: string }>;
  /** Vérifie un paiement auprès du prestataire et active la formule s'il est payé. */
  confirmPayment(paymentId: string): Promise<SubscriptionPayment>;
  listSubscriptionPayments(): Promise<SubscriptionPayment[]>;
  /** VTC : la direction confirme avoir reçu les espèces d'un encaisseur. Renvoie le nombre de versements remis. */
  vtcHandOver(paymentIds: string[]): Promise<number>;
  // Espace client (sans connexion, par le jeton du lien)
  portalInfo(token: string): Promise<PortalInfo | null>;
  portalSubmit(token: string, client: PortalClient, signerName: string, signature: string): Promise<void>;
  portalUpload(token: string, info: PortalInfo, slot: 'idFront' | 'idBack' | 'license', image: Blob): Promise<void>;
  portalDeclare(token: string, method: DepositMethod, reference: string, amount: number): Promise<void>;
  /** Excursions ouvertes à la réservation en ligne, et inscription d'un visiteur. */
  publicDepartures(slug: string): Promise<import('../domain/publicDepartures').PublicDepartures | null>;
  bookDeparture(slug: string, r: import('../domain/publicDepartures').SeatRequest): Promise<{ total: number; deposit: number | null; seatsLeft: number }>;
  /** Espace chauffeur VTC, par le jeton du lien (lecture seule). */
  driverPortal(token: string): Promise<import('../domain/driverPortal').DriverPortalInfo | null>;
  /** Démo seulement : simule la réponse du prestataire de paiement. */
  simulatePayment?(paymentId: string, paid: boolean): Promise<void>;
}

export interface OrgPatch {
  name?: string;
  country?: string;
  contract?: Partial<ContractSettings>;
  booking?: { enabled: boolean; slug: string };
  billing?: Partial<BillingSettings>;
}

export class StoreError extends Error {}

/** Paiement demandé par le client : une période de 6 ou 12 mois, ou un ajout au prorata. */
export interface CheckoutInput {
  kind: 'periode' | 'ajout';
  offre?: Offre;
  vehicles: number;
  metiers: MetierPaye[];
  billing?: PayBilling;
}

export interface SubscriptionActivation {
  offre: Offre;
  vehicles: number;
  metiers: MetierPaye[];
  cycle: Exclude<Billing, 'mensuel'>;
  until: string;
  note: string | null;
}

export interface StaffLinkInput {
  orgId: string;
  offre: Offre;
  vehicles: number;
  metiers: MetierPaye[];
  billing: Exclude<Billing, 'mensuel'>;
  deductPilot?: boolean;
}
