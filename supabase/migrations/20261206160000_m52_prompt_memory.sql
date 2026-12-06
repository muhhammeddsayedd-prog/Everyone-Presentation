-- m52: the signed-in user's own Claude prompt memory (cycle 13 smart blanks; owner decision 2026-12-06).
-- One row per user: the values they last used to fill prompt blanks (project, role, person, number, review link),
-- up to 5 per kind, newest first, so the prompt popup can suggest them on any device. A suggestion only fills a blank
-- when the user clicks it; nothing here grants anything or is ever an authorization source.
-- Each value is a label (what is copied into the prompt) and an optional reference (ids used only to load the right
-- roles and people later; never copied). Clearing removes the values and this operation's idempotency replies.
-- Read and changed only by that user (auth.uid()) through eps_get_prompt_memory / eps_update_prompt_memory, owned by a
-- dedicated no-login role like eps_onboarding_owner (m40). Execute goes to authenticated only, never to PUBLIC, so the
-- worker role keeps its exact function allowlist (m50); this file checks that before it commits.
-- Additive: one new table, role and three functions; no existing object is changed. A second run is refused.
-- Requires m50. Independent of m51 (user profiles). Local/replica only until the owner approves the release.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m52_target$begin
 if current_user<>'postgres'then raise exception'M52_TARGET_REQUIRED';end if;
 if to_regclass('eps.user_onboarding')is null then raise exception'M52_REQUIRES_M40';end if;
 if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='eps'and p.proname='cycle12_client'
   and has_function_privilege('public',p.oid,'EXECUTE'))then raise exception'M52_REQUIRES_M50';end if;
 if to_regclass('eps.user_prompt_memory')is not null or exists(select 1 from pg_roles where rolname='eps_prompt_memory_owner')then raise exception'M52_ALREADY_APPLIED';end if;
end$m52_target$;

create role eps_prompt_memory_owner nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
grant eps_prompt_memory_owner to postgres;
grant authenticated to eps_prompt_memory_owner with inherit true,set false,admin false;
grant usage on schema eps,public to eps_prompt_memory_owner;

create table eps.user_prompt_memory(
 principal_id uuid primary key references auth.users(id)on delete cascade,
 resource_id uuid not null unique default gen_random_uuid(),
 entries jsonb not null default'{}'::jsonb check(jsonb_typeof(entries)='object'
  and(entries-array['project','role','person','number','link'])='{}'::jsonb and octet_length(entries::text)<=32768),
 row_version bigint not null default 1 check(row_version between 1 and 9007199254740991),
 updated_at timestamptz not null default clock_timestamp()
);
comment on table eps.user_prompt_memory is 'm52: values the user last used in Claude prompt blanks (up to 5 per kind). Suggestions only; never an authorization source.';
alter table eps.user_prompt_memory enable row level security;alter table eps.user_prompt_memory force row level security;
revoke all on eps.user_prompt_memory from public,anon,authenticated,service_role;
grant select,insert,update(entries,row_version,updated_at)on eps.user_prompt_memory to eps_prompt_memory_owner;
grant select,insert,delete on eps.idempotency_records to eps_prompt_memory_owner;
grant insert on eps.audit_events to eps_prompt_memory_owner;
grant execute on function eps.fail(text,text,integer,bigint),eps.require_capability(text),eps.check_input(jsonb,text[]),
 eps.idempotency_begin(text,text,jsonb),eps.finish_mutation(text,text,jsonb,jsonb,uuid)to eps_prompt_memory_owner;
