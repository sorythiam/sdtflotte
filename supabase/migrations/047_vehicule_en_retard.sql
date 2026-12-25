-- Yoon Fleet, livraison 2 (consignes UX) : un véhicule en retard n'est plus proposé comme libre.
-- 25 décembre 2026. Rejouable. À lancer après 046. Les réservations déjà enregistrées ne sont pas touchées.

-- 1. Page de réservation publique : même règle que l'application (seuil de 24 h).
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
      -- Véhicule pas encore rendu (location en cours, retour prévu passé) : pas proposé pour un départ dans moins de 24 h.
      and not (p_start < now() + interval '24 hours' and exists (
        select 1 from reservations r2
        where r2.vehicle_id = v.id and r2.status = 'en_cours' and r2."end" <= now()))
      and not exists (
        select 1 from maintenances m
        where m.vehicle_id = v.id and m.start < p_end and p_start < m."end")
      and not exists (
        select 1 from vtc_contracts c
        where c.vehicle_id = v.id and c.status in ('actif', 'suspendu')
          and c.start_date <= p_end::date and (c.end_date is null or c.end_date >= p_start::date))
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

-- 2. À l'enregistrement : refus d'une réservation sur un véhicule pas encore rentré, pour un départ dans moins de 24 h.
--    Seulement à l'insertion et au changement de véhicule ou de dates (pas au départ, au retour ni au paiement).
create or replace function public.check_vehicle_not_overdue()
returns trigger language plpgsql set search_path = public as $$
declare late_number text; late_end timestamptz;
begin
  if new.status not in ('reservee', 'en_cours') then return new; end if;
  if tg_op = 'UPDATE' and new.vehicle_id is not distinct from old.vehicle_id
     and new.start is not distinct from old.start and new."end" is not distinct from old."end" then
    return new;
  end if;
  if new.start >= now() + interval '24 hours' then return new; end if;
  select r.number, r."end" into late_number, late_end
    from reservations r
   where r.vehicle_id = new.vehicle_id and r.id <> new.id and r.status = 'en_cours'
     and r."end" <= now() and new.start >= r."end"
   limit 1;
  if late_number is not null then
    raise exception 'Pas encore rentré : retour prévu le % (%)', to_char(late_end at time zone 'UTC', 'DD/MM à HH24:MI'), late_number using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists reservations_not_overdue on public.reservations;
create trigger reservations_not_overdue
  before insert or update of vehicle_id, start, "end" on public.reservations
  for each row execute function public.check_vehicle_not_overdue();
