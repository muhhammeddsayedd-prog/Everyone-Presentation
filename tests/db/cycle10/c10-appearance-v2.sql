-- Cycle 10 (m31) appearance taxonomy v2. Disposable replica only; synthetic people; rolled back. Setup, helpers and seed from the
-- cycle 7 A4 test; the job driver reports the prompt/taxonomy pair of the job's own configuration (or v1 when forced).
\set ON_ERROR_STOP on
begin;
-- The bare replica image has an older auth.users shape; eps.job_requester_active reads these Auth columns.
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz;

create temp table a4_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'A4_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into a4_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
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
exception when others then return sqlerrm;end$$;
create function pg_temp.anon_error(p_sql text) returns text language plpgsql as $$begin
 perform set_config('request.jwt.claims','{"role":"anon"}',true);execute 'set local role anon';execute p_sql;execute 'reset role';return 'NO_ERROR';
exception when others then return sqlerrm;end$$;
create function pg_temp.facets(p_user uuid,p_filters jsonb) returns jsonb language sql as $$select pg_temp.as_user(p_user,format('select public.eps_candidate_facets(%L::jsonb)',p_filters))->'data'$$;
create function pg_temp.facet_count(p_data jsonb,p_facet text,p_value text) returns bigint language sql as $$
 select coalesce((select (v->>'count')::bigint from jsonb_array_elements(p_data->'facets') f,jsonb_array_elements(f->'values') v where f->>'key'=p_facet and v->>'value'=p_value),0)$$;
create function pg_temp.facet_field(p_data jsonb,p_facet text,p_field text) returns bigint language sql as $$
 select (f->>p_field)::bigint from jsonb_array_elements(p_data->'facets') f where f->>'key'=p_facet$$;
-- Worker path: the existing service dispatchers (claim, input, asset access, event) exactly as the runtime calls them.
create function pg_temp.run_job(p_job uuid,p_people jsonb,p_in bigint,p_out bigint,p_category text default null) returns jsonb language plpgsql as $$
declare j eps.jobs;lease jsonb;input jsonb;media jsonb:='[]';ref jsonb;access jsonb;receipt jsonb;begin
 select * into j from eps.jobs where id=p_job;
 lease:=eps.claim_job_stage(jsonb_build_object('job_id',j.id,'stage','analyze_appearance','input_hash',j.input_hash,'workflow_execution_id','synthetic-n8n-1'));
 input:=eps.get_specs_stage_input(j.id,(lease->>'attempt_id')::uuid,lease->>'lease_token');
 if input->>'stage'<>'analyze_appearance' or input->>'candidate_id'<>j.resource_id::text then raise exception 'A4_INPUT_MISMATCH';end if;
 for ref in select value from jsonb_array_elements(input->'media') loop
  access:=eps.get_job_asset_access(jsonb_build_object('job_id',j.id,'attempt_id',lease->>'attempt_id','lease_token',lease->>'lease_token','asset_id',ref->>'asset_id'));
  if access->>'asset_id'<>ref->>'asset_id' or access->>'grant_token'!~'^[A-Za-z0-9_-]{43}$' then raise exception 'A4_ACCESS_MISMATCH';end if;
  media:=media||jsonb_build_array(jsonb_build_object('media_ref',ref->>'media_ref','asset_id',ref->>'asset_id',
   'media_category',coalesce(p_category,case when ref->>'source_kind'='frame' then 'video_frame' else 'portfolio_photo' end),
   'people_count',jsonb_array_length(p_people),'ambiguous',jsonb_array_length(p_people)>1,'quality_note',null,
   'people',(select coalesce(jsonb_agg(jsonb_build_object('person_index',n-1,'position_note',case when jsonb_array_length(p_people)>1 then 'person '||n else null end,'attributes',p) order by n),'[]')
     from jsonb_array_elements(p_people) with ordinality t(p,n))));
 end loop;
 receipt:=eps.record_job_event(jsonb_build_object('event_id',gen_random_uuid(),'job_id',j.id,'attempt_id',lease->>'attempt_id','lease_token',lease->>'lease_token','stage','analyze_appearance',
  'sequence',1,'event_type','succeeded','input_hash',j.input_hash,'result_schema','candidate-appearance-result.v1',
  'result',jsonb_build_object('schema_version','1.0','model','synthetic-model-2026','prompt_version',case when current_setting('c10.force_v1',true)='on' then 'appearance-v1' else j.input#>>'{configuration,prompt_version}' end,'taxonomy_version',case when current_setting('c10.force_v1',true)='on' then 'appearance-taxonomy.v1' else j.input#>>'{configuration,taxonomy_version}' end,
   'usage',jsonb_build_object('input_tokens',p_in,'output_tokens',p_out),'media',media)));
 return receipt;
