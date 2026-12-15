-- Cycle 15 (20261212110000_c15_cast_lanes_fit). Many slots in one call (each group = one eps_cast_slot_bulk, own
-- subtransaction, replay, stop_on_error), the role-fit prefilter keeps the fitting set identical, and the claim lane.
-- Disposable replica only, after the migration. Synthetic people only; one transaction, rolled back; last line is one
-- JSON result.
\set ON_ERROR_STOP on
begin;
set local search_path='';
create temp table c15c_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'C15C_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into c15c_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_user uuid,p_input jsonb) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub',p_user::text,true);
 execute 'set local role authenticated';
 r:=public.eps_cast_slots_bulk(p_input);
 execute 'reset role';
 return r;
exception when others then execute 'reset role';raise;
end$$;
create function pg_temp.err(p_user uuid,p_input jsonb) returns text language plpgsql as $$begin perform pg_temp.as_user(p_user,p_input);return 'none';
 exception when others then return sqlerrm;end$$;

-- People (triggers on: projection, keys and fit values are built). c1–c5 women, c6 a man.
insert into auth.users(id,instance_id,aud,role,email) values
 ('c15c0000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c15c-producer@example.invalid'),
 ('c15c0000-0000-4000-8000-0000000000a2','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c15c-reader@example.invalid');
insert into eps.candidates(id,facts,casting_id,source_kind,created_by)
select ('c15c0000-0000-4000-8000-0000000000c'||n)::uuid,jsonb_build_object('name','C15C Person '||n,'casting_id','C15C-'||n,'stated_gender',case when n=6 then 'Male' else 'Female' end,
 'languages','[]'::jsonb,'accents','[]'::jsonb),'C15C-'||n,'manual','c15c0000-0000-4000-8000-0000000000a1' from generate_series(1,6) n;

set local session_replication_role=replica;
insert into public.app_capability_grants(principal_id,capability) select 'c15c0000-0000-4000-8000-0000000000a1',c from unnest(array['projects.read','projects.write',
 'workspaces.read','workspaces.write','cast.read','cast.write'])c;
insert into public.app_capability_grants(principal_id,capability) select 'c15c0000-0000-4000-8000-0000000000a2',c from unnest(array['projects.read','workspaces.read','cast.read'])c;
insert into public.projects(id,name) values('c15c0000-0000-4000-8000-00000000c001','C15C project');
insert into public.project_memberships(project_id,principal_id,can_write) values('c15c0000-0000-4000-8000-00000000c001','c15c0000-0000-4000-8000-0000000000a1',true),
 ('c15c0000-0000-4000-8000-00000000c001','c15c0000-0000-4000-8000-0000000000a2',false);
insert into eps.workspaces(id,project_id,draft_revision) values('c15c0000-0000-4000-8000-00000000d001','c15c0000-0000-4000-8000-00000000c001',1);
insert into eps.roles(id,workspace_id,name,requirements,sort_order,cast_filters) values
 ('c15c0000-0000-4000-8000-0000000e0101','c15c0000-0000-4000-8000-00000000d001','Mother','{}',0,'{}'),
 ('c15c0000-0000-4000-8000-0000000e0102','c15c0000-0000-4000-8000-00000000d001','Daughter','{}',1,'{"gender":["female"]}');
insert into eps.slots(id,workspace_id,role_id,ordinal,label,sort_order) values
 ('c15c0000-0000-4000-8000-0000000e0201','c15c0000-0000-4000-8000-00000000d001','c15c0000-0000-4000-8000-0000000e0101',1,'Slot 1',0),
 ('c15c0000-0000-4000-8000-0000000e0202','c15c0000-0000-4000-8000-00000000d001','c15c0000-0000-4000-8000-0000000e0102',1,'Slot 1',0);
set local session_replication_role=origin;

