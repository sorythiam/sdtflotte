-- Yoon Fleet — sorties partagées : excursions et navettes aéroport vendues à la place.
-- Un véhicule, une sortie, plusieurs clients, chacun sa facture (ou un relevé groupé par hôtel).
-- Le véhicule s'affecte tard (la veille) ; une fois affecté, il est bloqué pour la location
-- classique, et réciproquement.

-- ---------------------------------------------------------------- sorties
create table if not exists public.departures (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  number text not null,
  kind text not null check (kind in ('excursion', 'navette_arrivee', 'navette_depart', 'autre')),
  label text not null check (length(label) between 1 and 120),
  destination text check (destination is null or length(destination) <= 160),
  meeting_point text check (meeting_point is null or length(meeting_point) <= 160),
  start timestamptz not null,
  "end" timestamptz not null,
  vehicle_id uuid references public.vehicles (id) on delete set null,
  driver_id uuid references public.drivers (id) on delete set null,
  capacity int not null check (capacity between 1 and 100),
  min_pax int check (min_pax is null or min_pax between 1 and 100),
  pricing text not null default 'place' check (pricing in ('place', 'adulte_enfant')),
  price_adult int not null check (price_adult between 0 and 100000000),
  price_child int check (price_child is null or price_child between 0 and 100000000),
  status text not null default 'ouverte' check (status in ('ouverte', 'confirmee', 'terminee', 'annulee')),
  notes text check (notes is null or length(notes) <= 2000),
  created_at timestamptz not null default now(),
  check ("end" > start),
  unique (org_id, number)
);
create index if not exists departures_org_start on public.departures (org_id, start);

-- ---------------------------------------------------------------- inscriptions
create table if not exists public.departure_bookings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  departure_id uuid not null references public.departures (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete restrict,
  name text not null check (length(name) between 1 and 120),
  phone text not null check (length(phone) between 3 and 40),
  hotel text check (hotel is null or length(hotel) <= 120),
  room text check (room is null or length(room) <= 20),
  adults int not null default 1 check (adults between 0 and 100),
  children int not null default 0 check (children between 0 and 100),
  list_total int not null check (list_total >= 0),
  total int not null check (total >= 0),
  payer text not null default 'passager' check (payer in ('passager', 'hotel')),
  hotel_client_id uuid references public.clients (id) on delete restrict,
  flight_number text check (flight_number is null or length(flight_number) <= 12),
  flight_at timestamptz,
  pickup_at timestamptz,
  pickup_order int check (pickup_order is null or pickup_order between 1 and 100),
  status text not null default 'confirmee' check (status in ('confirmee', 'annulee', 'absent')),
  notes text check (notes is null or length(notes) <= 1000),
  created_at timestamptz not null default now(),
  check (adults + children >= 1),
  check (payer = 'passager' or hotel_client_id is not null)
);
create index if not exists departure_bookings_departure on public.departure_bookings (departure_id);

-- ---------------------------------------------------------------- encaissements
create table if not exists public.departure_payments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  booking_id uuid references public.departure_bookings (id) on delete restrict,
  invoice_id uuid references public.invoices (id) on delete restrict,
  kind text not null default 'paiement' check (kind in ('paiement', 'remboursement')),
  amount int not null check (amount > 0 and amount <= 100000000),
  method text not null check (method in ('especes', 'wave', 'orange_money', 'free_money', 'mtn', 'moov', 'carte', 'virement', 'cheque')),
  reference text check (reference is null or length(reference) <= 80),
  paid_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  check ((booking_id is null) <> (invoice_id is null))
);
create index if not exists departure_payments_org on public.departure_payments (org_id);

-- ---------------------------------------------------------------- cohérence et blocage du véhicule
create or replace function public.check_departure()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.vehicle_id is not null and not exists (select 1 from vehicles where id = new.vehicle_id and org_id = new.org_id) then
    raise exception 'Véhicule inconnu' using errcode = 'P0001';
  end if;
  if new.driver_id is not null and not exists (select 1 from drivers where id = new.driver_id and org_id = new.org_id) then
    raise exception 'Chauffeur inconnu' using errcode = 'P0001';
  end if;
  if new.vehicle_id is not null and new.status in ('ouverte', 'confirmee') then
    if exists (select 1 from reservations r where r.vehicle_id = new.vehicle_id and r.status in ('reservee', 'en_cours')
               and tstzrange(r.start, r."end", '[)') && tstzrange(new.start, new."end", '[)')) then
      raise exception 'departure_vehicle_busy' using errcode = 'P0001';
    end if;
    if exists (select 1 from departures d where d.id <> new.id and d.vehicle_id = new.vehicle_id and d.status in ('ouverte', 'confirmee')
               and tstzrange(d.start, d."end", '[)') && tstzrange(new.start, new."end", '[)')) then
      raise exception 'departure_vehicle_busy' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.check_departure() from public, anon, authenticated;
drop trigger if exists departures_check on public.departures;
create trigger departures_check before insert or update on public.departures for each row execute function check_departure();

-- Une location classique ne peut pas prendre un véhicule déjà affecté à une sortie.
create or replace function public.check_reservation_departures()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status in ('reservee', 'en_cours') and exists (
       select 1 from departures d where d.vehicle_id = new.vehicle_id and d.status in ('ouverte', 'confirmee')
       and tstzrange(d.start, d."end", '[)') && tstzrange(new.start, new."end", '[)')) then
    raise exception 'departure_vehicle_busy' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke execute on function public.check_reservation_departures() from public, anon, authenticated;
drop trigger if exists reservations_departures on public.reservations;
create trigger reservations_departures before insert or update of vehicle_id, start, "end", status on public.reservations
  for each row execute function check_reservation_departures();

