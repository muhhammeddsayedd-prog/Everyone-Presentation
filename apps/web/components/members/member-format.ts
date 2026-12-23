import type { MemberRole } from '../../../../packages/domain/src/members-types';

/* Shared wording and date helpers for the members panel, the invite form and the accept page (m47). */

export const ROLE_LABEL: Record<MemberRole, string> = { viewer: 'Viewer', editor: 'Editor', manager: 'Manager' };
export const ROLE_HINT: Record<MemberRole, string> = {
  viewer: 'Sees the project and its presentations.',
  editor: 'Builds the presentation: people, slides and sharing.',
  manager: 'Everything an editor does, plus inviting and managing people.',
};
export type Duration = '7' | '30' | '90' | 'custom' | 'never';
export const DURATIONS: { value: Duration; label: string }[] = [
  { value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' },
  { value: 'custom', label: 'Until a date' }, { value: 'never', label: 'Never ends' },
];

/** The access end for a duration choice: end of the chosen day (local time) or null for never. */
export function accessEnd(duration: Duration, customDate: string, now = new Date()): string | null {
  if (duration === 'never') return null;
  if (duration === 'custom') {
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(customDate)) throw new Error('Choose the last day of access.');
    const [y, m, d] = customDate.split('-').map(Number);
    const end = new Date(y, m - 1, d, 23, 59, 0, 0);
    if (Number.isNaN(end.getTime()) || end.getTime() <= now.getTime()) throw new Error('Choose a day in the future.');
    return end.toISOString();
  }
  const end = new Date(now); end.setDate(end.getDate() + Number(duration)); end.setHours(23, 59, 0, 0);
  return end.toISOString();
}

export function formatDay(value: string | null | undefined): string {
  if (!value) return 'Never';
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(value));
}
export function formatWhen(value: string | null | undefined): string {
  if (!value) return 'Not yet';
  const days = Math.floor((Date.now() - Date.parse(value)) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 30) return `${days} days ago`;
  return formatDay(value);
}
/** Emails typed or pasted as a list: commas, semicolons, spaces or new lines; lower-cased and de-duplicated. */
export function splitEmails(value: string): string[] {
  return [...new Set(value.split(/[\s,;]+/u).map(item => item.trim().toLowerCase()).filter(Boolean))];
}
export const looksLikeEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(value);

/** Most addresses one invite sends (each gets its own link). */
export const MAX_INVITES = 20;
/** The chip field's typing: everything before the last separator becomes chips, the rest stays in the box.
 * `final` (Enter, blur, paste) turns the whole text into chips. Chips stay unique and in typing order. */
export function takeEmails(chips: string[], text: string, final = false): { chips: string[]; rest: string } {
  const cut = final ? text.length : Math.max(text.lastIndexOf(','), text.lastIndexOf(';'), text.search(/\s(?=\S*$)/u));
  if (cut < 0) return { chips, rest: text };
  const added = splitEmails(text.slice(0, cut)).filter(item => !chips.includes(item));
  return { chips: added.length ? [...chips, ...added] : chips, rest: final ? '' : text.slice(cut + 1).trimStart() };
}
export const initialsOf = (name: string) => name.split(/\s+/u).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase() || '?';

/** Copy text to the clipboard; false when the browser refuses (the link stays selectable on screen). */
/** Copy text. Inside Kylon's window (c23) the clipboard API is refused, so the older copy command is used, which the
 * browser still allows during the click. false: ask the person to select and copy it themselves. */
export async function copyText(value: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(value); return true; } catch { /* Refused (a sandboxed frame): try the older way. */ }
  return copyWithCommand(value);
}
function copyWithCommand(value: string): boolean {
  if (typeof document === 'undefined') return false;
  const field = document.createElement('textarea');
  field.value = value; field.setAttribute('readonly', ''); field.setAttribute('aria-hidden', 'true');
  field.style.position = 'fixed'; field.style.top = '0'; field.style.left = '0'; field.style.opacity = '0'; field.style.pointerEvents = 'none';
  const focused = document.activeElement as HTMLElement | null;
  document.body.appendChild(field); field.select();
  let copied: boolean;
  try { copied = document.execCommand('copy'); } catch { copied = false; }
  field.remove(); focused?.focus?.({ preventScroll: true });
  return copied;
}
