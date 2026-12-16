-- c18 upload speed: Bring in cast photos complete without being read back, leftovers are cleaned, and the library's
-- photos of the people a folder names get their fingerprint (owner, 2026-12-16: "very fast file sending ... a lot of
-- errors in the test").
--
-- Why: completing a photo made the web download both stored JPEGs as the uploader, but the photos bucket only lets
-- anyone read a photo whose asset is ready, and it becomes ready in that same completion. Every user photo upload
-- failed with UPLOAD_INCOMPLETE ("has not arrived in storage yet"), in projects and in the library alike.
--
-- What changes (additive):
--   1. eps.candidate_photo_uploads.expected_md5 / expected_thumb_md5 (optional): the browser or Claude's script sends
--      each JPEG's md5 with the reservation (eps_reserve_candidate_photo_upload, md5 pinned, three exact edits).
--   2. eps.candidate_photo_object_state(key, size, md5) (owner postgres): reads storage.objects for one object of the
--      photos bucket: 'missing', 'different' (size, type, or the single-part eTag md5 differs) or 'ok'.
--      eps_complete_candidate_photo_upload (replaced, md5 pinned) checks both objects with it, so the web no longer
--      downloads them. Nothing else in the completion changes.
--   3. Leftovers: a reservation that expired open, or was cancelled, keeps two objects nobody can complete.
--      eps.candidate_photo_leftover(bucket, key) is true for such an object of the caller's own reservation (asset still
--      uploading). Storage lets the uploader read and delete exactly those objects (two permissive policies; the two
--      restrictive guards accept them too). public.eps_list_cast_photo_leftovers() lists up to 200 of the caller's;
--      public.eps_forget_cast_photo_leftovers(ids) then marks the reservations cancelled and their assets failed.
--   4. Fingerprints: public.eps_cast_photo_fingerprint_targets(candidate_ids) lists the ready photos of up to 200
--      active people that have no perceptual hash; public.eps_set_cast_photo_fingerprints(items) stores up to 500
--      hashes made by the browser from the thumbnails, only where none is stored (the c18 lookup trigger indexes them).
--      Both: internal people with cast.read and cast.upload.
-- Owners: eps_candidate_upload_owner (as the other photo upload functions); the storage read helper is owned by postgres
-- and executable only by eps_candidate_upload_owner.
-- Rollback / forward fix: restore eps_complete_candidate_photo_upload and eps_reserve_candidate_photo_upload from
-- history 144 (md5 below); restore eps_candidate_photos_read_guard and eps_candidate_photos_delete_guard (their
-- pre-change expressions are those of history 144: the "or eps.candidate_photo_leftover(...)" branch is dropped);
-- drop the two storage policies, the policies photo_leftover_* and photo_fingerprint_*, the six functions and the two
-- columns. After 20261217170000.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $c18s_guard$
declare pinned record;begin
 if current_user<>'postgres' then raise exception 'C18S_TARGET_REQUIRED';end if;
 if exists(select 1 from pg_attribute where attrelid='eps.candidate_photo_uploads'::regclass and attname='expected_md5' and not attisdropped) then raise exception 'C18S_ALREADY_APPLIED';end if;
 if to_regclass('eps.cast_library_home') is null then raise exception 'C18S_LIBRARY_INTAKE_REQUIRED';end if;
 if not exists(select 1 from pg_attribute where attrelid='storage.objects'::regclass and attname='metadata' and not attisdropped)
  or not has_table_privilege('postgres','storage.objects','select') then raise exception 'C18S_STORAGE_OBJECTS_UNREADABLE';end if;
 if not exists(select 1 from pg_policy where polrelid='storage.objects'::regclass and polname='eps_candidate_photos_read_guard')
  or (select pg_get_expr(polqual,polrelid) from pg_policy where polrelid='storage.objects'::regclass and polname='eps_candidate_photos_delete_guard')
     is distinct from '(bucket_id <> ''eps-candidate-photos''::text)' then raise exception 'C18S_PHOTO_GUARDS_CHANGED';end if;
 for pinned in select * from (values
  ('public.eps_reserve_candidate_photo_upload(jsonb,text)','3bb01768aaf105db5aed6a008a07ecfc'),
  ('public.eps_complete_candidate_photo_upload(uuid,jsonb,text)','12bfdc9e623a4b36814e3739566ef17e'),
  ('eps.candidate_photo_upload_dto(uuid)','966add79461054de2454b073a446d6af')) as p(fn,hash) loop
  if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid=pinned.fn::regprocedure) is distinct from pinned.hash then
   raise exception 'C18S_FUNCTION_CHANGED %',pinned.fn;end if;
 end loop;
