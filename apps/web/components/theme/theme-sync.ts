'use client';

import { api, mutation } from '../api';
import { adoptServerTheme, applyTheme, isTheme, type Theme } from './theme';

/* Keeps the signed-in user's saved theme (m57 display preferences) and this browser in step. The session read tells
   us the saved theme and its row_version; the toggle applies the change at once and saves it in the background. */

export type DisplayPreferences = { theme: Theme; row_version: number; updated_at?: string | null };
type Saved = { owner: string; row_version: number };
let saved: Saved | null = null;
let chain: Promise<unknown> = Promise.resolve();

/** Called with each session read: the server value wins, so another device's change shows here too. */
export function syncServerPreferences(owner: string | null, preferences: { theme: unknown; row_version: unknown } | null | undefined) {
  if (!owner) { saved = null; return; }
  if (!preferences || !isTheme(preferences.theme) || !Number.isSafeInteger(preferences.row_version)) return;
  // A save still in flight is newer than what this read saw.
  if (saved?.owner === owner && saved.row_version > (preferences.row_version as number)) return;
  saved = { owner, row_version: preferences.row_version as number };
  adoptServerTheme(preferences.theme);
}

async function patch(theme: Theme, rowVersion: number) {
  return (await api<DisplayPreferences>('/api/v1/me/preferences', mutation('PATCH', { row_version: rowVersion, theme }))).data;
}

/** Shows the theme now and saves it for the user. On failure the previous theme comes back and the error is thrown. */
export function chooseTheme(theme: Theme, previous: Theme, origin?: { x: number; y: number }): Promise<void> {
  applyTheme(theme, origin);
  const owner = saved?.owner;
  if (!owner) return Promise.resolve();
  const run = chain.then(async () => {
    if (saved?.owner !== owner) return;
    try {
      let result: DisplayPreferences;
      try { result = await patch(theme, saved.row_version); }
      catch (error) {
        // Changed on another device since this page read it: read the current revision and save again.
        if ((error as { status?: number; code?: string }).status !== 409 && (error as { code?: string }).code !== 'STALE_RESOURCE_VERSION') throw error;
        const current = (await api<DisplayPreferences>('/api/v1/me/preferences')).data;
        result = current.theme === theme ? current : await patch(theme, current.row_version);
      }
      if (saved?.owner === owner) saved = { owner, row_version: result.row_version };
    } catch (error) {
      applyTheme(previous);
      throw error;
    }
  });
  chain = run.catch(() => undefined);
  return run;
}
