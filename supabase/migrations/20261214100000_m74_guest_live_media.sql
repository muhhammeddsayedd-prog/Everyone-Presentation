-- m74 (cycle 16): pictures and videos load again in live client links. Additive, forward-only.
--
-- Since cycle 12 (m43) a client link shows the lane's `live` snapshot (presentation_versions.status = 'live'), not a
-- rendered `ready` version. eps.guest_asset_issue already resolves that snapshot through eps.feedback_version and issues
-- a 60-second guest asset grant for it, but the Storage policy function eps.guest_storage_allowed (m06, patched by m19)
-- still requires v.status = 'ready'. Storage therefore refused every picture, logo and video of every live link and the
-- web answered 503 "Private review media is temporarily unavailable": the client saw the slides' text with no images.
-- Live check 2026-12-14: all 46 grants issued that day point at `live` snapshots and pass every other condition.
--
-- Change: exactly one anchor in the live body,
--   v.status='ready'  ->  (v.status='ready'or v.status='live'and g.purpose<>'pdf')
-- PDFs still require a ready rendered version (their export row is checked as before). Owner, grants, volatility and
-- security definer are kept (create or replace of the live definition). Applied as postgres after 20261213100000.
-- A second run is refused (M74_ALREADY_APPLIED); a changed live body is refused (M74_TARGET_CHANGED).
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m74$
declare
 sig constant regprocedure:='eps.guest_storage_allowed(text,text)'::regprocedure;
 needle constant text:=$n$v.series_id=l.series_id and v.status='ready'$n$;
 patch constant text:=$r$v.series_id=l.series_id and(v.status='ready'or v.status='live'and g.purpose<>'pdf')$r$;
 source text;definition text;acl_before text;owner_before oid;
begin
 if current_user<>'postgres'then raise exception'M74_TARGET_REQUIRED';end if;
 select replace(prosrc,E'\r\n',E'\n'),replace(pg_get_functiondef(oid),E'\r\n',E'\n'),proacl::text,proowner
  into source,definition,acl_before,owner_before from pg_proc where oid=sig;
 if position(patch in source)>0 then raise exception'M74_ALREADY_APPLIED';end if;
 if md5(replace(source,chr(13),''))<>'51dc7e01b9f04041b843345731818aeb'then raise exception'M74_TARGET_CHANGED';end if;
 if(length(source)-length(replace(source,needle,'')))/length(needle)<>1 then raise exception'M74_ANCHOR_REQUIRED';end if;
 execute replace(definition,source,replace(source,needle,patch));
 -- Readback: one patched anchor, nothing else changed, same owner and grants.
 if(select count(*)from pg_proc where oid=sig and position(patch in replace(prosrc,E'\r\n',E'\n'))>0
     and replace(replace(prosrc,E'\r\n',E'\n'),patch,needle)=source and proacl::text=acl_before and proowner=owner_before
     and prosecdef and provolatile='v')<>1
 then raise exception'M74_READBACK_FAILED';end if;
end$m74$;
