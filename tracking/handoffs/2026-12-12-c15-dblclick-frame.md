# c15 double-click → Frame & picture (2026-12-12)

- Owner request: double-clicking a person's picture on a slide opens the frame bar (move, zoom, Replace).
- Code: `apps/web/components/slide-editor/CastMode.tsx` `onDoubleClick` on the card calls `startFraming` (edit-only, not while busy); shortcut listed. Commit 1b7b5439.
- Tests (synthetic data, local server): slide-editor-frame 12/12 incl. new double-click test; card specs 48/48; tsc 0; eslint clean.
- Merged into cycle15/owner-review (bdfedc6a). The previews were built from c15/dblclick-frame = b94dc86d (what the previews served) + this change only; the other c15 work (m70/m71, template 1.4.7, role sheet) is NOT on the previews.
- Stage receipt `tracking/evidence/m07/controlled-pilot/2026-12-12T13-30-22-899Z-8320e642-web-source.json` (786 files, 0 private hits).
- slides dpl_95pc6C4j (pilot-e0gk9ygs5), rollback pilot-65v7o7sw4 (dpl_GEMh22W2).
- staging dpl_B8T7Px84 (pilot-62m66h1r3), rollback pilot-no5wb5308 (dpl_FSDjFMru).
- Smoke: data-dpl-id matches on both; /mcp returns 401 on both. No DB/worker change; production unchanged.
- Not done: signed-in check with real data.
