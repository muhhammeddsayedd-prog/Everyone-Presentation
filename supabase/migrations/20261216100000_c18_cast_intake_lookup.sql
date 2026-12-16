-- c18 (Bring in cast), lookup: before anything is uploaded, which of a batch's files the library already holds.
--
-- What changes (additive):
--   1. eps.media_assets.quick_fingerprint: sha256 of (size || first 1 MiB || last 1 MiB), for tapes too large to hash in
--      full quickly in a browser (over 64 MiB). eps.media_assets.perceptual_hash: a 64-bit dHash of a photo, because
--      archive photos were stored re-encoded and their sha256 never matches the original file.
--   2. Indexes: tape sha256 and quick fingerprint (partial, candidate_video). Photos: eps.photo_hash_keys holds 28 keys
--      per photo, one per pair of 8-bit bands (eps.dhash_band_pairs): two hashes at most 6 bits apart differ in at most 6
--      of their 8 bands, so they share at least one whole pair (16 bits). A lookup is an equality lookup on those keys
--      (about 30 rows in 76,000 photos), then the exact distance decides. A separate key table, kept by a trigger, because
--      row security only lets an index serve leakproof operators: equality qualifies, array overlap (&&) does not.
--   3. Role eps_intake_owner (no authenticated membership, so only its own policies apply): reads only what the lookup needs (fingerprints, tape length/size, which profile holds
--      them) across the whole library. The caller's own media policies are scoped to their projects, and a duplicate
--      check that only sees the caller's projects would miss duplicates; the function returns profile ids only, which
--      every internal cast.read user can already see.
--   4. public.eps_cast_intake_lookup(p_files jsonb, p_candidate_ids jsonb): for up to 5000 files
--      [{ref, kind: tape|photo, sha256?, quick_fingerprint?, perceptual_hash? (16 hex)}] the active profiles (merged
--      profiles resolved to the one they were merged into) that hold the same tape bytes, the same quick fingerprint, or
--      a photo at most 6 bits away; plus the stored tapes (length, size) of up to 1000 candidate ids, for the
--      "same tape re-saved" test. Answer: {hits: [{ref, how, candidate_ids}], tapes: [{candidate_id, duration_ms, size_bytes}]}.
-- Access: require_capability('cast.read') and library_require_internal(), as the cast search, in the public function
--   (owned by eps_cast_owner, which has auth.uid()); it then calls eps.cast_intake_lookup_core (owned by eps_intake_owner).
-- Rollback: drop function public.eps_cast_intake_lookup(jsonb,jsonb), eps.cast_intake_lookup_core(jsonb,jsonb),
--   eps.cast_intake_resolve(uuid), eps.dhash_band_pairs(bigint);
--   drop trigger media_assets_photo_hash_keys, function eps.photo_hash_keys_sync(), table eps.photo_hash_keys; drop the two indexes; alter table eps.media_assets drop column quick_fingerprint, drop column perceptual_hash;
--   drop policies intake_*; drop role eps_intake_owner. Nothing that exists today changes behaviour.
-- Applies after m80 (20261215140000).
set local search_path='';set local lock_timeout='5s';set local statement_timeout='10min';

do $c18_target$begin
 if current_user<>'postgres' then raise exception 'C18_LOOKUP_TARGET_REQUIRED';end if;
 if to_regprocedure('public.eps_cast_intake_lookup(jsonb,jsonb)') is not null then raise exception 'C18_LOOKUP_ALREADY_APPLIED';end if;
 if to_regprocedure('public.eps_search_candidates_batch(jsonb,jsonb)') is null then raise exception 'C18_LOOKUP_M79_REQUIRED';end if;
 if exists(select 1 from pg_roles where rolname='eps_intake_owner') then raise exception 'C18_LOOKUP_ROLE_EXISTS';end if;
end $c18_target$;

