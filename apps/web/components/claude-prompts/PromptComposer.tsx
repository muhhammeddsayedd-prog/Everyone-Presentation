'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../Icon';
import { useFocusTrap } from '../ui/Overlay';
import { copyText } from '../members/member-format';
import { motionAllowed } from '../motion/motion';
import type { RecentWorkspace } from '../recent-workspaces';
import type { PromptContext } from '../onboarding/useOnboarding';
import { fillBlanks, promptBlanks, promptParts, type PromptBlank } from './prompts';
import { BlankField, joinNames, type BlankValue, type ChoiceLoader, type Suggestion } from './BlankField';
import { listLinks, listPeople, listRoles, readProject, requirementsText, searchLibrary, searchProjects, type LinkChoice, type RoleChoice } from './prompt-sources';
import type { PromptFocus } from './prompt-focus';
import type { MemoryEntry, MemoryValue, PromptMemoryApi } from './usePromptMemory';
import { ClaudeMark } from '../claude/ClaudeMark';

/* Fill in the blanks before copying (owner 2026-12-06). The popup grows out of the card's copy button over the panel,
 * shows the prompt with every blank as a soft chip that fills while you type, and asks for each blank once. Copy works
 * with any blank left empty: it stays as [words] and Claude asks for it in the channel. After a copy a light sweep runs
 * over the preview and the popup folds back into the copy button, which shows the tick.
 * Smart blanks (owner decisions 2026-12-06): projects, roles, people and review links come from the app; typed text is
 * always allowed; suggestions (open now, recent, last used on any device) fill a blank only when clicked; people come
 * from the project first with "Search the library" last; the copied text holds names only, never ids. Changing the
 * project clears the blanks that belonged to the old one.
 * Motion: transform, opacity and radius only; none under reduced motion. */
const GROW = 'cubic-bezier(.2, .8, .2, 1)';
const FOLD = 'cubic-bezier(.5, 0, .3, 1)';
const MOTION = { open: 420, copied: 620, fold: 360, cancel: 240 } as const;
const DEPENDENT = new Set(['role', 'person', 'people', 'link', 'roleOrder']);

/** The transform that puts `from` over `to` (origin: the top left corner). */
function over(from: DOMRect, to: DOMRect) {
  return `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${Math.max(0.02, to.width / from.width)}, ${Math.max(0.02, to.height / from.height)})`;
}
const contains = (label: string, text: string) => !text.trim() || label.toLocaleLowerCase().includes(text.trim().toLocaleLowerCase());
function ago(at: string) {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(at)) / 60000));
  if (!Number.isFinite(minutes)) return 'Last used';
  if (minutes < 1) return 'Used just now'; if (minutes < 60) return `Used ${minutes} min ago`;
  const hours = Math.round(minutes / 60); if (hours < 24) return `Used ${hours} h ago`;
  const days = Math.round(hours / 24); return days === 1 ? 'Used yesterday' : `Used ${days} days ago`;
}

