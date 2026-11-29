-- m32 (cycle 10): read stated profile values from transcripts that are already stored (tapes scanned before m29).
-- Additive. Nothing runs by itself: the owner runs tools/cycle10/reread-profiles.mts over the direct database connection
-- (dry run by default, hard --max-usd limit). No audio is read and nothing is transcribed again.
--
--  * eps.profile_reread_queue(limit, after): introduction rows of active people with a stored transcript that have not
--    yet been read with candidate_profile_v1 (keyset by candidate_media id).
--  * eps.profile_record_reread(media, outcome): validates every value against the row's stored transcript segments
--    (exact quote in the cited segment, containing the original wording; registry-valid value for a video-source field),
--    then writes "video" rows through eps.profile_record_scan (never staff rows) and logs the run with its token usage.
--  * eps.profile_reread_runs: one row per attempt (applied or unavailable), the audit and cost trail.
-- Execute rights: none for any API role; the owner's direct connection (postgres, a member of eps_profile_owner) only.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='2min';

do $m32$begin
 if to_regclass('eps.profile_reread_runs') is not null then raise exception 'M32_ALREADY_APPLIED';end if;
 if to_regprocedure('eps.profile_record_scan(uuid,uuid,uuid,jsonb,bigint)') is null then raise exception 'M32_REQUIRES_M29';end if;
end$m32$;

create table eps.profile_reread_runs(
 id uuid primary key default gen_random_uuid(),
 candidate_media_id uuid not null references eps.candidate_media(id) on delete restrict,
 prompt_version text not null check(prompt_version='candidate_profile_v1'),
 model text not null check(length(model) between 1 and 200),
 status text not null check(status in('applied','unavailable')),
 failure_code text check(failure_code is null or failure_code ~ '^[A-Z][A-Z0-9_]{1,79}$'),
 values_count integer not null default 0 check(values_count between 0 and 100),
 input_tokens bigint check(input_tokens is null or input_tokens>=0),
 output_tokens bigint check(output_tokens is null or output_tokens>=0),
 created_at timestamptz not null default clock_timestamp(),
 check((status='unavailable')=(failure_code is not null)));
create index profile_reread_runs_media on eps.profile_reread_runs(candidate_media_id,prompt_version) where status='applied';
alter table eps.profile_reread_runs enable row level security;alter table eps.profile_reread_runs force row level security;
revoke all on eps.profile_reread_runs from public,anon,authenticated,service_role;
grant select,insert on eps.profile_reread_runs to eps_profile_owner;
create policy profile_owner_all on eps.profile_reread_runs for all to eps_profile_owner using(true) with check(true);
comment on table eps.profile_reread_runs is 'Cycle 10: owner-run profile reads of stored transcripts (model, outcome, token usage).';

create function eps.profile_reread_queue(p_limit integer,p_after uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('candidate_media_id',m.id,'candidate_id',m.candidate_id,'source_asset_id',m.source_asset_id,'segments',m.transcript_segments) order by m.id),'[]'::jsonb)
 from(select m.* from eps.candidate_media m join eps.candidates c on c.id=m.candidate_id
  where c.archived_at is null and c.merged_into_candidate_id is null and jsonb_typeof(m.transcript_segments)='array' and jsonb_array_length(m.transcript_segments)>0
   and (p_after is null or m.id>p_after)
   and not exists(select 1 from eps.profile_reread_runs r where r.candidate_media_id=m.id and r.prompt_version='candidate_profile_v1' and r.status='applied')
  order by m.id limit greatest(1,least(coalesce(p_limit,50),200)))m$$;

create function eps.profile_record_reread(p_media uuid,p_outcome jsonb) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare m eps.candidate_media;r jsonb;v jsonb;segment jsonb;metadata jsonb:=p_outcome->'metadata';n integer:=0;begin
 select * into m from eps.candidate_media where id=p_media for update;
 if not found or not exists(select 1 from eps.candidates c where c.id=m.candidate_id and c.archived_at is null and c.merged_into_candidate_id is null) then
  raise exception 'PROFILE_REREAD_MEDIA_NOT_FOUND';end if;
 if jsonb_typeof(p_outcome) is distinct from 'object' or p_outcome->>'status' not in('available','unavailable') or jsonb_typeof(metadata) is distinct from 'object'
  or metadata->>'prompt_version' is distinct from 'candidate_profile_v1' or coalesce(length(metadata->>'model'),0) not between 1 and 200 then raise exception 'PROFILE_REREAD_OUTCOME_INVALID';end if;
 if p_outcome->>'status'='unavailable' then
  insert into eps.profile_reread_runs(candidate_media_id,prompt_version,model,status,failure_code,input_tokens,output_tokens)
  values(m.id,'candidate_profile_v1',metadata->>'model','unavailable',p_outcome->>'failure_code',(metadata->>'input_tokens')::bigint,(metadata->>'output_tokens')::bigint);
  return jsonb_build_object('status','unavailable','values',0);
 end if;
 r:=p_outcome->'result';
 if jsonb_typeof(r) is distinct from 'object' or r->>'schema_version' is distinct from '1.0' or r->>'source_asset_id' is distinct from m.source_asset_id::text
  or jsonb_typeof(r->'values') is distinct from 'array' or jsonb_array_length(r->'values')>100
  or (select count(*)<>count(distinct e->>'key') from jsonb_array_elements(r->'values') e) then raise exception 'PROFILE_REREAD_RESULT_INVALID';end if;
 for v in select e from jsonb_array_elements(r->'values') e loop
  select s into segment from jsonb_array_elements(m.transcript_segments) s where s->'index'=v->'segment_index';
  if not(eps.profile_source_allowed(v->>'key','video') and eps.profile_value_valid(v->>'key',v->'value') and jsonb_typeof(v->'raw')='string' and length(v->>'raw') between 1 and 1000
   and jsonb_typeof(v->'quote')='string' and length(btrim(v->>'quote'))>0 and position(v->>'raw' in v->>'quote')>0 and segment is not null and position(v->>'quote' in segment->>'text')>0)
  then raise exception 'PROFILE_REREAD_EVIDENCE_INVALID:%',left(v->>'key',60);end if;
  n:=n+1;
 end loop;
 perform eps.profile_record_scan(m.candidate_id,m.id,null,jsonb_build_object('status','available','result',r),null);
 insert into eps.profile_reread_runs(candidate_media_id,prompt_version,model,status,values_count,input_tokens,output_tokens)
 values(m.id,'candidate_profile_v1',metadata->>'model','applied',n,(metadata->>'input_tokens')::bigint,(metadata->>'output_tokens')::bigint);
 return jsonb_build_object('status','applied','values',n);
end$$;

grant create on schema eps to eps_profile_owner;
alter function eps.profile_reread_queue(integer,uuid) owner to eps_profile_owner;
alter function eps.profile_record_reread(uuid,jsonb) owner to eps_profile_owner;
revoke create on schema eps from eps_profile_owner;
revoke all on function eps.profile_reread_queue(integer,uuid),eps.profile_record_reread(uuid,jsonb) from public,anon,authenticated,service_role;
grant select on eps.candidates to eps_profile_owner;
grant update(duration_ms) on eps.candidate_media to eps_profile_owner;
