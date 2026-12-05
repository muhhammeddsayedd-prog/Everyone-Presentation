-- m42 guest sliding sessions (cycle 12, owner decisions 2026-12-05).
-- A guest review session no longer dies one hour after the link was opened. Every successful session operation slides
-- the session expiry forward by the configured TTL (default 3600 s, now any value from 900 to 14400 s), written at most
-- once every five minutes, and never past the review link's own expiry. Revoked, rotated or expired links still end
-- every session at once (eps.guest_link_for is unchanged). Sessions expired for more than seven days that never gave
-- feedback are cleaned up with their idempotency rows. Requires m06 (+m07 feedback summary, m19) and m41b; ordered after
-- m41b. Exact-once seam: the replaced function bodies are pinned by md5; a second run is refused.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m42_target$begin
 if exists(select 1 from pg_constraint where conname='review_gateway_config_session_ttl_range')
 then raise exception 'M42_ALREADY_APPLIED';end if;
 if current_user<>'postgres' then raise exception 'M42_TARGET_REQUIRED';end if;
 if to_regprocedure('eps.guest_current(text)') is null or to_regprocedure('public.eps_guest_operation(text,jsonb,jsonb)') is null
 or not exists(select 1 from eps.presentation_templates where key='everyone-casting' and version='1.4.5' and registered)
 then raise exception 'M42_REQUIRES_M41B';end if;
 if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='eps.guest_current(text)'::regprocedure)<>'e10b670bb5e882b8fc2df37ba01edabd'
 or (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='eps.guest_cleanup_credentials()'::regprocedure)<>'bf70d0fc15fc3f7d6be6d33d6f986f47'
 then raise exception 'M42_TARGET_CHANGED';end if;
end$m42_target$;

-- 1. The session TTL becomes configurable within a safe range (the value itself stays 3600).
alter table eps.review_gateway_config drop constraint review_gateway_config_session_ttl_seconds_check;
alter table eps.review_gateway_config add constraint review_gateway_config_session_ttl_range check(session_ttl_seconds between 900 and 14400);

-- 2. Every session lookup slides the expiry (at most one write per five minutes, never past the link's expiry).
create or replace function eps.guest_current(p_digest text)returns eps.guest_sessions language plpgsql volatile security invoker set search_path=''as $$
declare item eps.guest_sessions;link eps.review_links;ttl integer;begin
 if p_digest is null or p_digest!~'^[a-f0-9]{64}$'then perform eps.fail('REVIEW_UNAVAILABLE','Review access is unavailable.',404);end if;
 select * into item from eps.guest_sessions where session_token_digest=p_digest;if not found then perform eps.fail('REVIEW_UNAVAILABLE','Review access is unavailable.',404);end if;
 link:=eps.guest_link_for(item);
 select session_ttl_seconds into ttl from eps.review_gateway_config where id;
 if ttl is not null and item.expires_at<least(link.expires_at,clock_timestamp()+make_interval(secs=>ttl))-interval'5minutes' then
  update eps.guest_sessions set expires_at=least(link.expires_at,clock_timestamp()+make_interval(secs=>ttl)),last_seen_at=clock_timestamp()
  where id=item.id returning * into item;
 end if;
 return item;
end$$;

-- 3. Opening a link uses the configured TTL instead of a fixed hour.
do $m42_forward$declare source text;needle text:='least(link.expires_at,clock_timestamp()+interval''1hour'')';
 patch text:='least(link.expires_at,clock_timestamp()+make_interval(secs=>coalesce((select c.session_ttl_seconds from eps.review_gateway_config c where c.id),3600)))';found_count integer;begin
 source:=replace(pg_get_functiondef('public.eps_guest_operation(text,jsonb,jsonb)'::regprocedure),chr(13),'');
 found_count:=(length(source)-length(replace(source,needle,'')))/length(needle);
 if found_count<>1 then raise exception 'M42_ANCHOR_REQUIRED:eps_guest_operation open ttl (%)',found_count;end if;
 execute replace(source,needle,patch);
end$m42_forward$;

-- 4. Expired sessions that never left feedback are removed a week after they end. Bounded per call: only sessions that
--    ended 7 to 30 days ago are scanned (kept sessions with feedback never pile up in front of the scan), at most 100,
--    and rows another request is already deleting are skipped instead of waited on.
create or replace function eps.guest_cleanup_credentials()returns void language plpgsql volatile security definer set search_path=''as $$
declare stale uuid[];begin
 update eps.review_link_replays set response_encrypted=null where expires_at<=clock_timestamp()and response_encrypted is not null;
 delete from eps.review_gateway_nonces where expires_at<=clock_timestamp();
 delete from eps.review_gateway_rates where window_start<clock_timestamp()-interval'2minutes';
 delete from eps.guest_asset_grants where expires_at<=clock_timestamp();
 select coalesce(array_agg(s.id),'{}') into stale from(select g.id from eps.guest_sessions g
  where g.expires_at>=clock_timestamp()-interval'30days' and g.expires_at<clock_timestamp()-interval'7days'
  and not exists(select 1 from eps.feedback_comments c where c.guest_session_id=g.id)
  and not exists(select 1 from eps.feedback_preferences f where f.guest_session_id=g.id)
  and not exists(select 1 from eps.guest_asset_grants a where a.session_id=g.id)
  order by g.expires_at limit 100 for update of g skip locked)s;
 if cardinality(stale)>0 then
  delete from eps.guest_idempotency where session_id=any(stale);
  delete from eps.guest_sessions where id=any(stale);
 end if;
end$$;

-- Readback.
do $m42_check$begin
 if not exists(select 1 from pg_constraint where conname='review_gateway_config_session_ttl_range')
 or position('make_interval(secs=>ttl)' in (select prosrc from pg_proc where oid='eps.guest_current(text)'::regprocedure))=0
 or position('interval''1hour''' in pg_get_functiondef('public.eps_guest_operation(text,jsonb,jsonb)'::regprocedure))>0
 or position('session_ttl_seconds' in pg_get_functiondef('public.eps_guest_operation(text,jsonb,jsonb)'::regprocedure))=0
 or position('guest_idempotency' in (select prosrc from pg_proc where oid='eps.guest_cleanup_credentials()'::regprocedure))=0
 or (select pg_get_userbyid(proowner) from pg_proc where oid='eps.guest_current(text)'::regprocedure)<>'eps_guest_owner'
 then raise exception 'M42_READBACK_FAILED';end if;
end$m42_check$;
