# Studio motion

Owner decision (2026-11-19): motion should be **expressive but purposeful**. Everything runs on the pinned `motion` package (motion.dev, `14.9.1`) plus a few vendored React Bits components. Durations mirror the tokens: `--duration-fast/base/slow` are 120/200/320 ms, eased with `--ease-standard`.

## Allowed

- Layout and shared-element transitions with Motion `layout` / `layoutId`: the nav pill, the step pill, segmented fills, cards moving between casting slots, and list reorders.
- Spring feedback: press scale (`presets.press`) and the drag lift on the casting board (`presets.lift`).
- Count-ups on KPI figures with `KpiNumber` (DOM text stays the real value), plus rolling values with `AnimatedNumber`.
- Staggered list entrances with `RevealList`/`RevealItem`, or the `stagger` callback ref in `motion.ts`.
- Fade and rise for panels and step content with `Reveal`, or `useReveal` in `motion.ts`.
- One hero text reveal per surface with `TextReveal` (React Bits BlurText). It is used only on the sign-in hero and the guest review title.
- Settings (2026-12-05): its cards and preset rows rise in with `RevealList`/`RevealItem`, and the Sections nav pill glides with `layoutId` and `glide`.
- Overlay entrances (in CSS, `styles/latest.css`) and exits (`useExitMotion` in `motion.ts`).
- Side panel window motion (owner request, 2026-12-04), in `slide-editor/sheets/sheet-motion.ts`: a panel pinches and flies into the minimized-panels dock ("genie"), grows back from its card or the dock, and the dock gives one small pulse when a panel lands. The list's cards move with Motion `layout`/`layoutId` (grouping folds them into one stack). The dock button may overshoot slightly, like a toggle; content never bounces. All of it is off under reduced motion.

## Not allowed

- Confetti, parallax, cursor effects, WebGL backgrounds, autoplaying loops or decorative shimmer.
  - Scoped exception (owner request, 2026-12-03): the slide editor's Add person control (`slide-editor/AddPersonSlot.tsx`) uses React Bits `Magnet` (a small pull of 6 px or less on the "+" circle) and `ClickSpark` (a burst on click). Both are off under reduced motion. Use them nowhere else except the workspace bar menus below.
  - Scoped exception (owner request, 2026-12-04, "cleaning UI workspace"): the workspace slide bar's two menus (`slide-editor/WorkspaceMenus.tsx`): Project settings and Share.
    - Each popup grows out of its button (scale, clip and blur, `settle` spring) and its tiles stagger in.
    - A React Bits `GlareHover` glare sweeps a tile on hover or focus.
    - The two buttons have a `Magnet` pull of 5 px or less.
    - The Generate tile sparks (`ClickSpark`).
    - The Share button's unpublished dot pings slowly.

    Around them, all in CSS:
    - the save dot breathes while saving, ripples once when a change lands and shakes once on error;
    - the breadcrumb crumbs rise in once, and their underline draws on hover;
    - the current project crumb glints green on hover only.

    All of it is off under reduced motion.
  - Scoped exception (owner request, 2026-12-05, Projects as folders): `projects/ProjectFolder.tsx` ports React Bits `Folder` (flap mode, solid variant) to CSS transforms, with no new dependency and no vendored source.
    - Hover or focus opens the flap, and up to three papers (saved presentations) rise and fan out. The paper under the pointer lifts. The folder tilts a few degrees toward a mouse pointer.
    - While searching, a matching folder comes forward with one soft ring pulse, and its matching papers rise higher with an up arrow that bobs twice. Other folders dim in place.
    - Only `transform`, `opacity` and `filter` animate. Order changes use `RevealItem layout="position"`.
    - Off under reduced motion: no tilt, pulse or bobbing; states change at once and highlights stay as outlines.
- Bounce on content. A small overshoot is fine only on a toggle knob or a toast.
- Animating `width`, `height`, `top` or `left` directly. Use Motion `layout` instead, which works by transform.
- Hiding content before script runs. Every entrance must start from rendered content.

## Rules

- **Accessible names never change.** Animated text keeps its real text in the DOM: BlurText renders a screen-reader copy, and `AnimatedNumber` keeps the real value as its only text. e2e specs select by role and name.
- **Reduced motion turns everything off.** `MotionRoot` sets `reducedMotion="user"` for Motion, `base.css` zeroes CSS durations, and `motionAllowed()` gates the Web Animations helpers.
- **Use `presets.ts`.** Don't invent new springs or durations. If a new one is needed, add it to `presets.ts` with a comment saying why.
- **One moving thing per interaction.** When a control changes, its own indicator moves. The page around it stays still.

## Files

| File | What it is |
|---|---|
| `presets.ts` | Durations, easings, springs (`glide`, `settle`), `press`, `lift`, and the `rise`, `list` and `listItem` variants |
| `MotionRoot.tsx` | The `MotionConfig` wrapper. Every app root (Studio, guest, OAuth) is wrapped in it |
| `Reveal.tsx` | `Reveal`, `RevealList` and `RevealItem`, built on Motion. The concept comes from React Bits FadeContent/AnimatedList, whose originals need GSAP or an icon pack |
| `TextReveal.tsx` | Hero reveal via `bits/BlurText` |
| `KpiNumber.tsx` | The first value counts up once (the React Bits CountUp idea, done as a CSS counter so the DOM text is always the real value); later changes roll (`AnimatedNumber`) |
| `AnimatedNumber.tsx`, `SegmentIndicator.tsx`, `motion.ts` | Earlier Web Animations helpers. They are test-safe and still used |
| `bits/` | Vendored React Bits sources (MIT + Commons Clause), kept close to upstream. A scoped ESLint exception covers their ref pattern |
| `bits/ClickSpark.tsx`, `bits/Magnet.tsx` | React Bits (TS-CSS, fetched 2026-12-03), unchanged except the header. Only used by the slide editor's Add person control |
