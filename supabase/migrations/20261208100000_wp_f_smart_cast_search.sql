-- wp_f (package F, smart cast search): Cast Library search finds people from Arabic or English, a partial name, a typo
-- or another spelling (Mohamed / Muhammad / محمد), and lists the best matches first. Used by the Library, the slide
-- add-cast picker and Claude's find_people (all read public.eps_search_candidates).
--
-- What changes:
--   * eps.candidate_name_keys: per person, search keys derived from the name, the Arabic name and the casting ID
--     (never stored as facts): normalised names, every word prefix, a cross-script "sounds like" key per word and its
--     prefixes, and one-edit typo keys. GIN indexes on the arrays. Kept current by a trigger on
--     eps.candidate_search_projection, which every candidate/profile/archive change already refreshes (as m38 does).
--   * eps.name_search_* helpers: the same rules as packages/domain/src/name-search.ts (shared cases in
--     tests/fixtures/name-search-cases.json; tests/db/wp-f/smart-search.sql checks both agree).
--   * eps.name_search_aliases: skeleton aliases the folding cannot join (Mohd → Mohamed, Joseph → Youssef). Changing it
--     rebuilds every person's keys.
--   * eps.cast_library_ranked(p_search): the Library matcher with a tier per person: 0 exact name or casting ID,
--     1 starts with, 2 contains, 3 sounds like, 4 one typo, 5 any other match the Library already made (other profile
--     text, tags). Nobody the old matcher found is lost: the old text test is tier 5. Without q every tier is 0.
--   * eps.cast_library_matches(p_search) (facet counts, hidden_count) now returns the ranked ids, so counts agree with
--     the list.
--   * public.eps_search_candidates: the m67 body, ordered by tier, then newest. The cursor keeps its format: the tier of
--     the cursor row is looked up again (it is a function of the row and the search, which the cursor fingerprint pins).
--     Response rows are unchanged (no new keys), so web releases already serving keep working.
-- No extension is installed or required (pg_trgm is not installed on the canonical database).
-- Additive: two tables, helpers and one new function; two function bodies replaced in place (pinned by md5); owners
-- and grants kept and re-checked. Applies after m67 (cast search) and m68.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='20min';

do $wpf_target$begin
 if current_user<>'postgres' then raise exception 'WPF_TARGET_REQUIRED';end if;
 if to_regclass('eps.candidate_name_keys') is not null then raise exception 'WPF_ALREADY_APPLIED';end if;
 if to_regprocedure('eps.search_age_reliability(jsonb)') is null then raise exception 'WPF_REQUIRES_M67';end if;
 if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='public.eps_search_candidates(jsonb)'::regprocedure)<>'50b14e89322d49510b2a817efa9afb58'
 then raise exception 'WPF_SEARCH_CHANGED';end if;
 if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='eps.cast_library_matches(jsonb)'::regprocedure)<>'2b65a5dbe0e381fe25f7069c77bb7954'
 then raise exception 'WPF_MATCHER_CHANGED';end if;
 if has_schema_privilege('eps_appearance_owner','eps','create') then raise exception 'WPF_UNEXPECTED_SCHEMA_PRIVILEGE';end if;
end$wpf_target$;

-- 1. Normalisation and keys (immutable helpers; same rules as name-search.ts).
create function eps.name_search_norm(p_text text) returns text language sql immutable parallel safe set search_path='' as $$
 select btrim(regexp_replace(regexp_replace(
  translate(lower(normalize(coalesce(p_text,''),NFKD)),'ٱىةکیøłđıß٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹','ايهكيoldis01234567890123456789'),
  '[̀-ًͯ-ٰٟـء''’‘`ʿʾ]','','g'),
  '[^a-z0-9ء-ي]+',' ','g'))$$;

