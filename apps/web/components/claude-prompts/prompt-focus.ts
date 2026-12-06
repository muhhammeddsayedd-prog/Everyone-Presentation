'use client';

import { useEffect, useSyncExternalStore } from 'react';

/* What is open now (cycle 13 smart blanks): the project, its casting workspace and the role on the current slide, so the
 * prompt popup can offer them as "Open now" suggestions. Page-local UI state only; each page sets what it knows and
 * clears it when it goes away. Nothing is stored. */
export interface PromptFocus { projectId?: string; projectName?: string; workspaceId?: string; roleId?: string; roleName?: string }

let focus: PromptFocus = {};
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(listener => listener());
const same = (a: PromptFocus, b: PromptFocus) => (['projectId', 'projectName', 'workspaceId', 'roleId', 'roleName'] as const).every(key => a[key] === b[key]);

function set(next: PromptFocus) { if (!same(focus, next)) { focus = next; emit(); } }
function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
const read = () => focus;
const empty: PromptFocus = {};

export function usePromptFocus(): PromptFocus { return useSyncExternalStore(subscribe, read, () => empty); }

/** The workspace page: the project and its workspace are open. */
export function useFocusProject(project: { id: string; name: string } | null | undefined, workspaceId: string | null | undefined) {
  const id = project?.id; const name = project?.name;
  useEffect(() => {
    if (!id || !name) return;
    set({ ...focus, projectId: id, projectName: name, workspaceId: workspaceId ?? undefined, ...(focus.projectId === id ? {} : { roleId: undefined, roleName: undefined }) });
    return () => { if (focus.projectId === id) set({}); };
  }, [id, name, workspaceId]);
}

/** The slide editor: the role of the slide on screen (none on the cover or closing pages). */
export function useFocusRole(role: { id: string | null; name: string } | null | undefined) {
  const id = role?.id ?? undefined; const name = id ? role?.name : undefined;
  useEffect(() => {
    if (focus.roleId === id && focus.roleName === name) return;
    set({ ...focus, roleId: id, roleName: name });
  }, [id, name]);
  useEffect(() => () => { if (focus.roleId) set({ ...focus, roleId: undefined, roleName: undefined }); }, []);
}
