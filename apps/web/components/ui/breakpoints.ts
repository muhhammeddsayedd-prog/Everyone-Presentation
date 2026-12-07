'use client';

import { useMediaQuery } from '../shell/preferences';

/* Breakpoint tokens (responsive audit, package H). One set for the whole app:
     phone   360–599   one column; side panels and popups are full-screen sheets; action bars are a bottom bar;
                       navigation in a drawer
     tablet  600–1023  slide list plus one panel at a time; panels slide over the content
     laptop  1024–1439 the desktop layout with narrower side panels
     desktop 1440+     full layout; extra width goes to the slide area, capped at --content-max
   CSS cannot read custom properties inside @media, so stylesheets use these literal values with range syntax:
     @media (width < 600px)              phone
     @media (600px <= width < 1024px)    tablet
     @media (width < 1024px)             phone + tablet
     @media (width >= 1440px)            desktop
   The same numbers live in styles/responsive.css as --bp-* for scripts and docs. New code must not add other widths;
   container queries (@container) are the tool for components that depend on their own width. */
export const BREAKPOINTS = { tablet: 600, laptop: 1024, desktop: 1440 } as const;
export type Breakpoint = 'phone' | 'tablet' | 'laptop' | 'desktop';

export const MEDIA = {
  phone: `(width < ${BREAKPOINTS.tablet}px)`,
  tablet: `(${BREAKPOINTS.tablet}px <= width < ${BREAKPOINTS.laptop}px)`,
  belowLaptop: `(width < ${BREAKPOINTS.laptop}px)`,
  laptopUp: `(width >= ${BREAKPOINTS.laptop}px)`,
  desktop: `(width >= ${BREAKPOINTS.desktop}px)`,
  /** Touch-first input: no hover, so every hover action needs a tap version. */
  touch: '(hover: none)',
} as const;

/** The breakpoint for a window width (pure; used by tests and by code that already knows the width). */
export function breakpointFor(width: number): Breakpoint {
  return width < BREAKPOINTS.tablet ? 'phone' : width < BREAKPOINTS.laptop ? 'tablet' : width < BREAKPOINTS.desktop ? 'laptop' : 'desktop';
}

/** Live breakpoint. Before hydration it reports 'laptop' (the server cannot know the width), so render the phone
    variant from CSS where a flash would show, and use this hook for behaviour (focus, which component mounts). */
export function useBreakpoint(): Breakpoint {
  const phone = useMediaQuery(MEDIA.phone); const tablet = useMediaQuery(MEDIA.tablet); const desktop = useMediaQuery(MEDIA.desktop);
  return phone ? 'phone' : tablet ? 'tablet' : desktop ? 'desktop' : 'laptop';
}
export const useIsPhone = () => useMediaQuery(MEDIA.phone);
