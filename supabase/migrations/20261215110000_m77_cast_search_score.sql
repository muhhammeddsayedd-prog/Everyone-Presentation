-- c17 (cast search fix), m77: the Cast Library search scores every name match, says why it matched and how sure it
-- is, and shows the profiles of one person as one row. Used by the Library, the slide add-cast picker and Claude's
-- find_people / search_candidates (all read public.eps_search_candidates).
--
-- Audit 2026-12-14 (docs/audits/2026-12-14-match-names-and-library-speed.md): results were ordered by tier, then newest,
-- with no score; the consonant key let Mohamed match Mahmoud at the same tier; duplicate profiles took several rows;
-- search_match was null for every smart (tier 0-4) hit.
--
-- What changes (the rule is mirrored in packages/domain/src/name-search.ts; shared cases in
-- tests/fixtures/name-search-cases.json):
--   1. Helpers: eps.name_match_fold (same-script spelling fold), eps.name_match_wlev (edit distance where vowels cost
--      less), eps.name_match_word (typed word vs stored word: similarity, kind, strong), eps.name_match_trigrams /
--      eps.name_match_jaccard (trigram overlap, worked out here so results do not depend on pg_trgm), and
--      eps.name_match_align (word alignment: score 0-1, missing words, order, first name).
--   2. eps.candidate_name_keys gains the words of each name (English and Arabic), their folded spellings and consonant
--      keys, trigram sets, and the duplicate-group keys; kept current by eps.name_search_refresh (projection trigger,
--      plus a new trigger for a "Different person" decision or a changed supplied casting ID).
--   3. eps.candidate_duplicate_edges: profiles that are probably the same person: the same folded full name and stated
--      gender with an overlapping age band (only when at most 12 active profiles share that name), or the same supplied
--      casting ID. A profile marked "Different person" (duplicate_resolution keep_new) is never linked by name.
--   4. eps.cast_library_scored(p_search): the tiers of eps.cast_library_ranked (unchanged), plus people whose every typed
--      word has a close stored word (pg_trgm similarity when m77a is applied; otherwise the same folded spelling, start
--      or consonant key), each with a score, a reason and whether the match can be confident. Tiers: 0 exact,
--      1 starts with, 2 contains (as before), 3 every typed word found, 4 sounds like / one typo with a word missing,
--      5 other text. eps.cast_library_matches (facet counts, hidden count) returns the same people.
--   5. public.eps_search_candidates: with q, one row per duplicate group (the reviewed profile, then the one with most
--      tapes, then the newest), ordered by tier, same word order first within tier 1, score, newest; each row has
--      match {tier, score, reason, duplicate_group, confidence} and other_profiles; search_match is never null for a
--      name hit. Confidence: matched only for the top row when every typed word matched strongly in order from the
--      first name, score >= 0.85, no other person matching every word scores within 0.24, and no other person whose name
--      is stored only in the other script sounds the same on every word (two or more words); check when score >= 0.45;
--      not_found otherwise. Without q nothing changes. The cursor (v3) carries tier, order and score; v2 cursors still
--      resume. The call gets its own statement_timeout (15 s), as the m65 export calls do.
--   6. Duplicates use the same groups everywhere: possible_duplicate (eps.cast_duplicate_exists) is true when the profile
--      has a probable-duplicate edge, and eps_find_candidate_duplicates lists the profile's whole group, with why.
-- Access is unchanged: require_capability('cast.read') and library_require_internal() in eps_search_candidates, RLS on
-- every table read (the new edges table is read by the cast owner and written by the appearance owner only).
-- Rollback: a forward fix that re-creates the m76 bodies of public.eps_search_candidates (md5 742737452a1177abe070836eec36b8da),
-- eps.cast_library_matches (f7fdf842e0d41e0ccd5938e4cddbb063), eps.name_search_refresh (7348612783b52fd9e87646999a06f0a5),
-- eps.cast_duplicate_exists (a6e9e19635838f50b9ce8edc44cef5a6) and public.eps_find_candidate_duplicates (6d57d9056a2a94c50eb674da1edc03f3),
-- then drops the m77 trigger, functions, table and columns (all additive).
-- Applies after m76 (20261214120000); m77a (pg_trgm) is optional.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='20min';

do $m77_target$begin
 if current_user<>'postgres' then raise exception 'M77_TARGET_REQUIRED';end if;
 if to_regclass('eps.candidate_duplicate_edges') is not null then raise exception 'M77_ALREADY_APPLIED';end if;
 if to_regprocedure('eps.frame_zero_backfill_older(uuid,integer,integer)') is null then raise exception 'M77_M76_REQUIRED';end if;
 if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='public.eps_search_candidates(jsonb)'::regprocedure)<>'742737452a1177abe070836eec36b8da'
 then raise exception 'M77_SEARCH_CHANGED';end if;
 if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='eps.cast_library_matches(jsonb)'::regprocedure)<>'f7fdf842e0d41e0ccd5938e4cddbb063'
 then raise exception 'M77_MATCHES_CHANGED';end if;
 if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='eps.name_search_refresh(uuid)'::regprocedure)<>'7348612783b52fd9e87646999a06f0a5'
 then raise exception 'M77_REFRESH_CHANGED';end if;
 if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='eps.cast_duplicate_exists(uuid,text,text)'::regprocedure)<>'a6e9e19635838f50b9ce8edc44cef5a6'
 then raise exception 'M77_DUP_EXISTS_CHANGED';end if;
 if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='public.eps_find_candidate_duplicates(uuid)'::regprocedure)<>'6d57d9056a2a94c50eb674da1edc03f3'
 then raise exception 'M77_FIND_DUPLICATES_CHANGED';end if;
 if (select pg_get_userbyid(proowner) from pg_proc where oid='public.eps_search_candidates(jsonb)'::regprocedure)<>'eps_cast_owner'
  or (select pg_get_userbyid(proowner) from pg_proc where oid='eps.cast_library_ranked(jsonb)'::regprocedure)<>'eps_appearance_owner'
 then raise exception 'M77_OWNER_CHANGED';end if;
 if exists(select 1 from pg_roles where rolname in('eps_appearance_owner','eps_cast_owner') and rolbypassrls) then raise exception 'M77_UNEXPECTED_BYPASSRLS';end if;
end$m77_target$;

-- 1. Helpers (pure functions).
create function eps.name_match_fold(p_token text) returns text
language plpgsql immutable parallel safe set search_path='' as $$
declare k text:=coalesce(p_token,'');begin
 if k~'[ء-ي]' then
  return regexp_replace(translate(k,'ةىئؤ','هييو'),'([^0-9٠-٩])\1+','\1','g');
 end if;
 -- Egyptian transliteration: e~i, o~u, y~i, doubled letters; never one consonant for another (ph f, q k, ck k only).
 k:=replace(replace(replace(replace(replace(replace(replace(replace(replace(k,'ou','u'),'oo','u'),'ee','i'),'ei','i'),'ie','i'),'aa','a'),'ph','f'),'q','k'),'ck','k');
 k:=regexp_replace(translate(k,'eoy','iui'),'([^0-9٠-٩])\1+','\1','g');  -- doubled letters only: 133 stays 133
 if length(k)>3 and right(k,1)='h' then k:=left(k,-1);end if;
 return k;
end$$;

create function eps.name_match_bare(p_token text) returns text
language sql immutable parallel safe set search_path='' as $$
 select case when p_token~'^(al|el)[a-z]{4,}$' then substr(p_token,3)
  when p_token~'^ال[ء-ي]{3,}$' then substr(p_token,3) else p_token end
