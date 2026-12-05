-- m43 guest sliding sessions: a session slides forward on use (at most one write per five minutes), never past the
-- link's expiry; an expired session can be replaced by reopening a live link; revoking the link ends sessions and
-- reopening at once; the TTL range check; cleanup of stale sessions. Synthetic identities only. Runs as supabase_admin
-- on the disposable replica after m43; one transaction, rolled back; the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
-- A cycle 12 client (m48 gives the cycle 12 response shapes only to clients declaring this contract).
select set_config('request.headers','{"x-eps-contract":"2026-12-cycle12"}',true);
set local search_path='';
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz;
-- The m35 replica image lacks the live database's usage grant on schema extensions for the guest gateway owner
-- (hmac in eps.review_gateway_verify); granted here inside the rolled-back transaction only.
grant usage on schema extensions to eps_guest_owner;
create temp table m43_result(key text primary key,value jsonb not null);
grant all on m43_result to public;
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'M43_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into m43_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub','c42a0000-0000-4000-8000-0000000000a1','role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub','c42a0000-0000-4000-8000-0000000000a1',true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);return r;
end$$;
create function pg_temp.proof(p_operation text,p_input jsonb)returns jsonb language plpgsql volatile as $$declare issued bigint:=floor(extract(epoch from clock_timestamp())*1000);nonce text:=encode(extensions.gen_random_bytes(16),'hex');begin
 return jsonb_build_object('issued_at',issued,'nonce',nonce,'signature',encode(extensions.hmac(convert_to(eps.cast_canonical(jsonb_build_object('operation',p_operation,'input',p_input,'issued_at',issued,'nonce',nonce)),'UTF8'),(select backend_key from eps.review_gateway_config where id),'sha256'),'hex'));
end$$;
-- Guest calls run as anon, the way the web gateway calls them.
create function pg_temp.guest(p_operation text,p_input jsonb)returns jsonb language plpgsql volatile as $$declare r jsonb;proof jsonb:=pg_temp.proof(p_operation,p_input);begin
 execute 'set local role anon';r:=public.eps_guest_operation(p_operation,p_input,proof);execute 'reset role';return r;
exception when others then execute 'reset role';raise;end$$;
create function pg_temp.guest_err(p_operation text,p_input jsonb)returns text language plpgsql volatile as $$begin perform pg_temp.guest(p_operation,p_input);return 'none';
exception when others then return sqlerrm;end$$;
-- Links are inserted directly: creating one through the API needs the web server's signed credential.
create function pg_temp.link(p_series uuid,p_digest text)returns uuid language sql as $$
 insert into eps.review_links(series_id,label,token_digest,token_generation,export_revision,expires_at,download_enabled,created_by)
 values(p_series,'M43 link',p_digest,1,1,clock_timestamp()+interval'30days',true,'c42a0000-0000-4000-8000-0000000000a1') returning id$$;
create function pg_temp.expiry(p_digest text)returns timestamptz language sql as $$select expires_at from eps.guest_sessions where session_token_digest=p_digest$$;

insert into auth.users(id,instance_id,aud,role,email) values('c42a0000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m43-producer@example.invalid');
insert into public.app_capability_grants(principal_id,capability) select 'c42a0000-0000-4000-8000-0000000000a1',capability
 from unnest(array['projects.read','workspaces.read','workspaces.write','cast.read','cast.write','presentations.generate','review_links.manage']) capability;
insert into public.projects(id,name) values('c42a0000-0000-4000-8000-00000000c001','M43 project');
insert into public.project_memberships(project_id,principal_id,can_write) values('c42a0000-0000-4000-8000-00000000c001','c42a0000-0000-4000-8000-0000000000a1',true);
insert into eps.workspaces(id,project_id,draft_revision) values('c42a0000-0000-4000-8000-00000000d001','c42a0000-0000-4000-8000-00000000c001',1);
insert into eps.app_settings(singleton,template_version) values(true,'1.4.5') on conflict(singleton) do update set template_version='1.4.5',default_audience_preset_id=null;
insert into eps.audience_presets(id,key,label,scope) values('c42a0000-0000-4000-8000-0000000a1c01','m43-client','Client','external');
insert into eps.review_gateway_config(id,enabled,backend_key,session_ttl_seconds) values(true,true,decode(repeat('42',32),'hex'),3600) on conflict(id) do update set enabled=true,backend_key=excluded.backend_key,session_ttl_seconds=3600;

