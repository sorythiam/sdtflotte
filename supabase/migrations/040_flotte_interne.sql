-- Yoon Fleet — mode « flotte interne » pour les entreprises, ONG et institutions.
-- Les véhicules ne sont pas loués : ils sont mis à disposition des employés.
-- Un employé demande un véhicule, son responsable de service valide, le gestionnaire de parc
-- affecte un véhicule (et un chauffeur), puis chaque sortie est notée dans le carnet de bord.

-- ---------------------------------------------------------------- mode de l'entreprise
alter table public.organizations add column if not exists fleet_mode text not null default 'location';
alter table public.organizations drop constraint if exists organizations_fleet_mode_check;
alter table public.organizations add constraint organizations_fleet_mode_check check (fleet_mode in ('location', 'interne'));

-- ---------------------------------------------------------------- rôle employé
-- L'employé ne voit que ses propres demandes : il est exclu de is_member(), qui ouvre la
-- lecture de toutes les données de l'entreprise (véhicules, dépenses, factures...).
alter table public.memberships drop constraint if exists memberships_role_check;
alter table public.memberships add constraint memberships_role_check
  check (role in ('admin', 'direction', 'agent', 'comptable', 'mecanicien', 'employe'));
alter table public.invitations drop constraint if exists invitations_role_check;
alter table public.invitations add constraint invitations_role_check
  check (role in ('admin', 'direction', 'agent', 'comptable', 'mecanicien', 'employe'));

create or replace function public.is_member(o uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from memberships where org_id = o and user_id = auth.uid() and role <> 'employe');
$$;

-- Tout membre, employé compris.
create or replace function public.in_org(o uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from memberships where org_id = o and user_id = auth.uid());
$$;
revoke execute on function public.in_org(uuid) from public, anon;
grant execute on function public.in_org(uuid) to authenticated;

-- L'employé lit sa propre appartenance et le nom, la devise et le mode de son entreprise.
drop policy if exists members_read_self on public.memberships;
create policy members_read_self on public.memberships for select using (user_id = auth.uid());
drop policy if exists org_read_member on public.organizations;
create policy org_read_member on public.organizations for select using (in_org(id));

-- Les employés ne comptent pas dans la limite d'utilisateurs de la formule Essentiel.
create or replace function public.check_invitation()
returns trigger language plpgsql security definer set search_path = public as $$
declare p text; n int;
begin
  new.email := lower(trim(new.email));
  new.invited_by := auth.uid();
  if exists (select 1 from memberships where org_id = new.org_id and lower(email) = new.email) then
    raise exception 'Cette personne fait déjà partie de l''équipe' using errcode = 'P0001';
  end if;
  select plan into p from organizations where id = new.org_id;
  if p = 'essentiel' and new.role <> 'employe' then
    select (select count(*) from memberships where org_id = new.org_id and role <> 'employe')
         + (select count(*) from invitations where org_id = new.org_id and role <> 'employe' and accepted_at is null and expires_at > now())
      into n;
    if n >= 3 then
      raise exception 'La formule Essentiel est limitée à 3 utilisateurs' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------- services
create table if not exists public.org_units (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (length(name) between 1 and 80),
  manager_user_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (org_id, name)
);
alter table public.org_units enable row level security;
drop policy if exists org_units_read on public.org_units;
create policy org_units_read on public.org_units for select using (in_org(org_id));
drop policy if exists org_units_write on public.org_units;
create policy org_units_write on public.org_units for all
  using (has_role(org_id, array['admin', 'direction'])) with check (has_role(org_id, array['admin', 'direction']));

alter table public.memberships add column if not exists unit_id uuid references public.org_units (id) on delete set null;
alter table public.memberships add column if not exists display_name text check (display_name is null or length(display_name) <= 80);
alter table public.invitations add column if not exists unit_id uuid references public.org_units (id) on delete set null;
alter table public.invitations add column if not exists display_name text check (display_name is null or length(display_name) <= 80);