create function eps.name_search_tokens(p_norm text) returns text[] language plpgsql immutable parallel safe set search_path='' as $$
declare word text;result text[]:='{}';m text[];n integer;begin
 foreach word in array string_to_array(coalesce(p_norm,''),' ') loop
  n:=cardinality(result);
  if word='' or word=any(array['al','el','ul','il','ال']) then continue;end if;
  if word~'^abd(el|ul|al|il)$' then result:=result||'abd'::text;continue;end if;
  m:=regexp_match(word,'^abd(?:el|ul|al|il)?([a-z]{3,})$');
  if m is not null and m[1]!~'^[aeiu]?l?lah?$' then result:=result||array['abd',m[1]];continue;end if;
  m:=regexp_match(word,'^عبد(?:ال)?([ء-ي]{3,})$');
  if m is not null and m[1]!~'^ا?ل?له$' then result:=result||array['عبد',m[1]];continue;end if;
  if word~'^(allah|ullah|alla|ulla)$' and n>0 and result[n]='abd' then result[n]:='abd'||word;continue;end if;
  if word~'^(الله|لله)$' and n>0 and result[n]='عبد' then result[n]:='عبد'||word;continue;end if;
  result:=result||word;
 end loop;
 return result;
end$$;

create function eps.name_search_variants(p_tokens text[]) returns text[] language sql immutable parallel safe set search_path='' as $$
 select array(select distinct v from(
  select t v from unnest(coalesce(p_tokens,'{}')) t
  union all select (regexp_match(t,'^(?:al|el)([a-z]{4,})$'))[1] from unnest(coalesce(p_tokens,'{}')) t
  union all select (regexp_match(t,'^ال([ء-ي]{3,})$'))[1] from unnest(coalesce(p_tokens,'{}')) t) x where v is not null)$$;

create function eps.name_search_skeleton(p_token text) returns text language plpgsql immutable parallel safe set search_path='' as $$
declare arabic boolean;source text;cls text;result text:='';previous text:='-';first boolean:=true;i integer;begin
 if p_token is null or p_token='' or p_token~'^[0-9]+$' then return '';end if;
 arabic:=p_token~'[ء-ي]';
 if arabic then
  source:=replace(regexp_replace(p_token,'^ال(?=[ء-ي]{3,}$)',''),'لله','له');
  -- Arabic letters outside the table (rare forms) count as vowels, as in name-search.ts.
  source:=regexp_replace(translate(regexp_replace(source,'[^ء-ي]','-','g'),'اعبتثجحخدذرزسشصضطظغفقكلمنهوي','--bttjhxdzrzsssdtzgfkklmnhwy'),'[^a-z-]','-','g');
 else
  source:=regexp_replace(p_token,'^(?:al|el)(?=[a-z]{4,}$)','');
  source:=replace(replace(replace(replace(replace(replace(replace(replace(source,'kh','x'),'gh','G'),'sh','s'),'ch','s'),'th','t'),'dh','d'),'ph','f'),'ck','k');
  source:=translate(regexp_replace(source,'[^a-zG2-9]','-','g'),'aeioubcdfghjklmnpqrstvwxyzG23456789','-----bkdfjhjklmnbkrstfwxyzg---xthgs');
 end if;
 for i in 1..length(source) loop
  cls:=substr(source,i,1);
  if cls in('w','y') and not first then cls:='-';end if;
  first:=false;
  if cls<>'-' and(arabic or cls<>previous) then result:=result||cls;end if;
  previous:=cls;
 end loop;
 if length(result)>1 and right(result,1)='h' then result:=left(result,-1);end if;
 return result;
end$$;

create function eps.name_search_deletes(p_skeleton text) returns text[] language sql immutable parallel safe set search_path='' as $$
 select case when length(coalesce(p_skeleton,''))<3 then '{}'::text[]
  else array(select left(p_skeleton,i-1)||substr(p_skeleton,i+1) from generate_series(1,length(p_skeleton)) i order by i) end$$;

-- One-typo keys (see typoStoredKeys / typoQueryKeys): the two sets overlap only when the skeletons are one edit apart.
create function eps.name_search_typo_stored(p_skeleton text) returns text[] language sql immutable parallel safe set search_path='' as $$
 select case when length(coalesce(p_skeleton,''))<3 then '{}'::text[] else array['s:'||p_skeleton]
  ||case when length(p_skeleton)>=5 then array(select 'd:'||d from unnest(eps.name_search_deletes(p_skeleton)) d) else '{}'::text[] end
  ||array(select 'p:'||(i-1)||':'||d from unnest(eps.name_search_deletes(p_skeleton)) with ordinality x(d,i)) end$$;
