-- m58: reading a brief no longer times out (MCP bug report 2026-12-06, EPS-03).
-- eps_submit_specs took 14.3 s for one call on the live database (rolled-back dry run, 2026-12-06 14:16 UTC), past the
-- 8 s statement timeout, so start_presentation with brief_text always failed with 57014. A per-line profile put 13 s
-- in the two idempotency policies of eps_specs_submit_owner: they matched the remembered job as
-- `visible_job.id::text = response->>'job_id'`. The cast hides jobs.id from its index, so every check scanned all
-- jobs and ran the jobs read policy (eps.specs_scope) on each row first (1,041 ms per check against 19 ms for the
-- uuid lookup), about ten times per submit.
-- This compares uuids instead (a non-uuid value matches nothing, as before). The visible-job and specs_scope
-- conditions are unchanged, so who may read or write these receipts is unchanged.
-- Policy-only and exact-once: the two policies must still hold the text comparison. Applies after m57 (history 101).
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m58_target$begin
 if current_user<>'postgres'then raise exception'M58_TARGET_REQUIRED';end if;
 if to_regclass('eps.user_display_preferences')is null then raise exception'M58_REQUIRES_M57';end if;
 if(select count(*)from pg_policies where schemaname='eps'and tablename='idempotency_records'
   and policyname in('specs_submit_idempotency_read','specs_submit_idempotency_insert')
   and(coalesce(qual,'')||coalesce(with_check,''))like'%(visible_job.id)::text = %')<>2 then raise exception'M58_TARGET_CHANGED';end if;
end$m58_target$;

alter policy specs_submit_idempotency_read on eps.idempotency_records using(
 principal_id=auth.uid() and(
  (operation='specs.submit_specs' and exists(select 1 from eps.jobs visible_job
    where visible_job.id=case when(idempotency_records.response->>'job_id')~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then(idempotency_records.response->>'job_id')::uuid end
     and eps.specs_scope(visible_job.workspace_id,true)))
  or(operation='jobs.enqueue'and key like'specs.submit:%'and exists(select 1 from eps.jobs visible_job
    where visible_job.id=case when(idempotency_records.response->>'id')~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then(idempotency_records.response->>'id')::uuid end
     and eps.specs_scope(visible_job.workspace_id,true)))));

alter policy specs_submit_idempotency_insert on eps.idempotency_records with check(
 principal_id=auth.uid() and operation='specs.submit_specs' and exists(select 1 from eps.jobs visible_job
  where visible_job.id=case when(idempotency_records.response->>'job_id')~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then(idempotency_records.response->>'job_id')::uuid end
   and eps.specs_scope(visible_job.workspace_id,true)));

do $m58_check$begin
 if exists(select 1 from pg_policies where schemaname='eps'and tablename='idempotency_records'
   and policyname in('specs_submit_idempotency_read','specs_submit_idempotency_insert')
   and(coalesce(qual,'')||coalesce(with_check,''))like'%::text = %')then raise exception'M58_TEXT_COMPARISON_REMAINS';end if;
 if(select count(*)from pg_policies where schemaname='eps'and tablename='idempotency_records'
   and policyname in('specs_submit_idempotency_read','specs_submit_idempotency_insert')
   and(coalesce(qual,'')||coalesce(with_check,''))like'%specs_scope(visible_job.workspace_id, true)%')<>2 then raise exception'M58_SCOPE_CHANGED';end if;
end$m58_check$;
