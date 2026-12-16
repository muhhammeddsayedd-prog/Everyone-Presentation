-- c18 (Bring in cast), Claude's local folders: a short-lived ticket lets Claude's cast-folder script hand over a folder
-- listing and pick up upload targets, without the script ever acting as anyone.
--
-- Why: a real batch is hundreds of files. Their fingerprints (64-hex sha256) and per-file signed upload links are too
-- large, and too exact, to copy through tool calls. So the bytes-side travels between the script and the server, and
-- Claude (signed in through MCP as the person) does every step that needs the person: create the ticket, run the check,
-- decide, create people, reserve uploads, finish them.
--
-- What changes (additive):
--   1. eps.cast_intake_tickets: one ticket per folder hand-over, for one person and one project. Only the sha256 digest
--      of the 256-bit ticket is stored (as m47 invitation links); the ticket is shown once. Valid 12 hours.
--   2. public.eps_create_cast_intake_ticket(p_workspace_id, p_token_digest): the same access as a tape upload
--      (eps.candidate_upload_scope); at most 20 live tickets per person.
--      public.eps_get_cast_intake_ticket(p_ticket_id) / public.eps_save_cast_intake_ticket(p_ticket_id, p_input): the
--      ticket's owner reads it and saves the check result, batch id and upload targets (status only moves forward).
--   3. Ticket holders (anon or signed in, by digest): public.eps_put_cast_intake_listing(p_token_digest, p_listing) puts
--      the folder listing (up to 8 MB, until the check has run); public.eps_get_cast_intake_targets(p_token_digest) reads
--      the upload targets the owner saved. Nothing else: a ticket cannot read the library, create people or reserve.
-- Owner: eps_candidate_upload_owner. Its policies on the new table only reach the caller's own tickets, or the one
--   ticket whose digest the running function put in the transaction setting eps.intake_ticket.
-- Rollback: drop the five public functions and table eps.cast_intake_tickets (nothing else refers to it).
-- Applies after 20261216110000 (c18 photos).
set local search_path='';set local lock_timeout='5s';set local statement_timeout='5min';

do $c18_target$begin
 if current_user<>'postgres' then raise exception 'C18_TICKETS_TARGET_REQUIRED';end if;
 if to_regclass('eps.candidate_photo_uploads') is null then raise exception 'C18_TICKETS_PHOTOS_REQUIRED';end if;
 if to_regclass('eps.cast_intake_tickets') is not null then raise exception 'C18_TICKETS_ALREADY_APPLIED';end if;
end $c18_target$;

create table eps.cast_intake_tickets(
 id uuid primary key default gen_random_uuid(),
 principal_id uuid not null references auth.users(id) on delete cascade,
 workspace_id uuid not null references eps.workspaces(id) on delete cascade,
 token_digest text not null unique check(token_digest ~ '^[a-f0-9]{64}$'),
 status text not null default 'waiting' check(status in('waiting','listed','checked','started','finished','cancelled')),
 listing jsonb check(listing is null or jsonb_typeof(listing)='object'),
 listed_at timestamptz,
 result jsonb check(result is null or jsonb_typeof(result)='object'),
 batch_id uuid,
 targets jsonb check(targets is null or jsonb_typeof(targets)='array'),
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null default clock_timestamp()+interval '12 hours',
 check(status='waiting' or status='cancelled' or listing is not null),
 check(status not in('checked','started','finished') or result is not null),
 check(status not in('started','finished') or batch_id is not null)
);
create index cast_intake_tickets_principal on eps.cast_intake_tickets(principal_id,expires_at);
alter table eps.cast_intake_tickets enable row level security;
comment on table eps.cast_intake_tickets is 'c18: a folder hand-over between Claude''s cast-folder script (holds the ticket) and the person''s own session (owns the row). Only the ticket''s sha256 digest is stored.';

grant select,insert,update on eps.cast_intake_tickets to eps_candidate_upload_owner;
create policy intake_ticket_read on eps.cast_intake_tickets for select to eps_candidate_upload_owner
 using(principal_id=auth.uid() or token_digest=current_setting('eps.intake_ticket',true));
create policy intake_ticket_insert on eps.cast_intake_tickets for insert to eps_candidate_upload_owner
 with check(principal_id=auth.uid() and status='waiting' and eps.candidate_upload_scope(workspace_id));
create policy intake_ticket_owner_update on eps.cast_intake_tickets for update to eps_candidate_upload_owner
 using(principal_id=auth.uid()) with check(principal_id=auth.uid());
create policy intake_ticket_holder_update on eps.cast_intake_tickets for update to eps_candidate_upload_owner
 using(token_digest=current_setting('eps.intake_ticket',true) and status in('waiting','listed'))
 with check(token_digest=current_setting('eps.intake_ticket',true) and status='listed');

create function eps.cast_intake_ticket_dto(t eps.cast_intake_tickets,p_full boolean)returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('ticket_id',t.id,'workspace_id',t.workspace_id,'status',t.status,'batch_id',t.batch_id,
  'files',coalesce(jsonb_array_length(t.listing->'files'),0),'listed_at',t.listed_at,'expires_at',t.expires_at,'created_at',t.created_at)
  ||case when p_full then jsonb_build_object('listing',t.listing,'result',t.result,'targets',coalesce(t.targets,'[]'::jsonb)) else '{}'::jsonb end
