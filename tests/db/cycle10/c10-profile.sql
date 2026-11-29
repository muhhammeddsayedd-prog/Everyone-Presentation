-- Cycle 10 (m26) candidate profile. Disposable replica only:
--   python -X utf8 development/cycle10/staging/replica.py apply
-- Synthetic people only. Everything runs in one transaction that is rolled back; the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz;

create temp table c10_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'C10_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into c10_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_user uuid,p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub',p_user::text,true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);
 return r;
end$$;
create function pg_temp.user_error(p_user uuid,p_sql text) returns text language plpgsql as $$begin
 perform pg_temp.as_user(p_user,p_sql);return 'NO_ERROR';
exception when others then execute 'reset role';return sqlerrm;end$$;
create function pg_temp.anon_error(p_sql text) returns text language plpgsql as $$begin
 perform set_config('request.jwt.claims','{"role":"anon"}',true);execute 'set local role anon';execute p_sql;execute 'reset role';return 'NO_ERROR';
exception when others then execute 'reset role';return sqlerrm;end$$;
create function pg_temp.profile(p_user uuid,p_candidate uuid) returns jsonb language sql as $$
 select pg_temp.as_user(p_user,format('select public.eps_get_candidate_profile(%L::uuid)',p_candidate))->'data'$$;
create function pg_temp.save(p_user uuid,p_candidate uuid,p_body jsonb,p_key text) returns jsonb language sql as $$
 select pg_temp.as_user(p_user,format('select public.eps_update_candidate_profile(%L::uuid,%L::jsonb,%L)',p_candidate,p_body,p_key))$$;
create function pg_temp.save_error(p_user uuid,p_candidate uuid,p_body jsonb,p_key text) returns text language sql as $$
 select pg_temp.user_error(p_user,format('select public.eps_update_candidate_profile(%L::uuid,%L::jsonb,%L)',p_candidate,p_body,p_key))$$;
create function pg_temp.field(p_profile jsonb,p_key text) returns jsonb language sql as $$
 select f from jsonb_array_elements(p_profile->'fields') f where f->>'key'=p_key$$;
create function pg_temp.effective(p_profile jsonb,p_key text) returns jsonb language sql as $$select pg_temp.field(p_profile,p_key)->'effective'$$;

set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email)values
 ('c1000000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c10-producer@example.invalid'),
 ('c1000000-0000-4000-8000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c10-viewer@example.invalid');
insert into public.app_capability_grants(principal_id,capability,active)values
 ('c1000000-0000-4000-8000-000000000001','cast.read',true),('c1000000-0000-4000-8000-000000000001','cast.write',true),
 ('c1000000-0000-4000-8000-000000000002','cast.read',true);
insert into public.projects(id,name)values('c1000000-0000-4000-8000-0000000000a1','C10 synthetic project');
insert into eps.workspaces(id,project_id)values('c1000000-0000-4000-8000-0000000000b1','c1000000-0000-4000-8000-0000000000a1');
insert into eps.candidates(id,casting_id,facts,source_kind,created_by,archived_at)
select ('c1000000-0000-4000-8000-0000000000c'||n)::uuid,'C10-SYN-'||n,jsonb_build_object('name',name,'casting_id','C10-SYN-'||n,'age_or_range',null,'stated_gender',null,
 'height_measurements',hm,'languages','[]'::jsonb,'accents','[]'::jsonb,'skills_experience',null,'city',null,'previous_projects_roles',null,'classification',null),'archive',
 'c1000000-0000-4000-8000-000000000001',archived
