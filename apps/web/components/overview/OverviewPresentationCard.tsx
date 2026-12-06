'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { PresentationSeries, PresentationVersion } from '@eps/domain';
import { api } from '../api';
import { Icon } from '../Icon';
import { CoverThumb } from '../shell/Cover';
import { VersionAssetImage } from '../VersionAssetImage';
import { laneTitle } from '../workspace/lanes';

/* A saved presentation on the project overview (owner 2026-12-06: presentations as grid cards). A ready version shows
 * a contact sheet of its first saved frames, read through the version content route (immutable, exactly what was
 * generated); without one the card shows the brand cover. Nothing is drawn that the version does not contain. */
export function OverviewPresentationCard({ series, projectId }: { series: PresentationSeries; projectId: string }) {
  const versionId = series.latest_ready_version_id;
  const [frames, setFrames] = useState<string[] | null>(null);
  useEffect(() => {
    if (!versionId) return;
    const controller = new AbortController();
    api<PresentationVersion>(`/api/v1/versions/${encodeURIComponent(versionId)}`, { signal: controller.signal })
      .then(result => setFrames(result.data.slides.filter(slide => slide.kind === 'candidate' && slide.frame_asset_ids.length > 0).slice(0, 3).map(slide => slide.frame_asset_ids[0])))
      .catch(() => { if (!controller.signal.aborted) setFrames([]); });
    return () => controller.abort();
  }, [versionId]);
  const lane = laneTitle(series.output_type);
  const workspaceHref = `/projects/${encodeURIComponent(projectId)}/casting/${encodeURIComponent(series.workspace_id)}/${series.output_type}`;
  const primary = versionId ? `/presentations/versions/${encodeURIComponent(versionId)}` : workspaceHref;
  return <article className="ovp-card" data-lane={series.output_type} data-ready={Boolean(versionId) || undefined}>
    <Link className="ovp-cover" href={primary} aria-label={versionId ? `Open ${series.title} version ${series.latest_ready_version_no}` : `Open ${series.title} in the workspace`}>
      {versionId && frames && frames.length > 0
        ? <span className="ovp-sheet" data-count={frames.length}>{frames.map(asset => <VersionAssetImage key={asset} versionId={versionId} assetId={asset} alt="" className="ovp-frame" />)}</span>
        : <CoverThumb title={series.title} subtitle={lane} client={series.audience_snapshot.label} tone={versionId ? 'default' : 'muted'} />}
      <span className="ovp-lane">{lane}</span>
    </Link>
    <div className="ovp-body">
      <h3 dir="auto">{series.title}</h3>
      <p className="small muted">{series.audience_snapshot.label} · template {series.template_version}</p>
    </div>
    <div className="ovp-foot">
      {versionId ? <span className="badge badge-dot badge-ok">Version {series.latest_ready_version_no} ready</span> : <span className="badge badge-pending">Not generated yet</span>}
      <span className="ovp-actions">
        <Link className="icon-button icon-button-small" href={workspaceHref} aria-label={`Open ${series.title} in the workspace`} data-tip="Open in the workspace"><Icon name="board" /></Link>
        {versionId && <Link className="icon-button icon-button-small" href={`/presentations/series/${encodeURIComponent(series.id)}/sharing`} aria-label={`Share and review ${series.title}`} data-tip="Share and review"><Icon name="share" /></Link>}
      </span>
    </div>
  </article>;
}
