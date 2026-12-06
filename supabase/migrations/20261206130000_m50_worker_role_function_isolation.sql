-- m50: give the worker role back its exact function allowlist.
--
-- m47 granted eps.viewer_is_internal() to PUBLIC, m47b granted four more candidate-policy helpers to PUBLIC, and m48's
-- eps.cycle12_client() kept the default PUBLIC execute. PUBLIC includes eps_specs_runtime, the worker's login role, so it
-- could suddenly execute 18 functions instead of its 12. The worker's role verification (identitySql in
-- packages/central/src/specs-runtime-gateway.ts) refuses to run with any extra privilege, so from 2026-12-05 20:30 UTC
-- every claim failed with RUNTIME_ROLE_UNVERIFIED, the hosted worker restarted in a loop, and every job stayed queued
-- (downloads, layout measuring, rendering, portrait framing, specs extraction).
--
-- The helpers must stay executable by every role that evaluates the candidate policies (the eps_*_owner roles) and by the
-- API roles, so PUBLIC is replaced by explicit grants to each of those roles, excluding the worker role and every role it
-- inherits from. The check at the end refuses (and rolls back) unless the worker role ends with exactly its allowlist.
do $m50$
declare
  routine regprocedure;
  grantee record;
begin
  foreach routine in array array['eps.viewer_is_internal()','eps.external_candidate_linked(uuid)','eps.external_media_linked(uuid)',
    'eps.client_project_member(uuid)','eps.library_require_internal()','eps.cycle12_client()']::regprocedure[] loop
    execute format('revoke all on function %s from public', routine);
    for grantee in select r.rolname from pg_catalog.pg_roles r
      where (r.rolname like 'eps\_%' escape '\' or r.rolname in ('anon', 'authenticated', 'service_role', 'postgres'))
        and not pg_catalog.pg_has_role('eps_specs_runtime', r.oid, 'USAGE')
      order by r.rolname loop
      execute format('grant execute on function %s to %I', routine, grantee.rolname);
    end loop;
  end loop;
end
$m50$;

do $m50_check$
declare
  expected text[] := array['eps.claim_job_stage(jsonb)', 'eps.get_specs_stage_input(uuid,uuid,text)', 'eps.record_job_event(jsonb)',
    'eps.recover_job_stages(integer)', 'eps.claim_job_outbox(integer)', 'eps.finish_job_outbox(uuid,text,boolean)',
    'eps.get_job_asset_access(jsonb)', 'eps.reserve_job_output(jsonb)', 'eps.complete_job_output(jsonb)', 'eps.store_specs_preparation(jsonb)',
    'eps.claim_job_stage_replay(jsonb,text,text,text)', 'eps.mint_review_media_grant(jsonb)'];
  actual oid[];
begin
  select array_agg(p.oid) into actual from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
   where (n.nspname = 'eps' or n.nspname = 'public' and (p.proname like 'eps\_%' escape '\' or p.prosecdef))
     and pg_catalog.has_function_privilege('eps_specs_runtime', p.oid, 'EXECUTE');
  if coalesce(array_length(actual, 1), 0) <> 12
     or exists (select 1 from unnest(actual) a where a <> all (select to_regprocedure(e)::oid from unnest(expected) e))
  then raise exception 'M50_WORKER_ALLOWLIST_MISMATCH: % functions', coalesce(array_length(actual, 1), 0); end if;
  -- The helpers still answer for the roles that evaluate the candidate policies and for the API roles.
  if not pg_catalog.has_function_privilege('authenticated', 'eps.viewer_is_internal()', 'EXECUTE')
     or not pg_catalog.has_function_privilege('eps_cast_owner', 'eps.external_candidate_linked(uuid)', 'EXECUTE')
     or not pg_catalog.has_function_privilege('eps_member_owner', 'eps.library_require_internal()', 'EXECUTE')
  then raise exception 'M50_POLICY_HELPERS_UNREACHABLE'; end if;
end
$m50_check$;
