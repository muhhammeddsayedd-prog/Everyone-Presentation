-- c25a private projects. A new project is the creator's only; colleagues with an account are added at once (bell + email),
-- a colleague without an account is added at their first confirmed sign-in; guests need an end and are viewer/editor;
-- only managers manage; the owner is locked and transferable; admins see and manage every project and stay hidden;
-- older contracts keep their answer shapes. Synthetic users only.
-- Runs as postgres on the disposable replica after c25a; one transaction, rolled back; last line is one JSON result.
\set ON_ERROR_STOP on
begin;
select set_config('request.headers','{"x-eps-contract":"2026-12-cycle25"}',true);
set local search_path='';
create temp table c25_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'C25A_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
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

-- o: owner (team); c, d: colleagues; a: admin (a test admin address); g: guest; l: a colleague who signs up later.
set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email,email_confirmed_at,raw_user_meta_data) values
 ('c25a0000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c25-owner@everyone.film',now(),'{"full_name":"Olive Owner"}'),
 ('c25a0000-0000-4000-8000-0000000000a2','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c25-colleague@everyone.film',now(),'{"full_name":"Cleo Colleague"}'),
 ('c25a0000-0000-4000-8000-0000000000a3','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c25-other@everyone.film',now(),'{"full_name":"Dara Other"}'),
 ('c25a0000-0000-4000-8000-0000000000a4','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c25-admin@everyone.film',now(),'{"full_name":"Ada Admin"}'),
 ('c25a0000-0000-4000-8000-0000000000a5','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c25-guest@example.invalid',now(),'{"full_name":"Gus Guest"}');
select pg_temp.team(x) from unnest(array['c25a0000-0000-4000-8000-0000000000a1','c25a0000-0000-4000-8000-0000000000a2','c25a0000-0000-4000-8000-0000000000a3',
 'c25a0000-0000-4000-8000-0000000000a4']::uuid[])x;
insert into eps.org_admins(email,principal_id) values('c25-admin@everyone.film','c25a0000-0000-4000-8000-0000000000a4');
insert into eps.app_settings(singleton) values(true) on conflict do nothing;
set local session_replication_role=origin;

do $t$declare o uuid:='c25a0000-0000-4000-8000-0000000000a1';c uuid:='c25a0000-0000-4000-8000-0000000000a2';dd uuid:='c25a0000-0000-4000-8000-0000000000a3';
 a uuid:='c25a0000-0000-4000-8000-0000000000a4';g uuid:='c25a0000-0000-4000-8000-0000000000a5';l uuid:='c25a0000-0000-4000-8000-0000000000a6';
 p uuid;r jsonb;e text;members jsonb;owner_version bigint;row jsonb;
