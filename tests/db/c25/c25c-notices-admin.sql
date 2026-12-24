-- c25c bell, mailer, admin People page, guest activity and projects created for someone else. Synthetic users only.
-- Runs as postgres on the disposable replica after c25a, c25b and c25c; one transaction, rolled back; last line is one JSON result.
\set ON_ERROR_STOP on
begin;
select set_config('request.headers','{"x-eps-contract":"2026-12-cycle25"}',true);
set local search_path='';
create temp table c25_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'C25C_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into c25_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_user uuid,p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub',p_user::text,true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);
 return r;
end$$;
create function pg_temp.err(p_user uuid,p_sql text) returns text language plpgsql as $$begin perform pg_temp.as_user(p_user,p_sql);return 'none';
 exception when others then execute 'reset role';perform set_config('request.jwt.claims','',true);return sqlerrm;end$$;
create function pg_temp.d(p_text text) returns text language sql as $$select encode(sha256(convert_to(p_text,'UTF8')),'hex')$$;
create function pg_temp.team(p_user uuid) returns void language sql as $$
 insert into eps.org_members(principal_id,domain,capabilities_granted) values(p_user,'everyone.film','{}');
 insert into public.app_capability_grants(principal_id,capability) select p_user,c from unnest(array['projects.read','projects.write',
  'workspaces.read','workspaces.write','cast.read','cast.upload','cast.write','cast.review','presentations.generate','review_links.manage','operations.retry'])c
  on conflict do nothing$$;
create function pg_temp.ids(p jsonb) returns text[] language sql as $$select coalesce(array_agg(x->>'id' order by n),'{}')from jsonb_array_elements(p->'data')with ordinality t(x,n)$$;

grant eps_mailer to postgres;
create function pg_temp.as_mailer(p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 execute 'set local role eps_mailer';execute p_sql into r;execute 'reset role';return r;end$$;

-- a: admin; o: owner; c: colleague; g: guest; x: a colleague to receive projects; s: a banned account.
set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email,email_confirmed_at,raw_user_meta_data,banned_until) values
 ('c25c0000-0000-4000-8000-0000000000c1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c25c-admin@everyone.film',now(),'{"full_name":"Ada Admin"}',null),
 ('c25c0000-0000-4000-8000-0000000000c2','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c25c-olive@everyone.film',now(),'{"full_name":"Olive Owner"}',null),
 ('c25c0000-0000-4000-8000-0000000000c3','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c25c-cleo@everyone.film',now(),'{"full_name":"Cleo Colleague"}',null),
 ('c25c0000-0000-4000-8000-0000000000c4','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c25c-guest@example.invalid',now(),'{"full_name":"Gus Guest"}',null),
 ('c25c0000-0000-4000-8000-0000000000c5','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c25c-xena@everyone.film',now(),'{"full_name":"Xena Next"}',null),
 ('c25c0000-0000-4000-8000-0000000000c6','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c25c-system@example.invalid',now(),'{"full_name":"C25C System"}','2999-01-01');
select pg_temp.team(x) from unnest(array['c25c0000-0000-4000-8000-0000000000c1','c25c0000-0000-4000-8000-0000000000c2','c25c0000-0000-4000-8000-0000000000c3',
 'c25c0000-0000-4000-8000-0000000000c5']::uuid[])x;
insert into eps.org_admins(email,principal_id) values('c25c-admin@everyone.film','c25c0000-0000-4000-8000-0000000000c1');
insert into eps.app_settings(singleton) values(true) on conflict do nothing;
set local session_replication_role=origin;

do $t$declare a uuid:='c25c0000-0000-4000-8000-0000000000c1';o uuid:='c25c0000-0000-4000-8000-0000000000c2';c uuid:='c25c0000-0000-4000-8000-0000000000c3';
 g uuid:='c25c0000-0000-4000-8000-0000000000c4';x uuid:='c25c0000-0000-4000-8000-0000000000c5';s uuid:='c25c0000-0000-4000-8000-0000000000c6';
 p1 uuid;p2 uuid;r jsonb;e text;n bigint;claimed jsonb;inp jsonb;
