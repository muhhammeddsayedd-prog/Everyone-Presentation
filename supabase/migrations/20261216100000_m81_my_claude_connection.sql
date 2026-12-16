-- m81: whether the signed-in user's Claude is connected to the Studio (c18 welcome setup; owner request 2026-12-16).
-- Until now the app asked people to say "connected" or "not connected" and kept the answer in the browser.
-- Owner decision 2026-12-16 ("Record Claude's use"): the live project no longer lets postgres add policies on
-- auth.sessions or pass on auth schema usage, so the Studio cannot list a user's connector sessions. Instead the MCP
-- server notes each Claude connector call: eps_note_claude_use(resource) re-runs the existing m07 own-session check
-- (eps_validate_own_oauth_session: signed delegation, enabled resource/client, live session with openid) and, only when
-- it is active, records (user, session, client, not_after, last seen) in eps.claude_links, at most every 5 minutes.
-- A browser token is never active there, so nobody can mark themselves connected without a working Claude connector.
-- eps_get_my_claude_connection() counts the caller's own notes from enabled clients, seen in the last 60 days and not
-- expired: {connected, sessions}. Guidance only: it never grants anything and is never an authorization source.
-- Both functions are owned by the existing narrow eps_mcp_session_owner (m07), which already reads exactly the caller's
-- own token session and the client registry. No auth.* object, policy or grant is touched.
-- Additive: one table, one policy, two functions, grants on the new table only. A second run is refused.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m81_target$begin
 if current_user<>'postgres'then raise exception'M81_TARGET_REQUIRED';end if;
 if to_regclass('eps.mcp_oauth_resources')is null or not exists(select 1 from pg_roles where rolname='eps_mcp_session_owner')
  or to_regprocedure('public.eps_validate_own_oauth_session(text)')is null
  or (select pg_get_userbyid(proowner)from pg_proc where oid='public.eps_validate_own_oauth_session(text)'::regprocedure)<>'eps_mcp_session_owner'
 then raise exception'M81_REQUIRES_M07_MCP_SESSION';end if;
 if not pg_has_role('postgres','eps_mcp_session_owner','SET')then raise exception'M81_SESSION_OWNER_NOT_SETTABLE';end if;
 if to_regclass('eps.claude_links')is not null or to_regprocedure('public.eps_get_my_claude_connection()')is not null
  or to_regprocedure('public.eps_note_claude_use(text)')is not null
 then raise exception'M81_ALREADY_APPLIED';end if;
end$m81_target$;

create table eps.claude_links(
 user_id uuid not null,
 session_id uuid not null,
 client_id uuid not null,
 not_after timestamptz,
 first_seen_at timestamptz not null default clock_timestamp(),
 last_seen_at timestamptz not null default clock_timestamp(),
 primary key(user_id,session_id)
);
comment on table eps.claude_links is 'm81: Claude connector sessions seen calling the Studio MCP, written only by eps_note_claude_use after the m07 own-session check. Guidance for the welcome guide; never an authorization source.';
alter table eps.claude_links enable row level security;alter table eps.claude_links force row level security;
revoke all on eps.claude_links from public,anon,authenticated,service_role;
grant select,insert,update,delete on eps.claude_links to eps_mcp_session_owner;
create policy claude_links_own on eps.claude_links for all to eps_mcp_session_owner
 using(user_id=(select auth.uid()))with check(user_id=(select auth.uid()));

-- Called by the MCP server after it accepted a Claude token. Re-checks the token itself; a no-op unless it is active.
create function public.eps_note_claude_use(p_resource text)returns jsonb language plpgsql volatile security definer set search_path=''as $$
declare state jsonb;principal uuid;sid uuid;cid uuid;ends timestamptz;begin
 state:=public.eps_validate_own_oauth_session(p_resource);
 if state->'active'is distinct from'true'::jsonb then return jsonb_build_object('noted',false);end if;
 principal:=(state->>'principal_id')::uuid;sid:=(state->>'session_id')::uuid;cid:=(state->>'client_id')::uuid;
 if principal is distinct from auth.uid()then return jsonb_build_object('noted',false);end if;
 select s.not_after into ends from auth.sessions s where s.id=sid and s.user_id=principal and s.oauth_client_id=cid;
 delete from eps.claude_links where user_id=principal and last_seen_at<clock_timestamp()-interval '60 days';
 insert into eps.claude_links as l(user_id,session_id,client_id,not_after)values(principal,sid,cid,ends)
 on conflict(user_id,session_id)do update set last_seen_at=clock_timestamp(),not_after=excluded.not_after,client_id=excluded.client_id
  where l.last_seen_at<clock_timestamp()-interval '5 minutes';
 return jsonb_build_object('noted',true);
end$$;
comment on function public.eps_note_claude_use(text)is 'm81: records the caller''s Claude connector use after eps_validate_own_oauth_session; at most every 5 minutes per session.';

create function public.eps_get_my_claude_connection()returns jsonb language plpgsql stable security definer set search_path=''as $$
declare principal uuid:=auth.uid();live integer;begin
 if principal is null then return jsonb_build_object('connected',false,'sessions',0);end if;
 select count(*)into live from eps.claude_links l
  where l.user_id=principal and l.last_seen_at>clock_timestamp()-interval '60 days'
   and(l.not_after is null or l.not_after>clock_timestamp())
   and exists(select 1 from eps.mcp_oauth_resources r where r.client_id=l.client_id and r.enabled);
 live:=least(live,99);
 return jsonb_build_object('connected',live>0,'sessions',live);
end$$;
comment on function public.eps_get_my_claude_connection()is 'm81: the caller''s own Claude connector sessions seen in the last 60 days (enabled clients, not expired). Guidance only; never an authorization source.';

grant create on schema public to eps_mcp_session_owner;
alter function public.eps_note_claude_use(text)owner to eps_mcp_session_owner;
alter function public.eps_get_my_claude_connection()owner to eps_mcp_session_owner;
revoke create on schema public from eps_mcp_session_owner;
revoke all on function public.eps_note_claude_use(text)from public,anon,authenticated,service_role;
revoke all on function public.eps_get_my_claude_connection()from public,anon,authenticated,service_role;
grant execute on function public.eps_note_claude_use(text)to authenticated;
grant execute on function public.eps_get_my_claude_connection()to authenticated;

-- Refuse unless everything really took, and the m50 worker allowlist stays closed.
do $m81_check$begin
 if not has_table_privilege('eps_mcp_session_owner','eps.claude_links','SELECT,INSERT,UPDATE,DELETE')
  or has_table_privilege('authenticated','eps.claude_links','SELECT')or has_table_privilege('anon','eps.claude_links','SELECT')
  or has_function_privilege('anon','public.eps_get_my_claude_connection()','EXECUTE')
  or has_function_privilege('anon','public.eps_note_claude_use(text)','EXECUTE')
 then raise exception'M81_GRANTS_NOT_EFFECTIVE';end if;
 if exists(select 1 from pg_roles where rolname='eps_specs_runtime')
   and(has_function_privilege('eps_specs_runtime','public.eps_get_my_claude_connection()','EXECUTE')
    or has_function_privilege('eps_specs_runtime','public.eps_note_claude_use(text)','EXECUTE'))
 then raise exception'M81_WORKER_ALLOWLIST_MISMATCH';end if;
end$m81_check$;
