-- c18 Bring in cast: people upload profile photos (original + thumbnail) to a profile through a reservation; the
-- photos bucket accepts exactly the reserved objects; completion appends the photo and indexes its perceptual hash;
-- an intake batch reports its uploads. Needs storage.objects.metadata (development/c18/fresh-replica.sh adds it to the stub). Disposable replica only (development/c18/fresh-replica.sh). Synthetic data only;
-- rolled back; the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
create temp table c18_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'C18_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into c18_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_user uuid,p_sql text,p_headers jsonb default '{}') returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub',p_user::text,true);
 perform set_config('request.headers',p_headers::text,true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);perform set_config('request.headers','',true);
 return r;
end$$;
create function pg_temp.fails(p_user uuid,p_sql text) returns text language plpgsql as $$begin
 perform pg_temp.as_user(p_user,p_sql);return null;
exception when others then execute 'reset role';return sqlerrm;
end$$;
-- Users: aa uploads; bb reads only; cc is a member who cannot upload; dd is outside the company.
create function pg_temp.u(p text) returns uuid language sql as $$ select ('c18b0000-0000-4000-8000-0000000000'||p)::uuid $$;
create function pg_temp.reserve(p_user uuid,p_input jsonb,p_key text default null) returns text language sql as $$
 select format('select public.eps_reserve_candidate_photo_upload(%L::jsonb,%L)',p_input,coalesce(p_key,md5(p_input::text)))
$$;
create function pg_temp.photo(p_person text,p_sha text,p_extra jsonb default '{}') returns jsonb language sql as $$
 select jsonb_build_object('workspace_id','c18b0000-0000-4000-8000-00000000d001','candidate_id','c18b0000-0000-4000-8000-0000000001'||p_person,
  'batch_id','c18b0000-0000-4000-8000-00000000ba01','filename','Batch/Female/Synthetic Person/IMG_0001.jpg','size_bytes',200000,'sha256',repeat(p_sha,64),
  'width',1200,'height',1600,'thumb_size_bytes',20000,'thumb_sha256',repeat('f',63)||p_sha,'thumb_width',300,'thumb_height',400,'perceptual_hash','0123456789abcdef')||p_extra
$$;

set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email) select pg_temp.u(x),'00000000-0000-0000-0000-000000000000','authenticated','authenticated','c18-'||x||'@example.invalid'
 from unnest(array['aa','bb','cc','dd']) x;
insert into public.app_capability_grants(principal_id,capability) select pg_temp.u('aa'),c from unnest(array['cast.read','cast.write','cast.upload','projects.read','workspaces.read','workspaces.write'])c;
insert into public.app_capability_grants(principal_id,capability) select pg_temp.u('bb'),c from unnest(array['cast.read','projects.read','workspaces.read'])c;
insert into public.app_capability_grants(principal_id,capability) select pg_temp.u('cc'),c from unnest(array['cast.read','projects.read','workspaces.read','workspaces.write'])c;
insert into public.app_capability_grants(principal_id,capability) select pg_temp.u('dd'),c from unnest(array['cast.read','cast.upload','projects.read','workspaces.read','workspaces.write'])c;
insert into eps.external_principals(principal_id,first_invitation_id,capabilities_granted) values(pg_temp.u('dd'),gen_random_uuid(),'{}');
insert into public.projects(id,name) values('c18b0000-0000-4000-8000-00000000c001','C18 photo project'),('c18b0000-0000-4000-8000-00000000c002','C18 other project');
insert into eps.workspaces(id,project_id,draft_revision) values('c18b0000-0000-4000-8000-00000000d001','c18b0000-0000-4000-8000-00000000c001',1),
 ('c18b0000-0000-4000-8000-00000000d002','c18b0000-0000-4000-8000-00000000c002',1);
