import type { PortraitCrop, PortraitSource } from '../../../../packages/domain/src/candidate-types';

/** Autosave for framing a picture on the slide (package C, items 12 + 23). Every change is kept on screen at once and
 * written in the background about 400 ms after the last one; one write at a time, and the latest framing always wins.
 * The row version comes from the last write's answer, so a save does not re-read the whole cast list first. A stale
 * version (409) re-reads the row once and tries again, unless the picture itself was changed elsewhere meanwhile.
 * Framework-free so the timing and conflict rules are tested without a browser. */

export type FrameSaveState = 'idle' | 'saving' | 'saved' | 'error';
export interface FrameSaveRow { row_version: number; portrait_asset_id: string | null; portrait_source: PortraitSource | null; portrait_crop?: PortraitCrop | null }
export interface FrameSaverStart {
  rowVersion: number; assetId: string; source: PortraitSource;
  /** The picture is already the person's pinned picture (else the first save pins it together with the crop). */
  pinned: boolean; crop: PortraitCrop | null;
}
export interface FrameSaverDeps {
  /** PATCH /workspace-candidates/:id with this body; resolves with the saved row. */
  patch: (body: Record<string, unknown>) => Promise<FrameSaveRow>;
  /** The row as saved now (after a 409), or null when it is gone. */
  reread: () => Promise<FrameSaveRow | null>;
  /** Whether a failure is a stale row version. */
  isConflict: (reason: unknown) => boolean;
  describe: (reason: unknown) => string;
  onState: (state: FrameSaveState, message: string) => void;
  delay?: number;
  setTimer?: (run: () => void, ms: number) => unknown; clearTimer?: (timer: unknown) => void;
}

export const sameCrop = (a: PortraitCrop | null, b: PortraitCrop | null) =>
  a === b || !!a && !!b && a.focal_x === b.focal_x && a.focal_y === b.focal_y && (a.zoom ?? 1) === (b.zoom ?? 1);

export class FrameSaver {
  private rowVersion: number; private pinned: boolean; private saved: PortraitCrop | null; private latest: PortraitCrop | null;
  private timer: unknown = null; private running: Promise<boolean> | null = null; private failed = false;
  readonly initial: PortraitCrop | null; readonly pinnedAtOpen: boolean;
  constructor(private readonly start: FrameSaverStart, private readonly deps: FrameSaverDeps) {
    this.rowVersion = start.rowVersion; this.pinned = start.pinned; this.saved = start.crop; this.latest = start.crop;
    this.initial = start.crop; this.pinnedAtOpen = start.pinned;
  }
  get crop() { return this.latest; }
  /** Something differs from what is saved (or a write is still running). */
  get dirty() { return !sameCrop(this.latest, this.saved) || this.running !== null; }
  /** Anything was written, or is still to be written, since the editor opened. */
  get changed() { return !sameCrop(this.latest, this.initial) || this.pinned !== this.pinnedAtOpen; }

  /** A new framing on screen: saved after the debounce. */
  change(crop: PortraitCrop | null) {
    this.latest = crop; this.failed = false; this.cancel();
    if (sameCrop(crop, this.saved) && !this.running) { this.deps.onState(this.pinned !== this.pinnedAtOpen || !sameCrop(crop, this.initial) ? 'saved' : 'idle', ''); return; }
    const set = this.deps.setTimer ?? ((run, ms) => setTimeout(run, ms));
    this.timer = set(() => { this.timer = null; void this.pump(); }, this.deps.delay ?? 400);
  }
  /** Write what is pending now (closing the editor); resolves true when everything is saved. */
  flush(): Promise<boolean> { this.cancel(); this.failed = false; return this.pump(); }
  retry() { return this.flush(); }
  cancel() { if (this.timer !== null) { (this.deps.clearTimer ?? (timer => clearTimeout(timer as ReturnType<typeof setTimeout>)))(this.timer); this.timer = null; } }

  private pump(): Promise<boolean> {
    if (this.running) return this.running.then(() => this.failed ? false : sameCrop(this.latest, this.saved) ? true : this.pump());
    if (sameCrop(this.latest, this.saved)) return Promise.resolve(true);
    const run = (async () => {
      while (!sameCrop(this.latest, this.saved)) {
        const crop = this.latest; this.deps.onState('saving', '');
        try { await this.write(crop); this.saved = crop; }
        catch (reason) { this.failed = true; this.deps.onState('error', this.deps.describe(reason)); return false; }
      }
      this.deps.onState('saved', ''); return true;
    })();
    this.running = run; return run.finally(() => { this.running = null; });
  }

  private body(crop: PortraitCrop | null): Record<string, unknown> {
    return this.pinned ? { row_version: this.rowVersion, portrait_crop: crop }
      : { row_version: this.rowVersion, portrait_asset_id: this.start.assetId, portrait_source: this.start.source, media_selection_state: 'pinned', portrait_crop: crop };
  }
  private async write(crop: PortraitCrop | null) {
    let row: FrameSaveRow;
    try { row = await this.deps.patch(this.body(crop)); }
    catch (reason) {
      if (!this.deps.isConflict(reason)) throw reason;
      const now = await this.deps.reread();
      // Someone replaced the picture meanwhile: never put a crop meant for another picture on it.
      if (!now || this.pinned && (now.portrait_asset_id !== this.start.assetId || now.portrait_source !== this.start.source)) throw reason;
      this.rowVersion = now.row_version; row = await this.deps.patch(this.body(crop));
    }
    this.rowVersion = row.row_version; this.pinned = true;
  }
}
