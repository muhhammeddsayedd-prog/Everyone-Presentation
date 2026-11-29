# Handoff 2026-11-29 — @everyone.film sign-up and sign-in (m36)

Branch `cycle10/org-domain-access` (worktree `D:/Everyone/Presentation/EPS-c10-org`), based on `origin/cycle10/candidate-profile` 81b2c14d (live DB had m26–m35, history 76). Not pushed.

## What changed
- `supabase/migrations/20261130190000_m36_org_domain_access.sql`: role `eps_org_enroll_owner` (nologin, nobypassrls); `eps.org_domain_access` (everyone.film, 11 capabilities), `eps.org_members`; `eps.org_sync_member`; trigger `eps_org_enroll` on `auth.users` (insert/update of email, email_confirmed_at, deleted_at, banned_until); deferred constraint triggers `eps_org_members_join` on `public.projects` and `public.clients`; backfill of existing confirmed domain users. Decisions in `tracking/DECISIONS.md`.
- `apps/web/components/BusinessSignIn.tsx`: one sentence telling Everyone staff they get access automatically. Not deployed (cosmetic; the database change works without it).

## Evidence
- `tests/db/cycle10-org/m36-org-domain-access.sql`, 15/15 checks on replica `eps-c10-merge-replica` (m30 state) inside one rolled-back transaction (old replica auth.users needs the four fixture columns added first). m30 suites still pass with m36 applied. Replica unchanged afterwards.
- Live dry run inside begin/rollback via `supabase db query --linked` on m30b, then again on m35: only the existing Producer enrolled, nothing added, Producer still 12 capabilities, 24 project / 1 client memberships, other users untouched.
- Applied with the owner tool step `c10_m36` (sha256 2f6b6a58…, backup `apply-migration.mjs.bak-2026-11-29-m36`) → **history 77**, latest 20261130190000. Readback matches the dry run.
- Not proven: a real new staff sign-up end to end (no second @everyone.film account was used).

## Owner checks outside the database
1. Google Cloud OAuth consent screen: user type Internal for the everyone.film Workspace, or published; in Testing mode only listed test users can use Google.
2. Supabase Auth email: the built-in email service only delivers to Supabase team members; staff using the email link need custom SMTP (Google sign-in is unaffected).

## Next exact action
Have one more staff member sign in with Google, then confirm a row in `eps.org_members` and the projects list.
