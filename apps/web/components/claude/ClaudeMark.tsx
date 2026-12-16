import type { CSSProperties } from 'react';

/* The Claude mark (owner 2026-12-16: the Claude logo wherever the Studio mentions Claude). Drawn inline so it takes
   currentColor or the Claude orange, and so its rays can move: the account-menu button turns and grows them.
   PLACEHOLDER: these rays are a traced stand-in until the owner's file is placed at public/brand/claude-mark.svg;
   replacing RAYS (and the hub) with that file's paths is the only change needed. */

export const CLAUDE_ORANGE = 'var(--color-claude)';

const RAYS = [
  'M13.00 9.44 L11.13 0.41 L10.34 0.17 L9.64 0.62 L10.33 9.81Z',
  'M14.06 10.24 L16.62 2.43 L16.10 1.85 L15.32 1.91 L11.74 9.31Z',
  'M14.71 11.49 L19.87 6.44 L19.62 5.60 L18.84 5.22 L12.97 9.42Z',
  'M14.59 12.86 L22.36 10.88 L22.59 10.13 L22.12 9.50 L14.14 10.30Z',
  'M14.03 13.79 L21.45 15.03 L21.95 14.48 L21.76 13.76 L14.63 11.37Z',
  'M12.78 14.62 L18.72 19.71 L19.46 19.46 L19.71 18.72 L14.62 12.78Z',
  'M11.60 14.70 L15.17 22.76 L15.95 22.85 L16.49 22.29 L14.04 13.81Z',
  'M10.33 14.19 L9.72 23.19 L10.36 23.64 L11.11 23.39 L13.00 14.56Z',
  'M9.58 13.26 L5.56 20.20 L5.99 20.91 L6.81 21.04 L11.74 14.72Z',
  'M9.27 11.88 L3.06 15.58 L3.06 16.36 L3.68 16.84 L10.41 14.22Z',
  'M9.65 10.62 L0.63 10.95 L0.26 11.59 L0.58 12.25 L9.56 13.22Z',
  'M10.77 9.54 L3.47 5.34 L2.76 5.76 L2.63 6.58 L9.26 11.78Z',
  'M11.93 9.27 L7.51 2.82 L6.72 2.86 L6.29 3.52 L9.67 10.57Z',
];

export function ClaudeMark({ size, tone = 'brand', className, style, title }: {
  size?: number | string; tone?: 'brand' | 'current'; className?: string; style?: CSSProperties; title?: string;
}) {
  const label = title ? { role: 'img', 'aria-label': title } : { 'aria-hidden': true as const };
  return <svg className={`claude-mark${className ? ` ${className}` : ''}`} viewBox="0 0 24 24" width={size} height={size} focusable="false"
    data-tone={tone} style={{ color: tone === 'brand' ? CLAUDE_ORANGE : undefined, ...style }} {...label}>
    <g className="claude-mark-rays" fill="currentColor">
      {RAYS.map((d, index) => <path key={index} className="claude-mark-ray" d={d} style={{ '--ray': index } as CSSProperties} />)}
    </g>
    <circle className="claude-mark-hub" cx="12" cy="12" r="3.1" fill="currentColor" />
  </svg>;
}