$$;

-- Edit cost: vowel substitution 0.5, vowel insert/delete 0.75, anything else 1 (vowels a i u after the fold; ا و ي).
create function eps.name_match_wlev(a text,b text) returns double precision
language plpgsql immutable parallel safe set search_path='' as $$
declare vowels text:=case when a~'[ء-ي]' or b~'[ء-ي]' then 'اوي' else 'aiu' end;
 la integer:=length(a);lb integer:=length(b);prev double precision[];cur double precision[];ins double precision[];i integer;j integer;ca text;del double precision;sub double precision;
begin
 if a=b then return 0;end if;
 ins:=array(select case when strpos(vowels,substr(b,g,1))>0 then 0.75 else 1 end::double precision from generate_series(1,lb) g order by g);
 prev:=array_fill(0::double precision,array[lb+1],array[0]);
 for j in 1..lb loop prev[j]:=prev[j-1]+ins[j];end loop;
 for i in 1..la loop
  ca:=substr(a,i,1);del:=case when strpos(vowels,ca)>0 then 0.75 else 1 end;
  cur:=array_fill(0::double precision,array[lb+1],array[0]);
  cur[0]:=prev[0]+del;
  for j in 1..lb loop
   sub:=case when ca=substr(b,j,1) then 0 when del=0.75 and ins[j]=0.75 then 0.5 else 1 end;
   cur[j]:=least(prev[j-1]+sub,prev[j]+del,cur[j-1]+ins[j]);
  end loop;
  prev:=cur;
 end loop;
 return prev[lb];
end$$;

-- A typed word against a stored word: similarity 0-1, the kind of match, and whether it is strong enough for a
-- confident match. ska/skb: consonant keys (eps.name_search_skeleton), used only across scripts.
create function eps.name_match_word(a text,b text,ska text,skb text,out sim double precision,out kind text,out strong boolean)
language plpgsql immutable parallel safe set search_path='' as $$
declare ar_a boolean;ar_b boolean;ka text;kb text;r double precision;lmax integer;begin
 sim:=0;kind:=null;strong:=false;
 if a is null or b is null or a='' or b='' then return;end if;
 if a=b or eps.name_match_bare(a)=eps.name_match_bare(b) then sim:=1;kind:='exact';strong:=true;return;end if;
 ar_a:=a~'[ء-ي]';ar_b:=b~'[ء-ي]';
 if ar_a<>ar_b then
  if ska is not null and ska=skb and length(ska)>=2 then sim:=0.6;kind:='sounds';end if;
  return;
 end if;
 ka:=eps.name_match_fold(eps.name_match_bare(a));kb:=eps.name_match_fold(eps.name_match_bare(b));
 if ka=kb then sim:=0.95;kind:='spelling';strong:=true;return;end if;
 if length(a)<=2 then
  if left(b,length(a))=a then sim:=0.4;kind:='initial';end if;
  return;
 end if;
 lmax:=greatest(length(ka),length(kb));
 -- Each letter of length difference costs at least 0.75, so a gap this large can never reach 0.7.
 if abs(length(ka)-length(kb))*75>30*lmax then r:=0;else r:=1-eps.name_match_wlev(ka,kb)/lmax;end if;
 if r>=0.88 then sim:=0.95*r;kind:='spelling';strong:=true;return;end if;
 if length(a)>=3 and left(b,length(a))=a then sim:=0.8;kind:='prefix';return;end if;
 if r>=0.7 then sim:=0.8*r;kind:='spelling';end if;
end$$;

-- Trigram sets as pg_trgm builds them for a normalised name (each word padded '  w '), so the score is the same with
-- or without the extension and in the TypeScript mirror.
create function eps.name_match_trigrams(p_text text) returns text[]
language sql immutable parallel safe set search_path='' as $$
 select coalesce(array_agg(distinct substr(w,i,3) order by substr(w,i,3)),'{}') from
  (select '  '||x||' ' w from unnest(string_to_array(coalesce(p_text,''),' ')) x where x<>'') s
  cross join lateral generate_series(1,length(w)-2) i
$$;
create function eps.name_match_jaccard(a text[],b text[]) returns double precision
language sql immutable parallel safe set search_path='' as $$
 select case when cardinality(a)=0 or cardinality(b)=0 then 0::double precision else
  x.i::double precision/(cardinality(a)+cardinality(b)-x.i) end
 from (select count(*) i from unnest(a) t where t=any(b)) x
$$;

-- Word alignment of n typed words against m stored words. sims/kinds/strongs: the n x m cells, typed word major.
-- ordered: weighted longest common subsequence (word order kept); unordered: greedy best pairs (highest similarity first,
-- ties in reading order: the earlier typed word, then the earlier stored word).
create function eps.name_match_align(n integer,m integer,sims double precision[],kinds text[],strongs boolean[],tri double precision,same boolean,
 out score double precision,out missing integer,out strong boolean,out first_strong boolean,out in_order boolean,out prefix boolean,out exact_full boolean,out used_kinds text[])
language plpgsql immutable parallel safe set search_path='' as $$
declare d double precision[];i integer;j integer;w integer:=m+1;ordered double precision;ui boolean[];uj boolean[];used integer[];tot double precision:=0;
 best double precision;bi integer;bj integer;cnt integer:=0;gaps integer:=0;extra integer;s double precision;
begin
 score:=0;missing:=n;strong:=false;first_strong:=false;in_order:=false;prefix:=false;exact_full:=false;used_kinds:='{}';
 if coalesce(n,0)=0 or coalesce(m,0)=0 then return;end if;
 d:=array_fill(0::double precision,array[(n+1)*w]);
 for i in 1..n loop for j in 1..m loop
  d[i*w+j+1]:=greatest(d[(i-1)*w+j+1],d[i*w+j],d[(i-1)*w+j]+sims[(i-1)*m+j]);
 end loop;end loop;
 ordered:=d[n*w+m+1]/n;
 ui:=array_fill(false,array[n]);uj:=array_fill(false,array[m]);used:=array_fill(0,array[n]);
 loop
  best:=0;bi:=0;bj:=0;
  for i in 1..n loop
   continue when ui[i];
   for j in 1..m loop
    continue when uj[j];
    s:=sims[(i-1)*m+j];
    if s>best then best:=s;bi:=i;bj:=j;end if;
   end loop;
  end loop;
  exit when bi=0;
  ui[bi]:=true;uj[bj]:=true;used[bi]:=bj;tot:=tot+best;cnt:=cnt+1;
  if kinds[(bi-1)*m+bj] is not null and not kinds[(bi-1)*m+bj]=any(used_kinds) then used_kinds:=used_kinds||kinds[(bi-1)*m+bj];end if;
 end loop;
 missing:=n-cnt;extra:=m-cnt;
 if missing=0 then
  strong:=true;in_order:=true;prefix:=true;
  for i in 1..n loop
   if not strongs[(i-1)*m+used[i]] then strong:=false;end if;
   if i<n and used[i]>=used[i+1] then in_order:=false;end if;
   if used[i]<>i then prefix:=false;end if;
  end loop;
  prefix:=prefix and in_order;
  if in_order then gaps:=used[n]-used[1]+1-n;end if;
  if prefix and m=n then
   exact_full:=true;
   for i in 1..n loop if kinds[(i-1)*m+i] is distinct from 'exact' then exact_full:=false;end if;end loop;
  end if;
 end if;
 first_strong:=coalesce(strongs[1],false);
 score:=0.55*tot/n+0.2*ordered+0.15*sims[1]+0.10*coalesce(tri,0)-least(0.08,0.02*extra)-0.03*gaps-case when missing=0 and not in_order then 0.1 else 0 end;
 if exact_full or same then score:=1;exact_full:=true;end if;
 score:=greatest(0::double precision,least(1::double precision,score));
