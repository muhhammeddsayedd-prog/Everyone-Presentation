-- c18 library intake (20261217170000): Bring in cast from the Cast Library page. An internal uploader with no
-- project membership reserves tapes and photos without workspace_id (they go to the library home, the archive
-- workspace), the scan runs through the real stage path (controlled provider results, as cycle7/a1-upload-journey)
-- and saves the person with no project membership; outsiders and people without cast.upload are refused; the
-- uploader reads their own job; a library folder hand-over reads as "no project".
-- Needs the migration applied to a disposable replica whose library home project exists (development note in
-- tracking). Synthetic data only; rolled back; the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
set local search_path='';
grant usage on schema extensions to eps_candidate_stage_owner,eps_candidate_assets_owner,eps_jobs_owner;
create temp table c18_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'C18_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into c18_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_user uuid,p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub',p_user::text,true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);
 return r;
end$$;
create function pg_temp.fails(p_user uuid,p_sql text) returns text language plpgsql as $$begin
 perform pg_temp.as_user(p_user,p_sql);return null;
exception when others then execute 'reset role';return sqlerrm;
end$$;
create function pg_temp.u(p text) returns uuid language sql as $$ select ('c18c0000-0000-4000-8000-0000000000'||p)::uuid $$;
create function pg_temp.tape(p_name text,p_sha text,p_extra jsonb default '{}') returns text language sql as $$
 select format('select public.eps_reserve_candidate_upload(%L::jsonb,%L)',jsonb_build_object('purpose','candidate_video','filename',p_name,'mime_type','video/mp4',
  'size_bytes',1000,'sha256',repeat('a',64),'batch_id','c18c0000-0000-4000-8000-00000000ba01')||p_extra,'c18l-reserve-'||p_sha||md5(p_extra::text))
$$;
-- Controlled provider results, copied from cycle7/a1-upload-journey (silent video, no usable frames).
create function pg_temp.a1_claim(job uuid) returns jsonb language plpgsql as $$declare item eps.jobs;begin
 select * into strict item from eps.jobs where id=job;
 return eps.claim_job_stage(jsonb_build_object('job_id',item.id,'stage',item.stage,'input_hash',item.input_hash));