end$$;
create function pg_temp.fail_job(p_job uuid,p_in bigint,p_out bigint) returns jsonb language plpgsql as $$declare j eps.jobs;lease jsonb;begin
 select * into j from eps.jobs where id=p_job;
 lease:=eps.claim_job_stage(jsonb_build_object('job_id',j.id,'stage','analyze_appearance','input_hash',j.input_hash));
 return eps.record_job_event(jsonb_build_object('event_id',gen_random_uuid(),'job_id',j.id,'attempt_id',lease->>'attempt_id','lease_token',lease->>'lease_token','stage','analyze_appearance',
  'sequence',1,'event_type','failed','input_hash',j.input_hash,'error',jsonb_build_object('code','PROCESSING_FAILED','message','Synthetic refusal.','details',
   jsonb_build_object('usage',jsonb_build_object('input_tokens',p_in,'output_tokens',p_out)),'retryable',false)));
end$$;
create function pg_temp.attr(p_value text,p_confidence text default 'high') returns jsonb language sql as $$select jsonb_build_object('value',p_value,'confidence',p_confidence,'evidence','Visible in the synthetic image.')$$;
create function pg_temp.obs(p_candidate uuid,p_attribute text,p_person int default 0) returns setof eps.candidate_observations language sql as $$
 select * from eps.candidate_observations where candidate_id=p_candidate and attribute=p_attribute and person_index=p_person order by media_id$$;
create function pg_temp.review(p_user uuid,p_observation uuid,p_body jsonb,p_key text) returns jsonb language sql as $$
 select pg_temp.as_user(p_user,format('select public.eps_review_candidate_observation(%L::uuid,%L::jsonb,%L)',p_observation,p_body,p_key))$$;

-- Seed (synthetic). Replica mode skips FK/trigger work for the canonical shells; m20 rows are created by m20 functions.
set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email)values
 ('a4000000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','a4-producer@example.invalid'),
 ('a4000000-0000-4000-8000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','a4-viewer@example.invalid');
insert into public.app_capability_grants(principal_id,capability,active)values
 ('a4000000-0000-4000-8000-000000000001','cast.read',true),('a4000000-0000-4000-8000-000000000001','cast.write',true),('a4000000-0000-4000-8000-000000000001','cast.review',true),
 ('a4000000-0000-4000-8000-000000000001','operations.read',true),('a4000000-0000-4000-8000-000000000002','cast.read',true);
insert into public.projects(id,name)values('a4000000-0000-4000-8000-0000000000a1','A4 synthetic project');
insert into public.project_memberships(project_id,principal_id,can_write,active)values('a4000000-0000-4000-8000-0000000000a1','a4000000-0000-4000-8000-000000000001',true,true);
insert into eps.workspaces(id,project_id)values('a4000000-0000-4000-8000-0000000000b1','a4000000-0000-4000-8000-0000000000a1');
insert into eps.candidates(id,casting_id,facts,source_kind,created_by,archived_at)
select ('a4000000-0000-4000-8000-0000000000c'||n)::uuid,'A4-SYN-'||n,jsonb_build_object('name',name,'casting_id','A4-SYN-'||n,'age_or_range',null,'stated_gender',gender,'height_measurements',null,
 'languages',langs,'accents','[]'::jsonb,'skills_experience',null,'city',city,'previous_projects_roles',null,'classification',null),'archive','a4000000-0000-4000-8000-000000000001',archived
from(values(1,'Synthetic One','Female','Dubai','["Arabic","English"]'::jsonb,null::timestamptz),(2,'Synthetic Two',null,'Dubai','["Arabic"]'::jsonb,null),
 (3,'Synthetic Three',null,'Cairo','[]'::jsonb,null),(4,'Synthetic Archived',null,'Dubai','[]'::jsonb,now()),(5,'Synthetic Five',null,'Abu Dhabi','[]'::jsonb,null))v(n,name,gender,city,langs,archived);
-- Photos: C1 one photo, C5 one photo. Frames: C3 two introduction tapes with one frame each.
insert into eps.media_assets(id,purpose,filename,bucket,object_key,mime_type,size_bytes,sha256,width,height,status,origin_workspace_id)
select ('a4000000-0000-4000-8000-0000000001'||k)::uuid,'candidate_photo',k||'.jpg','eps-candidate-photos','archive/'||k||'.jpg','image/jpeg',1000,repeat(k,32),400,500,'ready','a4000000-0000-4000-8000-0000000000b1'
from unnest(array['11','12','51','52']) k;
insert into eps.candidate_photos(id,candidate_id,position,asset_id,thumb_asset_id,width,height,source_key)values
 ('a4000000-0000-4000-8000-000000000211','a4000000-0000-4000-8000-0000000000c1',1,'a4000000-0000-4000-8000-000000000111','a4000000-0000-4000-8000-000000000112',400,500,'syn/1'),
 ('a4000000-0000-4000-8000-000000000251','a4000000-0000-4000-8000-0000000000c5',1,'a4000000-0000-4000-8000-000000000151','a4000000-0000-4000-8000-000000000152',400,500,'syn/5');