end $c18s_guard$;

-- 1. The md5 of each reserved JPEG (optional: older clients reserve without it and are checked by size).
alter table eps.candidate_photo_uploads
 add column expected_md5 text check(expected_md5 ~ '^[a-f0-9]{32}$'),
 add column expected_thumb_md5 text check(expected_thumb_md5 ~ '^[a-f0-9]{32}$');

do $c18s_reserve$
declare source text;definition text;edit record;begin
 select replace(prosrc,chr(13),''),replace(pg_get_functiondef(oid),chr(13),'') into source,definition from pg_proc
  where oid='public.eps_reserve_candidate_photo_upload(jsonb,text)'::regprocedure;
 for edit in select * from (values
  (1,$o$'thumb_size_bytes','thumb_sha256','thumb_width','thumb_height','perceptual_hash']);$o$,
     $n$'thumb_size_bytes','thumb_sha256','thumb_width','thumb_height','perceptual_hash','md5','thumb_md5']);$n$),
  (2,$o$ if p_input?'perceptual_hash' then hash:=('x'||(p_input->>'perceptual_hash'))::bit(64)::bigint;end if;$o$,
     $n$ if p_input?'perceptual_hash' then hash:=('x'||(p_input->>'perceptual_hash'))::bit(64)::bigint;end if;
 if p_input?'md5' and (jsonb_typeof(p_input->'md5') is distinct from 'string' or p_input->>'md5'!~'^[a-f0-9]{32}$')
  or p_input?'thumb_md5' and (jsonb_typeof(p_input->'thumb_md5') is distinct from 'string' or p_input->>'thumb_md5'!~'^[a-f0-9]{32}$')
 then perform eps.fail('INVALID_REQUEST','md5 and thumb_md5 are 32 lowercase hex characters.',400);end if;$n$),
  (3,$o$  expected_thumb_size_bytes,expected_thumb_sha256,thumb_width,thumb_height,perceptual_hash)
 values(upload,auth.uid(),ws,person,batch,original,thumb,btrim(p_input->>'filename'),size,p_input->>'sha256',w,h,thumb_size,p_input->>'thumb_sha256',tw,th,hash);$o$,
     $n$  expected_thumb_size_bytes,expected_thumb_sha256,thumb_width,thumb_height,perceptual_hash,expected_md5,expected_thumb_md5)
 values(upload,auth.uid(),ws,person,batch,original,thumb,btrim(p_input->>'filename'),size,p_input->>'sha256',w,h,thumb_size,p_input->>'thumb_sha256',tw,th,hash,
  p_input->>'md5',p_input->>'thumb_md5');$n$)) as e(n,old,new) order by n loop
  if (length(source)-length(replace(source,edit.old,'')))<>length(edit.old) then raise exception 'C18S_EDIT_TARGET reserve (%)',edit.n;end if;
  definition:=replace(definition,edit.old,edit.new);
 end loop;
 execute definition;
end $c18s_reserve$;

