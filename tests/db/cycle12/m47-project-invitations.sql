-- m47 project invitations and membership expiry. Backfill/trigger rules, expiry enforced by project_scope and every
-- patched membership reader, the fail-closed pg_proc/pg_policies scan, invite -> lookup -> accept (single use, email
-- match, external capability set), member list visibility, role/expiry changes (only the inviter or a manager changes
-- expiry; role keeps can_write in sync), stale versions, revoke/resend, the caller's own ended access, creators become
-- managers, the org_domain_auto_project_access setting, audit and no direct table access. Synthetic users only.
-- Runs as supabase_admin on the disposable replica after m47; one transaction, rolled back; last line is one JSON result.
\set ON_ERROR_STOP on
begin;
-- A cycle 12 client (m48 gives the cycle 12 response shapes only to clients declaring this contract).
select set_config('request.headers','{"x-eps-contract":"2026-12-cycle12"}',true);
set local search_path='';
create temp table m47_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'M47_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into m47_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_user uuid,p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub',p_user::text,true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);
 return r;
end$$;
create function pg_temp.as_anon(p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims','{"role":"anon"}',true);perform set_config('request.jwt.claim.sub','',true);
 execute 'set local role anon';execute p_sql into r;execute 'reset role';return r;
end$$;
create function pg_temp.err(p_user uuid,p_sql text) returns text language plpgsql as $$begin perform pg_temp.as_user(p_user,p_sql);return 'none';
 exception when others then execute 'reset role';return sqlerrm;end$$;
create function pg_temp.d(p_text text) returns text language sql as $$select encode(sha256(convert_to(p_text,'UTF8')),'hex')$$;

-- Synthetic people: mgr (domain member, team caps), ext (invited guest), other (wrong address), ed (an external editor),
-- m2 (an external manager who invites x), x (m2's invitee), dom (a domain member enrolled while auto access is off).
set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email,email_confirmed_at,raw_user_meta_data) values
 ('c46a0000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m47-mgr@everyone.film',now(),'{"full_name":"Mona Manager"}'),
 ('c46a0000-0000-4000-8000-0000000000a2','00000000-0000-0000-0000-000000000000','authenticated','authenticated','M47-Guest@Example.invalid',now(),'{"full_name":"Gina Guest"}'),
 ('c46a0000-0000-4000-8000-0000000000a3','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m47-other@example.invalid',now(),'{}'),
 ('c46a0000-0000-4000-8000-0000000000a4','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m47-editor@example.invalid',now(),'{"name":"Eddie"}'),
 ('c46a0000-0000-4000-8000-0000000000a5','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m47-m2@example.invalid',now(),'{"name":"Max Two"}'),
 ('c46a0000-0000-4000-8000-0000000000a6','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m47-x@example.invalid',now(),'{}'),
 ('c46a0000-0000-4000-8000-0000000000a7','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m47-dom@everyone.film',now(),'{}'),
 ('c46a0000-0000-4000-8000-0000000000a8','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m47-unconfirmed@example.invalid',null,'{}');
insert into eps.org_members(principal_id,domain,capabilities_granted) values('c46a0000-0000-4000-8000-0000000000a1','everyone.film','{}');
insert into public.app_capability_grants(principal_id,capability) select 'c46a0000-0000-4000-8000-0000000000a1',c from unnest(array['projects.read','projects.write',
 'workspaces.read','workspaces.write','cast.read','cast.upload','cast.write','cast.review','presentations.generate','review_links.manage','operations.retry','settings.manage'])c;
insert into public.projects(id,name) values('c46b0000-0000-4000-8000-0000000000b1','M47 Synthetic Project'),('c46b0000-0000-4000-8000-0000000000b2','M47 Other Project');
insert into eps.workspaces(id,project_id) values('c46c0000-0000-4000-8000-0000000000c1','c46b0000-0000-4000-8000-0000000000b1');
insert into public.project_memberships(project_id,principal_id,can_write,active,source,role) values
 ('c46b0000-0000-4000-8000-0000000000b1','c46a0000-0000-4000-8000-0000000000a1',true,true,'domain','editor'),
 ('c46b0000-0000-4000-8000-0000000000b2','c46a0000-0000-4000-8000-0000000000a1',true,true,'domain','editor');
insert into eps.app_settings(singleton) values(true) on conflict do nothing;
set local session_replication_role=origin;

do $t$declare mgr uuid:='c46a0000-0000-4000-8000-0000000000a1';ext uuid:='c46a0000-0000-4000-8000-0000000000a2';other uuid:='c46a0000-0000-4000-8000-0000000000a3';
 ed uuid:='c46a0000-0000-4000-8000-0000000000a4';m2 uuid:='c46a0000-0000-4000-8000-0000000000a5';x uuid:='c46a0000-0000-4000-8000-0000000000a6';
 dom uuid:='c46a0000-0000-4000-8000-0000000000a7';unconfirmed uuid:='c46a0000-0000-4000-8000-0000000000a8';
 p uuid:='c46b0000-0000-4000-8000-0000000000b1';p2 uuid:='c46b0000-0000-4000-8000-0000000000b2';ws uuid:='c46c0000-0000-4000-8000-0000000000c1';
 r jsonb;again jsonb;e text;inv jsonb;inv2 jsonb;n int;bad jsonb;
begin
 -- Backfill rule and the role/can_write trigger.
 perform pg_temp.ok('backfill_consistent',not exists(select 1 from public.project_memberships where role is null or can_write<>(role<>'viewer'))
  and not exists(select 1 from public.project_memberships m where m.source='domain'and not exists(select 1 from eps.org_members o where o.principal_id=m.principal_id)
   and m.principal_id not in(mgr)));
 insert into public.project_memberships(project_id,principal_id,can_write,active)values(p2,ed,false,true);
 perform pg_temp.ok('legacy_insert_viewer',(select role='viewer'and source='legacy'from public.project_memberships where project_id=p2 and principal_id=ed));
 update public.project_memberships set can_write=true where project_id=p2 and principal_id=ed;
 perform pg_temp.ok('legacy_can_write_editor',(select role='editor'from public.project_memberships where project_id=p2 and principal_id=ed));
 update public.project_memberships set role='manager' where project_id=p2 and principal_id=ed;
 update public.project_memberships set can_write=false where project_id=p2 and principal_id=ed;
 perform pg_temp.ok('manager_to_viewer_by_can_write',(select role='viewer'and not can_write from public.project_memberships where project_id=p2 and principal_id=ed));
 update public.project_memberships set role='editor' where project_id=p2 and principal_id=ed;
 perform pg_temp.ok('role_sets_can_write',(select can_write from public.project_memberships where project_id=p2 and principal_id=ed));
 delete from public.project_memberships where project_id=p2 and principal_id=ed;

 -- Invite (manager = internal staff with projects.write), Team/Guest label, validation.
 inv:=pg_temp.as_user(mgr,format($$select public.eps_invite_to_project(%L,jsonb_build_object('email',' M47-Guest@Example.invalid ','role','editor',
   'access_expires_at',(now()+interval'30 days')::text,'message','Welcome to the shoot.','token_digest',%L),'m47-key-invite-0001')$$,p,pg_temp.d('token-ext-1')));
 perform pg_temp.ok('invite_created',inv->>'email'='m47-guest@example.invalid'and inv->>'label'='guest'and inv->>'status'='pending'and inv->>'role'='editor'
  and inv#>>'{invited_by,name}'='Mona Manager'and (inv->>'invite_expires_at')::timestamptz>now()+interval'13 days',inv);
 again:=pg_temp.as_user(mgr,format($$select public.eps_invite_to_project(%L,jsonb_build_object('email',' M47-Guest@Example.invalid ','role','editor',
   'access_expires_at',%L,'message','Welcome to the shoot.','token_digest',%L),'m47-key-invite-0001')$$,p,inv->>'access_expires_at',pg_temp.d('token-ext-1')));
 perform pg_temp.ok('invite_idempotent',again->>'id'=inv->>'id',again);
 r:=pg_temp.as_user(mgr,format($$select public.eps_invite_to_project(%L,jsonb_build_object('email','m47-dom@everyone.film','role','viewer','access_expires_at',null,'token_digest',%L),'m47-key-invite-0002')$$,p,pg_temp.d('token-dom-1')));
 perform pg_temp.ok('team_label',r->>'label'='team'and r->'access_expires_at'='null'::jsonb,r);
 e:=pg_temp.err(mgr,format($$select public.eps_invite_to_project(%L,'{"email":"no-at-sign","role":"editor","token_digest":"%s"}','m47-key-invite-0003')$$,p,pg_temp.d('t3')));
 perform pg_temp.ok('invite_email_validated',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(mgr,format($$select public.eps_invite_to_project(%L,'{"email":"a@b.invalid","role":"owner","token_digest":"%s"}','m47-key-invite-0004')$$,p,pg_temp.d('t4')));
 perform pg_temp.ok('invite_role_validated',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(mgr,format($$select public.eps_invite_to_project(%L,jsonb_build_object('email','a@b.invalid','role','editor','access_expires_at',(now()-interval'1 day')::text,'token_digest',%L),'m47-key-invite-0005')$$,p,pg_temp.d('t5')));
 perform pg_temp.ok('invite_past_expiry_refused',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(other,format($$select public.eps_invite_to_project(%L,jsonb_build_object('email','a@b.invalid','role','editor','token_digest',%L),'m47-key-invite-0006')$$,p,pg_temp.d('t6')));
 perform pg_temp.ok('outsider_cannot_invite',e in('CAPABILITY_REQUIRED','RESOURCE_NOT_FOUND'),to_jsonb(e));
 e:=pg_temp.err(mgr,format($$select public.eps_invite_to_project(%L,jsonb_build_object('email','m47-mgr@everyone.film','role','editor','token_digest',%L),'m47-key-invite-0007')$$,p,pg_temp.d('t7')));
 perform pg_temp.ok('already_member_refused',e='ALREADY_MEMBER',to_jsonb(e));

 -- Lookup before sign-in (anon) and after; only the digest is stored.
 r:=pg_temp.as_anon(format($$select public.eps_get_invitation(%L)$$,pg_temp.d('token-ext-1')));
 perform pg_temp.ok('anon_lookup',r#>>'{project,name}'='M47 Synthetic Project'and r->>'inviter_name'='Mona Manager'and r->>'email_hint'='m***@example.invalid'
  and r->>'status'='pending'and r->>'message'='Welcome to the shoot.'and not (r->>'signed_in')::boolean and r->'email_matches'='null'::jsonb and not r?'email',r);
 r:=pg_temp.as_user(other,format($$select public.eps_get_invitation(%L)$$,pg_temp.d('token-ext-1')));
 perform pg_temp.ok('lookup_signals_mismatch',(r->>'email_matches')::boolean=false,r);
 e:=pg_temp.err(other,format($$select public.eps_get_invitation(%L)$$,pg_temp.d('wrong-token')));
 perform pg_temp.ok('lookup_unknown',e='INVITATION_NOT_FOUND',to_jsonb(e));
 perform pg_temp.ok('only_digest_stored',not exists(select 1 from eps.project_invitations where token_digest in('token-ext-1'))
  and exists(select 1 from eps.project_invitations where token_digest=pg_temp.d('token-ext-1')));

 -- Accept: email must match a confirmed address; single use; external set granted once.
 e:=pg_temp.err(other,format($$select public.eps_accept_invitation(%L,'m47-key-accept-0001')$$,pg_temp.d('token-ext-1')));
 perform pg_temp.ok('email_mismatch_refused',e='INVITATION_EMAIL_MISMATCH',to_jsonb(e));
 e:=pg_temp.err(unconfirmed,format($$select public.eps_accept_invitation(%L,'m47-key-accept-0002')$$,pg_temp.d('token-ext-1')));
 perform pg_temp.ok('unconfirmed_refused',e='INVITATION_EMAIL_MISMATCH',to_jsonb(e));
 r:=pg_temp.as_user(ext,format($$select public.eps_accept_invitation(%L,'m47-key-accept-0003')$$,pg_temp.d('token-ext-1')));
 perform pg_temp.ok('accepted',r->>'kind'='external'and r->>'role'='editor'and r->>'project_id'=p::text,r);
 perform pg_temp.ok('membership_from_invite',(select role='editor'and can_write and source='invitation'and invited_by=mgr and expires_at=(inv->>'access_expires_at')::timestamptz
  from public.project_memberships where project_id=p and principal_id=ext));
 perform pg_temp.ok('external_capability_set',(select array_agg(capability order by capability)from public.app_capability_grants where principal_id=ext and active)
  =array['cast.read','cast.upload','cast.write','presentations.generate','projects.read','review_links.manage','workspaces.read','workspaces.write']);
 perform pg_temp.ok('external_kind',eps.principal_kind(ext)='external'and eps.principal_kind(mgr)='internal'and eps.principal_kind(other)='external');
 again:=pg_temp.as_user(ext,format($$select public.eps_accept_invitation(%L,'m47-key-accept-0003')$$,pg_temp.d('token-ext-1')));
 perform pg_temp.ok('accept_replay_same_key',again=r,again);
 e:=pg_temp.err(ext,format($$select public.eps_accept_invitation(%L,'m47-key-accept-0004')$$,pg_temp.d('token-ext-1')));
 perform pg_temp.ok('single_use',e='INVITATION_USED',to_jsonb(e));
 r:=pg_temp.as_user(ext,'select public.eps_get_capabilities()');
 perform pg_temp.ok('capabilities_unchanged_shape',not r?'principal_kind'and not r->'capabilities'?'projects.write'and not r->'capabilities'?'settings.manage',r);
 r:=pg_temp.as_user(ext,'select public.eps_get_principal_kind()');
 perform pg_temp.ok('principal_kind_answer',r->>'principal_kind'='external'and (pg_temp.as_user(mgr,'select public.eps_get_principal_kind()'))->>'principal_kind'='internal',r);

 -- Expiry: project rows, project_scope and every patched reader stop at the end date.
 perform pg_temp.ok('ext_sees_project',(pg_temp.as_user(ext,'select to_jsonb(count(*)) from public.projects'))::int=1);
 perform pg_temp.ok('readers_before_expiry',eps.specs_stage_can_write(ext,ws)and eps.candidate_stage_can_write(ext,ws)and eps.review_stage_can_write(ext,ws,'selection')
  and eps.export_stage_can_write(ext,ws)and eps.appearance_can_write(ext,ws)and eps.framing_can_write(ext,ws));
 set local session_replication_role=replica;
 update public.project_memberships set expires_at=now()-interval'1 minute' where project_id=p and principal_id=ext;
 set local session_replication_role=origin;
 perform pg_temp.ok('expired_hides_project',(pg_temp.as_user(ext,'select to_jsonb(count(*)) from public.projects'))::int=0);
 perform pg_temp.ok('expired_hides_own_membership',(pg_temp.as_user(ext,'select to_jsonb(count(*)) from public.project_memberships'))::int=0);
 perform pg_temp.ok('readers_after_expiry',not(eps.specs_stage_can_write(ext,ws)or eps.candidate_stage_can_write(ext,ws)or eps.review_stage_can_write(ext,ws,'selection')
  or eps.export_stage_can_write(ext,ws)or eps.appearance_can_write(ext,ws)or eps.framing_can_write(ext,ws)));
 e:=pg_temp.err(ext,format($$select public.eps_list_project_members(%L)$$,p));
 perform pg_temp.ok('expired_cannot_list',e='RESOURCE_NOT_FOUND',to_jsonb(e));
 r:=pg_temp.as_user(ext,format($$select public.eps_get_my_project_access(%L)$$,p));
 perform pg_temp.ok('ended_access_screen',r->>'status'='expired'and r#>>'{inviter,name}'='Mona Manager'and r->>'project_name'='M47 Synthetic Project',r);
 r:=pg_temp.as_user(ext,format($$select public.eps_get_my_project_access(%L)$$,p2));
 perform pg_temp.ok('no_access_screen',r->>'status'='none'and not r?'project_name',r);

 -- The scan: every function or policy that reads memberships carries the expiry predicate (fails closed).
 select coalesce(jsonb_agg(p.oid::regprocedure::text),'[]')into bad from pg_proc p where p.prosrc ilike'%project_memberships%'and p.prosrc not ilike'%expires_at%'
  and p.oid not in(
   -- Writers only (insert a new membership; no access decision): project creation and domain enrolment.
   'public.eps_create_project(jsonb,text)'::regprocedure,'eps.org_members_join_project()'::regprocedure,
   'eps.org_sync_member(uuid,text,timestamp with time zone,boolean,timestamp with time zone,timestamp with time zone)'::regprocedure,
   -- Removing access is allowed for an ended membership too (the caller's own access is checked through eps.member_active).
   'public.eps_revoke_project_member(uuid,uuid,jsonb,text)'::regprocedure,
   -- m69g folder sync: these only list whom to re-sync; eps.access_sync_folder_member makes the decision with the expiry rule.
   -- to_regprocedure keeps this test runnable before m69g; coalesce keeps a NULL out of NOT IN (which would empty the scan).
   coalesce(to_regprocedure('eps.access_folder_moved()')::oid,0),coalesce(to_regprocedure('eps.access_sync_folder(uuid)')::oid,0));
 perform pg_temp.ok('scan_functions',bad='[]'::jsonb,bad);
 select coalesce(jsonb_agg(polrelid::regclass::text||'.'||polname),'[]')into bad from pg_policy
  where((polrelid='public.project_memberships'::regclass and polcmd in('r','*','w','d'))
    or pg_get_expr(polqual,polrelid)ilike'%project_memberships%'or pg_get_expr(polwithcheck,polrelid)ilike'%project_memberships%')
   and coalesce(pg_get_expr(polqual,polrelid),'')||coalesce(pg_get_expr(polwithcheck,polrelid),'')not ilike'%expires_at%'
   -- The membership manager lists and extends ended rows; each of its decisions filters expiry itself.
   and not(polrelid='public.project_memberships'::regclass and polname in('member_memberships_read','member_memberships_update'));
 perform pg_temp.ok('scan_policies',bad='[]'::jsonb,bad);

 -- Changing access: only the inviter or a manager changes expiry; role changes are for managers and keep can_write.
 r:=pg_temp.as_user(mgr,format($$select public.eps_update_project_member(%L,%L,jsonb_build_object('row_version',%s,'expires_at',(now()+interval'7 days')::text),'m47-key-update-0001')$$,
   p,ext,(select row_version from public.project_memberships where project_id=p and principal_id=ext)));
 perform pg_temp.ok('manager_extends',exists(select 1 from jsonb_array_elements(r->'members')m where m->>'principal_id'=ext::text and m->>'status'='active'),r);
 perform pg_temp.ok('extended_sees_project',(pg_temp.as_user(ext,'select to_jsonb(count(*)) from public.projects'))::int=1);
 r:=pg_temp.as_user(ext,format($$select public.eps_list_project_members(%L)$$,p));
 perform pg_temp.ok('member_list_privacy',not (r->>'can_manage')::boolean and r->'invitations'='[]'::jsonb
  and (select m->'email'from jsonb_array_elements(r->'members')m where m->>'principal_id'=mgr::text)='null'::jsonb
  and (select m->>'email'from jsonb_array_elements(r->'members')m where m->>'principal_id'=ext::text)='m47-guest@example.invalid',r);
 r:=pg_temp.as_user(mgr,format($$select public.eps_list_project_members(%L)$$,p));
 perform pg_temp.ok('manager_list',(r->>'can_manage')::boolean and jsonb_array_length(r->'members')=2 and jsonb_array_length(r->'invitations')=1
  and (select m->>'kind'='external'and m#>>'{invited_by,name}'='Mona Manager'and m->>'email'='m47-guest@example.invalid' from jsonb_array_elements(r->'members')m where m->>'principal_id'=ext::text)
  and (select m->>'kind'='internal'and (m->>'is_self')::boolean and not (m->>'can_revoke')::boolean from jsonb_array_elements(r->'members')m where m->>'principal_id'=mgr::text),r);

 -- An external manager (m2) invites x, is demoted to editor, and still controls x's end date but not roles.
 set local session_replication_role=replica;
 insert into public.app_capability_grants(principal_id,capability) select u,c from unnest(array[m2,ed])u,unnest(eps.external_capabilities())c;
 insert into eps.external_principals(principal_id,first_invitation_id) values(m2,gen_random_uuid()),(ed,gen_random_uuid());
 insert into public.project_memberships(project_id,principal_id,can_write,active,role,source,invited_by) values(p,m2,true,true,'manager','invitation',mgr),(p,ed,true,true,'editor','invitation',mgr);
 set local session_replication_role=origin;
 inv2:=pg_temp.as_user(m2,format($$select public.eps_invite_to_project(%L,jsonb_build_object('email','m47-x@example.invalid','role','viewer','access_expires_at',(now()+interval'90 days')::text,'token_digest',%L),'m47-key-invite-m2-01')$$,p,pg_temp.d('token-x-1')));
 perform pg_temp.ok('external_manager_invites',inv2->>'status'='pending',inv2);
 e:=pg_temp.err(ed,format($$select public.eps_invite_to_project(%L,jsonb_build_object('email','q@b.invalid','role','viewer','token_digest',%L),'m47-key-invite-ed-01')$$,p,pg_temp.d('token-q')));
 perform pg_temp.ok('editor_cannot_invite',e='PROJECT_MANAGER_REQUIRED',to_jsonb(e));
 r:=pg_temp.as_user(x,format($$select public.eps_accept_invitation(%L,'m47-key-accept-x-01')$$,pg_temp.d('token-x-1')));
 perform pg_temp.ok('viewer_accepted',(select role='viewer'and not can_write from public.project_memberships where project_id=p and principal_id=x));
 r:=pg_temp.as_user(mgr,format($$select public.eps_update_project_member(%L,%L,jsonb_build_object('row_version',%s,'role','editor'),'m47-key-update-0002')$$,
   p,m2,(select row_version from public.project_memberships where project_id=p and principal_id=m2)));
 perform pg_temp.ok('demoted',(select role='editor'and can_write from public.project_memberships where project_id=p and principal_id=m2));
 e:=pg_temp.err(ed,format($$select public.eps_update_project_member(%L,%L,jsonb_build_object('row_version',%s,'expires_at',(now()+interval'3 days')::text),'m47-key-update-ed-01')$$,
   p,x,(select row_version from public.project_memberships where project_id=p and principal_id=x)));
 perform pg_temp.ok('stranger_cannot_change_expiry',e='MEMBER_EXPIRY_FORBIDDEN',to_jsonb(e));
 r:=pg_temp.as_user(m2,format($$select public.eps_update_project_member(%L,%L,jsonb_build_object('row_version',%s,'expires_at',null),'m47-key-update-m2-01')$$,
   p,x,(select row_version from public.project_memberships where project_id=p and principal_id=x)));
 perform pg_temp.ok('inviter_changes_expiry',(select expires_at is null from public.project_memberships where project_id=p and principal_id=x));
 e:=pg_temp.err(m2,format($$select public.eps_update_project_member(%L,%L,jsonb_build_object('row_version',%s,'role','editor'),'m47-key-update-m2-02')$$,
   p,x,(select row_version from public.project_memberships where project_id=p and principal_id=x)));
 perform pg_temp.ok('inviter_cannot_change_role',e='PROJECT_MANAGER_REQUIRED',to_jsonb(e));
 r:=pg_temp.as_user(mgr,format($$select public.eps_update_project_member(%L,%L,jsonb_build_object('row_version',%s,'role','editor'),'m47-key-update-0003')$$,
   p,x,(select row_version from public.project_memberships where project_id=p and principal_id=x)));
 perform pg_temp.ok('role_change_syncs_can_write',(select role='editor'and can_write from public.project_memberships where project_id=p and principal_id=x));
 e:=pg_temp.err(mgr,format($$select public.eps_update_project_member(%L,%L,'{"row_version":1,"role":"viewer"}','m47-key-update-0004')$$,p,x));
 perform pg_temp.ok('stale_member_version',e='STALE_RESOURCE_VERSION',to_jsonb(e));
 e:=pg_temp.err(mgr,format($$select public.eps_update_project_member(%L,%L,'{"row_version":1,"role":"viewer"}','m47-key-update-0005')$$,p,mgr));
 perform pg_temp.ok('no_self_change',e='MEMBER_SELF_CHANGE',to_jsonb(e));
 e:=pg_temp.err(ed,format($$select public.eps_revoke_project_member(%L,%L,jsonb_build_object('row_version',%s),'m47-key-revoke-ed-01')$$,
   p,x,(select row_version from public.project_memberships where project_id=p and principal_id=x)));
 perform pg_temp.ok('stranger_cannot_revoke',e='MEMBER_REVOKE_FORBIDDEN',to_jsonb(e));
 r:=pg_temp.as_user(m2,format($$select public.eps_revoke_project_member(%L,%L,jsonb_build_object('row_version',%s),'m47-key-revoke-m2-01')$$,
   p,x,(select row_version from public.project_memberships where project_id=p and principal_id=x)));
 perform pg_temp.ok('inviter_revokes',(select not active from public.project_memberships where project_id=p and principal_id=x)
  and not exists(select 1 from jsonb_array_elements(r->'members')m where m->>'principal_id'=x::text),r);
 perform pg_temp.ok('revoked_sees_nothing',(pg_temp.as_user(x,'select to_jsonb(count(*)) from public.projects'))::int=0
  and pg_temp.as_user(x,format($$select public.eps_get_my_project_access(%L)$$,p))->>'status'='revoked');

 -- Invitations: revoke, resend rotates the link, the old link stops working.
 r:=pg_temp.as_user(mgr,format($$select public.eps_invite_to_project(%L,jsonb_build_object('email','m47-later@example.invalid','role','viewer','token_digest',%L),'m47-key-invite-0010')$$,p,pg_temp.d('token-later-1')));
 again:=pg_temp.as_user(mgr,format($$select public.eps_resend_invitation(%L,jsonb_build_object('row_version',%s,'token_digest',%L),'m47-key-resend-0001')$$,r->>'id',r->>'row_version',pg_temp.d('token-later-2')));
 perform pg_temp.ok('resend_rotates',again->>'status'='pending'and (again->>'row_version')::int=(r->>'row_version')::int+1,again);
 e:=pg_temp.err(other,format($$select public.eps_get_invitation(%L)$$,pg_temp.d('token-later-1')));
 perform pg_temp.ok('old_link_dead',e='INVITATION_NOT_FOUND',to_jsonb(e));
 r:=pg_temp.as_user(mgr,format($$select public.eps_revoke_invitation(%L,jsonb_build_object('row_version',%s),'m47-key-revoke-inv-01')$$,again->>'id',again->>'row_version'));
 perform pg_temp.ok('invitation_revoked',r->>'status'='revoked',r);
 r:=pg_temp.as_anon(format($$select public.eps_get_invitation(%L)$$,pg_temp.d('token-later-2')));
 perform pg_temp.ok('revoked_lookup_status',r->>'status'='revoked',r);
 e:=pg_temp.err(ed,format($$select public.eps_resend_invitation(%L,jsonb_build_object('row_version',1,'token_digest',%L),'m47-key-resend-ed-01')$$,inv2->>'id',pg_temp.d('z')));
 perform pg_temp.ok('stranger_cannot_resend',e in('INVITATION_CHANGE_FORBIDDEN','INVALID_TRANSITION'),to_jsonb(e));
 -- A lapsed invitation cannot be accepted.
 r:=pg_temp.as_user(mgr,format($$select public.eps_invite_to_project(%L,jsonb_build_object('email','m47-other@example.invalid','role','viewer','token_digest',%L),'m47-key-invite-0011')$$,p,pg_temp.d('token-other-1')));
 set local session_replication_role=replica;
 update eps.project_invitations set invite_expires_at=now()-interval'1 second' where id=(r->>'id')::uuid;
 set local session_replication_role=origin;
 e:=pg_temp.err(other,format($$select public.eps_accept_invitation(%L,'m47-key-accept-o-01')$$,pg_temp.d('token-other-1')));
 perform pg_temp.ok('lapsed_invite_refused',e='INVITATION_EXPIRED',to_jsonb(e));

 -- Creators become managers.
 r:=pg_temp.as_user(mgr,$$select public.eps_create_project('{"name":"M47 Created","presentation_type":"casting"}','m47-key-create-0001')$$);
 perform pg_temp.ok('creator_is_manager',(select role='manager'and source='creator'from public.project_memberships where project_id=(r->>'id')::uuid and principal_id=mgr),r);

 -- Automatic domain access follows the setting; existing rows stay.
 r:=pg_temp.as_user(mgr,'select public.eps_get_settings()');
 perform pg_temp.ok('settings_dto_field',(r->>'org_domain_auto_project_access')::boolean,r);
 r:=pg_temp.as_user(mgr,format($$select public.eps_update_settings(jsonb_build_object('row_version',%s,'org_domain_auto_project_access',false),'m47-key-settings-0001')$$,r->>'row_version'));
 perform pg_temp.ok('settings_update',not (r->>'org_domain_auto_project_access')::boolean,r);
 e:=pg_temp.err(mgr,format($$select public.eps_update_settings(jsonb_build_object('row_version',%s,'org_domain_auto_project_access','no'),'m47-key-settings-0002')$$,r->>'row_version'));
 perform pg_temp.ok('settings_boolean_only',e='INVALID_REQUEST',to_jsonb(e));
 perform eps.org_sync_member(dom,'m47-dom@everyone.film',now()-interval'1 minute',false,null,null);
 perform pg_temp.ok('setting_off_no_enrol_memberships',eps.principal_kind(dom)='internal'and not exists(select 1 from public.project_memberships where principal_id=dom));
 set constraints all immediate;
 insert into public.projects(id,name) values('c46b0000-0000-4000-8000-0000000000b3','M47 Off');
 perform pg_temp.ok('setting_off_no_join',not exists(select 1 from public.project_memberships where project_id='c46b0000-0000-4000-8000-0000000000b3'));
 perform pg_temp.ok('setting_off_existing_kept',exists(select 1 from public.project_memberships where project_id=p2 and principal_id=mgr and active));
 update eps.app_settings set org_domain_auto_project_access=true;
 insert into public.projects(id,name) values('c46b0000-0000-4000-8000-0000000000b4','M47 On');
 perform pg_temp.ok('setting_on_joins',(select count(*)from public.project_memberships where project_id='c46b0000-0000-4000-8000-0000000000b4'and source='domain'and role='editor'and principal_id in(mgr,dom))=2);

 -- Audit and table isolation.
 select count(*)into n from eps.audit_events where action like'project_invitation.%'or action like'project_member.%';
 perform pg_temp.ok('audit_recorded',n>=14 and exists(select 1 from eps.audit_events where action='project_invitation.accept'and principal_id=ext),to_jsonb(n));
 e:=pg_temp.err(mgr,'select to_jsonb(count(*)) from eps.project_invitations');
 perform pg_temp.ok('no_direct_invitation_access',e like'permission denied%',to_jsonb(e));
 e:=pg_temp.err(mgr,'select to_jsonb(count(*)) from eps.member_auth_users(array[]::uuid[])');
 perform pg_temp.ok('auth_lookup_private',e like'permission denied%',to_jsonb(e));
end$t$;

select jsonb_build_object('m47',jsonb_object_agg(key,value order by key),'checks',count(*)) from m47_result;
rollback;
