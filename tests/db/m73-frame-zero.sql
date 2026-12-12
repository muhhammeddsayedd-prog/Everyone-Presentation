-- m73 frame zero: synthetic metadata-only behaviour test. Run after the migration inside one transaction that is rolled
-- back (see tools/m73-rehearse.sh). Creates no real bytes, faces or provider calls.
set local role postgres;
insert into auth.users(id,is_anonymous,deleted_at,banned_until) values('73100000-0000-4000-8000-000000000001',false,null,null);
insert into public.app_capability_grants(principal_id,capability)
 select '73100000-0000-4000-8000-000000000001'::uuid,value from unnest(array['cast.read','cast.upload','cast.write']) value;
insert into public.projects(id,name) values('73000000-0000-4000-8000-000000000001','Synthetic frame zero project');
insert into eps.workspaces(id,project_id) values('73200000-0000-4000-8000-000000000001','73000000-0000-4000-8000-000000000001');
-- Two people: P1 (archive photo, two tapes), P2 (one tape, no photo).
insert into eps.candidates(id,facts,casting_id,source_kind,created_by)
 select id::uuid,jsonb_build_object('name',name,'casting_id',cid,'age_or_range',null,'stated_gender',null,'height_measurements',null,'languages','[]'::jsonb,'accents','[]'::jsonb,
   'skills_experience',null,'city',null,'previous_projects_roles',null,'classification',null),cid,'manual','73100000-0000-4000-8000-000000000001'
 from (values('73300000-0000-4000-8000-000000000001','Synthetic One','EPS-M73-ONE'),('73300000-0000-4000-8000-000000000002','Synthetic Two','EPS-M73-TWO')) v(id,name,cid);
insert into eps.media_assets(id,origin_workspace_id,purpose,filename,mime_type,bucket,object_key,size_bytes,sha256,status,width,height,duration_ms)
 select id::uuid,'73200000-0000-4000-8000-000000000001','candidate_video',id||'.mp4','video/mp4','eps-candidate-assets','assets/'||id||'/original.mp4',1000,repeat(h,64),'ready',640,480,20000
 from (values('73400000-0000-4000-8000-000000000001','1'),('73400000-0000-4000-8000-000000000002','2'),('73400000-0000-4000-8000-000000000003','3')) v(id,h);
insert into eps.media_assets(id,origin_workspace_id,purpose,filename,mime_type,bucket,object_key,size_bytes,sha256,status,width,height)
 select id::uuid,'73200000-0000-4000-8000-000000000001','candidate_photo',id||'.jpg','image/jpeg','eps-candidate-photos','photos/'||id||'.jpg',1000,repeat(h,64),'ready',800,480
 from (values('73400000-0000-4000-8000-000000000011','a'),('73400000-0000-4000-8000-000000000012','b'),('73400000-0000-4000-8000-000000000013','c'),('73400000-0000-4000-8000-000000000014','d')) v(id,h);
insert into eps.candidate_photos(id,candidate_id,position,asset_id,thumb_asset_id,width,height,source_key) values
 ('73600000-0000-4000-8000-000000000001','73300000-0000-4000-8000-000000000001',1,'73400000-0000-4000-8000-000000000011','73400000-0000-4000-8000-000000000012',800,480,'m73/1'),
 ('73600000-0000-4000-8000-000000000002','73300000-0000-4000-8000-000000000001',2,'73400000-0000-4000-8000-000000000013','73400000-0000-4000-8000-000000000014',800,480,'m73/2');
insert into eps.candidate_attributes(candidate_id,cover_photo_id) values('73300000-0000-4000-8000-000000000001','73600000-0000-4000-8000-000000000001');
-- P1: older tape M1, newer tape M2. P2: tape M3.
insert into eps.candidate_media(id,candidate_id,source_asset_id,created_at) values
 ('73500000-0000-4000-8000-000000000001','73300000-0000-4000-8000-000000000001','73400000-0000-4000-8000-000000000001','2026-01-01'),
 ('73500000-0000-4000-8000-000000000002','73300000-0000-4000-8000-000000000001','73400000-0000-4000-8000-000000000002','2026-06-01'),
 ('73500000-0000-4000-8000-000000000003','73300000-0000-4000-8000-000000000002','73400000-0000-4000-8000-000000000003','2026-06-01');
