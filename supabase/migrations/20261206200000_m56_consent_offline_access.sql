-- m56: the MCP consent binding also accepts `openid offline_access` (MCP journey layer phase 2; owner approved 2026-12-06).
-- Claude's hosted surfaces (claude.ai web, Desktop, mobile) ask for the scope in our 401 challenge (`openid`) and append
-- `offline_access` because the central issuer advertises it. The binding accepted exactly `openid`, so a claude.ai
-- sign-in would stop at consent. Every other check stays: openid must be present (token hook, session check, resource
-- gate), the client must be an enabled, approved resource binding, and the callback must be registered.
-- Exactly two scope strings are accepted; nothing else (profile, email, phone) is.
-- Changes one function body by an exact, counted text replacement. A second run is refused.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m56$declare source text;definition text;
 needle text:=$n$and(r.user_id is null or r.user_id=principal)and r.scope='openid'$n$;
 patch text:=$r$and(r.user_id is null or r.user_id=principal)and r.scope in('openid','openid offline_access','offline_access openid')$r$;
begin
 if current_user<>'postgres'then raise exception'M56_TARGET_REQUIRED';end if;
 select replace(prosrc,E'\r\n',E'\n'),replace(pg_get_functiondef(oid),E'\r\n',E'\n')into source,definition
  from pg_proc where oid=to_regprocedure('eps.oauth_consent_binding(text,text)');
 if source is null then raise exception'M56_REQUIRES_M07_CONSENT_BINDING';end if;
 if position(patch in source)>0 then raise exception'M56_ALREADY_APPLIED';end if;
 if(length(source)-length(replace(source,needle,'')))/length(needle)<>1 then raise exception'M56_CONSENT_BINDING_SOURCE_CHANGED';end if;
 execute replace(definition,needle,patch);
 if(select position(patch in prosrc)from pg_proc where oid='eps.oauth_consent_binding(text,text)'::regprocedure)=0 then raise exception'M56_PATCH_NOT_APPLIED';end if;
end$m56$;