-- 1. Fingerprints.
alter table eps.media_assets add column quick_fingerprint text check(quick_fingerprint ~ '^[a-f0-9]{64}$');
alter table eps.media_assets add column perceptual_hash bigint;
comment on column eps.media_assets.quick_fingerprint is 'c18: sha256 of size (8-byte big-endian) || first 1 MiB || last 1 MiB; set for candidate_video. Finds a repeat of a large tape without hashing it whole.';
comment on column eps.media_assets.perceptual_hash is 'c18: 64-bit dHash (9x8 grey, row-major, left<right = 1, first bit most significant) of a candidate_photo; re-saved copies of a picture stay within 6 bits.';

-- 2. Bands and indexes.
-- 28 keys: pair number (0-27) * 65536 + the two bands' bytes.
create function eps.dhash_band_pairs(p_hash bigint) returns integer[] language sql immutable parallel safe set search_path='' as $$
 select case when p_hash is null then null else array(
  select (row_number() over(order by i,j)-1)::integer*65536+((((p_hash>>(i*8))&255)<<8)|((p_hash>>(j*8))&255))::integer
  from generate_series(0,6) i,generate_series(1,7) j where j>i order by i,j) end
$$;
create index media_assets_video_sha256 on eps.media_assets(sha256) where purpose='candidate_video' and sha256 is not null;
create index media_assets_video_quick_fingerprint on eps.media_assets(quick_fingerprint) where purpose='candidate_video' and quick_fingerprint is not null;
create table eps.photo_hash_keys(
 key integer not null,
 asset_id uuid not null references eps.media_assets(id) on delete cascade,
 perceptual_hash bigint not null,
 primary key(key,asset_id)
);
create index photo_hash_keys_asset on eps.photo_hash_keys(asset_id);
alter table eps.photo_hash_keys enable row level security;
comment on table eps.photo_hash_keys is 'c18: 28 lookup keys per candidate_photo perceptual hash (eps.dhash_band_pairs); kept by eps.photo_hash_keys_sync. Read only by eps_intake_owner.';
-- Keep the keys in step with media_assets.perceptual_hash (photos only).
create function eps.photo_hash_keys_sync() returns trigger language plpgsql security definer set search_path='' as $$begin
 if tg_op='UPDATE' and new.perceptual_hash is not distinct from old.perceptual_hash and new.purpose is not distinct from old.purpose then return new;end if;
 if tg_op='UPDATE' then delete from eps.photo_hash_keys where asset_id=new.id;end if;
 if new.purpose='candidate_photo' and new.perceptual_hash is not null then
  insert into eps.photo_hash_keys(key,asset_id,perceptual_hash) select k,new.id,new.perceptual_hash from unnest(eps.dhash_band_pairs(new.perceptual_hash)) k;
 end if;
 return new;
end$$;
create trigger media_assets_photo_hash_keys after insert or update of perceptual_hash,purpose on eps.media_assets
 for each row when(new.purpose='candidate_photo') execute function eps.photo_hash_keys_sync();

-- 3. Owner role: only what the lookup reads.
create role eps_intake_owner nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
grant eps_intake_owner to postgres;
grant usage,create on schema eps,public to eps_intake_owner; -- create only until the owner changes below; revoked at the end
grant select(id,purpose,status,sha256,quick_fingerprint,perceptual_hash,size_bytes,duration_ms) on eps.media_assets to eps_intake_owner;
grant select(id,candidate_id,source_asset_id,duration_ms) on eps.candidate_media to eps_intake_owner;
grant select(candidate_id,asset_id) on eps.candidate_photos to eps_intake_owner;
grant select,insert,delete on eps.photo_hash_keys to eps_intake_owner;
create policy intake_photo_keys_read on eps.photo_hash_keys for select to eps_intake_owner using(true);
create policy intake_photo_keys_insert on eps.photo_hash_keys for insert to eps_intake_owner with check(true);
create policy intake_photo_keys_delete on eps.photo_hash_keys for delete to eps_intake_owner using(true);
grant select(id,merged_into_candidate_id,archived_at) on eps.candidates to eps_intake_owner;
create policy intake_assets_read on eps.media_assets for select to eps_intake_owner using(purpose in('candidate_video','candidate_photo'));
create policy intake_media_read on eps.candidate_media for select to eps_intake_owner using(true);
create policy intake_photos_read on eps.candidate_photos for select to eps_intake_owner using(true);
create policy intake_candidates_read on eps.candidates for select to eps_intake_owner using(true);
grant execute on function eps.dhash_band_pairs(bigint) to eps_intake_owner;

