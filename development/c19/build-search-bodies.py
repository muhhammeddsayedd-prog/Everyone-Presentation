"""c19: the search functions that the c19 migrations redefine are generated from their live sources, so a reviewer sees
exactly what changed and the copies never drift. Run from the worktree root after editing a rule below:
    python development/c19/build-search-bodies.py
It checks that each source body still has the md5 the live database reports (pg_proc.prosrc, CR removed) before it
rewrites anything, and prints the md5 of every generated body (the migrations' readbacks pin them).

  * 20261216190000 (S2): public.eps_search_candidates (m78) and public.eps_search_candidates_batch (m79) take a per-user
    search slot first (eps.cast_search_slot); the list cards gain city and reviewed (find_people detail "brief").
  * 20261216210000 (S7): eps.cast_library_scored (m77) and eps.cast_library_scored_batch (m79) also score each person's
    other spellings (eps.candidate_name_aliases) as name variants, the way the Arabic name is scored.
"""
import hashlib
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
MIG = ROOT / 'supabase/migrations'
M77 = MIG / '20261215110000_m77_cast_search_score.sql'
M78 = MIG / '20261215120000_m78_cast_library_speed.sql'
M79 = MIG / '20261215130000_m79_cast_search_batch.sql'
S2 = MIG / '20261216190000_c19_search_slots_brief.sql'
S7 = MIG / '20261216210000_c19_name_aliases.sql'

LIVE = {  # md5 of pg_proc.prosrc on live (2026-12-16, history head 20261215140000), the bodies these are built from
    'public.eps_search_candidates': '65d5b640af77036421320e58a8910398',
    'public.eps_search_candidates_batch': '1328e2bcaefafccd7c718090f5eaea16',
    'eps.cast_library_scored': 'acec50fa62f73c27e41e8a4d022449f2',
    'eps.cast_library_scored_batch': 'a2ae3c76bb00b4949ce510138603719e',
}


def function_text(path, name):
    """The whole create statement of a function, up to and including its closing $$;"""
    text = path.read_text(encoding='utf-8').replace('\r\n', '\n')
    start = re.search(r'create (?:or replace )?function ' + re.escape(name) + r'\(', text).start()
    body_start = text.index('$$', start) + 2
    body_end = text.index('$$;', body_start)
    return text[start:body_end + 3], text[body_start:body_end]


def md5(body):
    return hashlib.md5(body.encode('utf-8')).hexdigest()


def replace_once(text, old, new, label):
    if text.count(old) != 1:
        sys.exit(f'{label}: expected one {old[:70]!r}, found {text.count(old)}')
    return text.replace(old, new)


def source(path, name):
    statement, body = function_text(path, name)
    if md5(body) != LIVE[name]:
        sys.exit(f'{name} in {path.name} is not the live body (md5 {md5(body)} != {LIVE[name]})')
    return statement.replace('create function ', 'create or replace function ', 1)


def write_generated(path, label, statements):
    text = path.read_text(encoding='utf-8').replace('\r\n', '\n')
    begin = f'-- @generated-begin: {label} (development/c19/build-search-bodies.py)\n'
    end = '-- @generated-end\n'
    i = text.index(begin) + len(begin)
    j = text.index(end, i)
    path.write_text(text[:i] + '\n'.join(statements) + '\n' + text[j:], encoding='utf-8', newline='\n')


def generated_md5(statement):
    body_start = statement.index('$$') + 2
    return md5(statement[body_start:statement.rindex('$$;')])


# S2 -------------------------------------------------------------------------------------------------------------------
CHECKS = " perform eps.require_capability('cast.read');perform eps.library_require_internal();"
SLOT = (CHECKS + '\n -- c19 (S2): one of this account\'s search slots, held until the call ends (SEARCH_BUSY when all are taken).\n'
        ' perform eps.cast_search_slot();')

single = source(M78, 'public.eps_search_candidates')
single = replace_once(single, CHECKS, SLOT, 'single search')
# CREATE OR REPLACE resets the SET clauses: keep the m77 time budget.
single = replace_once(single, "language plpgsql stable security definer set search_path='' as $$",
                      "language plpgsql stable security definer set search_path='' set statement_timeout='15s' as $$", 'single search budget')

batch = source(M79, 'public.eps_search_candidates_batch')
batch = replace_once(batch, CHECKS, SLOT, 'list search')
batch = replace_once(batch, "language plpgsql stable security definer set search_path='' as $$",
                     "language plpgsql stable security definer set search_path='' set statement_timeout='20s' as $$", 'list search budget')
# find_people detail "brief" shows the city and whether the profile is reviewed for each option.
batch = replace_once(batch, "'gender',c.facts->'stated_gender','age_band',c.facts->'age_or_range',",
                     "'gender',c.facts->'stated_gender','age_band',c.facts->'age_or_range','city',c.facts->'city',\n"
                     "     'reviewed',coalesce(multi.reviewed,eps.cast_is_reviewed(c)),", 'list cards')
batch = replace_once(batch, "   from shown s join eps.candidates c on c.id=s.rep_id left join top_ok t on t.qi=s.qi\n",
                     "   from shown s join eps.candidates c on c.id=s.rep_id left join top_ok t on t.qi=s.qi left join multi on multi.id=c.id\n", 'list cards join')
