-- m67: Library search says how reliable each age is (Breadfast MCP test 2026-12-07, cycle 14 briefs).
-- Most library ages are archive bands ("Age 25-34", "Age 35-44, Age 45-54") or playing-age options, not real ages, and
-- search did not say which, so a casting person could not tell "34" from "somewhere between 25 and 54", nor spot a
-- possible minor inside a wide band. eps_search_candidates now:
--   * returns, per row and only when asked (age_reliability or exact_age_only), age_kind (exact | range | playing_age |
--     unknown), age_span [min,max] (null when unknown) and possible_minor (span minimum under 18, playing-age spans
--     included), all read from the same eps.role_age_span rule role fit uses;
--   * accepts exact_age_only: only people with a date of birth, a stated age, or a supplied age that is one number.
-- Rows are unchanged for callers that do not ask, so web releases already serving (strict row parsers) keep working.
-- Odd spans (a date of birth in the future, a band aged past 130, min above max) are never passed on as numbers: an
-- impossible span is reported as unknown and an oldest age above 130 is capped at 130, so one bad profile cannot make
-- a search page invalid.
-- Speed: the reliability is computed for the returned page only; the exact filter first narrows
-- eps.candidate_fit_values with plain jsonb tests (eps.search_age_exact), then checks only those rows' span.
-- Additive: two helpers; the search body is replaced in place (pinned by md5); owner and grants kept and re-checked.
-- Applies after m62 (history 106).
set local search_path='';set local lock_timeout='5s';set local statement_timeout='120s';

do $m67_target$begin
 if current_user<>'postgres'then raise exception'M67_TARGET_REQUIRED';end if;
 if to_regprocedure('eps.role_age_span(jsonb)')is null then raise exception'M67_REQUIRES_M59';end if;
 if to_regprocedure('eps.search_age_reliability(jsonb)')is not null then raise exception'M67_ALREADY_APPLIED';end if;
 if(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='public.eps_search_candidates(jsonb)'::regprocedure)<>'d94956fa0386be22529a5688889b54c2'
 then raise exception'M67_TARGET_CHANGED';end if;
end$m67_target$;

-- 1. Helpers. -- "Exact" = date of birth, a stated age, or a supplied age text that is a single number (the order
-- eps.role_age_span reads them in). The search filter also requires a valid span, so it and the reported kind agree.
create function eps.search_age_exact(p_values jsonb)returns boolean language sql immutable parallel safe set search_path=''as $$
 select coalesce(jsonb_typeof(p_values->'dob')='string' or jsonb_typeof(p_values->'age_years')='number'
  or jsonb_typeof(p_values->'age_min')='number' and p_values->'age_min'=p_values->'age_max',false)$$;
create function eps.search_age_reliability(p_values jsonb)returns jsonb language plpgsql stable cost 1000 set search_path=''as $$
declare vals jsonb:=coalesce(p_values,'{}'::jsonb);span numeric[];lo numeric;hi numeric;kind text;begin
 span:=eps.role_age_span(vals);
 lo:=floor(span[1]);hi:=least(floor(coalesce(span[2],span[1])),130);
 -- A future date of birth (negative age), a youngest age above 130 or a youngest above the oldest is not an age.
 kind:=case when lo is null or lo<0 or lo>130 or hi<lo then'unknown'
  when eps.search_age_exact(vals)then'exact'
  when jsonb_typeof(vals->'age_min')='number'then'range'
  else'playing_age'end;
 return jsonb_build_object('age_kind',kind,
  'age_span',case when kind='unknown'then'null'::jsonb else jsonb_build_array(lo::integer,hi::integer)end,
  'possible_minor',kind<>'unknown'and lo<18);
end$$;
-- Exactly the grants of eps.role_age_span (the owner roles), never PUBLIC.
revoke all on function eps.search_age_exact(jsonb),eps.search_age_reliability(jsonb)from public,anon,authenticated,service_role;
do $m67_grants$declare grantee text;begin
 for grantee in select pg_get_userbyid(a.grantee)from pg_proc p cross join lateral aclexplode(p.proacl)a
   where p.oid='eps.role_age_span(jsonb)'::regprocedure and a.grantee<>0 and a.privilege_type='EXECUTE'loop
  execute format('grant execute on function eps.search_age_exact(jsonb),eps.search_age_reliability(jsonb)to %I',grantee);
 end loop;
end$m67_grants$;

