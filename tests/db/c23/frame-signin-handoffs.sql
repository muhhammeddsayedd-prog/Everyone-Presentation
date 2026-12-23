-- c23 Studio inside Kylon: the window sign-in hand-over (migration 20261223100000). Callers act as anon (before
-- sign-in); they reach only the row whose key they give, and only through the three functions. Disposable replica
-- only. Synthetic data only; rolled back; the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
create temp table c23_result(key text primary key,value jsonb not null);
grant all on c23_result to anon,authenticated;
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'C23_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into c23_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_role(p_role text,p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('role',p_role)::text,true);execute format('set local role %I',p_role);
 execute p_sql into r;execute 'reset role';perform set_config('request.jwt.claims','',true);
 return r;
end$$;
create function pg_temp.fails(p_role text,p_sql text) returns text language plpgsql as $$begin
 perform pg_temp.as_role(p_role,p_sql);return null;
exception when others then execute 'reset role';return sqlerrm;
end$$;
create function pg_temp.k(p text) returns text language sql as $$ select repeat(p,64) $$;
create function pg_temp.box(p text) returns text language sql as $$ select 'v1.k1.'||repeat('A',16)||'.'||repeat(p,30)||'.'||repeat('C',22) $$;

-- Who can reach what.
select pg_temp.ok('table_closed_to_anon',pg_temp.fails('anon','select to_jsonb(count(*)) from eps.frame_signin_handoffs') like 'permission denied%');
select pg_temp.ok('table_closed_to_authenticated',pg_temp.fails('authenticated','select to_jsonb(count(*)) from eps.frame_signin_handoffs') like 'permission denied%');
select pg_temp.ok('rls_on',(select relrowsecurity from pg_class where oid='eps.frame_signin_handoffs'::regclass));
select pg_temp.ok('no_public_execute',not exists(select 1 from pg_proc p,aclexplode(p.proacl) a where p.proname like 'eps_frame_signin_%' and a.grantee=0));
select pg_temp.ok('owner_cannot_log_in',not (select rolcanlogin from pg_roles where rolname='eps_frame_signin_owner')
 and not (select rolbypassrls from pg_roles where rolname='eps_frame_signin_owner') and not (select rolsuper from pg_roles where rolname='eps_frame_signin_owner'));
select pg_temp.ok('owner_has_no_create',not has_schema_privilege('eps_frame_signin_owner','public','create') and not has_schema_privilege('eps_frame_signin_owner','eps','create'));
select pg_temp.ok('definer_fixed_search_path',(select bool_and(prosecdef and proconfig=array['search_path=""']) from pg_proc where proname like 'eps_frame_signin_%'),
 (select jsonb_agg(proconfig) from pg_proc where proname like 'eps_frame_signin_%'));

-- start → pending; the same key twice is refused; inputs checked.
select pg_temp.ok('start_pending',(pg_temp.as_role('anon',format('select public.eps_frame_signin_start(%L,%L)',pg_temp.k('a'),pg_temp.box('B'))))->>'state'='pending');
select pg_temp.ok('start_twice_conflict',pg_temp.fails('anon',format('select public.eps_frame_signin_start(%L,%L)',pg_temp.k('a'),pg_temp.box('B')))='FRAME_SIGNIN_CONFLICT');
select pg_temp.ok('start_bad_key',pg_temp.fails('anon',format('select public.eps_frame_signin_start(%L,%L)','ABC',pg_temp.box('B')))='INVALID_REQUEST');
select pg_temp.ok('start_bad_box',pg_temp.fails('anon',format('select public.eps_frame_signin_start(%L,%L)',pg_temp.k('b'),'plain-google-code')) is not null);
select pg_temp.ok('expires_in_ten_minutes',(select expires_at-created_at between interval '9 minutes 59 seconds' and interval '10 minutes 1 second' from eps.frame_signin_handoffs where handoff_key=pg_temp.k('a')));

-- Before Google: pending. Unknown keys: unknown.
select pg_temp.ok('redeem_pending',(pg_temp.as_role('anon',format('select public.eps_frame_signin_redeem(%L)',pg_temp.k('a'))))->>'state'='pending');
select pg_temp.ok('redeem_unknown',(pg_temp.as_role('anon',format('select public.eps_frame_signin_redeem(%L)',pg_temp.k('f'))))->>'state'='unknown');
select pg_temp.ok('deposit_unknown',pg_temp.fails('anon',format('select public.eps_frame_signin_deposit(%L,%L,null)',pg_temp.k('f'),pg_temp.box('D')))='FRAME_SIGNIN_UNKNOWN');
select pg_temp.ok('deposit_both',pg_temp.fails('anon',format('select public.eps_frame_signin_deposit(%L,%L,%L)',pg_temp.k('a'),pg_temp.box('D'),'cancelled'))='INVALID_REQUEST');
select pg_temp.ok('deposit_neither',pg_temp.fails('anon',format('select public.eps_frame_signin_deposit(%L,null,null)',pg_temp.k('a')))='INVALID_REQUEST');
select pg_temp.ok('deposit_bad_failure',pg_temp.fails('anon',format('select public.eps_frame_signin_deposit(%L,null,%L)',pg_temp.k('a'),'other'))='INVALID_REQUEST');

