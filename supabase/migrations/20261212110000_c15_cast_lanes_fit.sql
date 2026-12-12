-- Cycle 15 (MCP speed, WP3 rest + WP4). After 20261212100000_c15_search_speed. Three additive changes:
--
--  1. public.eps_cast_slots_bulk(p_input): up to 30 slot groups in one call. Each group is exactly one call of the
--     existing public.eps_cast_slot_bulk (same rules, same idempotency key per slot, same result), run in its own
--     subtransaction: a refused group changes nothing of its own and is reported with its error; the other groups go
--     ahead. With stop_on_error (default) the first refusal other than ROLE_REQUIREMENTS_NOT_MET stops the later
--     groups (reported 'skipped'), which is what a caller sending the slots one by one did. Security invoker: the
--     caller needs EXECUTE on eps_cast_slot_bulk and its capability, as for a single slot. Claude's cast_people now
--     writes all slides in one round trip (before: one per slide, each waiting on the workspace lock).
--  2. public.eps_search_candidates: the role-fit scan first tests gender and playing age as plain conditions (worked
--     out once per call) before the per-person rules. eps.role_fit_quick refuses exactly those rows, so the fitting set
--     is identical; on 7 000 people a gendered role scan went 517 → 140 ms. Patched in place from the live body (pinned
--     by md5), owner and grants kept. The full rule then runs through eps.role_fits over only the role's own fields (the
--     same rule; 2 333 women checked against a role: 340 → ~40 ms under the search owner).
--  3. eps.claim_job_outbox(integer): when the caller set eps.claim_lane='interactive' for its transaction, only work a
--     person waits on is offered (bulk candidate scans, appearance analysis and automatic frame runs are left to the
--     other loop). Without the setting the function behaves exactly as before, so the current worker is unaffected and
--     the worker's function set (and its role check) does not change. Patched in place, pinned by md5.
--  4. eps.cast_duplicate_exists (the "possible duplicate" flag on every Cast Library row): it compared
--     lower(facts->>'name') and lower(casting_id) against every person; row security keeps an index on lower(…) from
--     being used inside the search (lower is not leakproof), so each result row scanned the whole library (~7 ms × 25
--     rows per page). The search table now stores both lower-cased values (dup_name, dup_casting_id, kept by the
--     existing cast_search_text trigger, indexed) and the check reads them; same rule, same answer.
-- A second run is refused.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $c15c_target$begin
 if current_user<>'postgres'then raise exception'C15C_TARGET_REQUIRED';end if;
 if to_regprocedure('eps.cast_facts_text(jsonb)')is null then raise exception'C15C_REQUIRES_C15_SEARCH_SPEED';end if;
 if to_regprocedure('public.eps_cast_slots_bulk(jsonb)')is not null then raise exception'C15C_ALREADY_APPLIED';end if;
 if(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='public.eps_cast_slot_bulk(jsonb,text)'::regprocedure)<>'9bd9f643510f1a7f0ab9669a38c4363c'
  or(select pg_get_userbyid(proowner)from pg_proc where oid='public.eps_cast_slot_bulk(jsonb,text)'::regprocedure)<>'eps_casting_owner'then raise exception'C15C_CAST_SLOT_CHANGED';end if;
 if(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='public.eps_search_candidates(jsonb)'::regprocedure)<>'db0454da9178c4b019c8e24d376097b5'then raise exception'C15C_SEARCH_CHANGED';end if;
 if(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.claim_job_outbox(integer)'::regprocedure)<>'9dd9bdd05cf2b217120e1798126da745'then raise exception'C15C_CLAIM_CHANGED';end if;
 if(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.cast_duplicate_exists(uuid,text,text)'::regprocedure)<>'f4577b4b0323311df30d933253ed150d'
  or(select pg_get_userbyid(proowner)from pg_proc where oid='eps.cast_duplicate_exists(uuid,text,text)'::regprocedure)<>'eps_appearance_owner'then raise exception'C15C_DUPLICATE_CHANGED';end if;
 if(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.cast_search_text_trigger()'::regprocedure)<>'018450bdec0583b47b4092372ad54a99'then raise exception'C15C_TEXT_TRIGGER_CHANGED';end if;
 if exists(select 1 from eps.candidates c where not exists(select 1 from eps.candidate_search_projection p where p.candidate_id=c.id))then raise exception'C15C_PROJECTION_MISSING';end if;
end$c15c_target$;

create temp table c15c_acl as select oid,proowner,proacl::text acl,prosecdef from pg_proc
 where oid in('public.eps_search_candidates(jsonb)'::regprocedure,'eps.claim_job_outbox(integer)'::regprocedure,
  'eps.cast_duplicate_exists(uuid,text,text)'::regprocedure,'eps.cast_search_text_trigger()'::regprocedure);

-- 1. Many slots in one call.
create function public.eps_cast_slots_bulk(p_input jsonb)returns jsonb language plpgsql security invoker set search_path=''as $$
declare ws jsonb;stop boolean:=true;g jsonb;i integer:=0;halted boolean:=false;res jsonb;outcomes jsonb:='[]';
 e_code text;e_msg text;e_detail text;e_hint text;begin
 if p_input is null or jsonb_typeof(p_input)<>'object'or octet_length(p_input::text)>4194304 then
  raise exception using errcode='P0001',message='VALIDATION_FAILED',detail='{"message":"Send one JSON object of at most 4 MB.","status":400}';end if;
 if exists(select 1 from jsonb_object_keys(p_input)k where k<>all(array['workspace_id','groups','stop_on_error']))then
  raise exception using errcode='P0001',message='VALIDATION_FAILED',detail='{"message":"Use only: workspace_id, groups, stop_on_error.","status":400}';end if;
 ws:=p_input->'workspace_id';
 if jsonb_typeof(ws)is distinct from'string'then raise exception using errcode='P0001',message='VALIDATION_FAILED',detail='{"message":"workspace_id is required.","status":400}';end if;
 if p_input?'stop_on_error'then
  if jsonb_typeof(p_input->'stop_on_error')<>'boolean'then raise exception using errcode='P0001',message='VALIDATION_FAILED',detail='{"message":"stop_on_error must be true or false.","status":400}';end if;
  stop:=(p_input->>'stop_on_error')::boolean;
 end if;
 if jsonb_typeof(p_input->'groups')is distinct from'array'or jsonb_array_length(p_input->'groups')not between 1 and 30 then
  raise exception using errcode='P0001',message='VALIDATION_FAILED',detail='{"message":"groups must list 1 to 30 slots.","status":400}';end if;
 for g in select x from jsonb_array_elements(p_input->'groups')x loop
  if jsonb_typeof(g)<>'object'or exists(select 1 from jsonb_object_keys(g)k where k<>all(array['input','idempotency_key']))
   or jsonb_typeof(g->'input')is distinct from'object'or(g->'input')?'workspace_id'
   or g?'idempotency_key'and jsonb_typeof(g->'idempotency_key')not in('string','null')then
   raise exception using errcode='P0001',message='VALIDATION_FAILED',detail=jsonb_build_object('message',format('groups[%s]: send {input, idempotency_key}; the workspace comes from workspace_id.',i),'status',400)::text;
  end if;
  i:=i+1;
 end loop;
 i:=0;
 for g in select x from jsonb_array_elements(p_input->'groups')x loop
  if halted then outcomes:=outcomes||jsonb_build_array(jsonb_build_object('index',i,'status','skipped'));i:=i+1;continue;end if;
  begin
   res:=public.eps_cast_slot_bulk(jsonb_build_object('workspace_id',ws)||(g->'input'),g->>'idempotency_key');
   outcomes:=outcomes||jsonb_build_array(jsonb_build_object('index',i,'status','ok','result',res));
  exception when others then
   get stacked diagnostics e_code=returned_sqlstate,e_msg=message_text,e_detail=pg_exception_detail,e_hint=pg_exception_hint;
   outcomes:=outcomes||jsonb_build_array(jsonb_build_object('index',i,'status','error','error',jsonb_build_object('code',e_code,'message',e_msg,'details',e_detail,'hint',e_hint)));
   if stop and not(e_code='P0001'and e_msg='ROLE_REQUIREMENTS_NOT_MET')then halted:=true;end if;
  end;
  i:=i+1;
 end loop;
 return jsonb_build_object('workspace_id',ws,'groups',outcomes);
end$$;

-- 2. Role-fit scan: gender and playing age first, then the full rule over only the role's own fields.
-- eps.role_fits(values, filters, fields) is eps.role_cast_fit(values, filters)->'fits' with the registry fields that the
-- filters name worked out once per search (fields = [[key, kind], …] in registry order), stopping at the first field
-- that fails or is unknown. Same rule, field by field (checked against role_cast_fit for every person in the test).
create function eps.role_fits(p_values jsonb,p_filters jsonb,p_fields jsonb)returns boolean language plpgsql stable set search_path=''as $$
declare vals jsonb:=coalesce(p_values,'{}'::jsonb);fld jsonb;k text;kind text;f jsonb;val jsonb;lo numeric;hi numeric;cmin numeric;cmax numeric;span numeric[];begin
 for fld in select x from jsonb_array_elements(p_fields)x loop
  k:=fld->>0;kind:=fld->>1;f:=p_filters->k;
  if kind='flag' then
   val:=vals->k;
   if val is null or val<>'true'::jsonb then return false;end if;
  elsif kind='range' then
   lo:=case when jsonb_typeof(f->'min')='number' then (f->>'min')::numeric end;hi:=case when jsonb_typeof(f->'max')='number' then (f->>'max')::numeric end;
   cmin:=null;cmax:=null;
   if k='age' then span:=eps.role_age_span(vals);cmin:=span[1];cmax:=span[2];
   elsif jsonb_typeof(vals->k)='number' then cmin:=(vals->>k)::numeric;cmax:=cmin;
   end if;
   if cmin is null or lo is not null and cmax<lo or hi is not null and cmin>hi then return false;end if;
  else
   val:=vals->k;
   if val is null or val='[]'::jsonb then return false;end if;
   if not exists(select 1 from jsonb_array_elements_text(case when jsonb_typeof(val)='array' then val else jsonb_build_array(val) end) cv
     cross join jsonb_array_elements_text(f) fv where cv=case when kind='value' then eps.role_value_norm(fv) else fv end)
   then return false;end if;
  end if;
 end loop;
 return true;
end$$;
revoke all on function eps.role_fits(jsonb,jsonb,jsonb)from public,anon,authenticated,service_role;
do $c15c_fits_grants$declare grantee text;begin
 for grantee in select pg_get_userbyid(a.grantee)from pg_proc p cross join lateral aclexplode(p.proacl)a
   where p.oid='eps.role_cast_fit(jsonb,jsonb)'::regprocedure and a.grantee<>0 and a.privilege_type='EXECUTE'and pg_get_userbyid(a.grantee)<>'postgres'loop
  execute format('grant execute on function eps.role_fits(jsonb,jsonb,jsonb)to %I',grantee);
 end loop;
end$c15c_fits_grants$;

do $c15c_search$declare def text;n integer;begin
 def:=pg_get_functiondef('public.eps_search_candidates(jsonb)'::regprocedure);
 if(length(def)-length(replace(def,'fit_ids uuid[];','')))/length('fit_ids uuid[];')<>1
  or(length(def)-length(replace(def,'where eps.role_fit_quick(v.vals,role_filters)','')))/length('where eps.role_fit_quick(v.vals,role_filters)')<>1
  or(length(def)-length(replace(def,'if narrowing and not show_all then','')))/length('if narrowing and not show_all then')<>1
  or(length(def)-length(replace(def,'or(eps.role_cast_fit(v.vals,role_filters)->>''fits'')::boolean)','')))/length('or(eps.role_cast_fit(v.vals,role_filters)->>''fits'')::boolean)')<>1
  then raise exception'C15C_SEARCH_SHAPE';end if;
 def:=replace(def,'fit_ids uuid[];','fit_ids uuid[]; fit_genders text[]; fit_pages text[]; fit_fields jsonb; fit_quick boolean;');
 def:=replace(def,'if narrowing and not show_all then','if narrowing and not show_all then
  -- c15: gender and playing age as plain conditions first (eps.role_fit_quick refuses the same rows).
  if jsonb_typeof(role_filters->''gender'')=''array'' then fit_genders:=array(select jsonb_array_elements_text(role_filters->''gender''));end if;
  if jsonb_typeof(role_filters->''playing_age'')=''array'' then fit_pages:=array(select jsonb_array_elements_text(role_filters->''playing_age''));end if;
  fit_fields:=(select coalesce(jsonb_agg(jsonb_build_array(x->>''key'',x->>''kind'') order by n),''[]''::jsonb)
   from jsonb_array_elements(eps.role_filters_registry()->''fields'') with ordinality r(x,n) where coalesce(role_filters,''{}''::jsonb)?(x->>''key''));
  -- role_fit_quick tests gender, playing age and age; without an age filter the plain conditions above are that test.
  fit_quick:=role_filters?''age'' or role_filters?''gender'' and jsonb_typeof(role_filters->''gender'')<>''array''
   or role_filters?''playing_age'' and jsonb_typeof(role_filters->''playing_age'')<>''array'';');
 def:=replace(def,'or(eps.role_cast_fit(v.vals,role_filters)->>''fits'')::boolean)','or eps.role_fits(v.vals,role_filters,fit_fields))');
 def:=replace(def,'where eps.role_fit_quick(v.vals,role_filters)','where (fit_genders is null or coalesce(v.vals->>''gender''=any(fit_genders),false))
    and (fit_pages is null or coalesce((v.vals->''playing_age'')?|fit_pages,false))
    and (fit_quick is false or eps.role_fit_quick(v.vals,role_filters))');
 execute def;
end$c15c_search$;

-- 3. Claim lane.
do $c15c_claim$declare def text;begin
 def:=pg_get_functiondef('eps.claim_job_outbox(integer)'::regprocedure);
 if(length(def)-length(replace(def,'changed integer; begin','')))/length('changed integer; begin')<>1
  or(length(def)-length(replace(def,'where o.status=''pending'' and o.available_at<=clock_timestamp() or o.status=''leased'' and o.lease_expires_at<=clock_timestamp()','')))
   /length('where o.status=''pending'' and o.available_at<=clock_timestamp() or o.status=''leased'' and o.lease_expires_at<=clock_timestamp()')<>1
  then raise exception'C15C_CLAIM_SHAPE';end if;
 def:=replace(def,'changed integer; begin','changed integer;
  -- c15: a loop that set eps.claim_lane=''interactive'' for its transaction takes only work a person waits on.
  interactive_only boolean:=coalesce(current_setting(''eps.claim_lane'',true),'''')=''interactive''; begin');
 def:=replace(def,'where o.status=''pending'' and o.available_at<=clock_timestamp() or o.status=''leased'' and o.lease_expires_at<=clock_timestamp()',
  'where (o.status=''pending'' and o.available_at<=clock_timestamp() or o.status=''leased'' and o.lease_expires_at<=clock_timestamp())
        and (not interactive_only or not(j.kind in(''candidate_scan'',''candidate_appearance'')
             or j.kind=''frame_extract'' and j.input#>>''{configuration,implementation_version}''=''frame-auto.v1''))');
 execute def;
end$c15c_claim$;

-- 4. Possible-duplicate check from stored lower-cased values.
alter table eps.candidate_search_projection add column dup_name text,add column dup_casting_id text;
create or replace function eps.cast_search_text_trigger() returns trigger language plpgsql security definer set search_path='' as $$begin
 select eps.cast_facts_text(c.facts),lower(c.facts->>'name'),lower(c.casting_id) into new.search_text,new.dup_name,new.dup_casting_id
  from eps.candidates c where c.id=new.candidate_id;
 return new;
end$$;
alter table eps.candidate_search_projection disable trigger name_search_keys;
alter table eps.candidate_search_projection disable trigger role_fit_values;
update eps.candidate_search_projection p set dup_name=lower(c.facts->>'name'),dup_casting_id=lower(c.casting_id) from eps.candidates c where c.id=p.candidate_id;
alter table eps.candidate_search_projection enable trigger role_fit_values;
alter table eps.candidate_search_projection enable trigger name_search_keys;
create index candidate_search_projection_dup_name_idx on eps.candidate_search_projection(dup_name) where dup_name is not null;
create index candidate_search_projection_dup_casting_idx on eps.candidate_search_projection(dup_casting_id) where dup_casting_id is not null;
create or replace function eps.cast_duplicate_exists(p_id uuid,p_name text,p_source_casting_id text)returns boolean language sql stable security definer set search_path=''as $$
 select exists(select 1 from eps.candidate_search_projection p join eps.candidates other on other.id=p.candidate_id
   where p.dup_name=nullif(lower(p_name),'')and p.candidate_id<>p_id and other.archived_at is null and other.merged_into_candidate_id is null)
  or exists(select 1 from eps.candidate_search_projection p join eps.candidates other on other.id=p.candidate_id
   where p.dup_casting_id=lower(p_source_casting_id)and p.candidate_id<>p_id and other.archived_at is null and other.merged_into_candidate_id is null)
$$;

-- Ownership and grants: the new function like the other public casting functions (EXECUTE for authenticated only).
grant create on schema public to eps_casting_owner;
alter function public.eps_cast_slots_bulk(jsonb) owner to eps_casting_owner;
revoke create on schema public from eps_casting_owner;
revoke all on function public.eps_cast_slots_bulk(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.eps_cast_slots_bulk(jsonb) to authenticated;

do $c15c_check$begin
 if(select count(*)from pg_proc p join pg_temp.c15c_acl a on a.oid=p.oid and a.proowner=p.proowner and a.acl=p.proacl::text and a.prosecdef=p.prosecdef)<>4
  then raise exception'C15C_ACL_CHANGED';end if;
 if(select proacl::text from pg_proc where oid='public.eps_cast_slots_bulk(jsonb)'::regprocedure)<>'{eps_casting_owner=X/eps_casting_owner,authenticated=X/eps_casting_owner}'
  or(select prosecdef from pg_proc where oid='public.eps_cast_slots_bulk(jsonb)'::regprocedure)then raise exception'C15C_SLOTS_ACL';end if;
 if(select position('fit_genders is null' in prosrc)from pg_proc where oid='public.eps_search_candidates(jsonb)'::regprocedure)=0
  or(select position('interactive_only' in prosrc)from pg_proc where oid='eps.claim_job_outbox(integer)'::regprocedure)=0 then raise exception'C15C_NOT_APPLIED';end if;
 if has_function_privilege('authenticated','eps.role_fits(jsonb,jsonb,jsonb)','execute')or has_function_privilege('eps_specs_runtime','eps.role_fits(jsonb,jsonb,jsonb)','execute')
  or not has_function_privilege('eps_cast_owner','eps.role_fits(jsonb,jsonb,jsonb)','execute')then raise exception'C15C_FITS_GRANTS';end if;
 if(select position('eps.role_fits(v.vals,role_filters,fit_fields)' in prosrc)from pg_proc where oid='public.eps_search_candidates(jsonb)'::regprocedure)=0 then raise exception'C15C_FITS_NOT_USED';end if;
 -- Stored values equal the live ones for everyone; the new check answers like the old rule for every active person.
 if exists(select 1 from eps.candidate_search_projection p join eps.candidates c on c.id=p.candidate_id
   where p.dup_name is distinct from lower(c.facts->>'name')or p.dup_casting_id is distinct from lower(c.casting_id))then raise exception'C15C_DUP_BACKFILL';end if;
 if exists(select 1 from(select c.id,c.facts->>'name' n,c.casting_id k from eps.candidates c where c.archived_at is null and c.merged_into_candidate_id is null
   order by c.created_at desc limit 500)x
   where eps.cast_duplicate_exists(x.id,x.n,x.k)is distinct from exists(select 1 from eps.candidates other where other.id<>x.id and other.archived_at is null
    and other.merged_into_candidate_id is null and(nullif(lower(x.n),'')=lower(other.facts->>'name')or lower(x.k)=lower(other.casting_id))))then raise exception'C15C_DUP_DIFFERS';end if;
 -- The single-slot function is untouched.
 if(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='public.eps_cast_slot_bulk(jsonb,text)'::regprocedure)<>'9bd9f643510f1a7f0ab9669a38c4363c'then raise exception'C15C_CAST_SLOT_TOUCHED';end if;
end$c15c_check$;
drop table pg_temp.c15c_acl;
