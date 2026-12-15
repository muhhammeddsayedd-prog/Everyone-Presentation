-- c17 (cast search fix), m79: a list of names in one call. public.eps_search_candidates_batch(p_names, p_options)
-- runs the Part A name search (m77) for up to 100 names at once and returns, per name, its best people (one row per
-- duplicate group) with the match details and compact card fields. Used by POST /api/v1/candidates/search-batch and
-- Claude's find_people / search_candidates (names: [...]).
--
-- What changes:
--   1. eps.cast_library_scored_batch(names[]): m77's scorer (eps.cast_library_scored) for many names in one statement.
--      The tiers 0-4 are worked out the same way as eps.cast_library_ranked, but only for people one of the name's keys
--      can reach (same text, same start, same consonant key or a near typo key; GIN lookups plus one pass over the
--      name strings), and each distinct word pair is scored once for the whole list. Tier 5 (the name appears in other
--      text on the profile) is left out: a list asks for named people, and tier 5 rows are never options in a list.
--      For the rows it returns (tiers 0-4) the tier, order, score, reason, missing words, confident and blind values are
--      exactly those of eps.cast_library_scored (checked below on live names).
--   2. eps.cast_age_hint_span(text): an age hint ("28", "25-34", "Age 25-34", "65+", "teen", "child") as a span of
--      years; null when it cannot be read (the hint is then ignored and the response says so).
--   3. public.eps_search_candidates_batch(p_names jsonb, p_options jsonb): names are strings or objects
--      {ref, name, gender?, age?, casting_id?, role_id?}; options {workspace_id?, role_id?, max_options? 1-3}. Per name:
--      options (best first, at most max_options groups), each with match {tier, score, reason, duplicate_group,
--      confidence} and other_profiles, exactly as the single search shows them for that name (same groups,
--      representatives, order and confidence). Hints only rule people out, by the role filters' own test (a stated gender
--      that differs, an age that does not overlap, a different casting ID, a role filter that fails; a value the profile
--      lacks never rules anyone out); each person they rule out is grouped and ranked on
--      its own and, when it would have ranked above the last option shown, is listed under excluded with excluded_by.
--      Without hints the options are the single search's first rows at tiers 0-4.
-- Access: require_capability('cast.read') and library_require_internal(), as the single search; every table read under
-- RLS as the function owners (eps_cast_owner for the RPC, eps_appearance_owner for the scorer); execute granted to
-- authenticated only on the RPC. Its own statement_timeout (20 s), as m65's long calls.
-- Rollback: drop function public.eps_search_candidates_batch(jsonb,jsonb), eps.cast_library_scored_batch(text[]) and
-- eps.cast_age_hint_span(text). Nothing else changes (additive).
-- Applies after m78 (20261215120000).
set local search_path='';set local lock_timeout='5s';set local statement_timeout='10min';

do $m79_target$begin
 if current_user<>'postgres' then raise exception 'M79_TARGET_REQUIRED';end if;
 if to_regprocedure('public.eps_search_candidates_batch(jsonb,jsonb)') is not null then raise exception 'M79_ALREADY_APPLIED';end if;
 if to_regprocedure('eps.cast_library_dtos(uuid[],uuid,uuid[])') is null then raise exception 'M79_M78_REQUIRED';end if;
 -- The scorer this mirrors (m77) and the tiers it repeats (m76/wp-f) must be the ones it was checked against.
 if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='eps.cast_library_scored(jsonb)'::regprocedure)<>'acec50fa62f73c27e41e8a4d022449f2'
 then raise exception 'M79_SCORED_CHANGED:%',(select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='eps.cast_library_scored(jsonb)'::regprocedure);end if;
 if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='eps.cast_library_ranked(jsonb)'::regprocedure)<>'80a87935bf1f2ba04145703c0fba7034'
 then raise exception 'M79_RANKED_CHANGED:%',(select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='eps.cast_library_ranked(jsonb)'::regprocedure);end if;
 if exists(select 1 from pg_roles where rolname in('eps_appearance_owner','eps_cast_owner') and rolbypassrls) then raise exception 'M79_UNEXPECTED_BYPASSRLS';end if;
end$m79_target$;

