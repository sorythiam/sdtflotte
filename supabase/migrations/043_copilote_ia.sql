-- Yoon Fleet — copilote IA (niveau 1) : quota mensuel par compte, journal des propositions.
-- La fonction ai-assist (clé de service) réserve le quota avant chaque appel au modèle et note
-- les jetons consommés ; l'application note ensuite si la proposition a été acceptée ou corrigée.

create table if not exists public.ai_usage (
  org_id uuid not null references public.organizations (id) on delete cascade,
  month text not null check (month ~ '^\d{4}-\d{2}$'),
  calls int not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  primary key (org_id, month)
);
alter table public.ai_usage enable row level security;
drop policy if exists ai_usage_read on public.ai_usage;
create policy ai_usage_read on public.ai_usage for select using (is_member(org_id));

-- Réserve un appel. Renvoie le nombre d'appels du mois après réservation, ou -1 si le quota est atteint.
create or replace function public.ai_take_quota(p_org uuid, p_month text, p_limit int)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into ai_usage (org_id, month, calls) values (p_org, p_month, 0) on conflict do nothing;
  update ai_usage set calls = calls + 1 where org_id = p_org and month = p_month and calls < p_limit returning calls into n;
  return coalesce(n, -1);
end $$;

create or replace function public.ai_refund_quota(p_org uuid, p_month text)
returns void language sql security definer set search_path = public as $$
  update ai_usage set calls = greatest(0, calls - 1) where org_id = p_org and month = p_month;
$$;

create or replace function public.ai_add_tokens(p_org uuid, p_month text, p_in int, p_out int)
returns void language sql security definer set search_path = public as $$
  update ai_usage set input_tokens = input_tokens + greatest(0, coalesce(p_in, 0)), output_tokens = output_tokens + greatest(0, coalesce(p_out, 0))
  where org_id = p_org and month = p_month;
$$;

revoke execute on function public.ai_take_quota(uuid, text, int) from public, anon, authenticated;
revoke execute on function public.ai_refund_quota(uuid, text) from public, anon, authenticated;
revoke execute on function public.ai_add_tokens(uuid, text, int, int) from public, anon, authenticated;

-- Journal : ce que l'IA a proposé et ce que le gérant en a fait (mesure de la qualité).
create table if not exists public.ai_log (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  mode text not null check (mode in ('saisie', 'photo', 'import')),
  import_kind text,
  input_text text check (input_text is null or length(input_text) <= 1000),
  images int not null default 0,
  output jsonb,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  outcome text check (outcome is null or outcome in ('accepte', 'corrige', 'partiel', 'ignore')),
  accepted int,
  created_at timestamptz not null default now()
);
create index if not exists ai_log_org_created on public.ai_log (org_id, created_at desc);
alter table public.ai_log enable row level security;
drop policy if exists ai_log_read on public.ai_log;
create policy ai_log_read on public.ai_log for select using (is_member(org_id));

-- L'application note le résultat d'une proposition (un membre du compte, une seule fois).
create or replace function public.ai_set_outcome(p_id uuid, p_outcome text, p_accepted int)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_outcome not in ('accepte', 'corrige', 'partiel', 'ignore') then
    raise exception 'Résultat inconnu' using errcode = 'P0001';
  end if;
  update ai_log set outcome = p_outcome, accepted = greatest(0, least(coalesce(p_accepted, 0), 50))
  where id = p_id and outcome is null and is_member(org_id);
end $$;
revoke execute on function public.ai_set_outcome(uuid, text, int) from public, anon;
grant execute on function public.ai_set_outcome(uuid, text, int) to authenticated;
