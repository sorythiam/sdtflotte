-- Yoon Fleet — fonctionnalités tirées des points de douleur (23 décembre 2026).
-- Lot 1 : contenance du réservoir, pour repérer un plein impossible.
alter table public.vehicles
  add column if not exists tank_liters integer check (tank_liters is null or (tank_liters between 5 and 1500));

-- Lot 2 : dossier client vérifié (second contact, contrôles de l'agent) et procédure de non-retour.
alter table public.clients
  add column if not exists ref_name text check (ref_name is null or length(ref_name) <= 80),
  add column if not exists ref_phone text check (ref_phone is null or length(ref_phone) <= 30),
  add column if not exists ref_relation text check (ref_relation is null or length(ref_relation) <= 60),
  add column if not exists verify_checks jsonb check (verify_checks is null or jsonb_typeof(verify_checks) = 'object');

alter table public.reservations
  add column if not exists overdue_log jsonb check (overdue_log is null or (jsonb_typeof(overdue_log) = 'array' and jsonb_array_length(overdue_log) <= 100));

-- Lot 3 : amendes, conducteur retrouvé par la date et l'heure du PV, preuve et refacturation.
create table if not exists public.fines (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  occurred_at timestamptz not null,
  reference text check (reference is null or length(reference) <= 60),
  place text check (place is null or length(place) <= 120),
  offence text check (offence is null or length(offence) <= 120),
  amount int not null check (amount > 0 and amount <= 10000000),
  due_on date,
  source text not null default 'papier' check (source in ('papier', 'video', 'autre')),
  holder_kind text not null default 'inconnu' check (holder_kind in ('client', 'chauffeur_vtc', 'chauffeur', 'employe', 'inconnu')),
  holder_name text check (holder_name is null or length(holder_name) <= 120),
  holder_phone text check (holder_phone is null or length(holder_phone) <= 30),
  reservation_id uuid references public.reservations (id) on delete set null,
  vtc_contract_id uuid references public.vtc_contracts (id) on delete set null,
  trip_id uuid references public.vehicle_trips (id) on delete set null,
  departure_id uuid references public.departures (id) on delete set null,
  status text not null default 'a_traiter' check (status in ('a_traiter', 'designe', 'refacturee', 'payee', 'contestee')),
  expense_id uuid references public.expenses (id) on delete set null,
  notes text check (notes is null or length(notes) <= 1000),
  created_at timestamptz not null default now()
);
create index if not exists fines_org_vehicle on public.fines (org_id, vehicle_id, occurred_at desc);

create or replace function public.check_fine_links()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from vehicles where id = new.vehicle_id and org_id = new.org_id)
     or (new.reservation_id is not null and not exists (select 1 from reservations where id = new.reservation_id and org_id = new.org_id))
     or (new.vtc_contract_id is not null and not exists (select 1 from vtc_contracts where id = new.vtc_contract_id and org_id = new.org_id))
     or (new.trip_id is not null and not exists (select 1 from vehicle_trips where id = new.trip_id and org_id = new.org_id))
     or (new.departure_id is not null and not exists (select 1 from departures where id = new.departure_id and org_id = new.org_id))
     or (new.expense_id is not null and not exists (select 1 from expenses where id = new.expense_id and org_id = new.org_id)) then
    raise exception 'Élément lié inconnu' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke execute on function public.check_fine_links() from public, anon, authenticated;
drop trigger if exists fines_links on public.fines;
create trigger fines_links before insert or update on public.fines for each row execute function check_fine_links();

alter table public.fines enable row level security;
drop policy if exists fines_read on public.fines;
create policy fines_read on public.fines for select using (has_role(org_id, array['admin', 'direction', 'agent', 'comptable']));
drop policy if exists fines_write on public.fines;
create policy fines_write on public.fines for all
  using (has_role(org_id, array['admin', 'direction', 'agent', 'comptable'])) with check (has_role(org_id, array['admin', 'direction', 'agent', 'comptable']));
drop trigger if exists fines_audit on public.fines;
create trigger fines_audit after insert or update or delete on public.fines for each row execute function write_audit();

-- Lot 3 (suite) : espace chauffeur VTC par lien, en lecture seule. Le lien est le seul secret (256 bits).
alter table public.vtc_contracts add column if not exists portal_token text unique check (portal_token is null or portal_token ~ '^[a-f0-9]{64}$');

