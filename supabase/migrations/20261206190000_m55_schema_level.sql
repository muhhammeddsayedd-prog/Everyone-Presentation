-- m55: schema level for deploy parity (MCP journey layer phase 1; owner approved 2026-12-06).
-- One read-only function: the latest applied migration, the count, and which of the versions the running app requires
-- are missing. Versions can land out of order (m52 after m54), so "latest" alone cannot prove a migration is applied.
-- Signed-in, non-anonymous users only: get_capabilities reports it so a post-deploy check can compare the live app,
-- its tools and its database. It reveals migration version numbers only, nothing else.
-- Additive: one new function; no existing object changes. A second run is refused.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m55_target$begin
 if current_user<>'postgres'then raise exception'M55_TARGET_REQUIRED';end if;
 if to_regclass('supabase_migrations.schema_migrations')is null then raise exception'M55_REQUIRES_MIGRATION_HISTORY';end if;
 if to_regprocedure('public.eps_schema_level(text[])')is not null then raise exception'M55_ALREADY_APPLIED';end if;
end$m55_target$;

create function public.eps_schema_level(p_required text[] default'{}')returns jsonb language plpgsql stable security definer set search_path=''as $$
begin
 if auth.uid()is null or coalesce(auth.jwt()->'is_anonymous','false'::jsonb)<>'false'::jsonb then
  raise exception using errcode='P0001',message='AUTH_REQUIRED',detail='{"message":"Sign in to continue.","status":401}';
 end if;
 if coalesce(cardinality(p_required),0)>64 or exists(select 1 from unnest(coalesce(p_required,'{}'))r where r is null or r!~'^[0-9]{14}$')then
  raise exception using errcode='P0001',message='VALIDATION_FAILED',detail='{"message":"Provide up to 64 migration versions (14 digits).","status":400}';
 end if;
 return jsonb_build_object(
  'latest',(select max(version)from supabase_migrations.schema_migrations),
  'total',(select count(*)::int from supabase_migrations.schema_migrations),
  'missing',coalesce((select jsonb_agg(distinct r order by r)from unnest(coalesce(p_required,'{}'))r
   where not exists(select 1 from supabase_migrations.schema_migrations m where m.version=r)),'[]'::jsonb));
end$$;
comment on function public.eps_schema_level(text[])is 'm55: latest/total applied migrations and which required versions are missing. Read-only; versions only.';
revoke all on function public.eps_schema_level(text[])from public,anon,authenticated,service_role;
grant execute on function public.eps_schema_level(text[])to authenticated;

-- m50 guard: the worker login role must not reach the new function.
do $m55_worker$begin
 if exists(select 1 from pg_roles where rolname='eps_specs_runtime')
   and has_function_privilege('eps_specs_runtime','public.eps_schema_level(text[])','EXECUTE')then raise exception'M55_WORKER_ALLOWLIST_MISMATCH';end if;
end$m55_worker$;
