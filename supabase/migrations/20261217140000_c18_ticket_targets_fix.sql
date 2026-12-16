-- c18 fix (2026-12-16): public.eps_get_cast_intake_targets answered an unknown ticket with an empty row (the server then
-- reported CENTRAL_RESPONSE_INVALID) instead of RESOURCE_NOT_FOUND: clearing the eps.intake_ticket setting with PERFORM
-- between the lookup and the FOUND check reset FOUND. Nothing else changes (same signature, owner and grants).
-- Rollback: none needed (forward fix). Applies after 20261217130000 (c18 tickets).
set local search_path='';set local lock_timeout='5s';set local statement_timeout='1min';

do $c18_fix$begin
 if current_user<>'postgres' then raise exception 'C18_TARGETS_FIX_TARGET_REQUIRED';end if;
 if to_regprocedure('public.eps_get_cast_intake_targets(text)') is null then raise exception 'C18_TARGETS_FIX_REQUIRES_TICKETS';end if;
 if (select pg_get_userbyid(proowner) from pg_proc where oid='public.eps_get_cast_intake_targets(text)'::regprocedure)<>'eps_candidate_upload_owner'
 then raise exception 'C18_TARGETS_FIX_OWNER_CHANGED';end if;
end $c18_fix$;

create or replace function public.eps_get_cast_intake_targets(p_token_digest text)returns jsonb language plpgsql security definer set search_path='' as $$
declare v_digest text:=eps.cast_intake_digest(p_token_digest);t eps.cast_intake_tickets;known boolean;begin
 perform set_config('eps.intake_ticket',v_digest,true);
 select * into t from eps.cast_intake_tickets where token_digest=v_digest;
 known:=found;
 perform set_config('eps.intake_ticket','',true);
 if not known then perform eps.fail('RESOURCE_NOT_FOUND','Unknown ticket.',404);end if;
 if t.expires_at<=clock_timestamp() then perform eps.fail('TICKET_EXPIRED','This ticket has expired. Ask Claude for a new one.',410);end if;
 return eps.cast_intake_ticket_dto(t,false)||jsonb_build_object('targets',case when t.status in('started','finished') then coalesce(t.targets,'[]'::jsonb) else '[]'::jsonb end);
end$$;