create or replace function public.driver_portal(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c vtc_contracts%rowtype; out jsonb;
begin
  if p_token is null or p_token !~ '^[a-f0-9]{64}$' then return null; end if;
  select * into c from vtc_contracts where portal_token = p_token;
  if not found then return null; end if;
  -- Contrat terminé depuis plus de 60 jours : le lien ne s'ouvre plus.
  if c.status in ('termine', 'transfere') and coalesce(c.end_date, c.created_at::date) < current_date - 60 then return null; end if;
  select jsonb_build_object(
    'org', jsonb_build_object(
      'name', coalesce(nullif(o.contract->>'legalName', ''), o.name), 'phone', coalesce(o.contract->>'phone', ''),
      'country', o.country, 'currency', o.currency,
      'wave', coalesce(o.billing->'payees'->>'wave', ''), 'orangeMoney', coalesce(o.billing->'payees'->>'orangeMoney', '')),
    'driver', jsonb_build_object('name', d.name),
    'vehicle', jsonb_build_object('label', v.brand || ' ' || v.model, 'plate', v.plate),
    'contract', to_jsonb(c) - 'org_id' - 'portal_token' - 'notes' - 'driver_signature' - 'guarantor_signature' - 'owner_signature',
    'payments', coalesce((select jsonb_agg(to_jsonb(p) - 'org_id' - 'note' - 'collected_by' - 'handed_at' - 'handed_by' - 'import_ref' order by p.paid_on)
                          from vtc_payments p where p.contract_id = c.id), '[]'::jsonb),
    'adjustments', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'contract_id', a.contract_id, 'kind', a.kind, 'day', a.day, 'amount', a.amount, 'note', a.note) order by a.day)
                             from vtc_adjustments a where a.contract_id = c.id), '[]'::jsonb),
    'expenses', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'vehicle_id', e.vehicle_id, 'date', e.date, 'kind', e.kind, 'amount', e.amount, 'label', e.label,
                                                              'charged_to', e.charged_to, 'vtc_contract_id', e.vtc_contract_id) order by e.date)
                          from expenses e where e.vtc_contract_id = c.id and e.charged_to = 'chauffeur'), '[]'::jsonb))
  into out
  from organizations o join drivers d on d.id = c.driver_id join vehicles v on v.id = c.vehicle_id
  where o.id = c.org_id;
  return out;
end $$;
revoke execute on function public.driver_portal(text) from public;
grant execute on function public.driver_portal(text) to anon, authenticated;

-- Lot 4 : excursions réservées en ligne (lien de l'agence ou QR code d'un hôtel) et marge par départ.
alter table public.departures
  add column if not exists online boolean not null default false,
  add column if not exists fixed_cost int not null default 0 check (fixed_cost between 0 and 100000000),
  add column if not exists per_pax_cost int not null default 0 check (per_pax_cost between 0 and 10000000);

alter table public.departure_bookings
  add column if not exists source text not null default 'agence' check (source in ('agence', 'en_ligne')),
  add column if not exists deposit_method text check (deposit_method is null or deposit_method in ('wave', 'orange_money')),
  add column if not exists deposit_ref text check (deposit_ref is null or length(deposit_ref) <= 60),
  add column if not exists deposit_amount int check (deposit_amount is null or deposit_amount between 0 and 100000000);

/** Sorties ouvertes à la réservation en ligne, avec les places restantes. */
create or replace function public.public_departures(p_slug text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'org', jsonb_build_object(
      'name', coalesce(nullif(o.contract->>'legalName', ''), o.name), 'phone', coalesce(o.contract->>'phone', ''),
      'logo', o.contract->>'logo', 'country', o.country, 'currency', o.currency,
      'wave', coalesce(o.billing->'payees'->>'wave', ''), 'orangeMoney', coalesce(o.billing->'payees'->>'orangeMoney', ''),
      'depositPercent', coalesce((o.billing->>'depositPercent')::int, 50)),
    'departures', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id, 'kind', d.kind, 'label', d.label, 'destination', d.destination, 'meetingPoint', d.meeting_point,
        'start', d.start, 'end', d."end", 'pricing', d.pricing, 'priceAdult', d.price_adult, 'priceChild', d.price_child,
        'seatsLeft', greatest(0, d.capacity - coalesce((select sum(b.adults + b.children) from departure_bookings b
                                                        where b.departure_id = d.id and b.status <> 'annulee'), 0))
      ) order by d.start)
      from departures d
      where d.org_id = o.id and d.online and d.status in ('ouverte', 'confirmee')
        and d.start > now() + interval '1 hour' and d.start < now() + interval '120 days'
    ), '[]'::jsonb))
  from organizations o
  where o.booking_slug = lower(p_slug) and o.booking_enabled;
$$;