-- À la connexion : rejoint les entreprises qui ont invité l'adresse, avec le service et le nom.
create or replace function public.accept_invitations()
returns int language plpgsql security definer set search_path = public as $$
declare v_email text; n int;
begin
  select lower(email) into v_email from auth.users where id = auth.uid() and email_confirmed_at is not null;
  if v_email is null then return 0; end if;
  insert into memberships (org_id, user_id, role, email, unit_id, display_name)
    select org_id, auth.uid(), role, v_email, unit_id, display_name from invitations
    where lower(email) = v_email and accepted_at is null and expires_at > now()
    on conflict (org_id, user_id) do nothing;
  get diagnostics n = row_count;
  update invitations set accepted_at = now()
    where lower(email) = v_email and accepted_at is null and expires_at > now();
  return n;
end $$;

-- ---------------------------------------------------------------- demandes de véhicule
create table if not exists public.vehicle_requests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  number text not null,
  requester_id uuid references auth.users (id) on delete set null,
  requester_name text not null check (length(requester_name) between 1 and 80),
  unit_id uuid references public.org_units (id) on delete set null,
  start timestamptz not null,
  "end" timestamptz not null,
  purpose text not null check (length(purpose) between 1 and 300),
  destination text not null check (length(destination) between 1 and 160),
  passengers int not null default 1 check (passengers between 1 and 100),
  with_driver boolean not null default false,
  status text not null default 'en_attente'
    check (status in ('en_attente', 'validee', 'refusee', 'affectee', 'en_cours', 'terminee', 'annulee')),
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  decision_note text check (decision_note is null or length(decision_note) <= 300),
  vehicle_id uuid references public.vehicles (id) on delete set null,
  driver_id uuid references public.drivers (id) on delete set null,
  vehicle_label text check (vehicle_label is null or length(vehicle_label) <= 80),
  notes text check (notes is null or length(notes) <= 1000),
  created_at timestamptz not null default now(),
  check ("end" > start),
  unique (org_id, number)
);
create index if not exists vehicle_requests_org_start on public.vehicle_requests (org_id, start);
alter table public.vehicle_requests enable row level security;

