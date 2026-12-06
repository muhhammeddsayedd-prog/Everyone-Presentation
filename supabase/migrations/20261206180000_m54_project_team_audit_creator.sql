-- m54: project teams find the creator of older projects (cycle 13 forward fix for m53; owner report 2026-12-06: "I can't see
-- the profile images"). Only projects created after m47 carry a 'creator' membership; older ones were created before it
-- and their members are all domain enrolments, so their teams were empty. When a project has no creator membership, its
-- creator is now the person recorded by its earliest create_project audit event, provided they still hold an active,
-- unexpired membership of that project (any source). Invited and legacy members are unchanged; domain enrolments that are
-- not the creator stay out.
-- Replaces public.eps_list_project_teams only (same signature, owner, grants and answer shape). Adds a read of
-- eps.audit_events for eps_team_view_owner, limited to create_project rows. A second run is refused.
-- Requires m53.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m54_target$begin
 if current_user<>'postgres'then raise exception'M54_TARGET_REQUIRED';end if;
 if to_regprocedure('public.eps_list_project_teams(uuid[])')is null then raise exception'M54_REQUIRES_M53';end if;
 if exists(select 1 from pg_policies where schemaname='eps'and tablename='audit_events'and policyname='team_view_project_creators')then raise exception'M54_ALREADY_APPLIED';end if;
end$m54_target$;

grant select(principal_id,action,resource_id,created_at)on eps.audit_events to eps_team_view_owner;
create policy team_view_project_creators on eps.audit_events for select to eps_team_view_owner using(action='create_project');

create or replace function public.eps_list_project_teams(p_project_ids uuid[])returns jsonb language plpgsql stable security definer set search_path=''as $$
declare ids uuid[];begin
 perform eps.require_capability('projects.read');
 if p_project_ids is null or cardinality(p_project_ids)not between 1 and 100 then perform eps.fail('INVALID_REQUEST','Ask for the teams of 1 to 100 projects.',400);end if;
 ids:=array(select distinct x from unnest(p_project_ids)x where x is not null);
 return coalesce((
  with visible as(select p.id from public.projects p where p.id=any(ids)
    and exists(select 1 from public.project_memberships m where m.project_id=p.id and m.principal_id=auth.uid())),
  -- Older projects: the earliest create_project audit event names the creator (kept only while they are still a member).
  audited as(select distinct on(a.resource_id)a.resource_id project_id,a.principal_id from eps.audit_events a join visible v on v.id=a.resource_id
    where a.action='create_project'and a.principal_id is not null order by a.resource_id,a.created_at,a.principal_id),
  rows as(select m.project_id,m.principal_id,m.source from public.project_memberships m join visible v on v.id=m.project_id),
  creators as(select r.project_id,r.principal_id from rows r where r.source='creator'
    union select a.project_id,a.principal_id from audited a
    where not exists(select 1 from rows r where r.project_id=a.project_id and r.source='creator')
      and exists(select 1 from rows r where r.project_id=a.project_id and r.principal_id=a.principal_id)),
  team as(select t.project_id,t.principal_id,bool_or(t.is_creator)is_creator from(
    select r.project_id,r.principal_id,false is_creator from rows r where r.source in('invitation','legacy')
    union all select c.project_id,c.principal_id,true from creators c)t group by t.project_id,t.principal_id),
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
revoke all on function public.eps_list_project_teams(uuid[])from public,anon,service_role;
grant execute on function public.eps_list_project_teams(uuid[])to authenticated;
