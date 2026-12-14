-- m76 (2026-12-14): the 0:00 frame is also each tape's first chosen frame. Additive, forward-only. Builds on m73.
--
-- Owner request 2026-12-14: every library person must show a picture and chosen frames, with the 0:00 frame as the
-- selected frame. m73 extracts the 0:00 frame and uses it as the default picture, but it never selects it, so the
-- profile frame picker, Library portrait fallback and project frame strip showed "no frames chosen" for 6,237 tapes.
--
--  1. eps.frame_zero_select(media): puts the tape's ready 0:00 frame first in candidate_media.selected_frame_asset_ids
--     (earlier picks kept after it, max 3 as the table allows; a pick pushed past 3 is kept in
--     eps.frame_zero_selection_backup so it can be restored). Project rows using that tape with NO chosen frames get
--     [0:00 frame]; project rows with frames someone chose are never touched. Ready versions are frozen and unaffected.
--  2. A DEFERRED constraint trigger on candidate_media_frames runs (1) at commit when a 0:00 frame lands. Deferred because
--     the worker's frame completion inserts frames and then bumps the tape's row_version with a version check
--     (INPUT_CHANGED); an immediate trigger bumping it first would fail every frame job. Errors never block the frame.
--  3. Sweep at apply time for every tape that already has its 0:00 frame.
--  4. eps.frame_zero_backfill_older (postgres only): 0:00 frame jobs for every OTHER tape of active people (m73 only
--     did the newest), scheduled after any 0:00 job still waiting so the newest tapes finish first.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='300s';

do $m76_target$begin
 if current_user<>'postgres' then raise exception 'M76_TARGET_REQUIRED';end if;
 if to_regprocedure('eps.frame_zero_enqueue(uuid,uuid,timestamptz)') is null then raise exception 'M76_REQUIRES_M73';end if;
 if to_regprocedure('eps.frame_zero_select(uuid)') is not null or to_regclass('eps.frame_zero_selection_backup') is not null then raise exception 'M76_ALREADY_APPLIED';end if;
end$m76_target$;

-- Previous picks that the 0:00 frame pushed out (or reordered), so any change can be undone by hand.
create table eps.frame_zero_selection_backup(
 candidate_media_id uuid primary key references eps.candidate_media(id) on delete cascade,
 previous_selected_frame_asset_ids uuid[] not null,
 saved_at timestamptz not null default clock_timestamp());
alter table eps.frame_zero_selection_backup enable row level security;
alter table eps.frame_zero_selection_backup force row level security;
revoke all on eps.frame_zero_selection_backup from public,anon,authenticated,service_role;

grant update(selected_frame_asset_ids,row_version) on eps.candidate_media to eps_frame_zero_owner;
grant execute on function eps.english_transcript_text_valid(text) to eps_frame_zero_owner; -- candidate_media check constraint
create policy frame_zero_media_select on eps.candidate_media for update to eps_frame_zero_owner
 using(duplicate_of_media_id is null) with check(duplicate_of_media_id is null and cardinality(selected_frame_asset_ids) between 1 and 3);
grant update(selected_frame_asset_ids) on eps.workspace_candidates to eps_frame_zero_owner;
create policy frame_zero_pool_frames on eps.workspace_candidates for update to eps_frame_zero_owner
 using(archived_at is null and selected_candidate_media_id is not null and cardinality(selected_frame_asset_ids)=0)
 with check(selected_candidate_media_id is not null and cardinality(selected_frame_asset_ids)=1);
grant select,insert on eps.frame_zero_selection_backup to eps_frame_zero_owner;
create policy frame_zero_backup_read on eps.frame_zero_selection_backup for select to eps_frame_zero_owner using(true);
create policy frame_zero_backup_insert on eps.frame_zero_selection_backup for insert to eps_frame_zero_owner with check(true);

grant create on schema eps to eps_frame_zero_owner;

