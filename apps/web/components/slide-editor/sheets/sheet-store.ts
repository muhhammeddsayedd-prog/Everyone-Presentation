/** The Studio's side panels as plain data (owner 2026-12-04; one app-wide set since 2026-12-06). Tested without a browser.
 *
 * - One set for the whole app: a profile can be opened and kept on any page. Project panels (people, brief, a role…)
 *   carry their workspace and are keyed by it; they show only inside that workspace. Leaving it parks its open panels
 *   in the dock, and opening one from elsewhere goes back to the workspace first.
 * - Every panel has a key, and a key is open at most once. Asking for a panel that is already open brings it to the
 *   front. Asking for one that is minimized restores it, so the same profile is never open twice.
 * - `stack` lists the open panels, bottom first; the last one is in front.
 * - `dock` lists the minimized panels in the order the owner arranged them.
 * - A group is a named stack of panels that open and close together. Its name is "Group N" until it is renamed.
 *   Membership is kept while members are open; a group with fewer than two members dissolves.
 * - Only keys, ids, labels, groups and order are saved. Drafts never are. */

export type SheetKind = 'people' | 'brief' | 'project' | 'generate' | 'profile' | 'role' | 'manual' | 'replace';
export const SHEET_KINDS: readonly SheetKind[] = ['people', 'brief', 'project', 'generate', 'profile', 'role', 'manual', 'replace'];
/** Kinds that point at one record (a candidate, a role, a project person); the others are one per workspace. */
const WITH_ID: ReadonlySet<SheetKind> = new Set(['profile', 'role', 'replace']);

/** The workspace a project panel belongs to: where to go to show it, and the project name for its card. */
export interface SheetWorkspace { id: string; href: string; project: string | null }
export interface SheetRequest { kind: SheetKind; id?: string; label?: string; workspace?: SheetWorkspace | null }
export interface SheetEntry { key: string; kind: SheetKind; id: string | null; label: string | null; minimized: boolean; group: string | null; workspace?: SheetWorkspace | null }
export interface SheetGroup { id: string; name: string | null; no: number }
export interface SheetState {
  entries: Readonly<Record<string, SheetEntry>>;
  stack: readonly string[]; dock: readonly string[]; groups: readonly SheetGroup[];
  /** The next group number ("Group 3"), so names stay stable after a group is removed. */
  nextGroup: number;
}
/** A place in the dock: one panel, or a group (its members, in dock order). */
export type DockUnit = { kind: 'sheet'; id: string; keys: readonly [string] } | { kind: 'group'; id: string; keys: readonly string[]; group: SheetGroup };

export const EMPTY_SHEETS: SheetState = Object.freeze({ entries: {}, stack: [], dock: [], groups: [], nextGroup: 1 });

/** A profile is the same panel everywhere; every other kind is one per workspace (`brief@ws1`, `role:r1@ws1`). */
export function sheetKey(request: Pick<SheetRequest, 'kind' | 'id' | 'workspace'>): string {
  const base = WITH_ID.has(request.kind) ? `${request.kind}:${request.id ?? ''}` : request.kind;
  return request.kind !== 'profile' && request.workspace ? `${base}@${request.workspace.id}` : base;
}
const scopeOf = (request: SheetRequest): SheetWorkspace | null => request.kind === 'profile' ? null : request.workspace ?? null;
const sameScope = (a: SheetWorkspace | null | undefined, b: SheetWorkspace | null | undefined) => (a?.id ?? null) === (b?.id ?? null) && (a?.href ?? null) === (b?.href ?? null) && (a?.project ?? null) === (b?.project ?? null);
function newEntry(request: SheetRequest, minimized: boolean): SheetEntry {
  return { key: sheetKey(request), kind: request.kind, id: WITH_ID.has(request.kind) ? request.id ?? null : null, label: request.label ?? null, minimized, group: null, workspace: scopeOf(request) };
}
export const groupUnitId = (groupId: string) => `group:${groupId}`;
export const groupLabel = (group: SheetGroup) => group.name?.trim() || `Group ${group.no}`;

const without = (list: readonly string[], keys: ReadonlySet<string>) => list.filter(key => !keys.has(key));