end $$;
create function pg_temp.a1_event(lease jsonb,payload jsonb,schema_name text) returns jsonb language sql as $$
 select jsonb_build_object('event_id',gen_random_uuid(),'job_id',lease->'job_id','attempt_id',lease->'attempt_id','lease_token',lease->'lease_token',
  'stage',lease->'stage','sequence',1,'event_type','succeeded','input_hash',lease#>'{input,input_hash}','result',payload,'result_schema',schema_name)
$$;
-- Controlled provider results: a silent video with no usable frames (manual profile path).
create function pg_temp.a1_process(job uuid) returns jsonb language plpgsql as $$
declare lease jsonb;receipt jsonb;asset uuid;apply_event jsonb;begin
 select input_asset_id into asset from eps.jobs where id=job;
 lease:=pg_temp.a1_claim(job);receipt:=eps.record_job_event(pg_temp.a1_event(lease,jsonb_build_object('source_asset_id',asset,'source_sha256',repeat('a',64),'probe',jsonb_build_object('duration_ms',1000,'width',640,'height',480,'rotation_degrees',0,'frame_rate',25,'video_codec','h264','audio_codec',null,'has_audio',false,'container','mp4','source_start_ms',0),
  'audio_chunks','[]'::jsonb,'sampled_frames','[]'::jsonb,'warnings','["NO_AUDIO"]'::jsonb,'implementation_version','video-preparation.v1','ffmpeg_version','synthetic-sql-metadata-fixture'),'media-preparation.v1'));
 if receipt->>'job_status'<>'queued' then raise exception 'A1_FAIL prepare %',receipt;end if;
 lease:=pg_temp.a1_claim(job);receipt:=eps.record_job_event(pg_temp.a1_event(lease,jsonb_build_object('source_asset_id',asset,'transcript_asset',null,'original_transcript',null,'languages','[]'::jsonb,'segment_count',0,'timestamp_precision','chunk','missing_transcript_reason','NO_INTELLIGIBLE_AUDIO','provider_metadata','[]'::jsonb),'candidate-transcript-stage.v1'));
 if receipt->>'job_status'<>'queued' then raise exception 'A1_FAIL transcribe %',receipt;end if;
 lease:=pg_temp.a1_claim(job);receipt:=eps.record_job_event(pg_temp.a1_event(lease,jsonb_build_object('source_asset_id',asset,'result',null,'manual_profile_required',true,'provider_metadata',null),'candidate-extraction-stage.v1'));
 if receipt->>'job_status'<>'queued' then raise exception 'A1_FAIL extract %',receipt;end if;
 lease:=pg_temp.a1_claim(job);receipt:=eps.record_job_event(pg_temp.a1_event(lease,jsonb_build_object('schema_version','1.0','source_asset_id',asset,'selected_frames','[]'::jsonb,'insufficient_frames_reason','No real source frames were prepared; manual material selection remains available.','selection_method','no_frames','metadata',null),'frame-selection-stage.v1'));
 if receipt->>'job_status'<>'queued' then raise exception 'A1_FAIL select % %',receipt,(select error from eps.jobs where id=job);end if;
 lease:=pg_temp.a1_claim(job);apply_event:=pg_temp.a1_event(lease,jsonb_build_object('source_asset_id',asset),'candidate-application.v1');
 receipt:=eps.record_job_event(apply_event);
 if receipt->>'job_status'<>'succeeded' then raise exception 'A1_FAIL apply %',receipt;end if;
 -- A duplicate callback (worker retry after an uncertain acknowledgement) is inert.
 receipt:=eps.record_job_event(apply_event);
 if receipt->'duplicate'<>'true'::jsonb then raise exception 'A1_FAIL duplicate apply %',receipt;end if;
 return apply_event;
end $$;

-- Users: li internal uploader (no project membership anywhere); lo internal without cast.upload; ex outside the
-- company with the same capabilities as li; pm a member of a normal project (project path unchanged).
set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email) select pg_temp.u(x),'00000000-0000-0000-0000-000000000000','authenticated','authenticated','c18l-'||x||'@example.invalid'
 from unnest(array['a1','a2','a3','a4']) x;
insert into public.app_capability_grants(principal_id,capability) select pg_temp.u(p),c from unnest(array['a1','a3','a4']) p,
 unnest(array['cast.read','cast.write','cast.upload','projects.read','workspaces.read','workspaces.write']) c;
insert into public.app_capability_grants(principal_id,capability) select pg_temp.u('a2'),c from unnest(array['cast.read','cast.write','projects.read','workspaces.read','workspaces.write']) c;
insert into eps.org_members(principal_id,domain) values(pg_temp.u('a1'),'example.invalid'),(pg_temp.u('a2'),'example.invalid'),(pg_temp.u('a4'),'example.invalid');
insert into eps.external_principals(principal_id,first_invitation_id,capabilities_granted) values(pg_temp.u('a3'),gen_random_uuid(),'{}');
insert into public.projects(id,name) values('c18c0000-0000-4000-8000-00000000c001','C18 library test project');
insert into eps.workspaces(id,project_id) values('c18c0000-0000-4000-8000-00000000d001','c18c0000-0000-4000-8000-00000000c001');
insert into public.project_memberships(project_id,principal_id,can_write,active) values('c18c0000-0000-4000-8000-00000000c001',pg_temp.u('a4'),true,true);
set local session_replication_role=origin;
insert into eps.candidate_asset_config(id,enabled,transcription_model,extraction_model) values(true,true,'synthetic-transcription-model','synthetic-extraction-model')
 on conflict (id) do update set enabled=true,transcription_model=excluded.transcription_model,extraction_model=excluded.extraction_model,english_transcript_version=null;