create policy prompt_memory_own_read on eps.user_prompt_memory for select to eps_prompt_memory_owner using(principal_id=auth.uid());
create policy prompt_memory_own_insert on eps.user_prompt_memory for insert to eps_prompt_memory_owner with check(principal_id=auth.uid());
create policy prompt_memory_own_update on eps.user_prompt_memory for update to eps_prompt_memory_owner using(principal_id=auth.uid())with check(principal_id=auth.uid());
create policy prompt_memory_idempotency on eps.idempotency_records for all to eps_prompt_memory_owner using(principal_id=auth.uid()and operation='prompt_memory.update')with check(principal_id=auth.uid()and operation='prompt_memory.update');
create policy prompt_memory_audit on eps.audit_events for insert to eps_prompt_memory_owner with check(principal_id=auth.uid()and action='prompt_memory.update');
create policy eps_prompt_memory_no_storage on storage.objects as restrictive for all to eps_prompt_memory_owner using(false)with check(false);
create policy eps_prompt_memory_no_buckets on storage.buckets as restrictive for all to eps_prompt_memory_owner using(false)with check(false);

create function eps.prompt_memory_dto()returns jsonb language sql stable security invoker set search_path=''as $$
 select coalesce((select jsonb_build_object('entries',m.entries,'row_version',m.row_version,'updated_at',m.updated_at)
  from eps.user_prompt_memory m where m.principal_id=auth.uid()),
  jsonb_build_object('entries','{}'::jsonb,'row_version',0,'updated_at',null))
$$;

create function public.eps_get_prompt_memory()returns jsonb language plpgsql stable security definer set search_path=''as $$begin
 perform eps.require_capability('projects.read');
 return eps.prompt_memory_dto();
end$$;

