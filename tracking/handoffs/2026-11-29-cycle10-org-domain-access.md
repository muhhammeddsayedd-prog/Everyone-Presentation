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

## Staging release (2026-11-29, owner asked: push and release to staging)
- Pushed `origin/cycle10/org-domain-access`; merged `cycle9/latest-design` (93444543) into it (311776dd) and fast-forwarded `origin/cycle9/latest-design` to 311776dd, so the staging line now carries m36 plus every cycle-10 line and the candidate profile.
- Gates in EPS-c9-worker: typecheck clean, eslint clean on the changed file, unit 596/596.
- Receipt `tracking/evidence/m07/controlled-pilot/2026-11-29T15-06-58-630Z-88a334fe-web-source.json` (483 files, 0 private hits; private scan inputs copied in from the main checkout and deleted after).
- Preview `dpl_CgZZMXTFZDnUHpV9haTS2u6kngms` (pilot-902ddjdei) aliased to https://everyone-presentation-staging.vercel.app. `/api/session` 200 mode supabase; /projects and /library/cast 200 (`vercel curl`, site behind Vercel SSO); sign-in sentence present in the served bundle.
- Rollback: `vercel alias set everyone-presentation-pilot-hwrg4gi5u-muhammed-abdelrahman.vercel.app everyone-presentation-staging.vercel.app` (dpl_Cpz9baBt…, without the sentence; m36 is database-side and stays).
- Production web unchanged.

## Fix: Google sign-in on staging refused ("Use the configured local app origin for mutations.")
- Cause: the Vercel variable `APP_BASE_URL` is one record for Production and Preview, set to `https://everyone-presentation-pilot.vercel.app`. Staging is a Preview served at `everyone-presentation-staging.vercel.app`, so `requireSameOrigin` (apps/web/lib/http.ts) refused every browser mutation there, including Google and email-link sign-in. No new Auth user had been created since 2026-10-31.
- Supabase Auth accepts the staging callback (a test authorize stored referrer `https://everyone-presentation-staging.vercel.app/api/auth/callback`); no Auth config change needed.
- Fix (deployment only, production variable untouched): redeployed the same staged source (receipt 88a334fe) with `vercel deploy --yes --env APP_BASE_URL=https://everyone-presentation-staging.vercel.app --build-env APP_BASE_URL=https://everyone-presentation-staging.vercel.app` → `dpl_2djsfmmrHPkDWMQodQFgjPW9L7Yu` (pilot-dtde4nal6), aliased to staging. POST /api/auth/google now returns the Supabase authorize URL, which leads to accounts.google.com with return to the staging callback; /api/session and /projects 200. A full Google login was not completed by the agent.
- **Every later staging deploy must pass the same `--env`/`--build-env APP_BASE_URL=…staging…` flags** (or the owner splits the variable in Vercel so Preview has its own value). Without them staging sign-in breaks again.
- Rollback: alias to `everyone-presentation-pilot-902ddjdei-muhammed-abdelrahman.vercel.app` (dpl_CgZZMXTF, same code, broken sign-in).
- Production domain `everyone-presentation-pilot.vercel.app` still serves the 2026-11-04 build `dpl_Et3KieHU…`, which has no Google sign-in route; unchanged.
