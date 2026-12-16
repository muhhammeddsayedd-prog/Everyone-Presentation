-- m75 (cycle 16): request ids accept every well-formed UUID, not only RFC 4122 versions 1-5. Additive, forward-only.
--
-- eps.casting_uuid(jsonb) is the shared request parser behind 22 functions (guest get_asset, casting operations, ...).
-- It required the RFC version nibble [1-5] and variant [89ab]. The archive import (m09) created ids that are valid
-- Postgres uuids but carry other nibbles: on 2026-12-14 that is 7,598 of 8,292 candidate videos, 70,447 of 76,518
-- candidate photos and 6,232 candidates. Every request naming one of them failed with VALIDATION_FAILED "A UUID is
-- required." -- e.g. a client opening "Watch video" on a live link (400), or an archive cover-photo portrait.
--
-- Change: exactly one anchor in the live body,
--   [1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}  ->  [0-9a-f]{4}-[0-9a-f]{4}
-- This is format validation only; every caller still resolves the id against its own access rules. Owner, grants,
-- volatility (immutable) are kept. Apply as postgres after 20261214100000 (m74).
-- A second run is refused (M75_ALREADY_APPLIED); a changed live body is refused (M75_TARGET_CHANGED).
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m75$
declare
 sig constant regprocedure:='eps.casting_uuid(jsonb)'::regprocedure;
 needle constant text:=$n$[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}$n$;
 patch constant text:=$r$[0-9a-f]{4}-[0-9a-f]{4}$r$;
 source text;definition text;acl_before text;owner_before oid;
begin
 if current_user<>'postgres'then raise exception'M75_TARGET_REQUIRED';end if;
 select replace(prosrc,E'\r\n',E'\n'),replace(pg_get_functiondef(oid),E'\r\n',E'\n'),proacl::text,proowner
  into source,definition,acl_before,owner_before from pg_proc where oid=sig;
 if position(patch in source)>0 then raise exception'M75_ALREADY_APPLIED';end if;
 if md5(replace(source,chr(13),''))<>'2d997a139a86e63dd4654924c63cc880'then raise exception'M75_TARGET_CHANGED';end if;
 if(length(source)-length(replace(source,needle,'')))/length(needle)<>1 then raise exception'M75_ANCHOR_REQUIRED';end if;
 execute replace(definition,source,replace(source,needle,patch));
 if(select count(*)from pg_proc where oid=sig and replace(prosrc,E'\r\n',E'\n')=replace(source,needle,patch)
     and proacl::text=acl_before and proowner=owner_before and provolatile='i')<>1
 then raise exception'M75_READBACK_FAILED';end if;
 -- Behaviour readback: an archive-style id now parses, a malformed one is still refused.
 if eps.casting_uuid('"248bdcc2-5a11-ae05-6ed3-e933688e2a27"'::jsonb)<>'248bdcc2-5a11-ae05-6ed3-e933688e2a27'::uuid
 then raise exception'M75_READBACK_FAILED:archive id';end if;
 begin perform eps.casting_uuid('"not-a-uuid"'::jsonb);raise exception'M75_READBACK_FAILED:malformed accepted';
 exception when others then if sqlerrm like'M75_%'then raise;end if;end;
end$m75$;
