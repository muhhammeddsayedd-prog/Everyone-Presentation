-- wp_k: project availability (package K, item 19). Additive, forward-only.
--
-- A person's availability is per project (the same person may be free for one shoot and not another): Available,
-- Not available or Checking, an optional internal note and an optional date range, with who changed it and when.
--
-- 1. eps.project_availability: one row per project person (eps.workspace_candidates). No row = not set.
-- 2. public.eps_list_project_availability(workspace): every set status of the project's active people (workspaces.read).
-- 3. public.eps_set_project_availability(workspace, {workspace_candidate_ids, status, note?, available_from?,
--    available_until?}, key): one or several people at once (1..200). status null clears. An absent note/date keeps the
--    saved value; null clears it. Requires workspaces.write on the project and an Idempotency-Key; audit
--    review.project_availability. Answers with the people as they are now (null = cleared).
-- 4. Client links: the status is the team's answer on every client link of the project (eps.availability_requests,
--    m44/m45), so the existing coloured badge shows it. The internal note never goes to clients; the date range does
--    ("From 12 Jan 2027"). Clearing takes back answers no client asked for and returns asked ones to "requested".
--    - A client who asks later about someone whose status is set gets the answer at once (before-insert fill).
--    - A team member who answers a client request (eps_answer_availability) sets the project status for that person
--      too, and every other client link follows (reverse sync; the typed client note stays on that one answer).
-- Owners: eps_review_owner (it already answers availability and reads the project people); the before-insert fill is
-- eps_guest_owner's (guest requests run as it), reading only project_availability and assignments(id,
-- workspace_candidate_id). Every new function: PUBLIC execute revoked (m50 rule).
-- Requires m69 (template 1.4.6, history 116). A second run is refused (WPK_ALREADY_APPLIED).
-- Local/replica only until the owner approves the release.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $wpk_target$
begin
 if to_regclass('eps.project_availability')is not null or to_regprocedure('public.eps_set_project_availability(uuid,jsonb,text)')is not null
 then raise exception'WPK_ALREADY_APPLIED';end if;
 if current_user<>'postgres'then raise exception'WPK_TARGET_REQUIRED';end if;
 if to_regclass('eps.availability_requests')is null or to_regprocedure('public.eps_answer_availability(uuid,jsonb)')is null
 or to_regprocedure('eps.staff_display_name()')is null or to_regprocedure('eps.review_scope(uuid,boolean)')is null
 or to_regprocedure('eps.review_replay(text,text,jsonb)')is null or to_regprocedure('eps.review_remember(text,text,jsonb,jsonb,uuid)')is null
 or not exists(select 1 from pg_roles where rolname='eps_review_owner')or not exists(select 1 from pg_roles where rolname='eps_guest_owner')
 then raise exception'WPK_PREREQUISITES_MISSING';end if;
 if to_regprocedure('public.eps_invite_to_scope(text,uuid,jsonb,text)')is null then raise exception'WPK_REQUIRES_M69G';end if;
end$wpk_target$;

-- 1. Table -------------------------------------------------------------------------------------------------------------
create table eps.project_availability(
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references eps.workspaces(id)on delete restrict,
 workspace_candidate_id uuid not null unique,
 status text not null check(status in('available','not_available','checking')),
 note text check(note is null or length(note)between 1 and 1000),
 available_from date,available_until date,
 changed_by uuid,changed_by_name text not null check(length(btrim(changed_by_name))between 1 and 200),
 changed_at timestamptz not null default clock_timestamp(),
 row_version bigint not null default 1 check(row_version between 1 and 9007199254740991),
 foreign key(workspace_id,workspace_candidate_id)references eps.workspace_candidates(workspace_id,id)on delete restrict,
 check(available_from is null or available_until is null or available_from<=available_until)
);
create index project_availability_workspace_idx on eps.project_availability(workspace_id);
comment on table eps.project_availability is 'wp_k: per-project availability of a project person (Available / Not available / Checking), internal note, dates, who and when.';
alter table eps.project_availability enable row level security;alter table eps.project_availability force row level security;
revoke all on eps.project_availability from public,anon,authenticated,service_role;
grant select,insert,update,delete on eps.project_availability to eps_review_owner;
grant select on eps.project_availability to eps_guest_owner;
create policy wpk_availability_read on eps.project_availability for select to eps_review_owner using(eps.review_scope(workspace_id));
create policy wpk_availability_write on eps.project_availability for all to eps_review_owner
 using(eps.review_scope(workspace_id)and eps.project_scope((select w.project_id from eps.workspaces w where w.id=workspace_id),true)and eps.has_capability('workspaces.write'))
 with check(eps.review_scope(workspace_id)and eps.project_scope((select w.project_id from eps.workspaces w where w.id=workspace_id),true)and eps.has_capability('workspaces.write'));
