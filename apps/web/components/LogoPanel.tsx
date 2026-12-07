'use client';

import { useCallback, useEffect, useId, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { useDraftValue } from './workspace/WorkspaceDraftProvider';
import { draftKey } from './workspace/draft-review';
import { ApiError, api, errorMessage, mutation, type Workspace } from './api';
import { ErrorNotice } from './Feedback';
import { Icon } from './Icon';
import { captureLogoUpload, finishLogoUpload, logoRecoveryKey, parseLogoUpload, LogoSelectionConflict, type LogoTarget, type LogoUploadIntent } from './logo-upload-recovery';
import { SegmentIndicator } from './motion/SegmentIndicator';
import { useToast } from './ui/Toast';

type LogoFieldProps = { actorId: string; workspace: Workspace; canWrite: boolean; canUpload: boolean; onSaved: (workspace: Workspace) => void; onDirtyChange: (dirty: boolean) => void };

/** Cover branding: the client logo (lower right, optionally on every slide) and the agency logo (lower left on the
 * cover, template 1.4.2). Both are private brand assets uploaded and verified the same way. */
export function LogoPanel({ clientLogoAssetId, onDirtyChange, ...props }: LogoFieldProps & { clientLogoAssetId: string | null }) {
  const [dirty, setDirty] = useState({ client: false, agency: false });
  const clientDirty = useCallback((value: boolean) => setDirty(current => current.client === value ? current : { ...current, client: value }), []);
  const agencyDirty = useCallback((value: boolean) => setDirty(current => current.agency === value ? current : { ...current, agency: value }), []);
  useEffect(() => { onDirtyChange(dirty.client || dirty.agency); }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);
  return <section className="panel" aria-labelledby="client-branding-heading" data-draft-focus="cover">
    <header className="panel-header"><h2 id="client-branding-heading">Client &amp; agency branding</h2><span className="small muted">Optional</span></header>
    <div className="panel-body stack-lg">
      <LogoUploadField {...props} target="logo_asset_id" clientLogoAssetId={clientLogoAssetId} onDirtyChange={clientDirty} />
      <LogoUploadField {...props} target="agency_logo_asset_id" clientLogoAssetId={null} onDirtyChange={agencyDirty} />
    </div>
  </section>;
}

/** One cover logo as a compact card for the slide editor: where it sits, a preview tile you click or drop a file on,
 * and the actions. Format notes and what removing does sit behind the info button, not on the card. */
export function LogoCard({ side, clientLogoAssetId, ...props }: LogoFieldProps & { side: 'client' | 'agency'; clientLogoAssetId: string | null }) {
  return <LogoUploadField {...props} target={side === 'client' ? 'logo_asset_id' : 'agency_logo_asset_id'} clientLogoAssetId={side === 'client' ? clientLogoAssetId : null} variant="card" />;
}

/** A small "i" button whose note opens on hover, focus or click (Escape closes it). */
function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false); const id = useId();
  return <span className="info-tip" data-open={open || undefined} onMouseLeave={() => setOpen(false)}>
    <button type="button" className="info-tip-button" aria-label={label} aria-expanded={open} aria-describedby={id}
      onClick={() => setOpen(value => !value)} onBlur={() => setOpen(false)} onKeyDown={event => { if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false); } }}><Icon name="info" /></button>
    <span id={id} role="tooltip" className="info-tip-note">{children}</span>
  </span>;
}

