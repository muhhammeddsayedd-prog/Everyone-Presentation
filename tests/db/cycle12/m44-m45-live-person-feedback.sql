-- m44 + m45: live snapshots (captured as the link creator, reused while unchanged, never listed as versions), guest
-- slides without internal ids, stable person keys, reviewer continuity and reserved names, Like/Dislike, threaded
-- person comments with a signed team reply, private vs shared link feedback, private staff picks, availability, link
-- expiry rules (180 days / confirmed Never) and holding a link. Synthetic identities only. Runs as supabase_admin on
-- the disposable replica after m45; one transaction, rolled back; the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
-- A cycle 12 client (m48 gives the cycle 12 response shapes only to clients declaring this contract).
select set_config('request.headers','{"x-eps-contract":"2026-12-cycle12"}',true);
set local search_path='';
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz;
-- The m35 replica image lacks the live grant on schema extensions for the guest gateway owner (see the m43 test).
grant usage on schema extensions to eps_guest_owner;
create temp table m45_result(key text primary key,value jsonb not null);
grant all on m45_result to public;
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'M45_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into m45_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub','c44a0000-0000-4000-8000-0000000000a1','role','authenticated','is_anonymous',false,'email','dana.producer@example.invalid','user_metadata',json_build_object('full_name','Dana Producer'))::text,true);
 perform set_config('request.jwt.claim.sub','c44a0000-0000-4000-8000-0000000000a1',true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);return r;
exception when others then execute 'reset role';perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);raise;end$$;
create function pg_temp.err_user(p_sql text) returns text language plpgsql as $$begin perform pg_temp.as_user(p_sql);return 'none';exception when others then return sqlerrm;end$$;
create function pg_temp.proof(p_operation text,p_input jsonb)returns jsonb language plpgsql volatile as $$declare issued bigint:=floor(extract(epoch from clock_timestamp())*1000);nonce text:=encode(extensions.gen_random_bytes(16),'hex');begin
 return jsonb_build_object('issued_at',issued,'nonce',nonce,'signature',encode(extensions.hmac(convert_to(eps.cast_canonical(jsonb_build_object('operation',p_operation,'input',p_input,'issued_at',issued,'nonce',nonce)),'UTF8'),(select backend_key from eps.review_gateway_config where id),'sha256'),'hex'));
end$$;
create function pg_temp.guest(p_operation text,p_input jsonb)returns jsonb language plpgsql volatile as $$declare r jsonb;proof jsonb:=pg_temp.proof(p_operation,p_input);begin
 execute 'set local role anon';r:=public.eps_guest_operation(p_operation,p_input,proof);execute 'reset role';return r;
exception when others then execute 'reset role';raise;end$$;
create function pg_temp.person(p_operation text,p_input jsonb)returns jsonb language plpgsql volatile as $$declare r jsonb;proof jsonb:=pg_temp.proof(p_operation,p_input);begin
 execute 'set local role anon';r:=public.eps_guest_person_operation(p_operation,p_input,proof);execute 'reset role';return r;
exception when others then execute 'reset role';raise;end$$;
create function pg_temp.person_err(p_operation text,p_input jsonb)returns text language plpgsql volatile as $$begin perform pg_temp.person(p_operation,p_input);return 'none';exception when others then return sqlerrm;end$$;
create function pg_temp.link(p_series uuid,p_digest text,p_visibility text)returns uuid language sql as $$
 insert into eps.review_links(series_id,label,token_digest,token_generation,export_revision,expires_at,download_enabled,created_by,feedback_visibility)
 values(p_series,'Link '||left(p_digest,1),p_digest,1,1,clock_timestamp()+interval'30days',true,'c44a0000-0000-4000-8000-0000000000a1',p_visibility) returning id$$;
-- Lets a test move past the 15 s capture throttle (live snapshots are immutable, so this needs the replica role).
create function pg_temp.age_live(p_series uuid)returns void language plpgsql as $$begin
 set local session_replication_role=replica;update eps.presentation_versions set created_at=created_at-interval'5minutes' where series_id=p_series and kind='live';set local session_replication_role=origin;
end$$;
create function pg_temp.s(p_digest text)returns jsonb language sql as $$select jsonb_build_object('session_digest',p_digest)$$;