-- Google's code arrives → ready (two more minutes); a second deposit is refused.
select pg_temp.ok('deposit_ready',(pg_temp.as_role('anon',format('select public.eps_frame_signin_deposit(%L,%L,null)',pg_temp.k('a'),pg_temp.box('D'))))->>'state'='ready');
select pg_temp.ok('ready_two_minutes',(select expires_at-settled_at=interval '2 minutes' from eps.frame_signin_handoffs where handoff_key=pg_temp.k('a')));
select pg_temp.ok('deposit_again_conflict',pg_temp.fails('anon',format('select public.eps_frame_signin_deposit(%L,null,%L)',pg_temp.k('a'),'cancelled'))='FRAME_SIGNIN_CONFLICT');

-- Taken once (as the signed-out window: anon), then consumed; the boxes are cleared.
select pg_temp.ok('redeem_ready',(select r->>'state'='ready' and r->>'pkce_box'=pg_temp.box('B') and r->>'code_box'=pg_temp.box('D')
 from pg_temp.as_role('anon',format('select public.eps_frame_signin_redeem(%L)',pg_temp.k('a'))) r));
select pg_temp.ok('redeem_again_consumed',(pg_temp.as_role('anon',format('select public.eps_frame_signin_redeem(%L)',pg_temp.k('a'))))->>'state'='consumed');
select pg_temp.ok('boxes_cleared',(select pkce_box is null and code_box is null and consumed_at is not null from eps.frame_signin_handoffs where handoff_key=pg_temp.k('a')));
select pg_temp.ok('deposit_after_consumed',pg_temp.fails('anon',format('select public.eps_frame_signin_deposit(%L,%L,null)',pg_temp.k('a'),pg_temp.box('E')))='FRAME_SIGNIN_CONFLICT');
-- A signed-in tab (authenticated) uses the same functions.
select pg_temp.ok('authenticated_start',(pg_temp.as_role('authenticated',format('select public.eps_frame_signin_start(%L,%L)',pg_temp.k('c'),pg_temp.box('B'))))->>'state'='pending');

-- Cancelled at Google → failed, kept as failed until it expires.
select pg_temp.as_role('anon',format('select public.eps_frame_signin_start(%L,%L)',pg_temp.k('d'),pg_temp.box('B')));
select pg_temp.ok('deposit_failed',(pg_temp.as_role('anon',format('select public.eps_frame_signin_deposit(%L,null,%L)',pg_temp.k('d'),'cancelled')))->>'state'='failed');
select pg_temp.ok('redeem_failed',(select r->>'state'='failed' and r->>'failure'='cancelled' and not r ? 'pkce_box' from pg_temp.as_role('anon',format('select public.eps_frame_signin_redeem(%L)',pg_temp.k('d'))) r));

-- Too slow: expired for both the pop-up and the window, and a ready row past its two minutes is never handed out.
select pg_temp.as_role('anon',format('select public.eps_frame_signin_start(%L,%L)',pg_temp.k('e'),pg_temp.box('B')));
update eps.frame_signin_handoffs set expires_at=clock_timestamp()-interval '1 second' where handoff_key=pg_temp.k('e');
select pg_temp.ok('deposit_expired',pg_temp.fails('anon',format('select public.eps_frame_signin_deposit(%L,%L,null)',pg_temp.k('e'),pg_temp.box('D')))='FRAME_SIGNIN_EXPIRED');
select pg_temp.ok('redeem_expired',(pg_temp.as_role('anon',format('select public.eps_frame_signin_redeem(%L)',pg_temp.k('e'))))->>'state'='expired');
select pg_temp.as_role('anon',format('select public.eps_frame_signin_start(%L,%L)',pg_temp.k('9'),pg_temp.box('B')));
select pg_temp.as_role('anon',format('select public.eps_frame_signin_deposit(%L,%L,null)',pg_temp.k('9'),pg_temp.box('D')));
update eps.frame_signin_handoffs set expires_at=clock_timestamp()-interval '1 second' where handoff_key=pg_temp.k('9');
select pg_temp.ok('ready_expired_not_given',(pg_temp.as_role('anon',format('select public.eps_frame_signin_redeem(%L)',pg_temp.k('9'))))->>'state'='expired');

-- Old rows go as new sign-ins start; too many waiting sign-ins: busy.
update eps.frame_signin_handoffs set expires_at=clock_timestamp()-interval '2 hours' where handoff_key=pg_temp.k('e');
select pg_temp.as_role('anon',format('select public.eps_frame_signin_start(%L,%L)',pg_temp.k('1'),pg_temp.box('B')));
select pg_temp.ok('old_rows_removed',not exists(select 1 from eps.frame_signin_handoffs where handoff_key=pg_temp.k('e')));
insert into eps.frame_signin_handoffs(handoff_key,pkce_box) select encode(sha256(convert_to('c23-busy-'||i,'utf8')),'hex'),pg_temp.box('B') from generate_series(1,2000) i;
select pg_temp.ok('busy',pg_temp.fails('anon',format('select public.eps_frame_signin_start(%L,%L)',pg_temp.k('2'),pg_temp.box('B')))='FRAME_SIGNIN_BUSY');

select jsonb_object_agg(key,value order by key) as c23_frame_signin from c23_result;
rollback;
