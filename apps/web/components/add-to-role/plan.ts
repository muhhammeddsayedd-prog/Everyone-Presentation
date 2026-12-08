/** Add to role (package I, item 10): the batching rules of the popup as plain data, tested without a browser.
 *
 * - Each person gets their own target: a slot (one slide) of a role in the chosen project, or none yet.
 * - A person is on a slide once (package D, m69d): a slot they are already on is never a target ("On this slide").
 *   Being on other slides of the presentation is fine and only shown.
 * - A person who does not meet the role's requirements (m38) is sent only after an explicit override tick.
 * - The batch goes in one request (casting-moves with add_only, at most 30 moves per request) and is undone in one step.
 *   Each person's outcome is kept on their row: added rows are done, failed rows stay for a retry.
 * The casting rules themselves stay in the database; this only decides what is sent. */

export interface PersonIn { candidateId: string; name: string | null }
export interface SlotPick { id: string; roleId: string; label: string; sortOrder: number; hidden: boolean }
export interface RolePick { id: string; name: string; sortOrder: number; filtered: boolean; filterSummary: string | null; slots: SlotPick[] }
/** The chosen project's casting: its roles (with their slides) and where each library person already is. */
export interface CastingPicture {
  roles: RolePick[];
  /** Library candidate id → slot ids they are on (active casting choices of every lane). */
  onSlots: ReadonlyMap<string, ReadonlySet<string>>;
  /** Slot id → number of people on it (for open counts). */
  filled: ReadonlyMap<string, number>;
}
/** m38 fit per library person and role: true fits, false does not, undefined unknown or no requirements. */
export type Fits = Readonly<Record<string, Readonly<Record<string, { fits: boolean; reason: string } | undefined>>>>;

export type Lane = 'pool' | 'picked' | 'final';
export type FinalPosition = 'auto' | 'main' | 'backup';
export type RowResult =
  | { status: 'added'; assignmentId: string; slotId: string }
  | { status: 'already_on_slide' | 'needs_override' | 'failed'; message: string };
export interface Row { candidateId: string; name: string | null; slotId: string | null; override: boolean; selected: boolean; result: RowResult | null }

export type RowState = 'pick' | 'on_slide' | 'unfit' | 'ready' | 'added' | 'failed';
export interface RowView { state: RowState; note: string | null; elsewhere: string | null; slot: SlotPick | null; role: RolePick | null }

export const MOVES_PER_REQUEST = 30;

export function slotOf(picture: CastingPicture, slotId: string | null): { slot: SlotPick; role: RolePick } | null {
  if (!slotId) return null;
  for (const role of picture.roles) { const slot = role.slots.find(item => item.id === slotId); if (slot) return { slot, role }; }
  return null;
}
const onSlot = (picture: CastingPicture, candidateId: string, slotId: string) => picture.onSlots.get(candidateId)?.has(slotId) ?? false;

/** How a slide reads in pickers: the role name, plus the slot label when the role has several slides. */
export function slotName(role: RolePick, slot: SlotPick): string {
  return role.slots.length > 1 ? `${role.name} · ${slot.label}` : role.name;
}

/** The slide of a role a person goes to by default: the first one they are not on yet (empty ones first), else none. */
export function defaultSlot(picture: CastingPicture, role: RolePick, candidateId: string): string | null {
  const free = role.slots.filter(slot => !onSlot(picture, candidateId, slot.id));
  const empty = free.find(slot => !(picture.filled.get(slot.id) ?? 0));
  return (empty ?? free[0])?.id ?? null;
}

/** Open slides of a role (nobody on them yet). */
export const openCount = (picture: CastingPicture, role: RolePick) => role.slots.filter(slot => !(picture.filled.get(slot.id) ?? 0)).length;

/** Rows for the people handed to the popup: each person once, in the order given. */
export function initialRows(people: readonly PersonIn[]): Row[] {
  const seen = new Set<string>(); const rows: Row[] = [];
  for (const person of people) { if (seen.has(person.candidateId)) continue; seen.add(person.candidateId);
    rows.push({ candidateId: person.candidateId, name: person.name, slotId: null, override: false, selected: false, result: null }); }
  return rows;
}

const done = (row: Row) => row.result?.status === 'added';

/** "Set all to…" (or "Set selected to…" while some rows are ticked): a role gives each person their own default slide
 * of it; a slot is used as is. Added rows keep their place; a new target clears an old outcome and override tick. */
