-- m40: the signed-in user's own guide progress (cycle 12 Home + onboarding; owner decision 2026-12-03).
-- One row per user: welcome guide finished, workspace tutorials completed, Home checklist dismissed, dismissed tips.
-- Read and changed only by that user (auth.uid()) through eps_get_onboarding / eps_update_onboarding, owned by a
-- dedicated no-login role like eps_settings_owner. It grants nothing and is never read by any other operation.
-- Additive: one new table, role and two functions; no existing object is changed. A second run is refused.
-- Requires m39 (presentation lanes). Local/replica only until the owner approves the release.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m40_target$begin
 if current_user<>'postgres'then raise exception'M40_TARGET_REQUIRED';end if;
 if not exists(select 1 from pg_constraint where conname='presentation_series_output_type_check'and pg_get_constraintdef(oid)like'%final%')then raise exception'M40_REQUIRES_M39';end if;
 if to_regclass('eps.user_onboarding')is not null or exists(select 1 from pg_roles where rolname='eps_onboarding_owner')then raise exception'M40_ALREADY_APPLIED';end if;
end$m40_target$;

create role eps_onboarding_owner nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
grant eps_onboarding_owner to postgres;
grant authenticated to eps_onboarding_owner with inherit true,set false,admin false;
grant usage on schema eps,public to eps_onboarding_owner;

create table eps.user_onboarding(
 principal_id uuid primary key references auth.users(id)on delete cascade,
 resource_id uuid not null unique default gen_random_uuid(),
 welcome_completed_at timestamptz,
 checklist_dismissed_at timestamptz,
 tours jsonb not null default'{}'::jsonb check(jsonb_typeof(tours)='object'and(tours-array['workspace','cast','presentation','share','library'])='{}'::jsonb),
 dismissed_tips text[]not null default'{}'check(cardinality(dismissed_tips)<=100),
 row_version bigint not null default 1 check(row_version between 1 and 9007199254740991),
 updated_at timestamptz not null default clock_timestamp()
);
comment on table eps.user_onboarding is 'm40: the user''s own guide progress (welcome, tutorials, Home checklist, dismissed tips). Guidance only; never an authorization source.';
alter table eps.user_onboarding enable row level security;alter table eps.user_onboarding force row level security;
revoke all on eps.user_onboarding from public,anon,authenticated,service_role;
grant select,insert,update(welcome_completed_at,checklist_dismissed_at,tours,dismissed_tips,row_version,updated_at)on eps.user_onboarding to eps_onboarding_owner;
grant select,insert on eps.idempotency_records to eps_onboarding_owner;
grant insert on eps.audit_events to eps_onboarding_owner;
grant execute on function eps.fail(text,text,integer,bigint),eps.has_capability(text),eps.require_capability(text),eps.check_input(jsonb,text[]),
 eps.idempotency_begin(text,text,jsonb),eps.finish_mutation(text,text,jsonb,jsonb,uuid)to eps_onboarding_owner;
create policy onboarding_own_read on eps.user_onboarding for select to eps_onboarding_owner using(principal_id=auth.uid());
create policy onboarding_own_insert on eps.user_onboarding for insert to eps_onboarding_owner with check(principal_id=auth.uid());
create policy onboarding_own_update on eps.user_onboarding for update to eps_onboarding_owner using(principal_id=auth.uid())with check(principal_id=auth.uid());
create policy onboarding_idempotency on eps.idempotency_records for all to eps_onboarding_owner using(principal_id=auth.uid()and operation='onboarding.update')with check(principal_id=auth.uid()and operation='onboarding.update');
create policy onboarding_audit on eps.audit_events for insert to eps_onboarding_owner with check(principal_id=auth.uid()and action='onboarding.update');
create policy eps_onboarding_no_storage on storage.objects as restrictive for all to eps_onboarding_owner using(false)with check(false);
create policy eps_onboarding_no_buckets on storage.buckets as restrictive for all to eps_onboarding_owner using(false)with check(false);

