-- m38 role cast filters: validation, slide wording, fit values + trigger, search narrowing, assignment and
-- add-to-project enforcement with override, role fits, filter options, response compatibility.
-- Synthetic people only. Runs as supabase_admin on a disposable replica; one transaction, rolled back.
\set ON_ERROR_STOP on
begin;
set local search_path='';
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz;
create temp table m38_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'M38_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into m38_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
-- Runs SQL as the producer through the Data API role, with or without the cycle 11 contract header.
create function pg_temp.as_user(p_sql text,p_contract text default '2026-12-cycle11') returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub','c38a0000-0000-4000-8000-0000000000a1','role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub','c38a0000-0000-4000-8000-0000000000a1',true);
 perform set_config('request.headers',case when p_contract is null then '{"accept":"application/json"}' else json_build_object('x-eps-contract',p_contract)::text end,true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);perform set_config('request.headers','',true);
 return r;
end$$;
-- Returns the error code instead of raising.
create function pg_temp.err(p_sql text) returns text language plpgsql as $$begin perform pg_temp.as_user(p_sql);execute 'reset role';return 'none';
 exception when others then execute 'reset role';perform set_config('request.headers','',true);return sqlerrm;end$$;

set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email) values('c38a0000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m38-producer@example.invalid');
insert into public.app_capability_grants(principal_id,capability) select 'c38a0000-0000-4000-8000-0000000000a1',capability
 from unnest(array['projects.read','workspaces.read','workspaces.write','cast.read','cast.write']) capability;
insert into public.projects(id,name) values('c38a0000-0000-4000-8000-00000000c001','M38 project');
insert into public.project_memberships(project_id,principal_id,can_write) values('c38a0000-0000-4000-8000-00000000c001','c38a0000-0000-4000-8000-0000000000a1',true);
insert into eps.workspaces(id,project_id) values('c38a0000-0000-4000-8000-00000000d001','c38a0000-0000-4000-8000-00000000c001');
insert into eps.roles(id,workspace_id,name,requirements,sort_order) values
 ('c38a0000-0000-4000-8000-0000000e0101','c38a0000-0000-4000-8000-00000000d001','Mother',
  '{"age_range":"old wording","gender_requirement":null,"appearance_performance":"Warm","languages":[],"accents":[],"skills":[],"scene_references":[],"shoot_dates":["12 Dec"],"location":"Riyadh","availability_requirements":null,"other_instructions":null}',0),
 ('c38a0000-0000-4000-8000-0000000e0102','c38a0000-0000-4000-8000-00000000d001','Neighbour',
  '{"age_range":null,"gender_requirement":null,"appearance_performance":null,"languages":[],"accents":[],"skills":[],"scene_references":[],"shoot_dates":[],"location":null,"availability_requirements":null,"other_instructions":null}',1);
insert into eps.slots(id,workspace_id,role_id,ordinal,label,sort_order) values
 ('c38a0000-0000-4000-8000-0000000e0201','c38a0000-0000-4000-8000-00000000d001','c38a0000-0000-4000-8000-0000000e0101',1,'Slot 1',0),
 ('c38a0000-0000-4000-8000-0000000e0202','c38a0000-0000-4000-8000-00000000d001','c38a0000-0000-4000-8000-0000000e0102',1,'Slot 1',0);
create function pg_temp.facts(p jsonb) returns jsonb language sql as $$
 select '{"name":null,"casting_id":null,"age_or_range":null,"stated_gender":null,"height_measurements":null,"languages":[],"accents":[],"skills_experience":null,"city":null,"previous_projects_roles":null,"classification":null}'::jsonb||p$$;