-- Responsable du service de la demande.
create or replace function public.manages_unit(u uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select u is not null and exists (select 1 from org_units where id = u and manager_user_id = auth.uid());
$$;
revoke execute on function public.manages_unit(uuid) from public, anon;
grant execute on function public.manages_unit(uuid) to authenticated;

drop policy if exists vehicle_requests_read on public.vehicle_requests;
create policy vehicle_requests_read on public.vehicle_requests for select using (
  is_member(org_id) or requester_id = auth.uid() or manages_unit(unit_id));
-- Tout membre fait une demande pour lui-même ; le gestionnaire peut en saisir une pour un employé.
drop policy if exists vehicle_requests_insert on public.vehicle_requests;
create policy vehicle_requests_insert on public.vehicle_requests for insert with check (
  in_org(org_id) and status = 'en_attente' and vehicle_id is null
  and (requester_id = auth.uid() or has_role(org_id, array['admin', 'direction', 'agent'])));
-- Affectation, départ, retour : le gestionnaire de parc. Validation et annulation passent par les fonctions ci-dessous.
drop policy if exists vehicle_requests_update on public.vehicle_requests;
create policy vehicle_requests_update on public.vehicle_requests for update
  using (has_role(org_id, array['admin', 'direction', 'agent'])) with check (has_role(org_id, array['admin', 'direction', 'agent']));
drop policy if exists vehicle_requests_delete on public.vehicle_requests;
create policy vehicle_requests_delete on public.vehicle_requests for delete using (has_role(org_id, array['admin', 'direction']));

-- Numéro DV-AAAA-NNNN et contrôles : véhicule et chauffeur de l'entreprise, véhicule libre.
create or replace function public.check_vehicle_request()
returns trigger language plpgsql security definer set search_path = public as $$
declare y text; n int;
begin
  if tg_op = 'INSERT' then
    y := to_char(new.start at time zone 'UTC', 'YYYY');
    select coalesce(max((regexp_match(number, '^DV-\d{4}-(\d+)$'))[1]::int), 0) + 1 into n
      from vehicle_requests where org_id = new.org_id and number like 'DV-' || y || '-%';
    new.number := 'DV-' || y || '-' || lpad(n::text, 4, '0');
    if new.unit_id is not null and not exists (select 1 from org_units where id = new.unit_id and org_id = new.org_id) then
      raise exception 'Service inconnu' using errcode = 'P0001';
    end if;
  end if;
  if new.vehicle_id is not null and not exists (select 1 from vehicles where id = new.vehicle_id and org_id = new.org_id) then
    raise exception 'Véhicule inconnu' using errcode = 'P0001';
  end if;
  if new.driver_id is not null and not exists (select 1 from drivers where id = new.driver_id and org_id = new.org_id) then
    raise exception 'Chauffeur inconnu' using errcode = 'P0001';
  end if;
  if new.vehicle_id is not null and new.status in ('affectee', 'en_cours') then
    if exists (select 1 from reservations r where r.vehicle_id = new.vehicle_id and r.status in ('reservee', 'en_cours')
               and tstzrange(r.start, r."end", '[)') && tstzrange(new.start, new."end", '[)'))
       or exists (select 1 from departures d where d.vehicle_id = new.vehicle_id and d.status in ('ouverte', 'confirmee')
               and tstzrange(d.start, d."end", '[)') && tstzrange(new.start, new."end", '[)'))
       or exists (select 1 from vehicle_requests q where q.id <> new.id and q.vehicle_id = new.vehicle_id and q.status in ('affectee', 'en_cours')
               and tstzrange(q.start, q."end", '[)') && tstzrange(new.start, new."end", '[)')) then
      raise exception 'request_vehicle_busy' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.check_vehicle_request() from public, anon, authenticated;
drop trigger if exists vehicle_requests_check on public.vehicle_requests;
create trigger vehicle_requests_check before insert or update on public.vehicle_requests for each row execute function check_vehicle_request();

-- Réciproque : une location ou une sortie ne prend pas un véhicule affecté à une demande.
create or replace function public.check_requests_free()
returns trigger language plpgsql security definer set search_path = public as $$
declare live boolean;
begin
  live := case when tg_table_name = 'reservations' then new.status in ('reservee', 'en_cours')
               else new.status in ('ouverte', 'confirmee') end;
  if live and new.vehicle_id is not null and exists (
       select 1 from vehicle_requests q where q.vehicle_id = new.vehicle_id and q.status in ('affectee', 'en_cours')
       and tstzrange(q.start, q."end", '[)') && tstzrange(new.start, new."end", '[)')) then
    raise exception 'request_vehicle_busy' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke execute on function public.check_requests_free() from public, anon, authenticated;
drop trigger if exists reservations_requests on public.reservations;
create trigger reservations_requests before insert or update of vehicle_id, start, "end", status on public.reservations
  for each row execute function check_requests_free();
drop trigger if exists departures_requests on public.departures;
create trigger departures_requests before insert or update of vehicle_id, start, "end", status on public.departures
  for each row execute function check_requests_free();

-- Validation par le responsable du service (ou la direction).
create or replace function public.decide_vehicle_request(p_id uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r vehicle_requests;
begin
  select * into r from vehicle_requests where id = p_id;
  if r.id is null then raise exception 'Demande introuvable' using errcode = 'P0001'; end if;
  if not (has_role(r.org_id, array['admin', 'direction']) or manages_unit(r.unit_id)) then
    raise exception 'Seul le responsable du service ou la direction peut valider cette demande.' using errcode = '42501';
  end if;
  if r.status <> 'en_attente' then raise exception 'Cette demande a déjà été traitée.' using errcode = 'P0001'; end if;
  update vehicle_requests
     set status = case when p_approve then 'validee' else 'refusee' end,
         decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(coalesce(p_note, '')), '')
   where id = p_id;
end $$;
revoke execute on function public.decide_vehicle_request(uuid, boolean, text) from public, anon;
grant execute on function public.decide_vehicle_request(uuid, boolean, text) to authenticated;

-- Annulation par le demandeur tant que la sortie n'a pas commencé.
create or replace function public.cancel_vehicle_request(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r vehicle_requests;
begin
  select * into r from vehicle_requests where id = p_id;
  if r.id is null then raise exception 'Demande introuvable' using errcode = 'P0001'; end if;
  if not (r.requester_id = auth.uid() or has_role(r.org_id, array['admin', 'direction', 'agent'])) then
    raise exception 'Vous ne pouvez pas annuler cette demande.' using errcode = '42501';
  end if;
  if r.status not in ('en_attente', 'validee', 'affectee') then
    raise exception 'Cette demande ne peut plus être annulée.' using errcode = 'P0001';
  end if;
  update vehicle_requests set status = 'annulee' where id = p_id;
end $$;
revoke execute on function public.cancel_vehicle_request(uuid) from public, anon;
grant execute on function public.cancel_vehicle_request(uuid) to authenticated;

-- ---------------------------------------------------------------- carnet de bord
create table if not exists public.vehicle_trips (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  request_id uuid references public.vehicle_requests (id) on delete set null,
  driver_name text not null check (length(driver_name) between 1 and 80),
  driver_id uuid references public.drivers (id) on delete set null,
  unit_id uuid references public.org_units (id) on delete set null,
  purpose text not null check (length(purpose) between 1 and 300),
  destination text not null check (length(destination) between 1 and 160),
  started_at timestamptz not null,
  ended_at timestamptz,
  km_start int not null check (km_start between 0 and 5000000),
  km_end int check (km_end is null or km_end between 0 and 5000000),
  notes text check (notes is null or length(notes) <= 1000),
  created_at timestamptz not null default now(),
  check (ended_at is null or ended_at >= started_at),
  check (km_end is null or km_end >= km_start)
);
create index if not exists vehicle_trips_org_started on public.vehicle_trips (org_id, started_at);
create unique index if not exists vehicle_trips_one_open on public.vehicle_trips (vehicle_id) where ended_at is null;
alter table public.vehicle_trips enable row level security;
drop policy if exists vehicle_trips_read on public.vehicle_trips;
create policy vehicle_trips_read on public.vehicle_trips for select using (is_member(org_id));
drop policy if exists vehicle_trips_write on public.vehicle_trips;
create policy vehicle_trips_write on public.vehicle_trips for all
  using (has_role(org_id, array['admin', 'direction', 'agent'])) with check (has_role(org_id, array['admin', 'direction', 'agent']));

-- Au retour, le kilométrage du véhicule avance (jamais en arrière).
create or replace function public.trip_mileage()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from vehicles where id = new.vehicle_id and org_id = new.org_id) then
    raise exception 'Véhicule inconnu' using errcode = 'P0001';
  end if;
  if new.km_end is not null then
    update vehicles set mileage = greatest(mileage, new.km_end) where id = new.vehicle_id;
  end if;
  return new;
end $$;
revoke execute on function public.trip_mileage() from public, anon, authenticated;
drop trigger if exists vehicle_trips_mileage on public.vehicle_trips;
create trigger vehicle_trips_mileage before insert or update on public.vehicle_trips for each row execute function trip_mileage();

-- Journal des actions
drop trigger if exists vehicle_requests_audit on public.vehicle_requests;
create trigger vehicle_requests_audit after insert or update or delete on public.vehicle_requests for each row execute function write_audit();
drop trigger if exists vehicle_trips_audit on public.vehicle_trips;
create trigger vehicle_trips_audit after insert or update or delete on public.vehicle_trips for each row execute function write_audit();
drop trigger if exists org_units_audit on public.org_units;
create trigger org_units_audit after insert or update or delete on public.org_units for each row execute function write_audit();

-- Choix du mode par l'administrateur (à l'inscription, puis dans les paramètres).
create or replace function public.set_fleet_mode(p_mode text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_mode not in ('location', 'interne') then raise exception 'Mode inconnu' using errcode = 'P0001'; end if;
  update organizations o set fleet_mode = p_mode
   where exists (select 1 from memberships m where m.org_id = o.id and m.user_id = auth.uid() and m.role in ('admin', 'direction'));
end $$;
revoke execute on function public.set_fleet_mode(text) from public, anon;
grant execute on function public.set_fleet_mode(text) to authenticated;
