'use client';
import { useSyncExternalStore } from 'react';

/* c23: Studio shown inside Kylon's window (an iframe two levels deep under app.kylon.io).
 * Inside it, Kylon's sandbox blocks browser dialogs, "Leave page?" prompts, the clipboard API and fullscreen, and the
 * panel can be removed at any moment, so a few screens behave differently there (see docs/data/SECURITY_AND_ACCESS.md). */

/** True when this page is inside another page's frame. A cross-origin parent makes `window.top` unreadable but still
 * comparable, so this never throws. */
export function isEmbedded(): boolean {
  if (typeof window === 'undefined') return false;
  try { return window.self !== window.top; } catch { return true; }
}
const noop = () => () => {};
export function useEmbedded(): boolean {
  return useSyncExternalStore(noop, isEmbedded, () => false);
}

/** Kylon's window hosts that may hear where Studio is (build setting EPS_KYLON_WINDOW_ORIGINS, exact origins). */
export function kylonWindowOrigins(): string[] {
  return (process.env.NEXT_PUBLIC_EPS_KYLON_WINDOW_ORIGINS ?? '').split(/\s+/u).filter(origin => /^https?:\/\/[^/\s]+$/u.test(origin));
}

/** Tell Kylon's window which Studio page is open (so "Open in new tab" and reloads keep the place). Only the page's
 * address without query or hash is sent, and only to the listed window hosts: the browser drops the message for
 * any other parent. */
export function announceLocation(): void {
  if (!isEmbedded()) return;
  const message = { type: 'studio:location', href: `${window.location.origin}${window.location.pathname}`, path: window.location.pathname };
  for (const origin of kylonWindowOrigins()) {
    try { window.parent.postMessage(message, origin); } catch { /* Not this parent: ignored. */ }
  }
}

/** Open another site. Inside Kylon a new tab (its sandbox lets pop-ups out); otherwise in this tab. */
export function openElsewhere(href: string): void {
  if (isEmbedded()) { window.open(href, '_blank', 'noopener,noreferrer'); return; }
  window.location.assign(href);
}

/** The current page in a new top-level tab, where the normal sign-in and every browser feature work. */
export function currentPageHref(): string {
  if (typeof window === 'undefined') return '/';
  return `${window.location.origin}${window.location.pathname}${window.location.search}`;
}

export function base64Url(bytes: Uint8Array): string {
  let text = ''; for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/gu, '-').replace(/\//gu, '_').replace(/=+$/u, '');
}
/** The window's secret for one sign-in (32 random bytes) and the challenge the pop-up carries (its SHA-256). */
export async function newFrameVerifier(): Promise<{ verifier: string; challenge: string }> {
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  return { verifier, challenge: base64Url(digest) };
}

export const FRAME_MESSAGES = { ready: 'eps.frame-signin.ready', challenge: 'eps.frame-signin.challenge', started: 'eps.frame-signin.started', finished: 'eps.frame-signin.finished' } as const;