from(values(1,'Synthetic One','Height: 173; weight: 77. Units not stated.',null::timestamptz),(2,'Synthetic Two',null,null),(3,'Synthetic Archived','180 cm',now()))v(n,name,hm,archived);
insert into eps.candidate_attributes(candidate_id,name_ar,talent_type,look,skin_tone,nationality,country,playing_age,hair_length,hair_texture,hair_colour,hair_style,hair_colouring,tags,source_project,source_id,imported_at)values
 ('c1000000-0000-4000-8000-0000000000c1','اسم  تجريبي','talent','Synthetic look label','Light','Synthetic nationality','Egypt',array['Age 25-34','Age 18-24'],array['Long'],array['Curly'],array['Dark Brown'],
  array['Tied Back','Bald'],array['Highlights'],array['Moustache','Full Beard','Glasses','Slim','Hijab','Unmapped Tag'],'syn-archive','syn-1',timestamptz '2026-11-09 10:00:00+00');
-- One confirmed observation on an unambiguous frame (short hair, newer than the archive) and one still suggested.
-- last_job_id/job_id point at a synthetic job id: replica mode skips the foreign key.
insert into eps.media_assets(id,purpose,filename,bucket,object_key,mime_type,size_bytes,sha256,width,height,status,origin_workspace_id)values
 ('c1000000-0000-4000-8000-000000000111','candidate_photo','p.jpg','eps-candidate-photos','archive/c10.jpg','image/jpeg',1000,repeat('1',64),400,500,'ready','c1000000-0000-4000-8000-0000000000b1');
insert into eps.candidate_observation_media(id,candidate_id,asset_id,source_kind,media_category,recording_context,media_added_at,people_count,ambiguous,last_job_id,model,prompt_version,analyzed_at)values
 ('c1000000-0000-4000-8000-000000000201','c1000000-0000-4000-8000-0000000000c1','c1000000-0000-4000-8000-000000000111','photo','headshot','archive_photo',timestamptz '2026-11-20 10:00:00+00',1,false,
  'c1000000-0000-4000-8000-0000000000e1','synthetic','appearance-v1',now());
insert into eps.candidate_observations(id,candidate_id,media_id,person_index,attribute,suggested_value,confidence,status,reviewed_by,reviewed_at,job_id)values
 ('c1000000-0000-4000-8000-000000000301','c1000000-0000-4000-8000-0000000000c1','c1000000-0000-4000-8000-000000000201',0,'hair_length','short','high','confirmed','c1000000-0000-4000-8000-000000000001',now(),'c1000000-0000-4000-8000-0000000000e1'),
 ('c1000000-0000-4000-8000-000000000302','c1000000-0000-4000-8000-0000000000c1','c1000000-0000-4000-8000-000000000201',0,'build','athletic','medium','suggested',null,null,'c1000000-0000-4000-8000-0000000000e1');
set local session_replication_role=origin;