create or replace function public.check_departure_booking()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from departures where id = new.departure_id and org_id = new.org_id)
     or not exists (select 1 from clients where id = new.client_id and org_id = new.org_id)
     or (new.hotel_client_id is not null and not exists (select 1 from clients where id = new.hotel_client_id and org_id = new.org_id)) then
    raise exception 'Inscription incohérente' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke execute on function public.check_departure_booking() from public, anon, authenticated;
drop trigger if exists departure_bookings_check on public.departure_bookings;
create trigger departure_bookings_check before insert or update on public.departure_bookings for each row execute function check_departure_booking();

create or replace function public.check_departure_payment()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (new.booking_id is not null and not exists (select 1 from departure_bookings where id = new.booking_id and org_id = new.org_id))
     or (new.invoice_id is not null and not exists (select 1 from invoices where id = new.invoice_id and org_id = new.org_id and booking_ids is not null)) then
    raise exception 'Paiement incohérent' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke execute on function public.check_departure_payment() from public, anon, authenticated;

-- ---------------------------------------------------------------- factures des inscriptions
-- Une facture porte soit sur un contrat de location, soit sur une ou plusieurs inscriptions
-- (facture individuelle, ou relevé groupé d'un hôtel). La numérotation reste unique et sans trou.
alter table public.invoices alter column reservation_id drop not null;
alter table public.invoices add column if not exists booking_ids uuid[];
alter table public.invoices drop constraint if exists invoices_target;
alter table public.invoices add constraint invoices_target
  check ((reservation_id is not null) <> (booking_ids is not null and cardinality(booking_ids) > 0));

create or replace function public.number_invoice()
returns trigger language plpgsql security definer set search_path = public as $$
declare p text; y int; n int;
begin
  p := case when new.kind = 'avoir' then 'AV' else 'FA' end;
  y := extract(year from new.issue_date)::int;
  insert into invoice_counters as c (org_id, prefix, year, last) values (new.org_id, p, y, 1)
  on conflict (org_id, prefix, year) do update set last = c.last + 1
  returning last into n;
  new.number := p || '-' || y || '-' || lpad(n::text, 4, '0');
  new.created_by := auth.uid();
  new.created_at := now();
  -- Le contrat (ou les inscriptions), le client et la facture d'origine doivent appartenir à la même entreprise.
  if (new.reservation_id is not null and not exists (select 1 from reservations where id = new.reservation_id and org_id = new.org_id))
     or (new.booking_ids is not null and (select count(*) from departure_bookings where id = any (new.booking_ids) and org_id = new.org_id) <> cardinality(new.booking_ids))
     or not exists (select 1 from clients where id = new.client_id and org_id = new.org_id)
     or (new.related_invoice_id is not null and not exists (
           select 1 from invoices where id = new.related_invoice_id and org_id = new.org_id and kind <> 'avoir')) then
    raise exception 'Facture incohérente' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke execute on function public.number_invoice() from public, anon, authenticated;

drop trigger if exists departure_payments_check on public.departure_payments;
create trigger departure_payments_check before insert or update on public.departure_payments for each row execute function check_departure_payment();

-- ---------------------------------------------------------------- droits
alter table public.departures enable row level security;
drop policy if exists departures_read on public.departures;
create policy departures_read on public.departures for select using (is_member(org_id));
drop policy if exists departures_insert on public.departures;
create policy departures_insert on public.departures for insert with check (has_role(org_id, array['admin', 'direction', 'agent']));
drop policy if exists departures_update on public.departures;
create policy departures_update on public.departures for update
  using (has_role(org_id, array['admin', 'direction', 'agent'])) with check (has_role(org_id, array['admin', 'direction', 'agent']));
drop policy if exists departures_delete on public.departures;
create policy departures_delete on public.departures for delete using (has_role(org_id, array['admin', 'direction']));

alter table public.departure_bookings enable row level security;
drop policy if exists departure_bookings_read on public.departure_bookings;
create policy departure_bookings_read on public.departure_bookings for select using (is_member(org_id));
drop policy if exists departure_bookings_insert on public.departure_bookings;
create policy departure_bookings_insert on public.departure_bookings for insert with check (has_role(org_id, array['admin', 'direction', 'agent']));
drop policy if exists departure_bookings_update on public.departure_bookings;
create policy departure_bookings_update on public.departure_bookings for update
  using (has_role(org_id, array['admin', 'direction', 'agent'])) with check (has_role(org_id, array['admin', 'direction', 'agent']));
drop policy if exists departure_bookings_delete on public.departure_bookings;
create policy departure_bookings_delete on public.departure_bookings for delete using (has_role(org_id, array['admin', 'direction']));

alter table public.departure_payments enable row level security;
drop policy if exists departure_payments_read on public.departure_payments;
create policy departure_payments_read on public.departure_payments for select using (is_member(org_id));
drop policy if exists departure_payments_insert on public.departure_payments;
create policy departure_payments_insert on public.departure_payments for insert with check (has_role(org_id, array['admin', 'direction', 'agent', 'comptable']));
-- (pas de modification ni de suppression : un encaissement erroné se corrige par un remboursement)

drop trigger if exists departures_audit on public.departures;
create trigger departures_audit after insert or update or delete on public.departures for each row execute function write_audit();
drop trigger if exists departure_bookings_audit on public.departure_bookings;
create trigger departure_bookings_audit after insert or update or delete on public.departure_bookings for each row execute function write_audit();
drop trigger if exists departure_payments_audit on public.departure_payments;
create trigger departure_payments_audit after insert or update or delete on public.departure_payments for each row execute function write_audit();