-- 4. The lookup.
-- The active profile a (possibly merged) profile now lives in; null when archived.
create function eps.cast_intake_resolve(p_candidate uuid) returns uuid language plpgsql stable set search_path='' as $$
declare current uuid:=p_candidate;next uuid;archived timestamptz;hops integer:=0;begin
 loop
  select c.merged_into_candidate_id,c.archived_at into next,archived from eps.candidates c where c.id=current;
  if not found then return null;end if;
  if next is null then return case when archived is null then current end;end if;
  current:=next;hops:=hops+1;
  if hops>8 then return null;end if;
 end loop;
end $$;

-- The checked entry point (eps_cast_owner: auth.uid() and the capability checks).
create function public.eps_cast_intake_lookup(p_files jsonb,p_candidate_ids jsonb default '[]'::jsonb) returns jsonb
language plpgsql stable security definer set search_path='' set statement_timeout='20s' as $$
declare bad bigint;begin
 perform eps.require_capability('cast.read');perform eps.library_require_internal();
 if p_files is null or jsonb_typeof(p_files)<>'array' then perform eps.fail('INVALID_REQUEST','Give a list of files.',400);end if;
 if p_candidate_ids is null or jsonb_typeof(p_candidate_ids)<>'array' then perform eps.fail('INVALID_REQUEST','candidate_ids must be a list.',400);end if;
 if jsonb_array_length(p_files)>5000 or jsonb_array_length(p_candidate_ids)>1000 or octet_length(p_files::text)>2000000 then
  perform eps.fail('PAYLOAD_TOO_LARGE','At most 5000 files and 1000 people per check. Split the batch.',413);end if;
 select count(*) into bad from jsonb_array_elements(p_files) f where jsonb_typeof(f)<>'object'
  or (select count(*) from jsonb_object_keys(f) k where k not in('ref','kind','sha256','quick_fingerprint','perceptual_hash'))>0
  or jsonb_typeof(f->'ref')<>'string' or length(f->>'ref') not between 1 and 1000 or coalesce(f->>'kind','') not in('tape','photo')
  or (f ? 'sha256' and coalesce(f->>'sha256','') !~ '^[a-f0-9]{64}$')
  or (f ? 'quick_fingerprint' and coalesce(f->>'quick_fingerprint','') !~ '^[a-f0-9]{64}$')
  or (f ? 'perceptual_hash' and coalesce(f->>'perceptual_hash','') !~ '^[a-f0-9]{16}$');
 if bad>0 then perform eps.fail('INVALID_REQUEST','Each file needs ref, kind (tape or photo) and hex sha256 / quick_fingerprint (64) or perceptual_hash (16).',400);end if;
 select count(*) into bad from jsonb_array_elements(p_candidate_ids) c where jsonb_typeof(c)<>'string' or c#>>'{}' !~ '^[0-9a-f-]{36}$';
 if bad>0 then perform eps.fail('INVALID_REQUEST','candidate_ids must be ids.',400);end if;
 return eps.cast_intake_lookup_core(p_files,p_candidate_ids);
end $$;