-- The guest gateway reads it only inside the before-insert fill (it is never returned to a guest as such).
create policy wpk_availability_gateway_read on eps.project_availability for select to eps_guest_owner using(true);
grant select(id,workspace_candidate_id)on eps.assignments to eps_guest_owner;
create policy wpk_assignments_gateway_read on eps.assignments for select to eps_guest_owner using(true);

-- Client answers written from the project: the same write rule as the project row (workspaces.write on the project).
grant delete on eps.availability_requests to eps_review_owner;
create policy wpk_availability_requests_project on eps.availability_requests for all to eps_review_owner
 using(exists(select 1 from eps.presentation_series s where s.id=series_id and eps.review_scope(s.workspace_id)
  and eps.project_scope((select w.project_id from eps.workspaces w where w.id=s.workspace_id),true)and eps.has_capability('workspaces.write')))
 with check(exists(select 1 from eps.presentation_series s where s.id=series_id and eps.review_scope(s.workspace_id)
  and eps.project_scope((select w.project_id from eps.workspaces w where w.id=s.workspace_id),true)and eps.has_capability('workspaces.write')));

-- 2. Helpers -----------------------------------------------------------------------------------------------------------
create function eps.wpk_availability_dto(p_item eps.project_availability)returns jsonb language sql stable security invoker set search_path=''as $$
 select jsonb_build_object('workspace_candidate_id',p_item.workspace_candidate_id,'status',p_item.status,'note',p_item.note,
  'available_from',to_char(p_item.available_from,'YYYY-MM-DD'),'available_until',to_char(p_item.available_until,'YYYY-MM-DD'),
  'changed_by_name',p_item.changed_by_name,'changed_at',eps.presentation_time(p_item.changed_at),'row_version',p_item.row_version)
$$;
-- What a client sees beside the status: the dates only (the note is internal).
create function eps.wpk_client_note(p_from date,p_until date)returns text language sql immutable security invoker set search_path=''as $$
 select case when p_from is not null and p_until is not null then
   case when p_from=p_until then 'On '||to_char(p_from,'FMDD Mon YYYY')else to_char(p_from,'FMDD Mon YYYY')||' – '||to_char(p_until,'FMDD Mon YYYY')end
  when p_from is not null then 'From '||to_char(p_from,'FMDD Mon YYYY')
  when p_until is not null then 'Until '||to_char(p_until,'FMDD Mon YYYY')end
$$;
create function eps.wpk_date(p_input jsonb,p_key text)returns date language plpgsql immutable security invoker set search_path=''as $$
declare value text;begin
 if p_input->p_key='null'::jsonb then return null;end if;
 if jsonb_typeof(p_input->p_key)is distinct from'string'then perform eps.fail('VALIDATION_FAILED',p_key||' is a date (YYYY-MM-DD) or null.',400);end if;
 value:=p_input->>p_key;
 if value!~'^\d{4}-\d{2}-\d{2}$'then perform eps.fail('VALIDATION_FAILED',p_key||' is a date (YYYY-MM-DD) or null.',400);end if;
 begin return value::date;exception when others then perform eps.fail('VALIDATION_FAILED',p_key||' is not a real date.',400);end;
end$$;