export function PromptComposer({ title, text, source, onDone, memory, recent, focus, context }: {
  title: string; text: string;
  /** The copy button it grows from and folds back into (read at open and at close). */ source: () => HTMLElement | null;
  onDone: (copied: boolean) => void;
  memory: PromptMemoryApi; recent: RecentWorkspace[]; focus: PromptFocus; context: PromptContext;
}) {
  const blanks = useMemo(() => promptBlanks(text), [text]);
  const parts = useMemo(() => promptParts(text), [text]);
  const [values, setValues] = useState<Record<string, BlankValue | undefined>>({});
  const [resets, setResets] = useState<Record<string, number>>({});
  const [active, setActive] = useState<string | null>(blanks[0]?.key ?? null);
  const [phase, setPhase] = useState<'open' | 'copied' | 'closing'>('open');
  const [failed, setFailed] = useState(false);
  const [clearing, setClearing] = useState<'idle' | 'confirm' | 'done'>('idle');
  const box = useRef<HTMLElement>(null); const layer = useRef<HTMLDivElement>(null);
  const fields = useRef(new Map<string, HTMLInputElement | HTMLTextAreaElement>());
  // Drawn inside the panel's paper, so it covers the panel and stays in the panel's focus scope.
  const [host] = useState<HTMLElement | null>(() => typeof document === 'undefined' ? null : source()?.closest<HTMLElement>('.se-sheet-panel') ?? document.body);
  const labels = useMemo(() => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value?.label ?? ''])), [values]);
  const filled = blanks.filter(blank => labels[blank.key]?.trim()).length;

  // The project the prompt is about: the Project blank's choice, else the project the panel was opened on.
  const projectBlank = blanks.find(blank => blank.kind === 'project');
  const projectRef = projectBlank ? values[projectBlank.key]?.ref ?? null : null;
  const scopeId = projectBlank ? projectRef?.project_id ?? null : context.projectId ?? null;
  const knownWorkspace = projectBlank ? projectRef?.workspace_id ?? null : focus.projectId === scopeId ? focus.workspaceId ?? null : null;
  const [resolved, setResolved] = useState<{ id: string; workspaceId: string | null } | null>(null);
  useEffect(() => {
    if (!scopeId || knownWorkspace) return;
    let live = true;
    readProject(scopeId).then(project => { if (live) setResolved({ id: scopeId, workspaceId: project.workspaceId }); }, () => { if (live) setResolved({ id: scopeId, workspaceId: null }); });
    return () => { live = false; };
  }, [scopeId, knownWorkspace]);
  const workspaceId = scopeId ? knownWorkspace ?? (resolved?.id === scopeId ? resolved.workspaceId : null) : null;

  // Roles and links of that project, read once it is known (and only when a blank needs them).
  const needsRoles = blanks.some(blank => ['role', 'roleOrder', 'number', 'text'].includes(blank.kind));
  const needsLinks = blanks.some(blank => blank.kind === 'link');
  const [rolesFor, setRolesFor] = useState<{ workspaceId: string; list: RoleChoice[] } | null>(null);
  const [linksFor, setLinksFor] = useState<{ workspaceId: string; list: LinkChoice[] } | null>(null);
  useEffect(() => {
    if (!workspaceId || !needsRoles) return; let live = true;
    listRoles(workspaceId).then(list => { if (live) setRolesFor({ workspaceId, list }); }, () => undefined);
    return () => { live = false; };
  }, [workspaceId, needsRoles]);
  useEffect(() => {
    if (!workspaceId || !needsLinks) return; let live = true;
    listLinks(workspaceId).then(list => { if (live) setLinksFor({ workspaceId, list }); }, () => undefined);
    return () => { live = false; };
  }, [workspaceId, needsLinks]);
  const roles = rolesFor && rolesFor.workspaceId === workspaceId ? rolesFor.list : null;
  const links = linksFor && linksFor.workspaceId === workspaceId ? linksFor.list : null;
  const roleBlank = blanks.find(blank => blank.kind === 'role');
  const roleId = roleBlank ? values[roleBlank.key]?.ref?.role_id ?? null : null;
  const role = roleId ? roles?.find(item => item.id === roleId) ?? null : null;

  const change = (blank: PromptBlank, value: BlankValue | undefined) => {
    const next = { ...values, [blank.key]: value };
    // A different project: the blanks that belonged to the old one are cleared, and flash once.
    if (blank.kind === 'project' && (values[blank.key]?.ref?.project_id ?? null) !== (value?.ref?.project_id ?? null)) {
      const cleared = blanks.filter(other => DEPENDENT.has(other.kind) && values[other.key]);
      for (const other of cleared) next[other.key] = undefined;
      if (cleared.length) setResets(tokens => ({ ...tokens, ...Object.fromEntries(cleared.map(other => [other.key, (tokens[other.key] ?? 0) + 1])) }));
    }
    setValues(next);
  };

  // Loaders: what each list shows. Typed text is always offered by the field itself.
  const loaders = useMemo(() => {
    const projects: ChoiceLoader = async (query, signal) => {
      const rows = await searchProjects(query, signal);
      return { choices: rows.map(row => ({ key: row.id, label: row.name, detail: row.client ?? undefined,
        value: { label: row.name, ref: { project_id: row.id, ...(row.workspaceId ? { workspace_id: row.workspaceId } : {}) } } })) };
    };
    const roleChoices: ChoiceLoader = async query => {
      if (!scopeId) return { choices: [], note: 'Choose the project first to see its roles.' };
      if (!workspaceId) return { choices: [], note: 'This project has no casting workspace yet.' };
      const list = await listRoles(workspaceId);
      return { choices: list.filter(item => contains(item.name, query)).map(item => ({ key: item.id, label: item.name,
        detail: item.headcount ? `${item.headcount} ${item.headcount === 1 ? 'person' : 'people'}` : undefined,
        value: { label: item.name, ref: { role_id: item.id, workspace_id: workspaceId } } })), note: list.length ? undefined : 'This project has no roles yet.' };
    };
    const people: ChoiceLoader = async query => {
      if (!scopeId) return { choices: [], note: 'Choose the project first, or search the library.' };
      if (!workspaceId) return { choices: [], note: 'This project has no casting workspace yet. Search the library instead.' };
      const list = await listPeople(workspaceId, roleId);
      const where = (position: string | null) => position === 'main' ? 'Main' : position === 'backup' ? 'Backup' : 'Option';
      return { choices: list.filter(item => contains(item.name, query)).map(item => ({ key: item.candidateId, label: item.name,
        group: item.onRole ? `On ${role?.name ?? 'this role'}` : 'In this project', detail: item.onRole ? where(item.position) : undefined,
        person: { candidateId: item.candidateId, photo: item.photo }, value: { label: item.name, ref: { candidate_id: item.candidateId, workspace_id: workspaceId } } })),
        note: list.length ? undefined : 'Nobody is in this project yet. Search the library instead.' };
    };
    const library: ChoiceLoader = async (query, signal) => {
      const list = await searchLibrary(query, signal);
      return { choices: list.map(item => ({ key: item.candidateId, label: item.name, group: 'Cast library', person: { candidateId: item.candidateId, photo: item.photo },
        value: { label: item.name, ref: { candidate_id: item.candidateId } } })), note: 'Nobody in the library matches.' };
    };
    const linkChoices: ChoiceLoader = async query => {
      if (!scopeId) return { choices: [], note: 'Choose the project first to see its review links.' };
      if (!workspaceId) return { choices: [], note: 'This project has no review links yet.' };
      const list = await listLinks(workspaceId);
      return { choices: list.filter(item => contains(item.label, query)).map(item => ({ key: item.id, label: item.label,
        detail: item.expiresAt ? `Expires ${new Date(item.expiresAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : 'Never expires',
        value: { label: item.label, ref: { link_id: item.id, workspace_id: workspaceId } } })), note: list.length ? undefined : 'This project has no active review links.' };
    };
    return { projects, roles: roleChoices, people, library, links: linkChoices };
  }, [scopeId, workspaceId, roleId, role?.name]);

  // Suggestions: open now, recent and last used. They fill a blank only when clicked.
  const suggestionsFor = (blank: PromptBlank): Suggestion[] => {
    const list: Suggestion[] = []; const seen = new Set<string>();
    const add = (item: Suggestion) => { const key = `${item.value.label}|${JSON.stringify(item.value.ref ?? null)}`; if (seen.has(key) || list.length >= 4) return; seen.add(key); list.push(item); };
    const used = (entries: MemoryEntry[], kind: string, keep: (entry: MemoryEntry) => boolean = () => true) => entries.filter(keep).slice(0, 3).forEach((entry, at) =>
      add({ key: `${kind}-mem-${at}`, label: entry.label, reason: ago(entry.used_at), icon: 'history', value: { label: entry.label, ref: entry.ref } }));
    const inScope = (entry: MemoryEntry) => !entry.ref?.workspace_id || entry.ref.workspace_id === workspaceId;
    switch (blank.kind) {
      case 'project':
        if (focus.projectId && focus.projectName) add({ key: 'project-now', label: focus.projectName, reason: 'Open now', icon: 'eye',
          value: { label: focus.projectName, ref: { project_id: focus.projectId, ...(focus.workspaceId ? { workspace_id: focus.workspaceId } : {}) } } });
        recent.forEach((item, at) => add({ key: `project-recent-${at}`, label: item.name, reason: 'Recent', icon: 'clock',
          value: { label: item.name, ref: { project_id: item.projectId, workspace_id: item.workspaceId } } }));
        used(memory.entries('project'), 'project');
        break;
      case 'role':
        if (focus.roleId && focus.roleName && focus.workspaceId && focus.workspaceId === workspaceId) add({ key: 'role-now', label: focus.roleName, reason: 'Open now', icon: 'eye',
          value: { label: focus.roleName, ref: { role_id: focus.roleId, workspace_id: focus.workspaceId } } });
        used(memory.entries('role'), 'role', inScope);
        break;
      case 'person': case 'people': {
        const current = values[blank.key]?.items ?? [];
        const chosen = (entry: MemoryEntry) => current.some(row => row.label === entry.label && JSON.stringify(row.ref ?? null) === JSON.stringify(entry.ref ?? null));
        memory.entries('person').filter(entry => inScope(entry) && !chosen(entry)).slice(0, 3).forEach((entry, at) => {
          const item = { label: entry.label, ref: entry.ref };
          // People: a click adds this person to the ones already chosen.
          const items = [...current, item];
          add({ key: `person-mem-${at}`, label: entry.label, reason: ago(entry.used_at), icon: 'history',
            value: blank.kind === 'people' ? { label: joinNames(items.map(row => row.label)), ref: null, items } : item });
        });
        break;
      }
      case 'number':
        if (role?.headcount) add({ key: 'number-role', label: String(role.headcount), reason: `${role.name} needs now`, icon: 'people', value: { label: String(role.headcount), ref: null } });
        used(memory.entries('number'), 'number');
        break;
      case 'link':
        if (links?.[0]) add({ key: 'link-newest', label: links[0].label, reason: 'Newest active link', icon: 'link', value: { label: links[0].label, ref: { link_id: links[0].id, workspace_id: workspaceId! } } });
        used(memory.entries('link'), 'link', inScope);
        break;
      case 'roleOrder':
        if (roles && roles.length > 1) add({ key: 'order-now', label: `${roles.length} roles`, reason: 'Start from the current order', icon: 'order',
          value: { label: roles.map(item => item.name).join(', '), ref: null, items: roles.map(item => ({ label: item.name, ref: { role_id: item.id } })) } });
        break;
      case 'text': {
        const current = role ? requirementsText(role.requirements) : null;
        if (current && /requirements|notes/u.test(blank.key)) add({ key: 'text-requirements', label: 'Current requirements', reason: `of ${role!.name}`, icon: 'checklist', value: { label: current, ref: null } });
        break;
      }
    }
    return list;
  };

  const finish = (copied: boolean) => {
    if (phase === 'closing') return;
    setPhase('closing');
    if (copied) {
      // Remembered on the user's account, so the next prompt (on any device) can suggest them.
      const remember: MemoryValue[] = [];
      for (const blank of blanks) {
        const value = values[blank.key]; if (!value?.label.trim()) continue;
        if (blank.kind === 'people') for (const item of value.items ?? []) remember.push({ kind: 'person', label: item.label, ref: item.ref ?? null });
        else if (['project', 'role', 'person', 'number', 'link'].includes(blank.kind)) remember.push({ kind: blank.kind as MemoryValue['kind'], label: value.label.trim(), ref: value.ref ?? null });
      }
      void memory.remember(remember);
    }
    const element = box.current; const target = source()?.getBoundingClientRect();
    if (!element || !target || !motionAllowed()) { onDone(copied); return; }
    const duration = copied ? MOTION.fold : MOTION.cancel;
    layer.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration, easing: FOLD, fill: 'forwards' });
    const from = element.getBoundingClientRect();
    element.animate([
      { transform: 'none', opacity: 1, borderRadius: '26px' },
      { transform: over(from, target), opacity: 0, borderRadius: '999px' },
    ], { duration, easing: FOLD, fill: 'forwards' }).finished.then(() => onDone(copied), () => onDone(copied));
  };
  useFocusTrap(box, () => finish(false));
  // The first blank takes the cursor once the popup is in place.
  useEffect(() => {
    const frame = requestAnimationFrame(() => { if (blanks[0]) fields.current.get(blanks[0].key)?.focus(); });
    return () => cancelAnimationFrame(frame);
  }, [blanks]);

  // Grows from the copy button.
  useLayoutEffect(() => {
    const element = box.current; const start = source()?.getBoundingClientRect();
    if (!element || !start || !motionAllowed()) return;
    const to = element.getBoundingClientRect(); if (!to.width || !to.height) return;
    element.animate([
      { transform: over(to, start), opacity: 0, borderRadius: '999px' },
      { transform: 'none', opacity: 1, borderRadius: '26px' },
    ], { duration: MOTION.open, easing: GROW });
    layer.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION.open * 0.7, easing: GROW });
  }, [source]);

  const copy = async () => {
    if (phase !== 'open') return;
    const ok = await copyText(fillBlanks(text, labels));
    if (!ok) { setFailed(true); return; }
    setFailed(false); setPhase('copied');
    if (!motionAllowed()) { finish(true); return; }
    setTimeout(() => finish(true), MOTION.copied);
  };
  const next = (key: string, event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.defaultPrevented) return;
    if (event.metaKey || event.ctrlKey) { event.preventDefault(); void copy(); return; }
    if (event.currentTarget instanceof HTMLTextAreaElement || event.shiftKey) return;
    event.preventDefault();
    const index = blanks.findIndex(blank => blank.key === key);
    const following = blanks[index + 1];
    if (following) fields.current.get(following.key)?.focus(); else void copy();
  };
  const focusBlank = (key: string) => { const field = fields.current.get(key); field?.focus(); field?.select?.(); };
  const register = useCallback((key: string) => (element: HTMLInputElement | HTMLTextAreaElement | null) => {
    if (element) fields.current.set(key, element); else fields.current.delete(key);
  }, []);

  if (!host) return null;
  const left = blanks.length - filled;
  return createPortal(<div ref={layer} className="cp-compose-layer" data-phase={phase}>
    <div className="cp-compose-scrim" aria-hidden="true" onMouseDown={() => finish(false)} />
    <section ref={box} className="cp-compose" role="dialog" aria-modal="true" aria-label={`Fill in and copy: ${title}`} tabIndex={-1}>
      <header className="cp-compose-head">
        <div><span className="cp-compose-eyebrow"><ClaudeMark size={14} />Fill in the blanks</span><h3>{title}</h3></div>
        <button type="button" className="icon-button icon-button-small cp-compose-close" aria-label="Close without copying" onClick={() => finish(false)}><Icon name="close" /></button>
      </header>
      <div className="cp-compose-preview" aria-label="Preview of the prompt">
        <p>{parts.map((part, index) => {
          if ('text' in part) return <span key={index}>{part.text}</span>;
          const value = values[part.blank]; const label = labels[part.blank]?.trim();
          const name = blanks.find(blank => blank.key === part.blank)?.label ?? part.blank;
          return <button key={index} type="button" tabIndex={-1} className="cp-chip" data-filled={label ? true : undefined} data-linked={value?.ref || value?.items?.some(item => item.ref) || undefined}
            data-active={active === part.blank || undefined} onClick={() => focusBlank(part.blank)} aria-hidden="true">
            <span key={`${label ? 'v' : 'e'}${value?.ref || value?.items?.length ? `l${value.items?.length ?? 1}` : ''}`} className="cp-chip-text">{label || name}</span></button>;
        })}</p>
      </div>
      <div className="cp-compose-fields">
        {blanks.map((blank, index) => <BlankField key={blank.key} blank={blank} index={index} value={values[blank.key]} onChange={value => change(blank, value)}
          suggestions={suggestionsFor(blank)} register={register(blank.key)} onFocus={() => setActive(blank.key)} onEnter={event => next(blank.key, event)}
          resetToken={resets[blank.key] ?? 0}
          load={blank.kind === 'project' ? loaders.projects : blank.kind === 'role' ? loaders.roles : blank.kind === 'person' || blank.kind === 'people' ? loaders.people : blank.kind === 'link' ? loaders.links : undefined}
          library={blank.kind === 'person' || blank.kind === 'people' ? loaders.library : undefined} />)}
      </div>
      <footer className="cp-compose-foot">
        <div className="cp-compose-foot-text">
          <p className="cp-compose-hint" role="status" aria-live="polite">
            {failed ? 'Could not copy. Allow clipboard access, or select the preview text and copy it.'
              : phase !== 'open' ? 'Copied. Paste it into Claude.'
              : left === 0 ? 'All filled in. Ready to copy.'
              : `${filled} of ${blanks.length} filled. Empty ones stay in [brackets] and Claude asks you for them.`}
          </p>
          {(memory.hasAny || clearing === 'done') && <p className="cp-compose-memory">
            {clearing === 'idle' && <button type="button" className="cp-link-button" onClick={() => setClearing('confirm')}>Clear my suggestions</button>}
            {clearing === 'confirm' && <>Forget the values you used on every device?
              <button type="button" className="cp-link-button" onClick={() => { setClearing('done'); void memory.clear().catch(() => setClearing('idle')); }}>Clear</button>
              <button type="button" className="cp-link-button" onClick={() => setClearing('idle')}>Keep</button></>}
            {clearing === 'done' && <span role="status">Suggestions cleared.</span>}
          </p>}
        </div>
        <button type="button" className="button button-primary cp-compose-copy" data-state={phase === 'open' ? undefined : 'copied'} onClick={() => void copy()} aria-keyshortcuts="Control+Enter Meta+Enter">
          <Icon name={phase === 'open' ? 'copy' : 'check'} /><span>{phase === 'open' ? 'Copy prompt' : 'Copied'}</span>
        </button>
      </footer>
      <span className="cp-compose-progress" aria-hidden="true" style={{ '--p': blanks.length ? filled / blanks.length : 1 } as CSSProperties} />
    </section>
  </div>, host);
}
