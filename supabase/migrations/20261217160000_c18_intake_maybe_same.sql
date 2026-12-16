-- c18 (Bring in cast), fully automatic (owner 2026-12-16): no "to check" step. When the check cannot be sure who a
-- person of a folder is, the intake makes a new profile and links it to the likely profiles as "probably the same
-- person". The library already shows those links (c17 duplicate groups: search rows' other_profiles, the profile's
-- duplicate list with Merge / Different person), so a wrong guess costs a visible duplicate, never a wrong merge.
--
-- What changes (additive):
--   1. public.eps_cast_intake_link_maybe(p_candidate_id uuid, p_other_ids uuid[], p_batch_id uuid): adds both-way
--      edges to eps.candidate_duplicate_edges with key 'i|<batch id>' between the new profile and 1-4 active profiles.
--      eps.cast_duplicate_edges_refresh only rebuilds the name keys it is given ('n|...', 'c|...'), so these edges
--      stay until a person decides. Nothing is linked to a profile that is archived, merged or marked "Different person".
--      Access: require_capability('cast.write') and library_require_internal() (the same people who can create a
--      profile). Owner eps_appearance_owner (it owns the edges table's writes). Answer: {linked: n}.
--   2. A "Different person" decision (duplicate_resolution = 'keep_new') removes that profile's intake edges
--      (trigger cast_intake_keep_apart on eps.candidates), so the pair stops showing as a probable duplicate.
--   3. public.eps_find_candidate_duplicates: an intake edge gives the reason "Brought in from a cast folder where the
--      names or files pointed to this profile". Signature, owner and grants unchanged.
-- Rollback: drop trigger cast_intake_keep_apart on eps.candidates; drop function eps.cast_intake_keep_apart_trigger(),
--   public.eps_cast_intake_link_maybe(uuid,uuid[],uuid); delete from eps.candidate_duplicate_edges where key like 'i|%';
--   re-create public.eps_find_candidate_duplicates from m77 (20261215110000) section 6b.
-- Applies after 20261217150000 (m87).
set local search_path='';set local lock_timeout='5s';set local statement_timeout='1min';

do $c18_maybe$begin
 if current_user<>'postgres' then raise exception 'C18_MAYBE_TARGET_REQUIRED';end if;
 if to_regprocedure('public.eps_cast_intake_link_maybe(uuid,uuid[],uuid)') is not null then raise exception 'C18_MAYBE_ALREADY_APPLIED';end if;
 if to_regclass('eps.candidate_duplicate_edges') is null then raise exception 'C18_MAYBE_M77_REQUIRED';end if;
 if to_regprocedure('public.eps_get_cast_intake_targets(text)') is null then raise exception 'C18_MAYBE_TICKETS_REQUIRED';end if;
 if (select pg_get_userbyid(proowner) from pg_proc where oid='public.eps_find_candidate_duplicates(uuid)'::regprocedure)<>'eps_cast_owner'
 then raise exception 'C18_MAYBE_DUP_OWNER_CHANGED';end if;
end $c18_maybe$;

-- 1. The link.
create function public.eps_cast_intake_link_maybe(p_candidate_id uuid,p_other_ids uuid[],p_batch_id uuid)returns jsonb
language plpgsql security definer set search_path='' as $$
declare c eps.candidates;n integer;begin
 perform eps.require_capability('cast.write');perform eps.library_require_internal();
 if p_candidate_id is null or p_batch_id is null or coalesce(cardinality(p_other_ids),0) not between 1 and 4 then
  perform eps.fail('INVALID_REQUEST','Give the new profile, one to four possible matches and the batch id.',400);end if;
 select * into c from eps.candidates where id=p_candidate_id;
 if not found then perform eps.fail('RESOURCE_NOT_FOUND','Library profile not found.',404);end if;
 if c.archived_at is not null or c.merged_into_candidate_id is not null or coalesce(c.duplicate_resolution='keep_new',false) then
  return jsonb_build_object('linked',0);end if;
 with ok as (select distinct d.id from unnest(p_other_ids) x(id) join eps.candidates d on d.id=x.id
   where d.id<>p_candidate_id and d.archived_at is null and d.merged_into_candidate_id is null),
  ins as (insert into eps.candidate_duplicate_edges(key,a,b)
   select 'i|'||p_batch_id::text,p.a,p.b from ok cross join lateral (values(p_candidate_id,ok.id),(ok.id,p_candidate_id)) p(a,b)
   on conflict do nothing returning 1)
 select count(*) into n from ins;
 return jsonb_build_object('linked',n/2);
end$$;

-- 2. "Different person" removes the intake edges of that profile.
create function eps.cast_intake_keep_apart_trigger()returns trigger language plpgsql security definer set search_path='' as $$begin
 delete from eps.candidate_duplicate_edges e where left(e.key,2)='i|' and (e.a=new.id or e.b=new.id);
 return null;
end$$;
create trigger cast_intake_keep_apart after update of duplicate_resolution on eps.candidates
 for each row when(new.duplicate_resolution='keep_new' and old.duplicate_resolution is distinct from new.duplicate_resolution)
 execute function eps.cast_intake_keep_apart_trigger();

-- 3. The reason shown with a probable duplicate.
create or replace function public.eps_find_candidate_duplicates(p_candidate_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare candidate eps.candidates;begin
 perform eps.require_capability('cast.read');select * into candidate from eps.candidates where id=p_candidate_id;
 if not found then perform eps.fail('RESOURCE_NOT_FOUND','Library profile not found.',404);end if;
 if candidate.archived_at is not null or candidate.merged_into_candidate_id is not null then return '[]'::jsonb;end if;
 -- The whole group (edges both ways, so a walk from the profile reaches everyone linked through others too).
 return coalesce((with recursive grp(id) as (select p_candidate_id union select e.b from eps.candidate_duplicate_edges e join grp on e.a=grp.id)
  select jsonb_agg(jsonb_build_object('candidate_id',other.id,'display_name',other.facts->'name','match_reasons',
    coalesce((select jsonb_agg(distinct case when left(e.key,2)='c|' then 'Same supplied casting ID; explicit identity choice required'
       when left(e.key,2)='i|' then 'Brought in from a cast folder where the names or files pointed to this profile; explicit identity choice required'
       else 'Same name, gender and age band; explicit identity choice required' end)
     from eps.candidate_duplicate_edges e where e.a=p_candidate_id and e.b=other.id),
     jsonb_build_array('Matches another profile in this group; explicit identity choice required'))) order by other.id)
  from grp join eps.candidates other on other.id=grp.id
  where other.id<>p_candidate_id and other.archived_at is null and other.merged_into_candidate_id is null),'[]'::jsonb);
end $$;

-- Owners and grants.
grant create on schema eps,public to eps_appearance_owner;
alter function public.eps_cast_intake_link_maybe(uuid,uuid[],uuid) owner to eps_appearance_owner;
alter function eps.cast_intake_keep_apart_trigger() owner to eps_appearance_owner;
revoke create on schema eps,public from eps_appearance_owner;
revoke all on function public.eps_cast_intake_link_maybe(uuid,uuid[],uuid) from public,anon,authenticated,service_role;
grant execute on function public.eps_cast_intake_link_maybe(uuid,uuid[],uuid) to authenticated;
revoke all on function eps.cast_intake_keep_apart_trigger() from public,anon,authenticated,service_role;

do $c18_maybe_check$begin
 if (select pg_get_userbyid(proowner) from pg_proc where oid='public.eps_cast_intake_link_maybe(uuid,uuid[],uuid)'::regprocedure)<>'eps_appearance_owner'
  or (select pg_get_userbyid(proowner) from pg_proc where oid='public.eps_find_candidate_duplicates(uuid)'::regprocedure)<>'eps_cast_owner'
 then raise exception 'C18_MAYBE_OWNER';end if;
 if has_function_privilege('anon','public.eps_cast_intake_link_maybe(uuid,uuid[],uuid)','execute') then raise exception 'C18_MAYBE_ANON';end if;
 if has_schema_privilege('eps_appearance_owner','eps','create') or has_schema_privilege('eps_appearance_owner','public','create') then raise exception 'C18_MAYBE_SCHEMA_CREATE_LEFT';end if;
 if has_table_privilege('authenticated','eps.candidate_duplicate_edges','insert') then raise exception 'C18_MAYBE_TABLE_GRANTS';end if;
end $c18_maybe_check$;