if S2.exists():
    write_generated(S2, 'm78/m79 searches with a search slot and brief card fields', [single, batch])
    print('S2 bodies:', 'single', generated_md5(single), 'batch', generated_md5(batch))

# S7 -------------------------------------------------------------------------------------------------------------------
# Each alias is one more name variant ('alias:<n>') next to 'en' and 'ar', from eps.candidate_alias_keys. English wins a
# tie, then Arabic, then an alias. An alias match says reason 'alias'.
VT_OLD = """   cross join lateral(select 'en'::text var,e.j,e.t from unnest(k.en_tok) with ordinality e(t,j)
    union all select 'ar',e.j,e.t from unnest(k.ar_tok) with ordinality e(t,j)) v),"""
VT_NEW = """   cross join lateral(select 'en'::text var,e.j,e.t from unnest(k.en_tok) with ordinality e(t,j)
    union all select 'ar',e.j,e.t from unnest(k.ar_tok) with ordinality e(t,j)
    -- c19 (S7): each other spelling is one more name variant.
    union all select 'alias:'||ak.n,e.j,e.t from eps.candidate_alias_keys ak cross join lateral unnest(ak.tok) with ordinality e(t,j) where ak.candidate_id=k.candidate_id) v),"""
VAR_LEN_OLD = "case when mat.var='en' then cardinality(k.en_tok) else cardinality(k.ar_tok) end"
VAR_TRI_OLD = "case when mat.var='en' then k.en_tri else k.ar_tri end"
VAR_NORM_OLD = "case when mat.var='en' then k.en_norm else k.ar_norm end"
VAR_LEN_NEW = "case when mat.var='en' then cardinality(k.en_tok) when mat.var='ar' then cardinality(k.ar_tok) else cardinality(ak.tok) end"
VAR_TRI_NEW = "case when mat.var='en' then k.en_tri when mat.var='ar' then k.ar_tri else ak.tri end"
VAR_NORM_NEW = "case when mat.var='en' then k.en_norm when mat.var='ar' then k.ar_norm else ak.norm end"
REASON_OLD = "   when b.var='ar' and "
REASON_NEW = "   when left(b.var,6)='alias:' then 'alias'\n   when b.var='ar' and "


def alias_scorer(statement, label, best_old, best_new, sc_join_old, sc_join_new):
    statement = replace_once(statement, VT_OLD, VT_NEW, label + ' variants')
    statement = replace_once(statement, sc_join_old, sc_join_new, label + ' alias keys join')
    for old, new in ((VAR_LEN_OLD, VAR_LEN_NEW), (VAR_TRI_OLD, VAR_TRI_NEW), (VAR_NORM_OLD, VAR_NORM_NEW)):
        statement = replace_once(statement, old, new, label + ' variant fields')
    statement = replace_once(statement, best_old, best_new, label + ' tie order')
    statement = replace_once(statement, REASON_OLD, REASON_NEW, label + ' reason')
    return statement


scored = alias_scorer(source(M77, 'eps.cast_library_scored'), 'single scorer',
    "best as (select distinct on(sc.id) sc.* from sc order by sc.id,sc.score desc,sc.var='ar')",
    "best as (select distinct on(sc.id) sc.* from sc order by sc.id,sc.score desc,case sc.var when 'en' then 0 when 'ar' then 1 else 2 end,sc.var)",
    " sc as (select mat.id,mat.var,a.* from mat join eps.candidate_name_keys k on k.candidate_id=mat.id\n",
    " sc as (select mat.id,mat.var,a.* from mat join eps.candidate_name_keys k on k.candidate_id=mat.id\n"
    "   left join eps.candidate_alias_keys ak on left(mat.var,6)='alias:' and ak.candidate_id=mat.id and 'alias:'||ak.n=mat.var\n")
scored_batch = alias_scorer(source(M79, 'eps.cast_library_scored_batch'), 'list scorer',
    "best as (select distinct on(sc.qi,sc.id) sc.* from sc order by sc.qi,sc.id,sc.score desc,sc.var='ar')",
    "best as (select distinct on(sc.qi,sc.id) sc.* from sc order by sc.qi,sc.id,sc.score desc,case sc.var when 'en' then 0 when 'ar' then 1 else 2 end,sc.var)",
    " sc as (select mat.qi,mat.id,mat.var,a.* from mat join qx x on x.qi=mat.qi join eps.candidate_name_keys k on k.candidate_id=mat.id\n",
    " sc as (select mat.qi,mat.id,mat.var,a.* from mat join qx x on x.qi=mat.qi join eps.candidate_name_keys k on k.candidate_id=mat.id\n"
    "   left join eps.candidate_alias_keys ak on left(mat.var,6)='alias:' and ak.candidate_id=mat.id and 'alias:'||ak.n=mat.var\n")
if S7.exists():
    write_generated(S7, 'm77/m79 scorers with other spellings as name variants', [scored, scored_batch])
    print('S7 bodies:', 'scored', generated_md5(scored), 'scored_batch', generated_md5(scored_batch))