-- remember: 1..12 values {kind,label,ref?}; each moves to the front of its kind (same kind+label+ref counted once),
-- each kind keeps its newest 5. clear: true, sent alone with row_version, empties everything.
create function public.eps_update_prompt_memory(p_input jsonb,p_idempotency_key text)returns jsonb language plpgsql volatile security definer set search_path=''as $$
declare item eps.user_prompt_memory;cached jsonb;expected bigint;current_version bigint;stamp timestamptz:=clock_timestamp();
 next_entries jsonb;value jsonb;kind text;label text;ref jsonb;entry jsonb;
 kinds text[]:=array['project','role','person','number','link'];
 ref_keys text[]:=array['project_id','workspace_id','role_id','candidate_id','link_id'];
 uuid_pattern text:='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
 perform eps.require_capability('projects.read');
 perform eps.check_input(p_input,array['row_version','remember','clear']);
 if jsonb_typeof(p_input->'row_version')is distinct from'number'or(p_input->>'row_version')!~'^(0|[1-9][0-9]{0,14})$'then perform eps.fail('INVALID_REQUEST','Provide the row_version you read (0 before the first save).',400);end if;
 expected:=(p_input->>'row_version')::bigint;
 if(p_input?'remember')=(p_input?'clear')then perform eps.fail('INVALID_REQUEST','Send either remember or clear.',400);end if;
 if p_input?'clear'and p_input->'clear'is distinct from'true'::jsonb then perform eps.fail('INVALID_REQUEST','Clear is sent as true.',400);end if;
 if p_input?'remember'then
  if jsonb_typeof(p_input->'remember')is distinct from'array'or jsonb_array_length(p_input->'remember')not between 1 and 12 then perform eps.fail('INVALID_REQUEST','Remember 1 to 12 values.',400);end if;
  for value in select e from jsonb_array_elements(p_input->'remember')e loop
   if jsonb_typeof(value)is distinct from'object'or exists(select 1 from jsonb_object_keys(value)k where k<>all(array['kind','label','ref']))
    or not(value->>'kind'=any(kinds))or jsonb_typeof(value->'label')is distinct from'string'
    or char_length(btrim(value->>'label'))not between 1 and 200 or(value->>'label')~'[[:cntrl:]]'
   then perform eps.fail('INVALID_REQUEST','Each value needs a known kind and a short label.',400);end if;
   if value?'ref'and value->'ref'<>'null'::jsonb and(jsonb_typeof(value->'ref')<>'object'
    or exists(select 1 from jsonb_each(value->'ref')r where r.key<>all(ref_keys)or jsonb_typeof(r.value)<>'string'or r.value#>>'{}'!~uuid_pattern))
   then perform eps.fail('INVALID_REQUEST','A reference holds known ids only.',400);end if;
  end loop;
 end if;
 if p_idempotency_key is null or length(p_idempotency_key)not between 16 and 200 or p_idempotency_key~'[[:cntrl:]]'then perform eps.fail('IDEMPOTENCY_KEY_REQUIRED','Provide a bounded stable Idempotency-Key.',400);end if;
 cached:=eps.idempotency_begin('prompt_memory.update',p_idempotency_key,p_input);
 if cached is not null then return cached;end if;
 perform pg_advisory_xact_lock(hashtextextended('eps.prompt_memory:'||auth.uid()::text,0));
 select * into item from eps.user_prompt_memory where principal_id=auth.uid()for update;
 current_version:=coalesce(item.row_version,0);
 if expected<>current_version then perform eps.fail('STALE_RESOURCE_VERSION','Your prompt suggestions changed in another tab. Reload and try again.',409,current_version);end if;
 if current_version=9007199254740991 then perform eps.fail('INVALID_TRANSITION','Prompt suggestions reached their revision limit.',409);end if;
 if p_input?'clear'then
  next_entries:='{}'::jsonb;
  -- Earlier replies of this operation carry the cleared values: remove them too.
  delete from eps.idempotency_records where principal_id=auth.uid()and operation='prompt_memory.update';
 else
  next_entries:=coalesce(item.entries,'{}'::jsonb);
  for value in select e from jsonb_array_elements(p_input->'remember')with ordinality as t(e,n)order by n desc loop
   kind:=value->>'kind';label:=btrim(value->>'label');
   ref:=case when value?'ref'and value->'ref'<>'null'::jsonb and value->'ref'<>'{}'::jsonb then value->'ref'end;
   entry:=jsonb_build_object('label',label,'ref',coalesce(ref,'null'::jsonb),'used_at',stamp);
   next_entries:=jsonb_set(next_entries,array[kind],
    jsonb_build_array(entry)||coalesce((select jsonb_agg(old order by n)from jsonb_array_elements(coalesce(next_entries->kind,'[]'::jsonb))with ordinality as o(old,n)
     where not(old->>'label'=label and coalesce(old->'ref','null'::jsonb)=coalesce(ref,'null'::jsonb))),'[]'::jsonb));
   next_entries:=jsonb_set(next_entries,array[kind],(select jsonb_agg(x order by n)from jsonb_array_elements(next_entries->kind)with ordinality as l(x,n)where n<=5));
  end loop;
 end if;
 if item.principal_id is null then
  insert into eps.user_prompt_memory(principal_id,entries,row_version,updated_at)values(auth.uid(),next_entries,1,stamp)returning * into item;
 else
  update eps.user_prompt_memory set entries=next_entries,row_version=row_version+1,updated_at=stamp where principal_id=auth.uid()returning * into item;
 end if;
 return eps.finish_mutation('prompt_memory.update',p_idempotency_key,p_input,eps.prompt_memory_dto(),item.resource_id);
end$$;

grant create on schema eps,public to eps_prompt_memory_owner;
alter function eps.prompt_memory_dto()owner to eps_prompt_memory_owner;
alter function public.eps_get_prompt_memory()owner to eps_prompt_memory_owner;
alter function public.eps_update_prompt_memory(jsonb,text)owner to eps_prompt_memory_owner;
revoke create on schema eps,public from eps_prompt_memory_owner;
revoke all on function eps.prompt_memory_dto(),public.eps_get_prompt_memory(),public.eps_update_prompt_memory(jsonb,text)from public,anon,authenticated,service_role;
grant execute on function public.eps_get_prompt_memory(),public.eps_update_prompt_memory(jsonb,text)to authenticated;

-- m50 guard: the worker login role must not reach any of the new functions.
do $m52_worker$begin
 if exists(select 1 from pg_roles where rolname='eps_specs_runtime')and exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where(n.nspname,p.proname)in(('eps','prompt_memory_dto'),('public','eps_get_prompt_memory'),('public','eps_update_prompt_memory'))
   and has_function_privilege('eps_specs_runtime',p.oid,'EXECUTE'))then raise exception'M52_WORKER_ALLOWLIST_MISMATCH';end if;
end$m52_worker$;