-- Five project rows of P1 in five projects would need five workspaces; one workspace per row keeps the unique key happy.
insert into public.projects(id,name) select ('73000000-0000-4000-8000-00000000000'||n)::uuid,'Synthetic '||n from generate_series(2,6) n;
insert into eps.workspaces(id,project_id) select ('73200000-0000-4000-8000-00000000000'||n)::uuid,('73000000-0000-4000-8000-00000000000'||n)::uuid from generate_series(2,6) n;
insert into eps.workspace_candidates(id,workspace_id,candidate_id,availability,portrait_asset_id,portrait_source,portrait_crop,media_selection_state) values
 -- A: default cover photo -> switches
 ('73700000-0000-4000-8000-000000000001','73200000-0000-4000-8000-000000000001','73300000-0000-4000-8000-000000000001','a','73400000-0000-4000-8000-000000000011','photo',null,'pinned'),
 -- B: hand-picked second photo -> stays
 ('73700000-0000-4000-8000-000000000002','73200000-0000-4000-8000-000000000002','73300000-0000-4000-8000-000000000001','b','73400000-0000-4000-8000-000000000013','photo',null,'pinned'),
 -- C: cover photo framed by hand -> stays
 ('73700000-0000-4000-8000-000000000003','73200000-0000-4000-8000-000000000003','73300000-0000-4000-8000-000000000001','c','73400000-0000-4000-8000-000000000011','photo','{"focal_x":0.5,"focal_y":0.3}','pinned'),
 -- D: unset (follows the default) -> stays
 ('73700000-0000-4000-8000-000000000004','73200000-0000-4000-8000-000000000004','73300000-0000-4000-8000-000000000001','d',null,null,null,'unset'),
 -- E: pinned with no picture -> switches, gains the tape
 ('73700000-0000-4000-8000-000000000005','73200000-0000-4000-8000-000000000005','73300000-0000-4000-8000-000000000001','e',null,null,null,'pinned'),
 -- F: intentionally empty -> stays
 ('73700000-0000-4000-8000-000000000006','73200000-0000-4000-8000-000000000006','73300000-0000-4000-8000-000000000001','f',null,null,null,'intentionally_empty');
update eps.frame_extraction_config set enabled=true,native_image_id='sha256:'||repeat('e',64) where id;

do $t$declare r jsonb;n integer;at timestamptz;d jsonb;begin
 -- Before any 0:00 frame: defaults unchanged (cover photo), library sends no frame (person has a photo).
 d:=eps.cast_default_media('73300000-0000-4000-8000-000000000001');
 if d->>'portrait_source'<>'photo' or d->>'portrait_asset_id'<>'73400000-0000-4000-8000-000000000011' or d->>'selected_candidate_media_id'<>'73500000-0000-4000-8000-000000000002' then raise exception 'T1 default before: %',d;end if;
 if eps.cast_library_dto_cycle7('73300000-0000-4000-8000-000000000001',null,null,false)->>'portrait_frame_asset_id' is not null then raise exception 'T1 library frame before';end if;

 -- Backfill: one job per person, newest tape only, spaced dispatch, attributed to the principal.
 r:=eps.frame_zero_backfill('73100000-0000-4000-8000-000000000001',10,8000);
 if (r->>'created')::int<>2 then raise exception 'T2 created: %',r;end if;
 if exists(select 1 from eps.jobs where correlation_id like 'frames-zero:%' and resource_id='73500000-0000-4000-8000-000000000001') then raise exception 'T2 older tape queued';end if;
 select count(*) into n from eps.jobs j join eps.frame_extraction_requests q on q.job_id=j.id join eps.outbox_events o on o.job_id=j.id
  where j.correlation_id like 'frames-zero:%' and j.kind='frame_extract' and j.stage='extract_frames' and j.status='queued' and j.input->'timestamps_ms'='[0]'
   and j.requested_by='73100000-0000-4000-8000-000000000001' and o.status='pending' and o.available_at>clock_timestamp()+interval '7 seconds';
 if n<>2 then raise exception 'T2 job shape %',n;end if;
 if (select max(o.available_at)-min(o.available_at) from eps.outbox_events o join eps.jobs j on j.id=o.job_id where j.correlation_id like 'frames-zero:%')<interval '7 seconds' then raise exception 'T2 spacing';end if;
 -- second call: nothing new (dedupe), schedule continues
 r:=eps.frame_zero_backfill('73100000-0000-4000-8000-000000000001',10,8000);
 if (r->>'created')::int<>0 then raise exception 'T3 dedupe: %',r;end if;