create function eps.onboarding_dto()returns jsonb language sql stable security invoker set search_path=''as $$
 select coalesce((select jsonb_build_object('is_new',false,'welcome_completed_at',o.welcome_completed_at,'checklist_dismissed_at',o.checklist_dismissed_at,
   'tours',o.tours,'dismissed_tips',to_jsonb(o.dismissed_tips),'row_version',o.row_version,'updated_at',o.updated_at)
  from eps.user_onboarding o where o.principal_id=auth.uid()),
  jsonb_build_object('is_new',true,'welcome_completed_at',null,'checklist_dismissed_at',null,'tours','{}'::jsonb,'dismissed_tips','[]'::jsonb,'row_version',0,'updated_at',null))
$$;

create function public.eps_get_onboarding()returns jsonb language plpgsql stable security definer set search_path=''as $$begin
 perform eps.require_capability('projects.read');
 return eps.onboarding_dto();
end$$;

create function public.eps_update_onboarding(p_input jsonb,p_idempotency_key text)returns jsonb language plpgsql volatile security definer set search_path=''as $$
declare item eps.user_onboarding;cached jsonb;expected bigint;current_version bigint;stamp timestamptz:=clock_timestamp();
 next_tours jsonb;next_tips text[];next_welcome timestamptz;next_checklist timestamptz;tour text;tip text;
 tours text[]:=array['workspace','cast','presentation','share','library'];