end$$;

-- A typed name against one person's name and Arabic name, every word pair compared (the search compares only the
-- close words it found, which gives the same result whenever every typed word has one). English wins a tie. Same as
-- nameMatchPerson in packages/domain/src/name-search.ts (tests/db/c17/name-match.sql checks the shared cases).
create function eps.name_match_person(p_q text,p_name text,p_name_ar text,out variant text,out score double precision,out missing integer,
 out strong boolean,out first_strong boolean,out in_order boolean,out prefix boolean,out exact_full boolean,out reason text)
language plpgsql immutable parallel safe set search_path='' as $$
declare qn text:=eps.name_search_norm(p_q);typed text[]:=eps.name_search_tokens(eps.name_search_norm(p_q));typed_sk text[];v text;val text;vn text;words text[];words_sk text[];
 sims double precision[];kinds text[];strongs boolean[];w record;a record;i integer;j integer;best double precision:=-1;begin
 if cardinality(typed)=0 then return;end if;
 typed_sk:=array(select eps.name_search_skeleton(t) from unnest(typed) with ordinality u(t,o) order by o);
 foreach v in array array['en','ar'] loop
  val:=case when v='en' then p_name else p_name_ar end;vn:=eps.name_search_norm(val);words:=eps.name_search_tokens(vn);
  continue when cardinality(words)=0;
  words_sk:=array(select eps.name_search_skeleton(t) from unnest(words) with ordinality u(t,o) order by o);
  sims:='{}';kinds:='{}';strongs:='{}';
  for i in 1..cardinality(typed) loop for j in 1..cardinality(words) loop
   select * into w from eps.name_match_word(typed[i],words[j],typed_sk[i],words_sk[j]);
   sims:=sims||w.sim;kinds:=kinds||w.kind;strongs:=strongs||w.strong;
  end loop;end loop;
  select * into a from eps.name_match_align(cardinality(typed),cardinality(words),sims,kinds,strongs,
   eps.name_match_jaccard(eps.name_match_trigrams(qn),eps.name_match_trigrams(vn)),qn=vn);
  if a.score>best then
   best:=a.score;variant:=v;score:=a.score;missing:=a.missing;strong:=a.strong;first_strong:=a.first_strong;in_order:=a.in_order;prefix:=a.prefix;exact_full:=a.exact_full;
   reason:=case when a.missing>0 then null when v='ar' and qn~'[ء-ي]' then 'arabic' when 'sounds'=any(a.used_kinds) then 'sounds_like'
    when 'spelling'=any(a.used_kinds) then 'spelling' else 'exact' end;
  end if;
 end loop;
end$$;

-- 2. Name keys: the words of each name and the duplicate-group keys.
create function eps.name_match_keys(p_name text,p_name_ar text,p_gender text,p_age text,p_source_casting text,
 out en_norm text,out ar_norm text,out en_tok text[],out ar_tok text[],out en_sk text[],out ar_sk text[],
 out words text[],out word_folds text[],out word_skels text[],out en_tri text[],out ar_tri text[],out group_keys text[],out bands text[])
language plpgsql immutable parallel safe set search_path='' as $$
declare g text:=lower(btrim(coalesce(p_gender,'')));begin
 en_norm:=eps.name_search_norm(p_name);ar_norm:=eps.name_search_norm(p_name_ar);
 en_tok:=eps.name_search_tokens(en_norm);ar_tok:=eps.name_search_tokens(ar_norm);
 en_sk:=array(select eps.name_search_skeleton(t) from unnest(en_tok) with ordinality u(t,i) order by i);
 ar_sk:=array(select eps.name_search_skeleton(t) from unnest(ar_tok) with ordinality u(t,i) order by i);
 select coalesce(array_agg(t order by t collate "C"),'{}'),coalesce(array_agg(eps.name_match_fold(eps.name_match_bare(t)) order by t collate "C"),'{}'),
  coalesce(array_agg(eps.name_search_skeleton(t) order by t collate "C"),'{}')
  into words,word_folds,word_skels from (select distinct t from unnest(en_tok||ar_tok) t) d;
 en_tri:=eps.name_match_trigrams(en_norm);ar_tri:=eps.name_match_trigrams(ar_norm);
 group_keys:=array(select distinct k from (
   select 'n|'||g||'|'||array_to_string(array(select eps.name_match_fold(eps.name_match_bare(t)) from unnest(en_tok) with ordinality u(t,i) order by i),' ') k where cardinality(en_tok)>0
   union all select 'n|'||g||'|'||array_to_string(array(select eps.name_match_fold(eps.name_match_bare(t)) from unnest(ar_tok) with ordinality u(t,i) order by i),' ') where cardinality(ar_tok)>0
   union all select 'c|'||lower(btrim(p_source_casting)) where nullif(btrim(p_source_casting),'') is not null) x order by k);
 bands:=array(select distinct btrim(b) from unnest(string_to_array(coalesce(p_age,''),',')) b where btrim(b)<>'' order by 1);
end$$;

alter table eps.candidate_name_keys
 add column en_norm text,add column ar_norm text,add column en_tok text[],add column ar_tok text[],add column en_sk text[],add column ar_sk text[],
 add column words text[],add column word_folds text[],add column word_skels text[],add column en_tri text[],add column ar_tri text[],
 add column group_keys text[],add column bands text[],add column active boolean,add column keep_apart boolean;
create index candidate_name_keys_words on eps.candidate_name_keys using gin(words);
create index candidate_name_keys_groups on eps.candidate_name_keys using gin(group_keys);

-- 3. Probable duplicates (both directions), rebuilt per key.
create table eps.candidate_duplicate_edges(
 key text not null,a uuid not null references eps.candidates(id) on delete cascade,b uuid not null references eps.candidates(id) on delete cascade,
 primary key(key,a,b));
create index candidate_duplicate_edges_a on eps.candidate_duplicate_edges(a);
comment on table eps.candidate_duplicate_edges is 'c17: profiles that are probably the same person (same folded name + gender + overlapping age band in a name shared by at most 12 active profiles, or the same supplied casting ID). Derived; rebuilt by eps.cast_duplicate_edges_refresh; never facts.';
alter table eps.candidate_duplicate_edges enable row level security;alter table eps.candidate_duplicate_edges force row level security;
revoke all on eps.candidate_duplicate_edges from public,anon,authenticated,service_role;
grant select,insert,delete on eps.candidate_duplicate_edges to eps_appearance_owner;
grant select on eps.candidate_duplicate_edges to eps_cast_owner;
create policy appearance_duplicate_edges_all on eps.candidate_duplicate_edges for all to eps_appearance_owner using(true) with check(true);
create policy cast_duplicate_edges_read on eps.candidate_duplicate_edges for select to eps_cast_owner using(true);