create function eps.name_search_typo_query(p_skeleton text) returns text[] language sql immutable parallel safe set search_path='' as $$
 select case when length(coalesce(p_skeleton,''))<3 then '{}'::text[] else array['d:'||p_skeleton]
  ||case when length(p_skeleton)>=5 then array(select 's:'||d from unnest(eps.name_search_deletes(p_skeleton)) d) else '{}'::text[] end
  ||array(select 'p:'||(i-1)||':'||d from unnest(eps.name_search_deletes(p_skeleton)) with ordinality x(d,i)) end$$;
-- Stored sound keys: each whole key as =<key>, and its prefixes of three classes or more (see skeletonLookup).
create function eps.name_search_skel_prefixes(p_skeleton text) returns text[] language sql immutable parallel safe set search_path='' as $$
 select case when length(coalesce(p_skeleton,''))=0 then '{}'::text[]
  else array['='||p_skeleton]||array(select left(p_skeleton,n) from generate_series(3,length(p_skeleton)) n order by n) end$$;
create function eps.name_search_lookup(p_skeleton text) returns text language sql immutable parallel safe set search_path='' as $$
 select case when p_skeleton is null then null when length(p_skeleton)>=3 then p_skeleton else '='||p_skeleton end$$;

-- Aliases between skeletons (lower-case consonant classes). Staff may add rows; any change rebuilds every key.
create table eps.name_search_aliases(
 alias text primary key check(alias~'^[bdfghjklmnrstwxyz]{2,12}$'),
 canonical text not null check(canonical~'^[bdfghjklmnrstwxyz]{2,12}$' and canonical<>alias),
 note text check(note is null or length(note)<=200),
 created_at timestamptz not null default clock_timestamp());
insert into eps.name_search_aliases(alias,canonical,note) values
 ('mhd','mhmd','Mohd, Mhd → Mohamed'),('jsf','ysf','Joseph → Youssef'),('bjrhm','brhm','Abraham variants → Ibrahim'),
 ('brm','brhm','Ibram → Ibrahim'),('jsmn','ysmn','Jasmine → Yasmin'),('mrm','mrym','Mariam / Maryam (Latin m-r-m) → مريم');
comment on table eps.name_search_aliases is 'Skeleton aliases for the smart cast search (package F); built-in rows mirror NAME_SEARCH_ALIASES in name-search.ts.';

create function eps.name_search_alias(p_skeleton text) returns text language sql stable parallel safe set search_path='' as $$
 select a.canonical from eps.name_search_aliases a where a.alias=p_skeleton$$;

-- Keys for one person (same as nameKeys in name-search.ts). names = '|' || each normalised name || '|'.
create function eps.name_search_keys(p_name text,p_name_ar text,p_casting_id text,
 out names text,out casting_norm text,out prefixes text[],out skel_prefixes text[],out typo text[]) language plpgsql stable set search_path='' as $$
declare first_name text:=eps.name_search_norm(p_name);second_name text:=eps.name_search_norm(p_name_ar);full_names text[]:='{}';
 token text;skeleton text;alias_skel text;pre text[]:='{}';skel text[]:='{}';typos text[]:='{}';begin
 if first_name<>'' then full_names:=full_names||first_name;end if;
 if second_name<>'' and second_name<>first_name then full_names:=full_names||second_name;end if;
 names:='|'||array_to_string(full_names,'|')||'|';
 casting_norm:=eps.name_search_norm(p_casting_id);
 foreach token in array eps.name_search_variants(eps.name_search_tokens(first_name)||eps.name_search_tokens(second_name)) loop
  pre:=pre||array(select left(token,n) from generate_series(1,length(token)) n);
  skeleton:=eps.name_search_skeleton(token);
  continue when skeleton='';
  skel:=skel||eps.name_search_skel_prefixes(skeleton);typos:=typos||eps.name_search_typo_stored(skeleton);
  alias_skel:=eps.name_search_alias(skeleton);
  if alias_skel is not null then skel:=skel||eps.name_search_skel_prefixes(alias_skel);typos:=typos||eps.name_search_typo_stored(alias_skel);end if;
 end loop;
 prefixes:=array(select x from(select distinct x from unnest(pre) x) d order by x collate "C");
 skel_prefixes:=array(select x from(select distinct x from unnest(skel) x) d order by x collate "C");
 typo:=array(select x from(select distinct x from unnest(typos) x) d order by x collate "C");