-- 1. The scorer for a list. Keep in step with eps.cast_library_ranked (tiers 0-4) and eps.cast_library_scored (m77).
create function eps.cast_library_scored_batch(p_names text[])
returns table(qi integer,id uuid,tier smallint,tier_order smallint,score double precision,reason text,missing integer,confident boolean,blind boolean)
language plpgsql stable security definer set search_path='' as $$
declare close_words text:='';begin
 if coalesce(cardinality(p_names),0)=0 then return;end if;
 if to_regprocedure('extensions.similarity(text,text)') is not null then
  close_words:='union select w.f,v.word,v.skel from wf w join eps.name_search_vocab v on v.fold operator(extensions.%) w.f and extensions.similarity(v.fold,w.f)>=0.3';
 end if;
 return query execute format($q$
 with qx as materialized (
   select u.i::integer qi,n.*,eps.name_search_norm(u.q) qnorm,cardinality(n.toks) nt,eps.name_match_trigrams(eps.name_search_norm(u.q)) qtri
   from unnest($1) with ordinality u(q,i) cross join lateral eps.name_search_query(u.q) n
   where nullif(btrim(u.q),'') is not null and n.q is not null),
 -- Tiers 0-4 of eps.cast_library_ranked, for the people a key of the name reaches. Every tier 0-4 row passes one of
 -- these tests: tier 1 has every typed word as a start (or the text), tiers 0 and 2 the text; tiers 3 and 4 cover every
 -- typed consonant key (by its key, its alias or, for 4, a typo key), so in particular the first and the last one.
 ends as materialized (select x.qi,
   array_remove(array[x.sk[1],x.ak[1]],null) s1,array(select jsonb_array_elements_text(x.typo_tok->0)) t1,
   array_remove(array[x.sk[cardinality(x.sk)],x.ak[cardinality(x.sk)]],null) s2,array(select jsonb_array_elements_text(x.typo_tok->(cardinality(x.sk)-1))) t2
   from qx x where cardinality(x.sk)>0),
 reach as (
   select x.qi,k.candidate_id from qx x join eps.candidate_name_keys k on x.nt>0 and k.prefixes@>x.toks
   union select e.qi,k.candidate_id from ends e join eps.candidate_name_keys k on (k.skel_prefixes&&e.s1 or k.typo&&e.t1) and (k.skel_prefixes&&e.s2 or k.typo&&e.t2)
   union select x.qi,k.candidate_id from qx x join eps.candidate_name_keys k on strpos(k.names,x.q)>0 or strpos(k.casting_norm,x.q)>0),
 pool as materialized (
  select r.qi,r.candidate_id id,(case when strpos(k.names,'|'||x.q||'|')>0 or k.casting_norm=x.q then 0
     when strpos(k.names,'|'||x.q)>0 or x.nt>0 and k.prefixes@>x.toks then 1
     when strpos(k.names,x.q)>0 or strpos(k.casting_norm,x.q)>0 then 2
     when cardinality(x.skels)>0 and k.prefixes@>x.bare and k.skel_prefixes&&x.any_skels and not exists(select 1 from unnest(x.sk,x.ak) t(s,a)
       where not(k.skel_prefixes@>array[t.s] or t.a is not null and k.skel_prefixes@>array[t.a])) then 3
     when x.long and k.prefixes@>x.bare and(k.typo&&x.typo or k.skel_prefixes&&x.any_skels) and not exists(select 1 from unnest(x.sk,x.ak) with ordinality t(s,a,i)
       where not(k.skel_prefixes@>array[t.s] or t.a is not null and k.skel_prefixes@>array[t.a]
        or k.typo&&array(select jsonb_array_elements_text(x.typo_tok->(t.i::integer-1))))) then 4 end)::smallint old
  from reach r join qx x on x.qi=r.qi join eps.candidate_name_keys k on k.candidate_id=r.candidate_id
  where exists(select 1 from eps.candidates c where c.id=r.candidate_id)),
 words as materialized (select x.qi,w.i::integer i,w.t,eps.name_search_skeleton(w.t) sk,eps.name_match_fold(eps.name_match_bare(w.t)) f,w.t~'[ء-ي]' ar
   from qx x cross join lateral unnest(x.toks) with ordinality w(t,i) where x.nt between 1 and 8),
 -- Each distinct typed word once for the whole list.
 wf as materialized (select distinct w.t,w.sk,w.f,w.ar from words w),
 close as materialized (
   select w.f,v.word t,v.skel sk from wf w join eps.name_search_vocab v on v.fold=w.f
   union select w.f,v.word,v.skel from wf w join eps.name_search_vocab v on v.word>=w.t collate "C" and v.word<(w.t||chr(1114111)) collate "C"
   union select w.f,v.word,v.skel from wf w join eps.name_search_vocab v on w.sk<>'' and v.skel=w.sk and v.skel<>'' and (v.word~'[ء-ي]')<>w.ar
   %s),
 near_w as materialized (select w.t wt,cl.t,s.sim,s.kind,s.strong from wf w join close cl on cl.f=w.f
   cross join lateral eps.name_match_word(w.t,cl.t,w.sk,cl.sk) s where s.sim>0),
 near as materialized (select w.qi,w.i,nw.t,nw.sim,nw.kind,nw.strong from words w join near_w nw on nw.wt=w.t),
 -- People with a close word for every typed word (eps.cast_library_scored: k.words && the close words of each typed
 -- word), from one list of who has which word.
 kw as (select k.candidate_id,w from eps.candidate_name_keys k cross join lateral unnest(k.words) w where k.active),
 full_hits as materialized (
  select d.qi,d.candidate_id from (select distinct nr.qi,nr.i,kw.candidate_id from near nr join kw on kw.w=nr.t) d join qx x on x.qi=d.qi
  group by d.qi,d.candidate_id,x.nt having count(*)=x.nt),
 cand as materialized (
  select p.qi,p.id,p.old from pool p join qx x on x.qi=p.qi where p.old is not null
  union all
  select h.qi,h.candidate_id,null::smallint from full_hits h join qx x on x.qi=h.qi and x.nt between 1 and 8
  where not exists(select 1 from pool p where p.qi=h.qi and p.id=h.candidate_id and p.old is not null)
   and exists(select 1 from eps.candidates c where c.id=h.candidate_id)),
 vt as (select c.qi,c.id,v.var,v.j::integer j,v.t from cand c join qx x on x.qi=c.qi and x.nt between 1 and 8 join eps.candidate_name_keys k on k.candidate_id=c.id
   cross join lateral(select 'en'::text var,e.j,e.t from unnest(k.en_tok) with ordinality e(t,j)
    union all select 'ar',e.j,e.t from unnest(k.ar_tok) with ordinality e(t,j)) v),
 cells as materialized (select vt.qi,vt.id,vt.var,w.i,vt.j,coalesce(nr.sim,0) sim,nr.kind,coalesce(nr.strong,false) strong
  from vt join words w on w.qi=vt.qi left join near nr on nr.qi=w.qi and nr.i=w.i and nr.t=vt.t),
 wmax as (select cells.qi,cells.id,cells.var,cells.i,max(cells.sim) mx,max(cells.sim) filter(where cells.j=1) first_sim from cells group by cells.qi,cells.id,cells.var,cells.i),
 vfull as (select wmax.qi,wmax.id,wmax.var,min(wmax.mx)>0 full_match,count(*) filter(where wmax.mx=0) gone,avg(wmax.mx) mean_mx,
   coalesce(max(wmax.first_sim) filter(where wmax.i=1),0) first_sim from wmax group by wmax.qi,wmax.id,wmax.var),
 mat as (select cells.qi,cells.id,cells.var,array_agg(cells.sim order by cells.i,cells.j) sims,array_agg(cells.kind order by cells.i,cells.j) kinds,
   array_agg(cells.strong order by cells.i,cells.j) strongs
  from cells join vfull f on f.qi=cells.qi and f.id=cells.id and f.var=cells.var where f.full_match group by cells.qi,cells.id,cells.var),
 sc as (select mat.qi,mat.id,mat.var,a.* from mat join qx x on x.qi=mat.qi join eps.candidate_name_keys k on k.candidate_id=mat.id
   cross join lateral eps.name_match_align(x.nt,case when mat.var='en' then cardinality(k.en_tok) else cardinality(k.ar_tok) end,mat.sims,mat.kinds,mat.strongs,
    eps.name_match_jaccard(x.qtri,case when mat.var='en' then k.en_tri else k.ar_tri end),x.qnorm=case when mat.var='en' then k.en_norm else k.ar_norm end) a
  union all
  select f.qi,f.id,f.var,greatest(0,least(1,0.75*f.mean_mx+0.15*f.first_sim))::double precision,
   f.gone::integer,false,false,false,false,false,'{}'::text[]
  from vfull f where not f.full_match),
 best as (select distinct on(sc.qi,sc.id) sc.* from sc order by sc.qi,sc.id,sc.score desc,sc.var='ar')
 select c.qi,c.id,t.tier,(case when t.tier=1 and not coalesce(b.in_order,false) then 1 else 0 end)::smallint,round(coalesce(b.score,0)::numeric,6)::double precision,
  case when k.casting_norm<>'' and strpos(k.casting_norm,x.qnorm)>0 and coalesce(b.missing,x.nt)>0 then 'casting_id'
   when coalesce(b.missing,x.nt)>0 then case when t.tier in(3,4) then 'sounds_like' else 'text' end
   when b.var='ar' and x.qnorm~'[ء-ي]' then 'arabic'
   when 'sounds'=any(b.used_kinds) then 'sounds_like'
   when 'spelling'=any(b.used_kinds) then 'spelling'
   else 'exact' end,
  coalesce(b.missing,x.nt),
  coalesce(b.strong and b.first_strong and(b.exact_full or b.prefix) and b.score>=0.85,false),
  coalesce(b.missing,x.nt)=0 and x.nt>=2 and case when x.qnorm~'[ء-ي]' then not exists(select 1 from unnest(k.words) w where w~'[ء-ي]')
   else not exists(select 1 from unnest(k.words) w where w~'[a-z]') end
 from cand c join qx x on x.qi=c.qi and x.nt between 1 and 8 left join best b on b.qi=c.qi and b.id=c.id left join eps.candidate_name_keys k on k.candidate_id=c.id
 cross join lateral(select (case when c.old<=2 then c.old when b.missing=0 then 3 when c.old in(3,4) then 4 end)::smallint tier) t
 where t.tier is not null
 union all
 -- No name-like words (or more than 8): the tiers alone, as eps.cast_library_scored does.
 select p.qi,p.id,p.old,0::smallint,0::double precision,'casting_id',x.nt,false,false
 from pool p join qx x on x.qi=p.qi where p.old is not null and x.nt not between 1 and 8
 $q$,close_words) using p_names;
