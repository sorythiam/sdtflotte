-- Yoon Fleet — satisfaction (CSAT) dans les avis : « Êtes-vous satisfait de Yoon Fleet ? » de 1 à 5.

alter table public.feedback add column if not exists csat int check (csat between 1 and 5);
alter table public.feedback drop constraint if exists feedback_check;
alter table public.feedback add constraint feedback_check
  check (pmf is not null or nps is not null or csat is not null or coalesce(trim(message), '') <> '');

drop function if exists public.platform_feedback();
create or replace function public.platform_feedback()
returns table (id uuid, org_id uuid, org_name text, country text, email text, pmf text, nps int, csat int, message text, page text, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_platform_staff() then
    raise exception 'Réservé à l''équipe Yoon Fleet.' using errcode = '42501';
  end if;
  return query
  select f.id, f.org_id, o.name, o.country, f.email, f.pmf, f.nps, f.csat, f.message, f.page, f.created_at
  from feedback f join organizations o on o.id = f.org_id
  order by f.created_at desc
  limit 1000;
end $$;
revoke execute on function public.platform_feedback() from public, anon;
grant execute on function public.platform_feedback() to authenticated;