/** Drops groups with fewer than two members and clears the group of their last member. */
function pruneGroups(state: SheetState): SheetState {
  const members = new Map<string, number>();
  for (const entry of Object.values(state.entries)) if (entry.group) members.set(entry.group, (members.get(entry.group) ?? 0) + 1);
  const alive = new Set([...members].filter(([, count]) => count >= 2).map(([id]) => id));
  if (alive.size === state.groups.length && state.groups.every(group => alive.has(group.id))) return state;
  const entries = Object.fromEntries(Object.entries(state.entries).map(([key, entry]) => [key, entry.group && !alive.has(entry.group) ? { ...entry, group: null } : entry]));
  return { ...state, entries, groups: state.groups.filter(group => alive.has(group.id)) };
}

/** Opens a panel: new keys go in front; an open one is raised; a minimized one is restored in front. */
export function openSheet(state: SheetState, request: SheetRequest): SheetState {
  const key = sheetKey(request); const entry = state.entries[key];
  if (!entry) return { ...state, entries: { ...state.entries, [key]: newEntry(request, false) }, stack: [...state.stack, key] };
  const scope = scopeOf(request); const relabel = Boolean(request.label && request.label !== entry.label); const rescope = Boolean(scope && !sameScope(scope, entry.workspace));
  const labelled = relabel || rescope ? { ...state, entries: { ...state.entries, [key]: { ...entry, ...(relabel ? { label: request.label! } : {}), ...(rescope ? { workspace: scope } : {}) } } } : state;
  return entry.minimized ? restoreSheets(labelled, [key]) : raiseSheet(labelled, key);
}

/** Puts a panel straight into the dock without showing it (the Cast Library's corner "+", owner 2026-12-05): a new
 * key joins the end of the dock minimized; an open one is minimized; one already in the dock stays where it is. */
export function addMinimized(state: SheetState, request: SheetRequest): SheetState {
  const key = sheetKey(request); const entry = state.entries[key];
  if (entry) return entry.minimized ? state : minimizeSheets(state, [key]);
  return { ...state, entries: { ...state.entries, [key]: newEntry(request, true) }, dock: [...state.dock, key] };
}

/** Names a panel (for example a profile once the person's name is known) without moving it. */
export function labelSheet(state: SheetState, key: string, label: string): SheetState {
  const entry = state.entries[key]; if (!entry || !label || entry.label === label) return state;
  return { ...state, entries: { ...state.entries, [key]: { ...entry, label } } };
}

export function raiseSheet(state: SheetState, key: string): SheetState {
  if (!state.stack.includes(key) || state.stack.at(-1) === key) return state;
  return { ...state, stack: [...state.stack.filter(item => item !== key), key] };
}

/** Minimized panels join the end of the dock (a group keeps its members together). */
export function minimizeSheets(state: SheetState, keys: readonly string[]): SheetState {
  const open = keys.filter(key => state.entries[key] && !state.entries[key].minimized);
  if (!open.length) return state;
  const moving = new Set(open); let dock = [...state.dock];
  for (const key of open) {
    const group = state.entries[key].group;
    const mate = group ? dock.findLastIndex(item => state.entries[item]?.group === group) : -1;
    if (mate >= 0) dock.splice(mate + 1, 0, key); else dock = [...dock, key];
  }
  const entries = { ...state.entries }; for (const key of open) entries[key] = { ...entries[key], minimized: true };
  return { ...state, entries, stack: without(state.stack, moving), dock };
}

/** Restores minimized panels in front, in the order given (the last ends in front). Open ones are raised. */
export function restoreSheets(state: SheetState, keys: readonly string[]): SheetState {
  const known = keys.filter(key => state.entries[key]); if (!known.length) return state;
  const moving = new Set(known);
  const entries = { ...state.entries }; for (const key of known) entries[key] = { ...entries[key], minimized: false };
  return { ...state, entries, dock: without(state.dock, moving), stack: [...without(state.stack, moving), ...known] };
}

export function closeSheets(state: SheetState, keys: readonly string[]): SheetState {
  const gone = new Set(keys.filter(key => state.entries[key])); if (!gone.size) return state;
  const entries = Object.fromEntries(Object.entries(state.entries).filter(([key]) => !gone.has(key)));
  return pruneGroups({ ...state, entries, stack: without(state.stack, gone), dock: without(state.dock, gone) });
}

