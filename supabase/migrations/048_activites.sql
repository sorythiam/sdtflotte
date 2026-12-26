-- Yoon Fleet, lot A « menu par métier » : les métiers affichés dans le menu. 26 décembre 2026. Rejouable.
-- `activite` (046) reste le métier principal (accueil, barre du bas). `activites` = les métiers affichés.
-- Liste vide = menu actuel, inchangé (comptes existants sans choix, dont SDT). `interne` reste un mode à part.

alter table public.organizations
  add column if not exists activites text[] not null default '{}';
do $$ begin
  alter table public.organizations add constraint organizations_activites_check
    check (activites <@ array['location', 'vtc', 'tourisme']::text[]);
exception when duplicate_object then null; end $$;

-- Opérations en cours par métier : un métier qui en a ne peut pas être retiré du menu.
create or replace function public.org_metiers_en_cours(p_org uuid)
returns text[] language sql stable security definer set search_path = public as $$
  select array_remove(array[
    case when exists (select 1 from reservations where org_id = p_org and status in ('reservee', 'en_cours')) then 'location' end,
    case when exists (select 1 from vtc_contracts where org_id = p_org and status in ('actif', 'suspendu')) then 'vtc' end,
    case when exists (select 1 from departures where org_id = p_org and status in ('ouverte', 'confirmee') and "end" >= now()) then 'tourisme' end
  ], null)
$$;
revoke all on function public.org_metiers_en_cours(uuid) from public, anon, authenticated;

-- Comptes existants avec le métier VTC choisi : nouveau menu, plus les métiers qui ont déjà des données.
update public.organizations o
   set activites = (select array_agg(distinct x) from unnest(array['vtc'] || public.org_metiers_en_cours(o.id)) x)
 where o.activite = 'vtc' and o.activites = '{}';

-- À l'inscription : le métier choisi devient aussi le premier métier affiché (sauf flotte interne).
create or replace function public.set_org_activite(p_activite text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_activite not in ('location', 'vtc', 'tourisme', 'interne') then
    raise exception 'Activité inconnue' using errcode = 'P0001';
  end if;
  update organizations o
     set activite = p_activite,
         fleet_mode = case when p_activite = 'interne' then 'interne' else o.fleet_mode end,
         activites = case when p_activite = 'interne' then o.activites when o.activites = '{}' then array[p_activite] else o.activites end
   where exists (select 1 from memberships m where m.org_id = o.id and m.user_id = auth.uid() and m.role in ('admin', 'direction'));
end $$;
revoke all on function public.set_org_activite(text) from public, anon;
grant execute on function public.set_org_activite(text) to authenticated;

-- « Mes activités » : métiers affichés et métier principal. Administrateur et direction ; liste jamais vide ;
-- un métier qui a des opérations en cours ne peut pas être retiré. Inscrit au journal.
create or replace function public.set_org_activites(p_activites text[], p_principal text)
returns void language plpgsql security definer set search_path = public as $$
declare v_org uuid; v_old text[]; v_new text[]; v_busy text[]; v_removed text[];
begin
  select m.org_id into v_org from memberships m where m.user_id = auth.uid() and m.role in ('admin', 'direction') limit 1;
  if v_org is null then raise exception 'Réservé à l''administrateur et à la direction.' using errcode = '42501'; end if;
  select array_agg(distinct x order by x) into v_new from unnest(coalesce(p_activites, '{}')) x;
  if v_new is null or cardinality(v_new) = 0 then raise exception 'Gardez au moins une activité.' using errcode = 'P0001'; end if;
  if not v_new <@ array['location', 'vtc', 'tourisme']::text[] then raise exception 'Activité inconnue' using errcode = 'P0001'; end if;
  if p_principal is null or not (p_principal = any (v_new)) then raise exception 'Le métier principal doit être affiché.' using errcode = 'P0001'; end if;
  select activites into v_old from organizations where id = v_org for update;
  -- Aucun métier choisi jusqu'ici : tout était affiché.
  if coalesce(cardinality(v_old), 0) = 0 then v_old := array['location', 'vtc', 'tourisme']; end if;
  select array_agg(x) into v_removed from unnest(v_old) x where not (x = any (v_new));
  v_busy := org_metiers_en_cours(v_org);
  if v_removed is not null and v_removed && v_busy then
    raise exception 'Opérations en cours : %', array_to_string(array(select x from unnest(v_removed) x where x = any (v_busy)), ', ') using errcode = 'P0001';
  end if;
  update organizations set activites = v_new, activite = p_principal where id = v_org;
  insert into audit_log (org_id, user_id, user_email, table_name, row_id, action, label, changes)
  values (v_org, auth.uid(), auth.jwt() ->> 'email', 'organizations', v_org, 'modification',
          'Activités : ' || array_to_string(v_new, ', ') || ' (principale : ' || p_principal || ')', 'activites, activite');
end $$;
revoke all on function public.set_org_activites(text[], text) from public, anon;
grant execute on function public.set_org_activites(text[], text) to authenticated;