-- Writes a project person's status onto every client link of the project (all series × all of their assignments). With
-- no project row it takes the answers back: rows no client asked for go, asked ones return to "requested".
-- p_skip: an availability_requests row to leave as it is (the answer that started a reverse sync).
create function eps.wpk_push_to_clients(p_workspace uuid,p_pool uuid,p_skip uuid)returns void language plpgsql volatile security invoker set search_path=''as $$
declare item eps.project_availability;begin
 perform set_config('eps.wpk_sync','on',true);
 select * into item from eps.project_availability where workspace_id=p_workspace and workspace_candidate_id=p_pool;
 if item.id is null then
  delete from eps.availability_requests r using eps.assignments a,eps.presentation_series s
   where a.id=r.assignment_id and a.workspace_candidate_id=p_pool and a.workspace_id=p_workspace and s.id=r.series_id and s.workspace_id=p_workspace
   and r.id is distinct from p_skip and r.last_guest_session_id is null and r.last_review_link_id is null;
  update eps.availability_requests r set status='requested',staff_note=null,answered_by=null,answered_by_name=null,answered_at=null,
   row_version=r.row_version+1,updated_at=clock_timestamp()
   from eps.assignments a,eps.presentation_series s
   where a.id=r.assignment_id and a.workspace_candidate_id=p_pool and a.workspace_id=p_workspace and s.id=r.series_id and s.workspace_id=p_workspace
   and r.id is distinct from p_skip and r.status<>'requested';
 else
  insert into eps.availability_requests(series_id,assignment_id,status,staff_note,answered_by,answered_by_name,answered_at)
   select s.id,a.id,item.status,eps.wpk_client_note(item.available_from,item.available_until),item.changed_by,item.changed_by_name,item.changed_at
   from eps.presentation_series s cross join eps.assignments a
   where s.workspace_id=p_workspace and a.workspace_id=p_workspace and a.workspace_candidate_id=p_pool
   and not exists(select 1 from eps.availability_requests r where r.series_id=s.id and r.assignment_id=a.id and r.id=p_skip)
  on conflict(series_id,assignment_id)do update set status=excluded.status,staff_note=excluded.staff_note,answered_by=excluded.answered_by,
   answered_by_name=excluded.answered_by_name,answered_at=excluded.answered_at,row_version=availability_requests.row_version+1,updated_at=clock_timestamp()
   where(availability_requests.status,availability_requests.staff_note,availability_requests.answered_at)
    is distinct from(excluded.status,excluded.staff_note,excluded.answered_at);
 end if;
 perform set_config('eps.wpk_sync','off',true);
end$$;

-- 3. Public operations -------------------------------------------------------------------------------------------------
create function public.eps_list_project_availability(p_workspace_id uuid)returns jsonb language plpgsql stable security definer set search_path=''as $$
begin
 perform eps.require_capability('workspaces.read');
 if p_workspace_id is null or not eps.review_scope(p_workspace_id)then perform eps.fail('RESOURCE_NOT_FOUND','Workspace not found.',404);end if;
 return jsonb_build_object('workspace_id',p_workspace_id,'items',coalesce((select jsonb_agg(eps.wpk_availability_dto(p)order by p.changed_at desc,p.id)
  from eps.project_availability p join eps.workspace_candidates c on c.id=p.workspace_candidate_id and c.workspace_id=p.workspace_id and c.archived_at is null
  where p.workspace_id=p_workspace_id),'[]'::jsonb));
end$$;