do $t$declare p jsonb;r jsonb;e text;producer uuid:='c1000000-0000-4000-8000-000000000001';viewer uuid:='c1000000-0000-4000-8000-000000000002';
 one uuid:='c1000000-0000-4000-8000-0000000000c1';two uuid:='c1000000-0000-4000-8000-0000000000c2';archived uuid:='c1000000-0000-4000-8000-0000000000c3';begin
 -- Registry and read shape.
 p:=pg_temp.profile(viewer,one);
 perform pg_temp.ok('registry_version',p->>'registry_version'='candidate-profile-fields.v1');
 perform pg_temp.ok('all_fields',jsonb_array_length(p->'fields')=jsonb_array_length(eps.profile_field_registry()->'fields'),jsonb_build_object('count',jsonb_array_length(p->'fields')));
 perform pg_temp.ok('initial_version',(p->>'row_version')::int=1);
 -- Archive source: mapped onto closed values, text normalised, nothing guessed.
 perform pg_temp.ok('archive_name_ar',pg_temp.effective(p,'name_ar')->'value'='"اسم تجريبي"'::jsonb and pg_temp.effective(p,'name_ar')->>'source'='archive',pg_temp.effective(p,'name_ar'));
 perform pg_temp.ok('archive_skin',pg_temp.effective(p,'skin_tone')->'value'='"light"'::jsonb);
 perform pg_temp.ok('archive_playing_age_order',pg_temp.effective(p,'playing_age')->'value'='["age_18_24","age_25_34"]'::jsonb,pg_temp.effective(p,'playing_age'));
 perform pg_temp.ok('archive_hair_style',pg_temp.effective(p,'hair_style')->'value'='["tied_back"]'::jsonb,pg_temp.effective(p,'hair_style'));
 perform pg_temp.ok('archive_colouring',pg_temp.effective(p,'hair_colouring')->'value'='["highlights"]'::jsonb);
 perform pg_temp.ok('archive_facial_hair_strongest',pg_temp.effective(p,'facial_hair')->'value'='"beard"'::jsonb,pg_temp.effective(p,'facial_hair'));
 perform pg_temp.ok('archive_glasses_build_cover',pg_temp.effective(p,'glasses')->'value'='"glasses"'::jsonb and pg_temp.effective(p,'build')->'value'='"slim"'::jsonb
  and pg_temp.effective(p,'head_covering')->'value'='"present"'::jsonb);
 perform pg_temp.ok('archive_residence',pg_temp.effective(p,'country_of_residence')->'value'='"Egypt"'::jsonb);
 perform pg_temp.ok('archive_evidence',pg_temp.effective(p,'talent_type')->'evidence'='{"kind":"archive","source_project":"syn-archive","source_id":"syn-1"}'::jsonb);
 -- Confirmed appearance beats the archive; a suggestion does not count.
 perform pg_temp.ok('appearance_beats_archive',pg_temp.effective(p,'hair_length')->>'source'='appearance' and pg_temp.effective(p,'hair_length')->'value'='"short"'::jsonb,pg_temp.field(p,'hair_length'));
 perform pg_temp.ok('archive_entry_kept',jsonb_array_length(pg_temp.field(p,'hair_length')->'entries')=2);
 perform pg_temp.ok('suggestion_ignored',pg_temp.effective(p,'build')->>'source'='archive');
 -- Legacy text: height and weight read, owner unit rule.
 perform pg_temp.ok('parsed_height',pg_temp.effective(p,'height_cm')->'value'='173'::jsonb and pg_temp.effective(p,'height_cm')->>'source'='facts_parse',pg_temp.effective(p,'height_cm'));
 perform pg_temp.ok('parsed_weight',pg_temp.effective(p,'weight_kg')->'value'='77'::jsonb and pg_temp.effective(p,'weight_kg')->>'raw'='weight: 77');
 perform pg_temp.ok('no_measurement_guess',pg_temp.effective(p,'chest_cm') is null or pg_temp.effective(p,'chest_cm')='null'::jsonb);
 perform pg_temp.ok('empty_profile',pg_temp.effective(pg_temp.profile(viewer,two),'height_cm')='null'::jsonb);

 -- Staff edits: set, not provided, sizes, lists; version bump; effective staff value.
 r:=pg_temp.save(producer,one,'{"row_version":1,"changes":[{"key":"height_cm","action":"set","value":180,"raw":"5''11\""},{"key":"weight_kg","action":"not_provided"},
  {"key":"shoe_size","action":"set","value":{"system":"eu","value":42.5}},{"key":"skills","action":"set","value":[{"name":"Swimming","category":"water","level":"advanced"}]},
  {"key":"age_years","action":"set","value":25,"as_of":"2026-11-01"},{"key":"will_travel","action":"set","value":true}]}','c10-key-0000000000001');
 perform pg_temp.ok('update_changed',(r->>'changed')::boolean and (r->'data'->>'row_version')::int=2,r->'data'->'row_version');
 p:=r->'data';
 perform pg_temp.ok('staff_height',pg_temp.effective(p,'height_cm')->>'source'='staff' and pg_temp.effective(p,'height_cm')->'value'='180'::jsonb and pg_temp.effective(p,'height_cm')->>'raw'='5''11"');
 perform pg_temp.ok('staff_not_provided_hides',pg_temp.effective(p,'weight_kg')->>'source'='staff' and pg_temp.effective(p,'weight_kg')->'value'='null'::jsonb);
 perform pg_temp.ok('size_stored',pg_temp.effective(p,'shoe_size')->'value'='{"system":"eu","value":42.5}'::jsonb);
 perform pg_temp.ok('age_as_of',pg_temp.effective(p,'age_years')->>'as_of'='2026-11-01');
 perform pg_temp.ok('set_by',pg_temp.effective(p,'height_cm')->>'set_by'=producer::text);
 perform pg_temp.ok('effective_values',eps.profile_effective_values(one)->'height_cm'='180'::jsonb and not eps.profile_effective_values(one) ? 'weight_kg');
 -- Replay, key reuse, stale version, no-op.
 r:=pg_temp.save(producer,one,'{"row_version":1,"changes":[{"key":"height_cm","action":"set","value":180,"raw":"5''11\""},{"key":"weight_kg","action":"not_provided"},
  {"key":"shoe_size","action":"set","value":{"system":"eu","value":42.5}},{"key":"skills","action":"set","value":[{"name":"Swimming","category":"water","level":"advanced"}]},
  {"key":"age_years","action":"set","value":25,"as_of":"2026-11-01"},{"key":"will_travel","action":"set","value":true}]}','c10-key-0000000000001');
 perform pg_temp.ok('replay_same_response',(r->'data'->>'row_version')::int=2 and (select row_version from eps.candidate_profiles where candidate_id=one)=2);
 e:=pg_temp.save_error(producer,one,'{"row_version":1,"changes":[{"key":"height_cm","action":"clear"}]}','c10-key-0000000000001');
 perform pg_temp.ok('key_reuse_refused',e like '%IDEMPOTENCY_KEY_REUSED%' or e like '%different input%',to_jsonb(e));
 e:=pg_temp.save_error(producer,one,'{"row_version":1,"changes":[{"key":"height_cm","action":"clear"}]}','c10-key-0000000000002');
 perform pg_temp.ok('stale_refused',e like '%STALE_RESOURCE_VERSION%' or e like '%profile changed%',to_jsonb(e));
 r:=pg_temp.save(producer,one,'{"row_version":2,"changes":[{"key":"height_cm","action":"set","value":180,"raw":"5''11\""}]}','c10-key-0000000000003');
 perform pg_temp.ok('noop_no_bump',not (r->>'changed')::boolean and (r->'data'->>'row_version')::int=2);
 -- Clear: the parsed legacy value shows again.
 r:=pg_temp.save(producer,one,'{"row_version":2,"changes":[{"key":"height_cm","action":"clear"},{"key":"hair_length","action":"set","value":"long"}]}','c10-key-0000000000004');
 perform pg_temp.ok('clear_falls_back',pg_temp.effective(r->'data','height_cm')->>'source'='facts_parse' and pg_temp.effective(r->'data','height_cm')->'value'='173'::jsonb);
 perform pg_temp.ok('archive_editable',pg_temp.effective(r->'data','hair_length')->>'source'='staff' and pg_temp.effective(r->'data','hair_length')->'value'='"long"'::jsonb);
 perform pg_temp.ok('archive_record_unchanged',(select hair_length from eps.candidate_attributes where candidate_id=one)=array['Long']);
 -- Validation.
 foreach e in array array[
  '{"row_version":3,"changes":[{"key":"height_cm","action":"set","value":300}]}',
  '{"row_version":3,"changes":[{"key":"height_cm","action":"set","value":180.55}]}',
  '{"row_version":3,"changes":[{"key":"age_years","action":"set","value":25}]}',
  '{"row_version":3,"changes":[{"key":"date_of_birth","action":"set","value":"2999-01-01"}]}',
  '{"row_version":3,"changes":[{"key":"date_of_birth","action":"set","value":"2001-02-30"}]}',
  '{"row_version":3,"changes":[{"key":"shoe_size","action":"set","value":{"system":"letter","value":"M"}}]}',
  '{"row_version":3,"changes":[{"key":"driving","action":"set","value":["manual","car_licence"]}]}',
  '{"row_version":3,"changes":[{"key":"hair_length","action":"set","value":"unknown"}]}',
  '{"row_version":3,"changes":[{"key":"occupation","action":"set","value":"  padded  "}]}',
  '{"row_version":3,"changes":[{"key":"skills","action":"set","value":[{"name":"Swimming"}]}]}',
  '{"row_version":3,"changes":[{"key":"nope","action":"set","value":1}]}',
  '{"row_version":3,"changes":[{"key":"height_cm","action":"clear"},{"key":"height_cm","action":"clear"}]}',
  '{"row_version":3,"changes":[{"key":"height_cm","action":"delete"}]}',
  '{"row_version":3,"changes":[]}',
  '{"row_version":3,"changes":[{"key":"height_cm","action":"clear"}],"extra":1}'] loop
  perform pg_temp.ok('invalid:'||md5(e),pg_temp.save_error(producer,one,e::jsonb,'c10-key-inv-'||md5(e)) like '%VALIDATION_FAILED%'
   or pg_temp.save_error(producer,one,e::jsonb,'c10-key-inv-'||md5(e)) ~ '(not valid|at most once|action must|Send row_version|cannot be in the future|needs the date|Unknown or read-only)',
   to_jsonb(pg_temp.save_error(producer,one,e::jsonb,'c10-key-inv-'||md5(e))));
 end loop;
 perform pg_temp.ok('valid_order_accepted',(pg_temp.save(producer,one,'{"row_version":3,"changes":[{"key":"driving","action":"set","value":["car_licence","manual"]}]}','c10-key-0000000000005')->>'changed')::boolean);
 -- Permissions and lifecycle.
 e:=pg_temp.save_error(viewer,one,'{"row_version":4,"changes":[{"key":"height_cm","action":"clear"}]}','c10-key-0000000000006');
 perform pg_temp.ok('viewer_cannot_write',e like '%not permitted%' or e like '%CAPABILITY_REQUIRED%',to_jsonb(e));
 e:=pg_temp.save_error(producer,archived,'{"row_version":1,"changes":[{"key":"height_cm","action":"set","value":170}]}','c10-key-0000000000007');
 perform pg_temp.ok('archived_not_editable',e like '%RESOURCE_NOT_FOUND%',to_jsonb(e));
 perform pg_temp.ok('anon_cannot_read',pg_temp.anon_error(format('select public.eps_get_candidate_profile(%L::uuid)',one))<>'NO_ERROR');
 perform pg_temp.ok('no_table_access',pg_temp.user_error(producer,'select count(*)::int::text::jsonb from eps.candidate_profile_values')<>'NO_ERROR');
 perform pg_temp.ok('unknown_candidate',pg_temp.user_error(viewer,format('select public.eps_get_candidate_profile(%L::uuid)','c1000000-0000-4000-8000-0000000000ff'))like '%RESOURCE_NOT_FOUND%');
 -- Grants: nothing PUBLIC, only the two RPCs for authenticated, no guest/version role.
 perform pg_temp.ok('no_public_execute',not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='eps' and p.proname like 'profile\_%'
   or p.proname in('eps_get_candidate_profile','eps_update_candidate_profile')) and has_function_privilege('public',p.oid,'execute')));
 perform pg_temp.ok('authenticated_surface',(select array_agg(p.proname::text order by p.proname) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where (n.nspname='eps' and p.proname like 'profile\_%' or p.proname like 'eps\_%candidate\_profile') and has_function_privilege('authenticated',p.oid,'execute'))
  =array['eps_get_candidate_profile','eps_update_candidate_profile']);
 perform pg_temp.ok('audit_written',exists(select 1 from eps.audit_events where action='profile.update' and resource_id=one));
 perform pg_temp.ok('duration_column',exists(select 1 from information_schema.columns where table_schema='eps' and table_name='candidate_media' and column_name='duration_ms'));
end$t$;

select json_build_object('result','passed','checks',(select count(*) from c10_result))::text;
rollback;