end$$;

-- 2. An age hint as a span of years (null when it cannot be read).
create function eps.cast_age_hint_span(p_age text) returns integer[]
language sql immutable parallel safe set search_path='' as $$
 select case
  when a~'^[0-9]{1,3}$' then array[a::integer,a::integer]
  when a~'^(age )?[0-9]{1,3} ?[-–] ?[0-9]{1,3}$' then array[least(m[1]::integer,m[2]::integer),greatest(m[1]::integer,m[2]::integer)]
  when a~'^(age )?[0-9]{1,3} ?\+$' then array[(regexp_match(a,'([0-9]{1,3})'))[1]::integer,110]
  when a in('baby','infant') then eps.playing_age_span('baby')
  when a in('kid','kids') then eps.playing_age_span('kids')
  when a in('child','children') then eps.playing_age_span('child')
  when a in('teen','teens','teenager') then eps.playing_age_span('teen_13_17')
 end
 from (select lower(btrim(regexp_replace(coalesce(p_age,''),'\s+',' ','g'))) a) s
 cross join lateral(select regexp_match(s.a,'([0-9]{1,3}) ?[-–] ?([0-9]{1,3})') m) r
$$;

-- 3. The list search.
create function public.eps_search_candidates_batch(p_names jsonb,p_options jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare opts jsonb:=coalesce(p_options,'{}'::jsonb);ws uuid;maxo integer;bad bigint;missing_role boolean;result jsonb;begin
 perform eps.require_capability('cast.read');perform eps.library_require_internal();
 if jsonb_typeof(opts)<>'object' then perform eps.fail('INVALID_REQUEST','Invalid search options.',400);end if;
 perform eps.check_input(opts,array['workspace_id','role_id','max_options']);
 if p_names is null or jsonb_typeof(p_names)<>'array' or jsonb_array_length(p_names)=0 then
  perform eps.fail('INVALID_REQUEST','Give a list of 1 to 100 names.',400);end if;
 if jsonb_array_length(p_names)>100 or octet_length(p_names::text)>100000 then
  perform eps.fail('PAYLOAD_TOO_LARGE','At most 100 names per call. Split the list.',413);end if;
 if opts?'max_options' and(jsonb_typeof(opts->'max_options')<>'number' or opts->>'max_options' not in('1','2','3')) then
  perform eps.fail('INVALID_REQUEST','max_options must be 1, 2 or 3.',400);end if;
 maxo:=coalesce((opts->>'max_options')::integer,3);
 if opts?'workspace_id' and(jsonb_typeof(opts->'workspace_id')<>'string' or length(opts->>'workspace_id')>100)
  or opts?'role_id' and(jsonb_typeof(opts->'role_id')<>'string' or length(opts->>'role_id')>100) then
  perform eps.fail('INVALID_REQUEST','Invalid search options.',400);end if;
 if opts?'workspace_id' then ws:=eps.input_uuid(opts->>'workspace_id');
  if not eps.cast_workspace_scope(ws,false) then perform eps.fail('RESOURCE_NOT_FOUND','Workspace not found.',404);end if;
 end if;
 -- Each name: a string, or {ref, name, gender, age, casting_id, role_id} with string (or numeric ref/age) values.
 select min(e.n) into bad from jsonb_array_elements(p_names) with ordinality e(v,n) where not(
   jsonb_typeof(e.v)='string' and length(btrim(e.v#>>'{}')) between 1 and 200
   or jsonb_typeof(e.v)='object' and jsonb_typeof(e.v->'name')='string' and length(btrim(e.v->>'name')) between 1 and 200
    and not exists(select 1 from jsonb_each(e.v) x where x.key not in('ref','name','gender','age','casting_id','role_id')
     or not(jsonb_typeof(x.value)='string' and length(x.value#>>'{}')<=200 or jsonb_typeof(x.value)='number' and x.key in('ref','age') or jsonb_typeof(x.value)='null'))
    and (not(e.v?'role_id') or jsonb_typeof(e.v->'role_id')='null' or e.v->>'role_id'~'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'));
 if bad is not null then perform eps.fail('INVALID_REQUEST',format('Name %s is not valid: give a name (1-200 characters), optionally with ref, gender, age, casting_id or role_id.',bad),400);end if;
 if opts?'role_id' and opts->>'role_id'!~'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
  perform eps.fail('INVALID_REQUEST','Invalid role_id.',400);end if;
 if (opts?'role_id' or exists(select 1 from jsonb_array_elements(p_names) e where jsonb_typeof(e)='object' and jsonb_typeof(e->'role_id')='string')) then
  if ws is null then perform eps.fail('INVALID_REQUEST','Role hints need workspace_id.',400);end if;
  select exists(select 1 from (select (opts->>'role_id')::uuid r where opts?'role_id'
     union select (e->>'role_id')::uuid from jsonb_array_elements(p_names) e where jsonb_typeof(e)='object' and jsonb_typeof(e->'role_id')='string') x
    where not exists(select 1 from eps.roles r where r.id=x.r and r.workspace_id=ws and r.archived_at is null)) into missing_role;
  if missing_role then perform eps.fail('RESOURCE_NOT_FOUND','Active role not found in this project.',404);end if;
 end if;

 with recursive input as materialized (
   select e.n::integer qi,btrim(case when jsonb_typeof(e.v)='string' then e.v#>>'{}' else e.v->>'name' end) name,
    case when jsonb_typeof(e.v)='object' and jsonb_typeof(e.v->'ref') in('string','number') then e.v->'ref' end ref,
    case when jsonb_typeof(e.v)='object' then nullif(lower(btrim(e.v->>'gender')),'') end g_raw,
    case when jsonb_typeof(e.v)='object' then nullif(btrim(e.v->>'age'),'') end a_raw,
    case when jsonb_typeof(e.v)='object' then nullif(lower(btrim(e.v->>'casting_id')),'') end cid,
    coalesce(case when jsonb_typeof(e.v)='object' and jsonb_typeof(e.v->'role_id')='string' then (e.v->>'role_id')::uuid end,(opts->>'role_id')::uuid) role_id
   from jsonb_array_elements(p_names) with ordinality e(v,n)),
 hints as materialized (
   select i.*,
    case when i.g_raw in('m','male','man','men','boy','ذكر','رجل','ولد') then 'male'
     when i.g_raw in('f','female','woman','women','girl','أنثى','انثى','امرأة','بنت') then 'female' end g,
    eps.cast_age_hint_span(i.a_raw) span,r.cast_filters rf
   from input i left join eps.roles r on r.id=i.role_id and r.workspace_id=ws and r.archived_at is null),
 scored as materialized (select s.* from eps.cast_library_scored_batch(array(select h.name from hints h order by h.qi)) s),
 act0 as materialized (
   select s.qi,s.id,s.tier,s.tier_order,s.score,s.reason,s.missing,s.confident,s.blind,c.created_at
   from scored s join eps.candidates c on c.id=s.id where c.archived_at is null and c.merged_into_candidate_id is null),
 -- Duplicate groups, walked once per person found (not once per name).
 ids as (select distinct a.id from act0 a),
 comp(seed,node) as (select ids.id,ids.id from ids union select comp.seed,e.b from comp join eps.candidate_duplicate_edges e on e.a=comp.node),
 grp as materialized (select comp.seed id,(array_agg(comp.node order by comp.node))[1] gid,array_agg(comp.node order by comp.node) members from comp group by comp.seed),
 actg as materialized (select a.*,coalesce(g.gid,a.id) gid,coalesce(g.members,array[a.id]) members from act0 a left join grp g on g.id=a.id),
 -- The single search also counts group members that match only as other text (tier 5) when it picks a group's
 -- representative; the same members here, so the representative is the same.
 mates as (
   select ag.qi,m.id,5::smallint tier,0::smallint tier_order,0::double precision score,'text'::text reason,1 missing,false confident,false blind,c.created_at,ag.gid,ag.members
   from (select distinct a.qi,a.gid,a.members from actg a where cardinality(a.members)>1) ag
   cross join lateral unnest(ag.members) m(id)
   join hints h on h.qi=ag.qi
   join eps.candidates c on c.id=m.id and c.archived_at is null and c.merged_into_candidate_id is null
   left join eps.candidate_search_projection p on p.candidate_id=m.id
   cross join lateral(select eps.appearance_norm(h.name) q_norm,lower(h.name) q_lower) s
   where not exists(select 1 from actg a where a.qi=ag.qi and a.id=m.id)
    and (p.candidate_id is not null and coalesce(s.q_norm is null or strpos(coalesce(p.name_norm,''),s.q_norm)>0 or strpos(coalesce(p.name_ar_norm,''),s.q_norm)>0
      or strpos(p.casting_id_norm,s.q_norm)>0 or exists(select 1 from unnest(p.tags) t where strpos(t,s.q_norm)>0),false)
     or position(s.q_lower in coalesce(p.search_text,eps.cast_facts_text(c.facts)))>0)),
 -- Hints use the role filters' own test (eps.role_cast_fit): a person is ruled out only by a value that fails, never
 -- by one the profile lacks.
 judged as materialized (
   select a.*,array_remove(array[
     case when hint.fit->'failed'?'gender' then 'gender' end,
     case when hint.fit->'failed'?'age' then 'age' end,
     case when h.cid is not null and h.cid<>lower(btrim(coalesce(c.casting_id,''))) and h.cid<>lower(btrim(coalesce(c.source_casting_id,''))) then 'casting_id' end,
     case when jsonb_array_length(coalesce(role_fit.fit->'failed','[]'::jsonb))>0 then 'role' end],null) excluded_by
   from (select * from actg union all select * from mates) a join hints h on h.qi=a.qi join eps.candidates c on c.id=a.id
   left join eps.candidate_fit_values fv on fv.candidate_id=a.id
   cross join lateral(select case when h.g is not null or h.span is not null then eps.role_cast_fit(coalesce(fv.vals,'{}'::jsonb),jsonb_strip_nulls(jsonb_build_object(
     'gender',case when h.g is not null then jsonb_build_array(h.g) end,'age',case when h.span is not null then jsonb_build_object('min',h.span[1],'max',h.span[2]) end))) end fit) hint
   cross join lateral(select case when h.rf is not null and h.rf<>'{}'::jsonb then eps.role_cast_fit(coalesce(fv.vals,'{}'::jsonb),h.rf) end fit) role_fit),
 -- Representative of a group of two or more: reviewed, then most tapes, then newest (worked out once per profile).
 multi as materialized (
   select d.id,eps.cast_is_reviewed(c) reviewed,(select count(*) from eps.candidate_media m where m.candidate_id=d.id and m.duplicate_of_media_id is null) tapes
   from (select distinct j.id from judged j where cardinality(j.members)>1) d join eps.candidates c on c.id=d.id),
 ranked_rows as materialized (
   select j.*,cardinality(j.excluded_by)>0 ex,
    row_number() over(partition by j.qi,j.gid,cardinality(j.excluded_by)>0 order by j.tier,j.tier_order,j.score desc,j.created_at desc,j.id desc) best_n,
    bool_or(j.blind) over(partition by j.qi,j.gid,cardinality(j.excluded_by)>0) group_blind,
    first_value(j.id) over rep rep_id,first_value(j.created_at) over rep rep_created
   from judged j left join multi on multi.id=j.id
   window rep as(partition by j.qi,j.gid,cardinality(j.excluded_by)>0 order by multi.reviewed desc nulls last,multi.tapes desc nulls last,j.created_at desc,j.id desc)),
 grouped as materialized (
   select b.qi,b.ex,b.gid,b.tier,b.tier_order,b.score,b.reason,b.missing,b.confident,b.members,b.excluded_by,
    case when cardinality(b.members)>1 then b.rep_id else b.id end rep_id,case when cardinality(b.members)>1 then b.rep_created else b.created_at end rep_created,b.group_blind blind
   from ranked_rows b where b.best_n=1 and b.tier<5),
 ordered as materialized (
   select g.*,row_number() over(partition by g.qi,g.ex order by g.tier,g.tier_order,g.score desc,g.rep_created desc,g.rep_id desc) pos,
    row_number() over(partition by g.qi order by g.tier,g.tier_order,g.score desc,g.rep_created desc,g.rep_id desc) gpos
   from grouped g),
 -- Confident only when no other person matching every word scores within 0.24 or is stored only in the other script.
 top_ok as materialized (
   select t.qi,t.confident and not coalesce(bool_or(o.missing=0 and(t.score-o.score<0.24 or o.blind)) filter(where o.pos>1),false) ok
   from ordered t left join ordered o on o.qi=t.qi and not o.ex
   where not t.ex and t.pos=1 group by t.qi,t.confident,t.score),
 shown as materialized (
   select o.* from ordered o where not o.ex and o.pos<=maxo
   union all
   select o.* from ordered o where o.ex and o.pos<=3
    and o.gpos<coalesce((select max(k.gpos) from ordered k where k.qi=o.qi and not k.ex and k.pos<=maxo),2147483647)),
 cards as (
   select s.qi,s.ex,s.pos,jsonb_build_object('candidate_id',c.id,'name',c.facts->'name','name_ar',attr.name_ar,
     'gender',c.facts->'stated_gender','age_band',c.facts->'age_or_range',
     'tape_count',(select count(*) from eps.candidate_media m where m.candidate_id=c.id and m.duplicate_of_media_id is null),
     'thumbnail_asset_id',coalesce(to_jsonb(frame.asset_id),pic.photo->'thumb_asset_id'),
     'portrait_photo',pic.photo,'portrait_frame_asset_id',frame.asset_id,
     'match',jsonb_build_object('tier',s.tier,'score',round(s.score::numeric,3),'reason',s.reason,
       'duplicate_group',case when cardinality(s.members)>1 then s.gid end,
       'confidence',case when not s.ex and s.pos=1 and coalesce(t.ok,false) then 'matched' when s.tier<5 and s.score>=0.45 then 'check' else 'not_found' end),
     'other_profiles',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'name',o.name) order by o.id) from (select x.id,x.facts->'name' as name
       from eps.candidates x where x.id=any(s.members) and x.id<>s.rep_id and x.archived_at is null and x.merged_into_candidate_id is null
       order by x.id limit 50) o),'[]'::jsonb))
     ||case when s.ex then jsonb_build_object('excluded_by',to_jsonb(s.excluded_by)) else '{}'::jsonb end card
   from shown s join eps.candidates c on c.id=s.rep_id left join top_ok t on t.qi=s.qi
   left join eps.candidate_attributes attr on attr.candidate_id=c.id
   cross join lateral(select (select jsonb_build_object('photo_id',photo.id,'asset_id',photo.asset_id,'thumb_asset_id',photo.thumb_asset_id) from eps.candidate_photos photo
     where photo.candidate_id=c.id and exists(select 1 from eps.media_assets a where a.id=photo.asset_id and a.status='ready') and exists(select 1 from eps.media_assets t where t.id=photo.thumb_asset_id and t.status='ready')
     order by (photo.id is not distinct from attr.cover_photo_id) desc,photo.position limit 1) photo offset 0) pic
   cross join lateral(select coalesce(eps.frame_zero_asset(c.id),case when pic.photo is null then
     (select item.selected_frame_asset_ids[1] from eps.candidate_media item where item.candidate_id=c.id and item.duplicate_of_media_id is null and cardinality(item.selected_frame_asset_ids)>0 order by item.created_at desc,item.id desc limit 1) end) asset_id) frame)
 select jsonb_build_object('data',coalesce(jsonb_agg(jsonb_build_object('ref',h.ref,'name',h.name,
    'confidence',coalesce((select k.card->'match'->>'confidence' from cards k where k.qi=h.qi and not k.ex and k.pos=1),'not_found'),
    'options',coalesce((select jsonb_agg(k.card order by k.pos) from cards k where k.qi=h.qi and not k.ex),'[]'::jsonb),
    'excluded',coalesce((select jsonb_agg(k.card order by k.pos) from cards k where k.qi=h.qi and k.ex),'[]'::jsonb),
    'hints_ignored',to_jsonb(array_remove(array[case when h.g_raw is not null and h.g is null then 'gender' end,
      case when h.a_raw is not null and h.span is null then 'age' end],null)))
   order by h.qi),'[]'::jsonb))
 into result from hints h;
 return result;
end$$;

-- 4. Owners, grants, time budget (the owners get CREATE on eps only for the ownership change).
grant create on schema eps,public to eps_appearance_owner,eps_cast_owner;
alter function eps.cast_library_scored_batch(text[]) owner to eps_appearance_owner;
alter function public.eps_search_candidates_batch(jsonb,jsonb) owner to eps_cast_owner;
revoke create on schema eps,public from eps_appearance_owner,eps_cast_owner;
revoke all on function eps.cast_library_scored_batch(text[]) from public,anon,authenticated,service_role;
grant execute on function eps.cast_library_scored_batch(text[]) to eps_cast_owner;
revoke all on function eps.cast_age_hint_span(text) from public,anon,authenticated,service_role;
grant execute on function eps.cast_age_hint_span(text) to eps_cast_owner,eps_appearance_owner;
revoke all on function public.eps_search_candidates_batch(jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.eps_search_candidates_batch(jsonb,jsonb) to authenticated;
alter function public.eps_search_candidates_batch(jsonb,jsonb) set statement_timeout='20s';

-- 5. Readback: for live names (whole names, first names, a dropped letter, Arabic names) the list scorer returns
-- exactly eps.cast_library_scored's tier 0-4 rows, and the age hints read as intended.
do $m79_check$declare names text[];diff bigint;begin
 if (select pg_get_userbyid(proowner) from pg_proc where oid='public.eps_search_candidates_batch(jsonb,jsonb)'::regprocedure)<>'eps_cast_owner'
  or (select pg_get_userbyid(proowner) from pg_proc where oid='eps.cast_library_scored_batch(text[])'::regprocedure)<>'eps_appearance_owner'
 then raise exception 'M79_OWNER_LOST';end if;
 if not exists(select 1 from pg_proc where oid='public.eps_search_candidates_batch(jsonb,jsonb)'::regprocedure and exists(select 1 from unnest(proconfig) c where c like 'statement_timeout=%'))
 then raise exception 'M79_BUDGET_NOT_SET';end if;
 if has_function_privilege('anon','public.eps_search_candidates_batch(jsonb,jsonb)','execute')
  or has_function_privilege('authenticated','eps.cast_library_scored_batch(text[])','execute') then raise exception 'M79_GRANTS';end if;
 if has_schema_privilege('eps_appearance_owner','eps','create') or has_schema_privilege('eps_cast_owner','eps','create')
  or has_schema_privilege('eps_cast_owner','public','create') or has_schema_privilege('eps_appearance_owner','public','create') then raise exception 'M79_SCHEMA_CREATE_LEFT';end if;
 if eps.cast_age_hint_span('28')<>array[28,28] or eps.cast_age_hint_span('Age 25-34')<>array[25,34] or eps.cast_age_hint_span('65+')<>array[65,110]
  or eps.cast_age_hint_span('Teen')<>array[13,17] or eps.cast_age_hint_span('mid thirties') is not null then raise exception 'M79_AGE_HINT';end if;
 select array_agg(n order by o) into names from (
   select x.n,row_number() over() o from (
    (select c.facts->>'name' n from eps.candidates c where c.archived_at is null and c.merged_into_candidate_id is null and nullif(btrim(c.facts->>'name'),'') is not null
     order by md5(c.id::text) limit 24)
    union all (select split_part(btrim(c.facts->>'name'),' ',1) from eps.candidates c where c.archived_at is null and nullif(btrim(c.facts->>'name'),'') is not null
     order by md5(c.id::text||'f') limit 6)
    union all (select overlay(btrim(c.facts->>'name') placing '' from 3 for 1) from eps.candidates c where c.archived_at is null and length(btrim(c.facts->>'name'))>8
     order by md5(c.id::text||'t') limit 6)
    union all (select a.name_ar from eps.candidate_attributes a join eps.candidates c on c.id=a.candidate_id where c.archived_at is null and nullif(btrim(a.name_ar),'') is not null
     order by md5(c.id::text||'a') limit 6)) x) y;
 if coalesce(cardinality(names),0)=0 then return;end if;
 select count(*) into diff from (
  (select b.qi,b.id,b.tier,b.tier_order,b.score,b.reason,b.missing,b.confident,b.blind from eps.cast_library_scored_batch(names) b
   except all
   select u.i::integer,s.id,s.tier,s.tier_order,s.score,s.reason,s.missing,s.confident,s.blind
   from unnest(names) with ordinality u(q,i) cross join lateral eps.cast_library_scored(jsonb_build_object('q',u.q)) s where s.tier<5)
  union all
  (select u.i::integer,s.id,s.tier,s.tier_order,s.score,s.reason,s.missing,s.confident,s.blind
   from unnest(names) with ordinality u(q,i) cross join lateral eps.cast_library_scored(jsonb_build_object('q',u.q)) s where s.tier<5
   except all
   select b.qi,b.id,b.tier,b.tier_order,b.score,b.reason,b.missing,b.confident,b.blind from eps.cast_library_scored_batch(names) b)) d;
 if diff>0 then raise exception 'M79_BATCH_DIFFERS:% rows',diff;end if;
end$m79_check$;
