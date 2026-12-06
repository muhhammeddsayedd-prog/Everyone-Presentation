-- m53: project teams on the folders and view-only profiles of other people (cycle 13; owner request 2026-12-06).
-- A project's team is its creator plus the people invited to it: active, unexpired memberships whose source is creator,
-- invitation or legacy. Accounts enrolled through the organisation's email domain (source domain) are left out, because
-- every one of them is on every project. Anyone may open the profile of a person they share an active project with, or
-- of another active organisation member; it shows the m51 profile (names, work details, bio, photo) plus the sign-in
-- email and the phone (owner decision 2026-12-06: everything, contacts included). Everything here is read-only and
-- display only; it never grants anything.
-- Owned by a dedicated no-login role eps_team_view_owner (m51 pattern). The sign-in lookup is a postgres-owned,
-- isolated managed-Auth exception like eps.member_auth_users (m47), executable by that role only.
-- Additive: one role, policies for that role and new functions; no existing object is changed. A second run is refused.
-- Requires m47 and m51. Local/replica only until the owner approves the release.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m53_target$begin
 if current_user<>'postgres'then raise exception'M53_TARGET_REQUIRED';end if;
 if to_regclass('eps.project_invitations')is null then raise exception'M53_REQUIRES_M47';end if;
 if to_regclass('eps.user_profiles')is null then raise exception'M53_REQUIRES_M51';end if;
 if exists(select 1 from pg_roles where rolname='eps_team_view_owner')or to_regprocedure('public.eps_list_project_teams(uuid[])')is not null then raise exception'M53_ALREADY_APPLIED';end if;
end$m53_target$;

create role eps_team_view_owner nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
grant eps_team_view_owner to postgres;
grant authenticated to eps_team_view_owner with inherit true,set false,admin false;
grant usage on schema eps,public to eps_team_view_owner;

grant select(project_id,principal_id,active,expires_at,source)on public.project_memberships to eps_team_view_owner;
grant select(id,archived_at)on public.projects to eps_team_view_owner;
grant select(principal_id,active)on eps.org_members to eps_team_view_owner;
grant select(principal_id,display_name,full_name,job_title,department,phone,location,bio,photo_webp,photo_updated_at)on eps.user_profiles to eps_team_view_owner;
grant execute on function eps.fail(text,text,integer,bigint),eps.has_capability(text),eps.require_capability(text)to eps_team_view_owner;

-- Every membership this role reads is active and unexpired; the policy itself filters expiry.
create policy team_view_memberships_read on public.project_memberships for select to eps_team_view_owner
 using(active and(expires_at is null or expires_at>now()));
create policy team_view_projects_read on public.projects for select to eps_team_view_owner using(archived_at is null);
create policy team_view_org_members_read on eps.org_members for select to eps_team_view_owner using(active);
create policy team_view_profiles_read on eps.user_profiles for select to eps_team_view_owner using(true);
create policy eps_team_view_no_storage on storage.objects as restrictive for all to eps_team_view_owner using(false)with check(false);
create policy eps_team_view_no_buckets on storage.buckets as restrictive for all to eps_team_view_owner using(false)with check(false);

-- Deliberate, isolated managed-Auth exception: names, emails and the Google picture (only when it is a Google
-- profile-image URL; the app fetches it server-side) of the given people, executable by eps_team_view_owner only.
create function eps.team_auth_users(p_ids uuid[])returns table(id uuid,email text,name text,picture text)
language sql stable security definer set search_path=''as $$
 select u.id,lower(u.email),nullif(left(btrim(coalesce(u.raw_user_meta_data->>'full_name',u.raw_user_meta_data->>'name','')),80),''),
  case when length(m.picture)<=1500 and m.picture~'^https://[a-z0-9-]+\.googleusercontent\.com/[A-Za-z0-9._~/=+%-]+$'then m.picture end
 from auth.users u cross join lateral(select coalesce(u.raw_user_meta_data->>'picture',u.raw_user_meta_data->>'avatar_url')picture)m
 where u.id=any(p_ids)and cardinality(p_ids)<=5000
$$;
revoke all on function eps.team_auth_users(uuid[])from public,anon,authenticated,service_role;
grant execute on function eps.team_auth_users(uuid[])to eps_team_view_owner;

grant create on schema eps,public to eps_team_view_owner;

-- The caller may see this person: themself, someone sharing an active (unarchived, unexpired) project membership with
-- them, or, when both are active organisation members, any other member.
create function eps.team_can_view(p_principal uuid)returns boolean language sql stable security invoker set search_path=''as $$
 select p_principal is not null and auth.uid()is not null and(p_principal=auth.uid()
  or exists(select 1 from public.project_memberships mine join public.project_memberships theirs on theirs.project_id=mine.project_id
   join public.projects p on p.id=mine.project_id
   where mine.principal_id=auth.uid()and theirs.principal_id=p_principal)
  or(exists(select 1 from eps.org_members o where o.principal_id=auth.uid())and exists(select 1 from eps.org_members o where o.principal_id=p_principal)))
$$;

