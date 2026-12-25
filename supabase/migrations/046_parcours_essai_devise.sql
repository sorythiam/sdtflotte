-- Yoon Fleet — parcours d'essai (lot 2) et devise modifiable au début (lot 3). 25 décembre 2026.
-- Aucune donnée existante n'est modifiée : une colonne facultative et des fonctions.

-- Lot 2 : activité choisie à l'inscription (accueil personnalisé, console). N'active aucun module payant.
alter table public.organizations
  add column if not exists activite text check (activite is null or activite in ('location', 'vtc', 'tourisme', 'interne'));

-- Enregistre l'activité de l'entreprise de l'utilisateur (administrateur ou direction).
-- « interne » passe aussi l'entreprise en flotte interne, comme le choix « Mon entreprise » d'avant.
create or replace function public.set_org_activite(p_activite text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_activite not in ('location', 'vtc', 'tourisme', 'interne') then
    raise exception 'Activité inconnue' using errcode = 'P0001';
  end if;
  update organizations o
     set activite = p_activite,
         fleet_mode = case when p_activite = 'interne' then 'interne' else o.fleet_mode end
   where exists (select 1 from memberships m where m.org_id = o.id and m.user_id = auth.uid() and m.role in ('admin', 'direction'));
end $$;
revoke all on function public.set_org_activite(text) from public, anon;
grant execute on function public.set_org_activite(text) to authenticated;

-- Console : l'activité et le mode s'ajoutent aux inscriptions (type de retour changé, donc recréée).
drop function if exists public.platform_signups();
create function public.platform_signups()
returns table(org_id uuid, name text, country text, currency text, created_at timestamptz, plan text, trial_ends_at timestamptz,
  paid_until timestamptz, contact_name text, contact_phone text, admin_email text, signup_source text, vehicles integer,
  clients integer, reservations integer, members integer, last_activity timestamptz, status text, note text, next_call date,
  followup_at timestamptz, wa_optin boolean, wa_steps integer[], activite text, fleet_mode text)
language plpgsql stable security definer set search_path = public as $$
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
         coalesce((select array_agg(l.step order by l.step) from platform_wa_log l where l.org_id = o.id), '{}'::int[]),
         o.activite, o.fleet_mode
  from organizations o
  left join org_followups f on f.org_id = o.id
  left join org_whatsapp_optin w on w.org_id = o.id
  order by o.created_at desc nulls last
  limit 1000;
end $$;
revoke all on function public.platform_signups() from public, anon;
grant execute on function public.platform_signups() to authenticated;

-- Lot 3 : devise modifiable tant qu'aucun montant n'a été saisi.
-- Grille de tarifs d'exemple dans une devise (mêmes valeurs et arrondis que create_organization).
create or replace function public.sample_rates(p_currency text)
returns table(category text, daily int, weekly int, monthly int, driver_daily int, km_per_day int, extra_km int, caution int)
language sql immutable set search_path = public as $$
  with k as (
    select case p_currency when 'GNF' then 15 when 'MRU' then 0.07 else 1 end::numeric f,
           case p_currency when 'GNF' then 1000 when 'MRU' then 10 else 1 end::numeric st
  )
  select c, (round(d * f / st) * st)::int, (round(w * f / st) * st)::int, (round(m * f / st) * st)::int, (round(dd * f / st) * st)::int,
         kk, (greatest(1, round(x * f / st) * st))::int, (round(ca * f / st) * st)::int
  from k, (values
    ('Citadine', 25000, 22000, 18000, 10000, 250, 100, 150000),
    ('Berline', 35000, 31000, 25000, 12000, 250, 120, 200000),
    ('SUV', 45000, 40000, 32000, 15000, 250, 150, 300000),
    ('4x4', 60000, 54000, 45000, 15000, 250, 200, 400000),
    ('Minibus', 75000, 68000, 55000, 20000, 300, 200, 400000)
  ) as t(c, d, w, m, dd, kk, x, ca)
$$;

-- Première opération avec un montant (ces montants ne seraient pas convertis) : la devise est alors fixée.
create or replace function public.org_has_money_records(p_org uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from reservations where org_id = p_org)
      or exists (select 1 from quotes where org_id = p_org)
      or exists (select 1 from invoices where org_id = p_org)
      or exists (select 1 from payments where org_id = p_org)
      or exists (select 1 from expenses where org_id = p_org)
      or exists (select 1 from vehicle_trips where org_id = p_org)
      or exists (select 1 from departures where org_id = p_org)
      or exists (select 1 from vtc_contracts where org_id = p_org)
      or exists (select 1 from vtc_payments where org_id = p_org)
      or exists (select 1 from fines where org_id = p_org)
      or exists (select 1 from maintenances where org_id = p_org and coalesce(cost, 0) > 0)
      or exists (select 1 from owner_payouts where org_id = p_org)
      or exists (select 1 from packages where org_id = p_org)
      or exists (select 1 from org_units where org_id = p_org and monthly_budget is not null)
      or exists (select 1 from subscription_payments where org_id = p_org and status = 'payee')
$$;
revoke all on function public.org_has_money_records(uuid) from public, anon, authenticated;

-- Les tarifs sont-ils encore ceux d'exemple de la devise actuelle ?
create or replace function public.org_rates_are_sample(p_org uuid, p_currency text)
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (
    (select category, daily, weekly, monthly, driver_daily, km_per_day, extra_km, caution from rates where org_id = p_org)
    except
    (select * from sample_rates(p_currency))
  ) and (select count(*) from rates where org_id = p_org) = 5
    and not exists (select 1 from rates where org_id = p_org and coalesce(half_day, 0) <> 0)
$$;
revoke all on function public.org_rates_are_sample(uuid, text) from public, anon, authenticated;

-- État affiché dans Paramètres : devise encore modifiable ? tarifs déjà personnalisés ?
create or replace function public.currency_change_status()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_org uuid; v_cur text;
begin
  select m.org_id, o.currency into v_org, v_cur
    from memberships m join organizations o on o.id = m.org_id
   where m.user_id = auth.uid() limit 1;
  if v_org is null then raise exception 'Aucune entreprise' using errcode = '42501'; end if;
  return jsonb_build_object('locked', org_has_money_records(v_org), 'ratesModified', not org_rates_are_sample(v_org, v_cur));
end $$;
revoke all on function public.currency_change_status() from public, anon;
grant execute on function public.currency_change_status() to authenticated;

-- Change la devise : administrateur seulement, tant qu'aucun montant n'existe. Remplace la grille de tarifs
-- par celle d'exemple de la nouvelle devise ; si les tarifs ont été modifiés, il faut p_confirm = true.
create or replace function public.change_currency(p_currency text, p_confirm boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare v_org uuid; v_old text; v_new text := upper(trim(coalesce(p_currency, '')));
begin
  select m.org_id into v_org from memberships m where m.user_id = auth.uid() and m.role = 'admin' limit 1;
  if v_org is null then
    raise exception 'Seul l''administrateur du compte peut changer la devise.' using errcode = '42501';
  end if;
  if v_new not in ('XOF', 'XAF', 'GNF', 'MRU') then
    raise exception 'Devise non proposée.' using errcode = 'P0001';
  end if;
  select currency into v_old from organizations where id = v_org for update;
  if v_old = v_new then return; end if;
  if org_has_money_records(v_org) then
    raise exception 'Devise fixée depuis votre première opération.' using errcode = 'P0001';
  end if;
  if not p_confirm and not org_rates_are_sample(v_org, v_old) then
    raise exception 'TARIFS_MODIFIES' using errcode = 'P0001';
  end if;
  perform set_config('yoonfleet.staff_update', 'on', true);
  update organizations set currency = v_new where id = v_org;
  perform set_config('yoonfleet.staff_update', '', true);
  delete from rates where org_id = v_org;
  insert into rates (org_id, category, daily, weekly, monthly, driver_daily, km_per_day, extra_km, caution)
  select v_org, s.* from sample_rates(v_new) s;
  insert into audit_log (org_id, user_id, user_email, table_name, row_id, action, label, changes)
  values (v_org, auth.uid(), auth.jwt() ->> 'email', 'organizations', v_org, 'modification',
          'Devise : ' || v_old || ' → ' || v_new, 'currency, rates');
end $$;
revoke all on function public.change_currency(text, boolean) from public, anon;
grant execute on function public.change_currency(text, boolean) to authenticated;
