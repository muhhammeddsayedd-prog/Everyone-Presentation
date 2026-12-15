-- c17 (cast search fix), m77a: the pg_trgm extension, used by the name search to find stored words spelled close to a
-- typed word (Mohamed / Muhammad / Mohammed). Optional: m77 works without it (it then finds only words with the same
-- folded spelling, the same start or the same consonant key), so this file can be skipped or applied later.
-- Owner decision 2026-12-14: pg_trgm only (no unaccent, no fuzzystrmatch).
-- Rollback: drop extension pg_trgm (nothing else in the eps schema depends on it; m77 checks at call time).
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m77a_target$begin
 if current_user<>'postgres' then raise exception 'M77A_TARGET_REQUIRED';end if;
 if not exists(select 1 from pg_namespace where nspname='extensions') then raise exception 'M77A_EXTENSIONS_SCHEMA_MISSING';end if;
 if not exists(select 1 from pg_available_extensions where name='pg_trgm') then raise exception 'M77A_PG_TRGM_UNAVAILABLE';end if;
end$m77a_target$;

create extension if not exists pg_trgm with schema extensions;

do $m77a_check$begin
 if (select extnamespace::regnamespace::text from pg_extension where extname='pg_trgm') is distinct from 'extensions' then raise exception 'M77A_WRONG_SCHEMA';end if;
end$m77a_check$;