-- The reads (eps_intake_owner: the whole library's fingerprints, nothing else). Called only by the function above.
create function eps.cast_intake_lookup_core(p_files jsonb,p_candidate_ids jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;begin
 with files as (
  select f->>'ref' ref,f->>'kind' kind,f->>'sha256' sha,f->>'quick_fingerprint' qfp,
   case when f ? 'perceptual_hash' then ('x'||(f->>'perceptual_hash'))::bit(64)::bigint end ph
  from jsonb_array_elements(p_files) f
 ), tape_hits as (
  -- One index lookup per file and per fingerprint kind (an OR across the two columns would scan the table).
  select f.ref,x.how,eps.cast_intake_resolve(m.candidate_id) candidate_id
  from files f cross join lateral (
   select 'sha256' how,a.id from eps.media_assets a where f.sha is not null and a.purpose='candidate_video' and a.sha256=f.sha and a.status='ready'
   union all
   select 'fingerprint',a.id from eps.media_assets a where f.qfp is not null and a.purpose='candidate_video' and a.quick_fingerprint=f.qfp and a.status='ready'
  ) x join eps.candidate_media m on m.source_asset_id=x.id
  where f.kind='tape'
 ), photo_hits as (
  -- Per photo: the GIN band index narrows to pictures sharing a band, then the exact distance decides.
  select f.ref,'perceptual' how,eps.cast_intake_resolve(p.candidate_id) candidate_id
  from files f cross join lateral (
   select distinct k.asset_id from eps.photo_hash_keys k
   where k.key=any(eps.dhash_band_pairs(f.ph)) and bit_count((k.perceptual_hash # f.ph)::bit(64))<=6
  ) k join eps.media_assets a on a.id=k.asset_id and a.status='ready'
  join eps.candidate_photos p on p.asset_id=a.id
  where f.kind='photo' and f.ph is not null
 ), hits as (
  select ref,min(how) how,array_agg(distinct candidate_id order by candidate_id) ids
  from (select * from tape_hits union all select * from photo_hits) h where candidate_id is not null group by ref
 ), wanted as (
  select distinct (c#>>'{}')::uuid id from jsonb_array_elements(p_candidate_ids) c
 ), holders as (
  -- Each wanted (active) person and every profile merged into them, following merge chains.
  with recursive chain(id,kept) as (
   select w.id,w.id from wanted w join eps.candidates c on c.id=w.id and c.archived_at is null and c.merged_into_candidate_id is null
   union
   select c.id,chain.kept from eps.candidates c join chain on c.merged_into_candidate_id=chain.id
  ) select id,kept from chain
 ), tapes as (
  select h.kept candidate_id,coalesce(m.duration_ms,a.duration_ms) duration_ms,a.size_bytes
  from holders h join eps.candidate_media m on m.candidate_id=h.id
  join eps.media_assets a on a.id=m.source_asset_id and a.status='ready'
 )
 select jsonb_build_object(
  'hits',coalesce((select jsonb_agg(jsonb_build_object('ref',ref,'how',how,'candidate_ids',to_jsonb(ids)) order by ref) from hits),'[]'::jsonb),
  'tapes',coalesce((select jsonb_agg(jsonb_build_object('candidate_id',candidate_id,'duration_ms',duration_ms,'size_bytes',size_bytes) order by candidate_id,size_bytes) from tapes),'[]'::jsonb))
 into result;
 return result;
end $$;

grant create on schema eps,public to eps_cast_owner;
alter function eps.cast_intake_resolve(uuid) owner to eps_intake_owner;
alter function eps.photo_hash_keys_sync() owner to eps_intake_owner;
alter function eps.cast_intake_lookup_core(jsonb,jsonb) owner to eps_intake_owner;
alter function public.eps_cast_intake_lookup(jsonb,jsonb) owner to eps_cast_owner;
revoke create on schema eps,public from eps_intake_owner,eps_cast_owner;
revoke all on function eps.dhash_band_pairs(bigint) from public,anon,authenticated,service_role;
revoke all on function eps.cast_intake_lookup_core(jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function eps.cast_intake_lookup_core(jsonb,jsonb) to eps_cast_owner;
revoke all on function eps.cast_intake_resolve(uuid) from public,anon,authenticated,service_role;
revoke all on function eps.photo_hash_keys_sync() from public,anon,authenticated,service_role;
revoke all on eps.photo_hash_keys from public,anon,authenticated,service_role;
grant execute on function eps.cast_intake_resolve(uuid) to eps_intake_owner;
revoke all on function public.eps_cast_intake_lookup(jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.eps_cast_intake_lookup(jsonb,jsonb) to authenticated;
