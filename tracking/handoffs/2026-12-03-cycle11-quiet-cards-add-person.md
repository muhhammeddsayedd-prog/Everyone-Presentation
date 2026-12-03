# 2026-12-03 · Cycle 11 · Quiet cast cards and animated Add person

Branch `cycle11/slide-editor` (worktree `D:/Everyone/Presentation/EPS-c11-slides`). Committed as e22d569b and pushed. Deployed to the slides preview only.

## Owner decisions (2026-12-03)
- Each 1.4.4 cast card prints only the name and "N years old". Height is no longer printed on slides or PDFs, and it is not shown in the alerts either.
- Every other flag sits behind one amber icon at the top-right of the picture. When nothing needs attention, no icon is shown. The flags are:
  - facts not reviewed
  - no name (the casting ID is printed instead)
  - age not provided
  - no picture
  - doesn't fit the role
- "Add person" follows the owner's sketch:
  - an empty slot shows a full "+" card;
  - otherwise a small "+" circle sits on the right edge of the last picture, or under the cast zone when the next person starts a new row;
  - hovering the circle opens a card of exactly the next grid cell's size, and the drawn cards spring into the count + 1 grid;
  - moving away restores the page;
  - clicking opens the picker on that card;
  - after an add, the new picture blurs into focus.
- React Bits `Magnet` and `ClickSpark` were vendored for the "+" only. This is a scoped exception to the motion rules (see `apps/web/components/motion/README.md`).

## Changes
**Template 1.4.4** (still unreleased; registry re-pinned in place to `fa226dee…`):
- `formatAge` and a name/age-only `portraitCaption`.
- The name is clamped (`clamp` on `TextElement`; `ef-clamp`/`ef-clip` CSS), so a long casting ID ends in an ellipsis instead of painting over the age.
- Fit measurement still reports a clamped name as overflow.

**Editor:**
- `hit-map.ts`: `nextCellPlan` replaces `plusCell`, and `PersonTarget.placeholder` is added.
- New `AddPersonSlot.tsx`.
- `CastMode.tsx`: the subtitle fallback pill and the `.se-nofit` chips are removed. The previewed layout is held while an add is in flight.
- `PresentationMode.tsx`: an alerts icon and `AlertList`. The caption form edits only name and age.
- `SlideEditor.tsx`: `LayerContext.root`.
- CSS in `slide-editor.css`. `.se-review*`, `.se-ghost-fact` and `.se-nofit` are removed.

## Evidence
- `npm run test:unit`: 626 pass. This includes the new `tests/domain/template-1-4-4-captions.test.ts` and the `nextCellPlan` cases in `tests/server/slide-editor-hit-map.test.ts`.
- `tests/worker/editorial-1-4-4-presentation.test.ts`: 5/5 pass with the new pin, including the real PDF render.
- e2e, every `tests/e2e/slide-editor-*` spec on port 3140: 44/44 pass. They cover the new hover preview (same-size card, cards move and stay inside the slide, restore on leave), reduced motion, the alerts icon leading to Mark reviewed, and the fit mark in the alerts title.
- `tsc --noEmit` and ESLint on the changed files are clean.
- Screenshots were taken locally (synthetic model) of the rest, hover, picker and alerts states.

## Not done / next
1. Done 2026-12-03: https://everyone-presentation-slides.vercel.app → dpl_Hd3XBxsy… (pilot-llscqszkr), built from e22d569b. Rollback: `vc alias set everyone-presentation-pilot-2xt46dnhl-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app --scope muhammed-abdelrahman`. Staging alias untouched. Owner reviews on the preview with real data.
2. Not yet checked with real data:
   - 4–6 people in one row, where the circle sits on the last picture's right edge near the slide margin;
   - 7+ people;
   - a long casting ID on live data.
3. The PPTX export of 1.4.4 does not clamp names; PowerPoint wraps them.