-- 2. The stored object, read from Storage's own table.
create function eps.candidate_photo_object_state(p_key text,p_size bigint,p_md5 text) returns text
language sql stable security definer set search_path='' as $$
 select case
  when o.id is null or jsonb_typeof(o.metadata) is distinct from 'object' then 'missing'
  when coalesce(o.metadata->>'size',o.metadata->>'contentLength','') !~ '^[0-9]{1,12}$'
   or coalesce(o.metadata->>'size',o.metadata->>'contentLength')::bigint<>p_size then 'different'
  when o.metadata ? 'mimetype' and o.metadata->>'mimetype' is distinct from 'image/jpeg' then 'different'
  when p_md5 is not null and lower(btrim(coalesce(o.metadata->>'eTag',''),'"')) ~ '^[a-f0-9]{32}$'
   and lower(btrim(o.metadata->>'eTag','"'))<>p_md5 then 'different'
  else 'ok' end
 from (select 1) one left join storage.objects o on o.bucket_id='eps-candidate-photos' and o.name=p_key
$$;
revoke all on function eps.candidate_photo_object_state(text,bigint,text) from public,anon,authenticated,service_role;
grant execute on function eps.candidate_photo_object_state(text,bigint,text) to eps_candidate_upload_owner;

grant usage,create on schema eps,public to eps_candidate_upload_owner; -- create only until the owners change below

