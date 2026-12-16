-- m81: whether the signed-in user's Claude is connected to the Studio (c18 welcome setup; owner request 2026-12-16).
-- Until now the app asked people to say "connected" or "not connected" and kept the answer in the browser. A Claude
-- connector sign-in already leaves a row in auth.sessions with oauth_client_id = the connector client, and the enabled
-- connector clients are listed in eps.mcp_oauth_resources (m07). eps_get_my_claude_connection() counts the caller's own
-- live sessions made through an enabled client: {connected, sessions}. Nothing about any other user is readable.
-- Guidance only: it never grants anything and is never an authorization source.
-- Only the auth.sessions columns m07 already discovered and checks are used (id, user_id, oauth_client_id, not_after).
-- The function is owned by a dedicated no-login role with column SELECT on those two tables, limited by its own RLS
-- policies to the caller's connector sessions and to enabled registry rows (the m07 eps_oauth_consent_owner pattern).
-- Execute goes to authenticated only, never PUBLIC; the worker role must not reach it (m50), checked before commit.
-- Additive: one role, two policies, one function. No existing object, policy, grant or Auth setting is changed.
-- A second run is refused. Local/replica only until the owner approves the release.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m81_target$begin
 if current_user<>'postgres'then raise exception'M81_TARGET_REQUIRED';end if;
 if to_regclass('eps.mcp_oauth_resources')is null then raise exception'M81_REQUIRES_M07_OAUTH_REGISTRY';end if;
 if exists(select 1 from(values('id','uuid'),('user_id','uuid'),('oauth_client_id','uuid'),('not_after','timestamp with time zone'))v(name,type)
   where not exists(select 1 from pg_attribute a where a.attrelid='auth.sessions'::regclass and a.attname=v.name and format_type(a.atttypid,a.atttypmod)=v.type and not a.attisdropped))
 then raise exception'M81_DISCOVERED_SESSION_COLUMNS_REQUIRED';end if;
 if exists(select 1 from pg_roles where rolname='eps_claude_link_owner')or to_regprocedure('public.eps_get_my_claude_connection()')is not null
 then raise exception'M81_ALREADY_APPLIED';end if;
end$m81_target$;

create role eps_claude_link_owner nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
grant eps_claude_link_owner to postgres;
grant usage on schema auth,eps,public to eps_claude_link_owner;
grant select(user_id,oauth_client_id,not_after)on auth.sessions to eps_claude_link_owner;
grant select(client_id,enabled)on eps.mcp_oauth_resources to eps_claude_link_owner;
grant execute on function eps.fail(text,text,integer,bigint)to eps_claude_link_owner;
-- A missing grant option only WARNs; refuse to continue unless every privilege above really took (m07 needed the same).
do $m81_grants$begin
 if not has_schema_privilege('eps_claude_link_owner','auth','USAGE')or not has_schema_privilege('eps_claude_link_owner','eps','USAGE')
  or not has_column_privilege('eps_claude_link_owner','auth.sessions','user_id','SELECT')
  or not has_column_privilege('eps_claude_link_owner','auth.sessions','oauth_client_id','SELECT')
  or not has_column_privilege('eps_claude_link_owner','auth.sessions','not_after','SELECT')
  or not has_column_privilege('eps_claude_link_owner','eps.mcp_oauth_resources','client_id','SELECT')
  or not has_column_privilege('eps_claude_link_owner','eps.mcp_oauth_resources','enabled','SELECT')
 then raise exception'M81_OWNER_GRANTS_NOT_EFFECTIVE';end if;
end$m81_grants$;
-- Only the caller's own connector sessions (browser sessions have no oauth_client_id and stay invisible).
create policy claude_link_own_connector_sessions on auth.sessions for select to eps_claude_link_owner
 using(user_id=(select auth.uid())and oauth_client_id is not null);
create policy claude_link_enabled_registry on eps.mcp_oauth_resources for select to eps_claude_link_owner
 using((select auth.uid())is not null and enabled);

create function public.eps_get_my_claude_connection()returns jsonb language plpgsql stable security definer set search_path=''as $$
declare principal uuid:=auth.uid();live integer;begin
 if principal is null then perform eps.fail('ACCESS_DENIED','Sign in to read your Claude connection.',403,null);end if;
 select count(*)into live from auth.sessions s
  where s.user_id=principal and s.oauth_client_id is not null
   and(s.not_after is null or s.not_after>clock_timestamp())
   and exists(select 1 from eps.mcp_oauth_resources r where r.client_id=s.oauth_client_id and r.enabled);
 live:=least(live,99);
 return jsonb_build_object('connected',live>0,'sessions',live);
end$$;
comment on function public.eps_get_my_claude_connection()is 'm81: the caller''s own live Claude connector sessions (enabled eps.mcp_oauth_resources clients). Guidance only; never an authorization source.';

grant create on schema public to eps_claude_link_owner;
alter function public.eps_get_my_claude_connection()owner to eps_claude_link_owner;
revoke create on schema public from eps_claude_link_owner;
revoke all on function public.eps_get_my_claude_connection()from public,anon,authenticated,service_role;
grant execute on function public.eps_get_my_claude_connection()to authenticated;

-- m50 guard: the worker login role must not reach the new function.
do $m81_worker$begin
 if exists(select 1 from pg_roles where rolname='eps_specs_runtime')
   and has_function_privilege('eps_specs_runtime','public.eps_get_my_claude_connection()','EXECUTE')then raise exception'M81_WORKER_ALLOWLIST_MISMATCH';end if;
end$m81_worker$;
