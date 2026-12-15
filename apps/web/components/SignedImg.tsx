'use client';

import { useEffect, useState, type ImgHTMLAttributes } from 'react';

/** c17 (C6): pictures load from short-lived signed Storage links instead of passing one by one through this server.
 * A component still names a picture by its app URL (/api/v1/media/{id}/content or /api/v1/candidate-photos/{id}/content);
 * the ids asked for in the same moment are signed together (POST /api/v1/media/sign, 100 per call) and the link is kept
 * until shortly before it expires. If signing is unavailable, or a signed link fails to load, the app URL is used, which
 * still checks the file itself. Other URLs (logos, blobs, data:) pass through unchanged. */
type Kind = 'frame' | 'photo';
interface Signed { url: string; until: number }
const BATCH = 100;
const MARGIN_MS = 30 * 60_000;
const PATTERN = /^\/api\/v1\/(media|candidate-photos)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/content$/u;
const STORE = 'eps.signed-images.v1';
/** Links are kept for this tab only (sessionStorage: gone when the tab closes), so a reload reuses the same link and the
 * browser's picture cache. */
const kept = new Map<string, Signed>(readStore());
function readStore(): [string, Signed][] {
  try {
    const raw = typeof sessionStorage === 'undefined' ? null : sessionStorage.getItem(STORE); if (!raw) return [];
    const rows = JSON.parse(raw) as unknown; if (!Array.isArray(rows)) return [];
    return rows.filter((row): row is [string, Signed] => Array.isArray(row) && typeof row[0] === 'string' && typeof row[1]?.url === 'string'
      && typeof row[1]?.until === 'number' && row[1].until > Date.now() && /^https?:\/\//u.test(row[1].url));
  } catch { return []; }
}
let saveTimer: ReturnType<typeof setTimeout> | null = null;
function saveStore() {
  if (typeof sessionStorage === 'undefined' || saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null; const now = Date.now();
    try { sessionStorage.setItem(STORE, JSON.stringify([...kept].filter(([, value]) => value.until > now).slice(-2000))); } catch { /* storage full or blocked: memory only */ }
  }, 500);
}
const pending = new Map<string, Promise<string | null>>();
let queue: { key: string; kind: Kind; id: string; resolve: (url: string | null) => void }[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let unsupported = false;

/** The kind and asset id of an app picture URL, or null for any other URL. */
export function signable(src: string): { kind: Kind; id: string } | null {
  const match = PATTERN.exec(src); return match ? { kind: match[1] === 'media' ? 'frame' : 'photo', id: match[2] } : null;
}

async function flush() {
  timer = null; const waiting = queue; queue = [];
  for (let n = 0; n < waiting.length; n += BATCH) {
    const part = waiting.slice(n, n + BATCH);
    try {
      // fetch, not api(): signing changes nothing, so it must not clear the shared profile reads the way a save does.
      const response = await fetch('/api/v1/media/sign', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20_000),
        body: JSON.stringify({ frames: part.filter(item => item.kind === 'frame').map(item => item.id), photos: part.filter(item => item.kind === 'photo').map(item => item.id) }) });
      const page = (response.ok ? await response.json() : null) as { data?: { kind: Kind; asset_id: string; url: string; expires_at: string }[]; missing?: unknown } | null;
      if (!page || !Array.isArray(page.data) || !Array.isArray(page.missing)) throw new Error('not a signing answer');
      const urls = new Map<string, Signed>();
      for (const row of page.data) {
        const until = Date.parse(row.expires_at) - MARGIN_MS; let ok = false;
        try { ok = new URL(row.url).protocol === 'https:' || new URL(row.url).hostname === '127.0.0.1' || new URL(row.url).hostname === 'localhost'; } catch { ok = false; }
        if (ok && Number.isFinite(until) && until > Date.now()) urls.set(`${row.kind}:${row.asset_id}`, { url: row.url, until });
      }
      for (const item of part) { const hit = urls.get(item.key); if (hit) kept.set(item.key, hit); item.resolve(hit?.url ?? null); }
      saveStore();
    } catch (error) {
      // A server without the route (older deployment, test mocks) or signing switched off: use the app URLs from now on.
      if (!(error instanceof Error && error.name === 'TimeoutError')) unsupported = true;
      for (const item of part) item.resolve(null);
    }
  }
}

/** A signed link for an app picture URL, or null (use the app URL). */
export function signedUrl(src: string): Promise<string | null> {
  const target = signable(src); if (!target || unsupported) return Promise.resolve(null);
  const key = `${target.kind}:${target.id}`; const hit = kept.get(key);
  if (hit && hit.until > Date.now()) return Promise.resolve(hit.url);
  const waiting = pending.get(key); if (waiting) return waiting;
  const promise = new Promise<string | null>(resolve => { queue.push({ key, ...target, resolve }); timer ??= setTimeout(() => void flush(), 0); })
    .finally(() => pending.delete(key));
  pending.set(key, promise); return promise;
}
/** Forget a signed link that failed to load, so the next request signs it again. */
export function forgetSigned(src: string) { const target = signable(src); if (target) { kept.delete(`${target.kind}:${target.id}`); saveStore(); } }
/** On sign-out: forget every link kept in this tab. */
export function forgetAllSigned() { kept.clear(); pending.clear(); try { sessionStorage.removeItem(STORE); } catch { /* not available */ } }
/** Tests only. */
export function resetSignedImages() { kept.clear(); pending.clear(); queue = []; unsupported = false; if (timer) clearTimeout(timer); timer = null; }

/** Same as <img>, but an app picture URL is shown through its signed Storage link when one is available. */
export function SignedImg({ src, onError, ...rest }: ImgHTMLAttributes<HTMLImageElement> & { src: string }) {
  const target = signable(src);
  const [state, setState] = useState<{ for: string; url: string | null; fallback: boolean }>({ for: src, url: target ? null : src, fallback: !target });
  const current = state.for === src ? state : { for: src, url: target ? null : src, fallback: !target };
  useEffect(() => {
    if (!signable(src)) return;
    let live = true;
    void signedUrl(src).then(url => { if (live) setState({ for: src, url: url ?? src, fallback: url === null }); });
    return () => { live = false; };
  }, [src]);
  if (!current.url) return null;
  return <img {...rest} src={current.url} onError={event => {
    // A signed link that fails (expired, removed) gets one more try through the app URL, which checks the file itself.
    if (!current.fallback) { forgetSigned(src); setState({ for: src, url: src, fallback: true }); return; }
    onError?.(event);
  }} />;
}