end$t$;

-- The worker's apply step stores the 0:00 frame of P1's newest tape (same rows apply_frame_extraction writes).
-- an older-tape 0:00 frame and a 3 s frame too, to prove only the newest tape's 0:00 counts
insert into eps.media_assets(id,origin_workspace_id,purpose,filename,mime_type,bucket,object_key,size_bytes,sha256,status,width,height,source_asset_id,source_timestamp_ms,producing_job_id,producing_attempt_id,output_stage,output_key)
 select v.id::uuid,'73200000-0000-4000-8000-000000000001','candidate_frame',v.id||'.jpg','image/jpeg','eps-candidate-outputs','frames/'||v.id||'.jpg',1000,repeat(v.h,64),'ready',640,480,v.src::uuid,v.ts,
  (select id from eps.jobs where correlation_id like 'frames-zero:%' and resource_id='73500000-0000-4000-8000-000000000002'),'73800000-0000-4000-8000-000000000001','extract_frames','frame_'||v.h
 from (values('73400000-0000-4000-8000-000000000021','f','73400000-0000-4000-8000-000000000002',0),
             ('73400000-0000-4000-8000-000000000022','9','73400000-0000-4000-8000-000000000001',0),
             ('73400000-0000-4000-8000-000000000023','8','73400000-0000-4000-8000-000000000002',3000)) v(id,h,src,ts);
insert into eps.candidate_media_frames(candidate_media_id,asset_id) values('73500000-0000-4000-8000-000000000002','73400000-0000-4000-8000-000000000023');
do $t$begin
 if (select portrait_source from eps.workspace_candidates where id='73700000-0000-4000-8000-000000000001')<>'photo' then raise exception 'T4 a 3 s frame switched pictures';end if;
end$t$;
insert into eps.candidate_media_frames(candidate_media_id,asset_id) values('73500000-0000-4000-8000-000000000001','73400000-0000-4000-8000-000000000022');
do $t$begin
 if eps.frame_zero_asset('73300000-0000-4000-8000-000000000001') is not null then raise exception 'T5 older tape 0:00 counted';end if;
 if (select portrait_source from eps.workspace_candidates where id='73700000-0000-4000-8000-000000000001')<>'photo' then raise exception 'T5 older tape switched pictures';end if;
end$t$;
insert into eps.candidate_media_frames(candidate_media_id,asset_id) values('73500000-0000-4000-8000-000000000002','73400000-0000-4000-8000-000000000021');

