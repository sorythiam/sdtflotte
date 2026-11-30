-- Yoon Fleet — devise de travail choisie à l'inscription.
-- XOF et XAF (affichés « FCFA »), GNF (Guinée), MRU (Mauritanie). Tous les montants d'une
-- entreprise sont dans sa devise, sans conversion ; la devise ne change plus ensuite.
-- Guinée et Mauritanie paient l'abonnement par le conseiller : platform_activate l'enregistre.

update public.organizations set currency = 'XOF' where currency is null or currency not in ('XOF', 'XAF', 'GNF', 'MRU');
alter table public.organizations alter column currency set not null;
alter table public.organizations drop constraint if exists organizations_currency_check;
alter table public.organizations add constraint organizations_currency_check check (currency in ('XOF', 'XAF', 'GNF', 'MRU'));

-- La devise rejoint les champs que seule l'équipe Yoon Fleet peut changer.
create or replace function public.protect_billing_fields()
returns trigger language plpgsql set search_path = public as $$
begin
  if coalesce(auth.role(), '') = 'authenticated'
     and coalesce(current_setting('yoonfleet.staff_update', true), '') <> 'on' and (
    new.plan is distinct from old.plan or
    new.vehicle_quota is distinct from old.vehicle_quota or
    new.trial_ends_at is distinct from old.trial_ends_at or
    new.paid_until is distinct from old.paid_until or
    new.billing_cycle is distinct from old.billing_cycle or
    new.vtc_until is distinct from old.vtc_until or
    new.currency is distinct from old.currency
  ) then
    raise exception 'formule, quota et devise modifiables par Yoon Fleet uniquement';
  end if;
  return new;
end $$;

