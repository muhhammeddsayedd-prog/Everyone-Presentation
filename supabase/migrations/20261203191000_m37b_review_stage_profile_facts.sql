-- m37b: the worker's layout check (review_fit) can read profile slide facts again. Additive, forward-only.
--
-- m28 (profile slide height) made eps.review_snapshot_data (security invoker) call eps.profile_slide_facts and granted
-- EXECUTE to eps_review_owner (the app's review path) but not to eps_review_stage_owner, the definer of the worker's
-- review stage functions (eps.review_stage_source_matches, eps.claim_review_job_stage, eps.recover_review_job_stages).
-- Since 2026-11-29 every review_fit dispatch and review recovery failed with 42501 "permission denied for function
-- profile_slide_facts" (worker: RUNTIME_UNAVAILABLE, jobs: DISPATCH_UNAVAILABLE), so the layout check before Generate
-- could not run. This grants exactly that one EXECUTE. Nothing else changes. A second run is refused.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m37b_target$begin
 if current_user<>'postgres'then raise exception'M37B_TARGET_REQUIRED';end if;
 if to_regprocedure('eps.profile_slide_facts(uuid,jsonb)')is null or not exists(select 1 from pg_roles where rolname='eps_review_stage_owner')
 then raise exception'M37B_REQUIRES_M28';end if;
 if has_function_privilege('eps_review_stage_owner','eps.profile_slide_facts(uuid,jsonb)','EXECUTE')then raise exception'M37B_ALREADY_APPLIED';end if;
end$m37b_target$;

grant execute on function eps.profile_slide_facts(uuid,jsonb) to eps_review_stage_owner;

do $m37b_readback$begin
 if not has_function_privilege('eps_review_stage_owner','eps.profile_slide_facts(uuid,jsonb)','EXECUTE')
 or has_function_privilege('public','eps.profile_slide_facts(uuid,jsonb)','EXECUTE')
 then raise exception'M37B_READBACK_FAILED';end if;
end$m37b_readback$;
