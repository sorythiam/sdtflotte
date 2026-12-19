-- Yoon Fleet — messages WhatsApp d'accueil des inscrits, envoyés à la main depuis la console
-- (bienvenue, relance J+2, relance J+7), et accord WhatsApp donné à l'inscription.

-- Accord du gérant pour recevoir les messages WhatsApp de Yoon Fleet (case cochée à l'inscription).
create table if not exists public.org_whatsapp_optin (
  org_id uuid primary key references public.organizations (id) on delete cascade,
  optin boolean not null,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table public.org_whatsapp_optin enable row level security;

-- Messages d'accueil envoyés par l'équipe : un par étape et par entreprise.
create table if not exists public.platform_wa_log (
  org_id uuid not null references public.organizations (id) on delete cascade,
  step int not null check (step between 0 and 2),
  sent_at timestamptz not null default now(),
  sent_by uuid,
  primary key (org_id, step)
);
alter table public.platform_wa_log enable row level security;

-- Le nouveau gérant enregistre son accord pour son entreprise (appelé juste après sa création).
create or replace function public.set_whatsapp_optin(p_optin boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into org_whatsapp_optin (org_id, optin, updated_at, updated_by)
  select m.org_id, coalesce(p_optin, false), now(), auth.uid()
  from memberships m where m.user_id = auth.uid() and m.role = 'admin'
  on conflict (org_id) do update set optin = excluded.optin, updated_at = now(), updated_by = auth.uid();
end $$;
revoke execute on function public.set_whatsapp_optin(boolean) from public, anon;
grant execute on function public.set_whatsapp_optin(boolean) to authenticated;

-- L'équipe note qu'un message d'accueil est parti.
create or replace function public.platform_wa_mark(p_org uuid, p_step int)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_staff() then
    raise exception 'Réservé à l''équipe Yoon Fleet.' using errcode = '42501';
  end if;
  if p_step not between 0 and 2 then raise exception 'Étape inconnue.' using errcode = 'P0001'; end if;
  insert into platform_wa_log (org_id, step, sent_at, sent_by) values (p_org, p_step, now(), auth.uid())
  on conflict (org_id, step) do nothing;
end $$;
revoke execute on function public.platform_wa_mark(uuid, int) from public, anon;
grant execute on function public.platform_wa_mark(uuid, int) to authenticated;

-- La liste des inscriptions de la console, avec l'accord WhatsApp et les messages déjà envoyés.
drop function if exists public.platform_signups();
create or replace function public.platform_signups()
returns table (
  org_id uuid, name text, country text, currency text, created_at timestamptz, plan text, trial_ends_at timestamptz, paid_until timestamptz,
  contact_name text, contact_phone text, admin_email text, signup_source text,
  vehicles int, clients int, reservations int, members int, last_activity timestamptz,
  status text, note text, next_call date, followup_at timestamptz,
  wa_optin boolean, wa_steps int[]
) language plpgsql stable security definer set search_path = public as $$
begin
  if not is_platform_staff() then
    raise exception 'Réservé à l''équipe Yoon Fleet.' using errcode = '42501';
  end if;
  return query
  select o.id, o.name, o.country, o.currency, o.created_at, o.plan, o.trial_ends_at, o.paid_until,
         o.contact_name, o.contact_phone,
         (select m.email from memberships m where m.org_id = o.id and m.role = 'admin' order by m.created_at nulls last limit 1),
         o.signup_source,
         (select count(*)::int from vehicles v where v.org_id = o.id),
         (select count(*)::int from clients c where c.org_id = o.id),
         (select count(*)::int from reservations r where r.org_id = o.id),
         (select count(*)::int from memberships m where m.org_id = o.id),
         (select max(r.created_at) from reservations r where r.org_id = o.id),
         coalesce(f.status, 'a_appeler'), f.note, f.next_call, f.updated_at,
         w.optin,
         coalesce((select array_agg(l.step order by l.step) from platform_wa_log l where l.org_id = o.id), '{}'::int[])
  from organizations o
  left join org_followups f on f.org_id = o.id
  left join org_whatsapp_optin w on w.org_id = o.id
  order by o.created_at desc nulls last
  limit 1000;
end $$;
revoke execute on function public.platform_signups() from public, anon;
grant execute on function public.platform_signups() to authenticated;
