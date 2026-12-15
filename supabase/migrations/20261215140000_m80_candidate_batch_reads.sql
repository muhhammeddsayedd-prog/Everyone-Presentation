-- c17 (cast search fix), m80: many profiles and their videos in one call (Part C1). A project page used to read each
-- person on its draft one by one (GET /candidates/{id} and GET /candidates/{id}/media, eight at a time): 142 + 128
-- requests for the Floward project. These two reads take up to 100 people each.
--
-- What changes:
--   1. public.eps_get_candidates(p_ids jsonb): the Library rows (eps.cast_library_dtos, m78; every field of
--      eps_get_candidate's profile, search_match null, plus the card fields) of up to 100 profiles, in the order given. An id that does not
--      exist is listed under missing (the single read answers 404 for it). Archived and merged profiles are returned, as
--      the single read does.
--   2. public.eps_get_candidates_media(p_ids jsonb): for up to 100 profiles, their videos exactly as
--      eps_get_candidate_media lists them (eps.cast_media_dto, oldest first, repeat copies left out).
-- Access: require_capability('cast.read'), the same check as the single reads they replace (eps_get_candidate,
-- eps_get_candidate_media); tables read under RLS as eps_cast_owner; execute granted to authenticated only. Each has its
-- own statement_timeout (8 s). Both are one statement over the whole list (no loop per person).
-- Rollback: drop function public.eps_get_candidates(jsonb) and public.eps_get_candidates_media(jsonb). Nothing else
-- changes (additive).
-- Applies after m79 (20261215130000).
set local search_path='';set local lock_timeout='5s';set local statement_timeout='5min';

do $m80_target$begin
 if current_user<>'postgres' then raise exception 'M80_TARGET_REQUIRED';end if;
 if to_regprocedure('public.eps_get_candidates(jsonb)') is not null or to_regprocedure('public.eps_get_candidates_media(jsonb)') is not null then raise exception 'M80_ALREADY_APPLIED';end if;
 if to_regprocedure('eps.cast_library_dtos(uuid[],uuid,uuid[])') is null then raise exception 'M80_M78_REQUIRED';end if;
 if to_regprocedure('eps.cast_media_dto(uuid)') is null or to_regprocedure('public.eps_get_candidate(uuid)') is null then raise exception 'M80_BASE_REQUIRED';end if;
 if exists(select 1 from pg_roles where rolname='eps_cast_owner' and rolbypassrls) then raise exception 'M80_UNEXPECTED_BYPASSRLS';end if;
end$m80_target$;

-- The id list: a JSON array of 1-100 profile ids (duplicates read once). Anything else is INVALID_REQUEST.
create function eps.cast_batch_ids(p_ids jsonb) returns uuid[] language plpgsql immutable set search_path='' as $$
declare result uuid[];begin
 if p_ids is null or jsonb_typeof(p_ids)<>'array' or jsonb_array_length(p_ids) not between 1 and 100
   or exists(select 1 from jsonb_array_elements(p_ids) v where jsonb_typeof(v)<>'string'
     or v#>>'{}' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
 then perform eps.fail('INVALID_REQUEST','Give a list of 1 to 100 profile ids.',400);end if;
 select array_agg(distinct (v#>>'{}')::uuid) into result from jsonb_array_elements(p_ids) v;
 return result;
end $$;

create function public.eps_get_candidates(p_ids jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare ids uuid[];result jsonb;begin
 perform eps.require_capability('cast.read');
 ids:=eps.cast_batch_ids(p_ids);
 with wanted as (select (v#>>'{}')::uuid id,min(o) o from jsonb_array_elements(p_ids) with ordinality e(v,o) group by 1),
  rows as (select d.id,d.dto from eps.cast_library_dtos(ids,null,'{}'::uuid[]) d)
 select jsonb_build_object(
   'data',coalesce((select jsonb_agg(r.dto||jsonb_build_object('search_match',null) order by w.o) from wanted w join rows r on r.id=w.id),'[]'::jsonb),
   'missing',coalesce((select jsonb_agg(w.id order by w.o) from wanted w where not exists(select 1 from rows r where r.id=w.id)),'[]'::jsonb))
 into result;
 return result;
end $$;

create function public.eps_get_candidates_media(p_ids jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare ids uuid[];result jsonb;begin
 perform eps.require_capability('cast.read');
 ids:=eps.cast_batch_ids(p_ids);
 with wanted as (select (v#>>'{}')::uuid id,min(o) o from jsonb_array_elements(p_ids) with ordinality e(v,o) group by 1),
  found as (select c.id from eps.candidates c where c.id=any(ids)),
  media as (select item.candidate_id,jsonb_agg(eps.cast_media_dto(item.id) order by item.created_at,item.id) list
   from eps.candidate_media item where item.candidate_id=any(ids) and item.duplicate_of_media_id is null group by item.candidate_id)
 select jsonb_build_object(
   'data',coalesce((select jsonb_agg(jsonb_build_object('candidate_id',w.id,'media',coalesce(m.list,'[]'::jsonb)) order by w.o)
     from wanted w join found f on f.id=w.id left join media m on m.candidate_id=w.id),'[]'::jsonb),
   'missing',coalesce((select jsonb_agg(w.id order by w.o) from wanted w where not exists(select 1 from found f where f.id=w.id)),'[]'::jsonb))
 into result;
 return result;
end $$;

-- Owners, grants, time budget (the owner gets CREATE only for the ownership change).
grant create on schema eps,public to eps_cast_owner;
alter function eps.cast_batch_ids(jsonb) owner to eps_cast_owner;
alter function public.eps_get_candidates(jsonb) owner to eps_cast_owner;
alter function public.eps_get_candidates_media(jsonb) owner to eps_cast_owner;
revoke create on schema eps,public from eps_cast_owner;
revoke all on function eps.cast_batch_ids(jsonb) from public,anon,authenticated,service_role;
revoke all on function public.eps_get_candidates(jsonb) from public,anon,authenticated,service_role;
revoke all on function public.eps_get_candidates_media(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.eps_get_candidates(jsonb) to authenticated;
grant execute on function public.eps_get_candidates_media(jsonb) to authenticated;
alter function public.eps_get_candidates(jsonb) set statement_timeout='8s';
alter function public.eps_get_candidates_media(jsonb) set statement_timeout='8s';

-- Readback on this database's data: each batch profile row holds the single read's profile (the media lists are the
-- single read's own expression; tests/db/c17/batch-reads.sql compares both RPCs with the single reads as a reader).
do $m80_check$declare ids uuid[];bad integer;begin
 if exists(select 1 from pg_proc where oid in('public.eps_get_candidates(jsonb)'::regprocedure,'public.eps_get_candidates_media(jsonb)'::regprocedure,'eps.cast_batch_ids(jsonb)'::regprocedure)
   and pg_get_userbyid(proowner)<>'eps_cast_owner') then raise exception 'M80_OWNER';end if;
 if exists(select 1 from pg_proc where oid in('public.eps_get_candidates(jsonb)'::regprocedure,'public.eps_get_candidates_media(jsonb)'::regprocedure)
   and not exists(select 1 from unnest(proconfig) c where c='statement_timeout=8s')) then raise exception 'M80_BUDGET';end if;
 if has_schema_privilege('eps_cast_owner','eps','CREATE') or has_schema_privilege('eps_cast_owner','public','CREATE') then raise exception 'M80_SCHEMA_CREATE_LEFT';end if;
 if has_function_privilege('anon','public.eps_get_candidates(jsonb)','EXECUTE') or has_function_privilege('anon','public.eps_get_candidates_media(jsonb)','EXECUTE')
   or has_function_privilege('authenticated','eps.cast_batch_ids(jsonb)','EXECUTE') then raise exception 'M80_GRANTS';end if;
 -- Profiles with tapes first.
 select array_agg(id) into ids from (select c.id from eps.candidates c order by exists(select 1 from eps.candidate_media m where m.candidate_id=c.id) desc,c.id limit 100) s;
 if ids is null then return;end if;
 select count(*) into bad from unnest(ids) i cross join lateral eps.cast_library_dtos(array[i],null,'{}'::uuid[]) d
  where not (d.dto||jsonb_build_object('search_match',null)) @> eps.cast_candidate_dto(i);
 if bad>0 then raise exception 'M80_PROFILE_DIFFERS:%',bad;end if;
end$m80_check$;
