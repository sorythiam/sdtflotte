-- Yoon Fleet — module Chauffeurs VTC, compléments du 22 décembre 2026 :
-- plusieurs chauffeurs sur un véhicule (jour, nuit, relais), dossier du chauffeur et garant,
-- papiers de transport du véhicule, contrat signé, gestion pour le compte d'investisseurs,
-- références des relevés Wave / Orange Money importés.

-- ---------------------------------------------------------------- équipes
alter table public.vtc_contracts add column if not exists shift text;
alter table public.vtc_contracts drop constraint if exists vtc_contracts_shift_check;
alter table public.vtc_contracts add constraint vtc_contracts_shift_check check (shift is null or shift in ('jour', 'nuit', 'relais'));

-- Plusieurs contrats actifs sur un véhicule seulement si chacun a son équipe, sans deux « jour » ni deux « nuit ».
create or replace function public.check_vtc_links()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'vtc_contracts' then
    if not exists (select 1 from vehicles where id = new.vehicle_id and org_id = new.org_id)
       or not exists (select 1 from drivers where id = new.driver_id and org_id = new.org_id) then
      raise exception 'Véhicule ou chauffeur inconnu' using errcode = 'P0001';
    end if;
    if new.status = 'actif' and exists (
      select 1 from vtc_contracts c where c.vehicle_id = new.vehicle_id and c.status = 'actif' and c.id <> new.id
        and (c.shift is null or new.shift is null or (c.shift = new.shift and new.shift <> 'relais'))) then
      raise exception 'Ce véhicule a déjà un contrat VTC actif sur cette équipe.' using errcode = 'P0001';
    end if;
  elsif tg_table_name = 'vtc_payments' then
    if not exists (select 1 from vtc_contracts where id = new.contract_id and org_id = new.org_id) then
      raise exception 'Contrat VTC inconnu' using errcode = 'P0001';
    end if;
  elsif tg_table_name = 'expenses' then
    if new.vtc_contract_id is not null and not exists (select 1 from vtc_contracts where id = new.vtc_contract_id and org_id = new.org_id) then
      raise exception 'Contrat VTC inconnu' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.check_vtc_links() from public, anon, authenticated;

-- ---------------------------------------------------------------- dossier du chauffeur
alter table public.drivers
  add column if not exists id_number text check (id_number is null or length(id_number) <= 40),
  add column if not exists id_expiry date,
  add column if not exists address text check (address is null or length(address) <= 200),
  add column if not exists emergency_name text check (emergency_name is null or length(emergency_name) <= 80),
  add column if not exists emergency_phone text check (emergency_phone is null or length(emergency_phone) <= 30),
  add column if not exists guarantor_name text check (guarantor_name is null or length(guarantor_name) <= 80),
  add column if not exists guarantor_phone text check (guarantor_phone is null or length(guarantor_phone) <= 30),
  add column if not exists guarantor_id text check (guarantor_id is null or length(guarantor_id) <= 40),
  add column if not exists guarantor_relation text check (guarantor_relation is null or length(guarantor_relation) <= 60),
  add column if not exists documents jsonb not null default '{}'::jsonb check (jsonb_typeof(documents) = 'object');

-- ---------------------------------------------------------------- papiers de transport du véhicule
alter table public.vehicles
  add column if not exists transport_license text check (transport_license is null or length(transport_license) <= 40),
  add column if not exists transport_license_expiry date,
  add column if not exists taxi_card text check (taxi_card is null or length(taxi_card) <= 40),
  add column if not exists taxi_card_expiry date;

-- ---------------------------------------------------------------- contrat signé
alter table public.vtc_contracts
  add column if not exists signed_at timestamptz,
  add column if not exists driver_signature text check (driver_signature is null or length(driver_signature) <= 300),
  add column if not exists guarantor_signature text check (guarantor_signature is null or length(guarantor_signature) <= 300),
  add column if not exists owner_signature text check (owner_signature is null or length(owner_signature) <= 300);