set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email) values('c44a0000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','dana.producer@example.invalid');
insert into public.app_capability_grants(principal_id,capability) select 'c44a0000-0000-4000-8000-0000000000a1',capability
 from unnest(array['projects.read','workspaces.read','workspaces.write','cast.read','cast.write','presentations.generate','review_links.manage']) capability;
insert into public.projects(id,name) values('c44a0000-0000-4000-8000-00000000c001','M45 project');
insert into public.project_memberships(project_id,principal_id,can_write) values('c44a0000-0000-4000-8000-00000000c001','c44a0000-0000-4000-8000-0000000000a1',true);
insert into eps.workspaces(id,project_id,draft_revision) values('c44a0000-0000-4000-8000-00000000d001','c44a0000-0000-4000-8000-00000000c001',1);
insert into eps.app_settings(singleton,template_version) values(true,'1.4.5') on conflict(singleton) do update set template_version='1.4.5',default_audience_preset_id=null;
insert into eps.audience_presets(id,key,label,scope) values('c44a0000-0000-4000-8000-0000000a1c01','m45-client','Client','external');
update eps.app_settings set default_audience_preset_id='c44a0000-0000-4000-8000-0000000a1c01';
insert into eps.roles(id,workspace_id,name,requirements,sort_order) values('c44a0000-0000-4000-8000-0000000e0101','c44a0000-0000-4000-8000-00000000d001','Mother','{}',0);
insert into eps.slots(id,workspace_id,role_id,ordinal,label,sort_order) values('c44a0000-0000-4000-8000-0000000e0201','c44a0000-0000-4000-8000-00000000d001','c44a0000-0000-4000-8000-0000000e0101',1,'Slot 1',0);
insert into eps.candidates(id,facts,casting_id,source_kind,created_by)
select ('c44a0000-0000-4000-8000-0000000000c'||n)::uuid,jsonb_build_object('name','M45 Person '||n,'casting_id','M45-'||n,'age_or_range',null,'stated_gender',null,'height_measurements',null,'languages','[]'::jsonb,'accents','[]'::jsonb,'skills_experience',null,'city',null,'previous_projects_roles',null,'classification',null),
 'M45-'||n,'manual','c44a0000-0000-4000-8000-0000000000a1' from generate_series(1,3) n;
insert into eps.workspace_candidates(id,workspace_id,candidate_id) select ('c44a0000-0000-4000-8000-0000000000f'||n)::uuid,'c44a0000-0000-4000-8000-00000000d001',('c44a0000-0000-4000-8000-0000000000c'||n)::uuid from generate_series(1,3) n;
insert into eps.assignments(id,workspace_id,slot_id,workspace_candidate_id,position,shortlist_included,sort_order) values
 ('c44a0000-0000-4000-8000-000000040001','c44a0000-0000-4000-8000-00000000d001','c44a0000-0000-4000-8000-0000000e0201','c44a0000-0000-4000-8000-0000000000f1','main',true,0),
 ('c44a0000-0000-4000-8000-000000040002','c44a0000-0000-4000-8000-00000000d001','c44a0000-0000-4000-8000-0000000e0201','c44a0000-0000-4000-8000-0000000000f2','backup',true,1),
 ('c44a0000-0000-4000-8000-000000040003','c44a0000-0000-4000-8000-00000000d001','c44a0000-0000-4000-8000-0000000e0201','c44a0000-0000-4000-8000-0000000000f3','option',false,2);
set local session_replication_role=origin;
insert into eps.review_gateway_config(id,enabled,backend_key,session_ttl_seconds) values(true,true,decode(repeat('44',32),'hex'),3600) on conflict(id) do update set enabled=true,backend_key=excluded.backend_key,session_ttl_seconds=3600;

