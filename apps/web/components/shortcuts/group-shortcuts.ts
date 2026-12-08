/* Package K, item 14: Cmd/Ctrl+G groups the current selection, Cmd/Ctrl+Shift+G ungroups (as in Figma and Keynote), for
   project folders, side panels and slides. Pure rules here (tested); the listener is ShortcutLayer. A shortcut runs the
   same action the selection's action bar offers, so its rules, wording and "why not" stay in one place. */

export type GroupCommand = 'group' | 'ungroup';
export interface KeyLike { key: string; code?: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }

/** Ctrl/Cmd+G → group, Ctrl/Cmd+Shift+G → ungroup. The physical G key counts too (an Arabic layout types "ل" there). */
export function groupCommandOf(event: KeyLike): GroupCommand | null {
  if (event.altKey || !(event.ctrlKey || event.metaKey)) return null;
  if (event.key?.toLowerCase() !== 'g' && event.code !== 'KeyG') return null;
  return event.shiftKey ? 'ungroup' : 'group';
}

const NOT_TEXT = new Set(['button', 'checkbox', 'radio', 'range', 'color', 'file', 'submit', 'reset', 'image', 'hidden']);
const TEXT_ROLES = new Set(['textbox', 'searchbox', 'combobox', 'spinbutton']);
/** True while the person types: a text input, a text area, a select, an editable region or a text-like ARIA widget. */
export function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as (Element & { isContentEditable?: boolean }) | null;
  if (!element || typeof (element as Element).closest !== 'function') return false;
  const tag = element.tagName?.toLowerCase();
  if (tag === 'textarea' || tag === 'select') return true;
  if (tag === 'input') return !NOT_TEXT.has(((element as HTMLInputElement).type || 'text').toLowerCase());
  if (element.isContentEditable) return true;
  const editable = element.closest('[contenteditable]');
  if (editable && editable.getAttribute('contenteditable') !== 'false') return true;
  const role = element.getAttribute('role');
  return Boolean(role && TEXT_ROLES.has(role));
}

/** The action-bar keys each command runs, in order of preference. Folders: "Group into a new group…" / "Ungroup…"
 * (group folders) before "Remove from group" (projects). Slides: "Group into a copy" / "Ungroup" (a copy) before "Take
 * out of the copy". Side panels: "Group" / "Ungroup". */
export const GROUP_ACTION_KEYS: Record<GroupCommand, readonly string[]> = { group: ['group', 'group-new'], ungroup: ['ungroup-groups', 'ungroup', 'leave'] };
export function commandOfAction(key: string): GroupCommand | null {
  return GROUP_ACTION_KEYS.group.includes(key) ? 'group' : GROUP_ACTION_KEYS.ungroup.includes(key) ? 'ungroup' : null;
}
export function pickGroupAction<T extends { key: string }>(actions: readonly T[], command: GroupCommand): T | null {
  for (const key of GROUP_ACTION_KEYS[command]) { const found = actions.find(action => action.key === key); if (found) return found; }
  return null;
}

export function isMacPlatform(platform = typeof navigator === 'undefined' ? '' : (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || '') {
  return /mac|iphone|ipad|ipod/iu.test(platform);
}
/** "⌘G" / "⇧⌘G" on a Mac, "Ctrl+G" / "Ctrl+Shift+G" elsewhere. */
export function shortcutLabel(command: GroupCommand, mac = isMacPlatform()): string {
  return command === 'group' ? (mac ? '⌘G' : 'Ctrl+G') : (mac ? '⇧⌘G' : 'Ctrl+Shift+G');
}
/** For aria-keyshortcuts: both modifier spellings, since either works. */
export function ariaShortcut(command: GroupCommand): string {
  return command === 'group' ? 'Control+G Meta+G' : 'Control+Shift+G Meta+Shift+G';
}

export interface SurfaceState { id: string; active: boolean; stamp: number; contains?: (node: Node) => boolean }
/** Which selection a shortcut acts on: the surface that holds the keyboard focus if it has a selection, otherwise the
 * one whose selection changed last. None: the browser keeps its own shortcut. */
export function chooseSurface<T extends SurfaceState>(surfaces: readonly T[], focused: Node | null): T | null {
  const live = surfaces.filter(surface => surface.active);
  if (focused) { const holder = live.find(surface => surface.contains?.(focused)); if (holder) return holder; }
  return live.reduce<T | null>((best, surface) => !best || surface.stamp > best.stamp ? surface : best, null);
}

/** One entry of the shortcuts list. `keys` parts are drawn as separate keys; `·` separates alternatives. */
export interface ShortcutEntry { keys: string; does: string }
export function groupShortcutEntries(mac = isMacPlatform()): ShortcutEntry[] {
  const mod = mac ? '⌘' : 'Ctrl'; const shift = mac ? '⇧' : 'Shift';
  return [{ keys: `${mod} G`, does: 'Group the selected folders, side panels or slides (slides: into a copy)' },
    { keys: `${mod} ${shift} G`, does: 'Ungroup: a group folder, a panel group or a copy; projects or slides leave their group' }];
}