begin
 perform pg_temp.ok('admin_flag',(select eps.is_admin(a))and not(select eps.is_admin(o)));
 perform pg_temp.ok('auto_access_pinned',(select not org_domain_auto_project_access from eps.app_settings where singleton));
 begin update eps.app_settings set org_domain_auto_project_access=true where singleton;perform pg_temp.ok('auto_access_constraint',false);
 exception when check_violation then perform pg_temp.ok('auto_access_constraint',true);end;

 -- 1. The owner creates a project: only they (and the hidden admin) can open it.
 r:=pg_temp.as_user(o,$$select public.eps_create_project('{"name":"C25 Private","presentation_type":"casting"}','c25-key-create-project-01')$$);
 p:=(r->>'id')::uuid;
 perform pg_temp.ok('owner_recorded',(select principal_id from eps.project_owners where project_id=p)=o);
 perform pg_temp.ok('creator_manager',exists(select 1 from public.project_memberships where project_id=p and principal_id=o and role='manager'and source='creator'and active));
 perform pg_temp.ok('admin_hidden_row',exists(select 1 from public.project_memberships where project_id=p and principal_id=a and source='admin'and role='manager'and active));
 perform pg_temp.ok('no_colleague_row',not exists(select 1 from public.project_memberships where project_id=p and principal_id in(c,dd)));
 e:=pg_temp.err(c,format($$select public.eps_get_project(%L)$$,p));
 perform pg_temp.ok('colleague_cannot_open',e<>'none',to_jsonb(e));
 r:=pg_temp.as_user(c,$$select public.eps_list_project_folders('{"scope":"all"}')$$);
 perform pg_temp.ok('colleague_list_empty',not exists(select 1 from jsonb_array_elements(r->'data')x where x->>'id'=p::text),r);
 r:=pg_temp.as_user(a,format($$select public.eps_get_project(%L)$$,p));
 perform pg_temp.ok('admin_opens',r->>'id'=p::text,r);
 members:=pg_temp.as_user(o,format($$select public.eps_list_project_members(%L)$$,p));
 perform pg_temp.ok('admin_not_listed',not exists(select 1 from jsonb_array_elements(members->'members')x where x->>'principal_id'=a::text)
  and jsonb_array_length(members->'members')=1 and members#>>'{owner,principal_id}'=o::text,members);
 owner_version:=(members#>>'{owner,row_version}')::bigint;

 -- 2. Colleagues: a non-member cannot invite; the owner adds a colleague at once (bell + email, no link).
 e:=pg_temp.err(c,format($$select public.eps_invite_to_project(%L,jsonb_build_object('email','c25-other@everyone.film','role','editor','token_digest',%L),'c25-key-invite-nonmember')$$,p,pg_temp.d('t0')));
 perform pg_temp.ok('nonmember_invite_404',e='RESOURCE_NOT_FOUND',to_jsonb(e));
 r:=pg_temp.as_user(o,format($$select public.eps_invite_to_project(%L,jsonb_build_object('email','C25-Colleague@everyone.film','role','editor',
  'access_expires_at','2030-01-01T00:00:00Z','token_digest',%L),'c25-key-invite-colleague-1')$$,p,pg_temp.d('t1')));
 perform pg_temp.ok('colleague_added',r->>'delivery'='added'and r->>'status'='accepted'and r#>>'{member,principal_id}'=c::text and r#>>'{member,role}'='editor',r);
 perform pg_temp.ok('colleague_never_ends',(select expires_at is null from public.project_memberships where project_id=p and principal_id=c));
 perform pg_temp.ok('colleague_bell',exists(select 1 from eps.user_notifications where principal_id=c and kind='access_added'and project_id=p));
 perform pg_temp.ok('colleague_email',exists(select 1 from eps.email_outbox where to_email='c25-colleague@everyone.film'and kind='access_added'
  and payload->>'project_name'='C25 Private'and payload->>'actor_name'='Olive Owner'));
 r:=pg_temp.as_user(c,format($$select public.eps_get_project(%L)$$,p));
 perform pg_temp.ok('colleague_opens',r->>'id'=p::text,r);
 e:=pg_temp.err(o,format($$select public.eps_invite_to_project(%L,jsonb_build_object('email','c25-colleague@everyone.film','role','viewer','token_digest',%L),'c25-key-invite-colleague-2')$$,p,pg_temp.d('t2')));
 perform pg_temp.ok('already_member',e='ALREADY_MEMBER',to_jsonb(e));

 -- 3. Editors do not manage (the m47 "any internal writer" route is gone).
 e:=pg_temp.err(c,format($$select public.eps_invite_to_project(%L,jsonb_build_object('email','c25-other@everyone.film','role','viewer','token_digest',%L),'c25-key-invite-by-editor')$$,p,pg_temp.d('t3')));
 perform pg_temp.ok('editor_cannot_invite',e='PROJECT_MANAGER_REQUIRED',to_jsonb(e));

 -- 4. Guests: an end is required, manager is not offered; otherwise a link.
 e:=pg_temp.err(o,format($$select public.eps_invite_to_project(%L,jsonb_build_object('email','c25-guest@example.invalid','role','editor','token_digest',%L),'c25-key-guest-no-end-01')$$,p,pg_temp.d('t4')));
 perform pg_temp.ok('guest_end_required',e='GUEST_END_REQUIRED',to_jsonb(e));
 e:=pg_temp.err(o,format($$select public.eps_invite_to_project(%L,jsonb_build_object('email','c25-guest@example.invalid','role','manager','access_expires_at',%L,'token_digest',%L),'c25-key-guest-manager-1')$$,
  p,(now()+interval'30 days')::text,pg_temp.d('t5')));
 perform pg_temp.ok('guest_role_limit',e='GUEST_ROLE_LIMIT',to_jsonb(e));
 r:=pg_temp.as_user(o,format($$select public.eps_invite_to_project(%L,jsonb_build_object('email','c25-guest@example.invalid','role','editor','access_expires_at',%L,'token_digest',%L),'c25-key-guest-link-0001')$$,
  p,(now()+interval'30 days')::text,pg_temp.d('tok-guest')));
 perform pg_temp.ok('guest_link',r->>'delivery'='link'and r->>'status'='pending'and r->>'label'='guest'and r->'member'='null'::jsonb,r);
 r:=pg_temp.as_user(g,format($$select public.eps_accept_invitation(%L,'c25-key-guest-accept-01')$$,pg_temp.d('tok-guest')));
 perform pg_temp.ok('guest_accepted',r->>'kind'='external'and exists(select 1 from public.project_memberships where project_id=p and principal_id=g and active and expires_at is not null),r);
 members:=pg_temp.as_user(o,format($$select public.eps_list_project_members(%L)$$,p));
 select x into row from jsonb_array_elements(members->'members')x where x->>'principal_id'=g::text;
 e:=pg_temp.err(o,format($$select public.eps_update_project_member(%L,%L,jsonb_build_object('row_version',%s,'expires_at',null),'c25-key-guest-never-0001')$$,p,g,row->>'row_version'));
 perform pg_temp.ok('guest_cannot_be_never',e='GUEST_END_REQUIRED',to_jsonb(e));
 e:=pg_temp.err(o,format($$select public.eps_update_project_member(%L,%L,jsonb_build_object('row_version',%s,'role','manager'),'c25-key-guest-promote-01')$$,p,g,row->>'row_version'));
 perform pg_temp.ok('guest_cannot_manage',e='GUEST_ROLE_LIMIT',to_jsonb(e));
 perform pg_temp.ok('guest_expiry_editable',(row->>'can_change_expiry')::boolean,row);
 select x into row from jsonb_array_elements(members->'members')x where x->>'principal_id'=c::text;
 perform pg_temp.ok('team_expiry_locked',not(row->>'can_change_expiry')::boolean and(row->>'can_transfer')::boolean,row);

 -- 5. A colleague without an account: pending, then accepted at their first confirmed sign-in.
 r:=pg_temp.as_user(o,format($$select public.eps_invite_to_project(%L,jsonb_build_object('email','c25-late@everyone.film','role','viewer','token_digest',%L),'c25-key-invite-late-0001')$$,p,pg_temp.d('tok-late')));
 perform pg_temp.ok('late_pending',r->>'delivery'='link'and r->>'status'='pending'and r->>'label'='team'and r->'access_expires_at'='null'::jsonb,r);
 insert into auth.users(id,instance_id,aud,role,email,email_confirmed_at,raw_user_meta_data)
  values(l,'00000000-0000-0000-0000-000000000000','authenticated','authenticated','c25-late@everyone.film',null,'{"full_name":"Lee Late"}');
 perform pg_temp.ok('late_waits_for_confirm',not exists(select 1 from public.project_memberships where project_id=p and principal_id=l));
 update auth.users set email_confirmed_at=now() where id=l;
 perform pg_temp.ok('late_enrolled',exists(select 1 from eps.org_members where principal_id=l and active));
 perform pg_temp.ok('late_joined',exists(select 1 from public.project_memberships where project_id=p and principal_id=l and active and role='viewer'and source='invitation'));
 perform pg_temp.ok('late_invitation_used',(select status from eps.project_invitations where token_digest=pg_temp.d('tok-late'))='accepted');
 perform pg_temp.ok('late_bell',exists(select 1 from eps.user_notifications where principal_id=l and kind='access_added'and project_id=p));

 -- 6. The owner is locked; admins manage; removal notifies.
 e:=pg_temp.err(a,format($$select public.eps_revoke_project_member(%L,%L,'{"row_version":1}','c25-key-admin-revoke-own')$$,p,o));
 perform pg_temp.ok('owner_locked',e='OWNER_LOCKED',to_jsonb(e));
 select x into row from jsonb_array_elements(pg_temp.as_user(a,format($$select public.eps_list_project_members(%L)$$,p))->'members')x where x->>'principal_id'=dd::text;
 perform pg_temp.ok('admin_manages',(pg_temp.as_user(a,format($$select public.eps_list_project_members(%L)$$,p))->>'can_manage')::boolean);
 r:=pg_temp.as_user(o,format($$select public.eps_invite_to_project(%L,jsonb_build_object('email','c25-other@everyone.film','role','editor','token_digest',%L),'c25-key-invite-other-001')$$,p,pg_temp.d('t6')));
 select x into row from jsonb_array_elements(pg_temp.as_user(a,format($$select public.eps_list_project_members(%L)$$,p))->'members')x where x->>'principal_id'=dd::text;
 r:=pg_temp.as_user(a,format($$select public.eps_revoke_project_member(%L,%L,jsonb_build_object('row_version',%s),'c25-key-admin-revoke-other')$$,p,dd,row->>'row_version'));
 perform pg_temp.ok('removed',not exists(select 1 from public.project_memberships where project_id=p and principal_id=dd and active));
 perform pg_temp.ok('removed_bell',exists(select 1 from eps.user_notifications where principal_id=dd and kind='access_removed'and project_id=p and actor_id=a));

 -- 7. Transfer ownership: only to an active team member; the old owner stays a manager.
 e:=pg_temp.err(c,format($$select public.eps_transfer_project_ownership(%L,jsonb_build_object('principal_id',%L,'row_version',%s),'c25-key-transfer-by-editor')$$,p,c,owner_version));
 perform pg_temp.ok('transfer_owner_only',e='OWNER_REQUIRED',to_jsonb(e));
 e:=pg_temp.err(o,format($$select public.eps_transfer_project_ownership(%L,jsonb_build_object('principal_id',%L,'row_version',%s),'c25-key-transfer-to-guest')$$,p,g,owner_version));
 perform pg_temp.ok('transfer_not_guest',e='OWNER_TARGET_INVALID',to_jsonb(e));
 e:=pg_temp.err(o,format($$select public.eps_transfer_project_ownership(%L,jsonb_build_object('principal_id',%L,'row_version',%s),'c25-key-transfer-stale-01')$$,p,l,owner_version+5));
 perform pg_temp.ok('transfer_stale',e='STALE_RESOURCE_VERSION',to_jsonb(e));
 r:=pg_temp.as_user(o,format($$select public.eps_transfer_project_ownership(%L,jsonb_build_object('principal_id',%L,'row_version',%s),'c25-key-transfer-to-late')$$,p,l,owner_version));
 perform pg_temp.ok('transferred',r#>>'{owner,principal_id}'=l::text and(select principal_id from eps.project_owners where project_id=p)=l
  and exists(select 1 from public.project_memberships where project_id=p and principal_id=l and role='manager')
  and exists(select 1 from public.project_memberships where project_id=p and principal_id=o and role='manager'and active),r);
 perform pg_temp.ok('transfer_bell',exists(select 1 from eps.user_notifications where principal_id=l and kind='ownership_transferred'));

 -- 8. An admin added by name and then removed keeps their hidden access.
 r:=pg_temp.as_user(l,format($$select public.eps_invite_to_project(%L,jsonb_build_object('email','c25-admin@everyone.film','role','viewer','token_digest',%L),'c25-key-invite-admin-001')$$,p,pg_temp.d('t7')));
 perform pg_temp.ok('admin_listed_when_invited',r#>>'{member,role}'='manager'and r->>'delivery'='added',r);
 select x into row from jsonb_array_elements(pg_temp.as_user(l,format($$select public.eps_list_project_members(%L)$$,p))->'members')x where x->>'principal_id'=a::text;
 r:=pg_temp.as_user(l,format($$select public.eps_revoke_project_member(%L,%L,jsonb_build_object('row_version',%s),'c25-key-revoke-admin-001')$$,p,a,row->>'row_version'));
 perform pg_temp.ok('admin_kept',exists(select 1 from public.project_memberships where project_id=p and principal_id=a and active and source='admin'));

 -- 9. Older contracts keep their answer shape; access profile.
 perform set_config('request.headers','{"x-eps-contract":"2026-12-cycle19-s8"}',true);
 r:=pg_temp.as_user(l,format($$select public.eps_invite_to_project(%L,jsonb_build_object('email','c25-other@everyone.film','role','viewer','token_digest',%L),'c25-key-old-contract-001')$$,p,pg_temp.d('t8')));
 perform pg_temp.ok('old_contract_shape',not r?'delivery'and not r?'member',r);
 members:=pg_temp.as_user(l,format($$select public.eps_list_project_members(%L)$$,p));
 perform pg_temp.ok('old_contract_members',not members?'owner'and not(members#>'{members,0}')?'is_owner',members);
 perform set_config('request.headers','{"x-eps-contract":"2026-12-cycle25"}',true);
 r:=pg_temp.as_user(a,$$select public.eps_get_my_access()$$);
 perform pg_temp.ok('my_access_admin',(r->>'is_admin')::boolean and r->>'kind'='internal',r);
 r:=pg_temp.as_user(g,$$select public.eps_get_my_access()$$);
 perform pg_temp.ok('my_access_guest',not(r->>'is_admin')::boolean and r->>'kind'='external',r);

 -- 10. A new project joins every admin; the library home project never does.
 r:=pg_temp.as_user(c,$$select public.eps_create_project('{"name":"C25 Second","presentation_type":"casting"}','c25-key-create-project-02')$$);
 perform pg_temp.ok('second_admin_row',exists(select 1 from public.project_memberships where project_id=(r->>'id')::uuid and principal_id=a and source='admin'));
 perform pg_temp.ok('second_private',not exists(select 1 from public.project_memberships where project_id=(r->>'id')::uuid and principal_id in(o,l,dd,g)));
 perform pg_temp.ok('library_home_no_admin',eps.library_home_project()is null or not exists(select 1 from public.project_memberships
  where project_id=eps.library_home_project()and source='admin'));

 -- 11. Grants.
 perform pg_temp.ok('notify_not_public',not has_function_privilege('authenticated','eps.notify(uuid,text,uuid,uuid,jsonb,text)','EXECUTE'));
 perform pg_temp.ok('tables_closed',not has_table_privilege('authenticated','eps.user_notifications','SELECT')and not has_table_privilege('authenticated','eps.email_outbox','SELECT')
  and not has_table_privilege('authenticated','eps.org_admins','SELECT'));
end$t$;

select jsonb_build_object('suite','c25a','passed',count(*),'checks',jsonb_object_agg(key,true)) from c25_result;
rollback;
