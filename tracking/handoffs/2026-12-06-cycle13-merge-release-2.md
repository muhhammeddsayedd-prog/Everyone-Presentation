# 2026-12-06 — Cycle 13: merge, release and push to slides and staging

The owner asked to "merge, commit, release, push and deploy all to the slides and staging".

## Merged into cycle13/mcp-journey
- `cycle13/light-mode` (0f78ab90, 0d8dd94b): docs only. Merge 7f6eda81.
- `cycle13/claude-connect` (0cba3b26, e2c9bfde, 3910eb40): these were already here as cherry-picks. In the four add/add conflicts (`connector.ts`, `ConnectClaudeGuide.tsx`, `CLAUDE_CONNECTOR_SETUP.md` and the claude-connect handoff) we kept mcp-journey's later per-host connector URL and client ID. Merge a5a26c56.
- Every cycle11, cycle12 and cycle13 branch is now contained in mcp-journey.
- `cycle13/cast-audit`, `cycle13/claude-skills` and `cycle13/light-mode` were fast-forwarded to a5a26c56.
- The app source is unchanged from 38382ce1, so no tests were rerun: `git diff 38382ce1 a5a26c56 -- apps` is empty.

## Deploys
Stage receipt `2026-12-06T13-29-59-289Z-f15b1a39` (714 files, 0 private hits). The copied private inputs were deleted after staging. Each deploy carried the per-host APP_BASE_URL, MCP_RESOURCE_URL, MCP_AUTH_CLIENT_IDS and NEXT_PUBLIC_CLAUDE_CONNECTOR_* values.

| Site | Deployment | Rollback |
|---|---|---|
| Slides preview | `dpl_UgSve6TpAu7Yx2zPe9Wa97j2edt6` (pilot-36kxmqhny) | pilot-imdpem48e (dpl_3QqkJRxt) |
| Staging | `dpl_Fh9dqr5zb41suogRTAmqR5XMz7ji` (pilot-8x8oqwq85) | pilot-nnp3izuxg (dpl_HyhEWgRV) |

Production was not deployed and still runs dpl_JBRGSrCn.

Signed-out smoke on both aliases:
- `/` 307; `/projects` and `/api/session` 200;
- `/mcp` and `/api/v1/journey/projects` 401;
- the protected-resource metadata names each site's own `/mcp`;
- a PATCH to `/api/v1/me/preferences` with the site Origin returns AUTH_REQUIRED, which means APP_BASE_URL is correct.

## Pushed
`cycle13/mcp-journey`, `cycle13/cast-audit`, `cycle13/claude-skills` and `cycle13/light-mode` were pushed to origin.

## Follow-up: Claude working instructions (bbbd69d2)
- `claude-skills/PROJECT_INSTRUCTIONS.md`: how Claude works with the person (kickoff questions, plan, confirmation checkpoints, reports, recommended next steps). The owner pastes it into the instructions of the claude.ai project and the Claude agent. It is linked from `claude-skills/README.md`.
- Deployed from the clean worktree EPS-c13-connect. EPS-c13-mcp now holds another session's uncommitted `cycle13/mcp-bugfix` work, so it was not used. Stage receipt `2026-12-06T14-01-22-142Z-408a2a5c` (714 files, 0 private hits).
- Slides `dpl_J3isQD9S8MvE3fJwa2Uc1QLpM2ZL` (pilot-l7ssm0lxc), rollback pilot-36kxmqhny. Staging `dpl_5xHAWe9TmNumcdRgoC7LMNaEh1q5` (pilot-d1e64vm31), rollback pilot-8x8oqwq85. The same signed-out smoke passed. Production is unchanged.
