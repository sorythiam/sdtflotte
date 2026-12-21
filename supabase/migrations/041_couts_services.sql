-- Yoon Fleet — flotte interne : services ou projets financés, avec un budget mensuel de flotte.
alter table public.org_units add column if not exists kind text not null default 'service';
alter table public.org_units drop constraint if exists org_units_kind_check;
alter table public.org_units add constraint org_units_kind_check check (kind in ('service', 'projet'));
alter table public.org_units add column if not exists monthly_budget bigint;
alter table public.org_units drop constraint if exists org_units_budget_check;
alter table public.org_units add constraint org_units_budget_check check (monthly_budget is null or monthly_budget between 0 and 100000000000);

-- E-mails des demandes déjà envoyés (fonction fleet-notify) : chacun ne part qu'une fois.
alter table public.vehicle_requests add column if not exists notified text[] not null default '{}';