begin
 perform eps.require_capability('projects.read');
 perform eps.check_input(p_input,array['row_version','welcome_completed','checklist_dismissed','complete_tours','reset_tours','dismiss_tips','reset']);
 if jsonb_typeof(p_input->'row_version')is distinct from'number'or(p_input->>'row_version')!~'^(0|[1-9][0-9]{0,14})$'then perform eps.fail('INVALID_REQUEST','Provide the row_version you read (0 before the first save).',400);end if;
 expected:=(p_input->>'row_version')::bigint;
 if(select count(*)from jsonb_object_keys(p_input))<2 then perform eps.fail('INVALID_REQUEST','Say what changed.',400);end if;
 if p_input?'reset'and(p_input->'reset'is distinct from'true'::jsonb or(select count(*)from jsonb_object_keys(p_input))<>2)then perform eps.fail('INVALID_REQUEST','Reset is sent alone with the row_version.',400);end if;
 if p_input?'welcome_completed'and jsonb_typeof(p_input->'welcome_completed')is distinct from'boolean'
 or p_input?'checklist_dismissed'and jsonb_typeof(p_input->'checklist_dismissed')is distinct from'boolean'then perform eps.fail('INVALID_REQUEST','Use true or false.',400);end if;
 foreach tip in array array['complete_tours','reset_tours']loop
  if p_input?tip and(jsonb_typeof(p_input->tip)is distinct from'array'or jsonb_array_length(p_input->tip)not between 1 and 5
   or exists(select 1 from jsonb_array_elements(p_input->tip)e where jsonb_typeof(e)<>'string'or not(e#>>'{}'=any(tours)))
   or(select count(distinct e)from jsonb_array_elements(p_input->tip)e)<>jsonb_array_length(p_input->tip))then perform eps.fail('INVALID_REQUEST','Name known tutorials once each.',400);end if;
 end loop;
 if p_input?'complete_tours'and p_input?'reset_tours'and exists(select 1 from jsonb_array_elements_text(p_input->'complete_tours')c join jsonb_array_elements_text(p_input->'reset_tours')r on c=r)then perform eps.fail('INVALID_REQUEST','A tutorial cannot be completed and reset at once.',400);end if;
 if p_input?'dismiss_tips'and(jsonb_typeof(p_input->'dismiss_tips')is distinct from'array'or jsonb_array_length(p_input->'dismiss_tips')not between 1 and 20
  or exists(select 1 from jsonb_array_elements(p_input->'dismiss_tips')e where jsonb_typeof(e)<>'string'or e#>>'{}'!~'^[a-z][a-z0-9-]{0,47}$')
  or(select count(distinct e)from jsonb_array_elements(p_input->'dismiss_tips')e)<>jsonb_array_length(p_input->'dismiss_tips'))then perform eps.fail('INVALID_REQUEST','Name tips by their short key.',400);end if;
 if p_idempotency_key is null or length(p_idempotency_key)not between 16 and 200 or p_idempotency_key~'[[:cntrl:]]'then perform eps.fail('IDEMPOTENCY_KEY_REQUIRED','Provide a bounded stable Idempotency-Key.',400);end if;
 cached:=eps.idempotency_begin('onboarding.update',p_idempotency_key,p_input);
 if cached is not null then return cached;end if;
 -- First saves from two tabs serialize here, so neither fails on the primary key.
 perform pg_advisory_xact_lock(hashtextextended('eps.onboarding:'||auth.uid()::text,0));
 select * into item from eps.user_onboarding where principal_id=auth.uid()for update;
 current_version:=coalesce(item.row_version,0);
 if expected<>current_version then perform eps.fail('STALE_RESOURCE_VERSION','Your guide progress changed in another tab. Reload and try again.',409,current_version);end if;
 if current_version=9007199254740991 then perform eps.fail('INVALID_TRANSITION','Guide progress reached its revision limit.',409);end if;
 if p_input?'reset'then next_tours:='{}'::jsonb;next_tips:='{}';next_welcome:=null;next_checklist:=null;
 else
  next_tours:=coalesce(item.tours,'{}'::jsonb);
  for tour in select jsonb_array_elements_text(coalesce(p_input->'reset_tours','[]'::jsonb))loop next_tours:=next_tours-tour;end loop;
  for tour in select jsonb_array_elements_text(coalesce(p_input->'complete_tours','[]'::jsonb))loop
   if not next_tours?tour then next_tours:=next_tours||jsonb_build_object(tour,stamp);end if;
  end loop;
  next_tips:=coalesce(item.dismissed_tips,'{}');
  for tip in select jsonb_array_elements_text(coalesce(p_input->'dismiss_tips','[]'::jsonb))loop
   if not tip=any(next_tips)then next_tips:=next_tips||tip;end if;
  end loop;
  if cardinality(next_tips)>100 then perform eps.fail('INVALID_REQUEST','Too many dismissed tips are saved. Reset the guide to start over.',400);end if;
  next_welcome:=case when not p_input?'welcome_completed'then item.welcome_completed_at when(p_input->>'welcome_completed')::boolean then coalesce(item.welcome_completed_at,stamp)end;
  next_checklist:=case when not p_input?'checklist_dismissed'then item.checklist_dismissed_at when(p_input->>'checklist_dismissed')::boolean then coalesce(item.checklist_dismissed_at,stamp)end;
 end if;
 if item.principal_id is null then
  insert into eps.user_onboarding(principal_id,welcome_completed_at,checklist_dismissed_at,tours,dismissed_tips,row_version,updated_at)
  values(auth.uid(),next_welcome,next_checklist,next_tours,next_tips,1,stamp)returning * into item;
 else
  update eps.user_onboarding set welcome_completed_at=next_welcome,checklist_dismissed_at=next_checklist,tours=next_tours,dismissed_tips=next_tips,
   row_version=row_version+1,updated_at=stamp where principal_id=auth.uid()returning * into item;
 end if;
 return eps.finish_mutation('onboarding.update',p_idempotency_key,p_input,eps.onboarding_dto(),item.resource_id);
end$$;

grant create on schema eps,public to eps_onboarding_owner;
alter function eps.onboarding_dto()owner to eps_onboarding_owner;
alter function public.eps_get_onboarding()owner to eps_onboarding_owner;
alter function public.eps_update_onboarding(jsonb,text)owner to eps_onboarding_owner;
revoke create on schema eps,public from eps_onboarding_owner;
revoke all on function eps.onboarding_dto(),public.eps_get_onboarding(),public.eps_update_onboarding(jsonb,text)from public,anon,authenticated,service_role;
grant execute on function public.eps_get_onboarding(),public.eps_update_onboarding(jsonb,text)to authenticated;
