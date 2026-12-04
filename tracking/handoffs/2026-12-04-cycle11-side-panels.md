# 2026-12-04 — Cycle 11: side panels — many open, minimize, minimized list (cycle11/slide-editor)

Owner request (sketch `side panel minimizing feature.pdf`): several workspace side panels open at once and stacked, a
"−" on every panel that minimizes it into a round button at the bottom right showing the count (hidden when nothing is
minimized), a list of minimized panels over everything (grid/list, previews), right-click actions (arrange, close…),
Ctrl/Shift selection with group / close all, and no duplicates (reopening Cast A's profile brings back the same panel).
Plan: `C:\Users\iway\.claude\plans\i-want-to-develop-silly-zephyr-of-635c8bcd-9044-474e-9530-d8b23215b820.md`.

## Owner decisions
- Scope: the presentation workspace's side sheets only (the older `Drawer`s on other pages are unchanged).
- Previews: live snapshot of the real panel.
- Group: a named stack ("Group N" until renamed) that opens, minimizes and closes together.
- Persistence: per workspace in this browser (keys, ids, labels, groups, order, grid/list). Drafts are never saved.

## Status: committed fe90a34d (pushed) and on the slides preview; implemented_unverified until the owner checks it signed in
Worktree `D:/Everyone/Presentation/EPS-c11-slides`, branch `cycle11/slide-editor`.

Slides preview `dpl_AnWdB4ixB77VvsxYwibxaU8U6CJN` (pilot-d7n76zqwa) → https://everyone-presentation-slides.vercel.app, built from fe90a34d with `APP_BASE_URL` = preview origin, Generate on. Stage receipt `2026-12-04T18-11-12-365Z-f36eaa39` (581 files, 0 private hits). Smoke: `/` 307, `/api/session` 200, `/api/v1/settings` 401; served CSS contains the new dock and minimize classes. Rollback: `vc alias set everyone-presentation-pilot-1k36f2b0x-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app --scope muhammed-abdelrahman`.
 Client-only: no
migration, API or MCP change (window management is not a domain operation).

### What changed
- `slide-editor/sheets/sheet-store.ts`: pure registry (open/raise/minimize/restore/close, dock order, groups, undo,
  save/restore with validation). Keys: `people`, `brief`, `project`, `generate`, `manual`, `profile:<candidate>`,
  `role:<role>`, `replace:<project person>`.
- `sheets/WorkspaceSheets.tsx`: `SheetsProvider` (store, local storage `eps:sheets:v1:<workspace>`, opener callbacks,
  genie minimize of a whole group) and `SheetHost` (renders every panel; minimized ones stay mounted, hidden and inert).
- `sheets/MinimizedDock.tsx`, `sheets/MinimizedTray.tsx`, `sheets/sheet-snapshot.ts`, `sheets/sheet-motion.ts`,
  `app/styles/side-panels.css`.
- `SideSheet.tsx`: optional `place` (managed order, minimize button, hidden state, grow-back). Unmanaged use is unchanged.
- `WorkspaceEditor.tsx`: the single `sheet`/`profile`/`roleId` state is replaced by the registry, so several profiles
  and roles can be open at once. Replace picture (`CastMode`, `PresentationMode`) and Add manually
  (`WorkspaceCandidatesView`) open through the registry, so they outlive the slide and can be minimized.
- `ui/Overlay.tsx`: `useFocusTrap(..., active)`, so a panel behind or minimized leaves the trap and takes it back.
- `motion/README.md`: lists the side panel window motion.

### Evidence (local, synthetic data)
- `npm run typecheck`: pass. `npm run lint`: pass.
- `tests/server/slide-editor-sheet-store.test.ts`: 10/10. `npm run test:unit`: 663/664. The one failure,
  `tests/server/auth-sign-in.test.ts`, predates this work: `BusinessSignIn` imports `ui/DotGrid.css`, which Node
  cannot load.
- e2e `tests/e2e/slide-editor-side-panels.spec.ts`: 5/5 (dedupe + scroll kept, grid/list + live preview + Ctrl/Shift +
  group + rename + open together + group minimize + close + Undo, keyboard Shift+F10/arrows/Delete/Enter, reload
  restore, reduced motion).
- All slide-editor e2e specs: 67/68 in one run. The failure was "uploads live behind one animated icon"
  (`toHaveAttribute`, upload done-state timing). It passed 2/2 when rerun alone, so it was treated as timing-flaky.
- The people mocks moved to `tests/e2e/slide-editor-people-model.ts` (shared with `slide-editor-people.spec.ts`).
- Visual check at 1440 and 390 px (screenshots in the session scratchpad, not committed).

### Next exact action
The owner signs in on https://everyone-presentation-slides.vercel.app, opens two profiles, minimizes, groups and reloads.
No staging alias or production change was made.
