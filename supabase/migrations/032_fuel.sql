-- Yoon Fleet — carburant : litres et plein complet sur les dépenses de carburant,
-- moyen de paiement, et cartes carburant (TotalEnergies, Shell, Oryx…) rattachées
-- à un véhicule ou à un chauffeur. Seuls les 4 derniers chiffres de la carte sont gardés.

create table if not exists public.fuel_cards (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  provider text not null check (length(provider) between 1 and 60),
  label text check (label is null or length(label) <= 100),
  last4 text not null check (last4 ~ '^[0-9]{4}$'),
  vehicle_id uuid references public.vehicles (id) on delete set null,
  driver_id uuid references public.drivers (id) on delete set null,
  monthly_limit int check (monthly_limit is null or (monthly_limit > 0 and monthly_limit <= 100000000)),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists fuel_cards_org on public.fuel_cards (org_id);

create or replace function public.check_fuel_card_links()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.vehicle_id is not null and not exists (select 1 from vehicles where id = new.vehicle_id and org_id = new.org_id) then
    raise exception 'Véhicule inconnu' using errcode = 'P0001';
  end if;
  if new.driver_id is not null and not exists (select 1 from drivers where id = new.driver_id and org_id = new.org_id) then
    raise exception 'Chauffeur inconnu' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke execute on function public.check_fuel_card_links() from public, anon, authenticated;
drop trigger if exists fuel_cards_links on public.fuel_cards;
create trigger fuel_cards_links before insert or update on public.fuel_cards for each row execute function check_fuel_card_links();

alter table public.fuel_cards enable row level security;
drop policy if exists fuel_cards_read on public.fuel_cards;
create policy fuel_cards_read on public.fuel_cards for select using (is_member(org_id));
drop policy if exists fuel_cards_insert on public.fuel_cards;
create policy fuel_cards_insert on public.fuel_cards for insert with check (has_role(org_id, array['admin', 'direction', 'comptable']));
drop policy if exists fuel_cards_update on public.fuel_cards;
create policy fuel_cards_update on public.fuel_cards for update
  using (has_role(org_id, array['admin', 'direction', 'comptable']))
  with check (has_role(org_id, array['admin', 'direction', 'comptable']));
drop policy if exists fuel_cards_delete on public.fuel_cards;
create policy fuel_cards_delete on public.fuel_cards for delete using (has_role(org_id, array['admin', 'direction', 'comptable']));

drop trigger if exists fuel_cards_audit on public.fuel_cards;
create trigger fuel_cards_audit after insert or update or delete on public.fuel_cards for each row execute function write_audit();

-- Dépenses : litres, plein complet (pour le calcul plein à plein), moyen de paiement, carte utilisée.
alter table public.expenses
  add column if not exists liters numeric(7, 2) check (liters is null or (liters > 0 and liters <= 2000)),
  add column if not exists full_tank boolean not null default true,
  add column if not exists payment text check (payment is null or payment in ('especes', 'carte_carburant', 'mobile_money', 'virement', 'autre')),
  add column if not exists fuel_card_id uuid references public.fuel_cards (id) on delete set null;

-- La carte utilisée doit appartenir à la même entreprise que la dépense.
create or replace function public.check_expense_fuel_card()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.fuel_card_id is not null and not exists (select 1 from fuel_cards where id = new.fuel_card_id and org_id = new.org_id) then
    raise exception 'Carte carburant inconnue' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke execute on function public.check_expense_fuel_card() from public, anon, authenticated;
drop trigger if exists expenses_fuel_card on public.expenses;
create trigger expenses_fuel_card before insert or update on public.expenses for each row execute function check_expense_fuel_card();