-- Every stored name word once, with its folded spelling and consonant key: the search looks typed words up here
-- (same fold, same start, same consonant key across scripts, or trigram-close with pg_trgm) instead of in every
-- person's keys. Words are only added; a word nobody has any more finds nobody.
create table eps.name_search_vocab(word text collate "C" primary key,fold text not null,skel text not null);
create index name_search_vocab_fold on eps.name_search_vocab(fold);
create index name_search_vocab_skel on eps.name_search_vocab(skel) where skel<>'';
comment on table eps.name_search_vocab is 'c17: distinct name words of the cast (derived from eps.candidate_name_keys.words); never facts.';
alter table eps.name_search_vocab enable row level security;alter table eps.name_search_vocab force row level security;
revoke all on eps.name_search_vocab from public,anon,authenticated,service_role;
grant select,insert on eps.name_search_vocab to eps_appearance_owner;
create policy appearance_name_vocab_all on eps.name_search_vocab for all to eps_appearance_owner using(true) with check(true);
do $m77_trgm_index$begin
 if exists(select 1 from pg_extension where extname='pg_trgm') then
  execute 'create index name_search_vocab_trgm on eps.name_search_vocab using gin(fold extensions.gin_trgm_ops)';
 end if;
end$m77_trgm_index$;

create function eps.cast_duplicate_edges_refresh(p_keys text[]) returns void
language plpgsql security definer set search_path='' as $$begin
 if coalesce(cardinality(p_keys),0)=0 then return;end if;
 delete from eps.candidate_duplicate_edges e where e.key=any(p_keys);
 insert into eps.candidate_duplicate_edges(key,a,b)
 with m as (select g,k.candidate_id id,k.bands from eps.candidate_name_keys k cross join lateral unnest(k.group_keys) g
   where k.group_keys&&p_keys and g=any(p_keys) and k.active and(left(g,2)='c|' or not k.keep_apart)),
  ok as (select m.g from m group by m.g having count(*) between 2 and 12)
 select m1.g,m1.id,m2.id from m m1 join m m2 on m2.g=m1.g and m2.id<>m1.id
 where m1.g in(select ok.g from ok) and(left(m1.g,2)='c|' or m1.bands&&m2.bands)
 on conflict do nothing;
end$$;

create or replace function eps.name_search_refresh(p_candidate uuid) returns void
language plpgsql security definer set search_path='' as $$
declare old_keys text[];old_state text;new_keys text[];new_state text;begin
 select k.group_keys,concat_ws('|',k.active,k.keep_apart,array_to_string(k.bands,','))into old_keys,old_state from eps.candidate_name_keys k where k.candidate_id=p_candidate;
 insert into eps.candidate_name_keys(candidate_id,names,casting_norm,prefixes,skel_prefixes,typo,updated_at,
  en_norm,ar_norm,en_tok,ar_tok,en_sk,ar_sk,words,word_folds,word_skels,en_tri,ar_tri,group_keys,bands,active,keep_apart)
 select c.id,k.names,k.casting_norm,k.prefixes,k.skel_prefixes,k.typo,clock_timestamp(),
  x.en_norm,x.ar_norm,x.en_tok,x.ar_tok,x.en_sk,x.ar_sk,x.words,x.word_folds,x.word_skels,x.en_tri,x.ar_tri,x.group_keys,x.bands,
  c.archived_at is null and c.merged_into_candidate_id is null,coalesce(c.duplicate_resolution='keep_new',false)
 from eps.candidates c left join eps.candidate_attributes a on a.candidate_id=c.id
 cross join lateral eps.name_search_keys(c.facts->>'name',a.name_ar,c.casting_id) k
 cross join lateral eps.name_match_keys(c.facts->>'name',a.name_ar,c.facts->>'stated_gender',c.facts->>'age_or_range',c.source_casting_id) x
 where c.id=p_candidate
 on conflict(candidate_id) do update set names=excluded.names,casting_norm=excluded.casting_norm,prefixes=excluded.prefixes,
  skel_prefixes=excluded.skel_prefixes,typo=excluded.typo,updated_at=excluded.updated_at,
  en_norm=excluded.en_norm,ar_norm=excluded.ar_norm,en_tok=excluded.en_tok,ar_tok=excluded.ar_tok,en_sk=excluded.en_sk,ar_sk=excluded.ar_sk,
  words=excluded.words,word_folds=excluded.word_folds,word_skels=excluded.word_skels,en_tri=excluded.en_tri,ar_tri=excluded.ar_tri,
  group_keys=excluded.group_keys,bands=excluded.bands,active=excluded.active,keep_apart=excluded.keep_apart
 where (eps.candidate_name_keys.names,eps.candidate_name_keys.casting_norm,eps.candidate_name_keys.prefixes,eps.candidate_name_keys.skel_prefixes,eps.candidate_name_keys.typo,
   eps.candidate_name_keys.en_norm,eps.candidate_name_keys.ar_norm,eps.candidate_name_keys.group_keys,eps.candidate_name_keys.bands,eps.candidate_name_keys.active,eps.candidate_name_keys.keep_apart)
  is distinct from (excluded.names,excluded.casting_norm,excluded.prefixes,excluded.skel_prefixes,excluded.typo,
   excluded.en_norm,excluded.ar_norm,excluded.group_keys,excluded.bands,excluded.active,excluded.keep_apart);
 select k.group_keys,concat_ws('|',k.active,k.keep_apart,array_to_string(k.bands,','))into new_keys,new_state from eps.candidate_name_keys k where k.candidate_id=p_candidate;
 insert into eps.name_search_vocab(word,fold,skel)
 select x.w,x.f,x.s from eps.candidate_name_keys k cross join lateral unnest(k.words,k.word_folds,k.word_skels) x(w,f,s)
 where k.candidate_id=p_candidate on conflict do nothing;
 if old_keys is distinct from new_keys or old_state is distinct from new_state then
  perform eps.cast_duplicate_edges_refresh(array(select distinct x from unnest(coalesce(old_keys,'{}')||coalesce(new_keys,'{}')) x));
 end if;
end$$;

-- A "Different person" decision or a changed supplied casting ID does not touch the search projection.
create function eps.name_search_identity_trigger() returns trigger language plpgsql security definer set search_path='' as $$begin
 perform eps.name_search_refresh(new.id);return null;
end$$;
create trigger name_search_identity after update of duplicate_resolution,source_casting_id on eps.candidates
 for each row when(old.duplicate_resolution is distinct from new.duplicate_resolution or old.source_casting_id is distinct from new.source_casting_id)
 execute function eps.name_search_identity_trigger();

-- Backfill: every keys row in one statement, then every duplicate key once.
update eps.candidate_name_keys k set en_norm=x.en_norm,ar_norm=x.ar_norm,en_tok=x.en_tok,ar_tok=x.ar_tok,en_sk=x.en_sk,ar_sk=x.ar_sk,
 words=x.words,word_folds=x.word_folds,word_skels=x.word_skels,en_tri=x.en_tri,ar_tri=x.ar_tri,group_keys=x.group_keys,bands=x.bands,
 active=c.archived_at is null and c.merged_into_candidate_id is null,keep_apart=coalesce(c.duplicate_resolution='keep_new',false)
from eps.candidates c left join eps.candidate_attributes a on a.candidate_id=c.id
 cross join lateral eps.name_match_keys(c.facts->>'name',a.name_ar,c.facts->>'stated_gender',c.facts->>'age_or_range',c.source_casting_id) x
where c.id=k.candidate_id;
select eps.cast_duplicate_edges_refresh(array(select distinct g from eps.candidate_name_keys k cross join lateral unnest(k.group_keys) g));
insert into eps.name_search_vocab(word,fold,skel)
select distinct on(x.w) x.w,x.f,x.s from eps.candidate_name_keys k cross join lateral unnest(k.words,k.word_folds,k.word_skels) x(w,f,s) order by x.w
on conflict do nothing;
analyze eps.name_search_vocab;analyze eps.candidate_name_keys;