function LogoUploadField({ actorId, workspace, clientLogoAssetId, canWrite, canUpload, onSaved, onDirtyChange, target, variant = 'panel' }: LogoFieldProps & { clientLogoAssetId: string | null; target: LogoTarget; variant?: 'panel' | 'card' }) {
  const client = target === 'logo_asset_id';
  const selectedLogo = client ? workspace.logo_asset_id : workspace.agency_logo_asset_id ?? null;
  const noun = client ? 'logo' : 'agency logo';
  const named = client ? 'client logo' : 'agency logo';
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [pendingPlacement, setPendingPlacement] = useState<Workspace['logo_placement'] | null>(null);
  const [availableClientLogo, setAvailableClientLogo] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<Pick<LogoUploadIntent, 'stage' | 'transferAttempted'> | null>(null);
  // The step of the upload that is running now, which drives the card's progress bar; null when nothing runs.
  const [liveStage, setLiveStage] = useState<LogoUploadIntent['stage'] | 'done' | null>(null);
  const hasUpload = uploadProgress !== null;
  const closedUpload = uploadProgress?.stage === 'closed';
  const [recoveryReady, setRecoveryReady] = useState(false);
  const [selectionConflict, setSelectionConflict] = useState<'reload' | 'choose' | null>(null);
  const request = useRef<LogoUploadIntent | null>(null);
  const selectedFile = useRef<File | undefined>(undefined);
  const running = useRef(false);
  const recoveryKey = logoRecoveryKey(actorId, workspace.id, target);
  const mounted = useRef(true);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    try {
      request.current = parseLogoUpload(sessionStorage.getItem(recoveryKey), actorId, workspace.id, target);
      setUploadProgress(request.current ? { stage: request.current.stage, transferAttempted: request.current.transferAttempted } : null);
      if (request.current) setStatus('A stored logo upload is kept in this tab. Check and resume to finish it.');
      setRecoveryReady(true);
    } catch (reason) { setError(errorMessage(reason)); }
  }, [recoveryKey, actorId, workspace.id, target]);
  useEffect(() => { onDirtyChange(busy || hasUpload); return () => onDirtyChange(false); }, [busy, hasUpload, onDirtyChange]);
  useEffect(() => {
    if (!client || !clientLogoAssetId || clientLogoAssetId === workspace.logo_asset_id) return;
    let current = true;
    api<{ status: string }>(`/api/v1/media/${clientLogoAssetId}`).then(result => {
      if (current) setAvailableClientLogo(result.data.status === 'ready' ? clientLogoAssetId : null);
    }).catch(() => { if (current) setAvailableClientLogo(null); });
    return () => { current = false; };
  }, [client, clientLogoAssetId, workspace.logo_asset_id]);

  async function patch(values: Partial<Workspace>) {
    const result = await api<Workspace>(`/api/v1/workspaces/${workspace.id}`, mutation('PATCH', { row_version: workspace.row_version, ...values }));
    if (mounted.current) onSaved(result.data);
  }

  function checkpoint(intent: LogoUploadIntent) {
    const previous = parseLogoUpload(sessionStorage.getItem(recoveryKey), actorId, workspace.id, target);
    if (previous && previous.reserve.key !== intent.reserve.key) throw new Error('Another stored logo upload needs to be resolved first.');
    const serialized = JSON.stringify(intent); parseLogoUpload(serialized, actorId, workspace.id, target);
    sessionStorage.setItem(recoveryKey, serialized);
    if (sessionStorage.getItem(recoveryKey) !== serialized) throw new Error('Logo progress could not be kept in this tab. No further request was sent.');
    request.current = intent;
    if (mounted.current) { setUploadProgress({ stage: intent.stage, transferAttempted: intent.transferAttempted }); }
  }
  function clearUpload() {
    const saved = parseLogoUpload(sessionStorage.getItem(recoveryKey), actorId, workspace.id, target);
    if (saved && saved.reserve.key !== request.current?.reserve.key) throw new Error('Another stored logo upload needs to be resolved first.');
    sessionStorage.removeItem(recoveryKey);
    if (sessionStorage.getItem(recoveryKey) !== null) throw new Error('The saved logo progress could not be cleared.');
    request.current = null; selectedFile.current = undefined;
    if (mounted.current) { setUploadProgress(null); setSelectionConflict(null); if (input.current) input.current.value = ''; }
  }
  async function finish(file?: File, useCurrentBranding = false) {
    if (!canUpload || !recoveryReady || running.current) return;
    running.current = true; setBusy(true); setError(''); setLiveStage('reserving');
    try {
      if (!request.current) {
        if (!file) return;
        request.current = await captureLogoUpload(actorId, workspace, file, target); checkpoint(request.current);
      }
      if (file) selectedFile.current = file;
      const saved = await finishLogoUpload(request.current, { json: api<unknown>, put: (url, init) => fetch(url, init), origin: location.origin, checkpoint,
        active: () => mounted.current,
        stage: stage => { if (!mounted.current) return; setLiveStage(stage); setStatus({ reserving: 'Creating a private upload.', uploading: 'Uploading logo.', verifying: 'Checking stored logo.', selecting: 'Applying verified logo.', closed: 'This stored upload is closed.' }[stage]); }
      }, selectedFile.current, useCurrentBranding ? workspace : undefined, target);
      clearUpload();
      if (mounted.current) { setLiveStage('done'); onSaved(saved); setStatus(client ? 'Logo saved' : 'Agency logo saved'); }
    } catch (reason) {
      if (mounted.current) {
        setError(errorMessage(reason));
        if (reason instanceof LogoSelectionConflict || reason instanceof ApiError && reason.code === 'STALE_RESOURCE_VERSION') setSelectionConflict('reload');
        setStatus(request.current ? 'Your stored logo is kept. Check and resume to finish it.' : '');
      }
    } finally { running.current = false; if (mounted.current) { setBusy(false); setLiveStage(null); } }
  }
  async function upload(file: File) {
    setError(''); setStatus('');
    if (!canUpload || running.current || request.current?.transferAttempted) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) { setError('Choose a PNG, JPEG or WebP logo. SVG and other file types are not supported.'); return; }
    if (file.size > 5 * 1024 * 1024 || file.size === 0) { setError('Choose a non-empty logo smaller than 5 MB.'); return; }
    await finish(file);
  }
  function forgetClosedUpload() {
    if (request.current?.stage !== 'closed') return;
    try { clearUpload(); setError(''); setStatus('Choose another logo. Any stored original is kept.'); }
    catch (reason) { setError(errorMessage(reason)); }
  }

  async function change(values: Partial<Workspace>) {
    if (values.logo_placement) setPendingPlacement(values.logo_placement);
    setBusy(true); setError(''); setStatus('Saving branding…');
    try { await patch(values); setPendingPlacement(null); setStatus('Branding saved'); }
    catch (reason) { setError(errorMessage(reason)); setStatus(''); }
    finally { setBusy(false); }
  }
  /** Remove the selected logo (package A, item 3). It leaves the card and the slide at once; the saved workspace then
   * replaces the optimistic copy. If the save fails the logo comes back, with an error toast and the notice on the card.
   * The original file is kept; the next download and the live client link no longer draw the logo. */
  async function remove() {
    if (busy || !canWrite || running.current) return;
    const previous = workspace;
    setBusy(true); setError(''); setStatus(`Removing the ${named}…`);
    onSaved({ ...workspace, [target]: null });
    try { await patch({ [target]: null }); if (mounted.current) setStatus(client ? 'Client logo removed' : 'Agency logo removed'); }
    catch (reason) {
      const message = errorMessage(reason);
      if (mounted.current) { onSaved(previous); setError(message); setStatus(''); }
      toast({ message: `The ${named} could not be removed. ${message}`, tone: 'error' });
    } finally { if (mounted.current) setBusy(false); }
  }
  async function reloadBranding() {
    setBusy(true);
    try { onSaved((await api<Workspace>(`/api/v1/workspaces/${workspace.id}`)).data); setPendingPlacement(null); setError(''); if (selectionConflict) setSelectionConflict('choose'); setStatus('Saved branding reloaded'); }
    catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  }

  const placement = pendingPlacement ?? workspace.logo_placement;
  // Only the client logo has a placement; the agency logo keeps a separate (never active) draft key.
  useDraftValue(client ? draftKey.logoPlacement : 'workspace:agency_logo', placement, client && placement !== workspace.logo_placement);
  const offerClientLogo = client && clientLogoAssetId && availableClientLogo === clientLogoAssetId && clientLogoAssetId !== workspace.logo_asset_id;
  const inputId = client ? 'client-logo' : 'agency-logo';
  const [dragging, setDragging] = useState(false);
  const uploadBlocked = busy || !canUpload || !recoveryReady || Boolean(uploadProgress?.transferAttempted);
  if (variant === 'card') {
    const drop = (event: DragEvent) => { event.preventDefault(); setDragging(false); const file = event.dataTransfer.files?.[0]; if (file && !uploadBlocked) void upload(file); };
    const title = client ? 'Client logo' : 'Agency logo';
    // Owner 2026-12-03: while a logo uploads the card shows a progress bar only. The steps behind it (reserve,
    // transfer, check, apply) are announced to screen readers but never printed; the resume notice appears only
    // when an upload stopped part way and nothing is running.
    const uploading = busy && liveStage !== null;
    const progress = uploading && <div className="logo-card-progress" role="progressbar" aria-label={`Uploading the ${named}`} aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={{ reserving: 10, uploading: 70, verifying: 88, selecting: 96, closed: 0, done: 100 }[liveStage]} data-stage={liveStage}><i /></div>;
    return <div className="logo-card" data-logo-target={client ? 'client' : 'agency'} data-side={client ? 'right' : 'left'} aria-busy={busy || undefined}>
      <header className="logo-card-head">
        <span className="logo-card-eyebrow"><span className="logo-card-mini" aria-hidden="true"><i /></span>{client ? 'Lower right' : 'Lower left'}</span>
        <div className="logo-card-title"><h3>{title}</h3>
          <InfoTip label={`About the ${named}`}>{client ? 'Lower right on the cover, or on every slide.' : 'Lower left on the cover. Belongs to this presentation only.'} PNG, JPEG or WebP up to 5 MB; shape and transparency are kept. Removing it keeps the original file{client ? ' and never replaces the shared client logo' : ''}.</InfoTip></div>
      </header>
      <input ref={input} id={inputId} className="file-input" type="file" accept="image/png,image/jpeg,image/webp" hidden disabled={uploadBlocked} onChange={event => { const file = event.target.files?.[0]; if (file) void upload(file); }} />
      {selectedLogo ? <>
        <figure className="logo-card-stage logo-card-preview" data-dragging={dragging || undefined} data-uploading={uploading || undefined}
          onDragOver={event => { event.preventDefault(); if (!uploadBlocked) setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={drop}>
          <img src={`/api/v1/media/${selectedLogo}/content`} alt={client ? 'Selected client logo' : 'Selected agency logo'} />
          {uploading ? progress : <figcaption className="logo-card-on"><Icon name="check" />On the cover</figcaption>}
        </figure>
        {!hasUpload && !uploading && <div className="logo-card-actions">
          <button type="button" className="logo-card-action" disabled={uploadBlocked} onClick={() => input.current?.click()}><Icon name="upload" />{busy ? 'Working…' : <>Replace<span className="sr-only"> {named}</span></>}</button>
          <button type="button" className="logo-card-action logo-card-action-remove" disabled={busy || !canWrite} onClick={event => { event.stopPropagation(); void remove(); }}><Icon name="trash" />Remove<span className="sr-only"> {named}</span></button>
        </div>}
      </> : uploading ? <div className="logo-card-stage" data-empty data-uploading>
          <span className="logo-card-empty"><span className="logo-card-plus"><Icon name="upload" /></span>{progress}</span>
        </div>
      : <button type="button" className="logo-card-stage" data-empty data-dragging={dragging || undefined} disabled={uploadBlocked} onClick={() => input.current?.click()}
          onDragOver={event => { event.preventDefault(); if (!uploadBlocked) setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={drop}>
          <span className="logo-card-empty"><span className="logo-card-plus"><Icon name="upload" /></span><strong>Upload<span className="sr-only"> {named}</span></strong><small>or drop a file here</small></span>
        </button>}
      {client && <fieldset className="logo-card-placement" disabled={busy || hasUpload || !canWrite}><legend className="sr-only">Logo appears on</legend><div className="segmented"><SegmentIndicator /><label><input type="radio" name="logo-placement" checked={placement === 'cover'} onChange={() => change({ logo_placement: 'cover' })} />Cover only</label><label><input type="radio" name="logo-placement" checked={placement === 'every_slide'} onChange={() => change({ logo_placement: 'every_slide' })} />Every slide</label></div></fieldset>}
      {offerClientLogo && <button type="button" className="logo-card-chip" disabled={busy || hasUpload || !canWrite} onClick={() => change({ logo_asset_id: clientLogoAssetId })}><Icon name="sparkle" />Use the client’s saved logo</button>}
      {client && canWrite && !canUpload && <p className="permission-note"><Icon name="lock" />Logo uploads are not available yet.</p>}
      {hasUpload && !busy && <div className="logo-card-resume">
        <span>{closedUpload ? 'Upload expired' : 'Upload paused'}</span>
        {!closedUpload && !selectionConflict && <button type="button" className="logo-card-action" disabled={!canUpload} onClick={() => void finish()}>Resume<span className="sr-only"> the {named} upload</span></button>}
        {selectionConflict === 'choose' && <button type="button" className="logo-card-action" disabled={!canUpload} onClick={() => void finish(undefined, true)}>Apply it</button>}
        {closedUpload && <button type="button" className="logo-card-action" onClick={forgetClosedUpload}>Choose another</button>}
      </div>}
      {status && <p className="sr-only" role="status" aria-live="polite">{status}</p>}
      {error && <><ErrorNotice message={error} /><div className="button-row">{pendingPlacement && <button className="button" disabled={busy || !canWrite} onClick={() => change({ logo_placement: pendingPlacement })}>Retry branding</button>}<button className="button button-quiet" disabled={busy} onClick={reloadBranding}>Reload saved branding</button></div></>}
    </div>;
  }
  return <div className="stack" data-logo-target={client ? 'client' : 'agency'}>
      <div className="logo-file-row"><div><label className="field-label" htmlFor={inputId}>{client ? 'Client logo' : 'Agency logo'}</label><p className="small muted">{client ? 'Lower right on the cover. ' : 'Lower left on the cover (template 1.4.2). '}PNG, JPEG or WebP · up to 5 MB. Aspect ratio and transparency are preserved.</p></div>
        <input ref={input} id={inputId} className="file-input" type="file" accept="image/png,image/jpeg,image/webp" disabled={busy || !canUpload || !recoveryReady || Boolean(uploadProgress?.transferAttempted)} onChange={event => { const file = event.target.files?.[0]; if (file) void upload(file); }} />
        {selectedLogo ? <img className="logo-thumb" src={`/api/v1/media/${selectedLogo}/content`} alt={client ? 'Selected client logo' : 'Selected agency logo'} />
          : <p className="small muted logo-none">{client ? 'No client logo selected' : 'No agency logo selected'}</p>}
        <div className="button-row"><button className="button" disabled={busy || !canUpload || !recoveryReady || Boolean(uploadProgress?.transferAttempted)} onClick={() => input.current?.click()}><Icon name="upload" />{hasUpload ? `Select original ${noun}` : selectedLogo ? `Replace ${noun}` : `Upload ${noun}`}</button>{selectedLogo && !hasUpload && <button type="button" className="button button-quiet" disabled={busy || !canWrite} onClick={() => void remove()}>{client ? 'Remove' : 'Remove agency logo'}</button>}</div></div>
      {hasUpload && <div className="notice notice-info"><p>The stored file is kept while you finish checking and applying this {noun}.</p><div className="button-row">
        {!closedUpload && !selectionConflict && <button className="button" disabled={busy || !canUpload} onClick={() => void finish()}>Check and resume {noun}</button>}
        {selectionConflict === 'choose' && <button className="button" disabled={busy || !canUpload} onClick={() => void finish(undefined, true)}>Use verified logo with current branding</button>}
        {closedUpload && <button className="button" disabled={busy} onClick={forgetClosedUpload}>Choose another {noun}</button>}
      </div></div>}
      {client && canWrite && !canUpload && <p className="permission-note"><Icon name="lock" />Logo uploads are not available yet. You can continue without a logo.</p>}
      {client && <fieldset className="logo-placement" disabled={busy || hasUpload || !canWrite}><legend>Logo appears on</legend><div className="segmented"><SegmentIndicator /><label><input type="radio" name="logo-placement" checked={placement === 'cover'} onChange={() => change({ logo_placement: 'cover' })} />Cover only</label><label><input type="radio" name="logo-placement" checked={placement === 'every_slide'} onChange={() => change({ logo_placement: 'every_slide' })} />Every slide</label></div></fieldset>}
      {offerClientLogo && <div className="notice notice-info"><p>The client already has a shared logo in Everyone. Use it instead of a separate upload.</p><button className="button button-small" disabled={busy || hasUpload || !canWrite} onClick={() => change({ logo_asset_id: clientLogoAssetId })}>Use client logo</button></div>}
      {client ? <p className="small muted">Removing the selection keeps the original asset. This does not replace a shared client logo.</p> : <p className="small muted">The agency logo belongs to this presentation only. Removing it keeps the original asset.</p>}
      {status && <p className="save-state" data-state="saved" role="status" aria-live="polite">{status}</p>}
      {error && <><ErrorNotice message={error} /><div className="button-row">{pendingPlacement && <button className="button" disabled={busy || !canWrite} onClick={() => change({ logo_placement: pendingPlacement })}>Retry branding</button>}<button className="button button-quiet" disabled={busy} onClick={reloadBranding}>Reload saved branding</button></div></>}
  </div>;
}
