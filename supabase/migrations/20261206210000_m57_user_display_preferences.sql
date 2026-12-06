-- m57: the signed-in user's own display preferences (cycle 13 light mode; owner request 2026-12-06).
-- One row per user holding how the app looks for them, today only the colour theme ('dark' or 'light', sun/moon
-- toggle), so the choice follows them across devices. Before the first save it reads as the default (dark, row_version 0).
-- Display only: it changes nothing anyone can see or do and is never an authorization source.
-- Read and changed only by that user (auth.uid()) through eps_get_my_display_preferences /
-- eps_update_my_display_preferences, owned by a dedicated no-login role like eps_user_profile_owner (m51). Execute goes
-- to authenticated only, never to PUBLIC, so the worker role keeps its exact function allowlist (m50); this file checks
-- that before it commits.
-- Additive: one new table, role and three functions; no existing object is changed. A second run is refused.
-- Requires m51 (and so m50). Applies after m56 (history 100). Local/replica only until the owner approves the release.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m57_target$begin
 if current_user<>'postgres'then raise exception'M57_TARGET_REQUIRED';end if;
 if to_regclass('eps.user_profiles')is null then raise exception'M57_REQUIRES_M51';end if;
 if to_regclass('eps.user_display_preferences')is not null or exists(select 1 from pg_roles where rolname='eps_user_pref_owner')then raise exception'M57_ALREADY_APPLIED';end if;
end$m57_target$;

create role eps_user_pref_owner nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
grant eps_user_pref_owner to postgres;
grant authenticated to eps_user_pref_owner with inherit true,set false,admin false;
grant usage on schema eps,public to eps_user_pref_owner;

create table eps.user_display_preferences(
 principal_id uuid primary key references auth.users(id)on delete cascade,
 resource_id uuid not null unique default gen_random_uuid(),
 theme text not null default'dark'check(theme in('dark','light')),
 row_version bigint not null default 1 check(row_version between 1 and 9007199254740991),
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp()
);
comment on table eps.user_display_preferences is 'm57: the user''s own display preferences (colour theme). Display only; never an authorization source.';
alter table eps.user_display_preferences enable row level security;alter table eps.user_display_preferences force row level security;
revoke all on eps.user_display_preferences from public,anon,authenticated,service_role;
grant select,insert,update(theme,row_version,updated_at)on eps.user_display_preferences to eps_user_pref_owner;
grant select,insert on eps.idempotency_records to eps_user_pref_owner;
grant insert on eps.audit_events to eps_user_pref_owner;
grant execute on function eps.fail(text,text,integer,bigint),eps.has_capability(text),eps.require_capability(text),eps.check_input(jsonb,text[]),
 eps.idempotency_begin(text,text,jsonb),eps.finish_mutation(text,text,jsonb,jsonb,uuid)to eps_user_pref_owner;
create policy user_pref_own_read on eps.user_display_preferences for select to eps_user_pref_owner using(principal_id=auth.uid());
create policy user_pref_own_insert on eps.user_display_preferences for insert to eps_user_pref_owner with check(principal_id=auth.uid());
create policy user_pref_own_update on eps.user_display_preferences for update to eps_user_pref_owner using(principal_id=auth.uid())with check(principal_id=auth.uid());
create policy user_pref_idempotency on eps.idempotency_records for all to eps_user_pref_owner using(principal_id=auth.uid()and operation='preferences.update')with check(principal_id=auth.uid()and operation='preferences.update');
create policy user_pref_audit on eps.audit_events for insert to eps_user_pref_owner with check(principal_id=auth.uid()and action='preferences.update');
create policy eps_user_pref_no_storage on storage.objects as restrictive for all to eps_user_pref_owner using(false)with check(false);
create policy eps_user_pref_no_buckets on storage.buckets as restrictive for all to eps_user_pref_owner using(false)with check(false);

-- Before the first save the preferences read as the default: dark, row_version 0, never saved.
create function eps.display_preferences_dto()returns jsonb language sql stable security invoker set search_path=''as $$
 select coalesce((select jsonb_build_object('theme',p.theme,'row_version',p.row_version,'updated_at',p.updated_at)
  from eps.user_display_preferences p where p.principal_id=auth.uid()),jsonb_build_object('theme','dark','row_version',0,'updated_at',null))