-- 4. The scored matcher.
create function eps.cast_library_scored(p_search jsonb)
returns table(id uuid,tier smallint,tier_order smallint,score double precision,reason text,missing integer,confident boolean,blind boolean)
language plpgsql stable security definer set search_path='' as $$
declare q text:=nullif(btrim(p_search->>'q'),'');qnorm text;toks text[];n integer;filtered boolean;close_words text:='';begin
 if q is not null then qnorm:=eps.name_search_norm(q);toks:=eps.name_search_tokens(qnorm);n:=cardinality(toks);end if;
 if q is null or coalesce(n,0) not between 1 and 8 then
  -- No q (everyone is tier 0), or no name-like words: the tiers alone.
  return query select r.id,r.tier,0::smallint,0::double precision,
   case when q is null then null when r.tier=5 then 'text' else 'casting_id' end,coalesce(n,0),false,false
   from eps.cast_library_ranked(p_search) r;
  return;
 end if;
 filtered:=exists(select 1 from unnest(array['age_or_range','stated_gender','height_measurements','language','accent','skill','city','previous_project_role','classification']) k
   where nullif(btrim(p_search->>k,E' \t\r\n'),'') is not null) or p_search?'review_status' or p_search?'facets';
 -- With pg_trgm (m77a): also stored words spelled close to a typed word (checked at call time).
 if to_regprocedure('extensions.similarity(text,text)') is not null then
  close_words:='union select w.i,v.word,v.skel from words w join eps.name_search_vocab v on v.fold operator(extensions.%) w.f and extensions.similarity(v.fold,w.f)>=0.3';
 end if;
 return query execute format($q$
 with ranked as materialized (select r.id,r.tier from eps.cast_library_ranked($1) r),
 words as materialized (select w.i::integer i,w.t,eps.name_search_skeleton(w.t) sk,eps.name_match_fold(eps.name_match_bare(w.t)) f,w.t~'[ء-ي]' ar
   from unnest($2) with ordinality w(t,i)),
 close as materialized (
   select w.i,v.word t,v.skel sk from words w join eps.name_search_vocab v on v.fold=w.f
   union select w.i,v.word,v.skel from words w join eps.name_search_vocab v on v.word>=w.t collate "C" and v.word<(w.t||chr(1114111)) collate "C"
   union select w.i,v.word,v.skel from words w join eps.name_search_vocab v on w.sk<>'' and v.skel=w.sk and v.skel<>'' and (v.word~'[ء-ي]')<>w.ar
   %s),
 near as materialized (select w.i,cl.t,s.sim,s.kind,s.strong from close cl join words w on w.i=cl.i
   cross join lateral eps.name_match_word(w.t,cl.t,w.sk,cl.sk) s where s.sim>0),
 nw as materialized (select w.i,coalesce(array_agg(nr.t) filter(where nr.t is not null),'{}') ts from words w left join near nr on nr.i=w.i group by w.i),
 cand as materialized (
  select r.id,r.tier old from ranked r
  union all
  select k.candidate_id,null::smallint from eps.candidate_name_keys k
  where k.active and k.words&&(select nw.ts from nw where nw.i=1)
   and not exists(select 1 from nw where not k.words&&nw.ts)
   and k.candidate_id not in(select r.id from ranked r)
   and exists(select 1 from eps.candidates c where c.id=k.candidate_id)
   and (not $4 or k.candidate_id in(select f.id from eps.cast_library_ranked($1-'q') f))),
 vt as (select c.id,v.var,v.j::integer j,v.t from cand c join eps.candidate_name_keys k on k.candidate_id=c.id
   cross join lateral(select 'en'::text var,e.j,e.t from unnest(k.en_tok) with ordinality e(t,j)
    union all select 'ar',e.j,e.t from unnest(k.ar_tok) with ordinality e(t,j)) v),
 cells as materialized (select vt.id,vt.var,w.i,vt.j,coalesce(nr.sim,0) sim,nr.kind,coalesce(nr.strong,false) strong
  from vt cross join words w left join near nr on nr.i=w.i and nr.t=vt.t),
 wmax as (select cells.id,cells.var,cells.i,max(cells.sim) mx,max(cells.sim) filter(where cells.j=1) first_sim from cells group by cells.id,cells.var,cells.i),
 vfull as (select wmax.id,wmax.var,min(wmax.mx)>0 full_match,count(*) filter(where wmax.mx=0) gone,avg(wmax.mx) mean_mx,
   coalesce(max(wmax.first_sim) filter(where wmax.i=1),0) first_sim from wmax group by wmax.id,wmax.var),
 mat as (select cells.id,cells.var,array_agg(cells.sim order by cells.i,cells.j) sims,array_agg(cells.kind order by cells.i,cells.j) kinds,
   array_agg(cells.strong order by cells.i,cells.j) strongs
  from cells join vfull f on f.id=cells.id and f.var=cells.var where f.full_match group by cells.id,cells.var),
 -- Every typed word has a close word in this name: the full alignment. Otherwise at least one word is missing (the row
 -- can never be confident and is never tier 3): a quicker score that only orders it among the other partial matches.
 sc as (select mat.id,mat.var,a.* from mat join eps.candidate_name_keys k on k.candidate_id=mat.id
   cross join lateral eps.name_match_align($5,case when mat.var='en' then cardinality(k.en_tok) else cardinality(k.ar_tok) end,mat.sims,mat.kinds,mat.strongs,
    eps.name_match_jaccard($6,case when mat.var='en' then k.en_tri else k.ar_tri end),$3=case when mat.var='en' then k.en_norm else k.ar_norm end) a
  union all
  select f.id,f.var,greatest(0,least(1,0.75*f.mean_mx+0.15*f.first_sim))::double precision,
   f.gone::integer,false,false,false,false,false,'{}'::text[]
  from vfull f where not f.full_match),
 best as (select distinct on(sc.id) sc.* from sc order by sc.id,sc.score desc,sc.var='ar')
 -- Scores are rounded to 6 places so they survive the cursor's JSON round trip exactly.
 select c.id,t.tier,(case when t.tier=1 and not coalesce(b.in_order,false) then 1 else 0 end)::smallint,round(coalesce(b.score,0)::numeric,6)::double precision,
  case when t.tier=5 then 'text'
   when k.casting_norm<>'' and strpos(k.casting_norm,$3)>0 and coalesce(b.missing,$5)>0 then 'casting_id'
   when coalesce(b.missing,$5)>0 then case when t.tier in(3,4) then 'sounds_like' else 'text' end
   when b.var='ar' and $3~'[ء-ي]' then 'arabic'
   when 'sounds'=any(b.used_kinds) then 'sounds_like'
   when 'spelling'=any(b.used_kinds) then 'spelling'
   else 'exact' end,
  coalesce(b.missing,$5),
  coalesce(t.tier<5 and b.strong and b.first_strong and(b.exact_full or b.prefix) and b.score>=0.85,false),
  -- blind: every typed word (two or more) sounds the same, but this person's name is stored only in the other script,
  -- so a different spelling cannot rule them out.
  coalesce(b.missing,$5)=0 and $5>=2 and case when $3~'[ء-ي]' then not exists(select 1 from unnest(k.words) x where x~'[ء-ي]')
   else not exists(select 1 from unnest(k.words) x where x~'[a-z]') end
 from cand c left join best b on b.id=c.id left join eps.candidate_name_keys k on k.candidate_id=c.id
 cross join lateral(select (case when c.old<=2 then c.old when b.missing=0 then 3 when c.old in(3,4) then 4 when c.old=5 then 5 end)::smallint tier) t
 where t.tier is not null
 $q$,close_words) using p_search,toks,qnorm,filtered,n,eps.name_match_trigrams(qnorm);