/** The dock as places: a group sits where its first member is. */
export function dockUnits(state: SheetState): DockUnit[] {
  const units: DockUnit[] = []; const seen = new Set<string>();
  for (const key of state.dock) {
    const entry = state.entries[key]; if (!entry) continue;
    const group = entry.group ? state.groups.find(item => item.id === entry.group) : undefined;
    if (!group) { units.push({ kind: 'sheet', id: key, keys: [key] }); continue; }
    if (seen.has(group.id)) continue; seen.add(group.id);
    units.push({ kind: 'group', id: groupUnitId(group.id), group, keys: state.dock.filter(item => state.entries[item]?.group === group.id) });
  }
  return units;
}
/** Every panel key behind some dock places (a group gives all its minimized members). */
export function unitKeys(state: SheetState, unitIds: readonly string[]): string[] {
  const units = dockUnits(state); const wanted = new Set(unitIds);
  return units.filter(unit => wanted.has(unit.id)).flatMap(unit => [...unit.keys]);
}
/** The open members of a group, so a whole group comes back and goes away together. */
export function groupMates(state: SheetState, key: string): string[] {
  const group = state.entries[key]?.group; if (!group) return [key];
  return Object.values(state.entries).filter(entry => entry.group === group).map(entry => entry.key);
}

/** Puts the dock places in a new order (drag to arrange); unknown ids are ignored, missing places keep their order. */
export function arrangeDock(state: SheetState, unitIds: readonly string[]): SheetState {
  const units = dockUnits(state); const byId = new Map(units.map(unit => [unit.id, unit]));
  const ordered = [...unitIds.filter(id => byId.has(id)), ...units.map(unit => unit.id).filter(id => !unitIds.includes(id))];
  const dock = [...new Set(ordered)].flatMap(id => [...byId.get(id)!.keys]);
  return dock.every((key, n) => key === state.dock[n]) ? state : { ...state, dock };
}
/** Moves one dock place earlier (-1) or later (+1). */
export function moveDockUnit(state: SheetState, unitId: string, step: -1 | 1): SheetState {
  const ids = dockUnits(state).map(unit => unit.id); const at = ids.indexOf(unitId); const to = at + step;
  if (at < 0 || to < 0 || to >= ids.length) return state;
  [ids[at], ids[to]] = [ids[to], ids[at]];
  return arrangeDock(state, ids);
}

/** Groups the panels behind the given dock places. Members of an earlier group move into the new one. */
export function groupUnits(state: SheetState, unitIds: readonly string[], name: string | null = null): SheetState {
  const keys = unitKeys(state, unitIds); if (keys.length < 2) return state;
  const old = new Set(keys.map(key => state.entries[key].group).filter(Boolean) as string[]);
  // Panels of an older group that are open right now come along too, so a group never splits.
  const members = [...new Set([...keys, ...Object.values(state.entries).filter(entry => entry.group && old.has(entry.group)).map(entry => entry.key)])];
  const id = `g${state.nextGroup}`; const group: SheetGroup = { id, name, no: state.nextGroup };
  const entries = { ...state.entries }; for (const key of members) entries[key] = { ...entries[key], group: id };
  // The group sits where its first member was.
  const first = state.dock.findIndex(key => members.includes(key)); const rest = state.dock.filter(key => !members.includes(key));
  const docked = state.dock.filter(key => members.includes(key));
  const dock = [...rest.slice(0, Math.max(0, first)), ...docked, ...rest.slice(Math.max(0, first))];
  return pruneGroups({ ...state, entries, dock, groups: [...state.groups.filter(item => !old.has(item.id)), group], nextGroup: state.nextGroup + 1 });
}
export function ungroup(state: SheetState, groupId: string): SheetState {
  if (!state.groups.some(group => group.id === groupId)) return state;
  const entries = Object.fromEntries(Object.entries(state.entries).map(([key, entry]) => [key, entry.group === groupId ? { ...entry, group: null } : entry]));
  return { ...state, entries, groups: state.groups.filter(group => group.id !== groupId) };
}
export function renameGroup(state: SheetState, groupId: string, name: string): SheetState {
  const clean = name.trim().slice(0, 60) || null;
  return { ...state, groups: state.groups.map(group => group.id === groupId ? { ...group, name: clean } : group) };
}