do $$declare home uuid:=eps.cast_library_home();r jsonb;c jsonb;e text;before_rev bigint;job uuid;res jsonb;person uuid;st jsonb;t jsonb;begin
 perform pg_temp.ok('home_set',home is not null and not exists(select 1 from public.project_memberships m join eps.workspaces w on w.project_id=m.project_id
  where w.id=home and m.principal_id in(pg_temp.u('a1'),pg_temp.u('a2'),pg_temp.u('a3'),pg_temp.u('a4'))));
 select draft_revision into before_rev from eps.workspaces where id=home;

 -- A tape without workspace_id goes to the library home, for an internal uploader who is in no project.
 r:=pg_temp.as_user(pg_temp.u('a1'),pg_temp.tape('Synthetic Library Person.mp4','1'));
 perform pg_temp.ok('tape_reserved_home',r->>'workspace_id'=home::text and (select origin_workspace_id from eps.media_assets where id=(r#>>'{asset,id}')::uuid)=home,r);
 c:=pg_temp.as_user(pg_temp.u('a1'),format('select public.eps_complete_candidate_upload(%L,%L::jsonb,%L)',r->>'upload_id','{"actual_size_bytes":1000,"start_processing":true}','c18l-complete-0001'));
 job:=(c->>'processing_job_id')::uuid;
 perform pg_temp.ok('scan_queued',(select workspace_id=home and kind='candidate_scan' and requested_by=pg_temp.u('a1') from eps.jobs where id=job),c);
 -- The scan runs through every stage and saves the person without any project.
 res:=pg_temp.a1_process(job);
 t:=pg_temp.as_user(pg_temp.u('a1'),format('select public.eps_get_job(%L)',job));
 perform pg_temp.ok('own_job_readable',t->>'status'='succeeded' and t#>>'{candidate_result,candidate_outcome}'='created'
  and t#>>'{candidate_result,membership_outcome}'='not_requested' and t#>'{candidate_result,workspace_candidate_id}'='null'::jsonb,t->'candidate_result');
 person:=(t#>>'{candidate_result,candidate_id}')::uuid;
 perform pg_temp.ok('no_project_cast',not exists(select 1 from eps.workspace_candidates where workspace_id=home and candidate_id=person)
  and (select draft_revision from eps.workspaces where id=home)=before_rev and exists(select 1 from eps.candidate_media where candidate_id=person));
 e:=pg_temp.fails(pg_temp.u('a2'),format('select public.eps_get_job(%L)',job));
 perform pg_temp.ok('others_job_hidden',e='RESOURCE_NOT_FOUND',to_jsonb(e));

 -- A second tape for that person (what Bring in cast sends for a known person).
 r:=pg_temp.as_user(pg_temp.u('a1'),pg_temp.tape('Synthetic Library Person 2.mp4','2',jsonb_build_object('candidate_id',person)));
 c:=pg_temp.as_user(pg_temp.u('a1'),format('select public.eps_complete_candidate_upload(%L,%L::jsonb,%L)',r->>'upload_id','{"actual_size_bytes":1000,"start_processing":true}','c18l-complete-0002'));
 perform pg_temp.a1_process((c->>'processing_job_id')::uuid);
 t:=pg_temp.as_user(pg_temp.u('a1'),format('select public.eps_get_job(%L)',c->>'processing_job_id'));
 perform pg_temp.ok('known_tape_added',t#>>'{candidate_result,candidate_id}'=person::text and t#>>'{candidate_result,candidate_outcome}'='tape_added'
  and t#>>'{candidate_result,membership_outcome}'='not_requested' and (select count(*) from eps.candidate_media where candidate_id=person)=2
  and not exists(select 1 from eps.workspace_candidates where workspace_id=home),t->'candidate_result');

 -- The batch status lists both tapes.
 st:=pg_temp.as_user(pg_temp.u('a1'),format('select public.eps_cast_intake_status(%L)','c18c0000-0000-4000-8000-00000000ba01'));
 perform pg_temp.ok('status_lists_tapes',jsonb_array_length(st->'tapes')=2,st);

 -- A photo without workspace_id goes to the library home too.
 r:=pg_temp.as_user(pg_temp.u('a1'),format('select public.eps_reserve_candidate_photo_upload(%L::jsonb,%L)',jsonb_build_object('candidate_id',person,
  'filename','Batch/Female/Synthetic Library Person/IMG_0001.jpg','size_bytes',200000,'sha256',repeat('c',64),'width',1200,'height',1600,
  'thumb_size_bytes',20000,'thumb_sha256',repeat('d',64),'thumb_width',300,'thumb_height',400),'c18l-photo-0001'));
 perform pg_temp.ok('photo_reserved_home',r->>'workspace_id'=home::text and r->>'status'='open',r);

 -- Refused: internal without cast.upload; outside the company (even with the capabilities).
 e:=pg_temp.fails(pg_temp.u('a2'),pg_temp.tape('Refused.mp4','3'));
 perform pg_temp.ok('no_upload_right_refused',e in('RESOURCE_NOT_FOUND','CAPABILITY_REQUIRED'),to_jsonb(e));
 e:=pg_temp.fails(pg_temp.u('a3'),pg_temp.tape('Refused.mp4','4'));
 perform pg_temp.ok('outsider_refused',e='RESOURCE_NOT_FOUND',to_jsonb(e));
 e:=pg_temp.fails(pg_temp.u('a3'),format('select public.eps_reserve_candidate_photo_upload(%L::jsonb,%L)',jsonb_build_object('candidate_id',person,
  'filename','x.jpg','size_bytes',200,'sha256',repeat('e',64),'width',12,'height',16,'thumb_size_bytes',20,'thumb_sha256',repeat('f',64),'thumb_width',3,'thumb_height',4),'c18l-photo-0002'));
 perform pg_temp.ok('outsider_photo_refused',e='RESOURCE_NOT_FOUND',to_jsonb(e));

 -- Project uploads are unchanged: a member's tape into a project joins that project's cast.
 r:=pg_temp.as_user(pg_temp.u('a4'),pg_temp.tape('Project Person.mp4','5',jsonb_build_object('workspace_id','c18c0000-0000-4000-8000-00000000d001')));
 c:=pg_temp.as_user(pg_temp.u('a4'),format('select public.eps_complete_candidate_upload(%L,%L::jsonb,%L)',r->>'upload_id','{"actual_size_bytes":1000,"start_processing":true}','c18l-complete-0005'));
 perform pg_temp.a1_process((c->>'processing_job_id')::uuid);
 t:=pg_temp.as_user(pg_temp.u('a4'),format('select public.eps_get_job(%L)',c->>'processing_job_id'));
 perform pg_temp.ok('project_path_unchanged',t#>>'{candidate_result,membership_outcome}'='added' and t#>>'{candidate_result,workspace_candidate_id}' is not null,t->'candidate_result');
 -- Naming the library home explicitly does not let someone outside the company in.
 e:=pg_temp.fails(pg_temp.u('a3'),pg_temp.tape('Named home.mp4','6',jsonb_build_object('workspace_id',home)));
 perform pg_temp.ok('outsider_named_home_refused',e='RESOURCE_NOT_FOUND',to_jsonb(e));

 -- A folder hand-over for Claude without a project is a library ticket.
 t:=pg_temp.as_user(pg_temp.u('a1'),format('select public.eps_create_cast_intake_ticket(null,%L)',repeat('9',64)));
 perform pg_temp.ok('library_ticket',t ? 'workspace_id' and t->'workspace_id'='null'::jsonb
  and (select workspace_id from eps.cast_intake_tickets where id=(t->>'ticket_id')::uuid)=home,t);
 t:=pg_temp.as_user(pg_temp.u('a4'),format('select public.eps_create_cast_intake_ticket(%L,%L)','c18c0000-0000-4000-8000-00000000d001',repeat('8',64)));
 perform pg_temp.ok('project_ticket_unchanged',t->>'workspace_id'='c18c0000-0000-4000-8000-00000000d001',t);
 e:=pg_temp.fails(pg_temp.u('a3'),format('select public.eps_create_cast_intake_ticket(null,%L)',repeat('7',64)));
 perform pg_temp.ok('outsider_ticket_refused',e='RESOURCE_NOT_FOUND',to_jsonb(e));

 perform pg_temp.ok('no_anon',not has_function_privilege('anon','eps.cast_library_home()','execute') and not has_function_privilege('authenticated','eps.cast_library_home_is(uuid)','execute'));
end $$;
select jsonb_object_agg(key,value) from c18_result;
rollback;
