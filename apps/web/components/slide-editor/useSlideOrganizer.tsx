'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import type { PresentationCopy } from '../../../../packages/domain/src/copies-types';
import { useToast } from '../ui/Toast';
import type { StageDeck, StagePage } from '../workspace/stage-pages';
import { useWorkspaceDraft } from '../workspace/WorkspaceDraftProvider';
import { useCommands } from './commands';
import { requestCopyEdit } from './CopyLayer';
import { addToCopy, deleteSlides, DELETE_UNDO_MS, forgetPendingDeletion, groupIntoCopy, isSlidePage, moveSlide, planMove, planSlideDeletion, readPendingDeletion, removeFromCopies, restoreDeletion, setSlidesHidden, slotIdsOf, ungroupCopy } from './copy-ops';
import { DeleteSlidesDialog } from './DeleteSlidesDialog';
import { AddToRoleDialog } from '../add-to-role/AddToRoleDialog';
import { addSlide } from './insert-ops';
import { castOnSlide, type CarryPerson, type InsertPosition } from './slide-insert';
import type { SlideAction } from './SlideActionBar';
import { useGroupShortcuts } from '../shortcuts/ShortcutLayer';
import { railBlocks, type RailBlock } from './slide-plans';
export { railBlocks, type RailBlock };
import { EMPTY_SELECTION, extendSlide, pickSlide, pruneSelection, selectAll, type SlideSelection } from './slide-selection';

const openStore = (workspaceId: string) => `eps.slideEditor.copiesOpen.${workspaceId}`;
function readOpen(workspaceId: string): string[] { try { const value = JSON.parse(window.localStorage.getItem(openStore(workspaceId)) ?? '[]'); return Array.isArray(value) ? value.filter(item => typeof item === 'string') : []; } catch { return []; } }

