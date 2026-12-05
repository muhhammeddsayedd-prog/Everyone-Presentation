-- m47b: externals never reach the global talent library; client names follow real access (cycle 12; owner decisions
-- 2026-12-05). Additive, forward-only. Internal behaviour is unchanged.
--
-- 1. eps.external_candidate_linked(candidate): the candidate is in the pool (workspace_candidates, which every
--    assignment goes through) of a workspace whose project the caller holds an active, unexpired membership in, or the
--    caller created it and it is not in any pool yet (an upload in progress).
-- 2. Every SELECT/ALL policy on the candidate tables (candidates and each eps table keyed by candidate_id, plus
--    candidate_media_frames through its media) gains
--      ((select eps.viewer_is_internal()) or eps.external_candidate_linked(<candidate>))
--    so for an external caller every other candidate row is invisible, in every owner role (fail closed). Internal
--    callers and system/guest contexts without a user pass the first (once-per-statement) branch.
-- 3. Library operations raise LIBRARY_UNAVAILABLE (403) for externals: eps_search_candidates, eps_candidate_facets,
--    eps_candidate_role_fits, eps_cast_filter_options, eps_suggest_candidate_filters and eps.cast_library_row_ok;
--    eps_add_workspace_candidate refuses a candidate the external cannot already see.
-- 4. eps.client_access: reading a client now requires a client membership or an active, unexpired membership in one of
--    that client's non-archived projects (the "any non-archived project" branch is gone). Writes are unchanged.
-- Requires m47. A second run is refused (M47B_ALREADY_APPLIED). Local/replica only until the owner approves the release.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m47b_target$begin
 if current_user<>'postgres'then raise exception'M47B_TARGET_REQUIRED';end if;
 if to_regprocedure('eps.external_candidate_linked(uuid)')is not null or to_regprocedure('eps.library_require_internal()')is not null
 then raise exception'M47B_ALREADY_APPLIED';end if;
 if to_regclass('eps.project_invitations')is null or to_regprocedure('eps.viewer_is_internal()')is null
 or not exists(select 1 from pg_roles where rolname='eps_member_owner')then raise exception'M47B_REQUIRES_M47';end if;
 if encode(sha256(convert_to(replace((select prosrc from pg_proc where oid='eps.client_access(uuid,boolean)'::regprocedure),E'\r\n',E'\n'),'UTF8')),'hex')
  <>'90ab94fef551ca4a2ceace08195a8dd55e5ceede6ab380027edd0f6cb0286366'then raise exception'M47B_CLIENT_ACCESS_PREIMAGE_REQUIRED';end if;
end$m47b_target$;