-- 1. Select the 0:00 frame of one tape. Returns 1 when the tape's selection changed, else 0.
create function eps.frame_zero_select(p_media uuid) returns integer language plpgsql volatile security definer set search_path='' as $$
declare zero uuid;current_ids uuid[];next_ids uuid[];begin
 select (select x.id from eps.candidate_media_frames f join eps.media_assets x on x.id=f.asset_id
   where f.candidate_media_id=m.id and x.status='ready' and x.purpose='candidate_frame' and x.source_asset_id=m.source_asset_id
    and x.source_timestamp_ms between 0 and 100 order by x.source_timestamp_ms,x.id limit 1),m.selected_frame_asset_ids
  into zero,current_ids from eps.candidate_media m where m.id=p_media and m.duplicate_of_media_id is null;
 if zero is null then return 0;end if;
 -- Project rows on this tape with nothing chosen get the 0:00 frame (whatever the tape's own selection was).
 update eps.workspace_candidates pool set selected_frame_asset_ids=array[zero],row_version=pool.row_version+1,updated_at=clock_timestamp()
  where pool.selected_candidate_media_id=p_media and pool.archived_at is null and cardinality(pool.selected_frame_asset_ids)=0
   and pool.media_selection_state<>'intentionally_empty';
 if coalesce(current_ids[1]=zero,false) then return 0;end if;
 next_ids:=(array[zero]||array(select s.id from unnest(coalesce(current_ids,'{}'::uuid[])) with ordinality s(id,o) where s.id<>zero order by s.o))[1:3];
 if cardinality(coalesce(current_ids,'{}'::uuid[]))>0 then
  insert into eps.frame_zero_selection_backup(candidate_media_id,previous_selected_frame_asset_ids) values(p_media,current_ids) on conflict do nothing;
 end if;
 update eps.candidate_media set selected_frame_asset_ids=next_ids,row_version=row_version+1 where id=p_media;
 return 1;
end$$;

-- 2. At commit, when a 0:00 frame was stored.
create function eps.frame_zero_select_added() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from eps.media_assets x where x.id=new.asset_id and x.source_timestamp_ms between 0 and 100) then
  begin perform eps.frame_zero_select(new.candidate_media_id);
  exception when others then null; -- never blocks storing a frame; the sweep or the next 0:00 frame retries
  end;
 end if;
 return null;
end$$;

-- 4. 0:00 jobs for the other tapes of active people (newest tapes are m73's frame_zero_backfill).
create function eps.frame_zero_backfill_older(p_principal uuid,p_limit integer,p_spacing_ms integer) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare start_at timestamptz;item record;created integer:=0;job uuid;last_at timestamptz;begin
 if p_principal is null or p_limit is null or p_limit not between 1 and 2000 or p_spacing_ms is null or p_spacing_ms not between 0 and 600000 then
  raise exception 'M76_BACKFILL_ARGUMENTS';end if;
 select greatest(clock_timestamp(),coalesce(max(o.available_at),clock_timestamp())) into start_at
  from eps.outbox_events o join eps.jobs j on j.id=o.job_id where j.kind='frame_extract' and j.correlation_id like 'frames-zero:%' and o.status='pending';
 for item in select ranked.id from (
   select m.id,m.candidate_id,row_number() over(partition by m.candidate_id order by m.created_at desc,m.id desc) n from eps.candidate_media m
    join eps.candidates c on c.id=m.candidate_id and c.archived_at is null and c.merged_into_candidate_id is null
    join eps.media_assets v on v.id=m.source_asset_id and v.status='ready' and v.purpose='candidate_video'
   where m.duplicate_of_media_id is null) ranked
  where ranked.n>1 order by ranked.candidate_id,ranked.n loop
  exit when created>=p_limit;
  last_at:=start_at+make_interval(secs=>(created+1)*p_spacing_ms/1000.0);
  job:=eps.frame_zero_enqueue(item.id,p_principal,last_at);
  if job is not null then created:=created+1;end if;
 end loop;
 return jsonb_build_object('created',created,'last_available_at',case when created>0 then last_at end);
end$$;

do $m76_owner$declare r text;begin
 foreach r in array array['eps.frame_zero_select(uuid)','eps.frame_zero_select_added()','eps.frame_zero_backfill_older(uuid,integer,integer)'] loop
  execute format('alter function %s owner to eps_frame_zero_owner',r);
  execute format('revoke all on function %s from public,anon,authenticated,service_role',r);
 end loop;
end$m76_owner$;
revoke create on schema eps from eps_frame_zero_owner;

create constraint trigger frame_zero_select after insert on eps.candidate_media_frames
 deferrable initially deferred for each row execute function eps.frame_zero_select_added();

-- 3. Sweep: every tape (any person) that already has its ready 0:00 frame.
do $m76_sweep$declare item record;changed integer:=0;begin
 for item in select distinct f.candidate_media_id id from eps.candidate_media_frames f join eps.media_assets x on x.id=f.asset_id
   join eps.candidate_media m on m.id=f.candidate_media_id
  where x.status='ready' and x.purpose='candidate_frame' and x.source_timestamp_ms between 0 and 100 and m.duplicate_of_media_id is null loop
  changed:=changed+eps.frame_zero_select(item.id);
 end loop;
 raise notice 'M76_SWEEP tapes_changed=%',changed;
end$m76_sweep$;