end$$;

-- The typed text, worked out once per search (same as nameQuery). typo_tok[i] = the typo keys of skels[i]; bare = typed words
-- without a sound key (numbers), which a sound or spelling match still needs as word starts.
create function eps.name_search_query(p_q text,out q text,out toks text[],out skels text[],out alts text[],out any_skels text[],
 out typo text[],out typo_tok jsonb,out long boolean,out bare text[],out sk text[],out ak text[]) language plpgsql stable set search_path='' as $$begin
 q:=nullif(eps.name_search_norm(p_q),'');
 toks:=eps.name_search_tokens(q);
 skels:=array(select s from unnest(toks) with ordinality u(t,i) cross join lateral(select eps.name_search_skeleton(u.t) s) x where x.s<>'' order by u.i);
 alts:=array(select eps.name_search_alias(u.s) from unnest(skels) with ordinality u(s,i) order by u.i);
 -- sk/ak: the lookup form of each typed key and its alias (skeletonLookup).
 sk:=array(select eps.name_search_lookup(u.s) from unnest(skels) with ordinality u(s,i) order by u.i);
 ak:=array(select eps.name_search_lookup(u.a) from unnest(alts) with ordinality u(a,i) order by u.i);
 any_skels:=sk||array(select a from unnest(ak) a where a is not null);
 typo_tok:=coalesce((select jsonb_agg(to_jsonb(eps.name_search_typo_query(u.s)) order by u.i) from unnest(skels) with ordinality u(s,i)),'[]'::jsonb);
 typo:=array(select distinct k from unnest(skels) s cross join unnest(eps.name_search_typo_query(s)) k);
 long:=exists(select 1 from unnest(skels) s where length(s)>=3);
 bare:=array(select t from unnest(toks) t where eps.name_search_skeleton(t)='');
end$$;

-- 2. Keys per person, current through the projection trigger.
create table eps.candidate_name_keys(
 candidate_id uuid primary key references eps.candidates(id) on delete cascade,
 names text not null,casting_norm text not null,
 prefixes text[] not null,skel_prefixes text[] not null,typo text[] not null,
 updated_at timestamptz not null default clock_timestamp());
create index candidate_name_keys_prefixes on eps.candidate_name_keys using gin(prefixes);
create index candidate_name_keys_skel on eps.candidate_name_keys using gin(skel_prefixes);
create index candidate_name_keys_typo on eps.candidate_name_keys using gin(typo);
comment on table eps.candidate_name_keys is 'Derived smart-search keys per candidate (package F). Rebuilt by triggers; never edited directly; never facts.';
alter table eps.candidate_name_keys enable row level security;alter table eps.candidate_name_keys force row level security;
alter table eps.name_search_aliases enable row level security;alter table eps.name_search_aliases force row level security;
revoke all on eps.candidate_name_keys,eps.name_search_aliases from public,anon,authenticated,service_role;
grant select,insert,update on eps.candidate_name_keys to eps_appearance_owner;
grant select on eps.candidate_name_keys to eps_cast_owner;
grant select on eps.name_search_aliases to eps_appearance_owner,eps_cast_owner;
create policy appearance_name_keys_all on eps.candidate_name_keys for all to eps_appearance_owner using(true) with check(true);
create policy cast_name_keys_read on eps.candidate_name_keys for select to eps_cast_owner using(true);
create policy appearance_name_aliases_read on eps.name_search_aliases for select to eps_appearance_owner using(true);
create policy cast_name_aliases_read on eps.name_search_aliases for select to eps_cast_owner using(true);

