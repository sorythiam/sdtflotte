-- Yoon Fleet : nouvelle offre (2 janvier 2027). Un prix par véhicule plus un forfait par métier,
-- payés d'avance pour 6 ou 12 mois ; plus de paiement mensuel ; mise en service incluse.
-- Rejouable. À lancer après 049.
-- Ne modifie aucune ligne existante : ni le compte SDT, ni les abonnements en cours, ni les
-- paiements en attente (ils gardent offre = null et s'activent selon l'ancienne règle).

-- 1. Paiements : 6 mois, pilote de 3 mois, ajout en cours de période, détail des lignes.
alter table public.subscription_payments drop constraint if exists subscription_payments_billing_check;
alter table public.subscription_payments add constraint subscription_payments_billing_check
  check (billing in ('annuel', 'semestriel', 'pilote', 'mensuel')); -- mensuel : historique seulement
alter table public.subscription_payments drop constraint if exists subscription_payments_item_check;
alter table public.subscription_payments add constraint subscription_payments_item_check
  check (item in ('abonnement', 'ajout', 'vtc')); -- vtc : ancien module, historique seulement
alter table public.subscription_payments add column if not exists offre text;
alter table public.subscription_payments add column if not exists metiers text[] not null default '{}';
alter table public.subscription_payments add column if not exists lines jsonb;
do $$ begin
  alter table public.subscription_payments add constraint subscription_payments_offre_check check (offre is null or offre in ('metiers', 'entreprise'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.subscription_payments add constraint subscription_payments_metiers_check check (metiers <@ array['vtc', 'tourisme']);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.subscription_payments add constraint subscription_payments_lines_check
    check (lines is null or (jsonb_typeof(lines) = 'array' and octet_length(lines::text) < 20000));
exception when duplicate_object then null; end $$;
-- Aucun nouveau paiement d'un mois : l'historique reste lisible.
create or replace function public.no_monthly_payment()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.billing = 'mensuel' then raise exception 'Le paiement au mois n''existe plus : 6 ou 12 mois.' using errcode = 'P0001'; end if;
  return new;
end $$;
drop trigger if exists subscription_payments_no_monthly on public.subscription_payments;
create trigger subscription_payments_no_monthly before insert on public.subscription_payments
  for each row execute function no_monthly_payment();
revoke execute on function public.no_monthly_payment() from public, anon, authenticated;

-- 2. Entreprise : offre payée, métiers payés et leur échéance, essais de métier.
alter table public.organizations drop constraint if exists organizations_billing_cycle_check;
alter table public.organizations add constraint organizations_billing_cycle_check
  check (billing_cycle is null or billing_cycle in ('annuel', 'semestriel', 'pilote', 'mensuel'));
alter table public.organizations add column if not exists offre text;
alter table public.organizations add column if not exists metiers_payes text[] not null default '{}';
alter table public.organizations add column if not exists tourisme_until timestamptz;
alter table public.organizations add column if not exists metier_trials jsonb;
do $$ begin
  alter table public.organizations add constraint organizations_offre_check check (offre is null or offre in ('metiers', 'entreprise'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.organizations add constraint organizations_metiers_payes_check check (metiers_payes <@ array['vtc', 'tourisme']);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.organizations add constraint organizations_metier_trials_check
    check (metier_trials is null or (jsonb_typeof(metier_trials) = 'object' and octet_length(metier_trials::text) < 1000));
exception when duplicate_object then null; end $$;

create or replace function public.protect_billing_fields()
returns trigger language plpgsql set search_path = public as $$
begin
  if coalesce(auth.role(), '') = 'authenticated'
     and coalesce(current_setting('yoonfleet.staff_update', true), '') <> 'on' and (
    new.plan is distinct from old.plan or
    new.vehicle_quota is distinct from old.vehicle_quota or
    new.trial_ends_at is distinct from old.trial_ends_at or
    new.paid_until is distinct from old.paid_until or
    new.billing_cycle is distinct from old.billing_cycle or
    new.vtc_until is distinct from old.vtc_until or
    new.tourisme_until is distinct from old.tourisme_until or
    new.offre is distinct from old.offre or
    new.metiers_payes is distinct from old.metiers_payes or
    new.metier_trials is distinct from old.metier_trials or
    new.currency is distinct from old.currency
  ) then
    raise exception 'formule, quota et devise modifiables par Yoon Fleet uniquement';
  end if;
  return new;
end $$;

-- 3. Tarif par client : à part, lisible par l'équipe seulement (la note reste interne).
create table if not exists public.org_tarifs (
  org_id uuid primary key references public.organizations (id) on delete cascade,
  tarif jsonb not null check (jsonb_typeof(tarif) = 'object' and octet_length(tarif::text) < 4000),
  updated_at timestamptz not null default now(),
  updated_by text
);
alter table public.org_tarifs enable row level security;
drop policy if exists org_tarifs_staff on public.org_tarifs;
create policy org_tarifs_staff on public.org_tarifs for select using (is_platform_staff());

-- Journal de l'équipe (tarifs, liens de paiement) : invisible des clients.
create table if not exists public.platform_journal (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  by_email text,
  org_id uuid references public.organizations (id) on delete set null,
  action text not null,
  details jsonb
);
alter table public.platform_journal enable row level security;
drop policy if exists platform_journal_staff on public.platform_journal;
create policy platform_journal_staff on public.platform_journal for select using (is_platform_staff());

/** Pose ou retire le tarif d'un client. Compte équipe contact@yoonfleet.com uniquement. */
create or replace function public.platform_set_tarif(p_org uuid, p_tarif jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if not is_platform_staff() or v_email <> 'contact@yoonfleet.com' then
    raise exception 'Réservé au compte équipe contact@yoonfleet.com.' using errcode = '42501';
  end if;
  if not exists (select 1 from organizations where id = p_org) then raise exception 'Entreprise introuvable.' using errcode = 'P0001'; end if;
  if p_tarif is null or p_tarif = '{}'::jsonb then
    delete from org_tarifs where org_id = p_org;
  else
    if jsonb_typeof(p_tarif) <> 'object' then raise exception 'Tarif invalide.' using errcode = 'P0001'; end if;
    insert into org_tarifs (org_id, tarif, updated_at, updated_by) values (p_org, p_tarif, now(), v_email)
      on conflict (org_id) do update set tarif = excluded.tarif, updated_at = now(), updated_by = v_email;
  end if;
  insert into platform_journal (by_email, org_id, action, details) values (v_email, p_org, 'tarif', p_tarif);
end $$;
revoke all on function public.platform_set_tarif(uuid, jsonb) from public, anon;
grant execute on function public.platform_set_tarif(uuid, jsonb) to authenticated;

/** Prix du client connecté, sans la note interne : pour que l'écran de paiement affiche le bon montant. */
create or replace function public.my_tarif()
returns jsonb language sql stable security definer set search_path = public as $$
  select t.tarif - 'note'
    from org_tarifs t
    join memberships m on m.org_id = t.org_id and m.user_id = auth.uid()
   limit 1;
$$;
revoke all on function public.my_tarif() from public, anon;
grant execute on function public.my_tarif() to authenticated;

-- 4. Demandes (pays sans paiement en ligne, devis flotte d'entreprise).
alter table public.subscription_requests drop constraint if exists subscription_requests_billing_check;
alter table public.subscription_requests add constraint subscription_requests_billing_check
  check (billing in ('annuel', 'semestriel', 'mensuel'));
alter table public.subscription_requests add column if not exists offre text;
alter table public.subscription_requests add column if not exists metiers text[] not null default '{}';
alter table public.subscription_requests add column if not exists kind text not null default 'activation';
do $$ begin
  alter table public.subscription_requests add constraint subscription_requests_kind_check check (kind in ('activation', 'devis'));
exception when duplicate_object then null; end $$;
create or replace function public.no_monthly_request()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.billing = 'mensuel' then raise exception 'Le paiement au mois n''existe plus : 6 ou 12 mois.' using errcode = 'P0001'; end if;
  return new;
end $$;
drop trigger if exists subscription_requests_no_monthly on public.subscription_requests;
create trigger subscription_requests_no_monthly before insert on public.subscription_requests
  for each row execute function no_monthly_request();
revoke execute on function public.no_monthly_request() from public, anon, authenticated;

-- 5. Activation d'un paiement reçu.
--    Nouvelle offre : la période commence à l'échéance en cours (renouvellement) ou maintenant,
--    dure 6, 12 (ou 3 pour le pilote) mois, même jour du mois ; les métiers payés ont la même échéance.
--    Ajout en cours de période : l'échéance ne bouge pas.
--    Ancien paiement (offre null, créé avant cette migration) : règle d'avant, inchangée.
create or replace function public.activate_subscription(p_id uuid, p_raw jsonb default null)
returns subscription_payments language plpgsql security definer set search_path = public as $$
declare
  p subscription_payments;
  o organizations;
  y int := extract(year from now() at time zone 'Africa/Dakar');
  n int;
  s timestamptz := now();
  e timestamptz;
  step interval;
begin
  select * into p from subscription_payments where id = p_id for update;
  if not found then raise exception 'Paiement inconnu'; end if;
  if p.status = 'payee' then return p; end if;
  select * into o from organizations where id = p.org_id for update;
  step := case p.billing when 'annuel' then interval '12 months' when 'semestriel' then interval '6 months'
                         when 'pilote' then interval '3 months' else interval '1 month' end;
  if p.item = 'ajout' then
    if o.paid_until is null or o.paid_until <= now() then raise exception 'Aucune période en cours pour cet ajout'; end if;
    e := o.paid_until;
  else
    if p.item = 'vtc' and o.vtc_until is not null and o.vtc_until > s then s := o.vtc_until; end if;
    if p.item = 'abonnement' and p.offre is not null and o.paid_until is not null and o.paid_until > s then s := o.paid_until; end if;
    e := s + step; -- 31 janvier + 1 mois = dernier jour de février
  end if;
  insert into saas_invoice_counters (year, last) values (y, 1)
    on conflict (year) do update set last = saas_invoice_counters.last + 1
    returning last into n;
  update subscription_payments set
    status = 'payee', paid_at = now(), period_start = s, period_end = e,
    invoice_number = 'YF-' || y || '-' || lpad(n::text, 4, '0'),
    raw = coalesce(p_raw, raw)
  where id = p_id returning * into p;
  if p.item = 'vtc' then
    update organizations set vtc_until = e where id = p.org_id;
  elsif p.offre is null then
    update organizations set
      plan = p.plan, vehicle_quota = p.vehicles, paid_until = e, billing_cycle = p.billing, trial_ends_at = null
    where id = p.org_id;
  else
    update organizations set
      plan = p.plan, vehicle_quota = p.vehicles, offre = p.offre, metiers_payes = p.metiers,
      paid_until = case when p.item = 'ajout' then paid_until else e end,
      billing_cycle = case when p.item = 'ajout' then billing_cycle else p.billing end,
      trial_ends_at = null,
      vtc_until = case when 'vtc' = any (p.metiers) then greatest(coalesce(vtc_until, e), e) else vtc_until end,
      tourisme_until = case when 'tourisme' = any (p.metiers) then greatest(coalesce(tourisme_until, e), e) else tourisme_until end
    where id = p.org_id;
  end if;
  return p;
end $$;
revoke all on function public.activate_subscription(uuid, jsonb) from public, anon, authenticated;

-- 6. Essai de 7 jours d'un nouveau métier, une seule fois, pour un compte payant.
create or replace function public.start_metier_trial(p_metier text)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare
  v_org uuid;
  o organizations;
  v_end timestamptz := now() + interval '7 days';
begin
  if p_metier not in ('vtc', 'tourisme') then raise exception 'Métier inconnu.' using errcode = 'P0001'; end if;
  select m.org_id into v_org from memberships m where m.user_id = auth.uid() and m.role = 'admin' limit 1;
  if v_org is null then raise exception 'Réservé à l''administrateur du compte.' using errcode = '42501'; end if;
  select * into o from organizations where id = v_org for update;
  if o.paid_until is null or o.paid_until + interval '7 days' <= now() then
    raise exception 'L''essai d''un métier est réservé aux comptes abonnés.' using errcode = 'P0001';
  end if;
  if o.metier_trials ? p_metier then raise exception 'Ce métier a déjà été essayé.' using errcode = 'P0001'; end if;
  if (p_metier = 'vtc' and o.vtc_until > now()) or (p_metier = 'tourisme' and o.tourisme_until > now())
     or (o.offre is null and p_metier = 'tourisme') then
    raise exception 'Ce métier est déjà inclus.' using errcode = 'P0001';
  end if;
  perform set_config('yoonfleet.staff_update', 'on', true);
  update organizations set metier_trials = coalesce(metier_trials, '{}'::jsonb) || jsonb_build_object(p_metier, v_end) where id = v_org;
  perform set_config('yoonfleet.staff_update', '', true);
  insert into audit_log (org_id, user_id, user_email, table_name, row_id, action, label, changes)
  values (v_org, auth.uid(), auth.jwt() ->> 'email', 'organizations', v_org, 'modification',
          'Essai de 7 jours : ' || case p_metier when 'vtc' then 'Chauffeurs VTC' else 'Excursions et navettes' end, 'metier_trials');
  return v_end;
end $$;
revoke all on function public.start_metier_trial(text) from public, anon;
grant execute on function public.start_metier_trial(text) to authenticated;

-- 7. Activation manuelle par l'équipe (paiement reçu hors ligne) : 6 ou 12 mois, ou pilote ; jamais un mois.
create or replace function public.platform_activate(p_org uuid, p_plan text, p_vehicles integer, p_cycle text, p_until date, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  raise exception 'Le paiement au mois n''existe plus : utilisez l''activation 6 ou 12 mois.' using errcode = 'P0001';
end $$;

create or replace function public.platform_activate_offre(
  p_org uuid, p_offre text, p_vehicles integer, p_metiers text[], p_cycle text, p_until date, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_until timestamptz := (p_until::timestamp + interval '23 hours 59 minutes') at time zone 'UTC';
begin
  if not is_platform_staff() then raise exception 'Réservé à l''équipe Yoon Fleet.' using errcode = '42501'; end if;
  if p_offre not in ('metiers', 'entreprise') then raise exception 'Offre inconnue.' using errcode = 'P0001'; end if;
  if p_cycle not in ('annuel', 'semestriel', 'pilote') then raise exception 'Durée : 6 ou 12 mois (ou pilote).' using errcode = 'P0001'; end if;
  if p_offre = 'entreprise' and p_cycle = 'semestriel' then raise exception 'La flotte d''entreprise se souscrit pour 12 mois.' using errcode = 'P0001'; end if;
  if p_vehicles not between 1 and 10000 then raise exception 'Nombre de véhicules invalide.' using errcode = 'P0001'; end if;
  if not (coalesce(p_metiers, '{}') <@ array['vtc', 'tourisme']) then raise exception 'Métier inconnu.' using errcode = 'P0001'; end if;
  if p_until is null or p_until <= current_date then raise exception 'La date de fin doit être dans le futur.' using errcode = 'P0001'; end if;
  perform set_config('yoonfleet.staff_update', 'on', true);
  update organizations set plan = case when p_offre = 'entreprise' then 'entreprise' else 'pro' end,
    vehicle_quota = p_vehicles, billing_cycle = p_cycle, offre = p_offre,
    metiers_payes = case when p_offre = 'entreprise' then '{}' else coalesce(p_metiers, '{}') end,
    paid_until = v_until, trial_ends_at = null,
    vtc_until = case when 'vtc' = any (p_metiers) then greatest(coalesce(vtc_until, v_until), v_until) else vtc_until end,
    tourisme_until = case when 'tourisme' = any (p_metiers) then greatest(coalesce(tourisme_until, v_until), v_until) else tourisme_until end
  where id = p_org;
  if not found then raise exception 'Entreprise introuvable.' using errcode = 'P0001'; end if;
  perform set_config('yoonfleet.staff_update', '', true);
  update subscription_requests set status = 'payee' where org_id = p_org and status in ('nouvelle', 'en_cours');
  insert into org_followups (org_id, status, note, updated_at, updated_by)
  values (p_org, 'onboarde', nullif(left(trim(coalesce(p_note, '')), 1000), ''), now(), auth.uid())
  on conflict (org_id) do update set status = 'onboarde',
    note = coalesce(nullif(left(trim(coalesce(p_note, '')), 1000), ''), org_followups.note),
    updated_at = now(), updated_by = auth.uid();
  insert into platform_journal (by_email, org_id, action, details)
  values (auth.jwt() ->> 'email', p_org, 'activation', jsonb_build_object('offre', p_offre, 'vehicules', p_vehicles, 'metiers', p_metiers, 'duree', p_cycle, 'fin', p_until));
end $$;
revoke all on function public.platform_activate_offre(uuid, text, integer, text[], text, date, text) from public, anon;
grant execute on function public.platform_activate_offre(uuid, text, integer, text[], text, date, text) to authenticated;

-- 8. Rappels de renouvellement envoyés (30, 15 et 3 jours avant l'échéance) : un seul par échéance.
create table if not exists public.billing_reminders (
  org_id uuid not null references public.organizations (id) on delete cascade,
  period_end timestamptz not null,
  days int not null,
  sent_at timestamptz not null default now(),
  primary key (org_id, period_end, days)
);
alter table public.billing_reminders enable row level security; -- fonction serveur seulement
