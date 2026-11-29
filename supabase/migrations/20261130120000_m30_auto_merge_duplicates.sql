-- m30: one person, one profile, one copy of each video.
--
-- Owner decisions 2026-11-29:
--  * An upload merges into an existing person automatically on a strong match: the same video file (sha256) is
--    already on that person, or the casting ID stated in the video is that person's casting ID. A name-only match
--    is still left to a person (a face check follows in a later migration).
--  * Merged facts: the newest value wins, except a value staff typed by hand or confirmed as Reviewed, which always
--    wins. An empty value never replaces a supplied one. Lists (languages, accents) are combined.
--  * A merged profile shows each video once. A repeat of the same file is kept (saved presentation versions may
--    still point at it) but hidden from the profile, and project selections move to the first copy.
--  * "Link to this profile" combines the same way and also moves archive photos, archive labels and appearance
--    observations, which it used to leave behind.
--  * Live data (2026-11-29): 124 video files sit on more than one profile (group/family tapes, up to 14 people), so a
--    file only identifies a person when it belongs to exactly one active profile. A shared file never merges anyone.
--
-- Requires m29 (current live history). Exact-once seams against the live post-images; a second run is refused.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='120s';

do $m30_target$begin
 if exists(select 1 from information_schema.columns where table_schema='eps' and table_name='candidate_media' and column_name='duplicate_of_media_id')
  or exists(select 1 from pg_roles where rolname='eps_merge_owner') then raise exception 'M30_ALREADY_APPLIED';end if;
 if to_regprocedure('eps.apply_candidate_scan(uuid,uuid,text,text,jsonb)') is null or to_regprocedure('eps.cast_link_duplicate(uuid,jsonb,text)') is null
  or to_regprocedure('eps.cast_library_dto_cycle7(uuid,jsonb,uuid,boolean)') is null then raise exception 'M30_PREREQUISITE_MISSING';end if;
end$m30_target$;

-- 1. Hidden repeat copies.
alter table eps.candidate_media add column duplicate_of_media_id uuid references eps.candidate_media(id) on delete restrict;
alter table eps.candidate_media add constraint candidate_media_duplicate_not_self check(duplicate_of_media_id is null or duplicate_of_media_id<>id);
create index candidate_media_duplicate_idx on eps.candidate_media(duplicate_of_media_id) where duplicate_of_media_id is not null;
comment on column eps.candidate_media.duplicate_of_media_id is 'm30: this row repeats the same video file (sha256) as the named row on the same person; hidden from the profile, kept for saved versions.';
grant select(duplicate_of_media_id) on eps.candidate_media to eps_cast_owner,eps_candidate_apply_owner;

-- Appearance observations follow their media row when a person is merged.
alter table eps.candidate_observations drop constraint candidate_observations_candidate_id_media_id_fkey;
alter table eps.candidate_observations add constraint candidate_observations_candidate_id_media_id_fkey
 foreign key(candidate_id,media_id) references eps.candidate_observation_media(candidate_id,id) on update cascade on delete restrict;

-- 2. Owner of the merge routines: reads and rewrites only what a merge moves.
create role eps_merge_owner nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
grant eps_merge_owner to postgres;
grant usage on schema eps,public to eps_merge_owner;
grant select on eps.candidates,eps.candidate_media,eps.candidate_media_frames,eps.media_assets,eps.workspace_candidates,eps.workspaces,
 eps.candidate_photos,eps.candidate_attributes,eps.candidate_observation_media to eps_merge_owner;