export function setTarget(rows: readonly Row[], picture: CastingPicture, target: { roleId: string } | { slotId: string }, onlySelected = rows.some(row => row.selected)): Row[] {
  return rows.map(row => {
    if (done(row) || (onlySelected && !row.selected)) return row;
    const slotId = 'slotId' in target ? target.slotId : (() => { const role = picture.roles.find(item => item.id === target.roleId); return role ? defaultSlot(picture, role, row.candidateId) : null; })();
    return slotId === row.slotId ? row : { ...row, slotId, override: false, result: null };
  });
}
export function setRowSlot(rows: readonly Row[], candidateId: string, slotId: string | null): Row[] {
  return rows.map(row => row.candidateId === candidateId && !done(row) && row.slotId !== slotId ? { ...row, slotId, override: false, result: null } : row);
}
export function setOverride(rows: readonly Row[], candidateId: string, override: boolean): Row[] {
  return rows.map(row => row.candidateId === candidateId ? { ...row, override } : row);
}
export function toggleSelected(rows: readonly Row[], candidateId: string): Row[] {
  return rows.map(row => row.candidateId === candidateId && !done(row) ? { ...row, selected: !row.selected } : row);
}
export function selectAllRows(rows: readonly Row[], selected: boolean): Row[] { return rows.map(row => done(row) ? row : { ...row, selected }); }
/** A new project: every target and outcome belongs to the old one. */
export function resetTargets(rows: readonly Row[]): Row[] { return rows.map(row => ({ ...row, slotId: null, override: false, result: null, selected: false })); }

/** Where a person already is in the presentation, by slide name ("Mother · Slide 2, Waiter"), other than `slotId`. */
export function elsewhere(picture: CastingPicture, candidateId: string, slotId: string | null): string | null {
  const ids = picture.onSlots.get(candidateId); if (!ids?.size) return null;
  const names: string[] = [];
  for (const role of picture.roles) for (const slot of role.slots) if (slot.id !== slotId && ids.has(slot.id)) names.push(slotName(role, slot));
  if (!names.length) return null;
  return names.length > 3 ? `${names.slice(0, 3).join(', ')} +${names.length - 3}` : names.join(', ');
}

export function rowView(row: Row, picture: CastingPicture, fits: Fits): RowView {
  const found = slotOf(picture, row.slotId); const role = found?.role ?? null; const slot = found?.slot ?? null;
  const other = elsewhere(picture, row.candidateId, row.slotId);
  const view = (state: RowState, note: string | null): RowView => ({ state, note, elsewhere: other, slot, role });
  if (row.result?.status === 'added') return view('added', 'Added');
  if (!found) return view('pick', row.slotId ? 'That slide is no longer in the presentation' : null);
  if (onSlot(picture, row.candidateId, found.slot.id) || row.result?.status === 'already_on_slide') return view('on_slide', 'Already on this slide');
  const fit = fits[row.candidateId]?.[found.role.id];
  if (fit && !fit.fits && !row.override) return view('unfit', fit.reason ? `Doesn't fit the role's filters: ${fit.reason}` : "Doesn't fit the role's filters");
  if (row.result?.status === 'failed' || row.result?.status === 'needs_override') return view('failed', row.result.message);
  return view('ready', null);
}

/** The rows that will be sent now. */
export function readyRows(rows: readonly Row[], picture: CastingPicture, fits: Fits): Row[] {
  return rows.filter(row => { const state = rowView(row, picture, fits).state; return state === 'ready' || state === 'failed'; });
}

/** Footer line: "6 to Mother, 4 to Waiter · 1 needs override · 2 without a role". */
export function summary(rows: readonly Row[], picture: CastingPicture, fits: Fits): { text: string; ready: number } {
  const by = new Map<string, number>(); let unfit = 0; let pick = 0; let onSlide = 0; let added = 0;
  for (const row of rows) {
    const view = rowView(row, picture, fits);
    if (view.state === 'ready' || view.state === 'failed') by.set(view.role!.name, (by.get(view.role!.name) ?? 0) + 1);
    else if (view.state === 'unfit') unfit++; else if (view.state === 'pick') pick++; else if (view.state === 'on_slide') onSlide++; else if (view.state === 'added') added++;
  }
  const ready = [...by.values()].reduce((sum, n) => sum + n, 0);
  const parts = [[...by].map(([name, n]) => `${n} to ${name}`).join(', '), unfit && `${unfit} ${unfit === 1 ? 'needs' : 'need'} override`,
    onSlide && `${onSlide} already on that slide`, pick && `${pick} without a role`, added && `${added} added`].filter(Boolean) as string[];
  return { text: parts.join(' · ') || 'Choose a role for each person', ready };
}

