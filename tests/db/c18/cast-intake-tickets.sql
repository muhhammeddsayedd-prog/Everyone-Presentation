-- c18 Bring in cast, Claude's local folders: a ticket hands a folder listing from Claude's script to the person's own
-- session, and upload targets back. The ticket holder can only put a listing (until the check) and read targets; the
-- owner moves the ticket forward. Disposable replica only (development/c18/fresh-replica.sh). Synthetic data only;
-- rolled back; the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
create temp table c18_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'C18_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into c18_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_user uuid,p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 if p_user is null then
  perform set_config('request.jwt.claims',json_build_object('role','anon')::text,true);execute 'set local role anon';
 else
  perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','is_anonymous',false)::text,true);
  perform set_config('request.jwt.claim.sub',p_user::text,true);execute 'set local role authenticated';
 end if;
 execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);
 return r;
end$$;
create function pg_temp.fails(p_user uuid,p_sql text) returns text language plpgsql as $$begin
 perform pg_temp.as_user(p_user,p_sql);return null;
exception when others then execute 'reset role';return sqlerrm;
end$$;
-- Users: aa uploads; bb reads only; cc uploads but is not in the project.
create function pg_temp.u(p text) returns uuid language sql as $$ select ('c18c0000-0000-4000-8000-0000000000'||p)::uuid $$;
create function pg_temp.d(p text) returns text language sql as $$ select repeat(p,64) $$;

set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email) select pg_temp.u(x),'00000000-0000-0000-0000-000000000000','authenticated','authenticated','c18t-'||x||'@example.invalid'
 from unnest(array['aa','bb','cc']) x;
insert into public.app_capability_grants(principal_id,capability) select pg_temp.u(x),c from unnest(array['aa','cc']) x,
 unnest(array['cast.read','cast.write','cast.upload','projects.read','workspaces.read','workspaces.write'])c;
insert into public.app_capability_grants(principal_id,capability) select pg_temp.u('bb'),c from unnest(array['cast.read','projects.read','workspaces.read'])c;
insert into public.projects(id,name) values('c18c0000-0000-4000-8000-00000000c001','C18 ticket project');
insert into eps.workspaces(id,project_id,draft_revision) values('c18c0000-0000-4000-8000-00000000d001','c18c0000-0000-4000-8000-00000000c001',1);
insert into public.project_memberships(project_id,principal_id,can_write,active) select 'c18c0000-0000-4000-8000-00000000c001',pg_temp.u(x),true,true from unnest(array['aa','bb']) x;
set local session_replication_role=origin;