/** Undo for a close in the list: the panels come back minimized at the end of the dock, in their groups when the
 * group can be rebuilt. Keys that are open again in the meantime are left alone. */
export function reopenMinimized(state: SheetState, closed: readonly SheetEntry[], groups: readonly SheetGroup[]): SheetState {
  const back = closed.filter(entry => !state.entries[entry.key]); if (!back.length) return state;
  const wanted = new Set(back.map(entry => entry.group).filter(Boolean) as string[]);
  const revived = groups.filter(group => wanted.has(group.id) && !state.groups.some(item => item.id === group.id));
  const known = new Set([...state.groups, ...revived].map(group => group.id));
  const entries = { ...state.entries };
  for (const entry of back) entries[entry.key] = { ...entry, minimized: true, group: entry.group && known.has(entry.group) ? entry.group : null };
  return pruneGroups({ ...state, entries, dock: [...state.dock, ...back.map(entry => entry.key)], groups: [...state.groups, ...revived] });
}

// ── Workspaces ───────────────────────────────────────────────────────────────────────────────────────────────────────
/** The workspace of a panel, or null for a profile (shown on every page). */
export const workspaceOf = (entry: SheetEntry | undefined): string | null => entry?.workspace?.id ?? null;

/** Parks the open project panels of every workspace not in `active` (the page was left): they join the dock. */
export function parkWorkspaces(state: SheetState, active: ReadonlySet<string>): SheetState {
  const away = state.stack.filter(key => { const id = workspaceOf(state.entries[key]); return id !== null && !active.has(id); });
  return away.length ? minimizeSheets(state, away) : state;
}

/** Keeps a workspace's panels pointing at where it is now (the open presentation, a renamed project). */
export function scopeWorkspace(state: SheetState, workspace: SheetWorkspace): SheetState {
  const stale = Object.values(state.entries).filter(entry => entry.workspace?.id === workspace.id && !sameScope(entry.workspace, workspace));
  if (!stale.length) return state;
  const entries = { ...state.entries }; for (const entry of stale) entries[entry.key] = { ...entry, workspace };
  return { ...state, entries };
}

/** Closes a workspace's panels whose record is gone (an archived role, a person taken out of the project). */
export function pruneWorkspace(state: SheetState, workspaceId: string, exists: (entry: SheetEntry) => boolean): SheetState {
  const gone = Object.values(state.entries).filter(entry => workspaceOf(entry) === workspaceId && !exists(entry)).map(entry => entry.key);
  return gone.length ? closeSheets(state, gone) : state;
}

/** Gives every project panel of an older, per-workspace arrangement its workspace (and so its new key). */
export function withWorkspace(state: SheetState, workspace: SheetWorkspace): SheetState {
  const rekey = new Map<string, string>(); const entries: Record<string, SheetEntry> = {};
  for (const entry of Object.values(state.entries)) {
    const scoped = entry.kind === 'profile' ? { ...entry, workspace: null } : { ...entry, workspace };
    const key = sheetKey({ kind: scoped.kind, id: scoped.id ?? undefined, workspace: scoped.workspace }); rekey.set(entry.key, key); entries[key] = { ...scoped, key };
  }
  const map = (list: readonly string[]) => list.map(key => rekey.get(key) ?? key);
  return { ...state, entries, stack: map(state.stack), dock: map(state.dock) };
}

/** Adds panels from another saved arrangement (an older one being folded in). Panels already here win; incoming
 * groups get new numbers so they never clash. Incoming open panels join the front, minimized ones the end of the dock. */
export function mergeSheets(state: SheetState, incoming: SheetState): SheetState {
  const fresh = Object.values(incoming.entries).filter(entry => !state.entries[entry.key]); if (!fresh.length) return state;
  const used = new Set(fresh.map(entry => entry.group).filter(Boolean) as string[]);
  const renumber = new Map<string, SheetGroup>(); let next = state.nextGroup;
  for (const group of incoming.groups) if (used.has(group.id)) { renumber.set(group.id, { id: `g${next}`, name: group.name, no: next }); next += 1; }
  const entries = { ...state.entries };
  for (const entry of fresh) entries[entry.key] = { ...entry, group: entry.group ? renumber.get(entry.group)?.id ?? null : null };
  const keys = new Set(fresh.map(entry => entry.key));
  return pruneGroups({ ...state, entries, nextGroup: next, groups: [...state.groups, ...renumber.values()],
    stack: [...state.stack, ...incoming.stack.filter(key => keys.has(key))], dock: [...state.dock, ...incoming.dock.filter(key => keys.has(key))] });
}