/** One casting-moves move per ready row (package D's API through the connector route; the lane and Main/Backup apply to
 * the whole batch: Final holds only Main and Backup, and with "auto" the slot decides). */
export interface Move { candidate_id: string; slot_id: string; role_id: string; lane?: Lane; position?: 'main' | 'backup'; override_requirements?: true }
export function buildMoves(rows: readonly Row[], picture: CastingPicture, fits: Fits, lane: Lane, position: FinalPosition): { moves: Move[]; candidates: string[] } {
  const moves: Move[] = []; const candidates: string[] = [];
  for (const row of readyRows(rows, picture, fits)) {
    const found = slotOf(picture, row.slotId)!;
    // Selection: no lane, so the new choice starts in the everyone lane (an existing one is never sent: add_only).
    const move: Move = { candidate_id: row.candidateId, slot_id: found.slot.id, role_id: found.role.id, ...(lane === 'pool' ? {} : { lane }) };
    if (lane === 'final' && position !== 'auto') move.position = position;
    if (row.override) move.override_requirements = true;
    moves.push(move); candidates.push(row.candidateId);
  }
  return { moves, candidates };
}
export function chunks<T>(items: readonly T[], size = MOVES_PER_REQUEST): T[][] {
  const out: T[][] = []; for (let n = 0; n < items.length; n += size) out.push(items.slice(n, n + size)); return out;
}

/** One row of the connector's answer (move = index in that request's moves). */
export interface MoveResult { move: number; status: string; assignment_id?: string | null; slot_id?: string; reason?: string; code?: string }
/** Puts each answer on its person's row. A request that failed as a whole marks its people failed with its message. */
export function applyResults(rows: readonly Row[], answers: readonly { candidates: readonly string[]; results?: readonly MoveResult[]; error?: string }[]): Row[] {
  const outcome = new Map<string, RowResult>();
  for (const answer of answers) answer.candidates.forEach((candidateId, index) => {
    if (answer.error !== undefined) { outcome.set(candidateId, { status: 'failed', message: answer.error }); return; }
    const result = answer.results?.find(item => item.move === index);
    if (!result) outcome.set(candidateId, { status: 'failed', message: 'No answer for this person. Try again.' });
    else if (result.status === 'placed' && result.assignment_id && result.slot_id) outcome.set(candidateId, { status: 'added', assignmentId: result.assignment_id, slotId: result.slot_id });
    else if (result.status === 'already_on_slide') outcome.set(candidateId, { status: 'already_on_slide', message: 'Already on this slide' });
    else if (result.status === 'needs_confirmation') outcome.set(candidateId, { status: 'needs_override', message: result.reason ?? "Doesn't fit the role's filters. Tick override to add anyway." });
    else outcome.set(candidateId, { status: 'failed', message: result.reason ?? 'Could not be added. Try again.' });
  });
  return rows.map(row => {
    const result = outcome.get(row.candidateId); if (!result) return row;
    // A requirements refusal (the role changed meanwhile) asks for the override tick again.
    return { ...row, result, selected: false, override: result.status === 'needs_override' ? false : row.override };
  });
}

/** The batch's undo: every casting choice this popup created (one remove move each). */
export function undoMoves(added: readonly { assignmentId: string }[]): { remove: true; assignment_id: string }[] {
  return added.map(item => ({ remove: true, assignment_id: item.assignmentId }));
}
export const addedRows = (rows: readonly Row[]) => rows.flatMap(row => row.result?.status === 'added' ? [{ candidateId: row.candidateId, assignmentId: row.result.assignmentId, slotId: row.result.slotId }] : []);

/** People on slides this batch just filled, folded into the picture so the rows read "Already on this slide" after an
 * add and a second Add never sends them again. */
export function withAdded(picture: CastingPicture, added: readonly { candidateId: string; slotId: string }[]): CastingPicture {
  if (!added.length) return picture;
  const onSlots = new Map([...picture.onSlots].map(([key, value]) => [key, new Set(value)]));
  const filled = new Map(picture.filled);
  for (const item of added) { let set = onSlots.get(item.candidateId); if (!set) onSlots.set(item.candidateId, set = new Set());
    if (!set.has(item.slotId)) { set.add(item.slotId); filled.set(item.slotId, (filled.get(item.slotId) ?? 0) + 1); } }
  return { ...picture, onSlots, filled };
}
