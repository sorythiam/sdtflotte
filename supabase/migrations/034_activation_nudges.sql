-- Yoon Fleet — relances d'activation : un membre qui n'utilise pas son compte reçoit au plus
-- trois e-mails (J+3, J+10, J+17). Le journal évite tout double envoi. Prénom facultatif pour personnaliser.

alter table public.memberships
  add column if not exists first_name text check (first_name is null or length(first_name) <= 60);

create table if not exists public.nudge_log (
  org_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null,
  step int not null check (step between 1 and 3),
  sent_at timestamptz not null default now(),
  provider_id text,
  primary key (user_id, step)
);
-- Écrit et lu uniquement par la fonction d'envoi (clé de service) : aucune règle d'accès pour les utilisateurs.
alter table public.nudge_log enable row level security;
