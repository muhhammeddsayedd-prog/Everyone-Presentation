-- c18 Bring in cast: public.eps_cast_intake_lookup finds the files the library already holds, across the whole library
-- (not only the caller's projects), resolves merged profiles, ignores archived ones, matches re-saved photos by
-- perceptual hash, and returns stored tape length/size for the given people.
-- Disposable replica only (development/c18/fresh-replica.sh with C17_IMAGE=eps-c17-base:m76). Synthetic data only;
-- rolled back; the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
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
create function pg_temp.lookup(p_files jsonb,p_ids jsonb default '[]') returns jsonb language sql as $$
 select pg_temp.as_user('c18a0000-0000-4000-8000-0000000000aa',format('select public.eps_cast_intake_lookup(%L::jsonb,%L::jsonb)',p_files,p_ids))
$$;
create function pg_temp.fails(p_user uuid,p_files jsonb,p_ids jsonb default '[]') returns text language plpgsql as $$begin
 perform pg_temp.as_user(p_user,format('select public.eps_cast_intake_lookup(%L::jsonb,%L::jsonb)',p_files,p_ids));
 return null;
exception when others then return sqlerrm;
end$$;
-- Hits of a lookup answer as {ref: [how, ids...]}.
create function pg_temp.hits(p jsonb) returns jsonb language sql as $$
 select coalesce(jsonb_object_agg(h->>'ref',jsonb_build_object('how',h->>'how','ids',h->'candidate_ids')),'{}') from jsonb_array_elements(p->'hits') h
$$;
create function pg_temp.hex(p bigint) returns text language sql as $$ select lpad(to_hex(p),16,'0') $$;

set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email)values
 ('c18a0000-0000-4000-8000-0000000000aa','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c18-reader@example.invalid'),
 ('c18a0000-0000-4000-8000-0000000000bb','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c18-nocast@example.invalid');
insert into public.app_capability_grants(principal_id,capability) select 'c18a0000-0000-4000-8000-0000000000aa',c from unnest(array['cast.read','projects.read','workspaces.read'])c;
insert into public.app_capability_grants(principal_id,capability) select 'c18a0000-0000-4000-8000-0000000000bb',c from unnest(array['projects.read'])c;
-- The reader is a member of no project: the tapes below live in a project they cannot open.
insert into public.projects(id,name) values('c18a0000-0000-4000-8000-00000000c001','C18 other project');
insert into eps.workspaces(id,project_id,draft_revision) values('c18a0000-0000-4000-8000-00000000d001','c18a0000-0000-4000-8000-00000000c001',1);

-- People: 1 plain; 2 merged into 3; 4 archived; 5 and 6 share one group tape.
insert into eps.candidates(id,casting_id,facts,source_kind,created_by)
select ('c18a0000-0000-4000-8000-0000000001'||lpad(n::text,2,'0'))::uuid,'C18-'||n,jsonb_build_object('name','Synthetic Person '||n),'manual','c18a0000-0000-4000-8000-0000000000aa'
from generate_series(1,6) n;
update eps.candidates set merged_into_candidate_id='c18a0000-0000-4000-8000-000000000103' where id='c18a0000-0000-4000-8000-000000000102';
update eps.candidates set archived_at=now() where id='c18a0000-0000-4000-8000-000000000104';

-- Tapes: (asset suffix, person, sha char, quick fingerprint char or null, size, duration).
create temp table c18_tapes(k text,person int,sha text,qfp text,size bigint,dur int);
insert into c18_tapes values('01',1,'a','b',5000000,31000),('02',2,'c',null,6000000,40000),('03',4,'d',null,7000000,20000),
 ('04',5,'e',null,8000000,50000),('05',6,'e',null,8000000,50000);
insert into eps.media_assets(id,origin_workspace_id,purpose,filename,mime_type,bucket,object_key,size_bytes,sha256,quick_fingerprint,width,height,duration_ms,status)
select ('c18a0000-0000-4000-8000-0000000002'||k)::uuid,'c18a0000-0000-4000-8000-00000000d001','candidate_video','t.mp4','video/mp4','eps-candidate-assets','assets/c18/'||k||'.mp4',
 size,repeat(sha,64),case when qfp is not null then repeat(qfp,64) end,640,480,dur,'ready' from c18_tapes;
