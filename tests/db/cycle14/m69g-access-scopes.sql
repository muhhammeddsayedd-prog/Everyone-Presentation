-- m69g invite scopes. Folder invite -> accept -> access flows down to every project in the folder (and follows projects
-- filed in or out), folder rows are changed only on the folder, the cycle-14 member DTO (older contracts unchanged);
-- presentation invite (viewer only, client-facing only) -> accept -> no capability, shared list, review session, revoke ends
-- it at once; single use, email match, project accept does not take a scope token. Synthetic users only.
-- Runs as supabase_admin/postgres on the disposable replica after m69g; one transaction, rolled back; last line is one JSON result.
\set ON_ERROR_STOP on
begin;
select set_config('request.headers','{"x-eps-contract":"2026-12-cycle14"}',true);
set local search_path='';
create temp table m69_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'M69G_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into m69_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_user uuid,p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub',p_user::text,true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);
 return r;
end$$;
create function pg_temp.err(p_user uuid,p_sql text) returns text language plpgsql as $$begin perform pg_temp.as_user(p_user,p_sql);return 'none';
 exception when others then execute 'reset role';return sqlerrm;end$$;
create function pg_temp.d(p_text text) returns text language sql as $$select encode(sha256(convert_to(p_text,'UTF8')),'hex')$$;

-- mgr: internal staff (folders are team-wide); ext: folder invitee; gp: presentation-only guest; other: a wrong address.
set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email,email_confirmed_at,raw_user_meta_data) values
 ('c69a0000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m69-mgr@everyone.film',now(),'{"full_name":"Mona Manager"}'),
 ('c69a0000-0000-4000-8000-0000000000a2','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m69-ext@example.invalid',now(),'{"full_name":"Ezra External"}'),
 ('c69a0000-0000-4000-8000-0000000000a3','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m69-gp@example.invalid',now(),'{"full_name":"Gail Presentation"}'),
 ('c69a0000-0000-4000-8000-0000000000a4','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m69-other@example.invalid',now(),'{}');
insert into eps.org_members(principal_id,domain,capabilities_granted) values('c69a0000-0000-4000-8000-0000000000a1','everyone.film','{}');
insert into public.app_capability_grants(principal_id,capability) select 'c69a0000-0000-4000-8000-0000000000a1',c from unnest(array['projects.read','projects.write',
 'workspaces.read','workspaces.write','cast.read','cast.upload','cast.write','cast.review','presentations.generate','review_links.manage','operations.retry','settings.manage'])c;
insert into public.projects(id,name) values('c69b0000-0000-4000-8000-0000000000b1','M69 Project One'),('c69b0000-0000-4000-8000-0000000000b2','M69 Project Two'),
 ('c69b0000-0000-4000-8000-0000000000b3','M69 Project Elsewhere');
insert into eps.workspaces(id,project_id) values('c69c0000-0000-4000-8000-0000000000c1','c69b0000-0000-4000-8000-0000000000b1');
insert into public.project_memberships(project_id,principal_id,can_write,active,source,role)
 select p,'c69a0000-0000-4000-8000-0000000000a1',true,true,'domain','manager' from unnest(array['c69b0000-0000-4000-8000-0000000000b1','c69b0000-0000-4000-8000-0000000000b2',
  'c69b0000-0000-4000-8000-0000000000b3']::uuid[])p;
insert into eps.project_groups(id,name) values('c69d0000-0000-4000-8000-0000000000d1','M69 Client Folder');
insert into eps.project_folders(project_id,group_id) values('c69b0000-0000-4000-8000-0000000000b1','c69d0000-0000-4000-8000-0000000000d1'),
 ('c69b0000-0000-4000-8000-0000000000b2','c69d0000-0000-4000-8000-0000000000d1'),('c69b0000-0000-4000-8000-0000000000b3',null);
insert into eps.presentation_series(id,workspace_id,output_type,audience_preset_id,audience_snapshot,scope_fingerprint,title,template_key,template_version,template_content_sha256,font_key)
 values('c69e0000-0000-4000-8000-0000000000e1','c69c0000-0000-4000-8000-0000000000c1','selection','c69f0000-0000-4000-8000-0000000000f1','{"scope":"external"}',repeat('a',64),'M69 Client Selection','t','1.4.6',repeat('b',64),'f'),
  ('c69e0000-0000-4000-8000-0000000000e2','c69c0000-0000-4000-8000-0000000000c1','selection','c69f0000-0000-4000-8000-0000000000f1','{"scope":"internal"}',repeat('c',64),'M69 Internal Notes','t','1.4.6',repeat('b',64),'f');
insert into eps.app_settings(singleton) values(true) on conflict do nothing;
set local session_replication_role=origin;