do $$declare W text:='c18c0000-0000-4000-8000-00000000d001';t jsonb;tid uuid;r jsonb;e text;listing jsonb:='{"files":[{"path":"B/Male/Synthetic One.mp4","size":10}]}';begin
 -- Creating: upload access to the project is required; the ticket row never shows the digest.
 e:=pg_temp.fails(pg_temp.u('bb'),format('select public.eps_create_cast_intake_ticket(%L,%L)',W,pg_temp.d('b')));
 perform pg_temp.ok('reader_cannot_create',e like '%RESOURCE_NOT_FOUND%',to_jsonb(e));
 e:=pg_temp.fails(pg_temp.u('cc'),format('select public.eps_create_cast_intake_ticket(%L,%L)',W,pg_temp.d('c')));
 perform pg_temp.ok('outsider_cannot_create',e like '%RESOURCE_NOT_FOUND%',to_jsonb(e));
 e:=pg_temp.fails(null,format('select public.eps_create_cast_intake_ticket(%L,%L)',W,pg_temp.d('a')));
 perform pg_temp.ok('anon_cannot_create',e like '%permission denied%',to_jsonb(e));
 e:=pg_temp.fails(pg_temp.u('aa'),format('select public.eps_create_cast_intake_ticket(%L,%L)',W,'not-a-digest'));
 perform pg_temp.ok('digest_checked',e like '%INVALID_REQUEST%',to_jsonb(e));
 t:=pg_temp.as_user(pg_temp.u('aa'),format('select public.eps_create_cast_intake_ticket(%L,%L)',W,pg_temp.d('a')));
 tid:=(t->>'ticket_id')::uuid;
 perform pg_temp.ok('created',t->>'status'='waiting' and not t?'token_digest' and (t->>'expires_at')::timestamptz>now()+interval '11 hours',t);

 -- Nobody can read the table directly.
 e:=pg_temp.fails(pg_temp.u('aa'),'select to_jsonb(count(*)) from eps.cast_intake_tickets');
 perform pg_temp.ok('table_closed',e like '%permission denied%',to_jsonb(e));

 -- The holder (anon) puts a listing; a wrong digest finds nothing; targets are empty before start.
 e:=pg_temp.fails(null,format('select public.eps_put_cast_intake_listing(%L,%L::jsonb)',pg_temp.d('9'),listing));
 perform pg_temp.ok('unknown_ticket',e like '%RESOURCE_NOT_FOUND%',to_jsonb(e));
 e:=pg_temp.fails(null,format('select public.eps_get_cast_intake_targets(%L)',pg_temp.d('9')));
 perform pg_temp.ok('unknown_ticket_targets',e like '%RESOURCE_NOT_FOUND%',to_jsonb(e));
 e:=pg_temp.fails(null,format('select public.eps_put_cast_intake_listing(%L,%L::jsonb)',pg_temp.d('a'),'{"nope":1}'));
 perform pg_temp.ok('listing_shape',e like '%INVALID_REQUEST%',to_jsonb(e));
 r:=pg_temp.as_user(null,format('select public.eps_put_cast_intake_listing(%L,%L::jsonb)',pg_temp.d('a'),listing));
 perform pg_temp.ok('listed',r->>'status'='listed' and (r->>'files')::int=1 and not r?'listing',r);
 r:=pg_temp.as_user(null,format('select public.eps_put_cast_intake_listing(%L,%L::jsonb)',pg_temp.d('a'),listing));
 perform pg_temp.ok('listing_replaceable_before_check',r->>'status'='listed',r);
 r:=pg_temp.as_user(null,format('select public.eps_get_cast_intake_targets(%L)',pg_temp.d('a')));
 perform pg_temp.ok('no_targets_yet',jsonb_array_length(r->'targets')=0 and not r?'listing' and not r?'result',r);

 -- Only the owner reads the full ticket.
 e:=pg_temp.fails(pg_temp.u('bb'),format('select public.eps_get_cast_intake_ticket(%L)',tid));
 perform pg_temp.ok('others_cannot_read',e like '%RESOURCE_NOT_FOUND%',to_jsonb(e));
 r:=pg_temp.as_user(pg_temp.u('aa'),format('select public.eps_get_cast_intake_ticket(%L)',tid));
 perform pg_temp.ok('owner_reads_listing',r->'listing'=listing and r->'result' is not distinct from 'null'::jsonb,r);

 -- Status only moves forward, with what each step needs.
 e:=pg_temp.fails(pg_temp.u('aa'),format('select public.eps_save_cast_intake_ticket(%L,%L::jsonb)',tid,'{"status":"started","batch_id":"c18c0000-0000-4000-8000-00000000ba01","targets":[]}'));
 perform pg_temp.ok('start_needs_check',e like '%INVALID_REQUEST%',to_jsonb(e));
 e:=pg_temp.fails(pg_temp.u('bb'),format('select public.eps_save_cast_intake_ticket(%L,%L::jsonb)',tid,'{"status":"checked","result":{"people":[]}}'));
 perform pg_temp.ok('others_cannot_save',e like '%RESOURCE_NOT_FOUND%',to_jsonb(e));
 r:=pg_temp.as_user(pg_temp.u('aa'),format('select public.eps_save_cast_intake_ticket(%L,%L::jsonb)',tid,'{"status":"checked","result":{"people":[]}}'));
 perform pg_temp.ok('checked',r->>'status'='checked',r);
 e:=pg_temp.fails(null,format('select public.eps_put_cast_intake_listing(%L,%L::jsonb)',pg_temp.d('a'),listing));
 perform pg_temp.ok('listing_frozen_after_check',e like '%TICKET_STATE_CONFLICT%',to_jsonb(e));
 r:=pg_temp.as_user(pg_temp.u('aa'),format('select public.eps_save_cast_intake_ticket(%L,%L::jsonb)',tid,
  '{"status":"started","batch_id":"c18c0000-0000-4000-8000-00000000ba01","targets":[{"path":"B/Male/Synthetic One.mp4","upload_url":"https://example.invalid/x"}]}'));
 perform pg_temp.ok('started',r->>'status'='started' and r->>'batch_id'='c18c0000-0000-4000-8000-00000000ba01',r);
 e:=pg_temp.fails(pg_temp.u('aa'),format('select public.eps_save_cast_intake_ticket(%L,%L::jsonb)',tid,'{"status":"started","batch_id":"c18c0000-0000-4000-8000-00000000ba02","targets":[]}'));
 perform pg_temp.ok('batch_fixed',e like '%TICKET_STATE_CONFLICT%',to_jsonb(e));
 e:=pg_temp.fails(pg_temp.u('aa'),format('select public.eps_save_cast_intake_ticket(%L,%L::jsonb)',tid,'{"status":"checked","result":{}}'));
 perform pg_temp.ok('no_going_back',e like '%TICKET_STATE_CONFLICT%',to_jsonb(e));
 r:=pg_temp.as_user(null,format('select public.eps_get_cast_intake_targets(%L)',pg_temp.d('a')));
 perform pg_temp.ok('holder_reads_targets',jsonb_array_length(r->'targets')=1 and r->'targets'->0->>'upload_url'='https://example.invalid/x',r);

 -- Expired: the holder is refused; the owner can only cancel.
 update eps.cast_intake_tickets set expires_at=now()-interval '1 minute' where id=tid;
 e:=pg_temp.fails(null,format('select public.eps_get_cast_intake_targets(%L)',pg_temp.d('a')));
 perform pg_temp.ok('expired_holder',e like '%TICKET_EXPIRED%',to_jsonb(e));
 e:=pg_temp.fails(pg_temp.u('aa'),format('select public.eps_save_cast_intake_ticket(%L,%L::jsonb)',tid,'{"status":"finished"}'));
 perform pg_temp.ok('expired_owner',e like '%TICKET_EXPIRED%',to_jsonb(e));
 r:=pg_temp.as_user(pg_temp.u('aa'),format('select public.eps_save_cast_intake_ticket(%L,%L::jsonb)',tid,'{"status":"cancelled"}'));
 perform pg_temp.ok('expired_cancel',r->>'status'='cancelled',r);

 -- At most 20 live tickets per person.
 for i in 1..19 loop perform pg_temp.as_user(pg_temp.u('aa'),format('select public.eps_create_cast_intake_ticket(%L,%L)',W,lpad(to_hex(i),64,'0')));end loop;
 r:=pg_temp.as_user(pg_temp.u('aa'),format('select public.eps_create_cast_intake_ticket(%L,%L)',W,lpad(to_hex(20),64,'0')));
 e:=pg_temp.fails(pg_temp.u('aa'),format('select public.eps_create_cast_intake_ticket(%L,%L)',W,lpad(to_hex(21),64,'0')));
 perform pg_temp.ok('twenty_live',e like '%TOO_MANY_TICKETS%',to_jsonb(e));
end$$;

select jsonb_object_agg(key,value) from c18_result;
rollback;
