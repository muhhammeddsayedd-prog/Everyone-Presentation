'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { isUnsupported, listNotices, markNoticesRead, type ServerNotice } from '../access/access-api';
import type { IconName } from '../Icon';
import { ROLE_LABEL, formatDay } from '../members/member-format';

/* c25 bell notices from the server (access added, removed, ownership moved to you, guest access ending), next to the
   job progress the browser follows. Read when the app opens, when the list opens, and every 60 s while the tab is
   visible. A server without the route (404 / FEATURE_NOT_IMPLEMENTED) is asked once and then left alone. */

const POLL_MS = 60_000;

export interface NoticeView { text: string; href: string | null; icon: IconName; tone: 'added' | 'removed' | 'owner' | 'ending' | 'other' }

/** A readable sentence and where it leads. Removed access links nowhere (the project is no longer open to them). */
export function describeNotice(notice: ServerNotice): NoticeView {
  const who = notice.actor?.name ?? null;
  const scope = notice.detail?.scope;
  const place = scope && scope.type !== 'project' ? `${scope.type === 'folder' ? 'the folder' : 'the presentation'} ${scope.name}` : notice.project?.name ?? 'a project';
  const role = notice.detail?.role ? ROLE_LABEL[notice.detail.role] : null;
  const ends = notice.detail?.expires_at ? formatDay(notice.detail.expires_at) : null;
  const projectHref = notice.project ? `/projects/${encodeURIComponent(notice.project.id)}` : null;
  const href = scope?.type === 'folder' ? `/projects?group=${encodeURIComponent(scope.id)}` : projectHref;
  switch (notice.kind) {
    case 'access_added':
      return { icon: 'user-plus', tone: 'added', href,
        text: `${who ? `${who} added you to` : 'You were added to'} ${place}${role ? ` as ${role}` : ''}${ends ? ` until ${ends}` : ''}.` };
    case 'access_removed':
      return { icon: 'lock', tone: 'removed', href: null, text: `${who ? `${who} removed your access to` : 'Your access ended to'} ${place}.` };
    case 'ownership_transferred':
      return { icon: 'user', tone: 'owner', href: projectHref, text: `${who ? `${who} made you the owner of` : 'You are now the owner of'} ${notice.project?.name ?? place}.` };
    case 'access_ending':
      return { icon: 'clock', tone: 'ending', href, text: `Your access to ${place} ends ${ends ? `on ${ends}` : 'soon'}. Ask the person who invited you to extend it.` };
    default:
      return { icon: 'bell', tone: 'other', href, text: notice.project ? `Something changed on ${notice.project.name}.` : 'Something changed on your access.' };
  }
}

export interface ServerNotices { enabled: boolean; items: ServerNotice[]; unread: number; refresh: () => void; markAll: () => Promise<void>; markOne: (id: string) => void }

export function useServerNotices(enabled: boolean): ServerNotices {
  const [items, setItems] = useState<ServerNotice[]>([]);
  const [unread, setUnread] = useState(0);
  const [supported, setSupported] = useState(true);
  const live = enabled && supported;
  const running = useRef<AbortController | null>(null);

  const refresh = useCallback(() => {
    if (!live) return;
    running.current?.abort();
    const controller = new AbortController(); running.current = controller;
    listNotices({ signal: controller.signal }).then(page => {
      if (controller.signal.aborted) return;
      setItems(page.data); setUnread(page.unread_count);
    }, reason => { if (!controller.signal.aborted && isUnsupported(reason)) setSupported(false); });
  }, [live]);

  useEffect(() => {
    if (!live) return;
    refresh();
    const tick = () => { if (document.visibilityState === 'visible') refresh(); };
    const timer = window.setInterval(tick, POLL_MS);
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', tick); running.current?.abort(); };
  }, [live, refresh]);

  const markAll = useCallback(async () => {
    if (!live) return;
    const stamp = new Date().toISOString();
    setItems(current => current.map(item => item.read_at ? item : { ...item, read_at: stamp })); setUnread(0);
    try { const left = await markNoticesRead({ all: true }); if (left !== null) setUnread(left); } catch { refresh(); }
  }, [live, refresh]);
  const markOne = useCallback((id: string) => {
    const notice = items.find(item => item.id === id);
    if (!live || !notice || notice.read_at) return;
    const stamp = new Date().toISOString();
    setItems(current => current.map(item => item.id === id && !item.read_at ? { ...item, read_at: stamp } : item));
    setUnread(value => Math.max(0, value - 1));
    void markNoticesRead({ ids: [id] }).then(left => { if (left !== null) setUnread(left); }, () => refresh());
  }, [live, refresh, items]);

  return { enabled: live, items, unread: live ? unread : 0, refresh, markAll, markOne };
}