-- Archive look/nationality/country labels and identity-worded tags are seeded on purpose: they must stay attributed
-- profile labels and never become facet or search keys.
insert into eps.candidate_attributes(candidate_id,name_ar,talent_type,hair_colour,playing_age,tags,cover_photo_id,look,nationality,country,skin_tone)values
 ('a4000000-0000-4000-8000-0000000000c1','أَحْمَد',  'talent','{Black}','{"Age 25-34"}','{Dancer,"European Look",Khaleeji,"Model Look","Saudi Lookalikes",Utopian}','a4000000-0000-4000-8000-000000000211',
  'European Look','Utopian','Atlantis','Arab'),
 ('a4000000-0000-4000-8000-0000000000c2',null,'real_family','{Brown}','{}','{" DANCER ",رَقص,"Middle Eastern Look",Emirati,"مظهر خليجي",Atlantis}',null,'Middle Eastern Look',null,'Atlantis',null);
update eps.candidate_attributes set hair_length='{Long}' where candidate_id='a4000000-0000-4000-8000-0000000000c2';
insert into eps.media_assets(id,purpose,filename,bucket,object_key,mime_type,size_bytes,sha256,width,height,duration_ms,status,origin_workspace_id)values
 ('a4000000-0000-4000-8000-000000000301','candidate_video','t1.mp4','eps-candidate-assets','assets/t1/original.mp4','video/mp4',1000,repeat('c',64),640,360,5000,'ready','a4000000-0000-4000-8000-0000000000b1'),
 ('a4000000-0000-4000-8000-000000000302','candidate_video','t2.mp4','eps-candidate-assets','assets/t2/original.mp4','video/mp4',1000,repeat('d',64),640,360,5000,'ready','a4000000-0000-4000-8000-0000000000b1');
insert into eps.media_assets(id,purpose,filename,bucket,object_key,mime_type,size_bytes,sha256,width,height,status,origin_workspace_id,source_asset_id,producing_job_id,producing_attempt_id,output_stage,output_key,source_timestamp_ms)
select ('a4000000-0000-4000-8000-00000000031'||n)::uuid,'candidate_frame','frame-0.jpg','eps-candidate-outputs','jobs/x/attempts/y/f'||n||'.jpg','image/jpeg',900,repeat(n::text,64),640,360,'ready',
 'a4000000-0000-4000-8000-0000000000b1',('a4000000-0000-4000-8000-00000000030'||n)::uuid,gen_random_uuid(),gen_random_uuid(),'prepare_candidate','frame_0',1500*n from generate_series(1,2) n;
insert into eps.candidate_media(id,candidate_id,source_asset_id,selected_frame_asset_ids,source_position)
select ('a4000000-0000-4000-8000-00000000032'||n)::uuid,'a4000000-0000-4000-8000-0000000000c3',('a4000000-0000-4000-8000-00000000030'||n)::uuid,array[('a4000000-0000-4000-8000-00000000031'||n)::uuid],n from generate_series(1,2) n;
insert into eps.candidate_media_frames(candidate_media_id,asset_id)select ('a4000000-0000-4000-8000-00000000032'||n)::uuid,('a4000000-0000-4000-8000-00000000031'||n)::uuid from generate_series(1,2) n;
set local session_replication_role=origin;

select eps.refresh_candidate_projection(id) from eps.candidates where id::text like 'a4000000-%';
update eps.appearance_config set enabled=true,model='synthetic-model',input_usd_per_mtok=1,output_usd_per_mtok=4;
create function pg_temp.people(p_eye text,p_style text,p_piercings text) returns jsonb language sql as $$
 select jsonb_build_array((select jsonb_object_agg(k,pg_temp.attr('unknown','low')) from jsonb_object_keys(eps.appearance_vocabulary()) k)
  ||jsonb_build_object('eye_colour',pg_temp.attr(p_eye),'hair_style',pg_temp.attr(p_style),'piercings',pg_temp.attr(p_piercings)))$$;
create function pg_temp.people_v1() returns jsonb language sql as $$
 select jsonb_build_array((select jsonb_object_agg(k,pg_temp.attr('unknown','low')) from jsonb_object_keys(eps.appearance_vocabulary()) k where k not in('eye_colour','hair_style','piercings')))$$;