insert into public.project_memberships(project_id,principal_id,can_write,active) select 'c18b0000-0000-4000-8000-00000000c001',pg_temp.u(x),true,true from unnest(array['aa','bb','cc','dd']) x;
-- People: 01 active (one photo already, position 1); 02 archived; 03 active, in the project (so the outsider may add to them).
insert into eps.candidates(id,casting_id,facts,source_kind,created_by)
select ('c18b0000-0000-4000-8000-0000000001'||n)::uuid,'C18B-'||n,jsonb_build_object('name','Synthetic Person '||n),'manual',pg_temp.u('aa') from unnest(array['01','02','03']) n;
update eps.candidates set archived_at=now() where id='c18b0000-0000-4000-8000-000000000102';
insert into eps.workspace_candidates(workspace_id,candidate_id) values('c18b0000-0000-4000-8000-00000000d001','c18b0000-0000-4000-8000-000000000103');
insert into eps.media_assets(id,origin_workspace_id,purpose,filename,bucket,object_key,mime_type,size_bytes,sha256,width,height,status)values
 ('c18b0000-0000-4000-8000-000000000401','c18b0000-0000-4000-8000-00000000d001','candidate_photo','p.jpg','eps-candidate-photos','c18b/p.jpg','image/jpeg',1000,repeat('1',64),400,500,'ready'),
 ('c18b0000-0000-4000-8000-000000000402','c18b0000-0000-4000-8000-00000000d001','candidate_photo','pt.jpg','eps-candidate-photos','c18b/pt.jpg','image/jpeg',1000,repeat('2',64),40,50,'ready');
insert into eps.candidate_photos(id,candidate_id,position,asset_id,thumb_asset_id,width,height,source_key)values
 ('c18b0000-0000-4000-8000-000000000501','c18b0000-0000-4000-8000-000000000101',1,'c18b0000-0000-4000-8000-000000000401','c18b0000-0000-4000-8000-000000000402',400,500,'syn/c18b');
-- A tape upload of the same batch (as the existing tape path makes it), for the status read.
insert into eps.media_assets(id,origin_workspace_id,purpose,filename,mime_type,bucket,object_key,size_bytes,status) values
 ('c18b0000-0000-4000-8000-000000000601','c18b0000-0000-4000-8000-00000000d001','candidate_video','Synthetic Person.mp4','video/mp4','eps-candidate-assets','assets/c18b0000-0000-4000-8000-000000000601/original.mp4',5000,'uploading');
insert into eps.candidate_uploads(id,asset_id,principal_id,workspace_id,bucket,object_key,expected_size_bytes,expected_mime_type,target_candidate_id,target_candidate_row_version,batch_id) values
 ('c18b0000-0000-4000-8000-000000000701','c18b0000-0000-4000-8000-000000000601',pg_temp.u('aa'),'c18b0000-0000-4000-8000-00000000d001','eps-candidate-assets',
  'assets/c18b0000-0000-4000-8000-000000000601/original.mp4',5000,'video/mp4','c18b0000-0000-4000-8000-000000000101',1,'c18b0000-0000-4000-8000-00000000ba01');
set local session_replication_role=origin;

