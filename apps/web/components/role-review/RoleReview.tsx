'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Role } from '@eps/domain';
import { Icon } from '../Icon';

const GENERAL = 'general'; const ADD = 'add';
export const openQuestions = (role: Role) => role.clarifications.filter(item => !item.resolved).length;

/**
 * The start step's roles check (cycle 13, owner 2026-12-06): a list of roles on the left, one role at a time on the
 * right, "Next role" to move on. Every editor stays mounted (hidden when not shown) so a pending autosave is never lost
 * by moving to another role. Questions left open never block: the workspace can be opened at any time.
 */
export function RoleReview({ roles, general, addRole, renderRole, hasMore, loadingMore, onLoadMore }: {
  roles: Role[]; general: ReactNode; addRole: ReactNode;
  renderRole: (role: Role, index: number, footer: ReactNode) => ReactNode;
  hasMore: boolean; loadingMore: boolean; onLoadMore: () => void;
}) {
  const [picked, setPicked] = useState<string>(() => roles.find(role => openQuestions(role) > 0)?.id ?? roles[0]?.id ?? GENERAL);
  const known = useRef(new Set(roles.map(role => role.id)));
  const stage = useRef<HTMLDivElement>(null); const moved = useRef(false);
  // A role added here opens straight away.
  useEffect(() => {
    const fresh = roles.find(role => !known.current.has(role.id));
    roles.forEach(role => known.current.add(role.id));
    if (fresh && picked === ADD) { moved.current = true; setPicked(fresh.id); }
  }, [roles, picked]);
  const current = picked === GENERAL || picked === ADD || roles.some(role => role.id === picked) ? picked : roles[0]?.id ?? GENERAL;
  useEffect(() => {
    if (!moved.current) return; moved.current = false;
    const pane = stage.current?.querySelector<HTMLElement>(`[data-pane="${CSS.escape(current)}"]`);
    pane?.focus({ preventScroll: true });
    const top = stage.current?.getBoundingClientRect().top ?? 0;
    if (top < 0) stage.current?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, [current]);
  function go(id: string) { moved.current = true; setPicked(id); }
  const order = [GENERAL, ...roles.map(role => role.id)];
  const after = (id: string) => order[order.indexOf(id) + 1] ?? null;
  const waiting = roles.filter(role => openQuestions(role) > 0).length;
  const nextButton = (id: string) => { const next = after(id); if (!next) return <span className="rr-done small"><Icon name="check" />That’s every role</span>;
    const role = roles.find(item => item.id === next);
    return <button type="button" className="button button-primary rr-next" onClick={() => go(next)}>{id === GENERAL ? 'Start with the roles' : 'Next role'}<span className="rr-next-name">{role?.name || 'Unnamed role'}</span><Icon name="arrow" /></button>; };
  return <div className="rr">
    <nav className="rr-rail" aria-label="Roles to check">
      <p className="rr-status" role="status" aria-live="polite">{roles.length === 0 ? 'No roles yet' : waiting ? <><b>{waiting}</b> of {roles.length} need you</> : <><Icon name="check" />All {roles.length} roles answered</>}</p>
      <ol className="rr-list">
        <li><button type="button" className="rr-item rr-item-general" aria-current={current === GENERAL ? 'step' : undefined} onClick={() => go(GENERAL)}>
          <span className="rr-num" aria-hidden="true"><Icon name="checklist" /></span><span className="rr-name">For every role<small>General requirements</small></span></button></li>
        {roles.map((role, index) => { const questions = openQuestions(role);
          return <li key={role.id}><button type="button" className="rr-item" aria-current={current === role.id ? 'step' : undefined} data-open={questions > 0 || undefined} onClick={() => go(role.id)}
            aria-label={`${role.name || 'Unnamed role'}${questions ? `, ${questions} to answer` : ''}`}>
            <span className="rr-num" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
            <span className="rr-name" dir="auto">{role.name || 'Unnamed role'}<small>{role.category ? `${role.category} · ` : ''}{role.headcount === null ? 'count not stated' : `${role.headcount} ${role.headcount === 1 ? 'slot' : 'slots'}`}</small></span>
            {questions > 0 && <span className="rr-flag" aria-hidden="true">{questions}</span>}
          </button></li>; })}
        {hasMore && <li><button type="button" className="rr-item rr-more" disabled={loadingMore} onClick={onLoadMore}>{loadingMore ? 'Loading…' : 'Load more roles'}</button></li>}
        {addRole && <li><button type="button" className="rr-item rr-add" aria-current={current === ADD ? 'step' : undefined} onClick={() => go(ADD)}><span className="rr-num" aria-hidden="true"><Icon name="plus" /></span><span className="rr-name">Add a role</span></button></li>}
      </ol>
    </nav>
    <div className="rr-stage" ref={stage}>
      <div className="rr-pane" data-pane={GENERAL} hidden={current !== GENERAL} tabIndex={-1} aria-label="General requirements">
        {general}<div className="rr-pane-foot">{nextButton(GENERAL)}</div></div>
      {roles.map((role, index) => <div key={role.id} className="rr-pane" data-pane={role.id} hidden={current !== role.id} tabIndex={-1} aria-label={role.name || 'Unnamed role'}>
        {renderRole(role, index + 1, nextButton(role.id))}</div>)}
      {addRole && <div className="rr-pane" data-pane={ADD} hidden={current !== ADD} tabIndex={-1} aria-label="Add a role">{addRole}</div>}
    </div>
  </div>;
}