create or replace function public.eps_complete_candidate_photo_upload(p_upload_id uuid,p_input jsonb,p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u eps.candidate_photo_uploads;replay jsonb;photo uuid:=gen_random_uuid();next_position integer;original_state text;thumb_state text;begin
 perform eps.check_input(p_input,array['sha256','thumb_sha256','size_bytes','thumb_size_bytes']);
 replay:=eps.idempotency_begin('candidate.complete_photo_upload',p_idempotency_key,p_input||jsonb_build_object('upload_id',p_upload_id));
 if replay is not null then return coalesce(eps.candidate_photo_upload_dto(p_upload_id),replay);end if;
 select * into u from eps.candidate_photo_uploads where id=p_upload_id and principal_id=auth.uid() for update;
 if not found then perform eps.fail('RESOURCE_NOT_FOUND','Photo upload not found.',404);end if;
 if u.status='completed' then return eps.candidate_photo_upload_dto(u.id);end if;
 if u.status<>'open' or u.expires_at<=clock_timestamp() then perform eps.fail('UPLOAD_NOT_OPEN','This photo upload is closed. Reserve it again.',409);end if;
 if not eps.candidate_upload_scope(u.workspace_id) then perform eps.fail('RESOURCE_NOT_FOUND','Writable candidate workspace not found.',404);end if;
 -- The web passes back what was reserved; it must be exactly that.
 if p_input->>'sha256' is distinct from u.expected_sha256 or p_input->>'thumb_sha256' is distinct from u.expected_thumb_sha256
  or (p_input->>'size_bytes')::bigint is distinct from u.expected_size_bytes or (p_input->>'thumb_size_bytes')::bigint is distinct from u.expected_thumb_size_bytes
 then perform eps.fail('SOURCE_UNREADABLE','The stored photo differs from the reserved file.',422);end if;
 -- c18 upload speed: both objects are in Storage with the reserved size, type and (single-part eTag) md5.
 select eps.candidate_photo_object_state(a.object_key,u.expected_size_bytes,u.expected_md5),
        eps.candidate_photo_object_state(t.object_key,u.expected_thumb_size_bytes,u.expected_thumb_md5)
  into original_state,thumb_state
  from eps.media_assets a,eps.media_assets t where a.id=u.asset_id and t.id=u.thumb_asset_id;
 if original_state is distinct from 'ok' and original_state is distinct from 'different' or thumb_state is distinct from 'ok' and thumb_state is distinct from 'different' then
  perform eps.fail('UPLOAD_INCOMPLETE','The photo has not arrived in storage yet. Send it again, then complete.',409);end if;
 if original_state='different' or thumb_state='different' then
  perform eps.fail('SOURCE_UNREADABLE','The stored photo is not the JPEG that was reserved (size, type or checksum differ).',422);end if;
 if not exists(select 1 from eps.candidates where id=u.candidate_id and archived_at is null and merged_into_candidate_id is null) then
  perform eps.fail('RESOURCE_NOT_FOUND','Candidate not found.',404);end if;
 update eps.media_assets set status='ready',sha256=u.expected_sha256,width=u.width,height=u.height,perceptual_hash=u.perceptual_hash where id=u.asset_id;
 update eps.media_assets set status='ready',sha256=u.expected_thumb_sha256,width=u.thumb_width,height=u.thumb_height where id=u.thumb_asset_id;
 perform pg_advisory_xact_lock(hashtextextended('candidate_photos:'||u.candidate_id::text,0));
 select coalesce(max(position),0)+1 into next_position from eps.candidate_photos where candidate_id=u.candidate_id;
 insert into eps.candidate_photos(id,candidate_id,position,asset_id,thumb_asset_id,width,height,source_key)
 values(photo,u.candidate_id,next_position,u.asset_id,u.thumb_asset_id,u.width,u.height,left(u.source_key,500));
 update eps.candidate_photo_uploads set status='completed',photo_id=photo,completed_at=clock_timestamp() where id=u.id;
 return eps.finish_mutation('candidate.complete_photo_upload',p_idempotency_key,p_input||jsonb_build_object('upload_id',p_upload_id),eps.candidate_photo_upload_dto(u.id),u.id);
end $$;

-- 3. Leftovers: the caller's own objects of an expired or cancelled reservation.
create function eps.candidate_photo_leftover(p_bucket text,p_key text) returns boolean
language sql stable security definer set search_path='' as $$
 select p_bucket='eps-candidate-photos' and auth.uid() is not null and p_key ~ '^intake/[a-f0-9-]{36}\.jpg$'
  and exists(select 1 from eps.candidate_photo_uploads u join eps.media_assets a on a.id in(u.asset_id,u.thumb_asset_id)
   where u.principal_id=auth.uid() and (u.status='cancelled' or u.status='open' and u.expires_at<=clock_timestamp())
    and a.bucket=p_bucket and a.object_key=p_key and a.status='uploading')
$$;

create policy photo_leftover_asset_forget on eps.media_assets for update to eps_candidate_upload_owner
 using(purpose='candidate_photo' and status='uploading' and exists(select 1 from eps.candidate_photo_uploads u where u.principal_id=auth.uid()
  and (u.status='cancelled' or u.status='open' and u.expires_at<=clock_timestamp()) and (u.asset_id=media_assets.id or u.thumb_asset_id=media_assets.id)))
 with check(purpose='candidate_photo' and status='failed');

create function public.eps_list_cast_photo_leftovers() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform eps.require_capability('cast.upload');
 return coalesce((select jsonb_agg(jsonb_build_object('upload_id',x.id,'object_keys',jsonb_build_array(x.original_key,x.thumb_key)) order by x.created_at,x.id)
  from (select u.id,u.created_at,a.object_key original_key,t.object_key thumb_key
   from eps.candidate_photo_uploads u join eps.media_assets a on a.id=u.asset_id join eps.media_assets t on t.id=u.thumb_asset_id
   where u.principal_id=auth.uid() and (u.status='cancelled' or u.status='open' and u.expires_at<=clock_timestamp())
    and (a.status='uploading' or t.status='uploading')
   order by u.created_at,u.id limit 200) x),'[]'::jsonb);
end $$;

create function public.eps_forget_cast_photo_leftovers(p_upload_ids uuid[]) returns jsonb
language plpgsql security definer set search_path='' as $$
declare ids uuid[];begin
 perform eps.require_capability('cast.upload');
 if p_upload_ids is null or cardinality(p_upload_ids) not between 1 and 200 then perform eps.fail('INVALID_REQUEST','Name 1-200 leftover photo uploads.',400);end if;
 select array_agg(u.id) into ids from eps.candidate_photo_uploads u
  where u.id=any(p_upload_ids) and u.principal_id=auth.uid() and (u.status='cancelled' or u.status='open' and u.expires_at<=clock_timestamp());
 if ids is null then return jsonb_build_object('forgotten',0);end if;
 update eps.media_assets a set status='failed' from eps.candidate_photo_uploads u
  where u.id=any(ids) and a.id in(u.asset_id,u.thumb_asset_id) and a.status='uploading';
 update eps.candidate_photo_uploads set status='cancelled' where id=any(ids) and status='open';
 return jsonb_build_object('forgotten',cardinality(ids));
end $$;

-- 4. Fingerprints for the library's photos of the people a folder names.
create policy photo_fingerprint_assets_read on eps.media_assets for select to eps_candidate_upload_owner
 using(purpose='candidate_photo' and status='ready');
create policy photo_fingerprint_fill on eps.media_assets for update to eps_candidate_upload_owner
 using(purpose='candidate_photo' and status='ready' and perceptual_hash is null)
 with check(purpose='candidate_photo' and status='ready');

create function public.eps_cast_photo_fingerprint_targets(p_candidate_ids jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare wanted uuid[];begin
 perform eps.require_capability('cast.read');perform eps.require_capability('cast.upload');
 if not eps.viewer_is_internal() then perform eps.library_require_internal();end if;
 if jsonb_typeof(p_candidate_ids) is distinct from 'array' or jsonb_array_length(p_candidate_ids) not between 1 and 200
  or exists(select 1 from jsonb_array_elements(p_candidate_ids) e where jsonb_typeof(e)<>'string' or e#>>'{}' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
 then perform eps.fail('INVALID_REQUEST','Send 1-200 candidate ids.',400);end if;
 select array_agg(distinct (e#>>'{}')::uuid) into wanted from jsonb_array_elements(p_candidate_ids) e;
 return coalesce((select jsonb_agg(jsonb_build_object('candidate_id',x.candidate_id,'photo_id',x.id,'asset_id',x.asset_id,'thumb_asset_id',x.thumb_asset_id) order by x.candidate_id,x.position,x.id)
  from (select p.candidate_id,p.id,p.position,p.asset_id,p.thumb_asset_id
   from eps.candidate_photos p join eps.candidates c on c.id=p.candidate_id and c.archived_at is null and c.merged_into_candidate_id is null
   join eps.media_assets a on a.id=p.asset_id and a.purpose='candidate_photo' and a.status='ready' and a.perceptual_hash is null
   where p.candidate_id=any(wanted) order by p.candidate_id,p.position,p.id limit 4000) x),'[]'::jsonb);
end $$;

create function public.eps_set_cast_photo_fingerprints(p_items jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare updated integer;begin
 perform eps.require_capability('cast.read');perform eps.require_capability('cast.upload');
 if not eps.viewer_is_internal() then perform eps.library_require_internal();end if;
 if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 500
  or exists(select 1 from jsonb_array_elements(p_items) e where jsonb_typeof(e)<>'object'
   or (select count(*) from jsonb_object_keys(e) k where k not in('asset_id','perceptual_hash'))>0
   or coalesce(e->>'asset_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   or coalesce(e->>'perceptual_hash','') !~ '^[a-f0-9]{16}$')
 then perform eps.fail('INVALID_REQUEST','Send 1-500 {asset_id, perceptual_hash (16 hex)}.',400);end if;
 update eps.media_assets a set perceptual_hash=('x'||(e->>'perceptual_hash'))::bit(64)::bigint
  from jsonb_array_elements(p_items) e
  where a.id=(e->>'asset_id')::uuid and a.purpose='candidate_photo' and a.status='ready' and a.perceptual_hash is null
   and exists(select 1 from eps.candidate_photos p where p.asset_id=a.id);
 get diagnostics updated=row_count;
 return jsonb_build_object('updated',updated);
end $$;

do $c18s_owners$
declare f regprocedure;begin
 foreach f in array array['eps.candidate_photo_leftover(text,text)','public.eps_list_cast_photo_leftovers()','public.eps_forget_cast_photo_leftovers(uuid[])',
  'public.eps_cast_photo_fingerprint_targets(jsonb)','public.eps_set_cast_photo_fingerprints(jsonb)']::regprocedure[] loop
  execute format('alter function %s owner to eps_candidate_upload_owner',f);
  execute format('revoke all on function %s from public,anon,authenticated,service_role',f);
 end loop;
end $c18s_owners$;
revoke create on schema eps,public from eps_candidate_upload_owner;
grant execute on function public.eps_list_cast_photo_leftovers(),public.eps_forget_cast_photo_leftovers(uuid[]),
 public.eps_cast_photo_fingerprint_targets(jsonb),public.eps_set_cast_photo_fingerprints(jsonb) to authenticated;
-- The restrictive storage guards apply to every role and may evaluate the predicate as anon (m10).
grant execute on function eps.candidate_photo_leftover(text,text) to authenticated,anon;

-- Storage: the uploader reads (needed to delete) and deletes their own leftover objects; nothing else changes.
create policy eps_candidate_photo_leftover_read on storage.objects for select to authenticated
 using(bucket_id='eps-candidate-photos' and eps.candidate_photo_leftover(bucket_id,name));
create policy eps_candidate_photo_leftover_delete on storage.objects for delete to authenticated
 using(bucket_id='eps-candidate-photos' and eps.candidate_photo_leftover(bucket_id,name));
do $c18s_guards$
declare expr text;begin
 select pg_get_expr(polqual,polrelid) into expr from pg_policy where polrelid='storage.objects'::regclass and polname='eps_candidate_photos_read_guard';
 execute format('alter policy eps_candidate_photos_read_guard on storage.objects using((%s) or eps.candidate_photo_leftover(bucket_id,name))',expr);
 alter policy eps_candidate_photos_delete_guard on storage.objects using(bucket_id<>'eps-candidate-photos' or eps.candidate_photo_leftover(bucket_id,name));
end $c18s_guards$;

-- Checks.
do $c18s_check$
declare f record;begin
 for f in select p.oid::regprocedure fn,pg_get_userbyid(p.proowner) owner,p.prosecdef def,p.proconfig cfg from pg_proc p
  where p.oid in('public.eps_complete_candidate_photo_upload(uuid,jsonb,text)'::regprocedure,'public.eps_reserve_candidate_photo_upload(jsonb,text)'::regprocedure,
   'eps.candidate_photo_leftover(text,text)'::regprocedure,'public.eps_list_cast_photo_leftovers()'::regprocedure,'public.eps_forget_cast_photo_leftovers(uuid[])'::regprocedure,
   'public.eps_cast_photo_fingerprint_targets(jsonb)'::regprocedure,'public.eps_set_cast_photo_fingerprints(jsonb)'::regprocedure) loop
  if f.owner<>'eps_candidate_upload_owner' or not f.def or not coalesce(f.cfg @> array['search_path=""'],false) then raise exception 'C18S_FUNCTION_SETTINGS %',f.fn;end if;
 end loop;
 if (select pg_get_userbyid(proowner) from pg_proc where oid='eps.candidate_photo_object_state(text,bigint,text)'::regprocedure)<>'postgres'
  or has_function_privilege('authenticated','eps.candidate_photo_object_state(text,bigint,text)','execute')
  or has_function_privilege('anon','public.eps_set_cast_photo_fingerprints(jsonb)','execute')
  or has_function_privilege('anon','public.eps_complete_candidate_photo_upload(uuid,jsonb,text)','execute')
  or not has_function_privilege('authenticated','public.eps_complete_candidate_photo_upload(uuid,jsonb,text)','execute')
  or not has_function_privilege('authenticated','public.eps_reserve_candidate_photo_upload(jsonb,text)','execute')
  or has_schema_privilege('eps_candidate_upload_owner','eps','create')
 then raise exception 'C18S_GRANTS';end if;
 if (select count(*) from pg_proc where prosrc like '%candidate_photo_object_state%' and pronamespace in('eps'::regnamespace,'public'::regnamespace))<>1
  or (select count(*) from pg_policy where polrelid='storage.objects'::regclass and pg_get_expr(polqual,polrelid) like '%candidate_photo_leftover%')<>4
 then raise exception 'C18S_WIRING';end if;
end $c18s_check$;
