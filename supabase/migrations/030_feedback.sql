-- Yoon Fleet — avis des loueurs : question d'adéquation produit-marché (« très déçu » si
-- Yoon Fleet disparaissait), recommandation de 0 à 10, et suggestion libre.
-- Les loueurs écrivent ; seule l'équipe Yoon Fleet lit, par platform_feedback().

create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  email text,
  pmf text check (pmf in ('tres_decu', 'un_peu_decu', 'pas_decu')),
  nps int check (nps between 0 and 10),
  message text check (char_length(message) <= 2000),
  page text check (char_length(page) <= 200),
  created_at timestamptz not null default now(),
  check (pmf is not null or nps is not null or coalesce(trim(message), '') <> '')
);
create index if not exists feedback_created on public.feedback (created_at desc);

alter table public.feedback enable row level security;
drop policy if exists feedback_insert on public.feedback;
create policy feedback_insert on public.feedback for insert with check (is_member(org_id));
-- Pas de lecture ni de modification côté loueur.

create or replace function public.stamp_feedback()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.user_id := auth.uid();
  new.email := (select lower(email) from auth.users where id = auth.uid());
  new.created_at := now();
  return new;
end $$;
drop trigger if exists feedback_stamp on public.feedback;
create trigger feedback_stamp before insert on public.feedback for each row execute function stamp_feedback();
revoke execute on function public.stamp_feedback() from public, anon, authenticated;

create or replace function public.platform_feedback()
returns table (id uuid, org_id uuid, org_name text, country text, email text, pmf text, nps int, message text, page text, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_platform_staff() then
    raise exception 'Réservé à l''équipe Yoon Fleet.' using errcode = '42501';
  end if;
  return query
  select f.id, f.org_id, o.name, o.country, f.email, f.pmf, f.nps, f.message, f.page, f.created_at
  from feedback f join organizations o on o.id = f.org_id
  order by f.created_at desc
  limit 1000;
end $$;
revoke execute on function public.platform_feedback() from public, anon;
grant execute on function public.platform_feedback() to authenticated;