// ── Saving ─────────────────────────────────────────────────────────────────────────────────────────────
export interface SavedSheets { v: 1 | 2; entries: SheetEntry[]; stack: string[]; dock: string[]; groups: SheetGroup[]; nextGroup: number; view?: 'grid' | 'list' }

export function serializeSheets(state: SheetState, view: 'grid' | 'list'): SavedSheets {
  return { v: 2, entries: Object.values(state.entries), stack: [...state.stack], dock: [...state.dock], groups: [...state.groups], nextGroup: state.nextGroup, view };
}

/** Reads saved panels back (v2, or a v1 per-workspace save), keeping only well-formed ones whose record still exists.
 * Anything odd is dropped. */
export function hydrateSheets(raw: unknown, exists: (entry: SheetEntry) => boolean = () => true): { state: SheetState; view: 'grid' | 'list' } {
  const empty = { state: EMPTY_SHEETS, view: 'grid' as const };
  if (!raw || typeof raw !== 'object' || ((raw as SavedSheets).v !== 1 && (raw as SavedSheets).v !== 2)) return empty;
  const saved = raw as Partial<SavedSheets>; const text = (value: unknown) => typeof value === 'string' && value.length > 0 && value.length < 300 ? value : null;
  const entries: Record<string, SheetEntry> = {};
  for (const item of Array.isArray(saved.entries) ? saved.entries : []) {
    if (!item || typeof item !== 'object' || !SHEET_KINDS.includes(item.kind)) continue;
    const id = WITH_ID.has(item.kind) ? text(item.id) : null; if (WITH_ID.has(item.kind) && !id) continue;
    const scope = item.workspace && typeof item.workspace === 'object' ? item.workspace as Partial<SheetWorkspace> : null;
    const workspace = item.kind !== 'profile' && scope && text(scope.id) && text(scope.href)?.startsWith('/') ? { id: scope.id!, href: scope.href!, project: text(scope.project) } : null;
    const entry: SheetEntry = { key: sheetKey({ kind: item.kind, id: id ?? undefined, workspace }), kind: item.kind, id, label: text(item.label), minimized: item.minimized === true, group: text(item.group), workspace };
    if (exists(entry)) entries[entry.key] = entry;
  }
  const keys = (list: unknown, minimized: boolean) => [...new Set((Array.isArray(list) ? list : []).filter((key): key is string => typeof key === 'string' && entries[key]?.minimized === minimized))];
  const stack = keys(saved.stack, false); const dock = keys(saved.dock, true);
  // Panels missing from both lists still show up: open at the front, minimized at the end of the dock.
  for (const entry of Object.values(entries)) { const list = entry.minimized ? dock : stack; if (!list.includes(entry.key)) list.push(entry.key); }
  const groups = (Array.isArray(saved.groups) ? saved.groups : []).filter(group => group && text(group.id) && Number.isInteger(group.no))
    .map(group => ({ id: group.id, name: text(group.name), no: group.no }));
  const nextGroup = Math.max(Number.isInteger(saved.nextGroup) ? saved.nextGroup! : 1, ...groups.map(group => group.no + 1));
  const known = new Set(groups.map(group => group.id));
  for (const entry of Object.values(entries)) if (entry.group && !known.has(entry.group)) entries[entry.key] = { ...entry, group: null };
  return { state: pruneGroups({ entries, stack, dock, groups, nextGroup }), view: saved.view === 'list' ? 'list' : 'grid' };
}

// ── A small external store around the reducer ────────────────────────────────────────────────────────────────────────
type Listener = () => void;
export interface SheetStore { get: () => SheetState; set: (update: (state: SheetState) => SheetState) => void; subscribe: (listener: Listener) => () => void }
export function createSheetStore(initial: SheetState = EMPTY_SHEETS): SheetStore {
  let state = initial; const listeners = new Set<Listener>();
  return {
    get: () => state,
    set: update => { const next = update(state); if (next === state) return; state = next; for (const listener of [...listeners]) listener(); },
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}