-- ---------------------------------------------------------------- propriétaires (gestion pour le compte d'investisseurs)
create table if not exists public.vehicle_owners (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (length(name) between 1 and 80),
  phone text check (phone is null or length(phone) <= 30),
  email text check (email is null or length(email) <= 160),
  commission_kind text not null default 'pourcentage' check (commission_kind in ('pourcentage', 'forfait')),
  -- pourcentage : en pour cent des recettes (0 à 100) ; forfait : montant par véhicule et par mois
  commission_rate int not null default 0 check (commission_rate between 0 and 100000000),
  payout_method text check (payout_method is null or length(payout_method) <= 80),
  notes text check (notes is null or length(notes) <= 1000),
  created_at timestamptz not null default now()
);
alter table public.vehicle_owners enable row level security;
drop policy if exists vehicle_owners_read on public.vehicle_owners;
create policy vehicle_owners_read on public.vehicle_owners for select using (is_member(org_id));
drop policy if exists vehicle_owners_write on public.vehicle_owners;
create policy vehicle_owners_write on public.vehicle_owners for all
  using (has_role(org_id, array['admin', 'direction', 'comptable'])) with check (has_role(org_id, array['admin', 'direction', 'comptable']));

alter table public.vehicles add column if not exists owner_id uuid references public.vehicle_owners (id) on delete set null;

create table if not exists public.owner_payouts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  owner_id uuid not null references public.vehicle_owners (id) on delete cascade,
  paid_on date not null,
  amount int not null check (amount > 0 and amount <= 1000000000),
  method text not null check (method in ('especes', 'wave', 'orange_money', 'free_money', 'mtn', 'moov', 'carte', 'virement', 'cheque')),
  reference text check (reference is null or length(reference) <= 80),
  period_label text check (period_label is null or length(period_label) <= 60),
  note text check (note is null or length(note) <= 300),
  created_at timestamptz not null default now()
);
alter table public.owner_payouts enable row level security;
drop policy if exists owner_payouts_read on public.owner_payouts;
create policy owner_payouts_read on public.owner_payouts for select using (is_member(org_id));
drop policy if exists owner_payouts_insert on public.owner_payouts;
create policy owner_payouts_insert on public.owner_payouts for insert with check (has_role(org_id, array['admin', 'direction', 'comptable']));
drop policy if exists owner_payouts_delete on public.owner_payouts;
create policy owner_payouts_delete on public.owner_payouts for delete using (has_role(org_id, array['admin', 'direction']));

create or replace function public.check_owner_links()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'owner_payouts' then
    if not exists (select 1 from vehicle_owners where id = new.owner_id and org_id = new.org_id) then
      raise exception 'Propriétaire inconnu' using errcode = 'P0001';
    end if;
  elsif tg_table_name = 'vehicles' then
    if new.owner_id is not null and not exists (select 1 from vehicle_owners where id = new.owner_id and org_id = new.org_id) then
      raise exception 'Propriétaire inconnu' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.check_owner_links() from public, anon, authenticated;
drop trigger if exists owner_payouts_links on public.owner_payouts;
create trigger owner_payouts_links before insert or update on public.owner_payouts for each row execute function check_owner_links();
drop trigger if exists vehicles_owner_link on public.vehicles;
create trigger vehicles_owner_link before insert or update of owner_id on public.vehicles for each row execute function check_owner_links();

drop trigger if exists vehicle_owners_audit on public.vehicle_owners;
create trigger vehicle_owners_audit after insert or update or delete on public.vehicle_owners for each row execute function write_audit();
drop trigger if exists owner_payouts_audit on public.owner_payouts;
create trigger owner_payouts_audit after insert or update or delete on public.owner_payouts for each row execute function write_audit();

-- ---------------------------------------------------------------- relevés Wave / Orange Money
-- La référence de la transaction importée empêche d'enregistrer deux fois le même versement.
alter table public.vtc_payments add column if not exists import_ref text check (import_ref is null or length(import_ref) <= 200);
create unique index if not exists vtc_payments_import_ref on public.vtc_payments (org_id, import_ref) where import_ref is not null;
