-- c23 (Studio inside Kylon): a one-time hand-over that signs Studio in inside Kylon's window.
--
-- Why: Kylon shows Studio inside a window (an iframe two levels deep). Google refuses to show its sign-in page inside a
-- window, so the window opens a pop-up on Studio's own address for Google sign-in. The pop-up and the window cannot
-- share cookies (the browser keeps Studio-inside-Kylon in its own cookie partition), and Google's sign-in pages cut the
-- pop-up's link back to the window. So the result travels through the server: the window holds a 256-bit secret
-- (the verifier) in memory only; the pop-up only ever sees its sha256 (the challenge); this table keys each hand-over
-- by a digest of the challenge. The pop-up puts Google's one-time sign-in code here; the window, polling with the
-- verifier, takes it out exactly once and the server exchanges it for a NEW session written into the window's own
-- cookies. No session exists until then, and no session or token is ever stored here.
--
-- What is stored: two encrypted boxes (AES-256-GCM, key held only by the web server, bound to the hand-over and the
-- site): the PKCE verifier the server made for Google sign-in, then Google's one-time code. Both are cleared on use.
--
-- What changes (additive):
--   1. Role eps_frame_signin_owner (no login) owns three functions and may only touch the new table.
--   2. eps.frame_signin_handoffs: pending (10 minutes to finish Google sign-in) → ready or failed (2 minutes to be
--      taken) → consumed. Expired rows are removed as new hand-overs start.
--   3. public.eps_frame_signin_start / _deposit / _redeem, callable by anon and authenticated (the pop-up and the window
--      are not signed in yet). Each reaches only the one row whose 64-hex key it is given; nothing else in the database.
--      _redeem takes a ready row in one guarded statement, so two parallel calls cannot both get it.
-- Rollback: drop the three public functions, the table and the role (nothing else refers to them).
-- Applies after 20261220100000 (m72b).
set local search_path='';set local lock_timeout='5s';set local statement_timeout='5min';

do $c23_target$begin
 if current_user<>'postgres' then raise exception 'C23_FRAME_TARGET_REQUIRED';end if;
 if to_regprocedure('eps.fail(text,text,integer,bigint)') is null then raise exception 'C23_FRAME_FOUNDATION_REQUIRED';end if;
 if to_regclass('eps.frame_signin_handoffs') is not null or exists(select 1 from pg_roles where rolname='eps_frame_signin_owner')
 then raise exception 'C23_FRAME_ALREADY_APPLIED';end if;
end $c23_target$;

create role eps_frame_signin_owner nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
grant eps_frame_signin_owner to postgres;
grant usage on schema eps,public to eps_frame_signin_owner;
grant execute on function eps.fail(text,text,integer,bigint) to eps_frame_signin_owner;

create table eps.frame_signin_handoffs(
 handoff_key text primary key check(handoff_key ~ '^[a-f0-9]{64}$'),
 state text not null default 'pending' check(state in('pending','ready','failed','consumed')),
 pkce_box text check(pkce_box is null or (length(pkce_box) between 40 and 600 and pkce_box ~ '^v1\.[a-z0-9]{1,8}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$')),
 code_box text check(code_box is null or (length(code_box) between 40 and 6000 and code_box ~ '^v1\.[a-z0-9]{1,8}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$')),
 failure text check(failure is null or failure in('cancelled','provider_error')),
 created_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null default clock_timestamp()+interval '10 minutes',
 settled_at timestamptz,
 consumed_at timestamptz,
 check(state='consumed' or pkce_box is not null),
 check((state='ready')=(code_box is not null)),
 check((state='failed')=(failure is not null)),
 check((state='consumed')=(consumed_at is not null)),
 check(state='pending' or settled_at is not null)
);
create index frame_signin_handoffs_expiry on eps.frame_signin_handoffs(expires_at);
alter table eps.frame_signin_handoffs enable row level security;
revoke all on eps.frame_signin_handoffs from public,anon,authenticated;
grant select,insert,update,delete on eps.frame_signin_handoffs to eps_frame_signin_owner;
create policy frame_signin_owner_rows on eps.frame_signin_handoffs for all to eps_frame_signin_owner using(true) with check(true);
comment on table eps.frame_signin_handoffs is 'c23: one-time Google sign-in hand-overs for Studio inside Kylon''s window. Holds only encrypted one-time values (cleared on use), never a session or token.';