create function eps.name_search_refresh(p_candidate uuid) returns void language sql security definer set search_path='' as $$
 insert into eps.candidate_name_keys(candidate_id,names,casting_norm,prefixes,skel_prefixes,typo,updated_at)
 select c.id,k.names,k.casting_norm,k.prefixes,k.skel_prefixes,k.typo,clock_timestamp()
 from eps.candidates c left join eps.candidate_attributes a on a.candidate_id=c.id
 cross join lateral eps.name_search_keys(c.facts->>'name',a.name_ar,c.casting_id) k where c.id=p_candidate
 on conflict(candidate_id) do update set names=excluded.names,casting_norm=excluded.casting_norm,prefixes=excluded.prefixes,
  skel_prefixes=excluded.skel_prefixes,typo=excluded.typo,updated_at=excluded.updated_at
 where (eps.candidate_name_keys.names,eps.candidate_name_keys.casting_norm,eps.candidate_name_keys.prefixes,eps.candidate_name_keys.skel_prefixes,eps.candidate_name_keys.typo)
  is distinct from (excluded.names,excluded.casting_norm,excluded.prefixes,excluded.skel_prefixes,excluded.typo)$$;
create function eps.name_search_keys_trigger() returns trigger language plpgsql security definer set search_path='' as $$begin
 perform eps.name_search_refresh(new.candidate_id);return null;
end$$;
create function eps.name_search_aliases_trigger() returns trigger language plpgsql security definer set search_path='' as $$begin
 perform eps.name_search_refresh(c.id) from eps.candidates c;return null;
end$$;
create trigger name_search_keys after insert or update on eps.candidate_search_projection for each row execute function eps.name_search_keys_trigger();
create trigger name_search_aliases_changed after insert or update or delete on eps.name_search_aliases for each statement execute function eps.name_search_aliases_trigger();

