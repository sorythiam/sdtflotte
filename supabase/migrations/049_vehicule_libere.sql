-- Yoon Fleet, lot C : libérer un véhicule VTC quelques jours pour une location ou une excursion.
-- 26 décembre 2026. Rejouable. À lancer après 048.
-- Un jour libéré est un jour non dû (kind = 'jour_offert') marqué libere = true : rien n'est dû par le chauffeur
-- et le véhicule redevient disponible. Un jour simplement offert ne libère pas le véhicule.

-- 1. La marque « libéré ».
alter table public.vtc_adjustments add column if not exists libere boolean not null default false;
do $$ begin
  alter table public.vtc_adjustments add constraint vtc_adjustments_libere_check check (not libere or kind = 'jour_offert');
exception when duplicate_object then null; end $$;

-- 2. Le véhicule est-il pris par un contrat VTC sur au moins un jour de la période ? Par jours entiers,
--    sur tous ses contrats (jour et nuit) : un jour n'est libre que s'il est libéré sur chacun.
create or replace function public.vehicle_vtc_busy(p_vehicle uuid, p_from date, p_to date)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
      from vtc_contracts c
      cross join lateral generate_series(greatest(c.start_date, p_from), least(coalesce(c.end_date, p_to), p_to), interval '1 day') g(d)
     where c.vehicle_id = p_vehicle and c.status in ('actif', 'suspendu')
       and c.start_date <= p_to and (c.end_date is null or c.end_date >= p_from)
       and not exists (
         select 1 from vtc_adjustments a
          where a.contract_id = c.id and a.kind = 'jour_offert' and a.libere and a.day = g.d::date)
  );
$$;
-- Réservée aux fonctions du serveur (page publique, contrôles à l'enregistrement).
revoke all on function public.vehicle_vtc_busy(uuid, date, date) from public, anon, authenticated;

-- 3. Page de réservation publique : même règle (reprend 047, seule la condition VTC change).
create or replace function public.public_availability(p_slug text, p_start timestamp with time zone, p_end timestamp with time zone, p_passengers integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $fn$
declare o uuid; out jsonb;
begin
  select id into o from organizations where booking_slug = lower(p_slug) and booking_enabled;
  if o is null or p_end <= p_start or p_end - p_start > interval '366 days' then
    return '{}'::jsonb;
  end if;
  select coalesce(jsonb_object_agg(category, n), '{}'::jsonb) into out from (
    select v.category, count(*) filter (where not exists (
        select 1 from reservations r
        where r.vehicle_id = v.id and r.status in ('reservee', 'en_cours')
          and r.start < p_end and p_start < r."end")
      and not (p_start < now() + interval '24 hours' and exists (
        select 1 from reservations r2
        where r2.vehicle_id = v.id and r2.status = 'en_cours' and r2."end" <= now()))
      and not exists (
        select 1 from maintenances m
        where m.vehicle_id = v.id and m.start < p_end and p_start < m."end")
      and not vehicle_vtc_busy(v.id, p_start::date, p_end::date)
      and not exists (
        select 1 from departures d
        where d.vehicle_id = v.id and d.status in ('ouverte', 'confirmee')
          and d.start < p_end and p_start < d."end")
      and (p_passengers is null or v.seats is null or v.seats >= p_passengers)
    ) as n
    from vehicles v
    where v.org_id = o and not v.out_of_service
    group by v.category
  ) t;
  return out;
end $fn$;

-- 4. À l'enregistrement d'une location ou d'une sortie : refus si un jour touché n'est pas libéré.
--    Seulement à l'insertion et au changement de véhicule ou de dates (les réservations existantes ne sont pas touchées).
create or replace function public.check_vehicle_vtc_free()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.vehicle_id is null then return new; end if;
  if tg_table_name = 'reservations' and new.status not in ('reservee', 'en_cours') then return new; end if;
  if tg_table_name = 'departures' and new.status not in ('ouverte', 'confirmee') then return new; end if;
  if tg_op = 'UPDATE' and new.vehicle_id is not distinct from old.vehicle_id
     and new.start is not distinct from old.start and new."end" is not distinct from old."end" then
    return new;
  end if;
  if vehicle_vtc_busy(new.vehicle_id, new.start::date, new."end"::date) then
    raise exception 'Véhicule confié à un chauffeur VTC sur ces dates. Libérez-le sur le contrat VTC pour chaque jour de la période.' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists reservations_vtc_free on public.reservations;
create trigger reservations_vtc_free before insert or update on public.reservations for each row execute function check_vehicle_vtc_free();
drop trigger if exists departures_vtc_free on public.departures;
create trigger departures_vtc_free before insert or update on public.departures for each row execute function check_vehicle_vtc_free();

-- 5. Annuler une libération (supprimer le jour ou retirer la marque) : refus si une location ou une sortie est prévue ce jour-là.
create or replace function public.check_release_cancel()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_vehicle uuid; v_what text;
begin
  if not old.libere then return coalesce(new, old); end if;
  if tg_op = 'UPDATE' and new.libere and new.day = old.day then return new; end if;
  select vehicle_id into v_vehicle from vtc_contracts where id = old.contract_id;
  select string_agg(x, ', ') into v_what from (
    select 'location ' || r.number as x from reservations r
     where r.vehicle_id = v_vehicle and r.status in ('reservee', 'en_cours') and r.start::date <= old.day and r."end"::date >= old.day
    union all
    select 'sortie ' || d.number from departures d
     where d.vehicle_id = v_vehicle and d.status in ('ouverte', 'confirmee') and d.start::date <= old.day and d."end"::date >= old.day
  ) t;
  if v_what is not null then
    raise exception 'Impossible d''annuler la libération du % : %.', to_char(old.day, 'DD/MM/YYYY'), v_what using errcode = 'P0001';
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists vtc_adjustments_release on public.vtc_adjustments;
create trigger vtc_adjustments_release before update or delete on public.vtc_adjustments for each row execute function check_release_cancel();