/** Inscription en ligne : places vérifiées sous verrou, fiche client retrouvée par le téléphone ou créée. */
create or replace function public.book_departure(
  p_slug text, p_departure uuid, p_name text, p_phone text, p_hotel text, p_room text,
  p_adults int, p_children int, p_deposit_method text, p_deposit_ref text
) returns jsonb language plpgsql security definer set search_path = public as $$
declare o organizations%rowtype; d departures%rowtype; digits text; taken int; cid uuid; list int; dep int; bid uuid;
begin
  select * into o from organizations where booking_slug = lower(p_slug) and booking_enabled;
  if not found then raise exception 'Cette page de réservation n''est pas disponible.' using errcode = 'P0001'; end if;
  select * into d from departures where id = p_departure and org_id = o.id for update;
  if not found or not d.online or d.status not in ('ouverte', 'confirmee') or d.start <= now() + interval '1 hour' then
    raise exception 'Cette sortie n''est plus ouverte à la réservation en ligne.' using errcode = 'P0001';
  end if;
  if length(trim(coalesce(p_name, ''))) not between 2 and 120 then raise exception 'Indiquez votre nom.' using errcode = 'P0001'; end if;
  digits := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  if length(digits) not between 8 and 15 then raise exception 'Indiquez un numéro de téléphone valide.' using errcode = 'P0001'; end if;
  if coalesce(p_adults, 0) < 0 or coalesce(p_children, 0) < 0 or coalesce(p_adults, 0) + coalesce(p_children, 0) not between 1 and 20 then
    raise exception 'Indiquez le nombre de personnes (20 au plus).' using errcode = 'P0001';
  end if;
  if length(coalesce(p_hotel, '')) > 120 or length(coalesce(p_room, '')) > 20 or length(coalesce(p_deposit_ref, '')) > 60 then
    raise exception 'Un des champs est trop long.' using errcode = 'P0001';
  end if;
  if p_deposit_method is not null and p_deposit_method not in ('wave', 'orange_money') then
    raise exception 'Moyen de paiement inconnu.' using errcode = 'P0001';
  end if;
  -- Limites contre les envois en masse.
  if (select count(*) from departure_bookings b where b.org_id = o.id and b.source = 'en_ligne' and b.created_at > now() - interval '24 hours'
      and right(regexp_replace(b.phone, '\D', '', 'g'), 9) = right(digits, 9)) >= 4 then
    raise exception 'Vous avez déjà plusieurs inscriptions aujourd''hui : l''agence va vous recontacter.' using errcode = 'P0001';
  end if;
  if (select count(*) from departure_bookings b where b.org_id = o.id and b.source = 'en_ligne' and b.created_at > now() - interval '1 hour') >= 40 then
    raise exception 'Trop d''inscriptions en ce moment, réessayez dans un instant.' using errcode = 'P0001';
  end if;
  select coalesce(sum(adults + children), 0) into taken from departure_bookings where departure_id = d.id and status <> 'annulee';
  if taken + p_adults + p_children > d.capacity then
    raise exception 'Il ne reste que % place(s) sur cette sortie.', greatest(0, d.capacity - taken) using errcode = 'P0001';
  end if;
  list := case when d.pricing = 'place' then (p_adults + p_children) * d.price_adult
               else p_adults * d.price_adult + p_children * coalesce(d.price_child, d.price_adult) end;
  dep := case when p_deposit_method is null or nullif(trim(p_deposit_ref), '') is null then null
              else round(list * least(100, greatest(0, coalesce((o.billing->>'depositPercent')::numeric, 50))) / 100.0) end;
  select id into cid from clients where org_id = o.id and kind = 'particulier'
    and right(regexp_replace(phone, '\D', '', 'g'), 9) = right(digits, 9) order by created_at limit 1;
  if cid is null then
    insert into clients (org_id, kind, name, phone, score) values (o.id, 'particulier', trim(p_name), trim(p_phone), 'fiable') returning id into cid;
  end if;
  insert into departure_bookings (org_id, departure_id, client_id, name, phone, hotel, room, adults, children, list_total, total,
                                  payer, status, notes, source, deposit_method, deposit_ref, deposit_amount)
  values (o.id, d.id, cid, trim(p_name), trim(p_phone), nullif(trim(p_hotel), ''), nullif(trim(p_room), ''), p_adults, p_children, list, list,
          'passager', 'confirmee', 'Inscription en ligne', 'en_ligne', case when dep is null then null else p_deposit_method end,
          nullif(trim(p_deposit_ref), ''), dep)
  returning id into bid;
  return jsonb_build_object('id', bid, 'total', list, 'deposit', dep, 'seatsLeft', d.capacity - taken - p_adults - p_children);
end $$;
revoke execute on function public.public_departures(text) from public;
revoke execute on function public.book_departure(text, uuid, text, text, text, text, int, int, text, text) from public;
grant execute on function public.public_departures(text) to anon, authenticated;
grant execute on function public.book_departure(text, uuid, text, text, text, text, int, int, text, text) to anon, authenticated;
