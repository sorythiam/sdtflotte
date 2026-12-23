-- Yoon Fleet — copilote, deuxième lot : interrupteur général du copilote IA et nouveaux usages
-- (réécriture de messages, comparaison des photos d'état des lieux).

-- Interrupteur : le bouton Copilote n'apparaît que quand la clé de l'IA est en place et ce drapeau activé.
create table if not exists public.app_flags (
  key text primary key,
  enabled boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.app_flags enable row level security;
-- Aucune lecture directe : seulement par la fonction ci-dessous.
insert into public.app_flags (key, enabled) values ('copilote', false) on conflict (key) do nothing;

create or replace function public.ai_enabled()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select enabled from app_flags where key = 'copilote'), false);
$$;
revoke execute on function public.ai_enabled() from public, anon;
grant execute on function public.ai_enabled() to authenticated;

alter table public.ai_log drop constraint if exists ai_log_mode_check;
alter table public.ai_log add constraint ai_log_mode_check check (mode in ('saisie', 'photo', 'import', 'rediger', 'etat'));

-- Pour activer le copilote une fois la clé ANTHROPIC_API_KEY ajoutée dans Supabase :
--   update public.app_flags set enabled = true, updated_at = now() where key = 'copilote';
