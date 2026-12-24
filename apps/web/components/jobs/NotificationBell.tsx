'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { Icon } from '../Icon';
import { useFocusTrap } from '../ui/Overlay';
import { processingHref } from '../processing-view';
import { overallPercent, type TrackedTask } from './job-progress';
import { useJobCenter } from './JobCenter';
import { ProgressRing } from './ProgressRing';
import { useMyAccess } from '../access/MyAccess';
import type { ServerNotice } from '../access/access-api';
import { describeNotice, useServerNotices } from './server-notices';

/* The bell where Settings used to be (package B). A small ring around it while anything runs, a count of unread
 * results, and a list: running tasks first (ring, file, project, step), then finished ones with their result or the
 * reason and Retry. Opening the list marks everything read. */

function ago(at: number, now: number) {
  const minutes = Math.round((now - at) / 60_000);
  if (minutes < 1) return 'Just now'; if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60); if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24); return `${days} ${days === 1 ? 'day' : 'days'} ago`;
}

function TaskRow({ task, now, onNavigate }: { task: TrackedTask; now: number; onNavigate: () => void }) {
  const { retry, dismiss } = useJobCenter();
  const name = [task.title, task.fileName].filter(Boolean).join(' · ');
  const tone = task.state === 'succeeded' ? 'succeeded' : task.state === 'active' ? 'active' : 'failed';
  return <li className="note-row" data-state={task.state} data-unread={!task.read || undefined}>
    <span className="note-mark" aria-hidden="true">
      {task.state === 'active' ? <ProgressRing percent={task.percent} size={30} />
        : <span className="note-icon" data-tone={tone}><Icon name={task.state === 'succeeded' ? 'check' : task.state === 'cancelled' ? 'close' : 'alert'} /></span>}
    </span>
    <span className="note-text">
      <strong dir="auto" title={name}>{name}</strong>
      {task.projectName && <span className="note-project" dir="auto">{task.projectName}</span>}
      {task.state === 'active'
        ? <span className="note-step" aria-live="polite">{task.step}{task.percent !== null ? ` · ${Math.round(task.percent)}%` : ''}</span>
        : <span className="note-message">{task.message ?? (task.state === 'succeeded' ? 'Done' : 'Stopped')}</span>}
      <span className="note-actions">
        {task.state !== 'active' && <span className="note-time">{ago(task.finishedAt ?? task.startedAt, now)}</span>}
        {task.canRetry && <button type="button" className="button button-small" onClick={() => void retry(task.id)}><Icon name="refresh" />Retry</button>}
        {task.href && <Link className="button button-small button-quiet" href={task.href} onClick={onNavigate}>Open project</Link>}
      </span>
    </span>
    {task.state !== 'active' && <button type="button" className="icon-button note-dismiss" aria-label={`Dismiss ${name}`} onClick={() => dismiss(task.id)}><Icon name="close" /></button>}
  </li>;
}

function NoticeRow({ notice, now, onOpen }: { notice: ServerNotice; now: number; onOpen: () => void }) {
  const view = describeNotice(notice);
  const when = Date.parse(notice.created_at);
  return <li className="note-row note-access" data-tone={view.tone} data-unread={!notice.read_at || undefined}>
    <span className="note-mark" aria-hidden="true"><span className="note-icon" data-tone={view.tone}><Icon name={view.icon} /></span></span>
    <span className="note-text">
      <span className="note-sentence" dir="auto">{view.text}</span>
      <span className="note-actions">
        {Number.isFinite(when) && <span className="note-time">{ago(when, now)}</span>}
        {view.href && <Link className="button button-small button-quiet" href={view.href} onClick={onOpen}>{notice.detail?.scope?.type === 'folder' ? 'Open folder' : 'Open project'}</Link>}
      </span>
    </span>
    <span aria-hidden="true" />
  </li>;
}

export function NotificationBell() {
  const { tasks, active, unread: jobUnread, markAllRead } = useJobCenter();
  // c25: access notices from the server sit above the job progress; their unread count joins the badge.
  const notices = useServerNotices(useMyAccess().status === 'ready');
  const unread = jobUnread + notices.unread;
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const button = useRef<HTMLButtonElement>(null); const panel = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ top: number; right: number } | null>(null);
  const titleId = useId();
  const running = active.length > 0;
  const percent = overallPercent(active);
  const label = `Notifications${unread ? `, ${unread} new` : ''}${running ? `, ${active.length} running` : ''}`;

  useFocusTrap(panel, () => setOpen(false), undefined, open);
  const measure = () => { const box = button.current?.getBoundingClientRect(); if (box) setPlace({ top: box.bottom + 8, right: Math.max(8, window.innerWidth - box.right) }); };
  useEffect(() => {
    if (!open) return;
    window.addEventListener('resize', measure); return () => window.removeEventListener('resize', measure);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    const outside = (event: PointerEvent) => { const target = event.target as Node; if (!panel.current?.contains(target) && !button.current?.contains(target)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    return () => { clearInterval(timer); document.removeEventListener('pointerdown', outside); };
  }, [open]);
  // Job results are seen once the list is open (new ones that arrive while it is open count as seen too). Server
  // notices stay unread until "Mark all as read" or until their link is followed.
  useEffect(() => { if (open && jobUnread) markAllRead(); }, [open, jobUnread, markAllRead]);
  const { refresh: refreshNotices } = notices;
  useEffect(() => { if (open) refreshNotices(); }, [open, refreshNotices]);

  const ordered = [...active, ...tasks.filter(task => task.state !== 'active')];
  return <span className="note-anchor">
    <button ref={button} type="button" className="icon-button topbar-bell" aria-label={label} aria-expanded={open} aria-haspopup="dialog" data-tip="Notifications" data-tip-side="end"
      data-running={running || undefined} onClick={() => { setNow(Date.now()); measure(); setOpen(value => !value); }}>
      {running && <ProgressRing percent={percent} size={34} stroke={2} />}
      <Icon name="bell" />
      {unread > 0 && <span className="note-badge" aria-hidden="true">{unread > 9 ? '9+' : unread}</span>}
    </button>
    {open && <div ref={panel} className="note-panel" role="dialog" aria-labelledby={titleId} tabIndex={-1} style={place ? { top: place.top, right: place.right } : undefined}>
      <header className="note-head"><h2 id={titleId}>Notifications</h2>
        <Link className="note-all" href={processingHref()} onClick={() => setOpen(false)}>All processing<Icon name="chevron-right" /></Link></header>
      <div className="note-body">
      {notices.items.length > 0 && <section className="note-access-list" aria-label="Access updates">
        <div className="note-section-head"><h3>Access{notices.unread ? <span className="note-section-count">{notices.unread} new</span> : null}</h3>
          {notices.unread > 0 && <button type="button" className="button button-small button-quiet" onClick={() => void notices.markAll()}><Icon name="check" />Mark all as read</button>}</div>
        <ul className="note-list">{notices.items.map(notice => <NoticeRow key={notice.id} notice={notice} now={now} onOpen={() => { notices.markOne(notice.id); setOpen(false); }} />)}</ul>
      </section>}
      {ordered.length ? <>{notices.items.length > 0 && <div className="note-section-head"><h3>Processing</h3></div>}<ul className="note-list">{ordered.map(task => <TaskRow key={task.id} task={task} now={now} onNavigate={() => setOpen(false)} />)}</ul></>
        : notices.items.length ? null : <p className="note-empty">Nothing here yet. When you upload a breakdown, its progress shows here, and you can keep working while it runs.</p>}
      </div>
    </div>}
  </span>;
}