-- The pop-up starts a hand-over (before Google sign-in). A key is used once: starting it again is refused.
create function public.eps_frame_signin_start(p_handoff_key text,p_pkce_box text)returns jsonb language plpgsql security definer set search_path='' as $$
declare v_now timestamptz:=clock_timestamp();v_waiting integer;r eps.frame_signin_handoffs;begin
 if p_handoff_key is null or p_handoff_key!~'^[a-f0-9]{64}$' or p_pkce_box is null or length(p_pkce_box)>600 then
  perform eps.fail('INVALID_REQUEST','Use the supported sign-in request.',400);end if;
 -- Housekeeping: hand-overs expired over an hour ago are removed (bounded per call).
 delete from eps.frame_signin_handoffs where handoff_key in(
  select handoff_key from eps.frame_signin_handoffs where expires_at<v_now-interval '1 hour' order by expires_at limit 500);
 select count(*) into v_waiting from eps.frame_signin_handoffs where state='pending' and expires_at>v_now;
 if v_waiting>=2000 then perform eps.fail('FRAME_SIGNIN_BUSY','Too many sign-ins are waiting. Try again in a minute.',429);end if;
 insert into eps.frame_signin_handoffs(handoff_key,pkce_box) values(p_handoff_key,p_pkce_box)
  on conflict(handoff_key) do nothing returning * into r;
 if not found then perform eps.fail('FRAME_SIGNIN_CONFLICT','This sign-in was already started. Start a new one.',409);end if;
 return jsonb_build_object('state',r.state,'expires_at',r.expires_at);
end$$;

-- Google's answer arrives (in the pop-up): the one-time code, or why there is none. Only a pending, unexpired
-- hand-over moves on; the result can then be taken for 2 minutes.
create function public.eps_frame_signin_deposit(p_handoff_key text,p_code_box text,p_failure text)returns jsonb language plpgsql security definer set search_path='' as $$
declare v_now timestamptz:=clock_timestamp();r eps.frame_signin_handoffs;begin
 if p_handoff_key is null or p_handoff_key!~'^[a-f0-9]{64}$' or (p_code_box is null)=(p_failure is null)
  or (p_code_box is not null and length(p_code_box)>6000) or (p_failure is not null and p_failure not in('cancelled','provider_error')) then
  perform eps.fail('INVALID_REQUEST','Use the supported sign-in request.',400);end if;
 update eps.frame_signin_handoffs set state=case when p_code_box is null then 'failed' else 'ready' end,
  code_box=p_code_box,failure=p_failure,settled_at=v_now,expires_at=v_now+interval '2 minutes'
  where handoff_key=p_handoff_key and state='pending' and expires_at>v_now returning * into r;
 if found then return jsonb_build_object('state',r.state,'expires_at',r.expires_at);end if;
 select * into r from eps.frame_signin_handoffs where handoff_key=p_handoff_key;
 if not found then perform eps.fail('FRAME_SIGNIN_UNKNOWN','This sign-in is unknown. Start a new one.',404);end if;
 if r.expires_at<=v_now then perform eps.fail('FRAME_SIGNIN_EXPIRED','This sign-in took too long. Start a new one.',410);end if;
 perform eps.fail('FRAME_SIGNIN_CONFLICT','This sign-in has already finished.',409);
 return null;
end$$;

-- The window asks for the result. A ready hand-over is taken exactly once: the guarded update below locks the row and
-- re-checks `state='ready'`, so a second, parallel call finds it consumed. Both boxes are cleared in the same update.
-- Every other state is an answer, not an error, so the window can keep polling while Google sign-in goes on.
create function public.eps_frame_signin_redeem(p_handoff_key text)returns jsonb language plpgsql security definer set search_path='' as $$
declare v_now timestamptz:=clock_timestamp();r eps.frame_signin_handoffs;v_pkce text;v_code text;begin
 if p_handoff_key is null or p_handoff_key!~'^[a-f0-9]{64}$' then perform eps.fail('INVALID_REQUEST','Use the supported sign-in request.',400);end if;
 update eps.frame_signin_handoffs h set state='consumed',consumed_at=v_now,pkce_box=null,code_box=null
  from(select handoff_key,pkce_box,code_box from eps.frame_signin_handoffs
   where handoff_key=p_handoff_key and state='ready' and expires_at>v_now for update) taken
  where h.handoff_key=taken.handoff_key returning taken.pkce_box,taken.code_box into v_pkce,v_code;
 if v_code is not null then return jsonb_build_object('state','ready','pkce_box',v_pkce,'code_box',v_code);end if;
 select * into r from eps.frame_signin_handoffs where handoff_key=p_handoff_key;
 if not found then return jsonb_build_object('state','unknown');end if;
 if r.state='consumed' then return jsonb_build_object('state','consumed');end if;
 if r.expires_at<=v_now then return jsonb_build_object('state','expired');end if;
 if r.state='failed' then return jsonb_build_object('state','failed','failure',r.failure);end if;
 return jsonb_build_object('state','pending','expires_at',r.expires_at);
end$$;

grant usage,create on schema public to eps_frame_signin_owner; -- create only until the owners change below
alter function public.eps_frame_signin_start(text,text) owner to eps_frame_signin_owner;
alter function public.eps_frame_signin_deposit(text,text,text) owner to eps_frame_signin_owner;
alter function public.eps_frame_signin_redeem(text) owner to eps_frame_signin_owner;
revoke create on schema public from eps_frame_signin_owner;
revoke all on function public.eps_frame_signin_start(text,text),public.eps_frame_signin_deposit(text,text,text),
 public.eps_frame_signin_redeem(text) from public,anon,authenticated;
grant execute on function public.eps_frame_signin_start(text,text),public.eps_frame_signin_deposit(text,text,text),
 public.eps_frame_signin_redeem(text) to anon,authenticated;
