'use client';

/** The Cast Library card's corner button (owner 2026-12-05). "+" puts the person's profile panel straight into the
 * minimized panels (bottom right) without opening it; "−" closes that panel again. The plus folds into the minus: its
 * upright stroke shrinks away while the button turns over and fills green. The state is told by the icon and the
 * label, never by colour alone. */
export function ProfileToggle({ name, on, onToggle, className = '' }: { name: string; on: boolean; onToggle: () => void; className?: string }) {
  const label = on ? `Close ${name}’s profile panel` : `Add ${name}’s profile to the panels`;
  return <button type="button" className={`profile-toggle ${className}`.trim()} data-on={on || undefined} aria-pressed={on} aria-label={label}
    data-tip={on ? 'Close profile panel' : 'Add to panels'} data-tip-side="end" onClick={event => { event.stopPropagation(); onToggle(); }}>
    <svg className="profile-toggle-glyph" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <line className="profile-toggle-h" x1="5" y1="12" x2="19" y2="12" />
      <line className="profile-toggle-v" x1="12" y1="5" x2="12" y2="19" />
    </svg>
  </button>;
}