do $t$declare ws uuid:='c15c0000-0000-4000-8000-00000000d001';prod uuid:='c15c0000-0000-4000-8000-0000000000a1';reader uuid:='c15c0000-0000-4000-8000-0000000000a2';
 s1 uuid:='c15c0000-0000-4000-8000-0000000e0201';s2 uuid:='c15c0000-0000-4000-8000-0000000e0202';
 c uuid[]:=array(select ('c15c0000-0000-4000-8000-0000000000c'||n)::uuid from generate_series(1,6)n);
 body jsonb;first jsonb;again jsonb;res jsonb;before bigint;msg text;begin
 -- 1. Two slots in one call, both written; each result is exactly what eps_cast_slot_bulk returns.
 body:=jsonb_build_object('workspace_id',ws,'groups',jsonb_build_array(
  jsonb_build_object('input',jsonb_build_object('slot_id',s1,'people',jsonb_build_array(jsonb_build_object('candidate_id',c[1]),jsonb_build_object('candidate_id',c[2]))),'idempotency_key','c15c-slots-0001-a'),
  jsonb_build_object('input',jsonb_build_object('slot_id',s2,'people',jsonb_build_array(jsonb_build_object('candidate_id',c[3]))),'idempotency_key','c15c-slots-0001-b')));
 first:=pg_temp.as_user(prod,body);
 perform pg_temp.ok('two_slots_written',(select bool_and(g->>'status'='ok')from jsonb_array_elements(first->'groups')g)
  and(select count(*)from eps.assignments where workspace_id=ws and archived_at is null)=3,first);
 perform pg_temp.ok('result_shape',(first->'groups'->0->'result')?&array['slot','changed','people','removed_assignment_ids','demoted_assignment_ids','assignments']
  and first->'groups'->0->'result'->'slot'->>'id'=s1::text and first->>'workspace_id'=ws::text);
 -- 2. The same call again replays every slot: same results, nothing new.
 again:=pg_temp.as_user(prod,body);
 perform pg_temp.ok('replay_same',again=first and(select count(*)from eps.assignments where workspace_id=ws and archived_at is null)=3);
 -- 3. stop_on_error=false: a refused slot changes nothing of its own; the slots around it are written.
 before:=(select count(*)from eps.assignments where workspace_id=ws and archived_at is null);
 res:=pg_temp.as_user(prod,jsonb_build_object('workspace_id',ws,'stop_on_error',false,'groups',jsonb_build_array(
  jsonb_build_object('input',jsonb_build_object('slot_id',s1,'people',jsonb_build_array(jsonb_build_object('candidate_id',c[4]))),'idempotency_key','c15c-slots-0003-a'),
  jsonb_build_object('input',jsonb_build_object('slot_id','c15c0000-0000-4000-8000-0000000eeeee','people',jsonb_build_array(jsonb_build_object('candidate_id',c[5]))),'idempotency_key','c15c-slots-0003-b'),
  jsonb_build_object('input',jsonb_build_object('slot_id',s2,'people',jsonb_build_array(jsonb_build_object('candidate_id',c[5]))),'idempotency_key','c15c-slots-0003-c'))));
 perform pg_temp.ok('isolated_refusal',res->'groups'->0->>'status'='ok'and res->'groups'->1->>'status'='error'and res->'groups'->2->>'status'='ok'
  and res->'groups'->1->'error'->>'code'='P0001'and res->'groups'->1->'error'->>'message'='RESOURCE_NOT_FOUND'
  and(select count(*)from eps.assignments where workspace_id=ws and archived_at is null)=before+2,res);
 -- 4. stop_on_error (default): the first refusal stops the later slots, which are reported skipped and not written.
 before:=(select count(*)from eps.assignments where workspace_id=ws and archived_at is null);
 res:=pg_temp.as_user(prod,jsonb_build_object('workspace_id',ws,'groups',jsonb_build_array(
  jsonb_build_object('input',jsonb_build_object('slot_id','c15c0000-0000-4000-8000-0000000eeeee','people',jsonb_build_array(jsonb_build_object('candidate_id',c[6]))),'idempotency_key','c15c-slots-0004-a'),
  jsonb_build_object('input',jsonb_build_object('slot_id',s1,'people',jsonb_build_array(jsonb_build_object('candidate_id',c[5]))),'idempotency_key','c15c-slots-0004-b'))));
 perform pg_temp.ok('stop_on_error',res->'groups'->0->>'status'='error'and res->'groups'->1->>'status'='skipped'
  and(select count(*)from eps.assignments where workspace_id=ws and archived_at is null)=before,res);
 -- 5. A requirements refusal is a confirmation, not a stop: the next slot is still written; the details name the people.
 before:=(select count(*)from eps.assignments where workspace_id=ws and archived_at is null);
 res:=pg_temp.as_user(prod,jsonb_build_object('workspace_id',ws,'groups',jsonb_build_array(
  jsonb_build_object('input',jsonb_build_object('slot_id',s2,'people',jsonb_build_array(jsonb_build_object('candidate_id',c[6]))),'idempotency_key','c15c-slots-0005-a'),
  jsonb_build_object('input',jsonb_build_object('slot_id',s1,'people',jsonb_build_array(jsonb_build_object('candidate_id',c[5]))),'idempotency_key','c15c-slots-0005-b'))));
 perform pg_temp.ok('requirements_not_a_stop',res->'groups'->0->'error'->>'message'='ROLE_REQUIREMENTS_NOT_MET'and(res->'groups'->0->'error'->>'details')::jsonb->'people'='[0]'::jsonb
  and res->'groups'->1->>'status'='ok'and(select count(*)from eps.assignments where workspace_id=ws and archived_at is null)=before+1,res);
 -- 6. A reader cannot write through it either (the single-slot capability check runs per slot).
 res:=pg_temp.as_user(reader,jsonb_build_object('workspace_id',ws,'groups',jsonb_build_array(
  jsonb_build_object('input',jsonb_build_object('slot_id',s1,'people',jsonb_build_array(jsonb_build_object('candidate_id',c[6]))),'idempotency_key','c15c-slots-0006-a'))));
 perform pg_temp.ok('reader_refused',res->'groups'->0->>'status'='error'and not exists(select 1 from eps.assignments a join eps.workspace_candidates w on w.id=a.workspace_candidate_id
  where a.workspace_id=ws and w.candidate_id=c[6]and a.archived_at is null),res);
 -- 7. Shape: 1–30 groups, no workspace_id inside a group, nothing else at the top.
 msg:=pg_temp.err(prod,jsonb_build_object('workspace_id',ws,'groups',(select jsonb_agg(jsonb_build_object('input',jsonb_build_object('slot_id',s1)))from generate_series(1,31))));
 perform pg_temp.ok('max_30_groups',msg='VALIDATION_FAILED',to_jsonb(msg));
 msg:=pg_temp.err(prod,jsonb_build_object('workspace_id',ws,'groups',jsonb_build_array(jsonb_build_object('input',jsonb_build_object('workspace_id',ws,'slot_id',s1)))));
 perform pg_temp.ok('no_inner_workspace',msg='VALIDATION_FAILED',to_jsonb(msg));
 msg:=pg_temp.err(prod,jsonb_build_object('workspace_id',ws,'groups','[]'::jsonb,'extra',1));
 perform pg_temp.ok('unknown_key',msg='VALIDATION_FAILED',to_jsonb(msg));
 perform pg_temp.ok('grants',has_function_privilege('authenticated','public.eps_cast_slots_bulk(jsonb)','execute')
  and not has_function_privilege('anon','public.eps_cast_slots_bulk(jsonb)','execute')
  and not(select prosecdef from pg_proc where oid='public.eps_cast_slots_bulk(jsonb)'::regprocedure));
