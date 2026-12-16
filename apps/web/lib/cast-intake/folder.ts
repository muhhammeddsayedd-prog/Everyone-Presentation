// c18 Bring in cast: the files of a dropped or chosen folder, each with its path inside the folder. No bytes are read here.

export interface PickedFile { path: string; file: File }

/** Files that are never cast material (system files, macOS resource forks). */
export function ignoredPath(path: string): boolean {
  const parts = path.split('/');
  const name = parts.at(-1) ?? '';
  return parts.some(part => part === '__MACOSX' || part === '.git') || name.startsWith('.') || /^(thumbs\.db|desktop\.ini)$/iu.test(name);
}

/** From <input type=file webkitdirectory> (or a multiple file input): webkitRelativePath when the browser gives one. */
export function filesFromList(list: ArrayLike<File>): PickedFile[] {
  const out: PickedFile[] = [];
  for (let i = 0; i < list.length; i++) {
    const file = list[i]!;
    const relative = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
    const path = (relative || file.name).replace(/\\/gu, '/');
    if (!ignoredPath(path)) out.push({ path, file });
  }
  return out;
}

interface EntryLike { isFile: boolean; isDirectory: boolean; name: string; fullPath?: string }
interface FileEntryLike extends EntryLike { file(success: (file: File) => void, failure: (error: unknown) => void): void }
interface DirectoryEntryLike extends EntryLike { createReader(): { readEntries(success: (entries: EntryLike[]) => void, failure: (error: unknown) => void): void } }

async function walk(entry: EntryLike, prefix: string, out: PickedFile[]): Promise<void> {
  const path = prefix ? `${prefix}/${entry.name}` : entry.name;
  if (ignoredPath(path)) return;
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => (entry as FileEntryLike).file(resolve, reject));
    out.push({ path, file });
  } else if (entry.isDirectory) {
    const reader = (entry as DirectoryEntryLike).createReader();
    // readEntries answers in pages (100 in Chrome) until it returns an empty page.
    for (;;) {
      const page = await new Promise<EntryLike[]>((resolve, reject) => reader.readEntries(resolve, reject));
      if (!page.length) break;
      for (const child of page) await walk(child, path, out);
    }
  }
}

/** From a drop: folders are walked (needs webkitGetAsEntry, every current browser); loose files keep their name. */
export async function filesFromDrop(items: DataTransferItemList): Promise<PickedFile[]> {
  // Entries must be taken synchronously, before the first await, or the drop data is gone.
  const entries: EntryLike[] = []; const loose: File[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!; if (item.kind !== 'file') continue;
    const entry = (item as DataTransferItem & { webkitGetAsEntry?: () => EntryLike | null }).webkitGetAsEntry?.();
    if (entry) entries.push(entry); else { const file = item.getAsFile(); if (file) loose.push(file); }
  }
  const out: PickedFile[] = [];
  for (const entry of entries) await walk(entry, '', out);
  return [...out, ...filesFromList(loose)];
}

/** The top folder name shared by every path, if any ("CAST - BATCH 3"). */
export function commonFolder(files: readonly PickedFile[]): string | null {
  const first = files[0]?.path.split('/')[0];
  return first && files.every(f => f.path.includes('/') && f.path.split('/')[0] === first) ? first : null;
}