create function public.eps_set_project_availability(p_workspace_id uuid,p_input jsonb,p_idempotency_key text)returns jsonb language plpgsql volatile security definer set search_path=''as $$
declare ids uuid[];want text;note text;from_date date;until_date date;payload jsonb;result jsonb;pool uuid;item eps.project_availability;answer jsonb:='[]'::jsonb;
 key text;saved eps.project_availability;eff_note text;eff_from date;eff_until date;begin
 perform eps.require_capability('workspaces.write');
 if jsonb_typeof(p_input)is distinct from'object'then perform eps.fail('INVALID_REQUEST','Send a JSON object.',400);end if;
 for key in select jsonb_object_keys(p_input)loop
  if key not in('workspace_candidate_ids','status','note','available_from','available_until')then perform eps.fail('INVALID_REQUEST','Unknown field: '||left(key,64)||'.',400);end if;
 end loop;
 if not(p_input?'workspace_candidate_ids'and p_input?'status')then perform eps.fail('INVALID_REQUEST','workspace_candidate_ids and status are required.',400);end if;
 if jsonb_typeof(p_input->'workspace_candidate_ids')is distinct from'array'or jsonb_array_length(p_input->'workspace_candidate_ids')not between 1 and 200
 or exists(select 1 from jsonb_array_elements(p_input->'workspace_candidate_ids')x where jsonb_typeof(x)<>'string'
  or x#>>'{}'!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
 then perform eps.fail('INVALID_REQUEST','Choose 1 to 200 people by their project id.',400);end if;
 ids:=array(select distinct(x#>>'{}')::uuid from jsonb_array_elements(p_input->'workspace_candidate_ids')x);
 if cardinality(ids)<>jsonb_array_length(p_input->'workspace_candidate_ids')then perform eps.fail('INVALID_REQUEST','Name each person once.',400);end if;
 if p_input->'status'<>'null'::jsonb and(jsonb_typeof(p_input->'status')is distinct from'string'or p_input->>'status'not in('available','not_available','checking'))
 then perform eps.fail('VALIDATION_FAILED','Choose Available, Not available or Checking (or null to clear).',400);end if;
 want:=p_input->>'status';
 if p_input?'note'and p_input->'note'<>'null'::jsonb and(jsonb_typeof(p_input->'note')is distinct from'string'or length(p_input->>'note')>1000)
 then perform eps.fail('VALIDATION_FAILED','Keep the note under 1000 characters.',400);end if;
 note:=nullif(btrim(p_input->>'note'),'');
 if p_input?'available_from'then from_date:=eps.wpk_date(p_input,'available_from');end if;
 if p_input?'available_until'then until_date:=eps.wpk_date(p_input,'available_until');end if;
 if p_idempotency_key is null or length(btrim(p_idempotency_key))<16 or length(p_idempotency_key)>200
 then perform eps.fail('IDEMPOTENCY_KEY_REQUIRED','Provide a stable Idempotency-Key between 16 and 200 characters.',400);end if;
 if p_workspace_id is null or not eps.review_scope(p_workspace_id)
 or not eps.project_scope((select w.project_id from eps.workspaces w where w.id=p_workspace_id),true)
 then perform eps.fail('RESOURCE_NOT_FOUND','Writable workspace not found.',404);end if;
 payload:=jsonb_build_object('workspace_id',p_workspace_id,'input',p_input);result:=eps.review_replay('project_availability',p_idempotency_key,payload);
 if result is not null then return result;end if;
 if(select count(*)from eps.workspace_candidates c where c.id=any(ids)and c.workspace_id=p_workspace_id and c.archived_at is null)<>cardinality(ids)
 then perform eps.fail('RESOURCE_NOT_FOUND','Every person must be in this project.',404);end if;
 foreach pool in array(select array_agg(x order by x)from unnest(ids)x)loop
  if want is null then
   delete from eps.project_availability where workspace_id=p_workspace_id and workspace_candidate_id=pool;
   answer:=answer||jsonb_build_array(jsonb_build_object('workspace_candidate_id',pool,'availability',null));
  else
   select * into saved from eps.project_availability where workspace_candidate_id=pool for update;
   -- An absent field keeps what was saved; null clears it.
   eff_note:=case when p_input?'note'then note else saved.note end;
   eff_from:=case when p_input?'available_from'then from_date else saved.available_from end;
   eff_until:=case when p_input?'available_until'then until_date else saved.available_until end;
   if eff_from is not null and eff_until is not null and eff_from>eff_until
   then perform eps.fail('VALIDATION_FAILED','The first date must be on or before the last date.',400);end if;
   insert into eps.project_availability as p(workspace_id,workspace_candidate_id,status,note,available_from,available_until,changed_by,changed_by_name,changed_at)
   values(p_workspace_id,pool,want,eff_note,eff_from,eff_until,auth.uid(),eps.staff_display_name(),clock_timestamp())
   on conflict(workspace_candidate_id)do update set status=excluded.status,note=excluded.note,available_from=excluded.available_from,
    available_until=excluded.available_until,changed_by=excluded.changed_by,changed_by_name=excluded.changed_by_name,changed_at=excluded.changed_at,
    row_version=p.row_version+1
   returning * into item;
   answer:=answer||jsonb_build_array(jsonb_build_object('workspace_candidate_id',pool,'availability',eps.wpk_availability_dto(item)));
  end if;
  perform eps.wpk_push_to_clients(p_workspace_id,pool,null);
 end loop;
 return eps.review_remember('project_availability',p_idempotency_key,payload,
  jsonb_build_object('workspace_id',p_workspace_id,'status',want,'people',answer),p_workspace_id);
end$$;

-- 4. Client links ------------------------------------------------------------------------------------------------------
-- A client asks about someone whose status is set: the request is stored already answered.
create function eps.wpk_fill_request()returns trigger language plpgsql security definer set search_path=''as $$
declare item eps.project_availability;begin
 if new.status<>'requested'then return new;end if;
 select p.* into item from eps.assignments a join eps.project_availability p on p.workspace_candidate_id=a.workspace_candidate_id where a.id=new.assignment_id;
 if item.id is null then return new;end if;
 new.status:=item.status;new.staff_note:=eps.wpk_client_note(item.available_from,item.available_until);
 new.answered_by:=item.changed_by;new.answered_by_name:=item.changed_by_name;new.answered_at:=item.changed_at;
 return new;
end$$;
-- A team member answers a client request: the project status follows, and the person's other client links with it.
create function eps.wpk_answer_to_project()returns trigger language plpgsql security definer set search_path=''as $$
declare pool uuid;workspace uuid;begin
 if coalesce(current_setting('eps.wpk_sync',true),'')='on'or new.status='requested'or auth.uid()is null or new.answered_by is distinct from auth.uid()then return null;end if;
 if tg_op='UPDATE'and(old.status,old.answered_at)is not distinct from(new.status,new.answered_at)then return null;end if;
 select a.workspace_candidate_id,a.workspace_id into pool,workspace from eps.assignments a where a.id=new.assignment_id;
 if pool is null then return null;end if;
 insert into eps.project_availability as p(workspace_id,workspace_candidate_id,status,changed_by,changed_by_name,changed_at)
 values(workspace,pool,new.status,new.answered_by,coalesce(new.answered_by_name,eps.staff_display_name()),coalesce(new.answered_at,clock_timestamp()))
 on conflict(workspace_candidate_id)do update set status=excluded.status,changed_by=excluded.changed_by,changed_by_name=excluded.changed_by_name,
  changed_at=excluded.changed_at,row_version=p.row_version+1;
 perform eps.wpk_push_to_clients(workspace,pool,new.id);
 return null;
end$$;
create trigger wpk_fill_request before insert on eps.availability_requests for each row execute function eps.wpk_fill_request();
create trigger wpk_answer_to_project after insert or update of status,answered_at on eps.availability_requests for each row execute function eps.wpk_answer_to_project();

-- Owners and grants ----------------------------------------------------------------------------------------------------
do $wpk_owner$
declare f text;begin
 execute 'grant create on schema eps,public to eps_review_owner,eps_guest_owner';
 foreach f in array array['eps.wpk_availability_dto(eps.project_availability)','eps.wpk_client_note(date,date)','eps.wpk_date(jsonb,text)',
  'eps.wpk_push_to_clients(uuid,uuid,uuid)','public.eps_list_project_availability(uuid)','public.eps_set_project_availability(uuid,jsonb,text)',
  'eps.wpk_answer_to_project()']loop
  execute format('alter function %s owner to eps_review_owner',f);
  execute format('revoke all on function %s from public,anon,authenticated,service_role',f);
 end loop;
 execute 'alter function eps.wpk_fill_request() owner to eps_guest_owner';
 execute 'revoke all on function eps.wpk_fill_request() from public,anon,authenticated,service_role';
 foreach f in array array['eps.wpk_availability_dto(eps.project_availability)','eps.wpk_client_note(date,date)','eps.wpk_date(jsonb,text)','eps.wpk_push_to_clients(uuid,uuid,uuid)']loop
  execute format('grant execute on function %s to eps_review_owner',f);
 end loop;
 execute 'grant execute on function eps.wpk_client_note(date,date) to eps_guest_owner';
 execute 'grant execute on function public.eps_list_project_availability(uuid),public.eps_set_project_availability(uuid,jsonb,text) to authenticated';
 execute 'revoke create on schema eps,public from eps_review_owner,eps_guest_owner';
end$wpk_owner$;
