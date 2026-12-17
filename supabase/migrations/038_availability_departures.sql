-- Yoon Fleet — page publique de réservation : un véhicule affecté à une excursion ou une
-- navette (sortie ouverte ou confirmée) n'est plus proposé comme libre sur la période.

create or replace function public.public_availability(p_slug text, p_start timestamptz, p_end timestamptz, p_passengers integer default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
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
end $$;