end$t$;

-- 8. Role fit: the patched scan (plain gender / playing-age conditions, role_fit_quick only with an age filter, then
-- eps.role_fits over the role's own fields) gives exactly the old set (role_fit_quick and role_cast_fit fits) for every
-- person, and role_fits equals role_cast_fit's fits on every person for every filter.
do $f$declare f jsonb;bad integer;bad2 integer;checked integer:=0;fields jsonb;genders text[];pages text[];quick boolean;begin
 for f in select x from jsonb_array_elements('[{"gender":["female"]},{"gender":["male"],"age":{"min":25,"max":35}},{"gender":[]},{"gender":["female","male"]},
  {"playing_age":["age_25_34"]},{"playing_age":["age_18_24","age_35_44"],"gender":["female"]},{"playing_age":[]},{"age":{"min":30}},
  {"age":{"min":18,"max":24},"playing_age":["age_18_24"]},{"gender":["female"],"languages":["english"]},{"languages":["Arabic","French"]},
  {"driving":["car"]},{"voice_over":true},{"height_cm":{"min":160,"max":175}},{"gender":["female"],"will_travel":true,"accents":["Egyptian"]}]'::jsonb)x loop
  fields:=(select coalesce(jsonb_agg(jsonb_build_array(x->>'key',x->>'kind') order by n),'[]'::jsonb)
   from jsonb_array_elements(eps.role_filters_registry()->'fields') with ordinality r(x,n) where f?(x->>'key'));
  genders:=case when jsonb_typeof(f->'gender')='array'then array(select jsonb_array_elements_text(f->'gender'))end;
  pages:=case when jsonb_typeof(f->'playing_age')='array'then array(select jsonb_array_elements_text(f->'playing_age'))end;
  quick:=f?'age' or f?'gender' and jsonb_typeof(f->'gender')<>'array' or f?'playing_age' and jsonb_typeof(f->'playing_age')<>'array';
  select count(*)filter(where(eps.role_fit_quick(v.vals,f)and(eps.role_cast_fit(v.vals,f)->>'fits')::boolean)
    is distinct from((genders is null or coalesce(v.vals->>'gender'=any(genders),false))and(pages is null or coalesce((v.vals->'playing_age')?|pages,false))
     and(quick is false or eps.role_fit_quick(v.vals,f))and eps.role_fits(v.vals,f,fields))),
   count(*)filter(where eps.role_fits(v.vals,f,fields)is distinct from(eps.role_cast_fit(v.vals,f)->>'fits')::boolean)
  into bad,bad2 from eps.candidate_fit_values v;
  perform pg_temp.ok('fit_same_'||checked,bad=0 and bad2=0,jsonb_build_object('filters',f,'scan_differs',bad,'role_fits_differs',bad2));checked:=checked+1;
 end loop;
 perform pg_temp.ok('search_patched',(select position('eps.role_fits(v.vals,role_filters,fit_fields)' in prosrc)>0 and position('fit_quick is false' in prosrc)>0
  from pg_proc where oid='public.eps_search_candidates(jsonb)'::regprocedure));
 perform pg_temp.ok('role_fits_private',not has_function_privilege('authenticated','eps.role_fits(jsonb,jsonb,jsonb)','execute'));
end$f$;

-- 8b. Possible duplicate: stored values follow inserts and changes; the check answers like the old rule.
do $d$declare a uuid:='c15c0000-0000-4000-8000-0000000000c1';b uuid:='c15c0000-0000-4000-8000-0000000000c2';begin
 if to_regclass('eps.candidate_duplicate_edges') is not null then return;end if;  -- c17 (m77) rule: 8c
 perform pg_temp.ok('dup_none',not eps.cast_duplicate_exists(a,'C15C Person 1','C15C-1'));
 update eps.candidates set facts=facts||'{"name":"C15C PERSON 1"}'::jsonb where id=b;
 perform pg_temp.ok('dup_name_follows',(select dup_name from eps.candidate_search_projection where candidate_id=b)='c15c person 1'
  and eps.cast_duplicate_exists(a,'C15C Person 1','C15C-1')and eps.cast_duplicate_exists(b,'c15c person 1','C15C-2'));
 perform pg_temp.ok('dup_casting_id',eps.cast_duplicate_exists(a,null,'c15c-3')and not eps.cast_duplicate_exists(a,'','zz-none'));
 update eps.candidates set archived_at=now() where id=b;
 perform pg_temp.ok('dup_archived_ignored',not eps.cast_duplicate_exists(a,'C15C Person 1','C15C-1'));
 perform pg_temp.ok('dup_same_as_rule',not exists(select 1 from eps.candidates x where x.archived_at is null and x.merged_into_candidate_id is null
  and eps.cast_duplicate_exists(x.id,x.facts->>'name',x.casting_id)is distinct from exists(select 1 from eps.candidates o where o.id<>x.id and o.archived_at is null
   and o.merged_into_candidate_id is null and(nullif(lower(x.facts->>'name'),'')=lower(o.facts->>'name')or lower(x.casting_id)=lower(o.casting_id)))));
end$d$;

-- 8c. c17 (m77): possible duplicate = the search's duplicate groups (same folded name, gender and an overlapping age
-- band, or the same supplied casting ID); the reference below reads the name keys, not the edges.
do $d$declare a uuid:='c15c0000-0000-4000-8000-0000000000c1';b uuid:='c15c0000-0000-4000-8000-0000000000c2';c uuid:='c15c0000-0000-4000-8000-0000000000c3';begin
 if to_regclass('eps.candidate_duplicate_edges') is null then return;end if;
 update eps.candidates set facts=facts||'{"age_or_range":"Age 25-34"}'::jsonb where id in(a,b);
 perform pg_temp.ok('dup_none',not eps.cast_duplicate_exists(a,null,null));
 update eps.candidates set facts=facts||'{"name":"C15C PERSON 1"}'::jsonb where id=b;
 perform pg_temp.ok('dup_name_follows',eps.cast_duplicate_exists(a,null,null)and eps.cast_duplicate_exists(b,null,null));
 update eps.candidates set facts=facts||'{"age_or_range":"Age 45-54"}'::jsonb where id=b;
 perform pg_temp.ok('dup_band_apart',not eps.cast_duplicate_exists(a,null,null));
 update eps.candidates set source_casting_id=case when id=a then 'C15C-SRC-1' else 'c15c-src-1' end where id in(a,c);
 perform pg_temp.ok('dup_casting_id',eps.cast_duplicate_exists(a,null,null)and eps.cast_duplicate_exists(c,null,null));
 update eps.candidates set archived_at=now() where id=c;
 perform pg_temp.ok('dup_archived_ignored',not eps.cast_duplicate_exists(a,null,null));
 perform pg_temp.ok('dup_same_as_rule',not exists(select 1 from eps.candidates x where x.archived_at is null and x.merged_into_candidate_id is null
  and eps.cast_duplicate_exists(x.id,null,null) is distinct from exists(select 1 from eps.candidate_name_keys kx join eps.candidate_name_keys ko on ko.candidate_id<>kx.candidate_id
   cross join lateral unnest(kx.group_keys) g where kx.candidate_id=x.id and kx.active and ko.active and g=any(ko.group_keys)
   and(left(g,2)='c|' or(not kx.keep_apart and not ko.keep_apart and kx.bands&&ko.bands))
   and(select count(*) from eps.candidate_name_keys k3 where k3.active and g=any(k3.group_keys) and(left(g,2)='c|' or not k3.keep_apart)) between 2 and 12)));
