# c19 agent speed — release (2026-12-16)

Owner approval: "Go ahead you have my full approval" (plan `Kylon Agents Skills/FIX_PLAN_2026-12-16.md`). Local commits only, nothing pushed.

## Live database (owner tool steps, backup apply-migration.mjs.bak-2026-12-16-c19)
c19_s2 20261216190000, c19_m82 20261216200000 (one 55P03 retry), c19_s7 20261216210000, c19_m84 20261216220000,
c19_m85 20261216230000, c19_m86 20261217100000 → history 137, head 20261217100000 (c18 m81 20261216100000 went first).
Next migration: previous = 20261217100000.

## Web
- Production: c19/agent-speed db09bafc, pilot-7qhllj4np (first c19 build pilot-92n3ztg3j; c17 build pilot-4uyvab0ox).
- Slides / staging: c19/previews-with-c18 (c19 + c18/welcome-claude): slides pilot-1f6lq9tai, staging pilot-hz6q63j08.
- Production does NOT carry c18 yet; release c18 from c19/previews-with-c18.
- Rollback warning: any web older than c19 parses list-search cards strictly and fails once s2 is live (city/reviewed).
  Forward-fix instead of rolling back to a pre-c19 build.

## Order used
Web first everywhere (the c17/c18 parser rejects the s2 card fields; the c19 web falls back without m82), then
s2 → m82 → aliases → m84, then m85 (needs the c19 portrait reader), then m86 (safe either way).

## Verified live
- find_people names (slides connector): same confidences as c17, cards carry city/reviewed.
- project_status counts on a 154-person project: 6–17 s before m86 → 0.53 s after; jobs counted once.
- eps.mcp_call_log rows written via after() on prod and slides.
- After m85, portrait_framing succeeds again (24 in 20 min; none since 12-14).

## Open
- Worker (read-only diagnosis): apply_frames stage starved by oldest-first claim since 12-14; eps.recover_job_stages times
  out (>8 s) every run so stale leases never requeue; backlog ~7 h at ~420 extractions/h. Fixes need owner OK.
- claude.ai connectors cache the tool list: reconnect to see view/detail/add_name_alias.
- S6 duplicates review rows, S7 name_ar data fix + alias seeding: owner decisions pending. V1 re-run.
