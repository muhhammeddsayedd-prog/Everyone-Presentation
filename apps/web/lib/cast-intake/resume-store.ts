// c18 upload speed: folders chosen in Chrome or Edge (File System Access) are remembered in this browser (IndexedDB)
// until their run finishes, so after a reload one press asks to read the folder again and sending continues. Other
// browsers cannot keep a folder: the person drops it again, and only what was not sent is sent.
import type { PickedFile } from './folder';
import { ignoredPath } from './folder';

export interface FolderHandle { kind: 'directory'; name: string; values(): AsyncIterable<FolderEntry>;
  queryPermission?(options: { mode: 'read' }): Promise<PermissionState>; requestPermission?(options: { mode: 'read' }): Promise<PermissionState> }
type FolderEntry = FolderHandle | { kind: 'file'; name: string; getFile(): Promise<File> };
export interface SavedFolder { id: string; title: string; workspaceId: string | null; handle: FolderHandle; savedAt: number }

const DB = 'eps-cast-intake'; const STORE = 'folders'; const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

function open(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise(resolve => {
    try {
      const request = indexedDB.open(DB, 1);
      request.onupgradeneeded = () => { request.result.createObjectStore(STORE, { keyPath: 'id' }); };
      request.onsuccess = () => resolve(request.result); request.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}
async function withStore<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  const db = await open(); if (!db) return null;
  return new Promise(resolve => {
    try {
      const request = work(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result); request.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}
export async function rememberFolder(saved: SavedFolder) { await withStore('readwrite', store => store.put(saved)); }
export async function forgetFolder(id: string) { await withStore('readwrite', store => store.delete(id)); }
/** Folders whose run did not finish (the last week). */
export async function savedFolders(): Promise<SavedFolder[]> {
  const all = (await withStore<SavedFolder[]>('readonly', store => store.getAll() as IDBRequest<SavedFolder[]>)) ?? [];
  const fresh = all.filter(item => Date.now() - item.savedAt < KEEP_MS);
  for (const old of all.filter(item => !fresh.includes(item))) void forgetFolder(old.id);
  return fresh;
}

/** Can this browser hand out a folder that can be remembered? */
export function canRememberFolders(): boolean { return typeof window !== 'undefined' && 'showDirectoryPicker' in window; }
/** Ask for a folder (Chrome, Edge); null when the person cancels. */
export async function pickFolder(): Promise<FolderHandle | null> {
  try { return await (window as unknown as { showDirectoryPicker(options?: { mode: 'read' }): Promise<FolderHandle> }).showDirectoryPicker({ mode: 'read' }); }
  catch { return null; }
}
/** Read permission again for a remembered folder (needs a press). */
export async function allowFolder(handle: FolderHandle): Promise<boolean> {
  try {
    if ((await handle.queryPermission?.({ mode: 'read' })) === 'granted') return true;
    return (await handle.requestPermission?.({ mode: 'read' })) === 'granted';
  } catch { return false; }
}
/** Every file in a folder, with its path starting at the folder's own name (as a dropped folder gives it). */
export async function filesFromHandle(handle: FolderHandle): Promise<PickedFile[]> {
  const out: PickedFile[] = [];
  async function walk(folder: FolderHandle, prefix: string) {
    for await (const entry of folder.values()) {
      const path = `${prefix}/${entry.name}`;
      if (ignoredPath(path)) continue;
      if (entry.kind === 'file') out.push({ path, file: await entry.getFile() });
      else await walk(entry, path);
    }
  }
  await walk(handle, handle.name);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}