-- 3. The ranked Library matcher: m24's eps.cast_library_matches plus a tier per person (see header).
create function eps.cast_library_ranked(p_search jsonb) returns table(id uuid,tier smallint) language sql stable security definer set search_path='' as $$
 with s as materialized (select
   nullif(btrim(p_search->>'q'),'') is not null has_q,
   lower(btrim(p_search->>'q')) q_lower,
   eps.appearance_norm(p_search->>'q') q_norm,
   exists(select 1 from unnest(array['age_or_range','stated_gender','height_measurements','language','accent','skill','city','previous_project_role','classification']) k
    where nullif(btrim(p_search->>k,E' \t\r\n'),'') is not null) has_fields,
   p_search-'q' fields,
   p_search?'review_status' has_review,p_search->>'review_status'='reviewed' want_reviewed,
   p_search?'facets' has_facets,
   case when p_search?'facets' then eps.appearance_filters(jsonb_build_object('facets',p_search->'facets','include_unknown',coalesce(p_search->'facet_include_unknown','false'::jsonb))) end facet_filters),
 nq as materialized (select n.* from s cross join lateral eps.name_search_query(case when s.has_q then p_search->>'q' end) n)
 select x.id,x.tier from(
  select c.id,case when not s.has_q then 0::smallint else coalesce(
   (case when nq.q is not null and k.candidate_id is not null then
    case when strpos(k.names,'|'||nq.q||'|')>0 or k.casting_norm=nq.q then 0
     when strpos(k.names,'|'||nq.q)>0 or cardinality(nq.toks)>0 and k.prefixes@>nq.toks then 1
     when strpos(k.names,nq.q)>0 or strpos(k.casting_norm,nq.q)>0 then 2
     when cardinality(nq.skels)>0 and k.prefixes@>nq.bare and k.skel_prefixes&&nq.any_skels and not exists(select 1 from unnest(nq.sk,nq.ak) t(s,a)
       where not(k.skel_prefixes@>array[t.s] or t.a is not null and k.skel_prefixes@>array[t.a])) then 3
     when nq.long and k.prefixes@>nq.bare and(k.typo&&nq.typo or k.skel_prefixes&&nq.any_skels) and not exists(select 1 from unnest(nq.sk,nq.ak) with ordinality t(s,a,i)
       where not(k.skel_prefixes@>array[t.s] or t.a is not null and k.skel_prefixes@>array[t.a]
        or k.typo&&array(select jsonb_array_elements_text(nq.typo_tok->(t.i::integer-1))))) then 4 end end)::smallint,
   -- Tier 5: exactly the text test the Library made before (normalised name / casting ID / tag, or any supplied fact).
   case when p.candidate_id is not null and coalesce(s.q_norm is null or strpos(coalesce(p.name_norm,''),s.q_norm)>0 or strpos(coalesce(p.name_ar_norm,''),s.q_norm)>0
     or strpos(p.casting_id_norm,s.q_norm)>0 or exists(select 1 from unnest(p.tags) t where strpos(t,s.q_norm)>0),false)
    or position(s.q_lower in lower(coalesce((select string_agg(case when jsonb_typeof(value)='array' then (select string_agg(element,' ') from jsonb_array_elements_text(value) element) else value#>>'{}' end,' ') from jsonb_each(c.facts)),'')))>0
    then 5::smallint end) end tier
  from s cross join nq cross join eps.candidates c left join eps.candidate_search_projection p on p.candidate_id=c.id
   -- Stored keys; for anyone without a row (written with triggers off, e.g. a restore) they are worked out here.
   left join lateral(select k0.candidate_id,k0.names,k0.casting_norm,k0.prefixes,k0.skel_prefixes,k0.typo from eps.candidate_name_keys k0 where k0.candidate_id=c.id
    union all select c.id,x.names,x.casting_norm,x.prefixes,x.skel_prefixes,x.typo
    from eps.name_search_keys(c.facts->>'name',(select a.name_ar from eps.candidate_attributes a where a.candidate_id=c.id),c.casting_id) x
    where s.has_q and not exists(select 1 from eps.candidate_name_keys k1 where k1.candidate_id=c.id)) k on true
  where (not s.has_fields or eps.cast_search_match(c.facts,s.fields) is not null)
   and (not s.has_review or s.want_reviewed=eps.cast_is_reviewed(c))
   and (not s.has_facets or s.facet_filters->'facets'='{}'::jsonb
    or p.candidate_id is not null and coalesce(eps.appearance_filter_ok(p.facet_keys,p.facet_names,s.facet_filters,null),false))) x
 where x.tier is not null
$$;
-- Facet counts and hidden_count use the same set as the list.
create or replace function eps.cast_library_matches(p_search jsonb) returns setof uuid language sql stable security definer set search_path='' as $$
 select r.id from eps.cast_library_ranked(p_search) r
$$;

-- 4. Library search: the m67 body, ranked (three changes, marked wp_f).
create or replace function public.eps_search_candidates(p_search jsonb default '{}'::jsonb)returns jsonb language plpgsql stable security definer set search_path=''as $$
declare key text; maximum integer; cursor_at timestamptz; cursor_id uuid; fingerprint text; ws uuid; result jsonb[]; base jsonb; role_filters jsonb; any_roles jsonb; show_all boolean; filtering boolean; narrowing boolean; any_narrows boolean:=false; fit_ids uuid[]; hidden bigint; extra jsonb:='{}'::jsonb; exact_only boolean; with_age boolean; begin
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
  select coalesce(array_agg(v.candidate_id),'{}') into fit_ids from eps.candidate_fit_values v
   where eps.role_fit_quick(v.vals,role_filters)
    and(coalesce(role_filters,'{}'::jsonb)='{}'::jsonb or(eps.role_cast_fit(v.vals,role_filters)->>'fits')::boolean)
    and(not any_narrows or exists(select 1 from jsonb_array_elements(any_roles) r where eps.role_fit_quick(v.vals,r->'f') and(eps.role_cast_fit(v.vals,r->'f')->>'fits')::boolean));
 end if;
 fingerprint:=encode(sha256(convert_to((p_search-'cursor'-'limit')::text,'UTF8')),'hex');
 if p_search?'cursor' and p_search->>'cursor'<>'' then select decoded.created_at,decoded.last_id into cursor_at,cursor_id from eps.cast_cursor_decode(p_search->>'cursor',fingerprint) decoded; end if;
 -- The page is chosen first; the match details are computed only for the rows returned (they were computed for every
 -- Library row before the sort).
 -- wp_f: best matches first (tier 0 exact … 5 other text; 0 for everyone without q), then newest. A cursor resumes after
 -- its row's tier, looked up again for this search.
 with ranked as materialized (select r.id,r.tier from eps.cast_library_ranked(base) r),
 resume as (select coalesce((select ranked.tier from ranked where ranked.id=cursor_id),5::smallint) tier),
 page as (
  select candidate.id,candidate.created_at,ranked.tier from eps.candidates candidate join ranked on ranked.id=candidate.id cross join resume
  where candidate.archived_at is null and candidate.merged_into_candidate_id is null
   and (cursor_id is null or ranked.tier>resume.tier or ranked.tier=resume.tier and (candidate.created_at,candidate.id)<(cursor_at,cursor_id))
   and (not narrowing or show_all or candidate.id in(select unnest(fit_ids)))
   and (not exact_only or candidate.id in(select v.candidate_id from eps.candidate_fit_values v where eps.search_age_exact(v.vals) and eps.search_age_reliability(v.vals)->>'age_kind'='exact'))
  order by ranked.tier,candidate.created_at desc,candidate.id desc limit maximum+1),
 active as (select eps.candidate_scans_active(array(select page.id from page)) ids)
 select array_agg(eps.cast_library_dto(page.id,eps.cast_search_match((select c.facts from eps.candidates c where c.id=page.id),base),ws,page.id=any(active.ids))
   ||case when p_search?'role_id' then jsonb_build_object('role_fit',eps.role_cast_fit((select f.vals from eps.candidate_fit_values f where f.candidate_id=page.id),role_filters)) else '{}'::jsonb end
   ||case when any_roles is not null then jsonb_build_object('fitting_role_ids',coalesce((select jsonb_agg(r->'id') from jsonb_array_elements(any_roles) r
      where r->'f'='{}'::jsonb or (eps.role_cast_fit((select f.vals from eps.candidate_fit_values f where f.candidate_id=page.id),r->'f')->>'fits')::boolean),'[]'::jsonb)) else '{}'::jsonb end
   ||case when with_age then eps.search_age_reliability((select f.vals from eps.candidate_fit_values f where f.candidate_id=page.id)) else '{}'::jsonb end
   order by page.tier,page.created_at desc,page.id desc) into result from page cross join active;
 if filtering then
  if not show_all and cursor_id is null then
   if narrowing then
    select count(*) into hidden from eps.candidates candidate where candidate.archived_at is null and candidate.merged_into_candidate_id is null
     and candidate.id in(select eps.cast_library_matches(base)) and candidate.id not in(select unnest(fit_ids))
     and (not exact_only or candidate.id in(select v.candidate_id from eps.candidate_fit_values v where eps.search_age_exact(v.vals) and eps.search_age_reliability(v.vals)->>'age_kind'='exact'));
   else hidden:=0;
   end if;
  end if;
  extra:=jsonb_build_object('role_filter',jsonb_build_object('hidden_count',hidden,'show_all',show_all));
 end if;
 return jsonb_build_object('data',coalesce(to_jsonb(result[1:maximum]),'[]'::jsonb),'page',jsonb_build_object('next_cursor',case when cardinality(result)>maximum
  then eps.cast_cursor_encode((result[maximum]->>'created_at')::timestamptz,(result[maximum]->>'id')::uuid,fingerprint) end))||extra;
end $$;

-- 5. Owners and grants. The matcher and the key builders run as eps_appearance_owner (whose candidates and attributes
-- policies are unconditional, as for eps.cast_library_matches since m24); helpers are never PUBLIC.
grant create on schema eps to eps_appearance_owner;
alter function eps.cast_library_ranked(jsonb) owner to eps_appearance_owner;
alter function eps.name_search_refresh(uuid) owner to eps_appearance_owner;
alter function eps.name_search_keys_trigger() owner to eps_appearance_owner;
alter function eps.name_search_aliases_trigger() owner to eps_appearance_owner;
revoke create on schema eps from eps_appearance_owner;
do $wpf_grants$declare fn text;owner_role text;begin
 foreach fn in array array['eps.name_search_norm(text)','eps.name_search_tokens(text)','eps.name_search_variants(text[])','eps.name_search_skeleton(text)',
  'eps.name_search_deletes(text)','eps.name_search_typo_stored(text)','eps.name_search_typo_query(text)','eps.name_search_skel_prefixes(text)',
  'eps.name_search_alias(text)','eps.name_search_lookup(text)','eps.name_search_keys(text,text,text)','eps.name_search_query(text)','eps.name_search_refresh(uuid)',
  'eps.name_search_keys_trigger()','eps.name_search_aliases_trigger()','eps.cast_library_ranked(jsonb)'] loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',fn);
  for owner_role in select rolname from pg_roles where rolname ~ '^eps_[a-z_]+_owner$' loop
   execute format('grant execute on function %s to %I',fn,owner_role);
  end loop;
 end loop;
end$wpf_grants$;

-- 6. Backfill: keys for every candidate (the trigger keeps them current from here on).
do $wpf_backfill$begin
 perform eps.name_search_refresh(c.id) from eps.candidates c;
end$wpf_backfill$;

-- 7. Read back: bodies, owners, grants, keys for everyone.
do $wpf_check$declare acl_before text:='{eps_cast_owner=X/eps_cast_owner,authenticated=X/eps_cast_owner}';begin
 if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='public.eps_search_candidates(jsonb)'::regprocedure)<>'db0454da9178c4b019c8e24d376097b5' then raise exception 'WPF_SEARCH_BODY';end if;
 if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='eps.cast_library_ranked(jsonb)'::regprocedure)<>'bc53b814b2d5e4243cc4a172285e6aec' then raise exception 'WPF_RANKED_BODY';end if;
 if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='eps.cast_library_matches(jsonb)'::regprocedure)<>'f7fdf842e0d41e0ccd5938e4cddbb063' then raise exception 'WPF_MATCHER_BODY';end if;
 if (select pg_get_userbyid(proowner) from pg_proc where oid='public.eps_search_candidates(jsonb)'::regprocedure)<>'eps_cast_owner'
  or (select proacl::text from pg_proc where oid='public.eps_search_candidates(jsonb)'::regprocedure)<>acl_before
  or not(select prosecdef from pg_proc where oid='public.eps_search_candidates(jsonb)'::regprocedure) then raise exception 'WPF_SEARCH_OWNER_OR_ACL';end if;
 if (select pg_get_userbyid(proowner) from pg_proc where oid='eps.cast_library_matches(jsonb)'::regprocedure)<>'eps_appearance_owner'
  or (select pg_get_userbyid(proowner) from pg_proc where oid='eps.cast_library_ranked(jsonb)'::regprocedure)<>'eps_appearance_owner' then raise exception 'WPF_MATCHER_OWNER';end if;
 if exists(select 1 from pg_proc p cross join lateral aclexplode(p.proacl) a where p.pronamespace='eps'::regnamespace and p.proname like 'name\_search\_%'
   and (a.grantee=0 or pg_get_userbyid(a.grantee) in('anon','authenticated','service_role'))) then raise exception 'WPF_HELPER_GRANTS';end if;
 if has_table_privilege('authenticated','eps.candidate_name_keys','select') or has_table_privilege('anon','eps.name_search_aliases','select') then raise exception 'WPF_TABLE_GRANTS';end if;
 if (select count(*) from eps.candidate_name_keys)<>(select count(*) from eps.candidates) then raise exception 'WPF_BACKFILL_INCOMPLETE';end if;
 if eps.name_search_skeleton('محمد')<>'mhmd' or eps.name_search_skeleton('muhammad')<>'mhmd' or eps.name_search_norm('مُحَمَّد')<>'محمد' then raise exception 'WPF_RULES';end if;
end$wpf_check$;