end$$;

-- The same people for facet counts and the role filter's hidden count.
create or replace function eps.cast_library_matches(p_search jsonb) returns setof uuid language sql stable security definer set search_path='' as $$
 select r.id from eps.cast_library_scored(p_search) r
$$;

-- 5. Cursor v3: tier, order and score as well; v2 cursors (from before m77) still decode.
create function eps.cast_cursor_encode3(p_tier smallint,p_order smallint,p_score double precision,p_created timestamptz,p_id uuid,p_query text) returns text
language sql stable set search_path='' as $$
 select translate(encode(convert_to(jsonb_build_object('v',3,'t',p_tier,'o',p_order,'s',p_score,'c',p_created,'i',p_id,
  'q',left(encode(sha256(convert_to(p_query,'UTF8')),'hex'),32))::text,'UTF8'),'base64'),E'\n','')
$$;
create function eps.cast_cursor_decode3(p_cursor text,p_query text,out version integer,out tier smallint,out tier_order smallint,out score double precision,
 out created_at timestamptz,out last_id uuid) returns record
language plpgsql stable set search_path='' as $$
declare value jsonb;begin
 if p_cursor is null or p_cursor='' then return;end if;
 begin
  if length(p_cursor)>1000 then raise exception 'cursor too long';end if;
  value:=convert_from(decode(p_cursor,'base64'),'UTF8')::jsonb;
  if jsonb_typeof(value)<>'object' or jsonb_typeof(value->'c')<>'string' or jsonb_typeof(value->'i')<>'string' or jsonb_typeof(value->'q')<>'string' then raise exception 'cursor shape';end if;
  if value->'v'='2'::jsonb and (select count(*) from jsonb_object_keys(value))=4 then version:=2;
  elsif value->'v'='3'::jsonb and (select count(*) from jsonb_object_keys(value))=7 and jsonb_typeof(value->'t')='number' and jsonb_typeof(value->'o')='number' and jsonb_typeof(value->'s')='number' then
   version:=3;tier:=(value->>'t')::smallint;tier_order:=(value->>'o')::smallint;score:=(value->>'s')::double precision;
  else raise exception 'cursor version';end if;
  created_at:=(value->>'c')::timestamptz;last_id:=(value->>'i')::uuid;
 exception when others then created_at:=null;last_id:=null;
 end;
 if created_at is null or last_id is null then perform eps.fail('INVALID_CURSOR','This page link is from an older list. Reload the list from the start.',400);end if;
 if value->>'q' is distinct from left(encode(sha256(convert_to(p_query,'UTF8')),'hex'),32) then
  perform eps.fail('INVALID_CURSOR','This page link belongs to different filters. Reload the list from the start.',400);end if;
end$$;