-- Teams of up to 100 projects the caller is an active member of; other ids are left out silently.
create function public.eps_list_project_teams(p_project_ids uuid[])returns jsonb language plpgsql stable security definer set search_path=''as $$
declare ids uuid[];begin
 perform eps.require_capability('projects.read');
 if p_project_ids is null or cardinality(p_project_ids)not between 1 and 100 then perform eps.fail('INVALID_REQUEST','Ask for the teams of 1 to 100 projects.',400);end if;
 ids:=array(select distinct x from unnest(p_project_ids)x where x is not null);
 return coalesce((
  with visible as(select p.id from public.projects p where p.id=any(ids)
    and exists(select 1 from public.project_memberships m where m.project_id=p.id and m.principal_id=auth.uid())),
  team as(select m.project_id,m.principal_id,bool_or(m.source='creator')is_creator from public.project_memberships m join visible v on v.id=m.project_id
    where m.source in('creator','invitation','legacy')group by m.project_id,m.principal_id),
  people as(select t.project_id,t.principal_id,t.is_creator,
    coalesce(pr.display_name,u.name,nullif(split_part(u.email,'@',1),''),'Member')person_name,
    pr.photo_updated_at,(pr.photo_webp is not null)own_photo,(u.picture is not null)google_photo
   from team t left join eps.user_profiles pr on pr.principal_id=t.principal_id
   left join eps.team_auth_users(array(select distinct principal_id from team))u on u.id=t.principal_id),
  person as(select p.*,jsonb_build_object('principal_id',p.principal_id,'name',p.person_name,
    'has_photo',coalesce(p.own_photo,false)or p.google_photo,
    'photo_version',case when p.own_photo then to_char(p.photo_updated_at at time zone 'UTC','YYYYMMDDHH24MISSUS')when p.google_photo then'google'end)dto from people p),
  ranked as(select p.*,row_number()over(partition by p.project_id order by p.is_creator desc,lower(p.person_name),p.principal_id)n from person p)
  select jsonb_agg(jsonb_build_object('project_id',v.id,
    'creator',(select r.dto from ranked r where r.project_id=v.id and r.is_creator order by r.n limit 1),
    'members',coalesce((select jsonb_agg(r.dto order by r.n)from ranked r where r.project_id=v.id and r.n<=50),'[]'::jsonb),
    'total',(select count(*)from ranked r where r.project_id=v.id))order by v.id)
  from visible v),'[]'::jsonb);
end$$;

-- A person's profile, view only. Before their first save it reads as their sign-in details, as their own Profile page does.
create function public.eps_get_person_profile(p_principal_id uuid)returns jsonb language plpgsql stable security definer set search_path=''as $$
declare result jsonb;begin
 perform eps.require_capability('projects.read');
 if not coalesce(eps.team_can_view(p_principal_id),false)then perform eps.fail('PERSON_NOT_FOUND','This profile is not available.',404);end if;
 select jsonb_build_object('principal_id',u.id,'is_self',u.id=auth.uid(),
   'display_name',case when pr.principal_id is not null then pr.display_name else u.name end,
   'full_name',case when pr.principal_id is not null then pr.full_name else u.name end,
   'job_title',pr.job_title,'department',pr.department,'phone',pr.phone,'location',pr.location,'bio',pr.bio,
   'email',u.email,'has_photo',coalesce(pr.photo_webp is not null,false)or u.picture is not null,
   'photo_version',case when pr.photo_webp is not null then to_char(pr.photo_updated_at at time zone 'UTC','YYYYMMDDHH24MISSUS')when u.picture is not null then'google'end,
   'google_picture_url',case when pr.photo_webp is null then u.picture end)
  into result from eps.team_auth_users(array[p_principal_id])u left join eps.user_profiles pr on pr.principal_id=u.id;
 if result is null then perform eps.fail('PERSON_NOT_FOUND','This profile is not available.',404);end if;
 return result;
end$$;

create function public.eps_get_person_profile_photo(p_principal_id uuid)returns jsonb language plpgsql stable security definer set search_path=''as $$begin
 perform eps.require_capability('projects.read');
 if not coalesce(eps.team_can_view(p_principal_id),false)then perform eps.fail('PERSON_NOT_FOUND','This profile is not available.',404);end if;
 return(select jsonb_build_object('image_base64',encode(p.photo_webp,'base64'),'photo_updated_at',p.photo_updated_at)
  from eps.user_profiles p where p.principal_id=p_principal_id and p.photo_webp is not null);
end$$;

alter function eps.team_can_view(uuid)owner to eps_team_view_owner;
alter function public.eps_list_project_teams(uuid[])owner to eps_team_view_owner;
alter function public.eps_get_person_profile(uuid)owner to eps_team_view_owner;
alter function public.eps_get_person_profile_photo(uuid)owner to eps_team_view_owner;
revoke create on schema eps,public from eps_team_view_owner;
revoke all on function eps.team_can_view(uuid),public.eps_list_project_teams(uuid[]),public.eps_get_person_profile(uuid),public.eps_get_person_profile_photo(uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.eps_list_project_teams(uuid[]),public.eps_get_person_profile(uuid),public.eps_get_person_profile_photo(uuid)to authenticated;