grant update(facts,field_sources,row_version,updated_at) on eps.candidates to eps_merge_owner;
grant update(duplicate_of_media_id,row_version) on eps.candidate_media to eps_merge_owner;
grant update(selected_candidate_media_id,selected_frame_asset_ids,portrait_asset_id,portrait_source,row_version,updated_at) on eps.workspace_candidates to eps_merge_owner;
grant update(row_version,draft_revision,has_unpublished_changes,updated_at) on eps.workspaces to eps_merge_owner;
grant update(candidate_id,position) on eps.candidate_photos to eps_merge_owner;
grant update on eps.candidate_attributes to eps_merge_owner;
grant update(candidate_id,row_version) on eps.candidate_observation_media to eps_merge_owner;
create policy merge_candidates_read on eps.candidates for select to eps_merge_owner using(true);
create policy merge_candidates_update on eps.candidates for update to eps_merge_owner using(archived_at is null and merged_into_candidate_id is null) with check(archived_at is null and merged_into_candidate_id is null);
create policy merge_media_read on eps.candidate_media for select to eps_merge_owner using(true);
create policy merge_media_update on eps.candidate_media for update to eps_merge_owner using(true) with check(true);
create policy merge_frames_read on eps.candidate_media_frames for select to eps_merge_owner using(true);
create policy merge_assets_read on eps.media_assets for select to eps_merge_owner using(purpose in('candidate_video','candidate_frame','candidate_photo'));
create policy merge_pool_read on eps.workspace_candidates for select to eps_merge_owner using(true);
create policy merge_pool_update on eps.workspace_candidates for update to eps_merge_owner using(true) with check(true);
create policy merge_workspace_read on eps.workspaces for select to eps_merge_owner using(true);
create policy merge_workspace_update on eps.workspaces for update to eps_merge_owner using(archived_at is null) with check(archived_at is null);
create policy merge_photos_read on eps.candidate_photos for select to eps_merge_owner using(true);
create policy merge_photos_update on eps.candidate_photos for update to eps_merge_owner using(true) with check(true);
create policy merge_attributes_read on eps.candidate_attributes for select to eps_merge_owner using(true);
create policy merge_attributes_update on eps.candidate_attributes for update to eps_merge_owner using(true) with check(true);
create policy merge_observation_media_read on eps.candidate_observation_media for select to eps_merge_owner using(true);
create policy merge_observation_media_update on eps.candidate_observation_media for update to eps_merge_owner using(true) with check(true);
grant execute on function eps.cast_is_reviewed(eps.candidates),eps.cast_fingerprint(jsonb,jsonb),eps.cast_canonical(jsonb) to eps_merge_owner;
-- Row checks on the rewritten tables call these; a rewrite re-checks the row as this owner.
grant execute on function eps.english_transcript_text_valid(text),eps.appearance_vocabulary(),eps.appearance_value_valid(text,text),eps.appearance_text_allowed(text) to eps_merge_owner;