insert into eps.candidate_media(id,candidate_id,source_asset_id,selected_frame_asset_ids)
select ('c18a0000-0000-4000-8000-0000000003'||k)::uuid,('c18a0000-0000-4000-8000-0000000001'||lpad(person::text,2,'0'))::uuid,('c18a0000-0000-4000-8000-0000000002'||k)::uuid,'{}'
from c18_tapes;

-- Photos of person 1 with perceptual hashes: one picture (P), and an unrelated one (Q).
insert into eps.media_assets(id,origin_workspace_id,purpose,filename,bucket,object_key,mime_type,size_bytes,sha256,width,height,status,perceptual_hash)values
 ('c18a0000-0000-4000-8000-000000000401','c18a0000-0000-4000-8000-00000000d001','candidate_photo','p.jpg','eps-candidate-photos','c18/p.jpg','image/jpeg',1000,repeat('1',64),400,500,'ready',null),
 ('c18a0000-0000-4000-8000-000000000402','c18a0000-0000-4000-8000-00000000d001','candidate_photo','pt.jpg','eps-candidate-photos','c18/pt.jpg','image/jpeg',1000,repeat('2',64),40,50,'ready',null),
 ('c18a0000-0000-4000-8000-000000000403','c18a0000-0000-4000-8000-00000000d001','candidate_photo','q.jpg','eps-candidate-photos','c18/q.jpg','image/jpeg',1000,repeat('3',64),400,500,'ready',null),
 ('c18a0000-0000-4000-8000-000000000404','c18a0000-0000-4000-8000-00000000d001','candidate_photo','qt.jpg','eps-candidate-photos','c18/qt.jpg','image/jpeg',1000,repeat('4',64),40,50,'ready',null);
insert into eps.candidate_photos(id,candidate_id,position,asset_id,thumb_asset_id,width,height,source_key)values
 ('c18a0000-0000-4000-8000-000000000501','c18a0000-0000-4000-8000-000000000101',1,'c18a0000-0000-4000-8000-000000000401','c18a0000-0000-4000-8000-000000000402',400,500,'syn/c18p'),
 ('c18a0000-0000-4000-8000-000000000502','c18a0000-0000-4000-8000-000000000101',2,'c18a0000-0000-4000-8000-000000000403','c18a0000-0000-4000-8000-000000000404',400,500,'syn/c18q');
set local session_replication_role=origin;
-- Perceptual hashes are written with triggers on, as the upload path and the backfill will (the trigger keeps the lookup keys).
update eps.media_assets set perceptual_hash=x'0123456789abcdef'::bit(64)::bigint where id='c18a0000-0000-4000-8000-000000000401';
update eps.media_assets set perceptual_hash=x'fedcba9876543210'::bit(64)::bigint where id='c18a0000-0000-4000-8000-000000000403';