end$d$;

-- 9. Claim lane: with eps.claim_lane=interactive only work a person waits on is offered; without it, everything.
set local session_replication_role=replica;
insert into eps.jobs(id,workspace_id,requested_by,kind,resource_id,input,input_hash,dedupe_key,stage,correlation_id,available_at)
select ('c15c0000-0000-4000-8000-00000000f00'||n)::uuid,'c15c0000-0000-4000-8000-00000000d001','c15c0000-0000-4000-8000-0000000000a1',k,gen_random_uuid(),i,repeat(n::text,64),
 encode(sha256(convert_to('c15c'||n,'UTF8')),'hex'),st,'c15c-'||n,clock_timestamp()-interval'1 hour'
from(values(1,'candidate_scan','prepare_candidate','{}'::jsonb),(2,'frame_extract','extract_frames','{"configuration":{"implementation_version":"frame-auto.v1"}}'::jsonb),
 (3,'frame_extract','extract_frames','{"configuration":{"implementation_version":"frame.v1"}}'::jsonb),(4,'specs_extract','prepare_document','{}'::jsonb),
 (5,'presentation_render','prepare_presentation','{}'::jsonb),(6,'candidate_appearance','analyze_appearance','{}'::jsonb),(7,'portrait_framing','detect_subjects','{}'::jsonb))v(n,k,st,i);
