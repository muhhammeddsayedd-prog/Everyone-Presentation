-- m59: role cast filters read real ages, and filtered Library search is fast (MCP bug report 2026-12-06,
-- EPS-04, EPS-05, EPS-10; DATA-03 ages).
--
-- Ages (EPS-05). Supplied ages are stored as text: mostly archive bands ("Age 35-44, Age 45-54", "Teen 13-17",
-- "Age 65+", "Child"), self-tape answers ("14 years old", "34 years") and bare numbers. eps.cast_supplied_age_bounds
-- read only "13" or "30-40", so most adults had no age at all and an age filter hid them: on 2026-12-06 no person in
-- the live Library fitted "male, 35-50". It now reads the whole stated span (lowest to highest band), with the same
-- rule as the TypeScript mirror (packages/domain suppliedAgeBounds). Library search's age_or_range filter and role fit
-- both use it. Role fit also falls back to the stated playing-age options when no other age is known.
-- Raw facts are untouched; only derived fit values are refreshed (age_min/age_max in eps.candidate_fit_values).
--
-- Speed (EPS-04). eps_search_candidates with a role ran eps.role_candidate_fits once per Library person for the page
-- and again for hidden_count (two ~0.6 s passes on 6,856 people), so parallel connector searches passed the 8 s
-- statement timeout. The fitting set is now computed once per call from eps.candidate_fit_values, with a cheap
-- gender/age pre-check before the full rule, and reused for the page and the count. A role with no filters narrows
-- nothing and skips the work (EPS-10: callers are told it has no filters).
-- The response shape is unchanged (role_fit on rows, role_filter {hidden_count, show_all}), so every web release
-- still serving keeps working.
--
-- Exact-once: the replaced bodies are pinned by md5. Applies after m58 (history 102).
set local search_path='';set local lock_timeout='5s';set local statement_timeout='120s';