do $t$declare d jsonb;zero constant uuid:='73400000-0000-4000-8000-000000000021';begin
 if eps.frame_zero_asset('73300000-0000-4000-8000-000000000001') is distinct from zero then raise exception 'T6 frame_zero_asset';end if;
 -- A and E switched, with row_version bumped; E gained the tape.
 if (select count(*) from eps.workspace_candidates where id in('73700000-0000-4000-8000-000000000001','73700000-0000-4000-8000-000000000005')
   and portrait_asset_id=zero and portrait_source='frame' and row_version=2 and media_selection_state='pinned')<>2 then raise exception 'T6 switched rows';end if;
 if (select selected_candidate_media_id from eps.workspace_candidates where id='73700000-0000-4000-8000-000000000005') is distinct from '73500000-0000-4000-8000-000000000002' then raise exception 'T6 E tape';end if;
 -- B, C, D, F untouched.
 if exists(select 1 from eps.workspace_candidates where id in('73700000-0000-4000-8000-000000000002','73700000-0000-4000-8000-000000000003',
   '73700000-0000-4000-8000-000000000004','73700000-0000-4000-8000-000000000006') and (row_version<>1 or portrait_asset_id is not distinct from zero)) then raise exception 'T6 hand-picked rows changed';end if;
 if not exists(select 1 from eps.audit_events where action='cast.frame_zero_picture' and resource_id='73300000-0000-4000-8000-000000000001') then raise exception 'T6 audit';end if;
 -- New defaults and Library card.
 d:=eps.cast_default_media('73300000-0000-4000-8000-000000000001');
 if d->>'portrait_source'<>'frame' or (d->>'portrait_asset_id')::uuid<>zero then raise exception 'T7 default: %',d;end if;
 d:=eps.cast_library_dto_cycle7('73300000-0000-4000-8000-000000000001',null,null,false);
 if (d->>'portrait_frame_asset_id')::uuid is distinct from zero or d->'portrait_photo' is null then raise exception 'T7 library: %',d;end if;
 -- A second 0:00 frame (a later re-run) never re-switches a row that already shows the 0:00 frame.
 if eps.frame_zero_switch_projects('73300000-0000-4000-8000-000000000001')<>0 then raise exception 'T8 idempotent switch';end if;
end$t$;

-- Opening a person in the app (as that user) asks for the newest tape's 0:00 frame, available now; never twice.
do $t$declare r jsonb;begin
 delete from eps.outbox_events where job_id in(select id from eps.jobs where correlation_id like 'frames-zero:%' and resource_id='73500000-0000-4000-8000-000000000003');
 delete from eps.frame_extraction_requests where job_id in(select id from eps.jobs where correlation_id like 'frames-zero:%' and resource_id='73500000-0000-4000-8000-000000000003');
 delete from eps.audit_events where request_id in(select correlation_id from eps.jobs where correlation_id like 'frames-zero:%' and resource_id='73500000-0000-4000-8000-000000000003');
 delete from eps.jobs where correlation_id like 'frames-zero:%' and resource_id='73500000-0000-4000-8000-000000000003';
end$t$;
select set_config('request.jwt.claim.sub','73100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"73100000-0000-4000-8000-000000000001","role":"authenticated"}',true);
set local role authenticated;
select public.eps_request_auto_frames('73300000-0000-4000-8000-000000000002') is not null;
select public.eps_request_auto_frames('73300000-0000-4000-8000-000000000002') is not null;
reset role;
do $t$declare n integer;begin
 select count(*) into n from eps.jobs j join eps.outbox_events o on o.job_id=j.id where j.correlation_id like 'frames-zero:%' and j.resource_id='73500000-0000-4000-8000-000000000003'
  and j.requested_by='73100000-0000-4000-8000-000000000001' and o.available_at<=clock_timestamp();
 if n<>1 then raise exception 'T9 open-a-person 0:00 job count %',n;end if;
 -- Privileges: nobody but postgres starts the backfill; app roles cannot call the internals directly.
 if has_function_privilege('authenticated','eps.frame_zero_backfill(uuid,integer,integer)','EXECUTE')
 or has_function_privilege('authenticated','eps.frame_zero_enqueue(uuid,uuid,timestamptz)','EXECUTE')
 or has_function_privilege('authenticated','eps.frame_zero_switch_projects(uuid)','EXECUTE')
 or has_function_privilege('service_role','eps.frame_zero_backfill(uuid,integer,integer)','EXECUTE') then raise exception 'T10 privileges';end if;
 raise notice 'M73_FRAME_ZERO_TESTS_PASSED';
end$t$;