-- 6. The search (validation, role filters and response rows as in m76; the page and the match details are new).
create or replace function public.eps_search_candidates(p_search jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare key text; maximum integer; cur record; fingerprint text; ws uuid; result jsonb[]; last_row jsonb; base jsonb; role_filters jsonb; any_roles jsonb; show_all boolean; filtering boolean; narrowing boolean; any_narrows boolean:=false; fit_ids uuid[]; fit_genders text[]; fit_pages text[]; fit_fields jsonb; fit_quick boolean; hidden bigint; extra jsonb:='{}'::jsonb; exact_only boolean; with_age boolean; has_q boolean; begin
 perform eps.require_capability('cast.read');perform eps.library_require_internal();
 perform eps.check_input(p_search,array['q','cursor','limit','include_unknown','review_status','workspace_id','age_or_range','stated_gender','height_measurements','language','accent','skill','city','previous_project_role','classification','facets','facet_include_unknown','role_id','fits_any_role','show_all','exact_age_only','age_reliability']);
 if p_search?'facet_include_unknown' and jsonb_typeof(p_search->'facet_include_unknown')<>'boolean' then perform eps.fail('INVALID_REQUEST','Invalid facet filter.',400); end if;
 if p_search?'facets' then perform eps.appearance_filters(jsonb_build_object('facets',p_search->'facets')); end if;
 if octet_length(p_search::text)>10000 then perform eps.fail('INVALID_REQUEST','Search exceeds the request bound.',400); end if;
 foreach key in array array['q','cursor','workspace_id','age_or_range','stated_gender','height_measurements','language','accent','skill','city','previous_project_role','classification','role_id'] loop
  if p_search?key and (jsonb_typeof(p_search->key)<>'string' or length(p_search->>key)>case when key='cursor' then 4000 else 500 end) then perform eps.fail('INVALID_REQUEST','Invalid search text.',400); end if;
 end loop;
 if p_search?'include_unknown' and jsonb_typeof(p_search->'include_unknown')<>'boolean' or p_search?'review_status' and p_search->>'review_status' not in('reviewed','unreviewed') then perform eps.fail('INVALID_REQUEST','Invalid search filter.',400); end if;
 if p_search?'fits_any_role' and jsonb_typeof(p_search->'fits_any_role')<>'boolean' or p_search?'show_all' and jsonb_typeof(p_search->'show_all')<>'boolean' then perform eps.fail('INVALID_REQUEST','Invalid role filter.',400); end if;
 if p_search?'exact_age_only' and jsonb_typeof(p_search->'exact_age_only')<>'boolean' or p_search?'age_reliability' and jsonb_typeof(p_search->'age_reliability')<>'boolean' then perform eps.fail('INVALID_REQUEST','Invalid age filter.',400); end if;
 exact_only:=coalesce((p_search->>'exact_age_only')::boolean,false); with_age:=exact_only or coalesce((p_search->>'age_reliability')::boolean,false);
 if p_search?'limit' and (jsonb_typeof(p_search->'limit')<>'number' or (p_search->>'limit')!~'^[1-9][0-9]{0,2}$') then perform eps.fail('INVALID_REQUEST','Invalid page size.',400); end if;
 maximum:=coalesce((p_search->>'limit')::integer,25); if maximum not between 1 and 100 then perform eps.fail('INVALID_REQUEST','Invalid page size.',400); end if;
 if p_search?'workspace_id' then ws:=eps.input_uuid(p_search->>'workspace_id');
  if not eps.cast_workspace_scope(ws,false) then perform eps.fail('RESOURCE_NOT_FOUND','Workspace not found.',404); end if;
 end if;
 base:=p_search-'role_id'-'fits_any_role'-'show_all'-'exact_age_only'-'age_reliability'; show_all:=coalesce((p_search->>'show_all')::boolean,false);
 has_q:=nullif(btrim(base->>'q'),'') is not null;
 filtering:=p_search?'role_id' or coalesce((p_search->>'fits_any_role')::boolean,false);
 if filtering and ws is null then perform eps.fail('INVALID_REQUEST','Role filters need workspace_id.',400); end if;
 if p_search?'role_id' then
  select r.cast_filters into role_filters from eps.roles r where r.id=eps.input_uuid(p_search->>'role_id') and r.workspace_id=ws and r.archived_at is null;
  if not found then perform eps.fail('RESOURCE_NOT_FOUND','Active role not found in this project.',404); end if;
 end if;
 if coalesce((p_search->>'fits_any_role')::boolean,false) then
  select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'f',r.cast_filters) order by r.sort_order,r.id),'[]'::jsonb) into any_roles from eps.roles r where r.workspace_id=ws and r.archived_at is null;
  -- "Fits an open role" narrows only when every open role has filters (a role without filters fits everyone).
  any_narrows:=exists(select 1 from jsonb_array_elements(any_roles) r where r->'f'<>'{}'::jsonb) and not exists(select 1 from jsonb_array_elements(any_roles) r where r->'f'='{}'::jsonb);
 end if;
 narrowing:=filtering and(coalesce(role_filters,'{}'::jsonb)<>'{}'::jsonb or any_narrows);
 if narrowing and not show_all then
  -- c15: gender and playing age as plain conditions first (eps.role_fit_quick refuses the same rows).
  if jsonb_typeof(role_filters->'gender')='array' then fit_genders:=array(select jsonb_array_elements_text(role_filters->'gender'));end if;
  if jsonb_typeof(role_filters->'playing_age')='array' then fit_pages:=array(select jsonb_array_elements_text(role_filters->'playing_age'));end if;
  fit_fields:=(select coalesce(jsonb_agg(jsonb_build_array(x->>'key',x->>'kind') order by n),'[]'::jsonb)
   from jsonb_array_elements(eps.role_filters_registry()->'fields') with ordinality r(x,n) where coalesce(role_filters,'{}'::jsonb)?(x->>'key'));
  -- role_fit_quick tests gender, playing age and age; without an age filter the plain conditions above are that test.
  fit_quick:=role_filters?'age' or role_filters?'gender' and jsonb_typeof(role_filters->'gender')<>'array'
   or role_filters?'playing_age' and jsonb_typeof(role_filters->'playing_age')<>'array';
  select coalesce(array_agg(v.candidate_id),'{}') into fit_ids from eps.candidate_fit_values v
   where (fit_genders is null or coalesce(v.vals->>'gender'=any(fit_genders),false))
    and (fit_pages is null or coalesce((v.vals->'playing_age')?|fit_pages,false))
    and (fit_quick is false or eps.role_fit_quick(v.vals,role_filters))
    and(coalesce(role_filters,'{}'::jsonb)='{}'::jsonb or eps.role_fits(v.vals,role_filters,fit_fields))
    and(not any_narrows or exists(select 1 from jsonb_array_elements(any_roles) r where eps.role_fit_quick(v.vals,r->'f') and(eps.role_cast_fit(v.vals,r->'f')->>'fits')::boolean));
 end if;
 fingerprint:=encode(sha256(convert_to((p_search-'cursor'-'limit')::text,'UTF8')),'hex');
 select null::integer version,null::smallint tier,null::smallint tier_order,null::double precision score,null::timestamptz created_at,null::uuid last_id into cur;
 if p_search?'cursor' and p_search->>'cursor'<>'' then select * into cur from eps.cast_cursor_decode3(p_search->>'cursor',fingerprint); end if;
 -- c17: one row per person (probable duplicate profiles fold into their representative), best match first.
 with recursive scored as materialized (select s.* from eps.cast_library_scored(base) s),
 act as materialized (
  select s.id,s.tier,s.tier_order,s.score,s.reason,s.missing,s.confident,s.blind,candidate.created_at
  from scored s join eps.candidates candidate on candidate.id=s.id
  where candidate.archived_at is null and candidate.merged_into_candidate_id is null
   and (not narrowing or show_all or candidate.id in(select unnest(fit_ids)))
   and (not exact_only or candidate.id in(select v.candidate_id from eps.candidate_fit_values v where eps.search_age_exact(v.vals) and eps.search_age_reliability(v.vals)->>'age_kind'='exact'))),
 comp(seed,node) as (
  select act.id,act.id from act where has_q
  union
  select comp.seed,e.b from comp join eps.candidate_duplicate_edges e on e.a=comp.node),
 grp as materialized (select comp.seed id,(array_agg(comp.node order by comp.node))[1] gid,array_agg(comp.node order by comp.node) members from comp group by comp.seed),
 ranked_rows as materialized (
  select act.*,coalesce(grp.gid,act.id) gid,coalesce(grp.members,array[act.id]) members,
   row_number() over(partition by coalesce(grp.gid,act.id) order by act.tier,act.tier_order,act.score desc,act.created_at desc,act.id desc) best_n,
   bool_or(act.blind) over(partition by coalesce(grp.gid,act.id)) group_blind
  from act left join grp on grp.id=act.id),
 grouped as materialized (
  -- A one-person group is its own representative; only groups of two or more pick one (reviewed, most tapes, newest).
  select b.gid,b.tier,b.tier_order,b.score,b.reason,b.missing,b.confident,b.members,coalesce(rep.id,b.id) rep_id,coalesce(rep.created_at,b.created_at) rep_created,
   b.group_blind blind
  from ranked_rows b
  left join lateral(select r.id,r.created_at from ranked_rows r join eps.candidates c on c.id=r.id where cardinality(b.members)>1 and r.gid=b.gid
   order by eps.cast_is_reviewed(c) desc,(select count(*) from eps.candidate_media m where m.candidate_id=r.id and m.duplicate_of_media_id is null) desc,r.created_at desc,r.id desc limit 1) rep on true
  where b.best_n=1),
 ordered as materialized (select g.*,row_number() over(order by g.tier,g.tier_order,g.score desc,g.rep_created desc,g.rep_id desc) pos from grouped g),
 top as (select o.* from ordered o where o.pos=1),
 top_ok as (select coalesce((select top.confident and not exists(select 1 from ordered o where o.pos>1 and o.missing=0 and(top.score-o.score<0.24 or o.blind)) from top),false) ok),
 resume as (select coalesce(case when cur.version=3 then cur.tier end,(select o.tier from ordered o where o.rep_id=cur.last_id),5::smallint) t,
   coalesce(case when cur.version=3 then cur.tier_order end,(select o.tier_order from ordered o where o.rep_id=cur.last_id),0::smallint) o,
   coalesce(case when cur.version=3 then cur.score end,(select o.score from ordered o where o.rep_id=cur.last_id),2::double precision) s),
 page as (
  select o.* from ordered o cross join resume
  where cur.last_id is null or (o.tier,o.tier_order,-o.score)>(resume.t,resume.o,-resume.s)
   or (o.tier,o.tier_order,-o.score)=(resume.t,resume.o,-resume.s) and (o.rep_created,o.rep_id)<(cur.created_at,cur.last_id)
  order by o.pos limit maximum+1),
 active as (select eps.candidate_scans_active(array(select page.rep_id from page)) ids)
 select array_agg(eps.cast_library_dto(page.rep_id,
     coalesce(eps.cast_search_match(c.facts,base),case when has_q then eps.cast_search_match(c.facts,base-'q') end),ws,page.rep_id=any(active.ids))
   ||case when has_q then jsonb_build_object(
     'match',jsonb_build_object('tier',page.tier,'score',round(page.score::numeric,3),'reason',page.reason,
      'duplicate_group',case when cardinality(page.members)>1 then page.gid end,
      'confidence',case when page.pos=1 and top_ok.ok then 'matched' when page.tier<5 and page.score>=0.45 then 'check' else 'not_found' end),
     'other_profiles',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'name',o.name) order by o.id) from (select c.id,c.facts->'name' as name
      from eps.candidates c where c.id=any(page.members) and c.id<>page.rep_id and c.archived_at is null and c.merged_into_candidate_id is null
      order by c.id limit 50) o),'[]'::jsonb))
    else '{}'::jsonb end
   ||case when p_search?'role_id' then jsonb_build_object('role_fit',eps.role_cast_fit((select f.vals from eps.candidate_fit_values f where f.candidate_id=page.rep_id),role_filters)) else '{}'::jsonb end
   ||case when any_roles is not null then jsonb_build_object('fitting_role_ids',coalesce((select jsonb_agg(r->'id') from jsonb_array_elements(any_roles) r
      where r->'f'='{}'::jsonb or (eps.role_cast_fit((select f.vals from eps.candidate_fit_values f where f.candidate_id=page.rep_id),r->'f')->>'fits')::boolean),'[]'::jsonb)) else '{}'::jsonb end
   ||case when with_age then eps.search_age_reliability((select f.vals from eps.candidate_fit_values f where f.candidate_id=page.rep_id)) else '{}'::jsonb end
   ||jsonb_build_object('_k',jsonb_build_array(page.tier,page.tier_order,page.score,page.rep_created,page.rep_id))
   order by page.pos) into result
 from page join eps.candidates c on c.id=page.rep_id cross join active cross join top_ok;
 if filtering then
  if not show_all and cur.last_id is null then
   if narrowing then
    select count(*) into hidden from eps.candidates candidate where candidate.archived_at is null and candidate.merged_into_candidate_id is null
     and candidate.id in(select eps.cast_library_matches(base)) and candidate.id not in(select unnest(fit_ids))
     and (not exact_only or candidate.id in(select v.candidate_id from eps.candidate_fit_values v where eps.search_age_exact(v.vals) and eps.search_age_reliability(v.vals)->>'age_kind'='exact'));
   else hidden:=0;
   end if;
  end if;
  extra:=jsonb_build_object('role_filter',jsonb_build_object('hidden_count',hidden,'show_all',show_all));
 end if;
 if cardinality(result)>maximum then last_row:=result[maximum]->'_k';end if;
 return jsonb_build_object('data',coalesce((select jsonb_agg(x-'_k' order by n) from unnest(result[1:maximum]) with ordinality u(x,n)),'[]'::jsonb),
  'page',jsonb_build_object('next_cursor',case when last_row is not null then eps.cast_cursor_encode3((last_row->>0)::smallint,(last_row->>1)::smallint,
   (last_row->>2)::double precision,(last_row->>3)::timestamptz,(last_row->>4)::uuid,fingerprint) end))||extra;