$$;

create function eps.cast_intake_digest(p_token_digest text)returns text language plpgsql immutable set search_path='' as $$begin
 if p_token_digest is null or p_token_digest!~'^[a-f0-9]{64}$' then perform eps.fail('INVALID_REQUEST','A ticket digest is required.',400);end if;
 return p_token_digest;
end$$;

create function public.eps_create_cast_intake_ticket(p_workspace_id uuid,p_token_digest text)returns jsonb language plpgsql security definer set search_path='' as $$
declare v_digest text:=eps.cast_intake_digest(p_token_digest);t eps.cast_intake_tickets;begin
 if auth.uid() is null then perform eps.fail('AUTH_REQUIRED','Sign in first.',401);end if;
 if p_workspace_id is null or not eps.candidate_upload_scope(p_workspace_id) then
  perform eps.fail('RESOURCE_NOT_FOUND','Project not found, or you cannot upload cast material to it.',404);end if;
 if (select count(*) from eps.cast_intake_tickets where principal_id=auth.uid() and expires_at>clock_timestamp() and status not in('finished','cancelled'))>=20 then
  perform eps.fail('TOO_MANY_TICKETS','You have 20 open folder hand-overs. Finish or cancel one first.',409);end if;
 insert into eps.cast_intake_tickets(principal_id,workspace_id,token_digest)values(auth.uid(),p_workspace_id,v_digest)returning * into t;
 return eps.cast_intake_ticket_dto(t,false);
end$$;

create function public.eps_get_cast_intake_ticket(p_ticket_id uuid)returns jsonb language plpgsql stable security definer set search_path='' as $$
declare t eps.cast_intake_tickets;begin
 if auth.uid() is null then perform eps.fail('AUTH_REQUIRED','Sign in first.',401);end if;
 select * into t from eps.cast_intake_tickets where id=p_ticket_id and principal_id=auth.uid();
 if not found then perform eps.fail('RESOURCE_NOT_FOUND','Folder hand-over not found.',404);end if;
 return eps.cast_intake_ticket_dto(t,true);
end$$;

-- The owner moves the ticket forward: listed → checked (result) → started (batch_id, targets; repeatable to refresh
-- links) → finished; cancelled from anywhere. An expired ticket only cancels.
create function public.eps_save_cast_intake_ticket(p_ticket_id uuid,p_input jsonb)returns jsonb language plpgsql security definer set search_path='' as $$
declare t eps.cast_intake_tickets;v_status text;rank_of jsonb:='{"waiting":0,"listed":1,"checked":2,"started":3,"finished":4,"cancelled":5}';begin
 if auth.uid() is null then perform eps.fail('AUTH_REQUIRED','Sign in first.',401);end if;
 if p_input is null or jsonb_typeof(p_input)<>'object' or exists(select 1 from jsonb_object_keys(p_input) k where k not in('status','result','batch_id','targets'))
  or not p_input?'status' then perform eps.fail('INVALID_REQUEST','Send status, and result, batch_id or targets.',400);end if;
 v_status:=p_input->>'status';
 if v_status is null or not rank_of?v_status or v_status in('waiting','listed') then perform eps.fail('INVALID_REQUEST','status is checked, started, finished or cancelled.',400);end if;
 select * into t from eps.cast_intake_tickets where id=p_ticket_id and principal_id=auth.uid() for update;
 if not found then perform eps.fail('RESOURCE_NOT_FOUND','Folder hand-over not found.',404);end if;
 if t.status='cancelled' then perform eps.fail('TICKET_CLOSED','This folder hand-over was cancelled.',409);end if;
 if t.expires_at<=clock_timestamp() and v_status<>'cancelled' then perform eps.fail('TICKET_EXPIRED','This folder hand-over has expired. Start a new one.',410);end if;
 if (rank_of->>v_status)::int<(rank_of->>t.status)::int then perform eps.fail('TICKET_STATE_CONFLICT',format('The hand-over is already %s.',t.status),409);end if;
 if v_status='checked' and (t.listing is null or coalesce(jsonb_typeof(p_input->'result'),'')<>'object') then perform eps.fail('INVALID_REQUEST','A check needs the listing and a result.',400);end if;
 if v_status='started' and (t.result is null or p_input->>'batch_id' is null or coalesce(jsonb_typeof(p_input->'targets'),'')<>'array') then
  perform eps.fail('INVALID_REQUEST','Starting needs a checked hand-over, batch_id and targets.',400);end if;
 if p_input?'result' and v_status<>'checked' then perform eps.fail('INVALID_REQUEST','result is saved with status checked.',400);end if;
 if t.batch_id is not null and p_input?'batch_id' and (p_input->>'batch_id')::uuid<>t.batch_id then perform eps.fail('TICKET_STATE_CONFLICT','This hand-over already has another batch.',409);end if;
 if octet_length(coalesce(p_input->>'result',''))+octet_length(coalesce(p_input->>'targets',''))>16777216 then perform eps.fail('PAYLOAD_TOO_LARGE','The hand-over is too large.',413);end if;
 update eps.cast_intake_tickets set status=v_status,
  result=case when p_input?'result' then p_input->'result' else result end,
  batch_id=coalesce((p_input->>'batch_id')::uuid,batch_id),
  targets=case when p_input?'targets' then p_input->'targets' else targets end,
  updated_at=clock_timestamp() where id=t.id returning * into t;
 return eps.cast_intake_ticket_dto(t,false);