do $$declare r jsonb;h jsonb;p1 text:='c18a0000-0000-4000-8000-000000000101';begin
 -- Exact tape bytes, a quick fingerprint, nothing, a merged profile, an archived profile, a group tape.
 r:=pg_temp.lookup(jsonb_build_array(
  jsonb_build_object('ref','same-bytes','kind','tape','sha256',repeat('a',64)),
  jsonb_build_object('ref','same-fingerprint','kind','tape','sha256',repeat('9',64),'quick_fingerprint',repeat('b',64)),
  jsonb_build_object('ref','unknown','kind','tape','sha256',repeat('8',64)),
  jsonb_build_object('ref','merged','kind','tape','sha256',repeat('c',64)),
  jsonb_build_object('ref','archived','kind','tape','sha256',repeat('d',64)),
  jsonb_build_object('ref','group-tape','kind','tape','sha256',repeat('e',64))));
 h:=pg_temp.hits(r);
 perform pg_temp.ok('tape_sha256_other_project',h->'same-bytes'=jsonb_build_object('how','sha256','ids',jsonb_build_array(p1)),h);
 perform pg_temp.ok('tape_quick_fingerprint',h->'same-fingerprint'=jsonb_build_object('how','fingerprint','ids',jsonb_build_array(p1)),h);
 perform pg_temp.ok('no_hit_omitted',not h ? 'unknown',h);
 perform pg_temp.ok('merged_resolves_to_kept',h->'merged'->'ids'=jsonb_build_array('c18a0000-0000-4000-8000-000000000103'),h);
 perform pg_temp.ok('archived_ignored',not h ? 'archived',h);
 perform pg_temp.ok('group_tape_lists_every_profile',jsonb_array_length(h->'group-tape'->'ids')=2,h);

 -- Photos: identical hash, 3 bits away (re-saved), 7 bits away (different), and a photo-kind file never matches tapes.
 r:=pg_temp.lookup(jsonb_build_array(
  jsonb_build_object('ref','photo-same','kind','photo','perceptual_hash','0123456789abcdef'),
  jsonb_build_object('ref','photo-resaved','kind','photo','perceptual_hash',pg_temp.hex(x'0123456789abcdef'::bit(64)::bigint # 7)),
  jsonb_build_object('ref','photo-other','kind','photo','perceptual_hash',pg_temp.hex(x'0123456789abcdef'::bit(64)::bigint # 127)),
  jsonb_build_object('ref','photo-sha-only','kind','photo','sha256',repeat('a',64))));
 h:=pg_temp.hits(r);
 perform pg_temp.ok('photo_identical',h->'photo-same'=jsonb_build_object('how','perceptual','ids',jsonb_build_array(p1)),h);
 perform pg_temp.ok('photo_resaved_3_bits',h->'photo-resaved'->'ids'=jsonb_build_array(p1),h);
 perform pg_temp.ok('photo_7_bits_is_different',not h ? 'photo-other',h);
 perform pg_temp.ok('photo_never_matches_tapes',not h ? 'photo-sha-only',h);

 -- Stored tapes of named people (a merged profile's tapes count for the kept one; archived people give none).
 r:=pg_temp.lookup('[]',jsonb_build_array(p1,'c18a0000-0000-4000-8000-000000000103','c18a0000-0000-4000-8000-000000000104'));
 perform pg_temp.ok('tapes_for_people',(select jsonb_agg(jsonb_build_array(t->>'candidate_id',(t->>'duration_ms')::int,(t->>'size_bytes')::bigint) order by t->>'candidate_id') from jsonb_array_elements(r->'tapes') t)
  =jsonb_build_array(jsonb_build_array(p1,31000,5000000),jsonb_build_array('c18a0000-0000-4000-8000-000000000103',40000,6000000)),r);

 -- Access and input checks.
 perform pg_temp.ok('needs_cast_read',pg_temp.fails('c18a0000-0000-4000-8000-0000000000bb','[]') is not null);
 perform pg_temp.ok('rejects_bad_hash',pg_temp.fails('c18a0000-0000-4000-8000-0000000000aa',jsonb_build_array(jsonb_build_object('ref','x','kind','tape','sha256','zz'))) is not null);
 perform pg_temp.ok('rejects_unknown_key',pg_temp.fails('c18a0000-0000-4000-8000-0000000000aa',jsonb_build_array(jsonb_build_object('ref','x','kind','tape','path','/etc'))) is not null);
 perform pg_temp.ok('rejects_too_many',pg_temp.fails('c18a0000-0000-4000-8000-0000000000aa',(select jsonb_agg(jsonb_build_object('ref',n::text,'kind','tape')) from generate_series(1,5001) n)) is not null);
 perform pg_temp.ok('anon_cannot_call',not has_function_privilege('anon','public.eps_cast_intake_lookup(jsonb,jsonb)','execute'));
 -- Pigeonhole: 6 flipped bits in 6 different bands still leave one whole pair of bands equal (every choice of the 2 kept bands, every bit offset).
 perform pg_temp.ok('band_pair_guarantee',(select bool_and(cardinality(array(select unnest(eps.dhash_band_pairs(x.h)) intersect select unnest(eps.dhash_band_pairs(0))))>=1)
  from (select i,j,k,(select coalesce(bit_or(1::bigint<<(b*8+k)),0) from generate_series(0,7) b where b not in(i,j)) h
   from generate_series(0,6) i,generate_series(1,7) j,generate_series(0,7) k where j>i) x));
 perform pg_temp.ok('keys_follow_hash',(select count(*) from eps.photo_hash_keys where asset_id='c18a0000-0000-4000-8000-000000000401')=28);
 perform pg_temp.ok('band_pairs_shape',cardinality(eps.dhash_band_pairs(12345))=28);
end$$;

select jsonb_build_object('c18_lookup_checks',(select count(*) from c18_result),'keys',(select jsonb_agg(key order by key) from c18_result));
rollback;