-- 2. Library search (m59 body plus: exact_age_only / age_reliability inputs, the exact filter on the page and on
-- hidden_count, and the three age keys on rows when asked).
create or replace function public.eps_search_candidates(p_search jsonb default '{}'::jsonb)returns jsonb language plpgsql stable security definer set search_path=''as $$
declare key text; maximum integer; cursor_at timestamptz; cursor_id uuid; fingerprint text; ws uuid; result jsonb[]; base jsonb; role_filters jsonb; any_roles jsonb; show_all boolean; filtering boolean; narrowing boolean; any_narrows boolean:=false; fit_ids uuid[]; hidden bigint; extra jsonb:='{}'::jsonb; exact_only boolean; with_age boolean; begin
 perform eps.require_capability('cast.read');perform eps.library_require_internal();
 perform eps.check_input(p_search,array['q','cursor','limit','include_unknown','review_status','workspace_id','age_or_range','stated_gender','height_measurements','language','accent','skill','city','previous_project_role','classification','facets','facet_include_unknown','role_id','fits_any_role','show_all','exact_age_only','age_reliability']);
 if p_search?'facet_include_unknown' and jsonb_typeof(p_search->'facet_include_unknown')<>'boolean' then perform eps.fail('INVALID_REQUEST','Invalid facet filter.',400); end if;
 if p_search?'facets' then perform eps.appearance_filters(jsonb_build_object('facets',p_search->'facets')); end if;
 if octet_length(p_search::text)>10000 then perform eps.fail('INVALID_REQUEST','Search exceeds the request bound.',400); end if;
 foreach key in array array['q','cursor','workspace_id','age_or_range','stated_gender','height_measurements','language','accent','skill','city','previous_project_role','classification','role_id'] loop
  if p_search?key and (jsonb_typeof(p_search->key)<>'string' or length(p_search->>key)>case when key='cursor' then 4000 else 500 end) then perform eps.fail('INVALID_REQUEST','Invalid search text.',400); end if;
 end loop;
 if p_search?'include_unknown' and jsonb_typeof(p_search->'include_unknown')<>'boolean' or p_search?'review_status' and p_search->>'review_status' not in('reviewed','unreviewed') then perform eps.fail('INVALID_REQUEST','Invalid search filter.',400); end if;
 if p_search?'fits_any_role' and jsonb_typeof(p_search->'fits_any_role')<>'boolean' or p_search?'show_all' and jsonb_typeof(p_search->'show_all')<>'boolean' then perform eps.fail('INVALID_REQUEST','Invalid role filter.',400); end if;
 if p_search?'exact_age_only' and jsonb_typeof(p_search->'exact_age_only')<>'boolean' or p_search?'age_reliability' and jsonb_typeof(p_search->'age_reliability')<>'boolean' then perform eps.fail('INVALID_REQUEST','Invalid age filter.',400); end if;
 exact_only:=coalesce((p_search->>'exact_age_only')::boolean,false); with_age:=exact_only or coalesce((p_search->>'age_reliability')::boolean,false);
 if p_search?'limit' and (jsonb_typeof(p_search->'limit')<>'number' or (p_search->>'limit')!~'^[1-9][0-9]{0,2}$') then perform eps.fail('INVALID_REQUEST','Invalid page size.',400); end if;
 maximum:=coalesce((p_search->>'limit')::integer,25); if maximum not between 1 and 100 then perform eps.fail('INVALID_REQUEST','Invalid page size.',400); end if;
 if p_search?'workspace_id' then ws:=eps.input_uuid(p_search->>'workspace_id');
  if not eps.cast_workspace_scope(ws,false) then perform eps.fail('RESOURCE_NOT_FOUND','Workspace not found.',404); end if;
 end if;
 base:=p_search-'role_id'-'fits_any_role'-'show_all'-'exact_age_only'-'age_reliability'; show_all:=coalesce((p_search->>'show_all')::boolean,false);
 filtering:=p_search?'role_id' or coalesce((p_search->>'fits_any_role')::boolean,false);
 if filtering and ws is null then perform eps.fail('INVALID_REQUEST','Role filters need workspace_id.',400); end if;
 if p_search?'role_id' then
  select r.cast_filters into role_filters from eps.roles r where r.id=eps.input_uuid(p_search->>'role_id') and r.workspace_id=ws and r.archived_at is null;
  if not found then perform eps.fail('RESOURCE_NOT_FOUND','Active role not found in this project.',404); end if;
 end if;
 if coalesce((p_search->>'fits_any_role')::boolean,false) then
  select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'f',r.cast_filters) order by r.sort_order,r.id),'[]'::jsonb) into any_roles from eps.roles r where r.workspace_id=ws and r.archived_at is null;
  -- "Fits an open role" narrows only when every open role has filters (a role without filters fits everyone).
  any_narrows:=exists(select 1 from jsonb_array_elements(any_roles) r where r->'f'<>'{}'::jsonb) and not exists(select 1 from jsonb_array_elements(any_roles) r where r->'f'='{}'::jsonb);
 end if;
 narrowing:=filtering and(coalesce(role_filters,'{}'::jsonb)<>'{}'::jsonb or any_narrows);
 if narrowing and not show_all then
  select coalesce(array_agg(v.candidate_id),'{}') into fit_ids from eps.candidate_fit_values v
   where eps.role_fit_quick(v.vals,role_filters)
    and(coalesce(role_filters,'{}'::jsonb)='{}'::jsonb or(eps.role_cast_fit(v.vals,role_filters)->>'fits')::boolean)
    and(not any_narrows or exists(select 1 from jsonb_array_elements(any_roles) r where eps.role_fit_quick(v.vals,r->'f') and(eps.role_cast_fit(v.vals,r->'f')->>'fits')::boolean));
 end if;
 fingerprint:=encode(sha256(convert_to((p_search-'cursor'-'limit')::text,'UTF8')),'hex');
 if p_search?'cursor' and p_search->>'cursor'<>'' then select decoded.created_at,decoded.last_id into cursor_at,cursor_id from eps.cast_cursor_decode(p_search->>'cursor',fingerprint) decoded; end if;
 -- The page is chosen first; the match details are computed only for the rows returned (they were computed for every
 -- Library row before the sort).
 with page as (
  select candidate.id,candidate.created_at from eps.candidates candidate
  where candidate.archived_at is null and candidate.merged_into_candidate_id is null
   and (cursor_id is null or (candidate.created_at,candidate.id)<(cursor_at,cursor_id))
   and candidate.id in(select eps.cast_library_matches(base))
   and (not narrowing or show_all or candidate.id in(select unnest(fit_ids)))
   and (not exact_only or candidate.id in(select v.candidate_id from eps.candidate_fit_values v where eps.search_age_exact(v.vals) and eps.search_age_reliability(v.vals)->>'age_kind'='exact'))
  order by candidate.created_at desc,candidate.id desc limit maximum+1),
 active as (select eps.candidate_scans_active(array(select page.id from page)) ids)
 select array_agg(eps.cast_library_dto(page.id,eps.cast_search_match((select c.facts from eps.candidates c where c.id=page.id),base),ws,page.id=any(active.ids))
   ||case when p_search?'role_id' then jsonb_build_object('role_fit',eps.role_cast_fit((select f.vals from eps.candidate_fit_values f where f.candidate_id=page.id),role_filters)) else '{}'::jsonb end
   ||case when any_roles is not null then jsonb_build_object('fitting_role_ids',coalesce((select jsonb_agg(r->'id') from jsonb_array_elements(any_roles) r
      where r->'f'='{}'::jsonb or (eps.role_cast_fit((select f.vals from eps.candidate_fit_values f where f.candidate_id=page.id),r->'f')->>'fits')::boolean),'[]'::jsonb)) else '{}'::jsonb end
   ||case when with_age then eps.search_age_reliability((select f.vals from eps.candidate_fit_values f where f.candidate_id=page.id)) else '{}'::jsonb end
   order by page.created_at desc,page.id desc) into result from page cross join active;
 if filtering then
  if not show_all and cursor_id is null then
   if narrowing then
    select count(*) into hidden from eps.candidates candidate where candidate.archived_at is null and candidate.merged_into_candidate_id is null
     and candidate.id in(select eps.cast_library_matches(base)) and candidate.id not in(select unnest(fit_ids))
     and (not exact_only or candidate.id in(select v.candidate_id from eps.candidate_fit_values v where eps.search_age_exact(v.vals) and eps.search_age_reliability(v.vals)->>'age_kind'='exact'));
   else hidden:=0;
   end if;
  end if;
  extra:=jsonb_build_object('role_filter',jsonb_build_object('hidden_count',hidden,'show_all',show_all));
 end if;
 return jsonb_build_object('data',coalesce(to_jsonb(result[1:maximum]),'[]'::jsonb),'page',jsonb_build_object('next_cursor',case when cardinality(result)>maximum
  then eps.cast_cursor_encode((result[maximum]->>'created_at')::timestamptz,(result[maximum]->>'id')::uuid,fingerprint) end))||extra;