do $$declare r jsonb;again jsonb;up uuid;orig_key text;thumb_key text;e text;done jsonb;st jsonb;hdr jsonb:='{"x-upsert":"false"}';begin
 -- Reserve: an open reservation with two intake objects, both assets uploading.
 r:=pg_temp.as_user(pg_temp.u('aa'),pg_temp.reserve(pg_temp.u('aa'),pg_temp.photo('01','a'),'k1'));
 up:=(r->>'upload_id')::uuid;orig_key:=r#>>'{original,object_key}';thumb_key:=r#>>'{thumb,object_key}';
 perform pg_temp.ok('reserve_open',r->>'status'='open' and orig_key ~ '^intake/[a-f0-9-]{36}\.jpg$' and thumb_key ~ '^intake/' and r->>'bucket'='eps-candidate-photos'
  and (select count(*) from eps.media_assets where id in((r#>>'{original,asset_id}')::uuid,(r#>>'{thumb,asset_id}')::uuid) and status='uploading' and purpose='candidate_photo')=2,r);
 again:=pg_temp.as_user(pg_temp.u('aa'),pg_temp.reserve(pg_temp.u('aa'),pg_temp.photo('01','a'),'k1'));
 perform pg_temp.ok('reserve_replay_same_upload',again->>'upload_id'=r->>'upload_id');
 perform pg_temp.ok('reserve_key_reuse_refused',pg_temp.fails(pg_temp.u('aa'),pg_temp.reserve(pg_temp.u('aa'),pg_temp.photo('01','b'),'k1')) like '%IDEMPOTENCY_KEY_REUSED%');

 -- Storage: only the reserving person, only these two keys, never an upsert.
 perform pg_temp.ok('storage_original_allowed',(pg_temp.as_user(pg_temp.u('aa'),format('select to_jsonb(eps.candidate_photo_insert_allowed(%L,%L))','eps-candidate-photos',orig_key),hdr))::boolean);
 perform pg_temp.ok('storage_thumb_allowed',(pg_temp.as_user(pg_temp.u('aa'),format('select to_jsonb(eps.candidate_photo_insert_allowed(%L,%L))','eps-candidate-photos',thumb_key),hdr))::boolean);
 perform pg_temp.ok('storage_upsert_refused',not (pg_temp.as_user(pg_temp.u('aa'),format('select to_jsonb(eps.candidate_photo_insert_allowed(%L,%L))','eps-candidate-photos',orig_key),'{"x-upsert":"true"}'))::boolean);
 perform pg_temp.ok('storage_other_user_refused',not (pg_temp.as_user(pg_temp.u('cc'),format('select to_jsonb(eps.candidate_photo_insert_allowed(%L,%L))','eps-candidate-photos',orig_key),hdr))::boolean);
 perform pg_temp.ok('storage_other_key_refused',not (pg_temp.as_user(pg_temp.u('aa'),format('select to_jsonb(eps.candidate_photo_insert_allowed(%L,%L))','eps-candidate-photos','intake/'||gen_random_uuid()||'.jpg'),hdr))::boolean);
 perform pg_temp.ok('storage_other_bucket_refused',not (pg_temp.as_user(pg_temp.u('aa'),format('select to_jsonb(eps.candidate_photo_insert_allowed(%L,%L))','eps-candidate-assets',orig_key),hdr))::boolean);

 -- c18 upload speed: completion reads Storage's own table, so both objects are recorded as uploaded first.
 insert into storage.objects(bucket_id,name,metadata) values('eps-candidate-photos',orig_key,'{"size":200000,"mimetype":"image/jpeg","eTag":"\"0123456789abcdef0123456789abcdef\""}'),
  ('eps-candidate-photos',thumb_key,'{"size":20000,"mimetype":"image/jpeg"}');
 -- Completion: the stored bytes must be the reserved ones.
 e:=pg_temp.fails(pg_temp.u('aa'),format('select public.eps_complete_candidate_photo_upload(%L,%L::jsonb,%L)',up,
   jsonb_build_object('sha256',repeat('9',64),'thumb_sha256',repeat('f',63)||'a','size_bytes',200000,'thumb_size_bytes',20000),'c-bad'));
 perform pg_temp.ok('complete_wrong_bytes_refused',e like '%SOURCE_UNREADABLE%',to_jsonb(e));
 done:=pg_temp.as_user(pg_temp.u('aa'),format('select public.eps_complete_candidate_photo_upload(%L,%L::jsonb,%L)',up,
   jsonb_build_object('sha256',repeat('a',64),'thumb_sha256',repeat('f',63)||'a','size_bytes',200000,'thumb_size_bytes',20000),'c1'));
 perform pg_temp.ok('complete_appends_photo',done->>'status'='completed' and exists(select 1 from eps.candidate_photos p where p.id=(done->>'photo_id')::uuid
   and p.candidate_id='c18b0000-0000-4000-8000-000000000101' and p.position=2 and p.width=1200 and p.height=1600 and p.source_key='Batch/Female/Synthetic Person/IMG_0001.jpg'),done);
 perform pg_temp.ok('complete_assets_ready',(select count(*) from eps.media_assets where id in((r#>>'{original,asset_id}')::uuid,(r#>>'{thumb,asset_id}')::uuid) and status='ready' and sha256 is not null)=2
   and (select perceptual_hash from eps.media_assets where id=(r#>>'{original,asset_id}')::uuid)=x'0123456789abcdef'::bit(64)::bigint);
 perform pg_temp.ok('complete_indexes_hash',(select count(*) from eps.photo_hash_keys where asset_id=(r#>>'{original,asset_id}')::uuid)=28);
 perform pg_temp.ok('complete_replay',(pg_temp.as_user(pg_temp.u('aa'),format('select public.eps_complete_candidate_photo_upload(%L,%L::jsonb,%L)',up,
   jsonb_build_object('sha256',repeat('a',64),'thumb_sha256',repeat('f',63)||'a','size_bytes',200000,'thumb_size_bytes',20000),'c1')))->>'photo_id'=done->>'photo_id');
 perform pg_temp.ok('storage_closed_after_complete',not (pg_temp.as_user(pg_temp.u('aa'),format('select to_jsonb(eps.candidate_photo_insert_allowed(%L,%L))','eps-candidate-photos',orig_key),hdr))::boolean);
 -- The lookup now finds the new photo (a re-saved copy 2 bits away).
 perform pg_temp.ok('lookup_finds_new_photo',(pg_temp.as_user(pg_temp.u('aa'),format('select public.eps_cast_intake_lookup(%L::jsonb,%L::jsonb)',
   jsonb_build_array(jsonb_build_object('ref','x','kind','photo','perceptual_hash','0123456789abcdec')),'[]')))#>>'{hits,0,candidate_ids,0}'='c18b0000-0000-4000-8000-000000000101');

 -- The same bytes again are refused; a second photo goes to position 3.
 e:=pg_temp.fails(pg_temp.u('aa'),pg_temp.reserve(pg_temp.u('aa'),pg_temp.photo('01','a'),'k2'));
 perform pg_temp.ok('same_photo_refused',e like '%PHOTO_ALREADY_THERE%',to_jsonb(e));

 -- Access.
 perform pg_temp.ok('reader_cannot_reserve',pg_temp.fails(pg_temp.u('bb'),pg_temp.reserve(pg_temp.u('bb'),pg_temp.photo('01','c'))) like '%RESOURCE_NOT_FOUND%');
 perform pg_temp.ok('no_upload_capability_cannot_reserve',pg_temp.fails(pg_temp.u('cc'),pg_temp.reserve(pg_temp.u('cc'),pg_temp.photo('01','c'))) like '%RESOURCE_NOT_FOUND%');
 perform pg_temp.ok('other_project_refused',pg_temp.fails(pg_temp.u('aa'),pg_temp.reserve(pg_temp.u('aa'),pg_temp.photo('01','c','{"workspace_id":"c18b0000-0000-4000-8000-00000000d002"}'))) like '%RESOURCE_NOT_FOUND%');
 perform pg_temp.ok('archived_person_refused',pg_temp.fails(pg_temp.u('aa'),pg_temp.reserve(pg_temp.u('aa'),pg_temp.photo('02','c'))) like '%RESOURCE_NOT_FOUND%');
 e:=pg_temp.fails(pg_temp.u('dd'),pg_temp.reserve(pg_temp.u('dd'),pg_temp.photo('01','c')));
 perform pg_temp.ok('outsider_library_person_refused',e is not null,to_jsonb(e));
 r:=pg_temp.as_user(pg_temp.u('dd'),pg_temp.reserve(pg_temp.u('dd'),pg_temp.photo('03','d')));
 perform pg_temp.ok('outsider_own_project_person_allowed',r->>'status'='open');
 perform pg_temp.ok('bad_hash_refused',pg_temp.fails(pg_temp.u('aa'),pg_temp.reserve(pg_temp.u('aa'),pg_temp.photo('01','c','{"perceptual_hash":"XYZ"}'))) like '%INVALID_REQUEST%');
 perform pg_temp.ok('too_big_refused',pg_temp.fails(pg_temp.u('aa'),pg_temp.reserve(pg_temp.u('aa'),pg_temp.photo('01','c','{"size_bytes":5242881}'))) is not null);
 perform pg_temp.ok('unknown_key_refused',pg_temp.fails(pg_temp.u('aa'),pg_temp.reserve(pg_temp.u('aa'),pg_temp.photo('01','c','{"note":"x"}'))) is not null);
 perform pg_temp.ok('anon_cannot_call',not has_function_privilege('anon','public.eps_reserve_candidate_photo_upload(jsonb,text)','execute')
   and not has_function_privilege('anon','public.eps_cast_intake_status(uuid)','execute'));

 -- Cancel closes storage; an expired reservation cannot complete.
 r:=pg_temp.as_user(pg_temp.u('aa'),pg_temp.reserve(pg_temp.u('aa'),pg_temp.photo('01','e')));
 perform pg_temp.as_user(pg_temp.u('aa'),format('select public.eps_cancel_candidate_photo_upload(%L,%L)',r->>'upload_id','x1'));
 perform pg_temp.ok('cancelled_closed',(select status from eps.candidate_photo_uploads where id=(r->>'upload_id')::uuid)='cancelled'
   and not (pg_temp.as_user(pg_temp.u('aa'),format('select to_jsonb(eps.candidate_photo_insert_allowed(%L,%L))','eps-candidate-photos',r#>>'{original,object_key}'),hdr))::boolean);
 r:=pg_temp.as_user(pg_temp.u('aa'),pg_temp.reserve(pg_temp.u('aa'),pg_temp.photo('01','6')));
 update eps.candidate_photo_uploads set created_at=now()-interval '2 days',expires_at=now()-interval '1 day' where id=(r->>'upload_id')::uuid;
 e:=pg_temp.fails(pg_temp.u('aa'),format('select public.eps_complete_candidate_photo_upload(%L,%L::jsonb,%L)',r->>'upload_id',
   jsonb_build_object('sha256',repeat('6',64),'thumb_sha256',repeat('f',63)||'6','size_bytes',200000,'thumb_size_bytes',20000),'c6'));
 perform pg_temp.ok('expired_cannot_complete',e like '%UPLOAD_NOT_OPEN%',to_jsonb(e));
 perform pg_temp.ok('get_shows_expired',(pg_temp.as_user(pg_temp.u('aa'),format('select public.eps_get_candidate_photo_upload(%L)',r->>'upload_id')))->>'status'='expired');
 perform pg_temp.ok('get_other_user_hidden',pg_temp.fails(pg_temp.u('bb'),format('select public.eps_get_candidate_photo_upload(%L)',r->>'upload_id')) like '%RESOURCE_NOT_FOUND%');

 -- Batch status: the caller's tapes and photos of one batch; nobody else's.
 st:=pg_temp.as_user(pg_temp.u('aa'),'select public.eps_cast_intake_status(''c18b0000-0000-4000-8000-00000000ba01'')');
 perform pg_temp.ok('status_lists_batch',jsonb_array_length(st->'tapes')=1 and st#>>'{tapes,0,status}'='open' and st#>>'{tapes,0,filename}'='Synthetic Person.mp4'
   and jsonb_array_length(st->'photos')=3 and (select count(*) from jsonb_array_elements(st->'photos') p where p->>'status'='completed')=1,st);
 st:=pg_temp.as_user(pg_temp.u('dd'),'select public.eps_cast_intake_status(''c18b0000-0000-4000-8000-00000000ba01'')');
 perform pg_temp.ok('status_only_own',jsonb_array_length(st->'tapes')=0 and jsonb_array_length(st->'photos')=1,st);
end$$;

select jsonb_object_agg(key,value) from c18_result;
rollback;