do $m59_target$begin
 if current_user<>'postgres'then raise exception'M59_TARGET_REQUIRED';end if;
 if to_regclass('eps.candidate_fit_values')is null then raise exception'M59_REQUIRES_M38';end if;
 if to_regprocedure('eps.role_age_span(jsonb)')is not null then raise exception'M59_ALREADY_APPLIED';end if;
 if(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.cast_supplied_age_bounds(text)'::regprocedure)<>'ea7a24442e2738f60f0b6fcec764293f'
 or(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.role_cast_fit(jsonb,jsonb)'::regprocedure)<>'d246e9882ca9dbe569f12de8db62d994'
 or(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='public.eps_search_candidates(jsonb)'::regprocedure)<>'0bbe044e692aff03cf29d3c9ef24a71b'
 then raise exception'M59_TARGET_CHANGED';end if;
end$m59_target$;

-- 1. Supplied age text -> stated span. Same signature, owner and grants; nothing indexes it.
create or replace function eps.cast_supplied_age_bounds(p_value text)returns integer[]language plpgsql immutable strict set search_path=''as $$
declare text_value text;part text;m text[];lo integer;hi integer;minimum integer;maximum integer;begin
 text_value:=lower(translate(btrim(p_value,E' \t\r\n'),'٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹','01234567890123456789'));
 foreach part in array regexp_split_to_array(text_value,'[,;/|]+')loop
  part:=btrim(part,E' \t\r\n');lo:=null;hi:=null;
  if part~'^(age\s*)?[0-9]{1,3}\s*\+$'then m:=regexp_match(part,'([0-9]{1,3})');lo:=m[1]::integer;hi:=110;
  elsif part~'[0-9]{1,3}\s*(-|–|—|to)\s*[0-9]{1,3}'then m:=regexp_match(part,'([0-9]{1,3})\s*(?:-|–|—|to)\s*([0-9]{1,3})');lo:=m[1]::integer;hi:=m[2]::integer;
  elsif part~'^(age\s*)?[0-9]{1,3}\s*(years?(\s*old)?|yrs?|y/?o)?$'then m:=regexp_match(part,'([0-9]{1,3})');lo:=m[1]::integer;hi:=lo;
  elsif part in('baby','babies','infant')then lo:=0;hi:=2;
  elsif part in('kid','kids','child','children')then lo:=3;hi:=12;
  elsif part~'^teens?$'then lo:=13;hi:=17;
  end if;
  if lo is not null and lo<=hi then minimum:=least(coalesce(minimum,lo),lo);maximum:=greatest(coalesce(maximum,hi),hi);end if;
 end loop;
 if minimum is null or maximum>130 then return null;end if;
 return array[minimum,maximum];
end$$;

-- 2. One age rule for the full fit and the quick pre-check.
create function eps.playing_age_span(p_key text)returns integer[]language sql immutable parallel safe set search_path=''as $$
 select case p_key when'baby'then array[0,2]when'kids'then array[3,12]when'child'then array[3,12]when'teen_13_17'then array[13,17]
  when'age_18_24'then array[18,24]when'age_25_34'then array[25,34]when'age_35_44'then array[35,44]when'age_45_54'then array[45,54]
  when'age_55_64'then array[55,64]when'age_65_plus'then array[65,110]end$$;
-- A person's current age span: date of birth, then a stated age, then a supplied age text (aged from when it was
-- recorded), then the stated playing-age options. null = unknown.
create function eps.role_age_span(p_values jsonb)returns numeric[]language plpgsql stable set search_path=''as $$
declare vals jsonb:=coalesce(p_values,'{}'::jsonb);years integer;lo numeric;hi numeric;begin
 if jsonb_typeof(vals->'dob')='string'then years:=extract(year from age(current_date,(vals->>'dob')::date))::integer;return array[years,years];
 elsif jsonb_typeof(vals->'age_years')='number'then lo:=floor((vals->>'age_years')::numeric)+eps.role_years_since(vals->'age_as_of');return array[lo,lo];
 elsif jsonb_typeof(vals->'age_min')='number'then years:=eps.role_years_since(vals->'age_range_as_of');return array[(vals->>'age_min')::numeric+years,(vals->>'age_max')::numeric+years];
 elsif jsonb_typeof(vals->'playing_age')='array'then
  select min(s[1]),max(s[2])into lo,hi from jsonb_array_elements_text(vals->'playing_age')k cross join lateral(select eps.playing_age_span(k)s)x where s is not null;
  if lo is not null then return array[lo,hi];end if;
 end if;
 return null;
end$$;
-- Never rejects a person the full rule would accept: it checks only gender, playing age and age, exactly as
-- role_cast_fit does (an unknown value never fits).
create function eps.role_fit_quick(p_values jsonb,p_filters jsonb)returns boolean language plpgsql stable set search_path=''as $$
declare span numeric[];lo numeric;hi numeric;begin
 if p_filters is null or p_filters='{}'::jsonb then return true;end if;
 if p_filters?'gender'and not coalesce(p_values->>'gender'=any(array(select jsonb_array_elements_text(p_filters->'gender'))),false)then return false;end if;
 if p_filters?'playing_age'and not coalesce((p_values->'playing_age')?|array(select jsonb_array_elements_text(p_filters->'playing_age')),false)then return false;end if;
 if p_filters?'age'then
  span:=eps.role_age_span(p_values);if span is null then return false;end if;
  lo:=case when jsonb_typeof(p_filters->'age'->'min')='number'then(p_filters->'age'->>'min')::numeric end;
  hi:=case when jsonb_typeof(p_filters->'age'->'max')='number'then(p_filters->'age'->>'max')::numeric end;
  if lo is not null and span[2]<lo or hi is not null and span[1]>hi then return false;end if;
 end if;
 return true;
end$$;

-- The helpers get exactly the grants of the m38 helper eps.role_years_since (the owner roles), never PUBLIC.
revoke all on function eps.playing_age_span(text),eps.role_age_span(jsonb),eps.role_fit_quick(jsonb,jsonb)from public,anon,authenticated,service_role;
do $m59_grants$declare grantee text;begin
 for grantee in select pg_get_userbyid(a.grantee)from pg_proc p cross join lateral aclexplode(p.proacl)a
   where p.oid='eps.role_years_since(jsonb)'::regprocedure and a.grantee<>0 and a.privilege_type='EXECUTE'loop
  execute format('grant execute on function eps.playing_age_span(text),eps.role_age_span(jsonb),eps.role_fit_quick(jsonb,jsonb)to %I',grantee);
 end loop;
end$m59_grants$;

-- 3. role_cast_fit: the same rule, with the age span from eps.role_age_span (adds the playing-age fallback).
create or replace function eps.role_cast_fit(p_values jsonb,p_filters jsonb)returns jsonb language plpgsql stable set search_path=''as $$
declare vals jsonb:=coalesce(p_values,'{}'::jsonb);k text;kind text;f jsonb;val jsonb;failed text[]:='{}';unknown text[]:='{}';lo numeric;hi numeric;cmin numeric;cmax numeric;span numeric[];begin
 for k,kind in select x->>'key',x->>'kind' from jsonb_array_elements(eps.role_filters_registry()->'fields') with ordinality r(x,n)
  where coalesce(p_filters,'{}'::jsonb)?(x->>'key') order by n loop
  f:=p_filters->k;
  if kind='flag' then
   val:=vals->k;
   if val is null then unknown:=unknown||k;elsif val<>'true'::jsonb then failed:=failed||k;end if;
  elsif kind='range' then
   lo:=case when jsonb_typeof(f->'min')='number' then (f->>'min')::numeric end;hi:=case when jsonb_typeof(f->'max')='number' then (f->>'max')::numeric end;
   cmin:=null;cmax:=null;
   if k='age' then span:=eps.role_age_span(vals);cmin:=span[1];cmax:=span[2];
   elsif jsonb_typeof(vals->k)='number' then cmin:=(vals->>k)::numeric;cmax:=cmin;
   end if;
   if cmin is null then unknown:=unknown||k;elsif lo is not null and cmax<lo or hi is not null and cmin>hi then failed:=failed||k;end if;
  else
   val:=vals->k;
   if val is null or val='[]'::jsonb then unknown:=unknown||k;
   elsif not exists(select 1 from jsonb_array_elements_text(case when jsonb_typeof(val)='array' then val else jsonb_build_array(val) end) cv
     cross join jsonb_array_elements_text(f) fv where cv=case when kind='value' then eps.role_value_norm(fv) else fv end)
   then failed:=failed||k;end if;
  end if;
 end loop;
 return jsonb_build_object('fits',cardinality(failed)=0 and cardinality(unknown)=0,'failed',to_jsonb(failed),'unknown',to_jsonb(unknown));
end$$;

-- 4. Library search: the fitting set once per call.
create or replace function public.eps_search_candidates(p_search jsonb default '{}'::jsonb)returns jsonb language plpgsql stable security definer set search_path=''as $$
declare key text; maximum integer; cursor_at timestamptz; cursor_id uuid; fingerprint text; ws uuid; result jsonb[]; base jsonb; role_filters jsonb; any_roles jsonb; show_all boolean; filtering boolean; narrowing boolean; any_narrows boolean:=false; fit_ids uuid[]; hidden bigint; extra jsonb:='{}'::jsonb; begin
 perform eps.require_capability('cast.read');perform eps.library_require_internal();
 perform eps.check_input(p_search,array['q','cursor','limit','include_unknown','review_status','workspace_id','age_or_range','stated_gender','height_measurements','language','accent','skill','city','previous_project_role','classification','facets','facet_include_unknown','role_id','fits_any_role','show_all']);
 if p_search?'facet_include_unknown' and jsonb_typeof(p_search->'facet_include_unknown')<>'boolean' then perform eps.fail('INVALID_REQUEST','Invalid facet filter.',400); end if;
 if p_search?'facets' then perform eps.appearance_filters(jsonb_build_object('facets',p_search->'facets')); end if;
 if octet_length(p_search::text)>10000 then perform eps.fail('INVALID_REQUEST','Search exceeds the request bound.',400); end if;
 foreach key in array array['q','cursor','workspace_id','age_or_range','stated_gender','height_measurements','language','accent','skill','city','previous_project_role','classification','role_id'] loop
  if p_search?key and (jsonb_typeof(p_search->key)<>'string' or length(p_search->>key)>case when key='cursor' then 4000 else 500 end) then perform eps.fail('INVALID_REQUEST','Invalid search text.',400); end if;
 end loop;
 if p_search?'include_unknown' and jsonb_typeof(p_search->'include_unknown')<>'boolean' or p_search?'review_status' and p_search->>'review_status' not in('reviewed','unreviewed') then perform eps.fail('INVALID_REQUEST','Invalid search filter.',400); end if;
 if p_search?'fits_any_role' and jsonb_typeof(p_search->'fits_any_role')<>'boolean' or p_search?'show_all' and jsonb_typeof(p_search->'show_all')<>'boolean' then perform eps.fail('INVALID_REQUEST','Invalid role filter.',400); end if;
 if p_search?'limit' and (jsonb_typeof(p_search->'limit')<>'number' or (p_search->>'limit')!~'^[1-9][0-9]{0,2}$') then perform eps.fail('INVALID_REQUEST','Invalid page size.',400); end if;
 maximum:=coalesce((p_search->>'limit')::integer,25); if maximum not between 1 and 100 then perform eps.fail('INVALID_REQUEST','Invalid page size.',400); end if;
 if p_search?'workspace_id' then ws:=eps.input_uuid(p_search->>'workspace_id');
  if not eps.cast_workspace_scope(ws,false) then perform eps.fail('RESOURCE_NOT_FOUND','Workspace not found.',404); end if;
 end if;
 base:=p_search-'role_id'-'fits_any_role'-'show_all'; show_all:=coalesce((p_search->>'show_all')::boolean,false);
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
  order by candidate.created_at desc,candidate.id desc limit maximum+1),
 active as (select eps.candidate_scans_active(array(select page.id from page)) ids)
 select array_agg(eps.cast_library_dto(page.id,eps.cast_search_match((select c.facts from eps.candidates c where c.id=page.id),base),ws,page.id=any(active.ids))
   ||case when p_search?'role_id' then jsonb_build_object('role_fit',eps.role_cast_fit((select f.vals from eps.candidate_fit_values f where f.candidate_id=page.id),role_filters)) else '{}'::jsonb end
   ||case when any_roles is not null then jsonb_build_object('fitting_role_ids',coalesce((select jsonb_agg(r->'id') from jsonb_array_elements(any_roles) r
      where r->'f'='{}'::jsonb or (eps.role_cast_fit((select f.vals from eps.candidate_fit_values f where f.candidate_id=page.id),r->'f')->>'fits')::boolean),'[]'::jsonb)) else '{}'::jsonb end
   order by page.created_at desc,page.id desc) into result from page cross join active;
 if filtering then
  if not show_all and cursor_id is null then
   if narrowing then
    select count(*) into hidden from eps.candidates candidate where candidate.archived_at is null and candidate.merged_into_candidate_id is null
     and candidate.id in(select eps.cast_library_matches(base)) and candidate.id not in(select unnest(fit_ids));
   else hidden:=0;
   end if;
  end if;
  extra:=jsonb_build_object('role_filter',jsonb_build_object('hidden_count',hidden,'show_all',show_all));
 end if;
 return jsonb_build_object('data',coalesce(to_jsonb(result[1:maximum]),'[]'::jsonb),'page',jsonb_build_object('next_cursor',case when cardinality(result)>maximum
  then eps.cast_cursor_encode((result[maximum]->>'created_at')::timestamptz,(result[maximum]->>'id')::uuid,fingerprint) end))||extra;
