'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { SlideAction } from '../slide-editor/SlideActionBar';
import { Modal } from '../ui/Overlay';
import { useToast } from '../ui/Toast';
import { chooseSurface, groupCommandOf, groupShortcutEntries, isTypingTarget, pickGroupAction, type ShortcutEntry } from './group-shortcuts';

/* Package K, item 14: the app's keyboard shortcut layer. One window listener for the whole Studio:
   - Cmd/Ctrl+G groups and Cmd/Ctrl+Shift+G ungroups the current selection of folders, side panels or slides. Each of
     those places registers its selection and its action-bar actions (useGroupShortcuts); the shortcut runs the same
     action. Ignored while typing. The browser's own Ctrl+G (find next) is overridden only when a selection in the app
     takes it.
   - "?" opens the shortcuts list (the slide editor has its own fuller list and keeps it: it marks itself
     data-own-shortcuts). */

interface Surface { id: string; label: string; active: boolean; stamp: number; actions: () => SlideAction[]; root: () => Element | null }
interface Registry { register: (surface: Surface) => () => void; update: (id: string, patch: Partial<Surface>) => void; openList: () => void }
const ShortcutContext = createContext<Registry | null>(null);

export function ShortcutLayer({ children }: { children: ReactNode }) {
  const surfaces = useRef(new Map<string, Surface>()); const toast = useToast(); const [list, setList] = useState(false);
  const registry = useMemo<Registry>(() => ({
    register: surface => { surfaces.current.set(surface.id, surface); return () => { if (surfaces.current.get(surface.id) === surface) surfaces.current.delete(surface.id); }; },
    update: (id, patch) => { const surface = surfaces.current.get(id); if (surface) Object.assign(surface, patch); },
    openList: () => setList(true),
  }), []);
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing) return;
      if (isTypingTarget(event.target) || isTypingTarget(document.activeElement)) return;
      const command = groupCommandOf(event);
      if (command) {
        const all = [...surfaces.current.values()].map(surface => ({ ...surface, contains: (node: Node) => surface.root()?.contains(node) ?? false }));
        const surface = chooseSurface(all, document.activeElement);
        if (!surface) return;
        event.preventDefault(); if (event.repeat) return;
        const action = pickGroupAction(surface.actions(), command);
        if (!action) { toast({ message: command === 'group' ? `Nothing to group in the selected ${surface.label}.` : `The selected ${surface.label} are not in a group.` }); return; }
        if (action.disabled) { toast({ message: `${action.label}: ${action.disabled}` }); return; }
        action.onSelect();
        return;
      }
      if (event.key === '?' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const target = event.target as Element | null;
        if (target?.closest?.('[role="dialog"], [role="alertdialog"]') || document.querySelector('[data-own-shortcuts]')) return;
        event.preventDefault(); setList(true);
      }
    }
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [toast]);
  return <ShortcutContext.Provider value={registry}>{children}
    {list && <Modal title="Keyboard shortcuts" description="Every shortcut also has a button." onClose={() => setList(false)}
      footer={<button type="button" className="button button-primary" onClick={() => setList(false)}>Done</button>}>
      <ShortcutList sections={[
        { title: 'Folders, side panels and slides', items: [{ keys: 'Ctrl click  ·  Shift click', does: 'Select several (Shift: a range)' }, ...groupShortcutEntries()] },
        { title: 'Anywhere', items: [{ keys: '?', does: 'This list' }, { keys: 'Esc', does: 'Close a menu, panel or dialog' }] },
      ]} /></Modal>}
  </ShortcutContext.Provider>;
}

/** The shortcuts as a list of keys and what they do. */
export function ShortcutList({ sections }: { sections: { title: string; items: ShortcutEntry[] }[] }) {
  return <div className="shortcut-list">{sections.map(section => <section key={section.title}><h3>{section.title}</h3>
    <dl>{section.items.map(item => <div key={item.keys}><dt>{item.keys.split('  ·  ').map(part => <kbd key={part}>{part}</kbd>)}</dt><dd>{item.does}</dd></div>)}</dl></section>)}</div>;
}

/** Opens the app's shortcuts list (for a "?" button). */
export function useShortcutList() { return useContext(ShortcutContext)?.openList ?? (() => undefined); }

/** Lets Cmd/Ctrl+G and Cmd/Ctrl+Shift+G act on this place's selection. `selection` names the current selection (it
 * changing makes this place the most recent one); `actions` gives the action-bar actions for it when the key is
 * pressed; `root` is where keyboard focus means "this place". */
export function useGroupShortcuts(id: string, { label, selection, actions, root }: { label: string; selection: readonly string[]; actions: () => SlideAction[]; root?: () => Element | null }) {
  const registry = useContext(ShortcutContext);
  const latest = useRef(actions); useEffect(() => { latest.current = actions; });
  const where = useRef(root); useEffect(() => { where.current = root; });
  const get = useCallback(() => latest.current(), []); const rootOf = useCallback(() => where.current?.() ?? null, []);
  const active = selection.length > 0; const key = selection.join('|');
  const state = useRef({ active: false, stamp: 0 });
  useEffect(() => {
    if (!registry) return;
    return registry.register({ id, label, ...state.current, actions: get, root: rootOf });
  }, [registry, id, label, get, rootOf]);
  // A new or changed selection makes this place the most recent one.
  useEffect(() => { state.current = { active, stamp: active ? ++clock : 0 }; registry?.update(id, state.current); }, [registry, id, active, key]);
}
let clock = 0;