do $test$declare producer uuid:='a4000000-0000-4000-8000-000000000001';ws uuid:='a4000000-0000-4000-8000-0000000000b1';
 c1 uuid:='a4000000-0000-4000-8000-0000000000c1';c5 uuid:='a4000000-0000-4000-8000-0000000000c5';batch jsonb;job uuid;r jsonb;o eps.candidate_observations;p jsonb;err text;begin
 perform pg_temp.ok('vocabulary_v2',eps.appearance_vocabulary() ?& array['eye_colour','hair_style','piercings'] and eps.appearance_vocabulary()->'eye_colour' ? 'green');
 begin update eps.appearance_config set prompt_version='appearance-v2' where id;err:='NO_ERROR';exception when others then err:=sqlerrm;end;
 perform pg_temp.ok('version_pair_enforced',err like '%appearance_config_version_pair%',to_jsonb(err));
 update eps.appearance_config set prompt_version='appearance-v2',taxonomy_version='appearance-taxonomy.v2' where id;
 -- v2 batch: the job carries the v2 pair; a v2 result with the new attributes is applied.
 batch:=pg_temp.as_user(producer,format('select public.eps_start_enrichment_batch(%L::jsonb,%L)',jsonb_build_object('workspace_id',ws,'candidate_ids',jsonb_build_array(c1),'limit',1,'spend_cap_cents',100),'c10-v2-batch-00001'));
 select job_id into job from eps.enrichment_batch_items where batch_id=(batch#>>'{data,id}')::uuid;
 perform pg_temp.ok('job_v2_config',(select input#>>'{configuration,prompt_version}'='appearance-v2' and input#>>'{configuration,taxonomy_version}'='appearance-taxonomy.v2' from eps.jobs where id=job));
 r:=pg_temp.run_job(job,pg_temp.people('green','braids','present'),1000,200);
 perform pg_temp.ok('v2_applied',(select status from eps.jobs where id=job)='succeeded',r);
 select * into o from pg_temp.obs(c1,'eye_colour') limit 1;
 perform pg_temp.ok('new_attribute_observed',o.suggested_value='green' and o.status='suggested',to_jsonb(o));
 perform pg_temp.ok('media_v2',(select prompt_version from eps.candidate_observation_media where id=o.media_id)='appearance-v2');
 perform pg_temp.ok('suggestion_not_in_profile',not eps.profile_effective_values(c1) ? 'eye_colour');
 r:=pg_temp.review(producer,o.id,jsonb_build_object('row_version',o.row_version,'action','confirm'),'c10-v2-review-0001');
 p:=eps.profile_effective_values(c1);
 perform pg_temp.ok('confirmed_reaches_profile',p->'eye_colour'='"green"'::jsonb,p);
 perform pg_temp.ok('confirmed_reaches_library',(select 'eye_colour:green'=any(facet_keys) from eps.candidate_search_projection where candidate_id=c1));
 -- A v1 result for a v2 job is refused (the job names its own taxonomy).
 batch:=pg_temp.as_user(producer,format('select public.eps_start_enrichment_batch(%L::jsonb,%L)',jsonb_build_object('workspace_id',ws,'candidate_ids',jsonb_build_array(c5),'limit',1,'spend_cap_cents',100),'c10-v2-batch-00002'));
 select job_id into job from eps.enrichment_batch_items where batch_id=(batch#>>'{data,id}')::uuid;
 perform set_config('c10.force_v1','on',true);
 begin r:=pg_temp.run_job(job,pg_temp.people_v1(),100,20);err:=coalesce((select status from eps.jobs where id=job),'')||' '||coalesce(r::text,'');exception when others then err:=sqlerrm;end;
 perform set_config('c10.force_v1','',true);
 perform pg_temp.ok('v1_result_for_v2_job_refused',err not like 'succeeded%',to_jsonb(err));
 -- v1 still works end to end.
 update eps.appearance_config set prompt_version='appearance-v1',taxonomy_version='appearance-taxonomy.v1' where id;
 batch:=pg_temp.as_user(producer,format('select public.eps_start_enrichment_batch(%L::jsonb,%L)',jsonb_build_object('workspace_id',ws,'candidate_ids',jsonb_build_array(c5),'limit',1,'spend_cap_cents',100),'c10-v2-batch-00003'));
 select job_id into job from eps.enrichment_batch_items where batch_id=(batch#>>'{data,id}')::uuid;
 r:=pg_temp.run_job(job,pg_temp.people_v1(),100,20);
 perform pg_temp.ok('v1_still_applies',(select status from eps.jobs where id=job)='succeeded' and (select input#>>'{configuration,taxonomy_version}' from eps.jobs where id=job)='appearance-taxonomy.v1',r);
end$test$;
select json_build_object('result','passed','checks',(select count(*) from a4_result))::text;
rollback;