do $t$declare series jsonb;link jsonb;link_id uuid;a jsonb;before timestamptz;after timestamptz;begin
 series:=pg_temp.as_user($q$select public.eps_create_presentation_series(jsonb_build_object('workspace_id','c42a0000-0000-4000-8000-00000000d001','output_type','shortlist','audience_preset_id','c42a0000-0000-4000-8000-0000000a1c01'),'m43-series-create-key')$q$);
 link_id:=pg_temp.link((series->>'id')::uuid,repeat('a',64));perform set_config('m43.link',link_id::text,true);

 -- Open: the session lasts the configured TTL (one hour).
 a:=pg_temp.guest('open',jsonb_build_object('token_digest',repeat('a',64),'session_digest',repeat('1',64)));
 perform pg_temp.ok('open_ttl_one_hour',pg_temp.expiry(repeat('1',64)) between clock_timestamp()+interval'59minutes' and clock_timestamp()+interval'61minutes');

 -- Use near the end slides the expiry forward by the TTL.
 update eps.guest_sessions set expires_at=clock_timestamp()+interval'10minutes' where session_token_digest=repeat('1',64);
 a:=pg_temp.guest('session',jsonb_build_object('session_digest',repeat('1',64)));
 perform pg_temp.ok('session_slides_forward',pg_temp.expiry(repeat('1',64)) between clock_timestamp()+interval'59minutes' and clock_timestamp()+interval'61minutes',a);
 perform pg_temp.ok('access_dto_reports_new_expiry',(a->>'expires_at')::timestamptz>clock_timestamp()+interval'59minutes',a);

 -- A recent session is not rewritten on every call (at most once per five minutes).
 update eps.guest_sessions set expires_at=clock_timestamp()+interval'58minutes' where session_token_digest=repeat('1',64);
 before:=pg_temp.expiry(repeat('1',64));perform pg_temp.guest('get_current_version',jsonb_build_object('session_digest',repeat('1',64)));
 perform pg_temp.ok('no_hot_rewrite',pg_temp.expiry(repeat('1',64))=before);

 -- Never past the link's own expiry.
 update eps.review_links set expires_at=clock_timestamp()+interval'20minutes' where id=link_id;
 update eps.guest_sessions set expires_at=clock_timestamp()+interval'2minutes' where session_token_digest=repeat('1',64);
 perform pg_temp.guest('session',jsonb_build_object('session_digest',repeat('1',64)));
 after:=pg_temp.expiry(repeat('1',64));
 perform pg_temp.ok('capped_by_link_expiry',after=(select expires_at from eps.review_links where id=link_id),jsonb_build_object('session',after));
 update eps.review_links set expires_at=clock_timestamp()+interval'30days' where id=link_id;

 -- An expired session is refused; reopening the live link gives a new working session.
 update eps.guest_sessions set expires_at=clock_timestamp()-interval'1second' where session_token_digest=repeat('1',64);
 perform pg_temp.ok('expired_session_refused',pg_temp.guest_err('session',jsonb_build_object('session_digest',repeat('1',64)))='REVIEW_UNAVAILABLE');
 a:=pg_temp.guest('open',jsonb_build_object('token_digest',repeat('a',64),'session_digest',repeat('2',64)));
 perform pg_temp.ok('reopen_after_expiry',pg_temp.guest('session',jsonb_build_object('session_digest',repeat('2',64)))->>'series_id'=series->>'id');

 -- Revoking the link ends live sessions and reopening at once.
 update eps.guest_sessions set expires_at=clock_timestamp()+interval'2minutes' where session_token_digest=repeat('2',64);before:=pg_temp.expiry(repeat('2',64));
 perform pg_temp.as_user(format($q$select public.eps_revoke_review_link(%L,'{"row_version":1}','m43-link-revoke-key')$q$,link_id));
 perform pg_temp.ok('revoke_ends_session',pg_temp.guest_err('session',jsonb_build_object('session_digest',repeat('2',64)))='REVIEW_UNAVAILABLE');
 perform pg_temp.ok('revoke_ends_reopen',pg_temp.guest_err('open',jsonb_build_object('token_digest',repeat('a',64),'session_digest',repeat('3',64)))='REVIEW_UNAVAILABLE');
 perform pg_temp.ok('revoked_session_not_slid',pg_temp.expiry(repeat('2',64))=before);