-- Création d'entreprise : devise en plus, tarifs d'exemple dans cette devise.
drop function if exists public.create_organization(text, text, text, text, text);
create or replace function public.create_organization(
  p_name text, p_country text default 'SN', p_contact_name text default null,
  p_contact_phone text default null, p_source text default null, p_currency text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare new_id uuid; v_email text; digits text; v_cur text; f numeric; st int;
begin
  if auth.uid() is null then raise exception 'non authentifié'; end if;
  if length(trim(coalesce(p_name, ''))) not between 2 and 120 then
    raise exception 'Indiquez le nom de l''entreprise (2 à 120 caractères).' using errcode = 'P0001';
  end if;
  digits := regexp_replace(coalesce(p_contact_phone, ''), '\D', '', 'g');
  if p_contact_phone is not null and length(digits) not between 8 and 15 then
    raise exception 'Indiquez un numéro WhatsApp valide.' using errcode = 'P0001';
  end if;
  if (select count(*) from memberships where user_id = auth.uid() and role = 'admin') >= 3 then
    raise exception 'Vous administrez déjà 3 entreprises. Contactez Yoon Fleet pour en ajouter.' using errcode = 'P0001';
  end if;
  v_cur := coalesce(nullif(upper(trim(p_currency)), ''),
    case coalesce(p_country, 'SN') when 'GN' then 'GNF' when 'MR' then 'MRU'
      when 'CM' then 'XAF' when 'GA' then 'XAF' when 'CG' then 'XAF' when 'TD' then 'XAF' when 'CF' then 'XAF' when 'GQ' then 'XAF'
      else 'XOF' end);
  if v_cur not in ('XOF', 'XAF', 'GNF', 'MRU') then
    raise exception 'Devise non proposée.' using errcode = 'P0001';
  end if;
  -- Taux arrondis pour les tarifs d'exemple seulement : le loueur les remplace par les siens.
  f := case v_cur when 'GNF' then 15 when 'MRU' then 0.07 else 1 end;
  st := case v_cur when 'GNF' then 1000 when 'MRU' then 10 else 1 end;
  select email into v_email from auth.users where id = auth.uid();
  insert into organizations (name, country, currency, contact_name, contact_phone, signup_source)
  values (trim(p_name), coalesce(p_country, 'SN'), v_cur, nullif(left(trim(coalesce(p_contact_name, '')), 120), ''),
          nullif(left(trim(coalesce(p_contact_phone, '')), 30), ''), nullif(left(trim(coalesce(p_source, '')), 120), ''))
    returning id into new_id;
  insert into memberships (org_id, user_id, role, email) values (new_id, auth.uid(), 'admin', lower(v_email));
  insert into rates (org_id, category, daily, weekly, monthly, driver_daily, km_per_day, extra_km, caution)
  select new_id, c, round(d * f / st) * st, round(w * f / st) * st, round(m * f / st) * st, round(dd * f / st) * st,
         k, greatest(1, round(x * f / st) * st), round(ca * f / st) * st
  from (values
    ('Citadine', 25000, 22000, 18000, 10000, 250, 100, 150000),
    ('Berline', 35000, 31000, 25000, 12000, 250, 120, 200000),
    ('SUV', 45000, 40000, 32000, 15000, 250, 150, 300000),
    ('4x4', 60000, 54000, 45000, 15000, 250, 200, 400000),
    ('Minibus', 75000, 68000, 55000, 20000, 300, 200, 400000)
  ) as t(c, d, w, m, dd, k, x, ca);
  insert into org_followups (org_id) values (new_id);
  return new_id;
end $$;
revoke execute on function public.create_organization(text, text, text, text, text, text) from public, anon;
grant execute on function public.create_organization(text, text, text, text, text, text) to authenticated;

-- Pages publiques (espace client, réservation en ligne) : la devise pour afficher les montants.
do $$
declare d text;
begin
  d := pg_get_functiondef('public.portal_info(text)'::regprocedure);
  if position('''currency''' in d) = 0 then
    d := replace(d, '''country'', o.country,', '''country'', o.country, ''currency'', o.currency,');
    if position('''currency''' in d) = 0 then raise exception 'portal_info : point d''insertion introuvable'; end if;
    execute d;
  end if;
  d := pg_get_functiondef('public.public_booking_info(text)'::regprocedure);
  if position('''currency''' in d) = 0 then
    d := replace(d, '''city'', coalesce(o.contract->>''city'', ''''),', '''city'', coalesce(o.contract->>''city'', ''''), ''currency'', o.currency,');
    if position('''currency''' in d) = 0 then raise exception 'public_booking_info : point d''insertion introuvable'; end if;
    execute d;
  end if;
end $$;

-- Console : devise de chaque inscrit.
drop function if exists public.platform_signups();
create or replace function public.platform_signups()
returns table (
  org_id uuid, name text, country text, currency text, created_at timestamptz, plan text, trial_ends_at timestamptz, paid_until timestamptz,
  contact_name text, contact_phone text, admin_email text, signup_source text,
  vehicles int, clients int, reservations int, members int, last_activity timestamptz,
  status text, note text, next_call date, followup_at timestamptz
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
         coalesce(f.status, 'a_appeler'), f.note, f.next_call, f.updated_at
  from organizations o
  left join org_followups f on f.org_id = o.id
  order by o.created_at desc nulls last
  limit 1000;
end $$;
revoke execute on function public.platform_signups() from public, anon;
grant execute on function public.platform_signups() to authenticated;

-- Abonnement réglé au conseiller (Guinée, Mauritanie, ou paiement en ligne indisponible).
create or replace function public.platform_activate(
  p_org uuid, p_plan text, p_vehicles int, p_cycle text, p_until date, p_note text default null
) returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_staff() then
    raise exception 'Réservé à l''équipe Yoon Fleet.' using errcode = '42501';
  end if;
  if p_plan not in ('essentiel', 'pro', 'entreprise') then raise exception 'Formule inconnue.' using errcode = 'P0001'; end if;
  if p_cycle not in ('annuel', 'mensuel') then raise exception 'Périodicité inconnue.' using errcode = 'P0001'; end if;
  if p_vehicles not between 1 and 10000 then raise exception 'Nombre de véhicules invalide.' using errcode = 'P0001'; end if;
  if p_until is null or p_until <= current_date then raise exception 'La date de fin doit être dans le futur.' using errcode = 'P0001'; end if;
  perform set_config('yoonfleet.staff_update', 'on', true);
  update organizations set plan = p_plan, vehicle_quota = p_vehicles, billing_cycle = p_cycle,
    paid_until = (p_until::timestamp + interval '23 hours 59 minutes') at time zone 'UTC'
  where id = p_org;
  if not found then raise exception 'Entreprise introuvable.' using errcode = 'P0001'; end if;
  perform set_config('yoonfleet.staff_update', '', true);
  update subscription_requests set status = 'payee' where org_id = p_org and status in ('nouvelle', 'en_cours');
  insert into org_followups (org_id, status, note, updated_at, updated_by)
  values (p_org, 'onboarde', nullif(left(trim(coalesce(p_note, '')), 1000), ''), now(), auth.uid())
  on conflict (org_id) do update set status = 'onboarde',
    note = coalesce(nullif(left(trim(coalesce(p_note, '')), 1000), ''), org_followups.note),
    updated_at = now(), updated_by = auth.uid();
end $$;
revoke execute on function public.platform_activate(uuid, text, int, text, date, text) from public, anon;
grant execute on function public.platform_activate(uuid, text, int, text, date, text) to authenticated;