-- A: Female, 33, Arabic + English, Saudi, looks like "Star One". B: Male, 50, English. C: nothing stated.
insert into eps.candidates(id,facts,casting_id,source_kind,created_by,age_as_of) values
 ('c38a0000-0000-4000-8000-0000000000c1',pg_temp.facts('{"name":"M38 A","casting_id":"M38-A","stated_gender":"Female","age_or_range":"33","languages":["Arabic","English"]}'),'M38-A','archive','c38a0000-0000-4000-8000-0000000000a1',current_date),
 ('c38a0000-0000-4000-8000-0000000000c2',pg_temp.facts('{"name":"M38 B","casting_id":"M38-B","stated_gender":"male","age_or_range":"50","languages":["English"]}'),'M38-B','archive','c38a0000-0000-4000-8000-0000000000a1',current_date),
 ('c38a0000-0000-4000-8000-0000000000c3',pg_temp.facts('{"name":"M38 C","casting_id":"M38-C"}'),'M38-C','archive','c38a0000-0000-4000-8000-0000000000a1',null);
insert into eps.candidate_attributes(candidate_id,talent_type,nationality,look,playing_age,source_project,source_id,imported_at) values
 ('c38a0000-0000-4000-8000-0000000000c1','talent','Saudi','Star  One',array['Age 25-34'],'m38','a',now()),
 ('c38a0000-0000-4000-8000-0000000000c2','talent','Egyptian',null,array['Age 45-54'],'m38','b',now());
insert into eps.workspace_candidates(id,workspace_id,candidate_id) values
 ('c38a0000-0000-4000-8000-0000000000f2','c38a0000-0000-4000-8000-00000000d001','c38a0000-0000-4000-8000-0000000000c2');
set local session_replication_role=origin;
select eps.refresh_candidate_projection(id) from eps.candidates where id::text like 'c38a0000%';