do $t$declare series jsonb;sid uuid;link_a uuid;link_b uuid;live jsonb;again jsonb;keys text[];key1 text;key2 text;a1 uuid:='c44a0000-0000-4000-8000-000000040001';
 r jsonb;c1 jsonb;c2 jsonb;staff jsonb;people jsonb;snap1 text;e text;held jsonb;rv bigint;held_id text;begin
 series:=pg_temp.as_user($q$select public.eps_create_presentation_series(jsonb_build_object('workspace_id','c44a0000-0000-4000-8000-00000000d001','output_type','shortlist','audience_preset_id','c44a0000-0000-4000-8000-0000000a1c01'),'m45-series-create-key')$q$);
 sid:=(series->>'id')::uuid;
 link_a:=pg_temp.link(sid,repeat('a',64),'private');link_b:=pg_temp.link(sid,repeat('b',64),'private');
 perform pg_temp.guest('open',jsonb_build_object('token_digest',repeat('a',64),'session_digest',repeat('1',64)));
 perform pg_temp.guest('open',jsonb_build_object('token_digest',repeat('b',64),'session_digest',repeat('2',64)));

 -- Live presentation: captured without Generate, three people, no internal ids, person keys.
 live:=pg_temp.person('live_presentation',pg_temp.s(repeat('1',64)));
 perform pg_temp.ok('live_without_generate',live->>'live'='true' and live->'version_no'='null' and live->>'held'='false' and jsonb_array_length(live->'slides')=4,live->'slides');
 perform pg_temp.ok('no_internal_ids',not exists(select 1 from jsonb_array_elements(live->'slides')x where x?'assignment_id' or x?'candidate_id' or x?'role_id' or x?'slot_id' or x?'candidate_media_id')
  and not exists(select 1 from jsonb_array_elements(coalesce(live#>'{presentation,slides}','[]'))x where jsonb_typeof(x)='object' and(x?'assignment_id' or x?'candidate_id')));
 select array_agg(x->>'person_key' order by (x->>'order')::int) into keys from jsonb_array_elements(live->'slides')x where x->>'kind'='candidate';
 perform pg_temp.ok('person_keys',cardinality(keys)=3 and keys[1]~'^[A-Za-z0-9_-]{32}$' and keys[1]<>keys[2] and jsonb_array_length(live->'people')=3,to_jsonb(keys));
 key1:=keys[1];
 again:=pg_temp.person('live_presentation',pg_temp.s(repeat('1',64)));
 perform pg_temp.ok('live_reused_while_unchanged',again->>'snapshot_id'=live->>'snapshot_id');
 perform pg_temp.ok('live_not_a_version',(pg_temp.as_user(format('select public.eps_list_versions(%L::uuid,%L::jsonb)',sid,'{}'))->'data')='[]'::jsonb
  and pg_temp.err_user(format('select public.eps_get_version(%L::uuid)',live->>'snapshot_id'))='RESOURCE_NOT_FOUND');
 perform pg_temp.ok('key_differs_per_link',(select x->>'person_key' from jsonb_array_elements(pg_temp.person('live_presentation',pg_temp.s(repeat('2',64)))->'slides')x where x->>'kind'='candidate' order by (x->>'order')::int limit 1)<>key1);

 -- A changed draft gives a new snapshot; the person key stays the same for the same link.
 perform pg_temp.age_live(sid);
 update eps.candidates set facts=jsonb_set(facts,'{city}','"Cairo"') where id='c44a0000-0000-4000-8000-0000000000c1';
 update eps.workspaces set draft_revision=draft_revision+1,row_version=row_version+1 where id='c44a0000-0000-4000-8000-00000000d001';
 again:=pg_temp.person('live_presentation',pg_temp.s(repeat('1',64)));
 perform pg_temp.ok('new_snapshot_on_change',again->>'snapshot_id'<>live->>'snapshot_id' and (select x->>'person_key' from jsonb_array_elements(again->'slides')x where x->>'kind'='candidate' order by (x->>'order')::int limit 1)=key1);
 snap1:=live->>'snapshot_id';live:=again;

 -- Identity: reserved names are refused; the reviewer keeps their name in a reopened session.
 perform pg_temp.person('claim_reviewer',pg_temp.s(repeat('1',64))||jsonb_build_object('reviewer_digest',repeat('e',64)));
 perform pg_temp.ok('reserved_name_refused',pg_temp.person_err('identify',pg_temp.s(repeat('1',64))||'{"display_name":"Production"}')='GUEST_NAME_RESERVED'
  and pg_temp.person_err('identify',pg_temp.s(repeat('1',64))||'{"display_name":"Everyone Team"}')='GUEST_NAME_RESERVED');
 perform pg_temp.ok('identity_required',pg_temp.person_err('react',pg_temp.s(repeat('1',64))||jsonb_build_object('version_id',live->'snapshot_id','person_key',key1,'value','like'))='GUEST_IDENTITY_REQUIRED');
 r:=pg_temp.person('identify',pg_temp.s(repeat('1',64))||'{"display_name":"Sam Client","company":"Client Co"}');
 perform pg_temp.guest('open',jsonb_build_object('token_digest',repeat('a',64),'session_digest',repeat('3',64)));
 r:=pg_temp.person('claim_reviewer',pg_temp.s(repeat('3',64))||jsonb_build_object('reviewer_digest',repeat('e',64)));
 perform pg_temp.ok('reviewer_keeps_name',r->>'display_name'='Sam Client',r);
 perform pg_temp.ok('reviewer_cannot_switch',pg_temp.person_err('claim_reviewer',pg_temp.s(repeat('3',64))||jsonb_build_object('reviewer_digest',repeat('f',64)))='REVIEW_UNAVAILABLE');

 -- Like / Dislike: exclusive, one row per reviewer, kept across sessions of the same reviewer.
 r:=pg_temp.person('react',pg_temp.s(repeat('1',64))||jsonb_build_object('version_id',live->'snapshot_id','person_key',key1,'value','like'));
 perform pg_temp.ok('like_saved',r->>'my_reaction'='like' and (r->>'likes')::int=1,r);
 r:=pg_temp.person('react',pg_temp.s(repeat('3',64))||jsonb_build_object('version_id',live->'snapshot_id','person_key',key1,'value','dislike'));
 perform pg_temp.ok('dislike_replaces_like',r->>'my_reaction'='dislike' and (r->>'likes')::int=0 and (r->>'dislikes')::int=1
  and (select count(*) from eps.feedback_preferences where assignment_id=a1 and review_link_id=link_a)=1,r);
 r:=pg_temp.person('react',pg_temp.s(repeat('3',64))||jsonb_build_object('version_id',live->'snapshot_id','person_key',key1,'value',null));
 perform pg_temp.ok('reaction_cleared',r->'my_reaction'='null' and (r->>'dislikes')::int=0,r);
 perform pg_temp.ok('unknown_person_refused',pg_temp.person_err('react',pg_temp.s(repeat('1',64))||jsonb_build_object('version_id',live->'snapshot_id','person_key',repeat('A',32),'value','like'))='RESOURCE_NOT_FOUND');

 -- Comments: a thread on the person, a team reply signed with the staff member's name to that exact comment.
 c1:=pg_temp.person('comment',pg_temp.s(repeat('1',64))||jsonb_build_object('version_id',live->'snapshot_id','person_key',key1,'body','Lovely energy.','idempotency_key','m45-comment-one-key'));
 perform pg_temp.ok('comment_replay',pg_temp.person('comment',pg_temp.s(repeat('1',64))||jsonb_build_object('version_id',live->'snapshot_id','person_key',key1,'body','Lovely energy.','idempotency_key','m45-comment-one-key'))->>'id'=c1->>'id');
 c2:=pg_temp.person('comment',pg_temp.s(repeat('1',64))||jsonb_build_object('version_id',live->'snapshot_id','person_key',key1,'body','Second thought.'));
 staff:=pg_temp.as_user(format('select public.eps_create_person_comment(%L::uuid,%L::jsonb,%L)',sid,jsonb_build_object('assignment_id',a1,'body','We will check.','parent_comment_id',c1->>'id'),'m45-staff-reply-key-01'));
 perform pg_temp.ok('team_reply_signed',staff->>'author_display_name'='Dana Producer' and staff->>'visibility'='external' and staff->>'parent_comment_id'=c1->>'id',staff);
 r:=pg_temp.person('person_feedback',pg_temp.s(repeat('1',64))||jsonb_build_object('version_id',live->'snapshot_id'));
 perform pg_temp.ok('guest_sees_thread',jsonb_array_length(r->'comments')=3 and exists(select 1 from jsonb_array_elements(r->'comments')x where x->>'id'=staff->>'id' and x->>'from_team'='true' and x->>'parent_comment_id'=c1->>'id')
  and (select x->>'own' from jsonb_array_elements(r->'comments')x where x->>'id'=c1->>'id')='true' and not (r->'comments')::text like '%guest_session_id%',r);
 r:=pg_temp.person('person_feedback',pg_temp.s(repeat('1',64))||jsonb_build_object('version_id',live->'snapshot_id','options',jsonb_build_object('limit',2)));
 again:=pg_temp.person('person_feedback',pg_temp.s(repeat('1',64))||jsonb_build_object('version_id',live->'snapshot_id','options',jsonb_build_object('limit',2,'cursor',r#>>'{page,next_cursor}')));
 perform pg_temp.ok('comments_paginate',jsonb_array_length(r->'comments')=2 and r#>>'{page,next_cursor}' is not null and jsonb_array_length(again->'comments')=1 and again#>'{page,next_cursor}'='null',again);
 perform pg_temp.ok('guest_edits_own_comment',pg_temp.person('edit_comment',pg_temp.s(repeat('3',64))||jsonb_build_object('comment_id',c2->>'id','row_version',1,'body','Second thought, edited.'))->>'body'='Second thought, edited.');

 -- Private link B sees none of link A's guest feedback (only the team's comments to everyone); shared B sees it.
 perform pg_temp.person('claim_reviewer',pg_temp.s(repeat('2',64))||jsonb_build_object('reviewer_digest',repeat('d',64)));
 r:=pg_temp.person('live_presentation',pg_temp.s(repeat('2',64)));
 again:=pg_temp.person('person_feedback',pg_temp.s(repeat('2',64))||jsonb_build_object('version_id',r->'snapshot_id'));
 perform pg_temp.ok('private_link_isolated',jsonb_array_length(again->'comments')=0 and (select (x->>'comment_count')::int from jsonb_array_elements(again->'people')x order by x->>'person_key' limit 1)=0,again);
 perform pg_temp.as_user(format('select public.eps_create_person_comment(%L::uuid,%L::jsonb,%L)',sid,jsonb_build_object('assignment_id',a1,'body','Note to every client.','visibility','external'),'m45-staff-top-key-01'));
 again:=pg_temp.person('person_feedback',pg_temp.s(repeat('2',64))||jsonb_build_object('version_id',r->'snapshot_id'));
 perform pg_temp.ok('team_comment_reaches_private_link',jsonb_array_length(again->'comments')=1 and again#>>'{comments,0,from_team}'='true',again);
 update eps.review_links set feedback_visibility='shared' where id=link_b;
 again:=pg_temp.person('person_feedback',pg_temp.s(repeat('2',64))||jsonb_build_object('version_id',r->'snapshot_id'));
 perform pg_temp.ok('shared_link_sees_all',jsonb_array_length(again->'comments')=4,again);
 perform pg_temp.as_user(format('select public.eps_create_person_comment(%L::uuid,%L::jsonb,%L)',sid,jsonb_build_object('assignment_id',a1,'body','Internal only.','visibility','internal'),'m45-staff-internal-key'));
 again:=pg_temp.person('person_feedback',pg_temp.s(repeat('2',64))||jsonb_build_object('version_id',r->'snapshot_id'));
 perform pg_temp.ok('internal_never_to_guests',jsonb_array_length(again->'comments')=4 and not again::text like '%Internal only.%');

 -- Staff picks are private; old staff preferences stay internal.
 perform pg_temp.as_user(format('select public.eps_set_staff_pick(%L::uuid,%L::jsonb)',sid,jsonb_build_object('assignment_id',a1,'value','like')));
 insert into eps.feedback_preferences(series_id,version_id,slide_id,author_principal_id,author_name_snapshot,preference,assignment_id)
  select sid,v.id,s.id,'c44a0000-0000-4000-8000-0000000000a1','Production','preferred',a1 from eps.presentation_versions v join eps.version_slides s on s.version_id=v.id and s.source_assignment_id=a1 where v.id=(live->>'snapshot_id')::uuid;
 r:=pg_temp.person('person_feedback',pg_temp.s(repeat('1',64))||jsonb_build_object('version_id',live->'snapshot_id'));
 perform pg_temp.ok('staff_picks_hidden',(select (x->>'likes')::int from jsonb_array_elements(r->'people')x where x->>'person_key'=key1)=0 and not r::text like '%Dana Producer%like%',r->'people');
 staff:=pg_temp.as_user(format('select public.eps_list_person_feedback(%L::uuid,%L::jsonb)',sid,jsonb_build_object('assignment_id',a1)));
 perform pg_temp.ok('staff_sees_everything',jsonb_array_length(staff->'comments')=5 and staff#>>'{people,0,my_pick}'='like'
  and exists(select 1 from jsonb_array_elements(staff->'comments')x where x->>'visibility'='internal')
  and (select count(*) from jsonb_array_elements(staff->'comments')x where x->>'own'='true')=3 and (select count(*) from jsonb_array_elements(staff->'comments')x where x->>'own'='false')=2,staff);

 -- Availability: the client asks, the team answers, the client sees the answer.
 r:=pg_temp.person('request_availability',pg_temp.s(repeat('2',64))||jsonb_build_object('version_id',live->'snapshot_id','person_key',(select x->>'person_key' from jsonb_array_elements(pg_temp.person('live_presentation',pg_temp.s(repeat('2',64)))->'slides')x where x->>'kind'='candidate' order by (x->>'order')::int limit 1)));
 perform pg_temp.ok('availability_requested',r#>>'{availability,status}'='requested',r);
 r:=pg_temp.as_user(format('select public.eps_answer_availability(%L::uuid,%L::jsonb)',sid,jsonb_build_object('assignment_id',a1,'status','available','note','Free in March')));
 r:=pg_temp.person('live_presentation',pg_temp.s(repeat('1',64)));
 perform pg_temp.ok('availability_answer_shown',(select x#>>'{availability,status}' from jsonb_array_elements(r->'people')x where x->>'person_key'=key1)='available'
  and (select x#>>'{availability,note}' from jsonb_array_elements(r->'people')x where x->>'person_key'=key1)='Free in March',r->'people');

 -- Hold: guests keep seeing the held snapshot while the draft changes; release goes live again.
 select row_version into rv from eps.review_links where id=link_a;
 held:=pg_temp.as_user(format('select public.eps_hold_review_link(%L::uuid,%L::jsonb)',link_a,jsonb_build_object('held',true,'row_version',rv)));
 perform pg_temp.ok('hold_dto',held->>'held'='true' and held->>'held_snapshot_id' is not null,held);held_id:=held->>'held_snapshot_id';
 perform pg_temp.age_live(sid);
 update eps.candidates set facts=jsonb_set(facts,'{city}','"Giza"') where id='c44a0000-0000-4000-8000-0000000000c1';
 update eps.workspaces set draft_revision=draft_revision+1,row_version=row_version+1 where id='c44a0000-0000-4000-8000-00000000d001';
 r:=pg_temp.person('live_presentation',pg_temp.s(repeat('1',64)));
 perform pg_temp.ok('held_snapshot_shown',r->>'snapshot_id'=held->>'held_snapshot_id' and r->>'held'='true');
 held:=pg_temp.as_user(format('select public.eps_hold_review_link(%L::uuid,%L::jsonb)',link_a,jsonb_build_object('held',false,'row_version',rv+1)));
 r:=pg_temp.person('live_presentation',pg_temp.s(repeat('1',64)));
 perform pg_temp.ok('release_goes_live',r->>'held'='false' and held->>'held'='false' and r->>'snapshot_id'<>held_id);
end$t$;

-- Review fixes: stamped old-path feedback, held links in the older reads, failed pictures left out, reviewer required.
do $t$declare sid uuid;link_id uuid;live jsonb;r jsonb;slide_id uuid;c jsonb;e text;begin
 sid:=(select series_id from eps.review_links where token_digest=repeat('a',64));link_id:=(select id from eps.review_links where token_digest=repeat('a',64));
 live:=pg_temp.person('live_presentation',pg_temp.s(repeat('1',64)));
 select id into slide_id from eps.version_slides where version_id=(live->>'snapshot_id')::uuid and kind='candidate' order by ordinal limit 1;
 -- An older version-based guest comment is stamped with its person, link and reviewer, so private links and the team see it.
 c:=pg_temp.guest('create_comment',jsonb_build_object('session_digest',repeat('1',64),'version_id',live->>'snapshot_id','input',jsonb_build_object('version_slide_id',slide_id,'body','Old path comment.'),'idempotency_key','m45-old-path-comment'));
 perform pg_temp.ok('old_path_stamped',exists(select 1 from eps.feedback_comments where id=(c->>'id')::uuid and assignment_id is not null and review_link_id=link_id and reviewer_digest=repeat('e',64)));
 perform pg_temp.ok('old_path_visible_to_team',exists(select 1 from jsonb_array_elements(pg_temp.as_user(format('select public.eps_list_person_feedback(%L::uuid,%L::jsonb)',sid,'{}'))->'comments')x where x->>'id'=c->>'id'));
 -- A held link serves only its held snapshot through the older reads.
 update eps.review_links set held_version_id=(live->>'snapshot_id')::uuid where id=link_id;
 perform pg_temp.ok('held_old_current',pg_temp.guest('get_current_version',pg_temp.s(repeat('1',64)))->>'id'=live->>'snapshot_id');
 begin perform pg_temp.guest('get_version',pg_temp.s(repeat('1',64))||jsonb_build_object('version_id',(select v.id from eps.presentation_versions v where v.series_id=sid and v.kind='live' and v.id<>(live->>'snapshot_id')::uuid limit 1)));e:='none';exception when others then e:=sqlerrm;end;
 perform pg_temp.ok('held_blocks_other_snapshots',e='RESOURCE_NOT_FOUND',to_jsonb(e));
 update eps.review_links set held_version_id=null where id=link_id;
 -- Reacting needs the reviewer key.
 perform pg_temp.guest('open',jsonb_build_object('token_digest',repeat('a',64),'session_digest',repeat('9',64)));
 perform pg_temp.person('identify',pg_temp.s(repeat('9',64))||'{"display_name":"No Key"}');
 perform pg_temp.ok('react_needs_reviewer',pg_temp.person_err('react',pg_temp.s(repeat('9',64))||jsonb_build_object('version_id',live->'snapshot_id','person_key',(select x->>'person_key' from jsonb_array_elements(live->'slides')x where x->>'kind'='candidate' order by (x->>'order')::int limit 1),'value','like'))='REVIEWER_REQUIRED');
 -- Reserved names match by key (punctuation, case, look-alike spaces).
 perform pg_temp.ok('reserved_by_key',pg_temp.person_err('identify',pg_temp.s(repeat('9',64))||jsonb_build_object('display_name','dana'||chr(160)||'PRODUCER'))='GUEST_NAME_RESERVED'
  and pg_temp.person_err('identify',pg_temp.s(repeat('9',64))||'{"display_name":"Every-one"}')='GUEST_NAME_RESERVED');
end$t$;

-- A failed picture is left out of the live view instead of freezing it.
do $t$declare sid uuid;asset uuid:=gen_random_uuid();live jsonb;begin
 sid:=(select series_id from eps.review_links where token_digest=repeat('a',64));
 insert into eps.media_assets(id,purpose,bucket,object_key,status,mime_type,filename,size_bytes,origin_workspace_id) values(asset,'client_logo','eps-brand-assets','m45/failed-logo.png','failed','image/png','failed-logo.png',10,'c44a0000-0000-4000-8000-00000000d001');
 update eps.workspaces set logo_asset_id=asset,logo_placement='every_slide',draft_revision=draft_revision+1,row_version=row_version+1 where id='c44a0000-0000-4000-8000-00000000d001';
 perform pg_temp.age_live(sid);delete from eps.live_capture_checks where series_id=sid;
 live:=pg_temp.person('live_presentation',pg_temp.s(repeat('1',64)));
 perform pg_temp.ok('failed_picture_left_out',live is not null and not live::text like '%'||asset::text||'%' and (live->>'snapshot_id')::uuid=(select id from eps.presentation_versions where series_id=sid and kind='live' order by created_at desc limit 1),live->'cover');
end$t$;

-- Link expiry: at most 180 days, or Never with an explicit confirmation; the DTO says so plainly.
do $t$declare e text;item eps.review_links;begin
 begin perform eps.review_link_expiry(jsonb_build_object('expires_at',to_char(clock_timestamp()+interval'200days','YYYY-MM-DD"T"HH24:MI:SS"Z"')),null);e:='none';exception when others then e:=sqlerrm;end;
 perform pg_temp.ok('expiry_max_180_days',e='VALIDATION_FAILED');
 begin perform eps.review_link_expiry('{"expires_at":null}',null);e:='none';exception when others then e:=sqlerrm;end;
 perform pg_temp.ok('never_needs_confirmation',e='VALIDATION_FAILED');
 perform pg_temp.ok('never_confirmed',eps.review_link_expiry('{"expires_at":null,"confirm_never":true}',null)='infinity'::timestamptz);
 perform pg_temp.ok('expiry_default_kept',eps.review_link_expiry('{}',clock_timestamp()+interval'30days')>clock_timestamp()+interval'29days');
 select * into item from eps.review_links limit 1;item.expires_at:='infinity';
 perform pg_temp.ok('never_dto',eps.review_link_dto(item)->'expires_at'='null' and eps.review_link_dto(item)->>'never_expires'='true');
end$t$;

select jsonb_object_agg(key,value) from m45_result;
rollback;
