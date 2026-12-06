# 2026-12-06 — Cycle 13: MCP journey layer, phase 4 (journey writes), released

Commit 188a1b3d on `cycle13/mcp-journey`. Owner-approved.

## What changed

Nine journey writes in `apps/web/lib/journey/writes-*.ts`:

| Tool | HTTP | Capability |
|---|---|---|
| start_presentation | `POST /presentations` | workspaces.write |
| adjust_roles | `POST /workspaces/{id}/role-changes` | workspaces.write |
| add_person | `POST /workspaces/{id}/people` | workspaces.write AND cast.read |
| cast_people | `POST /workspaces/{id}/casting-moves` | workspaces.write AND cast.read |
| set_picture | `PUT /workspaces/{id}/picture` | workspaces.write AND cast.read |
| organise_slides | `POST /workspaces/{id}/slide-changes` | workspaces.write |
| share_with_client | `POST /workspaces/{id}/client-links` | review_links.manage |
| invite_people | `POST /projects/{id}/invitation-batches` | projects.read AND workspaces.write |
| reply_to_client | `POST /presentation-series/{id}/client-replies` | workspaces.write |

**How they work:**
- Every step goes through the shared dispatcher: input check, capability gate and output validation.
- Every step has a key derived from the caller's idempotency key, so a retry resumes without repeating finished steps.
- `start_presentation` follows a brief that is already being read instead of submitting it again.
- `adjust_roles`: archiving a role or lowering a headcount answers `needs_confirmation`, with the affected people and a confirm token bound to the current state. A stale token asks again.
- `add_person` and `cast_people` never override role requirements without `override_requirements: true`.
- `set_picture` with a tape moment extracts the frame, waits up to 40 s, matches it within ±40 ms (as the editor does) and pins it.
- `share_with_client` finds or creates the lane's external-audience series and returns the client URL.

**Member writes.** invite, update, revoke and resend now need `projects.read AND workspaces.write`. External managers keep working.

**Toolset size.** The default is now 19 tools, 43.1 KB (~12k tokens), within the 48 KB budget.

## Tests
- journey writes 8/8;
- unit 780/780;
- probe: 168 tools, 167 reach a service, 1 answered by the handler;
- parity PASS;
- tsc and lint clean.

## Deploys
Receipt `2026-12-06T08-48-45-601Z-cc180f74` (696 files, 0 private hits).
- **Production:** `dpl_ARvGqLVH6bszPwaXoEBqpURhRnS7` (pilot-ktwivafvv); rollback pilot-5rlj76qhf.
- **Staging:** pilot-3g0zcd8ht; rollback pilot-gy58xlh5q.
- Smoke: write route 401 signed out, `/mcp` 401, pages fine, Claude Code atomic call OK.

## Incident
Drive D: filled up (0 GB free) right after the deploy, and the first commit of this record failed.
- Space came back (4.85 GB free) without this session deleting anything of others'.
- `git fsck --connectivity-only` shows only normal dangling objects.
- This session's own disk use: worktree node_modules 916 MB, plus one deploy snapshot (three older ones removed; receipts are committed).

## Deferred (phase 6)
The web UI still composes the same atomic steps client-side: casting moves, picture pin, lane series, manual add and the retirement preview. Business rules are the same, because they live in the atomic operations and SQL that both use. Switching the UI to these server operations is still to do. It touches the slide editor, whose casting and role e2e fixtures are stale (see phase 0).

## Not verified yet
Journey writes against live data from a signed-in client.
