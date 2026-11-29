-- m30 (cycle 10): appearance suggestions for every new or re-scanned tape (owner decision 2026-11-26: on every upload,
-- open budget). Additive; off until configured.
--
--  * eps.appearance_config.on_upload (default false). When it and appearance enrichment are on, eps.apply_candidate_scan
--    calls eps.appearance_on_scan, which creates a one-person enrichment batch for that scan through the existing m20
--    machinery (job kernel, outbox, worker stage, token/cost accounting, review). Its spend cap is the largest the batch
--    table allows (no practical cap; one person costs about 1.6 US cents at the evaluated token counts).
--  * One batch per scan job (idempotency key "upload:<job id>" for the requester), so a replayed apply creates nothing new.
--  * Never blocks the upload: any error here is caught and the scan applies as before. Results stay suggestions until a
--    person confirms them (m20); only confirmed values reach the profile and the Library.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='2min';

do $m30$begin
 if exists(select 1 from pg_attribute where attrelid='eps.appearance_config'::regclass and attname='on_upload' and not attisdropped) then raise exception 'M30_ALREADY_APPLIED';end if;
 if to_regprocedure('eps.profile_record_scan(uuid,uuid,uuid,jsonb,bigint)') is null or to_regprocedure('eps.appearance_advance(uuid)') is null then raise exception 'M30_REQUIRES_M20_M29';end if;
end$m30$;

alter table eps.appearance_config add column on_upload boolean not null default false;
comment on column eps.appearance_config.on_upload is 'Cycle 10: start appearance suggestions after each candidate scan applies (requires enabled, model and prices).';

create function eps.appearance_on_scan(p_job eps.jobs,p_candidate uuid) returns void language plpgsql volatile security definer set search_path='' as $$
declare cfg eps.appearance_config;v_batch uuid:=gen_random_uuid();v_key text;v_scope jsonb;begin
 select * into cfg from eps.appearance_config where id;
 if not coalesce(cfg.enabled and cfg.on_upload,false) or p_job.requested_by is null or p_job.workspace_id is null or p_candidate is null then return;end if;
 begin
  v_key:='upload:'||p_job.id::text;
  if exists(select 1 from eps.enrichment_batches where requested_by=p_job.requested_by and idempotency_key=v_key) then return;end if;
  v_scope:=jsonb_build_object('kind','upload','candidate_ids',jsonb_build_array(p_candidate),'scan_job_id',p_job.id);
  insert into eps.enrichment_batches(id,workspace_id,requested_by,idempotency_key,request_hash,scope,item_limit,spend_cap_cents,input_usd_per_mtok,output_usd_per_mtok,model,prompt_version,max_in_flight)
  values(v_batch,p_job.workspace_id,p_job.requested_by,v_key,eps.appearance_hash(v_scope),v_scope,1,1000000,cfg.input_usd_per_mtok,cfg.output_usd_per_mtok,cfg.model,cfg.prompt_version,1);
  insert into eps.enrichment_batch_items(batch_id,candidate_id,position) values(v_batch,p_candidate,1);
  perform eps.appearance_advance(v_batch);
 exception when others then
  -- The upload must never fail because appearance suggestions could not start; the person can start a batch later.
  raise warning 'APPEARANCE_ON_UPLOAD_SKIPPED: %',sqlstate;
 end;
end$$;
grant create on schema eps to eps_appearance_owner;
alter function eps.appearance_on_scan(eps.jobs,uuid) owner to eps_appearance_owner;
revoke create on schema eps from eps_appearance_owner;
revoke all on function eps.appearance_on_scan(eps.jobs,uuid) from public,anon,authenticated,service_role;
grant execute on function eps.appearance_on_scan(eps.jobs,uuid) to eps_candidate_apply_owner;

do $m30_patch$declare source text;definition text;found integer;
 needle constant text:=' perform eps.profile_record_scan(candidate_id,media_id,job.id,';
 patch constant text:=' perform eps.appearance_on_scan(job,candidate_id);
 perform eps.profile_record_scan(candidate_id,media_id,job.id,';begin
 select replace(prosrc,E'\r\n',E'\n'),replace(pg_get_functiondef(oid),E'\r\n',E'\n') into source,definition from pg_proc where oid='eps.apply_candidate_scan(uuid,uuid,text,text,jsonb)'::regprocedure;
 found:=(length(source)-length(replace(source,needle,'')))/length(needle);
 if found<>1 or position(patch in source)>0 then raise exception 'M30_ANCHOR_REQUIRED:%',found;end if;
 execute replace(definition,source,replace(source,needle,patch));
end$m30_patch$;