-- 3. Combining facts. Rank: empty -1, supplied 0, Reviewed 1, typed by staff 2. Higher rank wins; on a tie the
--    newer side wins, except lists below staff rank, which are combined. Equal values keep the kept side untouched
--    so an unchanged Reviewed profile stays Reviewed. The casting ID always stays the kept person's.
create function eps.merge_fact_empty(p_value jsonb) returns boolean language sql immutable set search_path='' as $$
 select p_value is null or p_value='null'::jsonb or p_value='[]'::jsonb or jsonb_typeof(p_value)='string' and btrim(p_value#>>'{}')=''
$$;
create function eps.cast_merge_facts(p_kept jsonb,p_kept_sources jsonb,p_kept_reviewed boolean,p_other jsonb,p_other_sources jsonb,p_other_reviewed boolean,p_other_newer boolean)
 returns jsonb language plpgsql immutable set search_path='' as $$
declare facts jsonb:=p_kept;sources jsonb:=coalesce(p_kept_sources,'{}');field text;kept_value jsonb;other_value jsonb;kept_rank int;other_rank int;combined jsonb;begin
 for field in select key from jsonb_object_keys(p_kept||p_other) key where key<>'casting_id' loop
  kept_value:=p_kept->field;other_value:=p_other->field;
  if kept_value is not distinct from other_value or eps.merge_fact_empty(other_value) then continue;end if;
  kept_rank:=case when eps.merge_fact_empty(kept_value) then -1 when p_kept_sources#>>array[field,'kind']='manual' then 2 when p_kept_reviewed then 1 else 0 end;
  other_rank:=case when p_other_sources#>>array[field,'kind']='manual' then 2 when p_other_reviewed then 1 else 0 end;
  if kept_rank=other_rank and kept_rank<2 and jsonb_typeof(kept_value)='array' and jsonb_typeof(other_value)='array' then
   -- Same rule as eps.cast_facts: one entry per value ignoring case and surrounding spaces; first spelling kept.
   select coalesce(jsonb_agg(value order by ord),'[]'::jsonb) into combined from(
    select distinct on(lower(btrim(value#>>'{}'))) value,ord from(select value,ord from jsonb_array_elements(kept_value) with ordinality k(value,ord)
     union all select value,1000+ord from jsonb_array_elements(other_value) with ordinality o(value,ord)) x order by lower(btrim(value#>>'{}')),ord) y;
   if combined is distinct from kept_value then facts:=jsonb_set(facts,array[field],combined,true);end if;
  elsif other_rank>kept_rank or other_rank=kept_rank and p_other_newer then
   facts:=jsonb_set(facts,array[field],other_value,true);
   sources:=case when p_other_sources?field then jsonb_set(sources,array[field],p_other_sources->field,true) else sources-field end;
  end if;
 end loop;
 return jsonb_build_object('facts',facts,'field_sources',sources);
end$$;

-- Fills an existing person from newly supplied facts (an upload that matched them, or a further tape).
create function eps.candidate_take_facts(p_target uuid,p_facts jsonb,p_sources jsonb,p_incoming_newer boolean) returns boolean
 language plpgsql volatile security definer set search_path='' as $$
declare person eps.candidates;merged jsonb;begin
 select * into person from eps.candidates where id=p_target and archived_at is null and merged_into_candidate_id is null for update;
 if not found or jsonb_typeof(p_facts) is distinct from 'object' then return false;end if;
 merged:=eps.cast_merge_facts(person.facts,person.field_sources,eps.cast_is_reviewed(person),p_facts,coalesce(p_sources,'{}'),false,p_incoming_newer);
 if merged->'facts'=person.facts and merged->'field_sources'=person.field_sources then return false;end if;
 update eps.candidates set facts=merged->'facts',field_sources=merged->'field_sources',row_version=row_version+1,updated_at=clock_timestamp() where id=person.id;
 return true;
end$$;

-- 4. One copy per video file on a person. The earliest copy is kept; later copies are hidden and every project
--    that chose a hidden copy moves to the kept one (same frame times where they exist, else the kept choice).
create function eps.merge_map_frame(p_frame uuid,p_from uuid,p_to uuid) returns uuid language sql stable set search_path='' as $$
 select kept_frame.asset_id from eps.candidate_media_frames old_frame join eps.media_assets old_asset on old_asset.id=old_frame.asset_id
  join eps.candidate_media_frames kept_frame on kept_frame.candidate_media_id=p_to join eps.media_assets kept_asset on kept_asset.id=kept_frame.asset_id
 where old_frame.candidate_media_id=p_from and old_frame.asset_id=p_frame and kept_asset.status='ready' and kept_asset.source_timestamp_ms=old_asset.source_timestamp_ms
 order by kept_frame.asset_id limit 1
$$;
create function eps.candidate_dedupe_media(p_candidate uuid) returns integer language plpgsql volatile security definer set search_path='' as $$
declare item record;pool eps.workspace_candidates;kept eps.candidate_media;frames uuid[];mapped uuid;frame uuid;portrait uuid;hidden integer:=0;begin
 for item in select id,kept_id from(
   select media.id,first_value(media.id) over(partition by video.sha256 order by media.created_at,media.id) kept_id
   from eps.candidate_media media join eps.media_assets video on video.id=media.source_asset_id
   where media.candidate_id=p_candidate and media.duplicate_of_media_id is null and video.sha256 is not null) copies
  where id<>kept_id order by id loop
  update eps.candidate_media set duplicate_of_media_id=item.kept_id,row_version=row_version+1 where id=item.id;
  -- Earlier repeats of this copy now point at the kept one directly.
  update eps.candidate_media set duplicate_of_media_id=item.kept_id,row_version=row_version+1 where duplicate_of_media_id=item.id;
  hidden:=hidden+1;
  select * into kept from eps.candidate_media where id=item.kept_id;
  for pool in select * from eps.workspace_candidates where selected_candidate_media_id=item.id order by id for update loop
   frames:='{}';
   foreach frame in array pool.selected_frame_asset_ids loop
    mapped:=eps.merge_map_frame(frame,item.id,kept.id);
    if mapped is null then frames:=null;exit;end if;
    frames:=frames||mapped;
   end loop;
   frames:=coalesce(frames,kept.selected_frame_asset_ids);
   portrait:=case when pool.portrait_source='frame' then coalesce(eps.merge_map_frame(pool.portrait_asset_id,item.id,kept.id),
     case when exists(select 1 from eps.candidate_media_frames f where f.candidate_media_id=item.id and f.asset_id=pool.portrait_asset_id) then frames[1] else pool.portrait_asset_id end) end;
   update eps.workspace_candidates set selected_candidate_media_id=kept.id,selected_frame_asset_ids=frames,
    portrait_asset_id=case when pool.portrait_source='frame' then portrait else pool.portrait_asset_id end,
    portrait_source=case when pool.portrait_source='frame' and portrait is null then null else pool.portrait_source end,
    row_version=row_version+1,updated_at=clock_timestamp() where id=pool.id;
   update eps.workspaces set row_version=row_version+1,draft_revision=draft_revision+1,has_unpublished_changes=true,updated_at=clock_timestamp()
    where id=pool.workspace_id and archived_at is null;
  end loop;
 end loop;
 return hidden;
end$$;

-- 5. After "Link to this profile" has moved projects, casting, videos and supporting files: combine facts (the
--    later-created profile is the newer side), hide repeat videos, and move archive photos, labels and appearance
--    observations.
create function eps.candidate_absorb(p_source uuid,p_target uuid) returns void language plpgsql volatile security definer set search_path='' as $$
declare source_row eps.candidates;target_row eps.candidates;merged jsonb;source_newer boolean;cover uuid;shift integer;src eps.candidate_attributes;dst eps.candidate_attributes;begin
 select * into source_row from eps.candidates where id=p_source;
 select * into target_row from eps.candidates where id=p_target and archived_at is null and merged_into_candidate_id is null for update;
 if source_row.id is null or target_row.id is null or source_row.merged_into_candidate_id is distinct from p_target then
  raise exception using errcode='P0001',message='M30_MERGE_REQUIRES_LINK';end if;
 source_newer:=(source_row.created_at,source_row.id)>(target_row.created_at,target_row.id);
 merged:=eps.cast_merge_facts(target_row.facts,target_row.field_sources,eps.cast_is_reviewed(target_row),source_row.facts,source_row.field_sources,eps.cast_is_reviewed(source_row),source_newer);
 if merged->'facts'<>target_row.facts or merged->'field_sources'<>target_row.field_sources then
  update eps.candidates set facts=merged->'facts',field_sources=merged->'field_sources',row_version=row_version+1,updated_at=clock_timestamp() where id=p_target;
 end if;
 perform eps.candidate_dedupe_media(p_target);
 -- Archive photos keep their order after the kept person's own photos.
 select * into src from eps.candidate_attributes where candidate_id=p_source;
 cover:=src.cover_photo_id;
 if cover is not null then update eps.candidate_attributes set cover_photo_id=null where candidate_id=p_source;end if;
 select coalesce(max(position),0) into shift from eps.candidate_photos where candidate_id=p_target;
 update eps.candidate_photos set candidate_id=p_target,position=position+shift where candidate_id=p_source;
 select * into dst from eps.candidate_attributes where candidate_id=p_target for update;
 if src.candidate_id is not null and dst.candidate_id is null then
  update eps.candidate_attributes set candidate_id=p_target,cover_photo_id=cover where candidate_id=p_source;
 elsif src.candidate_id is not null then
  update eps.candidate_attributes set
   name_ar=case when source_newer then coalesce(src.name_ar,dst.name_ar) else coalesce(dst.name_ar,src.name_ar) end,
   look=case when source_newer then coalesce(src.look,dst.look) else coalesce(dst.look,src.look) end,
   skin_tone=case when source_newer then coalesce(src.skin_tone,dst.skin_tone) else coalesce(dst.skin_tone,src.skin_tone) end,
   nationality=case when source_newer then coalesce(src.nationality,dst.nationality) else coalesce(dst.nationality,src.nationality) end,
   country=case when source_newer then coalesce(src.country,dst.country) else coalesce(dst.country,src.country) end,
   playing_age=case when cardinality(src.playing_age)>0 and (source_newer or cardinality(dst.playing_age)=0) then src.playing_age else dst.playing_age end,
   hair_length=case when cardinality(src.hair_length)>0 and (source_newer or cardinality(dst.hair_length)=0) then src.hair_length else dst.hair_length end,
   hair_texture=case when cardinality(src.hair_texture)>0 and (source_newer or cardinality(dst.hair_texture)=0) then src.hair_texture else dst.hair_texture end,
   hair_colour=case when cardinality(src.hair_colour)>0 and (source_newer or cardinality(dst.hair_colour)=0) then src.hair_colour else dst.hair_colour end,
   hair_style=case when cardinality(src.hair_style)>0 and (source_newer or cardinality(dst.hair_style)=0) then src.hair_style else dst.hair_style end,
   hair_colouring=case when cardinality(src.hair_colouring)>0 and (source_newer or cardinality(dst.hair_colouring)=0) then src.hair_colouring else dst.hair_colouring end,
   tags=array(select distinct t from unnest(dst.tags||src.tags) t order by t),
   cover_photo_id=coalesce(dst.cover_photo_id,cover),
   field_sources=case when source_newer then dst.field_sources||src.field_sources else src.field_sources||dst.field_sources end
  where candidate_id=p_target;
 end if;
 update eps.candidate_observation_media media set candidate_id=p_target,row_version=row_version+1 where media.candidate_id=p_source
  and not exists(select 1 from eps.candidate_observation_media kept where kept.candidate_id=p_target and kept.asset_id=media.asset_id);
end$$;

-- Backfill: hide repeat copies already sitting on one person (as before m30's link and upload changes).
create function eps.merge_hide_existing_repeats() returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare person uuid;people integer:=0;hidden integer:=0;n integer;begin
 for person in select distinct media.candidate_id from eps.candidate_media media join eps.media_assets video on video.id=media.source_asset_id
   join eps.candidates c on c.id=media.candidate_id where media.duplicate_of_media_id is null and video.sha256 is not null and c.archived_at is null and c.merged_into_candidate_id is null
   group by media.candidate_id,video.sha256 having count(*)>1 order by 1 loop
  n:=eps.candidate_dedupe_media(person);people:=people+1;hidden:=hidden+n;
 end loop;
 return jsonb_build_object('people',people,'hidden_copies',hidden);
end$$;
-- Existing profile pairs that are safe to merge without a person: the same video file is on exactly these two active
-- profiles and nobody else, and their names agree (ignoring case and spaces). The older profile is kept. Pairs by
-- stated casting ID are included the same way (none on live 2026-11-29).
create function eps.merge_backfill_pairs() returns table(source_id uuid,target_id uuid,reason text) language sql stable security definer set search_path='' as $$
 with active as(select * from eps.candidates where archived_at is null and merged_into_candidate_id is null),
 files as(select video.sha256,array_agg(distinct media.candidate_id) people from eps.candidate_media media join eps.media_assets video on video.id=media.source_asset_id
   join active c on c.id=media.candidate_id where video.sha256 is not null and video.purpose='candidate_video' group by 1 having count(distinct media.candidate_id)=2),
 pairs as(select distinct people[1] a,people[2] b,'same_video' reason from files
  union select distinct least(x.id,y.id),greatest(x.id,y.id),'same_casting_id' from active x join active y on x.id<>y.id and lower(x.source_casting_id)=lower(y.casting_id))
 select case when (ca.created_at,ca.id)>(cb.created_at,cb.id) then ca.id else cb.id end,case when (ca.created_at,ca.id)>(cb.created_at,cb.id) then cb.id else ca.id end,min(p.reason)
 from pairs p join active ca on ca.id=p.a join active cb on cb.id=p.b
 where nullif(regexp_replace(lower(btrim(ca.facts->>'name')),'\s+',' ','g'),'')=regexp_replace(lower(btrim(cb.facts->>'name')),'\s+',' ','g')
 group by 1,2
$$;
-- Read-only counts for the owner before any backfill.
create function eps.merge_backfill_preview() returns jsonb language sql stable security definer set search_path='' as $$
 with active as(select * from eps.candidates where archived_at is null and merged_into_candidate_id is null),
 repeats as(select media.candidate_id,video.sha256,count(*) n from eps.candidate_media media join eps.media_assets video on video.id=media.source_asset_id
   join active c on c.id=media.candidate_id where media.duplicate_of_media_id is null and video.sha256 is not null group by 1,2 having count(*)>1),
 same_video as(select distinct least(a.candidate_id,b.candidate_id) x,greatest(a.candidate_id,b.candidate_id) y
   from eps.candidate_media a join eps.media_assets va on va.id=a.source_asset_id join eps.media_assets vb on vb.sha256=va.sha256 and vb.id<>va.id and vb.purpose='candidate_video'
   join eps.candidate_media b on b.source_asset_id=vb.id join active ca on ca.id=a.candidate_id join active cb on cb.id=b.candidate_id where a.candidate_id<>b.candidate_id),
 same_casting as(select distinct least(a.id,b.id) x,greatest(a.id,b.id) y from active a join active b on a.id<>b.id and lower(a.source_casting_id)=lower(b.casting_id)),
 same_name as(select distinct least(a.id,b.id) x,greatest(a.id,b.id) y from active a join active b on a.id<>b.id and a.duplicate_resolution is null
   and nullif(lower(a.facts->>'name'),'')=lower(b.facts->>'name'))
 select jsonb_build_object('people_with_repeat_videos',(select count(distinct candidate_id) from repeats),'repeat_copies_to_hide',(select coalesce(sum(n-1),0) from repeats),
  'pairs_same_video',(select count(*) from same_video),'pairs_same_casting_id',(select count(*) from same_casting),
  'pairs_name_only',(select count(*) from same_name where (x,y) not in(select x,y from same_video union select x,y from same_casting)),
 'pairs_safe_to_merge',(select count(*) from eps.merge_backfill_pairs()))
$$;

do $m30_owners$declare f text;begin
 grant create on schema eps to eps_merge_owner;
 foreach f in array array['eps.merge_fact_empty(jsonb)','eps.cast_merge_facts(jsonb,jsonb,boolean,jsonb,jsonb,boolean,boolean)','eps.candidate_take_facts(uuid,jsonb,jsonb,boolean)',
   'eps.merge_map_frame(uuid,uuid,uuid)','eps.merge_backfill_pairs()','eps.candidate_dedupe_media(uuid)','eps.candidate_absorb(uuid,uuid)','eps.merge_hide_existing_repeats()','eps.merge_backfill_preview()'] loop
  execute format('alter function %s owner to eps_merge_owner',f);
  execute format('revoke all on function %s from public,anon,authenticated,service_role',f);
 end loop;
 revoke create on schema eps from eps_merge_owner;
end$m30_owners$;
grant execute on function eps.candidate_take_facts(uuid,jsonb,jsonb,boolean),eps.candidate_dedupe_media(uuid) to eps_candidate_apply_owner;
grant execute on function eps.candidate_absorb(uuid,uuid) to eps_cast_owner;

-- 6. Seams in the live functions (exact text once; owner, ACL and attributes untouched).
create function pg_temp.m30_patch(p_routine regprocedure,p_old text,p_new text) returns void language plpgsql as $$
declare source text;definition text;begin
 select replace(prosrc,E'\r\n',E'\n'),replace(pg_get_functiondef(oid),E'\r\n',E'\n') into source,definition from pg_proc where oid=p_routine;
 if length(source)-length(replace(source,p_old,''))<>length(p_old) then raise exception 'M30_SEAM_CHANGED % %',p_routine,left(p_old,60);end if;
 if length(definition)-length(replace(definition,source,''))<>length(source) then raise exception 'M30_DEFINITION_SEAM_CHANGED %',p_routine;end if;
 execute replace(definition,source,replace(source,p_old,p_new));
end$$;

-- 6a. Upload save step.
select pg_temp.m30_patch('eps.apply_candidate_scan(uuid,uuid,text,text,jsonb)',
 ' rescan_id uuid;',' rescan_id uuid; matched_by text;');
select pg_temp.m30_patch('eps.apply_candidate_scan(uuid,uuid,text,text,jsonb)',
 ' perform eps.candidate_apply_assert(rescan_id is null or candidate_id is not null,''INPUT_CHANGED'');',
 ' perform eps.candidate_apply_assert(rescan_id is null or candidate_id is not null,''INPUT_CHANGED'');
 -- m30: an upload for no chosen person joins the person who already has this exact video file, else the person whose
 -- casting ID the video states. The earliest such person wins; archived and merged profiles never match.
 if candidate_id is null and rescan_id is null then
  -- Only a file that belongs to exactly one active person identifies them (group and family tapes never merge).
  select (array_agg(distinct media_row.candidate_id))[1] into candidate_id from eps.candidate_media media_row join eps.media_assets video on video.id=media_row.source_asset_id
   join eps.candidates person on person.id=media_row.candidate_id
   where video.sha256=source.sha256 and video.purpose=''candidate_video'' and video.id<>source.id and person.archived_at is null and person.merged_into_candidate_id is null
   having count(distinct media_row.candidate_id)=1;
  if candidate_id is not null then matched_by:=''same_video'';
  elsif nullif(btrim(facts->>''casting_id''),'''') is not null then
   select person.id into candidate_id from eps.candidates person where lower(person.casting_id)=lower(btrim(facts->>''casting_id''))
    and person.archived_at is null and person.merged_into_candidate_id is null;
   if candidate_id is not null then matched_by:=''casting_id'';end if;
  end if;
 end if;');
select pg_temp.m30_patch('eps.apply_candidate_scan(uuid,uuid,text,text,jsonb)',
 '  -- New media is appended; supplied facts and factual confirmation are untouched.',
 '  -- m30: the new video''s facts fill the profile: newest wins, except values staff typed or confirmed as Reviewed.
  if rescan_id is null and extraction is not null and extraction<>''null''::jsonb then
   if eps.candidate_take_facts(candidate_id,facts,provenance,true) then select * into candidate from eps.candidates where id=candidate_id;end if;
  end if;');
select pg_temp.m30_patch('eps.apply_candidate_scan(uuid,uuid,text,text,jsonb)',
 ' -- m11: a re-scan never adds the person to a workspace pool or changes a workspace draft.',
 ' -- m30: one copy per video file. A repeat of a file the person already has is kept but hidden, and the project
 -- uses the first copy with its chosen frames.
 if rescan_id is null then
  perform eps.candidate_dedupe_media(candidate_id);
  select kept.id,kept.selected_frame_asset_ids into media_id,chosen_frames from eps.candidate_media mine
   join eps.candidate_media kept on kept.id=coalesce(mine.duplicate_of_media_id,mine.id) where mine.id=media_id;
 end if;
 -- m11: a re-scan never adds the person to a workspace pool or changes a workspace draft.');
select pg_temp.m30_patch('eps.apply_candidate_scan(uuid,uuid,text,text,jsonb)',
 'when job.input->>''target_candidate_id'' is not null then ''tape_added''',
 'when job.input->>''target_candidate_id'' is not null or matched_by is not null then ''tape_added''');

-- 6b. "Link to this profile" combines instead of stacking.
select pg_temp.m30_patch('eps.cast_link_duplicate(uuid,jsonb,text)',
 ' perform eps.support_move_after_merge(source_row.id,target_row.id);',
 ' perform eps.support_move_after_merge(source_row.id,target_row.id);
 perform eps.candidate_absorb(source_row.id,target_row.id);');

-- 6c. The profile, the Library card and project defaults show each video once.
select pg_temp.m30_patch('public.eps_get_candidate_media(uuid)',
 'from eps.candidate_media where candidate_id=p_candidate_id)',
 'from eps.candidate_media where candidate_id=p_candidate_id and duplicate_of_media_id is null)');
select pg_temp.m30_patch('eps.cast_default_media(uuid)',
 'where item.candidate_id=p_candidate and video.status=''ready''',
 'where item.candidate_id=p_candidate and item.duplicate_of_media_id is null and video.status=''ready''');
select pg_temp.m30_patch('eps.cast_library_dto_cycle7(uuid,jsonb,uuid,boolean)',
 'where item.candidate_id=p_id)',
 'where item.candidate_id=p_id and item.duplicate_of_media_id is null)');
select pg_temp.m30_patch('eps.cast_library_dto_cycle7(uuid,jsonb,uuid,boolean)',
 'where item.candidate_id=p_id and cardinality(item.selected_frame_asset_ids)>0',
 'where item.candidate_id=p_id and item.duplicate_of_media_id is null and cardinality(item.selected_frame_asset_ids)>0');

-- 7. Readback.
do $m30_check$begin
 if position('eps.candidate_absorb(source_row.id,target_row.id)' in (select prosrc from pg_proc where oid='eps.cast_link_duplicate(uuid,jsonb,text)'::regprocedure))=0
  or position('matched_by' in (select prosrc from pg_proc where oid='eps.apply_candidate_scan(uuid,uuid,text,text,jsonb)'::regprocedure))=0
  or (select pg_get_userbyid(proowner) from pg_proc where oid='eps.apply_candidate_scan(uuid,uuid,text,text,jsonb)'::regprocedure)<>'eps_candidate_apply_owner'
  or (select pg_get_userbyid(proowner) from pg_proc where oid='eps.cast_link_duplicate(uuid,jsonb,text)'::regprocedure)<>'eps_cast_owner'
  or has_function_privilege('authenticated','eps.candidate_absorb(uuid,uuid)','execute')
  or has_function_privilege('authenticated','eps.candidate_dedupe_media(uuid)','execute')
  or has_function_privilege('authenticated','eps.merge_hide_existing_repeats()','execute')
  or has_schema_privilege('eps_merge_owner','eps','create')
 then raise exception 'M30_READBACK_FAILED';end if;
end$m30_check$;