insert into eps.outbox_events(job_id,stage,input_hash,dispatch_generation,dedupe_key,available_at)
select j.id,j.stage,j.input_hash,1,j.id::text||':1',clock_timestamp()-interval'1 hour' from eps.jobs j where j.correlation_id like 'c15c-%';
set local session_replication_role=origin;
savepoint lanes;
do $l$declare got text[];begin
 perform set_config('eps.claim_lane','interactive',true);
 select array_agg(e->'envelope'->>'kind' order by o)into got from jsonb_array_elements(eps.claim_job_outbox(20)->'leases')with ordinality x(e,o)
  where e->'envelope'->>'correlation_id' like 'c15c-%';
 perform pg_temp.ok('interactive_lane',(select array_agg(x order by x) from unnest(got[1:2])x)=array['presentation_render','specs_extract']
  and(select array_agg(x order by x) from unnest(got[3:])x)=array['frame_extract','portrait_framing'],to_jsonb(got));
 perform set_config('eps.claim_lane','',true);
end$l$;
rollback to savepoint lanes;
do $l$declare got text[];begin
 select array_agg(e->'envelope'->>'kind' order by o)into got from jsonb_array_elements(eps.claim_job_outbox(20)->'leases')with ordinality x(e,o)
  where e->'envelope'->>'correlation_id' like 'c15c-%';
 -- m62 order unchanged: interactive kinds first, then the bulk kinds (frame_extract and portrait_framing count as bulk there).
 perform pg_temp.ok('any_lane_unchanged',(select array_agg(x order by x) from unnest(got[1:2])x)=array['presentation_render','specs_extract']
  and(select array_agg(x order by x) from unnest(got[3:])x)=array['candidate_appearance','candidate_scan','frame_extract','frame_extract','portrait_framing'],to_jsonb(got));
end$l$;
select jsonb_build_object('result','passed','checks',count(*),'names',jsonb_agg(key order by key)) from c15c_result;
rollback;
