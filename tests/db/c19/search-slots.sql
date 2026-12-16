-- c19 (S2, m 20261216190000): an account runs at most 6 Cast Library searches at once. Six other connections hold the
-- account's slots; a seventh search of that account is refused with SEARCH_BUSY (single and list search), another
-- account is not affected, and a slot is free again as soon as its call (transaction) ends.
-- Disposable replica only (development/c17/fresh-replica.sh plus the c19 migrations). Two synthetic accounts, committed
-- through a side connection and deleted at the end; everything else is rolled back. The last line is one JSON result.
\set ON_ERROR_STOP on
begin;
create extension if not exists dblink;
create temp table c19_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'C19_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into c19_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_user uuid,p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub',p_user::text,true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);
 return r;
end$$;
-- The error a search fails with (null when it runs), on its own connection and transaction, so this session never
-- holds a slot itself (a slot taken here would stay held until the test's rollback).
create function pg_temp.fails(p_user uuid,p_sql text) returns text language plpgsql as $$declare r text;begin
 perform dblink_connect('c19probe','dbname=postgres user=supabase_admin');
 perform dblink_exec('c19probe','begin');
 perform dblink_exec('c19probe',format('set local "request.jwt.claim.sub" = %L',p_user::text));
 perform dblink_exec('c19probe',format('set local "request.jwt.claims" = %L',json_build_object('sub',p_user,'role','authenticated')::text));
 perform dblink_exec('c19probe','set local role authenticated');
 select t.x into r from dblink('c19probe',p_sql||'::text') t(x text);
 perform dblink_exec('c19probe','commit');perform dblink_disconnect('c19probe');
 return null;
exception when others then
 r:=sqlerrm;begin perform dblink_disconnect('c19probe');exception when others then null;end;return r;
end$$;
-- A connection that holds one search slot of p_user until it commits.
create function pg_temp.hold(p_conn text,p_user uuid) returns text language plpgsql as $$declare r text;begin
 perform dblink_connect(p_conn,'dbname=postgres user=supabase_admin');
 perform dblink_exec(p_conn,'begin');
 perform dblink_exec(p_conn,format('set local "request.jwt.claim.sub" = %L',p_user::text));
 perform dblink_exec(p_conn,format('set local "request.jwt.claims" = %L',json_build_object('sub',p_user,'role','authenticated')::text));
 select t.x into r from dblink(p_conn,'select eps.cast_search_slot()::text') t(x text);
 return 'held';
exception when others then return sqlerrm;
end$$;

-- Other connections cannot see this transaction's rows, so the two synthetic accounts are committed through a
-- side connection and removed again at the end (and first, in case an earlier run stopped half way).
create function pg_temp.accounts(p_create boolean) returns void language plpgsql as $$begin
 perform dblink_connect('c19setup','dbname=postgres user=supabase_admin');
 perform dblink_exec('c19setup','begin');
 perform dblink_exec('c19setup','set local session_replication_role=replica');
 perform dblink_exec('c19setup',$s$delete from public.app_capability_grants where principal_id in('c19a0000-0000-4000-8000-0000000000aa','c19a0000-0000-4000-8000-0000000000bb')$s$);
 perform dblink_exec('c19setup',$s$delete from auth.users where id in('c19a0000-0000-4000-8000-0000000000aa','c19a0000-0000-4000-8000-0000000000bb')$s$);
 if p_create then
  perform dblink_exec('c19setup',$s$insert into auth.users(id,instance_id,aud,role,email)values
   ('c19a0000-0000-4000-8000-0000000000aa','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c19-slots-a@example.invalid'),
   ('c19a0000-0000-4000-8000-0000000000bb','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c19-slots-b@example.invalid')$s$);
  perform dblink_exec('c19setup',$s$insert into public.app_capability_grants(principal_id,capability) select u,'cast.read' from unnest(array['c19a0000-0000-4000-8000-0000000000aa','c19a0000-0000-4000-8000-0000000000bb']::uuid[]) u$s$);
 end if;
 perform dblink_exec('c19setup','commit');perform dblink_disconnect('c19setup');
end$$;
select pg_temp.accounts(true);

do $test$declare a uuid:='c19a0000-0000-4000-8000-0000000000aa';b uuid:='c19a0000-0000-4000-8000-0000000000bb';i integer;r text;
 single text:='select public.eps_search_candidates(''{"q":"c19 nobody","limit":1}''::jsonb)';
 list text:='select public.eps_search_candidates_batch(''["c19 nobody"]''::jsonb,''{}''::jsonb)';begin
 -- 0. Free slots: both searches run.
 perform pg_temp.ok('free:single',pg_temp.fails(a,single) is null);
 perform pg_temp.ok('free:list',pg_temp.fails(a,list) is null);
 -- 1. Six connections take A's six slots; a seventh slot is refused.
 for i in 1..6 loop
  r:=pg_temp.hold('c19slot'||i,a);
  perform pg_temp.ok('hold:'||i,r='held',to_jsonb(r));
 end loop;
 r:=pg_temp.hold('c19slot7',a);
 perform pg_temp.ok('hold:seventh-refused',r like 'SEARCH_BUSY%',to_jsonb(r));
 -- 2. A's searches are refused with SEARCH_BUSY (before any work); B's still run.
 perform pg_temp.ok('busy:single',pg_temp.fails(a,single) like 'SEARCH_BUSY%',to_jsonb(pg_temp.fails(a,single)));
 perform pg_temp.ok('busy:list',pg_temp.fails(a,list) like 'SEARCH_BUSY%');
 perform pg_temp.ok('other-account:single',pg_temp.fails(b,single) is null);
 perform pg_temp.ok('other-account:list',pg_temp.fails(b,list) is null);
 -- 3. A call that ends frees its slot.
 perform dblink_exec('c19slot1','commit');
 perform pg_temp.ok('freed:single',pg_temp.fails(a,single) is null);
 perform dblink_exec('c19slot2','rollback');
 perform pg_temp.ok('freed-after-error:list',pg_temp.fails(a,list) is null);
 for i in 1..7 loop begin perform dblink_disconnect('c19slot'||i);exception when others then null;end;end loop;
 -- 4. Nothing kept: after the connections close every slot is free again.
 for i in 1..6 loop
  r:=pg_temp.hold('c19again'||i,a);
  perform pg_temp.ok('again:'||i,r='held',to_jsonb(r));
 end loop;
 for i in 1..6 loop perform dblink_disconnect('c19again'||i);end loop;
 -- 5. Grants and the restated budgets.
 perform pg_temp.ok('grants',not has_function_privilege('authenticated','eps.cast_search_slot(integer)','execute')
  and not has_function_privilege('anon','eps.cast_search_slot(integer)','execute') and has_function_privilege('eps_cast_owner','eps.cast_search_slot(integer)','execute'));
 perform pg_temp.ok('budgets',exists(select 1 from pg_proc where oid='public.eps_search_candidates(jsonb)'::regprocedure and 'statement_timeout=15s'=any(proconfig))
  and exists(select 1 from pg_proc where oid='public.eps_search_candidates_batch(jsonb,jsonb)'::regprocedure and 'statement_timeout=20s'=any(proconfig)));
 perform pg_temp.ok('owners',(select pg_get_userbyid(proowner) from pg_proc where oid='public.eps_search_candidates(jsonb)'::regprocedure)='eps_cast_owner'
  and (select pg_get_userbyid(proowner) from pg_proc where oid='public.eps_search_candidates_batch(jsonb,jsonb)'::regprocedure)='eps_cast_owner');
end$test$;
select pg_temp.accounts(false);
select json_build_object('result','passed','checks',(select count(*) from c19_result))::text;
rollback;