end $$;

-- 6b. Duplicates: the same groups as the search. An edge joins two active profiles (not kept apart) with the same folded
-- name, the same gender and an overlapping age band, or the same supplied casting ID (see section 3). Signature,
-- owner and grants are unchanged; p_name and p_source_casting_id are no longer needed (the edges already hold them).
create or replace function eps.cast_duplicate_exists(p_id uuid,p_name text,p_source_casting_id text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from eps.candidate_duplicate_edges e where e.a=p_id)
$$;

create or replace function public.eps_find_candidate_duplicates(p_candidate_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare candidate eps.candidates;begin
 perform eps.require_capability('cast.read');select * into candidate from eps.candidates where id=p_candidate_id;
 if not found then perform eps.fail('RESOURCE_NOT_FOUND','Library profile not found.',404);end if;
 if candidate.archived_at is not null or candidate.merged_into_candidate_id is not null then return '[]'::jsonb;end if;
 -- The whole group (edges both ways, so a walk from the profile reaches everyone linked through others too).
 return coalesce((with recursive grp(id) as (select p_candidate_id union select e.b from eps.candidate_duplicate_edges e join grp on e.a=grp.id)
  select jsonb_agg(jsonb_build_object('candidate_id',other.id,'display_name',other.facts->'name','match_reasons',
    coalesce((select jsonb_agg(distinct case when left(e.key,2)='c|' then 'Same supplied casting ID; explicit identity choice required'
       else 'Same name, gender and age band; explicit identity choice required' end)
     from eps.candidate_duplicate_edges e where e.a=p_candidate_id and e.b=other.id),
     jsonb_build_array('Matches another profile in this group; explicit identity choice required'))) order by other.id)
  from grp join eps.candidates other on other.id=grp.id
  where other.id<>p_candidate_id and other.archived_at is null and other.merged_into_candidate_id is null),'[]'::jsonb);
end $$;

-- 7. Owners, grants, time budget (the owners get CREATE on eps only for the ownership change).
grant create on schema eps to eps_appearance_owner,eps_cast_owner;
do $m77_owner$declare r text;begin
 foreach r in array array['eps.name_match_fold(text)','eps.name_match_bare(text)','eps.name_match_wlev(text,text)','eps.name_match_word(text,text,text,text)',
   'eps.name_match_trigrams(text)','eps.name_match_jaccard(text[],text[])','eps.name_match_align(integer,integer,double precision[],text[],boolean[],double precision,boolean)',
   'eps.name_match_keys(text,text,text,text,text)','eps.name_match_person(text,text,text)'] loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',r);
  execute format('grant execute on function %s to eps_appearance_owner,eps_cast_owner',r);
 end loop;
 foreach r in array array['eps.cast_duplicate_edges_refresh(text[])','eps.cast_library_scored(jsonb)','eps.name_search_identity_trigger()'] loop
  execute format('alter function %s owner to eps_appearance_owner',r);
  execute format('revoke all on function %s from public,anon,authenticated,service_role',r);
 end loop;
 foreach r in array array['eps.cast_cursor_encode3(smallint,smallint,double precision,timestamptz,uuid,text)','eps.cast_cursor_decode3(text,text)'] loop
  execute format('alter function %s owner to eps_cast_owner',r);
  execute format('revoke all on function %s from public,anon,authenticated,service_role',r);
 end loop;
end$m77_owner$;
revoke create on schema eps from eps_appearance_owner,eps_cast_owner;
grant execute on function eps.cast_library_scored(jsonb) to eps_cast_owner;
grant select on eps.name_search_vocab to eps_cast_owner;
create policy cast_name_vocab_read on eps.name_search_vocab for select to eps_cast_owner using(true);
grant execute on function eps.cast_duplicate_edges_refresh(text[]) to eps_appearance_owner;
alter function public.eps_search_candidates(jsonb) set statement_timeout='15s';

do $m77_check$begin
 if (select pg_get_userbyid(proowner) from pg_proc where oid='public.eps_search_candidates(jsonb)'::regprocedure)<>'eps_cast_owner'
  or (select pg_get_userbyid(proowner) from pg_proc where oid='eps.cast_library_matches(jsonb)'::regprocedure)<>'eps_appearance_owner'
  or (select pg_get_userbyid(proowner) from pg_proc where oid='eps.name_search_refresh(uuid)'::regprocedure)<>'eps_appearance_owner'
 then raise exception 'M77_OWNER_LOST';end if;
 if (select pg_get_userbyid(proowner) from pg_proc where oid='eps.cast_duplicate_exists(uuid,text,text)'::regprocedure)<>'eps_appearance_owner'
  or (select pg_get_userbyid(proowner) from pg_proc where oid='public.eps_find_candidate_duplicates(uuid)'::regprocedure)<>'eps_cast_owner'
 then raise exception 'M77_DUP_OWNER_LOST';end if;
 if not exists(select 1 from pg_proc where oid='public.eps_search_candidates(jsonb)'::regprocedure and exists(select 1 from unnest(proconfig) c where c like 'statement_timeout=%'))
 then raise exception 'M77_BUDGET_NOT_SET';end if;
 if has_table_privilege('authenticated','eps.candidate_duplicate_edges','select') then raise exception 'M77_TABLE_GRANTS';end if;
 if has_schema_privilege('eps_appearance_owner','eps','create') or has_schema_privilege('eps_cast_owner','eps','create') then raise exception 'M77_SCHEMA_CREATE_LEFT';end if;
 if exists(select 1 from eps.candidate_name_keys where words is null or group_keys is null or active is null) then raise exception 'M77_BACKFILL_INCOMPLETE';end if;
end$m77_check$;