do $t$declare ws uuid:='c38a0000-0000-4000-8000-00000000d001';mother uuid:='c38a0000-0000-4000-8000-0000000e0101';neighbour uuid:='c38a0000-0000-4000-8000-0000000e0102';
 slot_m uuid:='c38a0000-0000-4000-8000-0000000e0201';a uuid:='c38a0000-0000-4000-8000-0000000000c1';b uuid:='c38a0000-0000-4000-8000-0000000000c2';c uuid:='c38a0000-0000-4000-8000-0000000000c3';
 pool_b uuid:='c38a0000-0000-4000-8000-0000000000f2';r jsonb;v jsonb;e text;filters jsonb;begin
 -- Validation.
 perform pg_temp.ok('rejects_unknown_key',pg_temp.err(format('select public.eps_update_role(%L,%L::jsonb,%L)',mother,'{"row_version":1,"cast_filters":{"religion":["x"]}}','m38-key-0000000001')) like 'VALIDATION_FAILED%');
 perform pg_temp.ok('rejects_unknown_choice',pg_temp.err(format('select public.eps_update_role(%L,%L::jsonb,%L)',mother,'{"row_version":1,"cast_filters":{"gender":["other"]}}','m38-key-0000000002')) like 'VALIDATION_FAILED%');
 perform pg_temp.ok('rejects_empty_list',pg_temp.err(format('select public.eps_update_role(%L,%L::jsonb,%L)',mother,'{"row_version":1,"cast_filters":{"languages":[]}}','m38-key-0000000003')) like 'VALIDATION_FAILED%');
 perform pg_temp.ok('rejects_bad_range',pg_temp.err(format('select public.eps_update_role(%L,%L::jsonb,%L)',mother,'{"row_version":1,"cast_filters":{"age":{"min":40,"max":30}}}','m38-key-0000000004')) like 'VALIDATION_FAILED%');
 perform pg_temp.ok('rejects_false_flag',pg_temp.err(format('select public.eps_update_role(%L,%L::jsonb,%L)',mother,'{"row_version":1,"cast_filters":{"singing":false}}','m38-key-0000000005')) like 'VALIDATION_FAILED%');

 -- Save filters: owned requirement lines are derived, role notes kept, DTO carries cast_filters for cycle 11 only.
 filters:='{"gender":["female"],"age":{"min":30,"max":39},"playing_age":["age_25_34"],"languages":["Arabic"],"dialects":["gulf"],"skill_categories":["dance"],"singing":true}';
 r:=pg_temp.as_user(format('select public.eps_update_role(%L,%L::jsonb,%L)',mother,jsonb_build_object('row_version',1,'cast_filters',filters),'m38-key-0000000010'));
 perform pg_temp.ok('dto_has_filters',r->'cast_filters'=filters,r);
 perform pg_temp.ok('wording_derived',r#>>'{requirements,age_range}'='30–39 · Playing age 25–34' and r#>>'{requirements,gender_requirement}'='Female'
  and r#>'{requirements,languages}'='["Arabic","Gulf"]' and r#>'{requirements,skills}'='["Dance","Sings"]' and r#>'{requirements,accents}'='[]',r->'requirements');
 perform pg_temp.ok('notes_kept',r#>>'{requirements,location}'='Riyadh' and r#>'{requirements,shoot_dates}'='["12 Dec"]' and r#>>'{requirements,appearance_performance}'='Warm',r->'requirements');
 -- Client wording edits for owned lines are replaced while filters exist; notes edits apply.
 r:=pg_temp.as_user(format('select public.eps_update_role(%L,%L::jsonb,%L)',mother,jsonb_build_object('row_version',2,'requirements',
  '{"age_range":"anything","gender_requirement":"Male","appearance_performance":"Calm","languages":[],"accents":[],"skills":[],"scene_references":[],"shoot_dates":[],"location":"Jeddah","availability_requirements":null,"other_instructions":null}'::jsonb),'m38-key-0000000011'));
 perform pg_temp.ok('owned_lines_follow_filters',r#>>'{requirements,age_range}'='30–39 · Playing age 25–34' and r#>>'{requirements,gender_requirement}'='Female' and r#>>'{requirements,location}'='Jeddah',r->'requirements');
 r:=pg_temp.as_user(format('select public.eps_update_role(%L,%L::jsonb,%L)',neighbour,'{"row_version":1,"name":"Neighbour"}','m38-key-0000000012'),null);
 perform pg_temp.ok('previous_contract_no_filters',not r?'cast_filters',r);
 r:=pg_temp.as_user(format('select public.eps_update_role(%L,%L::jsonb,%L)',neighbour,'{"row_version":2,"name":"Neighbour"}','m38-key-0000000013'),'2026-11-cycle7');
 perform pg_temp.ok('cycle7_contract_no_filters',not r?'cast_filters' and r?'presentation_note',r);

 -- Fit values and the matching rule.
 v:=(select vals from eps.candidate_fit_values where candidate_id=a);
 perform pg_temp.ok('fit_values_a',v->>'gender'='female' and (v->>'age_min')::int=33 and v->'languages'@>'["arabic","english"]' and v->>'nationality'='saudi'
  and v->>'lookalike'='star one' and v->'playing_age'='["age_25_34"]',v);
 perform pg_temp.ok('fit_values_c_empty',not exists(select 1 from eps.candidate_fit_values where candidate_id=c and vals?'gender'));
 r:=eps.role_cast_fit(v,'{"gender":["female"],"age":{"min":30,"max":39},"languages":["ARABIC "]}');
 perform pg_temp.ok('a_fits',r='{"fits":true,"failed":[],"unknown":[]}',r);
 r:=eps.role_cast_fit((select vals from eps.candidate_fit_values where candidate_id=b),'{"gender":["female"],"age":{"min":30,"max":39},"languages":["Arabic"],"dialects":["gulf"]}');
 perform pg_temp.ok('b_fails_in_form_order',r='{"fits":false,"failed":["gender","age","languages"],"unknown":["dialects"]}',r);
 r:=eps.role_cast_fit((select vals from eps.candidate_fit_values where candidate_id=c),'{"gender":["female"]}');
 perform pg_temp.ok('unknown_hides',r='{"fits":false,"failed":[],"unknown":["gender"]}',r);
 perform pg_temp.ok('nationality_lookalike',(eps.role_cast_fit(v,'{"nationality":["Saudi"],"lookalike":["star one"]}')->>'fits')::boolean
  and not (eps.role_cast_fit(v,'{"nationality":["Egyptian"]}')->>'fits')::boolean);
 perform pg_temp.ok('age_or_within_field',(eps.role_cast_fit(v,'{"age":{"min":33}}')->>'fits')::boolean and not (eps.role_cast_fit(v,'{"age":{"max":32}}')->>'fits')::boolean
  and (eps.role_cast_fit(v,'{"gender":["male","female"]}')->>'fits')::boolean);
 perform pg_temp.ok('fit_text',eps.role_fit_text(eps.role_cast_fit((select vals from eps.candidate_fit_values where candidate_id=c),'{"gender":["female"],"age":{"min":1}}'))='Gender not provided; Age not provided');
 -- The projection trigger keeps fit values current.
 set local session_replication_role=replica;
 update eps.candidates set facts=facts||'{"stated_gender":"Woman","age_or_range":"35-38","languages":["arabic"]}',age_as_of=current_date where id=c;
 set local session_replication_role=origin;
 perform eps.refresh_candidate_projection(c);
 perform pg_temp.ok('trigger_updates',(select vals->>'gender'='female' and (vals->>'age_max')::int=38 from eps.candidate_fit_values where candidate_id=c));
 -- Age ages from its as-of date.
 perform pg_temp.ok('age_as_of_ages',(eps.role_cast_fit('{"age_min":30,"age_max":30,"age_range_as_of":"2016-01-01"}','{"age":{"min":39}}')->>'fits')::boolean);

 -- Search narrowing (Mother: female 30–39, playing 25–34, Arabic, Gulf, dance, sings). Only A and C share part of it.
 perform pg_temp.as_user(format('select public.eps_update_role(%L,%L::jsonb,%L)',mother,jsonb_build_object('row_version',3,'cast_filters','{"gender":["female"],"age":{"min":30,"max":39},"languages":["Arabic"]}'::jsonb),'m38-key-0000000014'));
 r:=pg_temp.as_user(format('select public.eps_search_candidates(%L::jsonb)',jsonb_build_object('workspace_id',ws,'role_id',mother,'q','M38')));
 perform pg_temp.ok('search_role_narrows',jsonb_array_length(r->'data')=2 and (r#>>'{role_filter,hidden_count}')::int=1
  and (select bool_and((d#>>'{role_fit,fits}')::boolean) from jsonb_array_elements(r->'data') d),r);
 r:=pg_temp.as_user(format('select public.eps_search_candidates(%L::jsonb)',jsonb_build_object('workspace_id',ws,'role_id',mother,'q','M38','show_all',true)));
 perform pg_temp.ok('search_show_all',jsonb_array_length(r->'data')=3 and r#>'{role_filter,hidden_count}'='null'
  and exists(select 1 from jsonb_array_elements(r->'data') d where d->>'id'=b::text and d#>'{role_fit,failed}'='["gender","age","languages"]'),r);
 r:=pg_temp.as_user(format('select public.eps_search_candidates(%L::jsonb)',jsonb_build_object('workspace_id',ws,'fits_any_role',true,'q','M38')));
 perform pg_temp.ok('search_any_role_open_role',jsonb_array_length(r->'data')=3 and (select bool_and(jsonb_array_length(d->'fitting_role_ids')>=1) from jsonb_array_elements(r->'data') d),r);
 r:=pg_temp.as_user(format('select public.eps_search_candidates(%L::jsonb)',jsonb_build_object('q','M38')));
 perform pg_temp.ok('search_unchanged_without_role',jsonb_array_length(r->'data')=3 and not r?'role_filter' and not (r->'data'->0)?'role_fit',r);
 perform pg_temp.ok('role_needs_workspace',pg_temp.err(format('select public.eps_search_candidates(%L::jsonb)',jsonb_build_object('role_id',mother))) like 'INVALID_REQUEST%');

 -- Assignment enforcement and override.
 e:=pg_temp.err(format('select public.eps_create_assignment(%L,%L::jsonb,%L)',ws,jsonb_build_object('slot_id',slot_m,'workspace_candidate_id',pool_b,'expected_slot_row_version',1),'m38-key-0000000020'));
 perform pg_temp.ok('assign_refused',e='ROLE_REQUIREMENTS_NOT_MET',to_jsonb(e));
 r:=pg_temp.as_user(format('select public.eps_create_assignment(%L,%L::jsonb,%L)',ws,jsonb_build_object('slot_id',slot_m,'workspace_candidate_id',pool_b,'expected_slot_row_version',1,'override_requirements',true),'m38-key-0000000021'));
 perform pg_temp.ok('assign_override',r->>'workspace_candidate_id'=pool_b::text,r);
 perform pg_temp.ok('override_recorded',exists(select 1 from eps.assignment_change_events ch where ch.workspace_id=ws and ch.payload#>>'{details,requirements_override}'='true'));

 -- Add to project: B fits no open role once Neighbour also has filters; A fits; slot_id checks that role; override adds.
 perform pg_temp.as_user(format('select public.eps_update_role(%L,%L::jsonb,%L)',neighbour,jsonb_build_object('row_version',3,'cast_filters','{"nationality":["Saudi"]}'::jsonb),'m38-key-0000000015'));
 perform pg_temp.as_user(format('select public.eps_remove_workspace_candidate(%L,%L::jsonb,%L)',pool_b,'{"row_version":1}','m38-key-0000000030'));
 e:=pg_temp.err(format('select public.eps_add_workspace_candidate(%L,%L::jsonb,%L)',ws,jsonb_build_object('candidate_id',b),'m38-key-0000000031'));
 perform pg_temp.ok('add_refused_no_role',e='ROLE_REQUIREMENTS_NOT_MET',to_jsonb(e));
 r:=pg_temp.as_user(format('select public.eps_add_workspace_candidate(%L,%L::jsonb,%L)',ws,jsonb_build_object('candidate_id',a),'m38-key-0000000032'));
 perform pg_temp.ok('add_fit_ok',r->>'candidate_id'=a::text,r);
 e:=pg_temp.err(format('select public.eps_add_workspace_candidate(%L,%L::jsonb,%L)',ws,jsonb_build_object('candidate_id',c,'slot_id','c38a0000-0000-4000-8000-0000000e0202'),'m38-key-0000000033'));
 perform pg_temp.ok('add_slot_role_checked',e='ROLE_REQUIREMENTS_NOT_MET',to_jsonb(e));
 r:=pg_temp.as_user(format('select public.eps_add_workspace_candidate(%L,%L::jsonb,%L)',ws,jsonb_build_object('candidate_id',b,'override_requirements',true),'m38-key-0000000034'));
 perform pg_temp.ok('add_override',r->>'candidate_id'=b::text,r);

 -- Role fits and filter options.
 r:=pg_temp.as_user(format('select public.eps_candidate_role_fits(%L,%L::jsonb)',ws,jsonb_build_object('candidate_ids',jsonb_build_array(a,b))));
 perform pg_temp.ok('role_fits',jsonb_array_length(r->'data')=2 and exists(select 1 from jsonb_array_elements(r->'data') d cross join jsonb_array_elements(d->'roles') x
  where d->>'candidate_id'=a::text and x->>'role_id'=mother::text and (x#>>'{fit,fits}')::boolean),r);
 r:=pg_temp.as_user('select public.eps_cast_filter_options()');
 perform pg_temp.ok('filter_options',r#>'{values,nationality}' @> '[{"value":"saudi"}]' and r#>'{values,languages}' @> '[{"value":"arabic"}]' and r#>'{values,lookalike}' @> '[{"value":"star one"}]',r);

 -- Rights.
 perform pg_temp.ok('no_public_helpers',not exists(select 1 from pg_proc where proname in('role_cast_fit','role_fit_values','role_filters_check','role_fit_values_trigger') and has_function_privilege('authenticated',oid,'execute')));
 perform pg_temp.ok('fit_values_private',not has_table_privilege('authenticated','eps.candidate_fit_values','select'));
end$t$;
select json_build_object('result','passed','checks',(select count(*) from m38_result))::text;
rollback;
