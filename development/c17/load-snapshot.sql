-- c17: loads the name-only cast snapshot into a THROWAWAY replica container (never a shared, staging or production
-- database). Run as supabase_admin after `docker cp <snapshot> <container>:/tmp/c17-people.json` (see load-snapshot.sh).
-- The snapshot holds id, name, name_ar, stated_gender, age_or_range, casting ids, merged/archived state, created_at,
-- reviewed flag, talent type, playing age and the sha256 of each tape and photo. No contact details, birth dates or
-- measurements. Media rows are stand-ins (1-byte placeholders) carrying the real sha256 so duplicate evidence and
-- tape counts behave as live.
\set ON_ERROR_STOP on
set session_replication_role = default;
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz;
insert into auth.users(id,instance_id,aud,role,email)values
 ('c1700000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c17-reader@example.invalid')
on conflict do nothing;
insert into public.app_capability_grants(principal_id,capability,active)
select 'c1700000-0000-4000-8000-000000000001',cap,true from unnest(array['cast.read','cast.write']) cap on conflict do nothing;
insert into public.projects(id,name) values('c1700000-0000-4000-8000-0000000000a1','c17 snapshot media') on conflict do nothing;
insert into eps.workspaces(id,project_id) values('c1700000-0000-4000-8000-0000000000b1','c1700000-0000-4000-8000-0000000000a1') on conflict do nothing;

create temp table snap as
select (p->>'id')::uuid id,p->>'name' name,p->>'name_ar' name_ar,p->>'gender' gender,p->>'age_or_range' age_or_range,
 p->>'casting_id' casting_id,p->>'source_casting_id' source_casting_id,p->>'source_kind' source_kind,
 (p->>'merged_into')::uuid merged_into,(p->>'archived_at')::timestamptz archived_at,(p->>'created_at')::timestamptz created_at,
 coalesce((p->>'reviewed')::boolean,false) reviewed,p->>'duplicate_resolution' duplicate_resolution,p->>'talent_type' talent_type,
 array(select jsonb_array_elements_text(case when jsonb_typeof(p->'playing_age')='array' then p->'playing_age' else '[]' end)) playing_age,
 array(select jsonb_array_elements_text(case when jsonb_typeof(p->'tape_sha')='array' then p->'tape_sha' else '[]' end)) tape_sha,
 array(select jsonb_array_elements_text(case when jsonb_typeof(p->'photo_sha')='array' then p->'photo_sha' else '[]' end)) photo_sha
from jsonb_array_elements(convert_from(pg_read_binary_file('/tmp/c17-people.json'),'UTF8')::jsonb) p;

insert into eps.candidates(id,casting_id,source_casting_id,source_kind,facts,created_by,created_at,archived_at,duplicate_resolution)
select id,casting_id,source_casting_id,source_kind,
 jsonb_strip_nulls(jsonb_build_object('name',name,'casting_id',casting_id,'stated_gender',gender,'age_or_range',age_or_range)),
 'c1700000-0000-4000-8000-000000000001',created_at,archived_at,duplicate_resolution
from snap;
update eps.candidates c set merged_into_candidate_id=s.merged_into from snap s where s.id=c.id and s.merged_into is not null;
update eps.candidates c set reviewed_at=now(),reviewed_by='c1700000-0000-4000-8000-000000000001',reviewed_facts_fingerprint=eps.cast_fingerprint(c.facts,c.field_sources)
 from snap s where s.id=c.id and s.reviewed;
insert into eps.candidate_attributes(candidate_id,name_ar,talent_type,playing_age)
select id,nullif(btrim(name_ar),''),talent_type,nullif(playing_age,'{}') from snap
where nullif(btrim(name_ar),'') is not null or talent_type is not null or playing_age<>'{}';

-- Tapes: one stand-in video asset per tape (ready only when the sha256 is known), one candidate_media row each.
create temp table tape as select s.id candidate_id,t.sha,t.n,gen_random_uuid() asset_id from snap s,unnest(s.tape_sha) with ordinality t(sha,n);
insert into eps.media_assets(id,origin_workspace_id,purpose,filename,mime_type,bucket,object_key,size_bytes,sha256,width,height,duration_ms,status)
select asset_id,'c1700000-0000-4000-8000-0000000000b1','candidate_video','tape.mp4','video/mp4','eps-candidate-assets','c17/'||asset_id,1,
 case when sha~'^[a-f0-9]{64}$' then sha end,1,1,1000,case when sha~'^[a-f0-9]{64}$' then 'ready' else 'uploading' end from tape;
insert into eps.candidate_media(candidate_id,source_asset_id,created_at) select candidate_id,asset_id,now()-make_interval(secs=>n) from tape;

-- Photos: an asset and a thumbnail per photo.
create temp table photo as select s.id candidate_id,p.sha,p.n,gen_random_uuid() asset_id,gen_random_uuid() thumb_id from snap s,unnest(s.photo_sha) with ordinality p(sha,n);
insert into eps.media_assets(id,origin_workspace_id,purpose,filename,mime_type,bucket,object_key,size_bytes,sha256,width,height,status)
select x.id,'c1700000-0000-4000-8000-0000000000b1','candidate_photo','photo.jpg','image/jpeg','eps-candidate-photos','c17/'||x.id,1,
 case when x.sha~'^[a-f0-9]{64}$' then x.sha else encode(sha256(convert_to(x.id::text,'UTF8')),'hex') end,1,1,'ready'
from (select asset_id id,sha from photo union all select thumb_id,null from photo) x;
insert into eps.candidate_photos(candidate_id,position,asset_id,thumb_asset_id,width,height,source_key)
select candidate_id,n,asset_id,thumb_id,1,1,'c17/'||asset_id from photo;

select count(*) refreshed from (select eps.refresh_candidate_projection(id) from eps.candidates) x;
analyze;
select (select count(*) from eps.candidates) candidates,(select count(*) from eps.candidates where archived_at is null and merged_into_candidate_id is null) active,
 (select count(*) from eps.candidate_attributes where name_ar is not null) name_ar,(select count(*) from eps.candidate_name_keys) name_keys,
 (select count(*) from eps.candidate_media) tapes,(select count(*) from eps.candidate_photos) photos,
 (select count(*) from eps.candidates c where eps.cast_is_reviewed(c)) reviewed;