begin
 -- 1. Projects created with their people.
 e:=pg_temp.err(o,$$select public.eps_create_project_with_people('{"name":"C25C For C","presentation_type":"casting","owner_email":"c25c-cleo@everyone.film"}','c25c-test-key-cwp-denied')$$);
 perform pg_temp.ok('cwp_not_allowed',e='NOT_ALLOWED',to_jsonb(e));
 e:=pg_temp.err(a,$$select public.eps_create_project_with_people('{"name":"C25C Nobody","presentation_type":"casting","owner_email":"c25c-nobody@everyone.film"}','c25c-test-key-cwp-nobody')$$);
 perform pg_temp.ok('cwp_owner_not_found',e='OWNER_NOT_FOUND',to_jsonb(e));
 e:=pg_temp.err(a,$$select public.eps_create_project_with_people('{"name":"C25C Bad guest","presentation_type":"casting","owner_email":"c25c-olive@everyone.film",
  "members":[{"email":"c25c-cleo@everyone.film","role":"editor"},{"email":"c25c-guest@example.invalid","role":"manager","access_expires_at":"2030-01-01T00:00:00Z","token_digest":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}]}','c25c-test-key-cwp-badguest')$$);
 perform pg_temp.ok('cwp_guest_limit',e='GUEST_ROLE_LIMIT',to_jsonb(e));
 perform pg_temp.ok('cwp_nothing_created',not exists(select 1 from public.projects where name in('C25C Bad guest','C25C Nobody','C25C For C')));
 inp:=jsonb_build_object('name','C25C For Olive','presentation_type','casting','owner_email','C25C-Olive@everyone.film',
  'members',jsonb_build_array(jsonb_build_object('email','c25c-cleo@everyone.film','role','editor'),jsonb_build_object('email','c25c-olive@everyone.film','role','viewer'),
   jsonb_build_object('email','c25c-guest@example.invalid','role','viewer','access_expires_at',to_char(now()+interval '2 days','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'token_digest',pg_temp.d('g1'))));
 r:=pg_temp.as_user(a,format($$select public.eps_create_project_with_people(%L,'c25c-test-key-cwp-olive')$$,inp));
 p1:=(r->>'id')::uuid;
 perform pg_temp.ok('cwp_people',jsonb_array_length(r->'people')=2 and r#>>'{people,0,delivery}'='added'and r#>>'{people,1,delivery}'='link',r);
 perform pg_temp.ok('cwp_owner',(select principal_id from eps.project_owners where project_id=p1)=o
  and exists(select 1 from public.project_memberships where project_id=p1 and principal_id=o and source='creator'and role='manager'and active));
 perform pg_temp.ok('cwp_admin_hidden_only',(select source from public.project_memberships where project_id=p1 and principal_id=a)='admin');
 perform pg_temp.ok('cwp_on_behalf',exists(select 1 from eps.audit_events where action='create_project'and resource_id=p1 and principal_id=a and on_behalf_of=o));
 perform pg_temp.ok('cwp_owner_bell',exists(select 1 from eps.user_notifications where principal_id=o and project_id=p1 and kind='access_added'));
 perform pg_temp.ok('cwp_replay',pg_temp.as_user(a,format($$select public.eps_create_project_with_people(%L,'c25c-test-key-cwp-olive')$$,inp))=r
  and(select count(*)from public.projects where name='C25C For Olive')=1);
 r:=pg_temp.as_user(o,$$select public.eps_create_project_with_people('{"name":"C25C Mine","presentation_type":"casting","owner_email":"c25c-olive@everyone.film"}','c25c-test-key-cwp-mine')$$);
 p2:=(r->>'id')::uuid;
 perform pg_temp.ok('cwp_self',(select principal_id from eps.project_owners where project_id=p2)=o and r->'people'='[]'::jsonb,r);

 -- 2. The bell.
 r:=pg_temp.as_user(c,$$select public.eps_list_my_notifications('{}')$$);
 perform pg_temp.ok('bell_list',(r->>'unread_count')::int=1 and r#>>'{data,0,kind}'='access_added'and r#>>'{data,0,project,id}'=p1::text
  and r#>>'{data,0,actor,name}'='Ada Admin',r);
 r:=pg_temp.as_user(c,format($$select public.eps_mark_notifications_read(jsonb_build_object('ids',jsonb_build_array(%L)))$$,r#>>'{data,0,id}'));
 perform pg_temp.ok('bell_read',(r->>'unread_count')::int=0,r);
 r:=pg_temp.as_user(o,$$select public.eps_mark_notifications_read('{"all":true}')$$);
 perform pg_temp.ok('bell_read_all',(r->>'unread_count')::int=0,r);
 r:=pg_temp.as_user(g,$$select public.eps_list_my_notifications('{"unread_only":true}')$$);
 perform pg_temp.ok('bell_others_private',r->'data'='[]'::jsonb,r);
 e:=pg_temp.err(c,$$select public.eps_mark_notifications_read('{}')$$);
 perform pg_temp.ok('bell_bad_input',e='INVALID_REQUEST',to_jsonb(e));

 -- 3. Mailer: claim, finish, retry, and the 3-day guest notice. The guest joins p1 through a membership ending in 2 days.
 perform pg_temp.as_user(g,format($$select public.eps_accept_invitation(%L,'c25c-test-key-guest-accept')$$,pg_temp.d('g1')));
 perform pg_temp.ok('guest_joined',exists(select 1 from public.project_memberships where project_id=p1 and principal_id=g and active and expires_at<now()+interval'3 days'));
 claimed:=pg_temp.as_mailer($$select coalesce(jsonb_agg(to_jsonb(m)),'[]') from public.eps_mailer_claim(50) m$$);
 perform pg_temp.ok('mailer_claims',jsonb_array_length(claimed)>=2 and not exists(select 1 from jsonb_array_elements(claimed)j where j->>'to_email' like 'c25c-system%'),claimed);
 perform pg_temp.ok('mailer_leased',(select count(*)from eps.email_outbox where status='sending')=jsonb_array_length(claimed));
 perform pg_temp.as_mailer(format($$select to_jsonb(public.eps_mailer_finish(%L,true,null))$$,claimed#>>'{0,id}'));
 perform pg_temp.as_mailer(format($$select to_jsonb(public.eps_mailer_finish(%L,false,'SMTP down'))$$,claimed#>>'{1,id}'));
 perform pg_temp.ok('mailer_finish',(select status from eps.email_outbox where id=(claimed#>>'{0,id}')::uuid)='sent'
  and(select status='pending'and available_at>now()and last_error='SMTP down'from eps.email_outbox where id=(claimed#>>'{1,id}')::uuid));
 r:=pg_temp.as_mailer($$select public.eps_mailer_tick()$$);
 perform pg_temp.ok('tick_queues',(r->>'queued')::int=1 and exists(select 1 from eps.user_notifications where principal_id=g and kind='access_ending'and project_id=p1)
  and exists(select 1 from eps.email_outbox where to_email='c25c-guest@example.invalid'and kind='access_ending'),r);
 r:=pg_temp.as_mailer($$select public.eps_mailer_tick()$$);
 perform pg_temp.ok('tick_once',(r->>'queued')::int=0,r);
 e:=pg_temp.err(c,$$select public.eps_mailer_tick()$$);
 perform pg_temp.ok('tick_not_for_users',e like'%permission denied%',to_jsonb(e));

 -- 4. Guest activity.
 r:=pg_temp.as_user(g,format($$select public.eps_note_project_open(%L)$$,p1));
 perform pg_temp.ok('open_recorded',(r->>'recorded')::boolean,r);
 r:=pg_temp.as_user(g,format($$select public.eps_note_project_open(%L)$$,p1));
 perform pg_temp.ok('open_deduped',not(r->>'recorded')::boolean,r);
 r:=pg_temp.as_user(c,format($$select public.eps_note_project_open(%L)$$,p1));
 perform pg_temp.ok('open_team_skipped',not(r->>'recorded')::boolean,r);
 e:=pg_temp.err(g,format($$select public.eps_note_project_open(%L)$$,p2));
 perform pg_temp.ok('open_needs_access',e='RESOURCE_NOT_FOUND',to_jsonb(e));

 -- 5. Admin People page.
 e:=pg_temp.err(o,$$select public.eps_admin_list_people('{}')$$);
 perform pg_temp.ok('people_admin_only',e='ADMIN_REQUIRED',to_jsonb(e));
 r:=pg_temp.as_user(a,$$select public.eps_admin_list_people('{"q":"c25c-","limit":100}')$$);
 perform pg_temp.ok('people_list',jsonb_array_length(r->'data')=5 and not exists(select 1 from jsonb_array_elements(r->'data')j where j->>'principal_id'=s::text),r);
 perform pg_temp.ok('people_counts',exists(select 1 from jsonb_array_elements(r->'data')j where j->>'principal_id'=o::text and(j->>'owned_count')::int=2 and(j->>'project_count')::int=2)
  and exists(select 1 from jsonb_array_elements(r->'data')j where j->>'principal_id'=a::text and(j->>'is_admin')::boolean and(j->>'project_count')::int=0),r);
 r:=pg_temp.as_user(a,$$select public.eps_admin_list_people('{"q":"c25c-","kind":"guest"}')$$);
 perform pg_temp.ok('people_guests',jsonb_array_length(r->'data')=1 and r#>>'{data,0,principal_id}'=g::text and r#>>'{data,0,guest_ends_at}'is not null,r);
 r:=pg_temp.as_user(a,format($$select public.eps_admin_get_person(%L)$$,g));
 perform pg_temp.ok('person_detail',r#>>'{access,0,id}'=p1::text and r#>>'{access,0,invited_by,name}'='Ada Admin'and jsonb_array_length(r->'activity')=1,r);
 e:=pg_temp.err(a,format($$select public.eps_admin_get_person(%L)$$,s));
 perform pg_temp.ok('banned_hidden',e='RESOURCE_NOT_FOUND',to_jsonb(e));
 r:=pg_temp.as_user(a,$$select public.eps_admin_list_guests('{}')$$);
 perform pg_temp.ok('guest_audit',exists(select 1 from jsonb_array_elements(r->'data')j where j->>'principal_id'=g::text and j->>'last_opened_at'is not null
  and jsonb_array_length(j->'access')=1),r);

 -- 6. Moving projects and removing a person.
 e:=pg_temp.err(a,format($$select public.eps_admin_transfer_projects(%L,jsonb_build_object('to_principal_id',%L),'c25c-test-key-move-guest')$$,o,g));
 perform pg_temp.ok('transfer_to_team_only',e='OWNER_TARGET_INVALID',to_jsonb(e));
 e:=pg_temp.err(a,format($$select public.eps_admin_remove_person(%L,'{}','c25c-test-key-remove-early')$$,o));
 perform pg_temp.ok('remove_needs_target',e='TRANSFER_TARGET_REQUIRED',to_jsonb(e));
 e:=pg_temp.err(a,format($$select public.eps_admin_remove_person(%L,'{}','c25c-test-key-remove-self')$$,a));
 perform pg_temp.ok('remove_admin_forbidden',e='ADMIN_TARGET_FORBIDDEN',to_jsonb(e));
 r:=pg_temp.as_user(a,format($$select public.eps_admin_remove_person(%L,jsonb_build_object('transfer_to',%L),'c25c-test-key-remove-olive')$$,o,x));
 perform pg_temp.ok('remove_person',(r->>'moved')::int=2 and(r->>'ended_projects')::int=2,r);
 perform pg_temp.ok('remove_moved',(select count(*)from eps.project_owners where principal_id=x)=2
  and exists(select 1 from public.project_memberships where project_id=p1 and principal_id=x and role='manager'and active));
 perform pg_temp.ok('remove_ended',not exists(select 1 from public.project_memberships where principal_id=o and active));
 perform pg_temp.ok('remove_bell',exists(select 1 from eps.user_notifications where principal_id=x and kind='ownership_transferred'));
 r:=pg_temp.as_user(a,format($$select public.eps_admin_transfer_projects(%L,jsonb_build_object('to_principal_id',%L),'c25c-test-key-move-back')$$,x,c));
 perform pg_temp.ok('transfer_projects',(r->>'moved')::int=2 and(select count(*)from eps.project_owners where principal_id=c)=2,r);

 -- 7. Grants.
 perform pg_temp.ok('closed',not has_function_privilege('authenticated','public.eps_mailer_claim(integer)','EXECUTE')
  and not has_function_privilege('authenticated','eps.people_directory()','EXECUTE')and not has_table_privilege('authenticated','eps.access_activity','SELECT')
  and not has_function_privilege('eps_mailer','public.eps_admin_list_people(jsonb)','EXECUTE'));
end$t$;

select jsonb_build_object('suite','c25c','passed',count(*),'checks',jsonb_object_agg(key,true)) from c25_result;
rollback;
