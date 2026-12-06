# Handoff — Build with Claude: connected / not connected (2026-12-06)

- Branch `cycle13/claude-connect` (worktree `D:/Everyone/Presentation/EPS-c13-connect`), from `cycle13/light-mode` dbaae95f. Client only: no migration, no API change.
- Files:
  - `apps/web/components/start/PresentationStart.tsx` (ClaudeStep switch, ClaudeReady, prompts pointer)
  - `apps/web/components/start/ConnectClaudeGuide.tsx` (new)
  - `apps/web/components/claude-prompts/connector.ts` (new: URL, client ID, video config, remembered mode, `pointAtHelp`)
  - `apps/web/app/styles/presentation-start.css`
  - `tests/e2e/project-overview-start-ui.spec.ts`
  - `docs/CLAUDE_CONNECTOR_SETUP.md` (individual-account section)
- Tests: e2e project-overview-start-ui 9/9 (Chromium, local fixture server). eslint is clean on the changed files. `tsc` shows only the known error in `cast-profile-inline-video.spec.ts:114`.
- Not deployed.
- Next:
  1. Record the walkthrough in the Claude desktop app on staging with a test individual account. Blur the email, name and avatar. Export 1280×720 H.264, under 8 MB, no audio, plus a poster and a VTT.
  2. Put the files in `apps/web/public/guides/`. Set `CONNECT_VIDEO.available = true` and the chapter times.
  3. Deploy to the slides preview and staging with `APP_BASE_URL` set.
- Disk: D: was full during this session. With owner approval, node_modules was deleted from six merged worktrees: overview, panels, profile, team, topbar and invite. Run `npm ci` there if they are needed again.

## Released 2026-12-06 (owner: "Okay for committing and deploying")

- Built from `cycle13/claude-connect-release` a8675918 = light mode dbaae95f + this feature only.
  - 0cba3b26 (theme toggle animation, another session) was left out: its new theme-ui test failed at the time.
  - Receipt `tracking/evidence/m07/controlled-pilot/2026-12-06T09-18-14-839Z-57def587-web-source.json`: 705 files, 0 private hits. The private inputs were copied in and deleted afterwards.
- Slides preview: `dpl_2Z3ZEp3rCiJ4xkMW7fpFVdKVJHoi` (pilot-jkxo5szlf). Rollback: `vercel alias set everyone-presentation-pilot-5fc5qxodx-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app` (dpl_Dnk3uqZQ).
- Staging: `dpl_FtdF4rLmN1pMGcfpFaruUNssfuPW` (pilot-fwqcguuts), built with APP_BASE_URL set to the staging origin. Rollback: `vercel alias set everyone-presentation-pilot-3g0zcd8ht-muhammed-abdelrahman.vercel.app everyone-presentation-staging.vercel.app` (dpl_FQDjjnZ8, the alias target before this deploy).
- Signed-out smoke on both sites: `/` 307; `/api/session` and `/projects` 200. Signed-in check pending.
- Not pushed. Production untouched.