end $$;

-- 5. Refresh the derived age span of every person whose supplied age text now reads differently. Only
-- age_min/age_max change; raw facts and every other fit value stay as they are.
update eps.candidate_fit_values v set vals=(v.vals-'age_min'-'age_max')||jsonb_strip_nulls(jsonb_build_object('age_min',x.b[1],'age_max',x.b[2])),updated_at=clock_timestamp()
 from(select c.id,case when jsonb_typeof(c.facts->'age_or_range')='string'then eps.cast_supplied_age_bounds(c.facts->>'age_or_range')end b from eps.candidates c)x
 where x.id=v.candidate_id and((v.vals->'age_min')is distinct from to_jsonb(x.b[1])or(v.vals->'age_max')is distinct from to_jsonb(x.b[2]));

do $m59_check$declare fitting bigint;begin
 -- The parser reads every live format (and still reads the old ones).
 if eps.cast_supplied_age_bounds('13')<>array[13,13] or eps.cast_supplied_age_bounds('30-40')<>array[30,40]
 or eps.cast_supplied_age_bounds('14 years old')<>array[14,14] or eps.cast_supplied_age_bounds('34 years')<>array[34,34]
 or eps.cast_supplied_age_bounds('Age 35-44, Age 45-54')<>array[35,54] or eps.cast_supplied_age_bounds('Teen 13-17, Age 18-24')<>array[13,24]
 or eps.cast_supplied_age_bounds('Age 65+')<>array[65,110] or eps.cast_supplied_age_bounds('Child')<>array[3,12]
 or eps.cast_supplied_age_bounds('unknown') is not null then raise exception'M59_AGE_PARSE';end if;
 -- The quick check never disagrees with the full rule where the full rule says "fits".
 if exists(select 1 from eps.candidate_fit_values v,(values('{"age":{"min":35,"max":50},"gender":["male"]}'::jsonb),('{"age":{"min":13,"max":17}}'::jsonb),('{"gender":["female"]}'::jsonb),('{"playing_age":["age_35_44"]}'::jsonb))f(f)
   where(eps.role_cast_fit(v.vals,f.f)->>'fits')::boolean and not eps.role_fit_quick(v.vals,f.f))then raise exception'M59_QUICK_REJECTS_A_FIT';end if;
 -- New helpers follow the eps default grants: never PUBLIC, never the worker login.
 if exists(select 1 from pg_proc p where p.oid in('eps.playing_age_span(text)'::regprocedure,'eps.role_age_span(jsonb)'::regprocedure,'eps.role_fit_quick(jsonb,jsonb)'::regprocedure)
   and(p.proacl is null or exists(select 1 from aclexplode(p.proacl)a where a.grantee=0)))then raise exception'M59_HELPER_PUBLIC';end if;
 if exists(select 1 from pg_roles where rolname='eps_specs_runtime')and exists(select 1 from pg_proc p where p.oid in('eps.playing_age_span(text)'::regprocedure,'eps.role_age_span(jsonb)'::regprocedure,'eps.role_fit_quick(jsonb,jsonb)'::regprocedure)
   and has_function_privilege('eps_specs_runtime',p.oid,'EXECUTE'))then raise exception'M59_WORKER_ALLOWLIST_MISMATCH';end if;
 if not has_function_privilege('eps_cast_owner','eps.role_fit_quick(jsonb,jsonb)','EXECUTE')or not has_function_privilege('eps_cast_owner','eps.role_age_span(jsonb)','EXECUTE')
 then raise exception'M59_CAST_OWNER_EXECUTE';end if;
 -- The report's example: adults stored as "Age 35-44" now fit Father (male, 35-50).
 select count(*)into fitting from eps.candidate_fit_values v where(eps.role_cast_fit(v.vals,'{"age":{"min":35,"max":50},"gender":["male"]}')->>'fits')::boolean;
 if exists(select 1 from eps.candidates c where c.facts->>'age_or_range' like'Age 35-44%'and lower(c.facts->>'stated_gender')='male')and fitting=0 then raise exception'M59_FATHER_STILL_EMPTY';end if;
end$m59_check$;