$$;

create function public.eps_get_my_display_preferences()returns jsonb language plpgsql stable security definer set search_path=''as $$begin
 perform eps.require_capability('projects.read');
 return eps.display_preferences_dto();
end$$;

create function public.eps_update_my_display_preferences(p_input jsonb,p_idempotency_key text)returns jsonb language plpgsql volatile security definer set search_path=''as $$
declare item eps.user_display_preferences;cached jsonb;expected bigint;current_version bigint;stamp timestamptz:=clock_timestamp();
begin
 perform eps.require_capability('projects.read');
 perform eps.check_input(p_input,array['row_version','theme']);
 if jsonb_typeof(p_input->'row_version')is distinct from'number'or(p_input->>'row_version')!~'^(0|[1-9][0-9]{0,14})$'then perform eps.fail('INVALID_REQUEST','Provide the row_version you read (0 before the first save).',400);end if;
 if jsonb_typeof(p_input->'theme')is distinct from'string'or(p_input->>'theme')not in('dark','light')then perform eps.fail('INVALID_REQUEST','Choose the dark or light theme.',400);end if;
 expected:=(p_input->>'row_version')::bigint;
 if p_idempotency_key is null or length(p_idempotency_key)not between 16 and 200 or p_idempotency_key~'[[:cntrl:]]'then perform eps.fail('IDEMPOTENCY_KEY_REQUIRED','Provide a bounded stable Idempotency-Key.',400);end if;
 cached:=eps.idempotency_begin('preferences.update',p_idempotency_key,p_input);
 if cached is not null then return cached;end if;
 -- First saves from two tabs serialize here, so neither fails on the primary key.
 perform pg_advisory_xact_lock(hashtextextended('eps.display_preferences:'||auth.uid()::text,0));
 select * into item from eps.user_display_preferences where principal_id=auth.uid()for update;
 current_version:=coalesce(item.row_version,0);
 if expected<>current_version then perform eps.fail('STALE_RESOURCE_VERSION','Your display preferences changed in another tab. Reload and try again.',409,current_version);end if;
 if current_version=9007199254740991 then perform eps.fail('INVALID_TRANSITION','Your display preferences reached their revision limit.',409);end if;
 if item.principal_id is null then
  insert into eps.user_display_preferences(principal_id,theme,row_version,created_at,updated_at)
  values(auth.uid(),p_input->>'theme',1,stamp,stamp)returning * into item;
 else
  update eps.user_display_preferences set theme=p_input->>'theme',row_version=row_version+1,updated_at=stamp where principal_id=auth.uid()returning * into item;
 end if;
 return eps.finish_mutation('preferences.update',p_idempotency_key,p_input,eps.display_preferences_dto(),item.resource_id);
end$$;

grant create on schema eps,public to eps_user_pref_owner;
alter function eps.display_preferences_dto()owner to eps_user_pref_owner;
alter function public.eps_get_my_display_preferences()owner to eps_user_pref_owner;
alter function public.eps_update_my_display_preferences(jsonb,text)owner to eps_user_pref_owner;
revoke create on schema eps,public from eps_user_pref_owner;
revoke all on function eps.display_preferences_dto(),public.eps_get_my_display_preferences(),public.eps_update_my_display_preferences(jsonb,text)
 from public,anon,authenticated,service_role;
grant execute on function public.eps_get_my_display_preferences(),public.eps_update_my_display_preferences(jsonb,text)to authenticated;

-- m50 guard: the worker login role must not reach any of the new functions.
do $m57_worker$begin
 if exists(select 1 from pg_roles where rolname='eps_specs_runtime')and exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where(n.nspname,p.proname)in(('eps','display_preferences_dto'),('public','eps_get_my_display_preferences'),('public','eps_update_my_display_preferences'))
   and has_function_privilege('eps_specs_runtime',p.oid,'EXECUTE'))then raise exception'M57_WORKER_ALLOWLIST_MISMATCH';end if;
end$m57_worker$;