end$t$;

-- A rotated link refuses reopening with the old token, and its sessions end.
do $t$declare series jsonb;link_id uuid;begin
 series:=pg_temp.as_user($q$select public.eps_create_presentation_series(jsonb_build_object('workspace_id','c42a0000-0000-4000-8000-00000000d001','output_type','final','audience_preset_id','c42a0000-0000-4000-8000-0000000a1c01'),'m43-series-create-key-3')$q$);
 link_id:=pg_temp.link((series->>'id')::uuid,repeat('c',64));
 perform pg_temp.guest('open',jsonb_build_object('token_digest',repeat('c',64),'session_digest',repeat('6',64)));
 update eps.review_links set token_digest=repeat('d',64),token_generation=token_generation+1 where id=link_id; -- what rotate does to the token
 perform pg_temp.ok('rotated_old_token_refused',pg_temp.guest_err('open',jsonb_build_object('token_digest',repeat('c',64),'session_digest',repeat('7',64)))='REVIEW_UNAVAILABLE');
 perform pg_temp.ok('rotated_session_ends',pg_temp.guest_err('session',jsonb_build_object('session_digest',repeat('6',64)))='REVIEW_UNAVAILABLE');
end$t$;

-- The TTL is configurable within 900..14400 seconds and open uses it.
do $t$declare series jsonb;link jsonb;bad text;begin
 begin update eps.review_gateway_config set session_ttl_seconds=100 where id;bad:='none';exception when check_violation then bad:='check';end;
 perform pg_temp.ok('ttl_range_enforced',bad='check');
 update eps.review_gateway_config set session_ttl_seconds=7200 where id;
 series:=pg_temp.as_user($q$select public.eps_create_presentation_series(jsonb_build_object('workspace_id','c42a0000-0000-4000-8000-00000000d001','output_type','selection','audience_preset_id','c42a0000-0000-4000-8000-0000000a1c01'),'m43-series-create-key-2')$q$);
 perform pg_temp.link((series->>'id')::uuid,repeat('b',64));
 perform pg_temp.guest('open',jsonb_build_object('token_digest',repeat('b',64),'session_digest',repeat('4',64)));
 perform pg_temp.ok('open_uses_configured_ttl',pg_temp.expiry(repeat('4',64)) between clock_timestamp()+interval'119minutes' and clock_timestamp()+interval'121minutes');
end$t$;

-- Stale sessions with no feedback are cleaned up with their idempotency rows; recent ones stay.
do $t$declare stale uuid;begin
 insert into eps.guest_sessions(review_link_id,session_token_digest,link_token_generation,expires_at)
  select review_link_id,repeat('5',64),link_token_generation,clock_timestamp()-interval'8days' from eps.guest_sessions where session_token_digest=repeat('4',64) returning id into stale;
 insert into eps.guest_idempotency(session_id,operation,key,request_hash,response) values(stale,'identify','m43-stale-session-key',repeat('0',64),'{}');
 perform pg_temp.guest('session',jsonb_build_object('session_digest',repeat('4',64)));
 perform pg_temp.ok('stale_session_cleaned',not exists(select 1 from eps.guest_sessions where id=stale) and not exists(select 1 from eps.guest_idempotency where session_id=stale));
 perform pg_temp.ok('live_session_kept',exists(select 1 from eps.guest_sessions where session_token_digest=repeat('4',64)));
 -- Outside the 7..30 day window nothing is scanned (bounded cost per gateway call).
 insert into eps.guest_sessions(review_link_id,session_token_digest,link_token_generation,expires_at)
  select review_link_id,repeat('8',64),link_token_generation,clock_timestamp()-interval'40days' from eps.guest_sessions where session_token_digest=repeat('4',64) returning id into stale;
 perform pg_temp.guest('session',jsonb_build_object('session_digest',repeat('4',64)));
 perform pg_temp.ok('cleanup_window_bounded',exists(select 1 from eps.guest_sessions where id=stale));
end$t$;

select jsonb_object_agg(key,value) from m43_result;
rollback;