do $t$declare mgr uuid:='c69a0000-0000-4000-8000-0000000000a1';ext uuid:='c69a0000-0000-4000-8000-0000000000a2';gp uuid:='c69a0000-0000-4000-8000-0000000000a3';
 other uuid:='c69a0000-0000-4000-8000-0000000000a4';p1 uuid:='c69b0000-0000-4000-8000-0000000000b1';p2 uuid:='c69b0000-0000-4000-8000-0000000000b2';
 p3 uuid:='c69b0000-0000-4000-8000-0000000000b3';g uuid:='c69d0000-0000-4000-8000-0000000000d1';s_ext uuid:='c69e0000-0000-4000-8000-0000000000e1';
 s_int uuid:='c69e0000-0000-4000-8000-0000000000e2';r jsonb;inv jsonb;acc jsonb;e text;row jsonb;grant_id uuid;link uuid;
begin
 -- Folder invite: internal staff manage folders; validation; the accept-page preview names the folder.
 inv:=pg_temp.as_user(mgr,format($$select public.eps_invite_to_scope('folder',%L,jsonb_build_object('email',' M69-Ext@Example.invalid ','role','editor',
   'access_expires_at',null,'token_digest',%L),'m69-key-folder-invite-01')$$,g,pg_temp.d('tok-folder-ext')));
 perform pg_temp.ok('folder_invite_created',inv->>'email'='m69-ext@example.invalid'and inv#>>'{scope,type}'='folder'and inv#>>'{scope,name}'='M69 Client Folder'
  and inv->>'label'='guest'and inv->>'status'='pending',inv);
 e:=pg_temp.err(mgr,format($$select public.eps_invite_to_scope('workspace',%L,'{"email":"a@b.invalid","role":"viewer","token_digest":"%s"}','m69-key-bad-scope-001')$$,p1,pg_temp.d('x1')));
 perform pg_temp.ok('workspace_scope_refused',e='INVALID_REQUEST',to_jsonb(e));
 r:=pg_temp.as_user(other,format($$select public.eps_get_scope_invitation(%L)$$,pg_temp.d('tok-folder-ext')));
 perform pg_temp.ok('folder_preview',r#>>'{scope,name}'='M69 Client Folder'and (r->>'email_matches')::boolean=false and r->>'inviter_name'='Mona Manager',r);

 -- Wrong address, then the invitee accepts once.
 e:=pg_temp.err(other,format($$select public.eps_accept_scope_invitation(%L,'m69-key-accept-other-01')$$,pg_temp.d('tok-folder-ext')));
 perform pg_temp.ok('accept_email_mismatch',e='INVITATION_EMAIL_MISMATCH',to_jsonb(e));
 acc:=pg_temp.as_user(ext,format($$select public.eps_accept_scope_invitation(%L,'m69-key-accept-ext-0001')$$,pg_temp.d('tok-folder-ext')));
 perform pg_temp.ok('folder_accepted',acc#>>'{scope,type}'='folder'and acc->>'role'='editor'and acc->>'kind'='external',acc);
 e:=pg_temp.err(ext,format($$select public.eps_accept_scope_invitation(%L,'m69-key-accept-ext-0002')$$,pg_temp.d('tok-folder-ext')));
 perform pg_temp.ok('accept_single_use',e='INVITATION_USED',to_jsonb(e));
 -- The project accept does not take a scope token: it answers "not found", which the web layer turns into a scope accept.
 e:=pg_temp.err(ext,format($$select public.eps_accept_invitation(%L,'m69-key-accept-ext-0003')$$,pg_temp.d('tok-folder-ext')));
 perform pg_temp.ok('project_accept_not_scope',e='INVITATION_NOT_FOUND',to_jsonb(e));

 -- Flow-down: both projects in the folder, not the one elsewhere; the external builder capability set.
 perform pg_temp.ok('folder_members_created',(select count(*)=2 from public.project_memberships where principal_id=ext and active and source='folder'and role='editor'and project_id in(p1,p2)));
 perform pg_temp.ok('not_outside_folder',not exists(select 1 from public.project_memberships where principal_id=ext and project_id=p3));
 perform pg_temp.ok('folder_guest_capabilities',(select count(*)>0 from public.app_capability_grants where principal_id=ext and active and capability='projects.read'));

 -- The member DTO: cycle 14 sees the folder; older clients keep the old shape; folder rows cannot be changed here.
 r:=pg_temp.as_user(mgr,format($$select public.eps_list_project_members(%L)$$,p1));
 row:=(select m from jsonb_array_elements(r->'members')m where m->>'principal_id'=ext::text);
 perform pg_temp.ok('dto_folder_source',row->>'source'='folder'and row#>>'{via_folder,name}'='M69 Client Folder'and (row->>'can_revoke')::boolean=false
  and (row->>'can_change_role')::boolean=false,row);
 perform set_config('request.headers','{"x-eps-contract":"2026-12-cycle13"}',true);
 r:=pg_temp.as_user(mgr,format($$select public.eps_list_project_members(%L)$$,p1));
 row:=(select m from jsonb_array_elements(r->'members')m where m->>'principal_id'=ext::text);
 perform pg_temp.ok('dto_old_contract',row->>'source'='invitation'and not row?'via_folder',row);
 perform set_config('request.headers','{"x-eps-contract":"2026-12-cycle14"}',true);
 e:=pg_temp.err(mgr,format($$select public.eps_revoke_project_member(%L,%L,jsonb_build_object('row_version',%s),'m69-key-revoke-member-1')$$,p1,ext,
   (select row_version from public.project_memberships where project_id=p1 and principal_id=ext)));
 perform pg_temp.ok('folder_row_guarded',e='FOLDER_ACCESS_MANAGED',to_jsonb(e));
 perform pg_temp.ok('folder_row_still_active',(select active from public.project_memberships where project_id=p1 and principal_id=ext));

 -- Filing a project into the folder adds access; filing it out removes it.
 update eps.project_folders set group_id=g where project_id=p3;
 perform pg_temp.ok('filed_in',(select active and source='folder'from public.project_memberships where project_id=p3 and principal_id=ext));
 update eps.project_folders set group_id=null where project_id=p3;
 perform pg_temp.ok('filed_out',not coalesce((select active from public.project_memberships where project_id=p3 and principal_id=ext),false));

 -- Folder access list, then revoking the grant ends every folder-sourced membership at once.
 r:=pg_temp.as_user(mgr,format($$select public.eps_list_scope_access('folder',%L)$$,g));
 grant_id:=(r#>>'{people,0,grant_id}')::uuid;
 perform pg_temp.ok('folder_access_listed',jsonb_array_length(r->'people')=1 and r#>>'{people,0,principal_id}'=ext::text and (r->>'can_manage')::boolean,r);
 e:=pg_temp.err(ext,format($$select public.eps_revoke_access_grant(%L,'{"row_version":1}','m69-key-self-revoke-01')$$,grant_id));
 perform pg_temp.ok('no_self_revoke',e='MEMBER_SELF_CHANGE',to_jsonb(e));
 e:=pg_temp.err(mgr,format($$select public.eps_revoke_access_grant(%L,'{"row_version":99}','m69-key-stale-revoke-1')$$,grant_id));
 perform pg_temp.ok('revoke_stale_version',e='VERSION_CONFLICT',to_jsonb(e));
 r:=pg_temp.as_user(mgr,format($$select public.eps_revoke_access_grant(%L,'{"row_version":1}','m69-key-revoke-folder-1')$$,grant_id));
 perform pg_temp.ok('folder_revoked',jsonb_array_length(r->'people')=0,r);
 perform pg_temp.ok('folder_members_ended',not exists(select 1 from public.project_memberships where principal_id=ext and active and project_id in(p1,p2,p3)));

 -- Presentation invite: viewer only, client-facing only.
 e:=pg_temp.err(mgr,format($$select public.eps_invite_to_scope('presentation',%L,jsonb_build_object('email','m69-gp@example.invalid','role','editor','access_expires_at',null,'token_digest',%L),'m69-key-pres-editor-01')$$,s_ext,pg_temp.d('x2')));
 perform pg_temp.ok('presentation_viewer_only',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(mgr,format($$select public.eps_invite_to_scope('presentation',%L,jsonb_build_object('email','m69-gp@example.invalid','role','viewer','access_expires_at',null,'token_digest',%L),'m69-key-pres-internal-1')$$,s_int,pg_temp.d('x3')));
 perform pg_temp.ok('internal_not_shareable',e='PRESENTATION_NOT_SHAREABLE',to_jsonb(e));
 r:=pg_temp.as_user(mgr,format($$select public.eps_list_invite_scopes(%L)$$,p1));
 perform pg_temp.ok('invite_scopes',r#>>'{folder,id}'=g::text and r#>>'{workspace,id}'=p1::text and jsonb_array_length(r->'presentations')=1
  and r#>>'{presentations,0,id}'=s_ext::text,r);
 inv:=pg_temp.as_user(mgr,format($$select public.eps_invite_to_scope('presentation',%L,jsonb_build_object('email','m69-gp@example.invalid','role','viewer','access_expires_at',null,'token_digest',%L),'m69-key-pres-invite-001')$$,s_ext,pg_temp.d('tok-pres-gp')));
 r:=pg_temp.as_user(gp,format($$select public.eps_get_scope_invitation(%L)$$,pg_temp.d('tok-pres-gp')));
 perform pg_temp.ok('presentation_preview_names_only_it',r#>>'{scope,type}'='presentation'and r#>>'{scope,name}'='M69 Client Selection'
  and r::text not like '%M69 Project One%'and r::text not like '%M69 Client Folder%',r);
 acc:=pg_temp.as_user(gp,format($$select public.eps_accept_scope_invitation(%L,'m69-key-accept-gp-00001')$$,pg_temp.d('tok-pres-gp')));
 perform pg_temp.ok('presentation_accepted',acc#>>'{scope,type}'='presentation'and acc->>'role'='viewer',acc);

 -- A presentation-only guest holds no capability and no project membership; they see and open only that presentation.
 perform pg_temp.ok('no_capabilities',not exists(select 1 from public.app_capability_grants where principal_id=gp and active));
 perform pg_temp.ok('no_membership',not exists(select 1 from public.project_memberships where principal_id=gp));
 r:=pg_temp.as_user(gp,'select to_jsonb(public.eps_get_capabilities())');
 perform pg_temp.ok('capabilities_empty',jsonb_array_length(coalesce(r->'capabilities','[]'::jsonb))=0,r);
 e:=pg_temp.err(gp,format($$select public.eps_list_project_members(%L)$$,p1));
 perform pg_temp.ok('no_project_read',e<>'none',to_jsonb(e));
 e:=pg_temp.err(gp,format($$select public.eps_list_scope_access('presentation',%L)$$,s_ext));
 perform pg_temp.ok('no_access_list',e<>'none',to_jsonb(e));
 r:=pg_temp.as_user(gp,'select public.eps_list_my_shared_presentations()');
 perform pg_temp.ok('shared_listed',jsonb_array_length(r->'presentations')=1 and r#>>'{presentations,0,id}'=s_ext::text and r#>>'{presentations,0,inviter_name}'='Mona Manager',r);
 r:=pg_temp.as_user(gp,format($$select public.eps_open_shared_presentation(%L,%L)$$,s_ext,pg_temp.d('session-gp-1')));
 perform pg_temp.ok('session_opened',r->>'series_id'=s_ext::text,r);
 e:=pg_temp.err(gp,format($$select public.eps_open_shared_presentation(%L,%L)$$,s_int,pg_temp.d('session-gp-2')));
 perform pg_temp.ok('other_presentation_not_found',e='RESOURCE_NOT_FOUND',to_jsonb(e));
 perform pg_temp.ok('can_access_fn',(pg_temp.as_user(gp,format($$select to_jsonb(public.eps_can_access('presentation',%L))$$,s_ext)))::boolean
  and not (pg_temp.as_user(gp,format($$select to_jsonb(public.eps_can_access('workspace',%L))$$,p1)))::boolean);

 -- Revoking the presentation grant ends it at once: the private link is revoked and the presentation disappears.
 select a.id,a.review_link_id into grant_id,link from eps.access_grants a where a.resource_type='presentation'and a.principal_id=gp and a.active;
 r:=pg_temp.as_user(mgr,format($$select public.eps_revoke_access_grant(%L,'{"row_version":1}','m69-key-revoke-pres-01')$$,grant_id));
 perform pg_temp.ok('presentation_link_revoked',(select revoked_at is not null from eps.review_links where id=link));
 r:=pg_temp.as_user(gp,'select public.eps_list_my_shared_presentations()');
 perform pg_temp.ok('shared_gone',jsonb_array_length(r->'presentations')=0,r);
 e:=pg_temp.err(gp,format($$select public.eps_open_shared_presentation(%L,%L)$$,s_ext,pg_temp.d('session-gp-3')));
 perform pg_temp.ok('reopen_refused',e='RESOURCE_NOT_FOUND',to_jsonb(e));

 -- Withdrawing a pending invitation stops its link.
 inv:=pg_temp.as_user(mgr,format($$select public.eps_invite_to_scope('folder',%L,jsonb_build_object('email','m69-other@example.invalid','role','viewer','access_expires_at',null,'token_digest',%L),'m69-key-folder-invite-02')$$,g,pg_temp.d('tok-folder-other')));
 r:=pg_temp.as_user(mgr,format($$select public.eps_revoke_scope_invitation(%L,'{"row_version":1}','m69-key-withdraw-0001')$$,inv->>'id'));
 perform pg_temp.ok('invitation_withdrawn',r->>'status'='revoked',r);
 e:=pg_temp.err(other,format($$select public.eps_accept_scope_invitation(%L,'m69-key-accept-other-02')$$,pg_temp.d('tok-folder-other')));
 perform pg_temp.ok('withdrawn_link_refused',e='INVITATION_REVOKED',to_jsonb(e));

 -- No direct table access for signed-in callers.
 e:=pg_temp.err(mgr,'select to_jsonb(count(*)) from eps.access_grants');
 perform pg_temp.ok('no_direct_table_access',e<>'none',to_jsonb(e));
end$t$;

select jsonb_build_object('status','PASS','checks',(select count(*) from m69_result),'keys',(select jsonb_agg(key order by key) from m69_result));
rollback;
