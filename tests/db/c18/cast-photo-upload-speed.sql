-- c18 upload speed (20261217180000): photo completion checks Storage's own table (size, type, md5) instead of reading
-- the objects back; the uploader cleans their own leftovers; browser-made fingerprints fill library photos once. Needs storage.objects.metadata (development/c18/fresh-replica.sh adds it to the stub). Disposable replica only (development/c18/fresh-replica.sh). Synthetic data only;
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


create function pg_temp.store(p_key text,p_size bigint,p_etag text default null,p_type text default 'image/jpeg') returns void language sql as $$
 insert into storage.objects(bucket_id,name,metadata) values('eps-candidate-photos',p_key,
  jsonb_strip_nulls(jsonb_build_object('size',p_size,'mimetype',p_type,'eTag',case when p_etag is not null then '"'||p_etag||'"' end)))
$$;
create function pg_temp.complete(p_user uuid,p_reserved jsonb,p_key text) returns text language sql as $$
 select format('select public.eps_complete_candidate_photo_upload(%L,%L::jsonb,%L)',p_reserved->>'upload_id',
  jsonb_build_object('sha256',p_reserved#>>'{original,sha256}','thumb_sha256',p_reserved#>>'{thumb,sha256}',
   'size_bytes',(p_reserved#>>'{original,size_bytes}')::bigint,'thumb_size_bytes',(p_reserved#>>'{thumb,size_bytes}')::bigint),p_key)
$$;

do $$declare r jsonb;done jsonb;e text;md5o text:=repeat('ab',16);md5t text:=repeat('cd',16);n int;lst jsonb;t jsonb;begin
 -- 1. md5 travels with the reservation.
 r:=pg_temp.as_user(pg_temp.u('aa'),pg_temp.reserve(pg_temp.u('aa'),pg_temp.photo('01','a','{}'::jsonb||jsonb_build_object('md5',md5o,'thumb_md5',md5t)),'s1'));
 perform pg_temp.ok('md5_stored',(select expected_md5=md5o and expected_thumb_md5=md5t from eps.candidate_photo_uploads where id=(r->>'upload_id')::uuid));
 perform pg_temp.ok('bad_md5_refused',pg_temp.fails(pg_temp.u('aa'),pg_temp.reserve(pg_temp.u('aa'),pg_temp.photo('01','b','{"md5":"XYZ"}'))) like '%INVALID_REQUEST%');

 -- 2. Completion: nothing stored yet -> not arrived; nothing changes.
 e:=pg_temp.fails(pg_temp.u('aa'),pg_temp.complete(pg_temp.u('aa'),r,'s1c'));
 perform pg_temp.ok('missing_not_arrived',e like '%UPLOAD_INCOMPLETE%' and (select status from eps.candidate_photo_uploads where id=(r->>'upload_id')::uuid)='open',to_jsonb(e));
 -- Only the original stored -> still not arrived.
 perform pg_temp.store(r#>>'{original,object_key}',200000,md5o);
 e:=pg_temp.fails(pg_temp.u('aa'),pg_temp.complete(pg_temp.u('aa'),r,'s1c'));
 perform pg_temp.ok('thumb_missing_not_arrived',e like '%UPLOAD_INCOMPLETE%',to_jsonb(e));
 -- Thumbnail with another md5 -> refused as different.
 perform pg_temp.store(r#>>'{thumb,object_key}',20000,repeat('ee',16));
 e:=pg_temp.fails(pg_temp.u('aa'),pg_temp.complete(pg_temp.u('aa'),r,'s1c'));
 perform pg_temp.ok('wrong_md5_refused',e like '%SOURCE_UNREADABLE%',to_jsonb(e));
 -- A multi-part eTag (no plain md5) with the right size is accepted.
 update storage.objects set metadata=jsonb_set(metadata,'{eTag}','"\"0123456789abcdef0123456789abcdef-2\""') where name=r#>>'{thumb,object_key}';
 done:=pg_temp.as_user(pg_temp.u('aa'),pg_temp.complete(pg_temp.u('aa'),r,'s1c'));
 perform pg_temp.ok('stored_completes',done->>'status'='completed' and exists(select 1 from eps.candidate_photos where id=(done->>'photo_id')::uuid),done);

 -- Wrong size and wrong type are refused.
 r:=pg_temp.as_user(pg_temp.u('aa'),pg_temp.reserve(pg_temp.u('aa'),pg_temp.photo('01','c'),'s2'));
 perform pg_temp.store(r#>>'{original,object_key}',199999);perform pg_temp.store(r#>>'{thumb,object_key}',20000);
 perform pg_temp.ok('wrong_size_refused',pg_temp.fails(pg_temp.u('aa'),pg_temp.complete(pg_temp.u('aa'),r,'s2c')) like '%SOURCE_UNREADABLE%');
 update storage.objects set metadata='{"size":200000,"mimetype":"text/html"}' where name=r#>>'{original,object_key}';
 perform pg_temp.ok('wrong_type_refused',pg_temp.fails(pg_temp.u('aa'),pg_temp.complete(pg_temp.u('aa'),r,'s2c')) like '%SOURCE_UNREADABLE%');
 -- Another user's completion of this upload is not found.
 perform pg_temp.ok('other_user_cannot_complete',pg_temp.fails(pg_temp.u('dd'),pg_temp.complete(pg_temp.u('dd'),r,'s2d')) like '%RESOURCE_NOT_FOUND%');
 -- The helper is not callable by API roles.
 perform pg_temp.ok('state_helper_private',not has_function_privilege('authenticated','eps.candidate_photo_object_state(text,bigint,text)','execute')
   and not has_function_privilege('anon','eps.candidate_photo_object_state(text,bigint,text)','execute'));

 -- 3. Leftovers: an expired reservation with stored objects.
 update eps.candidate_photo_uploads set created_at=now()-interval '2 days',expires_at=now()-interval '1 day' where id=(r->>'upload_id')::uuid;
 lst:=pg_temp.as_user(pg_temp.u('aa'),'select public.eps_list_cast_photo_leftovers()');
 perform pg_temp.ok('leftover_listed',exists(select 1 from jsonb_array_elements(lst) x where x->>'upload_id'=r->>'upload_id'
   and x->'object_keys'=jsonb_build_array(r#>>'{original,object_key}',r#>>'{thumb,object_key}')),lst);
 perform pg_temp.ok('leftover_not_others',jsonb_array_length(pg_temp.as_user(pg_temp.u('dd'),'select public.eps_list_cast_photo_leftovers()'))=0);
 perform pg_temp.ok('leftover_open_not_listed',not exists(select 1 from jsonb_array_elements(lst) x join eps.candidate_photo_uploads u on u.id=(x->>'upload_id')::uuid
   where u.status='open' and u.expires_at>now()));
 -- Storage: the owner sees and deletes exactly these objects; someone else cannot.
 perform pg_temp.ok('other_cannot_delete',(pg_temp.as_user(pg_temp.u('dd'),format('with d as (delete from storage.objects where name in(%L,%L) returning 1) select to_jsonb(count(*)) from d',
   r#>>'{original,object_key}',r#>>'{thumb,object_key}')))::int=0);
 perform pg_temp.ok('completed_objects_not_deletable',(pg_temp.as_user(pg_temp.u('aa'),format('with d as (delete from storage.objects where name=%L returning 1) select to_jsonb(count(*)) from d',
   done#>>'{original,object_key}')))::int=0);
 n:=(pg_temp.as_user(pg_temp.u('aa'),format('with d as (delete from storage.objects where name in(%L,%L) returning 1) select to_jsonb(count(*)) from d',
   r#>>'{original,object_key}',r#>>'{thumb,object_key}')))::int;
 perform pg_temp.ok('owner_deletes_leftover',n=2,to_jsonb(n));
 t:=pg_temp.as_user(pg_temp.u('aa'),format('select public.eps_forget_cast_photo_leftovers(array[%L]::uuid[])',r->>'upload_id'));
 perform pg_temp.ok('forget_counts',t->>'forgotten'='1');
 perform pg_temp.ok('forget_marks',(select status from eps.candidate_photo_uploads where id=(r->>'upload_id')::uuid)='cancelled'
   and (select count(*) from eps.media_assets where id in((r#>>'{original,asset_id}')::uuid,(r#>>'{thumb,asset_id}')::uuid) and status='failed')=2);
 perform pg_temp.ok('forgotten_not_listed',not exists(select 1 from jsonb_array_elements(pg_temp.as_user(pg_temp.u('aa'),'select public.eps_list_cast_photo_leftovers()')) x where x->>'upload_id'=r->>'upload_id'));
 perform pg_temp.ok('forget_others_ignored',(pg_temp.as_user(pg_temp.u('dd'),format('select public.eps_forget_cast_photo_leftovers(array[%L]::uuid[])',r->>'upload_id')))->>'forgotten'='0');
 -- An open, current reservation's objects are not leftovers.
 r:=pg_temp.as_user(pg_temp.u('aa'),pg_temp.reserve(pg_temp.u('aa'),pg_temp.photo('01','d'),'s3'));
 perform pg_temp.store(r#>>'{original,object_key}',200000);
 perform pg_temp.ok('open_objects_kept',(pg_temp.as_user(pg_temp.u('aa'),format('with d as (delete from storage.objects where name=%L returning 1) select to_jsonb(count(*)) from d',
   r#>>'{original,object_key}')))::int=0);

 -- 4. Fingerprints: the archive photo of person 01 has none.
 t:=pg_temp.as_user(pg_temp.u('aa'),'select public.eps_cast_photo_fingerprint_targets(''["c18b0000-0000-4000-8000-000000000101","c18b0000-0000-4000-8000-000000000102"]'')');
 perform pg_temp.ok('targets_list_unhashed',jsonb_array_length(t)=1 and t#>>'{0,asset_id}'='c18b0000-0000-4000-8000-000000000401' and t#>>'{0,thumb_asset_id}'='c18b0000-0000-4000-8000-000000000402',t);
 perform pg_temp.ok('targets_outsider_refused',pg_temp.fails(pg_temp.u('dd'),'select public.eps_cast_photo_fingerprint_targets(''["c18b0000-0000-4000-8000-000000000101"]'')') is not null);
 perform pg_temp.ok('targets_reader_refused',pg_temp.fails(pg_temp.u('bb'),'select public.eps_cast_photo_fingerprint_targets(''["c18b0000-0000-4000-8000-000000000101"]'')') is not null);
 perform pg_temp.ok('targets_bad_input',pg_temp.fails(pg_temp.u('aa'),'select public.eps_cast_photo_fingerprint_targets(''["x"]'')') like '%INVALID_REQUEST%');
 t:=pg_temp.as_user(pg_temp.u('aa'),'select public.eps_set_cast_photo_fingerprints(''[{"asset_id":"c18b0000-0000-4000-8000-000000000401","perceptual_hash":"00ff00ff00ff00ff"},{"asset_id":"c18b0000-0000-4000-8000-000000000402","perceptual_hash":"00ff00ff00ff00ff"}]'')');
 perform pg_temp.ok('set_fills',t->>'updated'='1'
   and (select perceptual_hash from eps.media_assets where id='c18b0000-0000-4000-8000-000000000401')=x'00ff00ff00ff00ff'::bit(64)::bigint
   and (select perceptual_hash from eps.media_assets where id='c18b0000-0000-4000-8000-000000000402') is null);
 perform pg_temp.ok('set_indexes',(select count(*) from eps.photo_hash_keys where asset_id='c18b0000-0000-4000-8000-000000000401')=28);
 t:=pg_temp.as_user(pg_temp.u('aa'),'select public.eps_set_cast_photo_fingerprints(''[{"asset_id":"c18b0000-0000-4000-8000-000000000401","perceptual_hash":"1111111111111111"}]'')');
 perform pg_temp.ok('set_never_overwrites',t->>'updated'='0'
   and (select perceptual_hash from eps.media_assets where id='c18b0000-0000-4000-8000-000000000401')=x'00ff00ff00ff00ff'::bit(64)::bigint);
 perform pg_temp.ok('targets_now_empty',jsonb_array_length(pg_temp.as_user(pg_temp.u('aa'),'select public.eps_cast_photo_fingerprint_targets(''["c18b0000-0000-4000-8000-000000000101"]'')'))=0);
 perform pg_temp.ok('set_outsider_refused',pg_temp.fails(pg_temp.u('dd'),'select public.eps_set_cast_photo_fingerprints(''[{"asset_id":"c18b0000-0000-4000-8000-000000000401","perceptual_hash":"1111111111111111"}]'')') is not null);
 perform pg_temp.ok('set_bad_input',pg_temp.fails(pg_temp.u('aa'),'select public.eps_set_cast_photo_fingerprints(''[{"asset_id":"c18b0000-0000-4000-8000-000000000401","perceptual_hash":"zz"}]'')') like '%INVALID_REQUEST%');
 perform pg_temp.ok('lookup_uses_filled',(pg_temp.as_user(pg_temp.u('aa'),format('select public.eps_cast_intake_lookup(%L::jsonb,%L::jsonb)',
   jsonb_build_array(jsonb_build_object('ref','x','kind','photo','perceptual_hash','00ff00ff00ff00fe')),'[]')))#>>'{hits,0,candidate_ids,0}'='c18b0000-0000-4000-8000-000000000101');
 perform pg_temp.ok('no_anon',not has_function_privilege('anon','public.eps_set_cast_photo_fingerprints(jsonb)','execute')
   and not has_function_privilege('anon','public.eps_list_cast_photo_leftovers()','execute') and not has_function_privilege('anon','public.eps_forget_cast_photo_leftovers(uuid[])','execute')
   and not has_function_privilege('anon','public.eps_cast_photo_fingerprint_targets(jsonb)','execute'));
end$$;

select jsonb_object_agg(key,value) from c18_result;
rollback;