export interface ContextBar { at: { x: number; y: number } }
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Slide selection, the slide action bars, copy grouping and deleting, shared by the strip and the All slides gallery. */
/** `goTo` makes a slide current where you are (strip and gallery stay); `show` also brings the slide view forward. */
export function useSlideOrganizer({ deck, currentKey, goTo, show }: { deck: StageDeck | null; currentKey: string; goTo: (key: string) => void; show: (key: string) => void }) {
  const draft = useWorkspaceDraft(); const commands = useCommands(); const toast = useToast();
  const source = draft?.source ?? null; const workspaceId = source?.workspace.id ?? '';
  const pages = useMemo(() => deck?.pages ?? [], [deck]); const order = useMemo(() => pages.map(page => page.key), [pages]);
  const byKey = useMemo(() => new Map(pages.map(page => [page.key, page])), [pages]);
  const [raw, setSelection] = useState<SlideSelection>(EMPTY_SELECTION);
  const selection = pruneSelection(raw, order);
  const [bar, setBar] = useState<ContextBar | null>(null);
  const [deleting, setDeleting] = useState<{ slotIds: string[]; slides: number; copy: PresentationCopy | null } | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  // Package M: the carry-over popup for a new slide next to a slide with cast.
  const [carrying, setCarrying] = useState<{ sourceSlotId: string; sourceLabel: string; roleName: string; position: InsertPosition; people: CarryPerson[] } | null>(null);
  const [pinned, setPinned] = useState<string[]>([]);
  const [announce, setAnnounce] = useState('');
  // eslint-disable-next-line react-hooks/set-state-in-effect -- restores this workspace's saved open slides once it is known
  useEffect(() => { if (workspaceId) setPinned(readOpen(workspaceId)); }, [workspaceId]);
  const copies = useMemo(() => new Map((source?.copies ?? []).map(copy => [copy.id, copy])), [source?.copies]);
  // Hidden slides (m49): kept here, greyed and marked; every generated PDF leaves them out, in every lane.
  const hiddenSlots = useMemo(() => new Set((source?.slots ?? []).filter(slot => slot.hidden).map(slot => slot.id)), [source?.slots]);
  /** A slide page is hidden when all its slots are; a copy title page when every slide of the copy is. */
  const isHidden = useCallback((page: StagePage): boolean => {
    const slotsHidden = (item: StagePage) => { const ids = slotIdsOf(item); return ids.length > 0 && ids.every(id => hiddenSlots.has(id)); };
    if (page.kind === 'copy' && page.copyId) { const members = pages.filter(item => item.copyId === page.copyId && isSlidePage(item)); return members.length > 0 && members.every(slotsHidden); }
    return isSlidePage(page) && slotsHidden(page);
  }, [pages, hiddenSlots]);
  const current = byKey.get(currentKey);
  const isOpen = useCallback((copyId: string) => pinned.includes(copyId) || hover === copyId || current?.copyId === copyId, [pinned, hover, current?.copyId]);
  const togglePin = useCallback((copyId: string) => setPinned(list => {
    const next = list.includes(copyId) ? list.filter(item => item !== copyId) : [...list, copyId];
    try { window.localStorage.setItem(openStore(workspaceId), JSON.stringify(next)); } catch { /* per-browser convenience only */ }
    return next;
  }), [workspaceId]);

  const selected = useMemo(() => new Set(selection.keys), [selection.keys]);
  const chosen = selection.keys.map(key => byKey.get(key)).filter((page): page is StagePage => !!page);
  const say = (keys: readonly string[]) => setAnnounce(keys.length > 1 ? `${keys.length} slides selected` : '');
  // Package K: Cmd/Ctrl+G groups the chosen slides into a copy, Cmd/Ctrl+Shift+G ungroups (the same bar actions).
  useGroupShortcuts('slides', { label: 'slides', selection: selection.keys, actions: () => actions() });

  /** A click in the strip or the gallery: plain opens that slide; Ctrl/Cmd adds or removes; Shift selects the range. */
  const pick = useCallback((key: string, event?: Pick<MouseEvent, 'ctrlKey' | 'metaKey' | 'shiftKey'>) => {
    const toggle = Boolean(event && (event.ctrlKey || event.metaKey)); const range = Boolean(event?.shiftKey);
    setSelection(value => { const next = pickSlide(pruneSelection(value, order), order, key, { toggle, range }); say(next.keys); return next; });
    if (!toggle && !range) goTo(key);
  }, [order, goTo]);
  const clear = useCallback(() => { setSelection(EMPTY_SELECTION); setAnnounce(''); }, []);
  // Opening a slide by other means (arrows, the canvas) keeps a lone selection on it.
  // The cover and the closing page are never chosen implicitly, so Ctrl click from them starts a fresh choice.
  const currentFixed = current ? !isSlidePage(current) && current.kind !== 'copy' : true;
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the selection follows the slide opened by other means
  useEffect(() => { setSelection(value => value.keys.length > 1 ? value : currentFixed ? EMPTY_SELECTION : { keys: [currentKey], anchor: currentKey }); }, [currentKey, currentFixed]);

  const openBar = useCallback((key: string, at: { x: number; y: number }) => {
    setSelection(value => value.keys.includes(key) ? value : { keys: [key], anchor: key });
    setBar({ at });
  }, []);
  const onContext = useCallback((key: string) => (event: MouseEvent) => { event.preventDefault(); openBar(key, { x: event.clientX, y: event.clientY }); }, [openBar]);

  // ---- actions -------------------------------------------------------------------------------------------------
  const roles = useMemo(() => source?.roles ?? [], [source?.roles]); const slots = useMemo(() => source?.slots ?? [], [source?.slots]);
  const readOnly = !commands.canWrite ? 'You can view this workspace, but not change it' : commands.busy ? 'Saving the last change' : false;
  const slidesChosen = chosen.filter(isSlidePage); const slotIds = [...new Set(slidesChosen.flatMap(slotIdsOf))];
  const inCopy = slotIds.filter(id => [...copies.values()].some(copy => copy.slot_ids.includes(id)));
  const copyName = (copy: PresentationCopy) => pages.find(page => page.kind === 'copy' && page.copyId === copy.id)?.label ?? 'the copy';
  const slideName = (page: StagePage) => page.label || 'this slide';

  /** The eye button (owner 2026-12-06): open eye = shown (Hide), closed eye = hidden (Show). Mixed choices hide. */
  function hideAction(ids: string[], count: number): SlideAction {
    const already = ids.filter(id => hiddenSlots.has(id)); const allHidden = ids.length > 0 && already.length === ids.length;
    const what = count > 1 ? `${count} slides` : 'slide';
    return { key: 'hide', icon: allHidden ? 'eye-closed' : 'eye', label: `${allHidden ? 'Show' : 'Hide'} ${what}`,
      disabled: ids.length ? readOnly : 'This slide has no slot to hide', onSelect: () => void commands.run(setSlidesHidden(workspaceId, ids, !allHidden, already, count)) };
  }
  /** The Show action for one hidden page (the canvas chip). */
  function showAction(page: StagePage): SlideAction {
    const members = page.kind === 'copy' && page.copyId ? pages.filter(item => item.copyId === page.copyId && isSlidePage(item)) : [page];
    return hideAction([...new Set(members.flatMap(slotIdsOf))], members.length);
  }
  const assignments = useMemo(() => source?.assignments ?? [], [source?.assignments]);
  /** Opens the delete confirmation for slides (or a copy with its slides); nothing is sent until it is confirmed. */
  function startDelete(ids: string[], slides: number, copy: PresentationCopy | null = null) {
    const plan = planSlideDeletion(roles, slots, assignments, ids, true);
    if ('kind' in plan && !copy) { toast({ message: plan.reason, tone: 'error' }); return; }
    setDeleting({ slotIds: ids, slides, copy });
  }
  // A deletion made shortly before a reload can still be undone for the rest of its ten seconds.
  const offered = useRef<string | null>(null);
  useEffect(() => {
    if (!workspaceId || !commands.canWrite || offered.current === workspaceId) return; offered.current = workspaceId;
    const pending = readPendingDeletion(workspaceId); if (!pending) return;
    const undo = restoreDeletion(workspaceId, pending.roleIds, pending.label);
    toast({ message: `${pending.label}: you can still undo this.`, timeout: Math.max(1000, Math.min(DELETE_UNDO_MS, pending.expiresAt - Date.now())),
      action: { label: 'Undo', onSelect: async () => { await commands.run({ label: undo.label ?? 'Undo delete', done: `${pending.label} undone.`, run: async send => { await undo.run(send); } }); } } });
    const timer = setTimeout(() => forgetPendingDeletion(workspaceId), Math.max(0, pending.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [workspaceId, commands, toast]);
  /** Package M (item 13): a new slide of the same role just above or below a slide. A slide with cast first asks who to
   * carry over (package I's popup, Carry cast over); an empty slide is added at once. */
  const insertTarget = useCallback((page: StagePage, position: InsertPosition) => {
    const ids = slotIdsOf(page); const slotId = position === 'before' ? ids[0] : ids[ids.length - 1];
    const slot = slotId ? slots.find(row => row.id === slotId) : undefined; const role = slot ? roles.find(row => row.id === slot.role_id) : undefined;
    return slot && role ? { slot, role } : null;
  }, [slots, roles]);
  const insert = useCallback((page: StagePage, position: InsertPosition) => {
    const target = insertTarget(page, position); if (!target || !commands.canWrite || commands.busy) return;
    const { slot, role } = target;
    const people = castOnSlide(slot.id, assignments, source?.pool ?? []);
    const request = { roleName: role.name, sourceSlotId: slot.id, sourceLabel: slot.label || page.label, position };
    if (!people.length) { void commands.run(addSlide(workspaceId, { ...request, carryAssignmentIds: [] })); return; }
    setCarrying({ ...request, people });
  }, [insertTarget, commands, assignments, source?.pool, workspaceId]);
  const insertAction = (page: StagePage, position: InsertPosition): SlideAction => {
    const target = insertTarget(page, position);
    return { key: position === 'before' ? 'add-before' : 'add-after', icon: 'plus', label: position === 'before' ? 'Add slide above' : 'Add slide below', split: position === 'before',
      disabled: target ? readOnly : 'This page has no slot', onSelect: () => insert(page, position) };
  };
  const carryDialog: ReactNode = carrying ? <AddToRoleDialog actorId="" people={carrying.people.map(person => ({ candidateId: person.candidateId, name: person.name }))}
    onClose={() => setCarrying(null)}
    carry={{ roleName: carrying.roleName, where: `${carrying.position === 'before' ? 'above' : 'below'} ${carrying.sourceLabel}`,
      onConfirm: candidateIds => {
        const ids = carrying.people.filter(person => candidateIds.includes(person.candidateId)).map(person => person.assignmentId);
        void commands.run(addSlide(workspaceId, { roleName: carrying.roleName, sourceSlotId: carrying.sourceSlotId, sourceLabel: carrying.sourceLabel, position: carrying.position, carryAssignmentIds: ids }));
      } }} /> : null;

  function actions(): SlideAction[] {
    const only = chosen.length === 1 ? chosen[0] : null;
    if (only?.kind === 'copy' && only.copyId) {
      const copy = copies.get(only.copyId); const id = only.copyId;
      const members = pages.filter(page => page.copyId === id && page.kind !== 'copy');
      const memberSlots = [...new Set(members.filter(isSlidePage).flatMap(slotIdsOf))];
      return [
        hideAction(memberSlots, members.length),
        { key: 'rename', icon: 'edit', label: 'Rename the copy', disabled: !copy ? 'This copy is still loading' : readOnly, onSelect: () => { show(only.key); requestCopyEdit(id); } },
        { key: 'pin', icon: 'pin', label: pinned.includes(id) ? 'Keep closed in the strip' : 'Keep open in the strip', pressed: pinned.includes(id), onSelect: () => togglePin(id) },
        { key: 'select', icon: 'select', label: `Select its ${plural(members.length, 'slide')}`, disabled: members.length ? false : 'It has no slides', onSelect: () => { const keys = members.map(page => page.key); setSelection({ keys, anchor: keys[0] ?? null }); say(keys); } },
        { key: 'ungroup', icon: 'ungroup', label: 'Ungroup', split: true, disabled: !copy ? 'This copy is still loading' : readOnly, onSelect: () => { if (copy) void commands.run(ungroupCopy(workspaceId, copy, only.label)); } },
        // Viewers and view-only guests never see Delete (item 20).
        ...(commands.canWrite ? [{ key: 'delete', icon: 'trash', danger: true, label: `Delete ${only.label}…`, disabled: !copy ? 'This copy is still loading' : readOnly,
          onSelect: () => { if (copy) startDelete(memberSlots, members.filter(isSlidePage).length, copy); } } satisfies SlideAction] : []),
      ];
    }
    if (!slidesChosen.length) {
      const fixed = only?.kind === 'cover' ? 'The cover always prints first' : only?.kind === 'closing' ? 'The closing page always prints last' : 'Scene dividers follow the scenes in Brief & sources';
      return [{ key: 'hide', icon: 'eye', label: 'Hide slide', disabled: fixed, onSelect: () => undefined },
        { key: 'group', icon: 'group', label: 'Group into a copy', disabled: fixed, onSelect: () => undefined }];
    }
    const list: SlideAction[] = [hideAction(slotIds, slidesChosen.length)];
    if (only) {
      const slot = slotIdsOf(only)[0];
      for (const direction of [-1, 1] as const) {
        const move = slot ? planMove(roles, slots, slot, direction) : { kind: 'none' as const, reason: 'This page cannot move' };
        list.push({ key: direction < 0 ? 'up' : 'down', icon: direction < 0 ? 'arrow-up' : 'arrow-down', label: move.kind === 'none' ? (direction < 0 ? 'Move up' : 'Move down') : move.label,
          disabled: move.kind === 'none' ? move.reason : readOnly,
          onSelect: () => { if (move.kind !== 'none') void commands.run(moveSlide(workspaceId, move, slideName(only), direction)); } });
      }
      // Package M: the touch (and keyboard) way to the + between slides.
      if (commands.canWrite) list.push(insertAction(only, 'before'), insertAction(only, 'after'));
    }
    const target = only?.copyId ? null : [...copies.values()].find(copy => chosen.some(page => page.copyId === copy.id)) ?? null;
    list.push({ key: 'group', icon: 'group', label: slidesChosen.length > 1 ? `Group ${slidesChosen.length} slides into a copy` : 'Group into a copy', split: true, disabled: readOnly,
      onSelect: () => void commands.run(groupIntoCopy(workspaceId, slotIds, slidesChosen.length, copyId => { setPinned(list => list.includes(copyId) ? list : [...list, copyId]); setAnnounce('Copy created'); })) });
    if (target && slidesChosen.some(page => page.copyId !== target.id)) list.push({ key: 'add', icon: 'plus', label: `Add to ${copyName(target)}`, disabled: readOnly,
      onSelect: () => void commands.run(addToCopy(workspaceId, target, slotIds.filter(id => !target.slot_ids.includes(id)), copyName(target))) });
    if (inCopy.length) list.push({ key: 'leave', icon: 'ungroup', label: 'Take out of the copy', disabled: readOnly, onSelect: () => void commands.run(removeFromCopies(workspaceId, inCopy, slidesChosen.filter(page => page.copyId).length)) });
    // Viewers and view-only guests never see Delete (item 20).
    if (commands.canWrite) {
      const plan = planSlideDeletion(roles, slots, assignments, slotIds, true);
      list.push({ key: 'delete', icon: 'trash', danger: true, split: true, label: slidesChosen.length > 1 ? `Delete ${slidesChosen.length} slides…` : 'Delete slide…',
        disabled: 'kind' in plan ? plan.reason : readOnly, onSelect: () => startDelete(slotIds, slidesChosen.length) });
    }
    if (chosen.length > 1) list.push({ key: 'clear', icon: 'close', label: 'Clear selection', onSelect: clear });
    return list;
  }

  /** Keys on the strip and the gallery: Shift+Arrow extends, Ctrl/Cmd+A selects every slide, Escape clears, Delete
   * deletes, Ctrl/Cmd+Shift+H hides or shows, F2 renames a copy, the context-menu key or Shift+F10 opens the action bar. Returns true when handled. */
  function onKey(event: KeyboardEvent, focusKey: string | null, focusRect: () => DOMRect | null): boolean {
    if (!deck) return false;
    const key = event.key;
    if ((event.ctrlKey || event.metaKey) && key.toLowerCase() === 'a') { event.preventDefault(); const next = selectAll(order, item => isSlidePage(byKey.get(item)!)); setSelection(next); say(next.keys); return true; }
    if (key === 'Escape' && selection.keys.length > 1) { event.preventDefault(); clear(); return true; }
    if (event.shiftKey && (key === 'ArrowUp' || key === 'ArrowDown' || key === 'ArrowLeft' || key === 'ArrowRight') && focusKey) {
      event.preventDefault(); const result = extendSlide(selection, order, focusKey, key === 'ArrowUp' || key === 'ArrowLeft' ? -1 : 1);
      setSelection(result.selection); say(result.selection.keys); goTo(result.focus); return true;
    }
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && key.toLowerCase() === 'h' && slotIds.length) {
      event.preventDefault(); const action = hideAction(slotIds, slidesChosen.length); if (!action.disabled) action.onSelect(); else toast({ message: action.disabled, tone: 'error' }); return true;
    }
    if ((key === 'Delete' || key === 'Backspace') && commands.canWrite && !commands.busy) {
      const only = chosen.length === 1 ? chosen[0] : null; const copy = only?.kind === 'copy' && only.copyId ? copies.get(only.copyId) ?? null : null;
      if (copy) { const members = pages.filter(page => page.copyId === copy.id && isSlidePage(page)); event.preventDefault(); startDelete([...new Set(members.flatMap(slotIdsOf))], members.length, copy); return true; }
      if (slotIds.length) { event.preventDefault(); startDelete(slotIds, slidesChosen.length); return true; }
    }
    if (key === 'F2' && focusKey) { const page = byKey.get(focusKey); if (page?.kind === 'copy' && page.copyId) { event.preventDefault(); show(page.key); const id = page.copyId; requestCopyEdit(id); return true; } }
    if ((key === 'ContextMenu' || (key === 'F10' && event.shiftKey)) && focusKey) {
      event.preventDefault(); const rect = focusRect(); openBar(focusKey, rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : { x: 200, y: 200 }); return true;
    }
    return false;
  }

  const title = chosen.length > 1 ? `${chosen.length} slides` : chosen[0]?.kind === 'copy' ? chosen[0].label : chosen[0] ? `Slide ${chosen[0].index + 1}` : 'Slides';
  const deleteDialog: ReactNode = deleting && source ? (() => {
    const { slotIds: ids, slides, copy } = deleting; const name = copy ? copyName(copy) : null;
    const close = () => { setDeleting(null); clear(); };
    return <DeleteSlidesDialog request={{ slideCount: slides, copy: name ? { name } : null, plan: removeRoles => planSlideDeletion(roles, slots, assignments, ids, removeRoles) }}
      onCancel={() => setDeleting(null)}
      onUngroup={copy && name ? () => { close(); void commands.run(ungroupCopy(workspaceId, copy, name)); } : undefined}
      onDelete={(plan, removeRoles) => {
        close();
        const what = copy && name ? `${name} and its ${plural(plan.slides, 'slide')}` : plural(plan.slides, 'slide');
        const roles = removeRoles && plan.emptied.length ? ` and ${plural(plan.emptied.length, 'role')}` : '';
        void commands.run(deleteSlides(workspaceId, plan, `Delete ${what}`, `${what.charAt(0).toUpperCase()}${what.slice(1)}${roles} deleted. People stay in the cast library.`));
      }} />;
  })() : null;

  return { selection, selected, chosen, pick, clear, onContext, onKey, bar, closeBar: () => setBar(null), actions, title, deleteDialog, carryDialog, insert, canInsert: commands.canWrite, insertable: (page: StagePage) => insertTarget(page, 'after') !== null, announce, isHidden, showAction,
    isOpen, setHover, pinned, togglePin, copies, enabled: Boolean(source && workspaceId) };
}
export type SlideOrganizer = ReturnType<typeof useSlideOrganizer>;