end $$;

do $m67_check$declare acl_before text:='{eps_cast_owner=X/eps_cast_owner,authenticated=X/eps_cast_owner}';begin
 if(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='public.eps_search_candidates(jsonb)'::regprocedure)<>'50b14e89322d49510b2a817efa9afb58'then raise exception'M67_BODY';end if;
 if(select pg_get_userbyid(proowner)from pg_proc where oid='public.eps_search_candidates(jsonb)'::regprocedure)<>'eps_cast_owner'
 or(select proacl::text from pg_proc where oid='public.eps_search_candidates(jsonb)'::regprocedure)<>acl_before
 or not(select prosecdef from pg_proc where oid='public.eps_search_candidates(jsonb)'::regprocedure)then raise exception'M67_SEARCH_OWNER_OR_ACL';end if;
 if exists(select 1 from pg_proc p where p.oid in('eps.search_age_exact(jsonb)'::regprocedure,'eps.search_age_reliability(jsonb)'::regprocedure)
   and(p.proacl is null or exists(select 1 from aclexplode(p.proacl)a where a.grantee=0)))then raise exception'M67_HELPER_PUBLIC';end if;
 if exists(select 1 from pg_roles where rolname='eps_specs_runtime')and exists(select 1 from pg_proc p where p.oid in('eps.search_age_exact(jsonb)'::regprocedure,'eps.search_age_reliability(jsonb)'::regprocedure)
   and has_function_privilege('eps_specs_runtime',p.oid,'EXECUTE'))then raise exception'M67_WORKER_ALLOWLIST_MISMATCH';end if;
 if not has_function_privilege('eps_cast_owner','eps.search_age_reliability(jsonb)','EXECUTE')or not has_function_privilege('eps_cast_owner','eps.search_age_exact(jsonb)','EXECUTE')
 then raise exception'M67_CAST_OWNER_EXECUTE';end if;
 -- The four kinds, on synthetic values.
 if eps.search_age_reliability('{"age_years":34}')->>'age_kind'<>'exact'
 or eps.search_age_reliability('{"age_min":34,"age_max":34}')->>'age_kind'<>'exact'
 or eps.search_age_reliability('{"age_min":25,"age_max":34}')<>'{"age_kind":"range","age_span":[25,34],"possible_minor":false}'::jsonb
 or eps.search_age_reliability('{"age_min":13,"age_max":24}')->>'possible_minor'<>'true'
 or eps.search_age_reliability('{"playing_age":["teen_13_17","age_18_24"]}')<>'{"age_kind":"playing_age","age_span":[13,24],"possible_minor":true}'::jsonb
 or eps.search_age_reliability('{}')<>'{"age_kind":"unknown","age_span":null,"possible_minor":false}'::jsonb
 or eps.search_age_reliability(null)->>'age_kind'<>'unknown'
 -- Odd spans: future date of birth, negative or too-old stated ages, min above max -> unknown; past 130 -> capped.
 or eps.search_age_reliability(jsonb_build_object('dob',to_char(current_date+400,'YYYY-MM-DD')))<>'{"age_kind":"unknown","age_span":null,"possible_minor":false}'::jsonb
 or eps.search_age_reliability('{"age_years":-3}')->>'age_kind'<>'unknown'
 or eps.search_age_reliability('{"age_years":200}')->>'age_kind'<>'unknown'
 or eps.search_age_reliability('{"age_min":40,"age_max":30}')->>'age_kind'<>'unknown'
 or eps.search_age_reliability('{"age_min":100,"age_max":140}')<>'{"age_kind":"range","age_span":[100,130],"possible_minor":false}'::jsonb
 then raise exception'M67_AGE_KINDS';end if;
 -- Every live row gets a span the search contract accepts (0-130, youngest <= oldest) or none.
 if exists(select 1 from eps.candidate_fit_values v cross join lateral(select eps.search_age_reliability(v.vals)r)x
   where x.r->>'age_kind'<>'unknown'and not((x.r->'age_span'->>0)::integer between 0 and 130 and(x.r->'age_span'->>1)::integer between 0 and 130
    and(x.r->'age_span'->>0)::integer<=(x.r->'age_span'->>1)::integer)
   or x.r->>'age_kind'='unknown'and x.r->'age_span'<>'null'::jsonb)
 then raise exception'M67_SPAN_OUT_OF_RANGE';end if;
end$m67_check$;