-- 1. Linked-candidate helpers (owner eps_member_owner; they read through the member owner's own policies only) --------
grant select(id,candidate_id,workspace_id,archived_at)on eps.workspace_candidates to eps_member_owner;
grant select(id,project_id,archived_at)on eps.workspaces to eps_member_owner;
grant select(id,created_by)on eps.candidates to eps_member_owner;
grant select(id,candidate_id)on eps.candidate_media to eps_member_owner;
grant select(id,client_id,archived_at)on public.projects to eps_member_owner;

create function eps.external_candidate_linked(p_candidate uuid)returns boolean language sql stable security definer set search_path=''as $$
 select p_candidate is not null and auth.uid()is not null and(
  exists(select 1 from eps.workspace_candidates wc join eps.workspaces w on w.id=wc.workspace_id and w.archived_at is null
    join public.project_memberships m on m.project_id=w.project_id and m.principal_id=auth.uid()and m.active and(m.expires_at is null or m.expires_at>now())
   where wc.candidate_id=p_candidate and wc.archived_at is null)
  or exists(select 1 from eps.candidates c where c.id=p_candidate and c.created_by=auth.uid()
   and not exists(select 1 from eps.workspace_candidates wc where wc.candidate_id=c.id)))
$$;
create function eps.external_media_linked(p_media uuid)returns boolean language sql stable security definer set search_path=''as $$
 select exists(select 1 from eps.candidate_media cm where cm.id=p_media and eps.external_candidate_linked(cm.candidate_id))
$$;
-- A client's name is readable to members of one of its live projects (expiry-aware).
create function eps.client_project_member(p_client uuid)returns boolean language sql stable security definer set search_path=''as $$
 select auth.uid()is not null and exists(select 1 from public.projects p join public.project_memberships m on m.project_id=p.id
  where p.client_id=p_client and p.archived_at is null and m.principal_id=auth.uid()and m.active and(m.expires_at is null or m.expires_at>now()))
$$;
create function eps.library_require_internal()returns void language plpgsql stable set search_path=''as $$begin
 if not eps.viewer_is_internal()then perform eps.fail('LIBRARY_UNAVAILABLE','The talent library is available to the Everyone team only.',403);end if;
end$$;

grant create on schema eps to eps_member_owner;
alter function eps.external_candidate_linked(uuid)owner to eps_member_owner;
alter function eps.external_media_linked(uuid)owner to eps_member_owner;
alter function eps.client_project_member(uuid)owner to eps_member_owner;
alter function eps.library_require_internal()owner to eps_member_owner;
revoke create on schema eps from eps_member_owner;
-- Each answers only about the caller's own access; every candidate policy and owner role evaluates them.
revoke all on function eps.external_candidate_linked(uuid),eps.external_media_linked(uuid),eps.client_project_member(uuid),eps.library_require_internal()from public,anon,authenticated,service_role;
grant execute on function eps.external_candidate_linked(uuid),eps.external_media_linked(uuid),eps.client_project_member(uuid),eps.library_require_internal()to public;

-- 2. Candidate read policies -------------------------------------------------------------------------------------------
do $m47b_policies$declare item record;expr text;patched integer:=0;begin
 for item in select c.oid relid,c.relname,p.polname,pg_get_expr(p.polqual,p.polrelid)qual,
   case when c.relname='candidates'then'id'when c.relname='candidate_media_frames'then'candidate_media_id'else'candidate_id'end col
  from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='eps'and p.polcmd in('r','*')and p.polqual is not null
   and(c.relname in('candidates','candidate_media_frames')or(c.relname<>'workspace_candidates'and exists(select 1 from pg_attribute a
    where a.attrelid=c.oid and a.attname='candidate_id'and not a.attisdropped)))
   and not('eps_member_owner'::regrole=any(p.polroles))
  order by 1,3 loop
  expr:=case when item.relname='candidate_media_frames'then'eps.external_media_linked('||item.col||')'else'eps.external_candidate_linked('||item.col||')'end;
  if position('external_candidate_linked'in item.qual)>0 or position('external_media_linked'in item.qual)>0 then continue;end if;
  execute format('alter policy %I on eps.%I using((%s)and((select eps.viewer_is_internal())or %s))',item.polname,item.relname,item.qual,expr);
  patched:=patched+1;
 end loop;
 if patched<40 then raise exception'M47B_POLICY_COUNT_UNEXPECTED:%',patched;end if;
end$m47b_policies$;

-- The member owner's own reads (created after the loop so they are never wrapped by it).
create policy member_pool_read on eps.workspace_candidates for select to eps_member_owner using(true);
create policy member_workspaces_read on eps.workspaces for select to eps_member_owner using(true);
create policy member_candidates_read on eps.candidates for select to eps_member_owner using(true);
create policy member_candidate_media_read on eps.candidate_media for select to eps_member_owner using(true);

-- 3. Library operations fail closed for externals; 4. client_access ---------------------------------------------------
do $m47b_forward$
declare item record;source text;definition text;replacement text;found integer;
begin
 for item in select * from(values
  ('public.eps_search_candidates(jsonb)',1,$n$perform eps.require_capability('cast.read');$n$,$r$perform eps.require_capability('cast.read');perform eps.library_require_internal();$r$),
  ('public.eps_candidate_facets(jsonb)',1,$n$perform eps.require_capability('cast.read');$n$,$r$perform eps.require_capability('cast.read');perform eps.library_require_internal();$r$),
  ('public.eps_candidate_role_fits(uuid,jsonb)',1,$n$perform eps.require_capability('cast.read');$n$,$r$perform eps.require_capability('cast.read');perform eps.library_require_internal();$r$),
  ('public.eps_cast_filter_options()',1,$n$perform eps.require_capability('cast.read');$n$,$r$perform eps.require_capability('cast.read');perform eps.library_require_internal();$r$),
  ('public.eps_suggest_candidate_filters(uuid)',1,$n$perform eps.require_capability('cast.read');$n$,$r$perform eps.require_capability('cast.read');perform eps.library_require_internal();$r$),
  ('eps.cast_library_row_ok(eps.candidates,jsonb)',1,$n$ select (eps.cast_search_match(p_candidate.facts,p_search) is not null$n$,
   $r$ select (select eps.viewer_is_internal()) and (eps.cast_search_match(p_candidate.facts,p_search) is not null$r$),
  ('public.eps_add_workspace_candidate(uuid,jsonb,text)',1,
   $n$ return eps.cast_mutate('add_workspace_candidate',p_workspace_id,p_input-'slot_id'-'override_requirements',p_idempotency_key);$n$,
   $r$ -- m47b: an external adds only people already in their own projects (or uploads), never from the library.
 if jsonb_typeof(p_input->'candidate_id')='string'and not eps.viewer_is_internal()
  and not eps.external_candidate_linked(eps.input_uuid(p_input->>'candidate_id'))then perform eps.library_require_internal();end if;
 return eps.cast_mutate('add_workspace_candidate',p_workspace_id,p_input-'slot_id'-'override_requirements',p_idempotency_key);$r$),
  ('eps.client_access(uuid,boolean)',1,$n$or (not p_write and exists(select 1 from public.projects p where p.client_id=p_client and p.archived_at is null)))$n$,
   $r$or (not p_write and eps.client_project_member(p_client)))$r$)
 )v(signature,expected,needle,patch)loop
  select replace(prosrc,E'\r\n',E'\n'),replace(pg_get_functiondef(oid),E'\r\n',E'\n')into source,definition from pg_proc where oid=item.signature::regprocedure;
  found:=(length(source)-length(replace(source,item.needle,'')))/length(item.needle);
  if found<>item.expected or position(item.patch in source)>0 then raise exception'M47B_ANCHOR_REQUIRED:%:%',item.signature,found;end if;
  replacement:=replace(source,item.needle,item.patch);execute replace(definition,source,replacement);
 end loop;
end$m47b_forward$;

-- Readback: every candidate read policy outside the member owner is wrapped; library RPCs and client_access patched.
do $m47b_readback$begin
 if exists(select 1 from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace
   where n.nspname='eps'and p.polcmd in('r','*')and p.polqual is not null and not('eps_member_owner'::regrole=any(p.polroles))
    and(c.relname in('candidates','candidate_media_frames')or(c.relname<>'workspace_candidates'and exists(select 1 from pg_attribute a
     where a.attrelid=c.oid and a.attname='candidate_id'and not a.attisdropped)))
    and pg_get_expr(p.polqual,p.polrelid)not like'%viewer_is_internal%')
 or exists(select 1 from pg_proc where oid in('public.eps_search_candidates(jsonb)'::regprocedure,'public.eps_candidate_facets(jsonb)'::regprocedure,
   'public.eps_candidate_role_fits(uuid,jsonb)'::regprocedure,'public.eps_cast_filter_options()'::regprocedure,'public.eps_suggest_candidate_filters(uuid)'::regprocedure,
   'public.eps_add_workspace_candidate(uuid,jsonb,text)'::regprocedure)and prosrc not like'%eps.library_require_internal()%')
 or(select prosrc from pg_proc where oid='eps.client_access(uuid,boolean)'::regprocedure)like'%p.archived_at is null)))%'
 or(select pg_get_userbyid(proowner)from pg_proc where oid='eps.client_access(uuid,boolean)'::regprocedure)<>'eps_api_owner'
 or(select pg_get_userbyid(proowner)from pg_proc where oid='eps.external_candidate_linked(uuid)'::regprocedure)<>'eps_member_owner'
 then raise exception'M47B_READBACK_FAILED';end if;
end$m47b_readback$;