end$$;

-- Ticket holders. The digest goes into the transaction-local setting the policies read; nothing else is reachable.
create function public.eps_put_cast_intake_listing(p_token_digest text,p_listing jsonb)returns jsonb language plpgsql security definer set search_path='' as $$
declare v_digest text:=eps.cast_intake_digest(p_token_digest);t eps.cast_intake_tickets;begin
 if p_listing is null or jsonb_typeof(p_listing)<>'object' or coalesce(jsonb_typeof(p_listing->'files'),'')<>'array' then
  perform eps.fail('INVALID_REQUEST','Send the listing as {files: [...]}.',400);end if;
 if octet_length(p_listing::text)>8388608 then perform eps.fail('PAYLOAD_TOO_LARGE','The listing is over 8 MB. Hand over the folder in parts.',413);end if;
 perform set_config('eps.intake_ticket',v_digest,true);
 -- No row lock: the holder may lock only tickets it may still change; the guarded update below settles a race.
 select * into t from eps.cast_intake_tickets where token_digest=v_digest;
 if not found then perform eps.fail('RESOURCE_NOT_FOUND','Unknown ticket.',404);end if;
 if t.expires_at<=clock_timestamp() then perform eps.fail('TICKET_EXPIRED','This ticket has expired. Ask Claude for a new one.',410);end if;
 if t.status not in('waiting','listed') then perform eps.fail('TICKET_STATE_CONFLICT','This folder was already checked; ask Claude for a new ticket to send another listing.',409);end if;
 update eps.cast_intake_tickets set listing=p_listing,listed_at=clock_timestamp(),status='listed',updated_at=clock_timestamp()
  where id=t.id and status in('waiting','listed') returning * into t;
 if not found then perform eps.fail('TICKET_STATE_CONFLICT','This folder was already checked; ask Claude for a new ticket to send another listing.',409);end if;
 perform set_config('eps.intake_ticket','',true);
 return eps.cast_intake_ticket_dto(t,false);
end$$;

create function public.eps_get_cast_intake_targets(p_token_digest text)returns jsonb language plpgsql security definer set search_path='' as $$
declare v_digest text:=eps.cast_intake_digest(p_token_digest);t eps.cast_intake_tickets;begin
 perform set_config('eps.intake_ticket',v_digest,true);
 select * into t from eps.cast_intake_tickets where token_digest=v_digest;
 perform set_config('eps.intake_ticket','',true);
 if not found then perform eps.fail('RESOURCE_NOT_FOUND','Unknown ticket.',404);end if;
 if t.expires_at<=clock_timestamp() then perform eps.fail('TICKET_EXPIRED','This ticket has expired. Ask Claude for a new one.',410);end if;
 return eps.cast_intake_ticket_dto(t,false)||jsonb_build_object('targets',case when t.status in('started','finished') then coalesce(t.targets,'[]'::jsonb) else '[]'::jsonb end);
end$$;

grant usage,create on schema eps,public to eps_candidate_upload_owner; -- create only until the owners change below
alter function eps.cast_intake_ticket_dto(eps.cast_intake_tickets,boolean) owner to eps_candidate_upload_owner;
alter function eps.cast_intake_digest(text) owner to eps_candidate_upload_owner;
alter function public.eps_create_cast_intake_ticket(uuid,text) owner to eps_candidate_upload_owner;
alter function public.eps_get_cast_intake_ticket(uuid) owner to eps_candidate_upload_owner;
alter function public.eps_save_cast_intake_ticket(uuid,jsonb) owner to eps_candidate_upload_owner;
alter function public.eps_put_cast_intake_listing(text,jsonb) owner to eps_candidate_upload_owner;
alter function public.eps_get_cast_intake_targets(text) owner to eps_candidate_upload_owner;
revoke create on schema eps,public from eps_candidate_upload_owner;
revoke all on function eps.cast_intake_ticket_dto(eps.cast_intake_tickets,boolean),eps.cast_intake_digest(text),
 public.eps_create_cast_intake_ticket(uuid,text),public.eps_get_cast_intake_ticket(uuid),public.eps_save_cast_intake_ticket(uuid,jsonb),
 public.eps_put_cast_intake_listing(text,jsonb),public.eps_get_cast_intake_targets(text) from public,anon,authenticated;
grant execute on function public.eps_create_cast_intake_ticket(uuid,text),public.eps_get_cast_intake_ticket(uuid),public.eps_save_cast_intake_ticket(uuid,jsonb) to authenticated;
grant execute on function public.eps_put_cast_intake_listing(text,jsonb),public.eps_get_cast_intake_targets(text) to anon,authenticated;
