import type { Page } from '@playwright/test';

// Shared in-memory server model for the cycle 11 slide editor specs (C11-001). Synthetic data only.
export const id = (n: number) => `99300000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const P = id(1), W = id(2), R1 = id(3), R2 = id(4), S1 = id(5), S2 = id(6);
export const POOL = [id(7), id(8), id(9)], CAND = [id(10), id(11), id(12)];
export const NAMES = ['Synthetic Actor One', 'Synthetic Actor Two', 'Synthetic Actor Three'];
const stamp = '2026-11-30T00:00:00Z';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const requirements = () => ({ age_range: null, gender_requirement: null, appearance_performance: null, languages: [], accents: [], skills: [], scene_references: [], shoot_dates: [], location: null, availability_requirements: null, other_instructions: null });
const facts = (n: number) => ({ name: NAMES[n], casting_id: `EPS-${n + 1}`, age_or_range: String(30 + n), stated_gender: null, height_measurements: `${170 + n} cm`, languages: ['Arabic'], accents: [], skills_experience: null, city: 'Cairo', previous_projects_roles: null, classification: null });

interface Row { id: string; workspace_id: string; slot_id: string; workspace_candidate_id: string; position: 'main' | 'option' | 'backup'; shortlist_included: boolean; final_included: boolean; presentation_notes: string | null; internal_notes: string | null; slide_wording: Record<string, string>; sort_order: number; row_version: number; archived: boolean }
export interface Options { failPatchOnce?: boolean; /** Brief document uploads are allowed (upload purpose "specs"). */ briefUpload?: boolean; readOnly?: boolean; series?: boolean; /** Both cover logos selected. */ logos?: boolean; /** The central client has a saved logo (ready) to offer. */ clientLogo?: boolean; /** Delay before logo/frame picture bytes arrive. */ mediaDelayMs?: number; /** Logo uploads are allowed; the byte transfer takes this long (ms). */ uploadDelayMs?: number; /** m38: role id -> cast filters. */ castFilters?: Record<string, Record<string, unknown>>; /** The user's last lane. */ activeOutput?: string;
  /** Frame & picture: the first person has a pinned frame with a found face, a video with frames and an archive photo. 'fail' makes frame extraction fail; 'stale' stops the first extraction for input (INPUT_CHANGED), as a newer frame of the same video can. */ pictures?: boolean | 'fail' | 'stale';
  /** Slide management (copies): Kids gets a second slot (Kid 2) and a third role Mother is added, so the deck has four cast slides. */ slides?: boolean;
  /** Package J: the first person's video gets an auto-frames run that finishes on the third read and adds two Auto frames. */ autoFrames?: boolean;
  /** Package K: project person id -> saved availability status. */ availability?: Record<string, string>;
  /** c15 role sheet: role id -> fields laid over the synthetic role (headcount, category, requirements, clarifications…). */ roles?: Record<string, Record<string, unknown>>;
  /** c16: the signed-in person is outside the company (kind external, m47 guest capabilities) with this project role. The
   * Cast Library answers 403 LIBRARY_UNAVAILABLE, as central does, and a viewer's writes are refused. */ external?: 'viewer' | 'editor' }
type Filters = Record<string, unknown>;
/** The m38 matching rule for the two facts this model has (gender, age). A fact that is not given does not fit. */
function modelFit(person: { stated_gender: string | null; age_or_range: string | null }, filters: Filters) {
  const failed: string[] = []; const unknown: string[] = [];
  if (Array.isArray(filters.gender)) { const gender = person.stated_gender?.toLowerCase() ?? null; if (!gender) unknown.push('gender'); else if (!filters.gender.includes(gender)) failed.push('gender'); }
  const age = filters.age as { min: number | null; max: number | null } | undefined;
  if (age) { const value = person.age_or_range ? Number(person.age_or_range) : null; if (value === null) unknown.push('age'); else if (age.min !== null && value < age.min || age.max !== null && value > age.max) failed.push('age'); }
  return { fits: !failed.length && !unknown.length, failed, unknown };
}
export const R3 = id(30), S3 = id(31), S4 = id(32);
export const SERIES = id(60), VERSION = id(61), VS1 = id(62), VS2 = id(63);

export async function studio(page: Page, options: Options = {}) {
  let uploaded = false;
  const logos: { client: string | null; agency: string | null } = options.logos ? { client: id(70), agency: id(71) } : { client: null, agency: null };
  let placement: 'cover' | 'every_slide' = 'cover';
  let revision = 1; let workspaceRow = 1; let activeOutput = options.activeOutput ?? 'selection'; let next = 100; let failPatch = options.failPatchOnce ?? false;
  const roles = [
    { id: R1, workspace_id: W, name: 'Father', headcount: 1, category: null, requirements: { ...requirements(), age_range: '35-45', gender_requirement: 'Male' } as Record<string, unknown>, clarifications: [], sort_order: 0, row_version: 1, archived: false, cast_filters: (options.castFilters?.[R1] ?? {}) as Filters },
    { id: R2, workspace_id: W, name: 'Kids', headcount: 1, category: null, requirements: requirements() as Record<string, unknown>, clarifications: [], sort_order: 1, row_version: 1, archived: false, cast_filters: (options.castFilters?.[R2] ?? {}) as Filters }];
  const slots = [{ id: S1, role_id: R1, label: 'Father', sort_order: 0, row_version: 1, archived: false, hidden: false }, { id: S2, role_id: R2, label: 'Kid 1', sort_order: 0, row_version: 1, archived: false, hidden: false }];
  if (options.slides) {
    roles[1].headcount = 2;
    roles.push({ id: R3, workspace_id: W, name: 'Mother', headcount: 1, category: null, requirements: requirements() as Record<string, unknown>, clarifications: [], sort_order: 2, row_version: 1, archived: false, cast_filters: {} as Filters });
    slots.push({ id: S4, role_id: R2, label: 'Kid 2', sort_order: 1, row_version: 1, archived: false, hidden: false }, { id: S3, role_id: R3, label: 'Mother', sort_order: 0, row_version: 1, archived: false, hidden: false });
  }
  for (const role of roles) { const over = options.roles?.[role.id]; if (!over) continue;
    const { requirements: wording, ...rest } = over; Object.assign(role, rest);
    if (wording) role.requirements = { ...role.requirements, ...(wording as Record<string, unknown>) }; }
  // m41 copies: workspace-wide groups of slot slides (title null = automatic "Copy N").
  const copies: { id: string; title: string | null; subtitle: string | null; slot_ids: string[]; row_version: number; archived: boolean }[] = [];
  const activeSlot = (slotId: string) => slots.some(slot => slot.id === slotId && !slot.archived && !roles.find(role => role.id === slot.role_id)?.archived);
  const copyList = () => ({ workspace_id: W, workspace_row_version: workspaceRow, copies: copies.filter(copy => !copy.archived && copy.slot_ids.some(activeSlot)).map(copy => ({ id: copy.id, workspace_id: W, title: copy.title, subtitle: copy.subtitle,
    slot_ids: copy.slot_ids.filter(activeSlot), row_version: copy.row_version, created_at: stamp, updated_at: stamp })) });
  const takeSlots = (ids: string[], except?: string) => { for (const copy of copies) if (!copy.archived && copy.id !== except) { copy.slot_ids = copy.slot_ids.filter(slotId => !ids.includes(slotId)); if (!copy.slot_ids.length) copy.archived = true; } };
  const rows: Row[] = [
    { id: id(50), workspace_id: W, slot_id: S1, workspace_candidate_id: POOL[0], position: 'main', shortlist_included: true, final_included: true, presentation_notes: null, internal_notes: null, slide_wording: {}, sort_order: 0, row_version: 1, archived: false },
    { id: id(51), workspace_id: W, slot_id: S1, workspace_candidate_id: POOL[1], position: 'option', shortlist_included: false, final_included: false, presentation_notes: null, internal_notes: null, slide_wording: {}, sort_order: 1, row_version: 1, archived: false }];
  const writes: { method: string; path: string; body: Record<string, unknown>; key: string | null }[] = []; const errors: string[] = [];
  const availability = new Map<string, { workspace_candidate_id: string; status: string; note: string | null; available_from: string | null; available_until: string | null; changed_by_name: string; changed_at: string; row_version: number }>();
  if (options.availability) for (const [person, status] of Object.entries(options.availability)) availability.set(person, { workspace_candidate_id: person, status, note: null, available_from: null, available_until: null, changed_by_name: 'Synthetic Producer', changed_at: '2026-12-08T09:00:00.000Z', row_version: 1 });
  // Project pictures (m16): the first person has a pinned video frame when options.pictures is set.
  const PIC = { frame: id(80), frame2: id(81), media: id(85), video: id(86), photo: id(87), photoAsset: id(88), photoThumb: id(89), job: id(90) };
  const pool = POOL.map((poolId, n) => ({ id: poolId, workspace_id: W, candidate_id: CAND[n], selected_candidate_media_id: null, selected_frame_asset_ids: [] as string[], availability: null, fresh_material_required: false, media_confirmed: false, internal_notes: null,
    portrait_asset_id: options.pictures && n === 0 ? PIC.frame : null as string | null, portrait_source: options.pictures && n === 0 ? 'frame' : null as string | null, portrait_crop: null as Record<string, number> | null,
    media_selection_state: options.pictures && n === 0 ? 'pinned' : 'unset', row_version: 1 }));
  const frames = [{ asset_id: PIC.frame, source_asset_id: PIC.video, timestamp_ms: 2000, width: 1280, height: 720, quality_flags: [] }, { asset_id: PIC.frame2, source_asset_id: PIC.video, timestamp_ms: 5000, width: 1280, height: 720, quality_flags: [] }];
  const introduction = () => ({ id: PIC.media, candidate_id: CAND[0], source_asset_id: PIC.video, preview_asset_id: null, transcript_asset_id: null, original_transcript: null, languages: ['ar'], available_frames: frames, selected_frame_asset_ids: [], processing_issues: [], row_version: 1 });
  let jobPolls = 0; let extractAt: number | null = null; let extractRequests = 0; let autoReads = 0; const AUTO_JOB = id(91);
  page.on('pageerror', error => errors.push(error.message));
  /** c16: requests the central API would refuse for an external person (Library reads, a viewer's writes). */
  const refused: string[] = [];
  const live = () => rows.filter(row => !row.archived);
  const retirements = new Map<string, { event: string; slots: string[]; rows: string[]; role: boolean; headcount: number | null; undone: boolean }>();
  const bump = (slotId?: string) => { revision++; workspaceRow++; const slot = slots.find(item => item.id === slotId); if (slot) slot.row_version++; };
  let undoMain: { slot: string; before: Record<string, Row['position']> } | null = null;
  let projectName = 'Synthetic Summer Campaign'; let projectRow = 1; let coverNote: string | null = null; let seriesRow = 1;
  const reviewed = new Set([CAND[1], CAND[2]]); const candidateFacts = CAND.map((_, n) => facts(n)); const candidateRows = CAND.map(() => 1);
  const comments: Record<string, unknown>[] = [{ id: id(70), series_id: SERIES, version_id: VERSION, version_slide_id: VS1, guest_session_id: id(71), author_display_name: 'Rana', company: 'Synthetic Client', visibility: 'external', body: 'Love the energy.', parent_comment_id: null, resolved: false, row_version: 1, created_at: stamp, updated_at: stamp }];
  // Each lane's series: the Selection one exists when options.series is set (with ready v3); the others are created on use.
  const created: Record<string, { id: string; output: string; note: string | null; row: number }> = {};
  const laneSeries = (item: { id: string; output: string; note: string | null; row: number }) => ({ ...series(), id: item.id, output_type: item.output, title: item.output === 'final' ? 'Final Cast' : item.output === 'shortlist' ? 'Cast Selection' : 'Cast Shortlist', latest_ready_version_id: null, latest_ready_version_no: null, cover_note: item.note, row_version: item.row });
  const series = () => ({ id: SERIES, workspace_id: W, title: 'Cast Shortlist', output_type: 'selection', audience_preset_id: id(64), audience_snapshot: { id: id(64), key: 'client', label: 'Client', scope: 'external', archived: false, settings: {}, row_version: 1 },
    template_key: 'everyone-casting', template_version: '1.4.5', template_content_sha256: 'x', font_key: 'x', latest_ready_version_id: VERSION, latest_ready_version_no: 3, archived: false, cover_note: coverNote, row_version: seriesRow });
  await page.route('**/api/**', async route => {
    const request = route.request(); const url = new URL(request.url()); const path = url.pathname; const method = request.method();
    const ok = (data: unknown) => route.fulfill({ json: { request_id: 'synthetic-c11', data } });
    const list = (data: unknown[]) => route.fulfill({ json: { request_id: 'synthetic-c11', data, page: { next_cursor: null } } });
    const fail = (status: number, code: string) => route.fulfill({ status, json: { request_id: 'synthetic-c11', error: { code, message: 'Synthetic failure.', details: {}, retryable: status >= 500 } } });
    const body = () => (path.startsWith('/api/dev/uploads/') ? {} : request.postDataJSON() ?? {}) as Record<string, unknown>; // logo bytes are not JSON
    // The real API refuses page sizes above 100 (casting-http/review-http/candidates-http).
    const limit = url.searchParams.get('limit'); if (limit !== null && (!/^[1-9][0-9]*$/u.test(limit) || Number(limit) > 100)) return route.fulfill({ status: 400, json: { request_id: 'synthetic-c11', error: { code: 'VALIDATION_ERROR', message: 'Use bounded resource identifiers and supported cursor/limit parameters.', details: {}, retryable: false } } });
    if (method !== 'GET') writes.push({ method, path, body: body(), key: request.headers()['idempotency-key'] ?? null });
    if (options.external) {
      if (path === '/api/session') return ok({ mode: 'supabase', actor: { id: 'synthetic-c16-guest', name: 'guest@example.invalid', kind: 'external',
        capabilities: ['projects.read', 'workspaces.read', 'workspaces.write', 'cast.read', 'cast.upload', 'cast.write', 'presentations.generate', 'review_links.manage'], upload_purposes: [] }, actors: [] });
      if (method === 'GET' && path === `/api/v1/projects/${P}/access`) return ok({ project_id: P, status: 'active', project_name: projectName, role: options.external, expires_at: null, inviter: { id: id(95), name: 'Synthetic Producer' } });
      // The batch read (?ids=, m80) is not a Library call: row rules show an external only the people in their projects.
      if ((path === '/api/v1/candidates' && !(method === 'GET' && url.searchParams.has('ids'))) || path.startsWith('/api/v1/library')) { refused.push(`${method} ${path}`); return fail(403, 'LIBRARY_UNAVAILABLE'); }
      if (path === '/api/v1/settings') return fail(403, 'CAPABILITY_REQUIRED'); // team settings; the draft falls back quietly
      if (method === 'POST' && path === `/api/v1/projects/${P}/opened`) return ok({ recorded: true }); // c25 guest-audit visit note
      if (options.external === 'viewer' && method !== 'GET') { refused.push(`${method} ${path}`); return fail(404, 'RESOURCE_NOT_FOUND'); }
    }
    if (path === '/api/session') return ok({ mode: 'supabase', actor: { id: 'synthetic-c11-producer', name: 'Synthetic Producer', capabilities: options.readOnly ? ['projects.read', 'workspaces.read', 'cast.read'] : ['projects.read', 'workspaces.read', 'workspaces.write', 'cast.read', 'cast.write'], upload_purposes: [...options.uploadDelayMs !== undefined ? ['client_logo'] : [], ...options.briefUpload ? ['specs'] : []] }, ...options.briefUpload ? { storage_origin: 'http://127.0.0.1' } : {}, actors: [] });
    if (method === 'GET' && path === `/api/v1/projects/${P}`) return ok({ id: P, name: projectName, client_id: null, client_name: 'Synthetic Client', client_logo_asset_id: options.clientLogo ? id(72) : null, row_version: 1, client_row_version: 1, casting_workspace_id: W, can_edit: !options.readOnly && !options.external, presentation_type: 'casting' });
    const workspaceDto = () => ({ id: W, project_id: P, module: 'casting', title: 'Synthetic', active_output: activeOutput, row_version: workspaceRow, draft_revision: revision, has_unpublished_changes: true, logo_asset_id: logos.client, agency_logo_asset_id: logos.agency, logo_placement: placement, created_at: stamp, updated_at: stamp });
    if (method === 'GET' && path === `/api/v1/workspaces/${W}`) return ok(workspaceDto());
    if (method === 'PATCH' && path === `/api/v1/workspaces/${W}`) { const input = body(); if (input.row_version !== workspaceRow) return fail(409, 'STALE_RESOURCE_VERSION');
      if ('logo_asset_id' in input) logos.client = input.logo_asset_id as string | null; if ('agency_logo_asset_id' in input) logos.agency = input.agency_logo_asset_id as string | null;
      if (typeof input.logo_placement === 'string') placement = input.logo_placement as 'cover' | 'every_slide';
      // The last lane is a per-user preference: it does not change the workspace's revision.
      if (typeof input.active_output === 'string') { activeOutput = input.active_output as string; return ok(workspaceDto()); }
      bump(); return ok(workspaceDto()); }
    // Logo upload sessions (one reservation per test; the bytes PUT is slowed so the progress bar can be seen).
    const uploadId = id(80), uploadAsset = id(81);
    const uploadSession = () => ({ id: uploadId, asset_id: uploadAsset, protocol: 'signed_put', status: uploaded ? 'completed' : 'open', upload_url: uploaded ? null : `/api/dev/uploads/${uploadId}/bytes`,
      upload_headers: uploaded ? {} : { 'Content-Type': 'image/png', 'x-upsert': 'false' }, expires_at: '2099-10-28T00:00:00Z', maximum_bytes: 5 * 1024 * 1024 });
    if (path === '/api/v1/uploads' || path === `/api/v1/uploads/${uploadId}`) return ok(uploadSession());
    if (method === 'PUT' && path === `/api/dev/uploads/${uploadId}/bytes`) { await new Promise(done => setTimeout(done, options.uploadDelayMs ?? 0)); return route.fulfill({ status: 200, body: '' }); }
    if (method === 'POST' && path === `/api/v1/uploads/${uploadId}/complete`) { uploaded = true; return ok({ asset: { id: uploadAsset, status: 'ready', purpose: 'client_logo' }, processing_job_id: null, status: 'ready' }); }
    if (method === 'GET' && path === `/api/v1/workspaces/${W}/summary`) return fail(404, 'NOT_FOUND');
    if (method === 'GET' && path === `/api/v1/workspaces/${W}/scenes`) return list([]);
    // ---- m41 copies ----
    if (path === `/api/v1/workspaces/${W}/copies`) {
      if (method === 'GET') return ok(copyList());
      const input = body() as { row_version: number; slot_ids: string[]; title?: string | null; subtitle?: string | null };
      if (input.row_version !== workspaceRow) return fail(409, 'STALE_RESOURCE_VERSION');
      takeSlots(input.slot_ids); const copy = { id: id(next++), title: input.title ?? null, subtitle: input.subtitle ?? null, slot_ids: [...input.slot_ids], row_version: 1, archived: false };
      copies.push(copy); bump(); return route.fulfill({ status: 201, json: { request_id: 'synthetic-c11', data: { ...copyList(), copy_id: copy.id } } });
    }
    const copyMatch = /^\/api\/v1\/copies\/([^/]+)(\/slots|\/ungroup)?$/u.exec(path);
    if (copyMatch && method !== 'GET') {
      const copy = copies.find(item => item.id === copyMatch[1] && !item.archived); if (!copy) return fail(404, 'NOT_FOUND');
      const input = body() as { row_version: number; slot_ids?: string[]; title?: string | null; subtitle?: string | null };
      if (input.row_version !== workspaceRow) return fail(409, 'STALE_RESOURCE_VERSION');
      if (copyMatch[2] === '/ungroup') copy.archived = true;
      else if (copyMatch[2] === '/slots') { takeSlots(input.slot_ids ?? [], copy.id); copy.slot_ids = [...(input.slot_ids ?? [])]; if (!copy.slot_ids.length) copy.archived = true; }
      else { if ('title' in input) copy.title = input.title ?? null; if ('subtitle' in input) copy.subtitle = input.subtitle ?? null; }
      copy.row_version++; bump(); return ok(copyList());
    }
    // ---- m49 hidden slides ----
    if (path === `/api/v1/workspaces/${W}/slides/hidden`) {
      if (method !== 'POST') return fail(405, 'METHOD_NOT_ALLOWED');
      const input = body() as { row_version: number; slot_ids: string[]; hidden: boolean };
      if (input.row_version !== workspaceRow) return fail(409, 'STALE_RESOURCE_VERSION');
      if (typeof input.hidden !== 'boolean' || !input.slot_ids?.length || !input.slot_ids.every(activeSlot)) return fail(404, 'RESOURCE_NOT_FOUND');
      for (const slot of slots) if (input.slot_ids.includes(slot.id) && slot.hidden !== input.hidden) { slot.hidden = input.hidden; slot.row_version++; }
      revision++; workspaceRow++;
      return ok({ workspace_id: W, workspace_row_version: workspaceRow, hidden: input.hidden, slots: input.slot_ids.map(slotId => slots.find(slot => slot.id === slotId)) });
    }
    if (method === 'GET' && path === `/api/v1/workspaces/${W}/specs`) return ok({ id: id(80), workspace_id: W, source_asset_id: null, source_text: null, normalized_instructions: null, clarifications: [], row_version: 1, processing_job_id: null });
    if (method === 'GET' && path === `/api/v1/workspaces/${W}/roles`) return list(roles.filter(role => !role.archived).sort((a, b) => a.sort_order - b.sort_order));
    if (method === 'GET' && path.startsWith('/api/v1/roles/') && path.endsWith('/slots')) return list(slots.filter(slot => path.includes(slot.role_id) && !slot.archived).sort((a, b) => a.sort_order - b.sort_order));
    if (method === 'GET' && path === `/api/v1/workspaces/${W}/candidates`) return list(pool);
    if (method === 'PATCH' && path.startsWith('/api/v1/workspace-candidates/')) { const row = pool.find(item => path.endsWith(item.id))!; const input = body();
      if (input.row_version !== row.row_version) return fail(409, 'STALE_RESOURCE_VERSION');
      if ('portrait_asset_id' in input) { const changed = input.portrait_asset_id !== row.portrait_asset_id; row.portrait_asset_id = input.portrait_asset_id as string | null; row.portrait_source = (input.portrait_source as string | null) ?? null; if (changed) row.portrait_crop = null; }
      if ('portrait_crop' in input) row.portrait_crop = input.portrait_crop as Record<string, number> | null;
      if (typeof input.media_selection_state === 'string') row.media_selection_state = input.media_selection_state;
      row.row_version++; bump(); return ok(row); }
    if (method === 'GET' && path === `/api/v1/workspaces/${W}/assignments`) return list(live());
    if (method === 'GET' && path === '/api/v1/presentation-series') return list([...(options.series ? [series()] : []), ...Object.values(created).map(laneSeries)]);
    if (method === 'POST' && path === '/api/v1/presentation-series') { const output = String(body().output_type);
      if (output === 'selection' && options.series) return ok(series());
      created[output] ??= { id: id(next++), output, note: null, row: 1 }; return ok(laneSeries(created[output])); }
    if (method === 'GET' && path === '/api/v1/review-links') return list([]);
    const other = Object.values(created).find(item => path === `/api/v1/presentation-series/${item.id}`);
    if (other && method === 'GET') return ok(laneSeries(other));
    if (other && method === 'PATCH') { const input = body(); if (input.row_version !== other.row) return fail(409, 'STALE_RESOURCE_VERSION'); other.note = (input.cover_note as string | null) ?? null; other.row++; bump(); return ok(laneSeries(other)); }
    if (method === 'GET' && path === `/api/v1/presentation-series/${SERIES}`) return ok(series());
    if (method === 'GET' && path === `/api/v1/presentation-series/${SERIES}/versions`) return list([]);
    if (method === 'GET' && path === '/api/v1/settings') return ok({ template_version: '1.4.5', default_timezone: 'Africa/Cairo', row_version: 1 });
    if (method === 'POST' && path === `/api/v1/workspaces/${W}/portrait-framing`) { const subjects = pool.filter(row => row.portrait_asset_id).map(row => ({ asset_id: row.portrait_asset_id, status: 'found', width: 1280, height: 720, face: [430, 180, 140, 300], eyes: [[470, 290], [530, 290]] }));
      return ok({ enabled: true, detector_version: 'x', portraits: subjects.length, framed: subjects.length, no_face: 0, pending: 0, queued_jobs: 0, subjects }); }
    if (method === 'GET' && path === `/api/v1/candidates/${CAND[0]}/media` && options.pictures) return list([introduction()]);
    if (method === 'GET' && path.endsWith('/media')) return list([]);
    if (method === 'GET' && path === `/api/v1/candidates/${CAND[0]}/photos` && options.pictures) return list([{ id: PIC.photo, position: 1, cover: true, width: 800, height: 1000, asset_id: PIC.photoAsset, thumb_asset_id: PIC.photoThumb }]);
    if (method === 'GET' && path.endsWith('/photos')) return list([]);
    if (method === 'GET' && /^\/api\/v1\/candidate-photos\/[^/]+\/content$/u.test(path)) return route.fulfill({ status: 200, contentType: 'image/png', body: png });
    if (method === 'POST' && /^\/api\/v1\/media\/[^/]+\/playback$/u.test(path)) return ok({ asset_id: PIC.video, url: '/synthetic-c11/introduction.mp4', expires_at: '2026-12-31T00:00:00Z', mime_type: 'video/mp4', source_version_id: null });
    // ---- Package J: background auto frames ----
    if (method === 'POST' && /^\/api\/v1\/candidates\/[^/]+\/auto-frames$/u.test(path)) {
      const person = path.split('/')[4];
      if (!options.autoFrames || person !== CAND[0]) return ok({ candidate_id: person, items: [] });
      autoReads++; const done = autoReads > 2;
      if (done && !frames.some(frame => frame.timestamp_ms === 7000)) frames.push({ asset_id: id(450), source_asset_id: PIC.video, timestamp_ms: 7000, width: 1280, height: 720, quality_flags: [], auto: true } as typeof frames[number], { asset_id: id(451), source_asset_id: PIC.video, timestamp_ms: 9000, width: 1280, height: 720, quality_flags: [], auto: true } as typeof frames[number]);
      return ok({ candidate_id: person, items: [{ candidate_media_id: PIC.media, status: done ? 'succeeded' : 'running', created: autoReads === 1, job_id: AUTO_JOB, progress_completed: done ? 3 : 1, progress_total: 3 }] });
    }
    if (method === 'GET' && path === `/api/v1/jobs/${AUTO_JOB}`) {
      const done = autoReads > 2;
      return ok({ id: AUTO_JOB, workspace_id: null, kind: 'frame_extract', status: done ? 'succeeded' : 'running', stage: done ? 'apply_frames' : 'extract_frames', attempt: 1, progress_completed: done ? 3 : 1, progress_total: 3,
        batch_id: null, input_asset_id: PIC.video, resource_id: PIC.media, error: null, created_at: stamp, updated_at: stamp, row_version: autoReads + 1,
        ...(done ? { frame_extraction: { requested_count: 32, extracted_count: 2, unavailable_timestamps_ms: [], warnings: [], auto: true } } : {}) });
    }
    if (method === 'POST' && path === `/api/v1/candidate-media/${PIC.media}/frames/extract`) { const input = body(); extractAt = (input.timestamps_ms as number[])[0]; jobPolls = 0; extractRequests++; return route.fulfill({ status: 202, json: { request_id: 'synthetic-c11', data: { job_id: PIC.job, resource_id: PIC.media, poll_url: `/api/v1/jobs/${PIC.job}`, status: 'queued' } } }); }
    if (method === 'GET' && path === `/api/v1/jobs/${PIC.job}`) {
      jobPolls++; if (jobPolls < 2) return ok({ id: PIC.job, kind: 'frame_extract', status: 'running', frame_extraction: null });
      if (options.pictures === 'stale' && extractRequests === 1) return ok({ id: PIC.job, kind: 'frame_extract', status: 'waiting_for_input', error: { code: 'INPUT_CHANGED', message: 'The source or working draft changed.' }, frame_extraction: null });
      if (options.pictures === 'fail') return ok({ id: PIC.job, kind: 'frame_extract', status: 'failed', error: { code: 'WORKER_FAILED', message: 'Synthetic worker failure' }, frame_extraction: null });
      if (extractAt !== null && !frames.some(frame => frame.timestamp_ms === extractAt)) frames.push({ asset_id: id(400 + frames.length), source_asset_id: PIC.video, timestamp_ms: extractAt, width: 1280, height: 720, quality_flags: [] });
      return ok({ id: PIC.job, kind: 'frame_extract', status: 'succeeded', frame_extraction: { requested_count: 1, extracted_count: 1, unavailable_timestamps_ms: [], warnings: [] } }); }
    // ---- m38 role fits ----
    if (method === 'GET' && path === `/api/v1/workspaces/${W}/role-fits`) {
      const ids = (url.searchParams.get('candidate_ids') ?? '').split(',');
      return ok(ids.filter(item => CAND.includes(item)).map(candidate => ({ candidate_id: candidate, roles: roles.filter(role => !role.archived).map(role => ({ role_id: role.id,
        fit: Object.keys(role.cast_filters).length ? modelFit(candidateFacts[CAND.indexOf(candidate)], role.cast_filters) : { fits: true, failed: [], unknown: [] } })) })));
    }
    if (method === 'GET' && path === '/api/v1/cast-filter-options') return ok({ version: 'role-cast-filters.v1', values: { nationality: [{ value: 'egyptian', count: 3 }], lookalike: [], languages: [{ value: 'arabic', count: 3 }], accents: [] } });
    if (method === 'GET' && path === '/api/v1/candidates') {
      const role = roles.find(item => item.id === url.searchParams.get('role_id')); const all = url.searchParams.get('show_all') === 'true';
      const rows = CAND.map((candidate, n) => ({ n, candidate, fit: role && Object.keys(role.cast_filters).length ? modelFit(candidateFacts[n], role.cast_filters) : { fits: true, failed: [], unknown: [] } }));
      const shown = rows.filter(row => all || row.fit.fits);
      return route.fulfill({ json: { request_id: 'synthetic-c11', data: shown.map(row => ({ id: row.candidate, facts: candidateFacts[row.n], review_status: 'reviewed', reviewed_at: stamp, reviewed_by: null, search_match: null,
        possible_duplicate: false, merged_into_candidate_id: null, archived: false, row_version: candidateRows[row.n], created_at: stamp, updated_at: stamp, name_ar: null, talent_type: 'talent', tape_count: 0, portrait_photo: null,
        portrait_frame_asset_id: null, processing: false, membership: { workspace_candidate_id: POOL[row.n], state: 'in_project' }, ...(role ? { role_fit: row.fit } : {}) })),
        page: { next_cursor: null }, ...(role ? { role_filter: { hidden_count: all ? null : rows.length - shown.length, show_all: all } } : {}) } });
    }
    if (method === 'GET' && path.startsWith('/api/v1/candidates/')) { const n = CAND.indexOf(path.split('/').at(-1)!); if (n < 0) return fail(404, 'NOT_FOUND');
      return ok({ id: CAND[n], facts: candidateFacts[n], review_status: reviewed.has(CAND[n]) ? 'reviewed' : 'unreviewed', reviewed_at: stamp, reviewed_by: null, search_match: null, possible_duplicate: false, merged_into_candidate_id: null, archived: false, row_version: candidateRows[n], created_at: stamp, updated_at: stamp }); }
    if (method === 'GET' && /^\/api\/v1\/media\/[^/]+$/u.test(path)) return ok({ id: path.split('/').at(-1), status: 'ready', purpose: 'logo', mime_type: 'image/png' });
    if (method === 'GET' && /^\/api\/v1\/media\/[^/]+\/content$/u.test(path)) { if (options.mediaDelayMs) await new Promise(done => setTimeout(done, options.mediaDelayMs)); return route.fulfill({ status: 200, contentType: 'image/png', body: png }); }
    // ---- writes ----
    if (method === 'POST' && path === `/api/v1/workspaces/${W}/assignments`) {
      const input = body(); const slot = slots.find(item => item.id === input.slot_id)!;
      if (input.expected_slot_row_version !== slot.row_version) return fail(409, 'STALE_RESOURCE_VERSION');
      const role = roles.find(item => item.id === slot.role_id)!; const person = POOL.indexOf(String(input.workspace_candidate_id));
      if (Object.keys(role.cast_filters).length && person >= 0 && !modelFit(candidateFacts[person], role.cast_filters).fits && input.override_requirements !== true) return fail(409, 'ROLE_REQUIREMENTS_NOT_MET');
      // m69d: a person is on a slide once.
      const existing = live().find(row => row.slot_id === slot.id && row.workspace_candidate_id === input.workspace_candidate_id); if (existing) return fail(409, 'ALREADY_ON_SLIDE');
      const row: Row = { id: id(next++), workspace_id: W, slot_id: slot.id, workspace_candidate_id: String(input.workspace_candidate_id), position: 'option', shortlist_included: Boolean(input.shortlist_included), final_included: false, presentation_notes: null, internal_notes: null, slide_wording: {}, sort_order: live().filter(item => item.slot_id === slot.id).length, row_version: 1, archived: false };
      rows.push(row); bump(slot.id); return ok(row);
    }
    if (method === 'PATCH' && path.startsWith('/api/v1/assignments/')) {
      const row = rows.find(item => path.endsWith(item.id))!; const input = body();
      if (failPatch) { failPatch = false; return fail(503, 'DEPENDENCY_UNAVAILABLE'); }
      if (input.row_version !== row.row_version) return fail(409, 'STALE_RESOURCE_VERSION');
      // m69d (as eps_update_assignment): Final implies picked, unpicking leaves Final, Main/Backup only in Final; entering
      // Final keeps a remembered Main/Backup, else Main when the slot has none, else Backup.
      let final = typeof input.final_included === 'boolean' ? input.final_included : row.final_included; let picked = typeof input.shortlist_included === 'boolean' ? input.shortlist_included : row.shortlist_included;
      if (input.shortlist_included === false) final = false; if (final) picked = true;
      if (input.position && input.position !== row.position && !final) return fail(409, 'FINAL_REQUIRED');
      let place = (input.position as Row['position'] | undefined) ?? row.position;
      if (final && !row.final_included && !input.position && row.position === 'option') place = live().some(item => item.id !== row.id && item.slot_id === row.slot_id && item.final_included && item.position === 'main') ? 'backup' : 'main';
      row.position = place; row.shortlist_included = picked; row.final_included = final;
      if (input.slide_wording) row.slide_wording = Object.fromEntries(Object.entries(input.slide_wording as Record<string, string | null>).filter(([, value]) => value !== null)) as Record<string, string>;
      row.row_version++; bump(row.slot_id); return ok(row);
    }
    if (method === 'POST' && path.endsWith('/remove')) { const row = rows.find(item => path.includes(item.id))!; if (body().row_version !== row.row_version) return fail(409, 'STALE_RESOURCE_VERSION'); row.archived = true; bump(row.slot_id); return ok({ success: true, affected_ids: [row.id] }); }
    if (method === 'PUT' && /^\/api\/v1\/slots\/[^/]+\/main$/u.test(path)) {
      const slotId = path.split('/')[4]; const slot = slots.find(item => item.id === slotId)!; const input = body();
      if (input.expected_slot_row_version !== slot.row_version) return fail(409, 'STALE_RESOURCE_VERSION');
      const before = Object.fromEntries(live().filter(row => row.slot_id === slotId).map(row => [row.id, row.position]));
      // m69d: any number of Mains; a null Main turns every Main into a Backup; only people in Final.
      const chosen = live().find(row => row.id === input.assignment_id);
      if (chosen && !chosen.final_included) return fail(409, 'FINAL_REQUIRED');
      if (chosen) { chosen.position = 'main'; chosen.row_version++; } else for (const row of live().filter(item => item.slot_id === slotId && item.position === 'main')) { row.position = 'backup'; row.row_version++; }
      bump(slotId); undoMain = { slot: slotId, before };
      return ok({ slot, affected_assignments: live().filter(row => row.slot_id === slotId), undo: { undo_event_id: id(900), slot_id: slotId, expected_slot_row_version: slot.row_version } });
    }
    if (method === 'POST' && /\/main\/undo$/u.test(path) && undoMain) { for (const row of live()) if (undoMain.before[row.id]) { row.position = undoMain.before[row.id]; row.row_version++; } bump(undoMain.slot); undoMain = null; return ok({ success: true }); }
    if (method === 'PUT' && path === `/api/v1/workspaces/${W}/order`) {
      const input = body() as { row_version: number; assignment_ids_by_slot?: Record<string, string[]>; role_ids?: string[]; slot_ids_by_role?: Record<string, string[]> };
      if (input.row_version !== workspaceRow) return fail(409, 'STALE_RESOURCE_VERSION');
      for (const ids of Object.values(input.assignment_ids_by_slot ?? {})) ids.forEach((rowId, n) => { const row = rows.find(item => item.id === rowId); if (row) row.sort_order = n; });
      (input.role_ids ?? []).forEach((roleId, n) => { const role = roles.find(item => item.id === roleId); if (role) role.sort_order = n; });
      for (const ids of Object.values(input.slot_ids_by_role ?? {})) ids.forEach((slotId, n) => { const slot = slots.find(item => item.id === slotId); if (slot) slot.sort_order = n; });
      bump(); return ok({ id: W, row_version: workspaceRow });
    }
    if (method === 'PATCH' && path.startsWith('/api/v1/roles/')) {
      const role = roles.find(item => path.endsWith(item.id))!; const input = body();
      if (input.row_version !== role.row_version) return fail(409, 'STALE_RESOURCE_VERSION');
      if (typeof input.name === 'string') role.name = input.name;
      if (input.requirements) role.requirements = input.requirements as Record<string, unknown>;
      if (input.cast_filters) role.cast_filters = input.cast_filters as Filters;
      role.row_version++; bump(); return ok(role);
    }
    if (method === 'POST' && path === `/api/v1/workspaces/${W}/roles`) {
      const input = body(); const roleId = id(next++); const slotId = id(next++);
      roles.push({ id: roleId, workspace_id: W, name: String(input.name), headcount: Number(input.headcount ?? 1), category: null, requirements: requirements() as Record<string, unknown>, cast_filters: {} as Filters, clarifications: [], sort_order: roles.length, row_version: 1, archived: false });
      slots.push({ id: slotId, role_id: roleId, label: 'Slot 1', sort_order: 0, row_version: 1, archived: false, hidden: false }); bump(); return ok(roles.at(-1));
    }
    if (method === 'POST' && /^\/api\/v1\/roles\/[^/]+\/slots\/resize$/u.test(path)) { const role = roles.find(item => path.includes(item.id))!; const input = body() as { row_version: number; desired_count: number; retire_slot_ids?: string[] };
      if (input.row_version !== role.row_version) return fail(409, 'STALE_RESOURCE_VERSION');
      const retired = slots.filter(slot => input.retire_slot_ids?.includes(slot.id)); for (const slot of retired) slot.archived = true;
      const retiredRows = rows.filter(row => !row.archived && retired.some(slot => slot.id === row.slot_id)); for (const row of retiredRows) row.archived = true;
      retirements.set(role.id, { event: id(next++), slots: retired.map(slot => slot.id), rows: retiredRows.map(row => row.id), role: false, headcount: role.headcount, undone: false });
      // Growing adds numbered slots; the first stated count answers the brief's headcount question (as the server does).
      const active = slots.filter(slot => slot.role_id === role.id && !slot.archived);
      for (let n = active.length; n < input.desired_count; n++) slots.push({ id: id(next++), role_id: role.id, label: `${role.name} ${n + 1}`, sort_order: n, row_version: 1, archived: false, hidden: false });
      role.clarifications = (role.clarifications as { field_path: string; resolved: boolean }[]).map(item => item.field_path === 'headcount' ? { ...item, resolved: true } : item) as never;
      role.headcount = input.desired_count; role.row_version++; bump(); return ok(role); }
    if (method === 'POST' && /^\/api\/v1\/roles\/[^/]+\/archive$/u.test(path)) { const role = roles.find(item => path.includes(item.id))!; role.archived = true;
      const retired = slots.filter(slot => slot.role_id === role.id && !slot.archived); const retiredRows = rows.filter(row => !row.archived && retired.some(slot => slot.id === row.slot_id)); for (const row of retiredRows) row.archived = true;
      retirements.set(role.id, { event: id(next++), slots: retired.map(slot => slot.id), rows: retiredRows.map(row => row.id), role: true, headcount: role.headcount, undone: false });
      bump(); return ok(role); }
    // Work package E: the recorded removal of a role's slides (or the role) and its Undo, as the server keeps them.
    const retirementRead = path.match(/^\/api\/v1\/workspaces\/[^/]+\/retirements\/([^/]+)$/u);
    if (method === 'GET' && retirementRead) { const item = retirements.get(retirementRead[1]); if (!item) return fail(404, 'RESOURCE_NOT_FOUND');
      return ok({ workspace_id: W, resource_id: retirementRead[1], operation: item.role ? 'archive_role' : 'retire_slots', undo_event_id: item.event, expected_workspace_row_version: workspaceRow,
        assignment_ids: item.rows, slot_ids: item.slots, main_count: 0, shortlist_count: 0, can_undo: !item.undone, unavailable_reason: item.undone ? 'ALREADY_UNDONE' : null }); }
    const retirementUndo = path.match(/^\/api\/v1\/workspaces\/[^/]+\/retirements\/([^/]+)\/undo$/u);
    if (method === 'POST' && retirementUndo) { const entry = [...retirements.entries()].find(([, item]) => item.event === retirementUndo[1]); if (!entry || entry[1].undone) return fail(409, 'RETIREMENT_UNDO_INVALID');
      const [roleId, item] = entry; const role = roles.find(row => row.id === roleId)!; item.undone = true; role.archived = false; role.headcount = item.headcount ?? 1;
      for (const slot of slots) if (item.slots.includes(slot.id)) slot.archived = false; for (const row of rows) if (item.rows.includes(row.id)) row.archived = false;
      role.row_version++; bump(); return ok({ success: true, affected_ids: [...item.slots, ...item.rows], workspace_row_version: workspaceRow }); }
    if (method === 'PATCH' && path === `/api/v1/projects/${P}`) { const input = body(); if (typeof input.name === 'string') projectName = input.name; projectRow++; bump(); return ok({ id: P, name: projectName, client_id: null, client_name: 'Synthetic Client', client_logo_asset_id: null, row_version: projectRow, client_row_version: 1, casting_workspace_id: W, can_edit: true, presentation_type: 'casting' }); }
    if (method === 'PATCH' && path === `/api/v1/presentation-series/${SERIES}`) { const input = body(); if (input.row_version !== seriesRow) return fail(409, 'STALE_RESOURCE_VERSION'); coverNote = (input.cover_note as string | null) ?? null; seriesRow++; bump(); return ok(series()); }
    if (method === 'PATCH' && path.startsWith('/api/v1/candidates/')) { const n = CAND.indexOf(path.split('/').at(-1)!); const input = body(); if (input.row_version !== candidateRows[n]) return fail(409, 'STALE_RESOURCE_VERSION'); candidateFacts[n] = input.facts as ReturnType<typeof facts>; candidateRows[n]++; bump(); return ok({ id: CAND[n] }); }
    if (method === 'POST' && path.endsWith('/reviewed')) { const cid = path.split('/')[4]; reviewed.add(cid); candidateRows[CAND.indexOf(cid)]++; bump(); return ok({ id: cid, review_status: 'reviewed' }); }
    if (method === 'PATCH' && /^\/api\/v1\/slots\/[^/]+$/u.test(path)) { const slot = slots.find(item => path.endsWith(item.id))! as typeof slots[number] & { presentation_note?: string | null }; const input = body(); if (input.row_version !== slot.row_version) return fail(409, 'STALE_RESOURCE_VERSION'); slot.presentation_note = (input.presentation_note as string | null) ?? null; bump(slot.id); return ok(slot); }
    if (method === 'GET' && path === `/api/v1/versions/${VERSION}`) return ok({ id: VERSION, series_id: SERIES, version_no: 3, status: 'ready', template_version: '1.4.4', slides: [
      { id: VS1, version_id: VERSION, order: 1, kind: 'candidate', assignment_id: id(50), candidate_id: CAND[0], role_label: 'Father', role_category: null, slot_label: 'Father', position: 'main', fields: null, requirements: null, frame_asset_ids: [], video_asset_id: null, logo_asset_id: null },
      { id: VS2, version_id: VERSION, order: 2, kind: 'candidate', assignment_id: id(51), candidate_id: CAND[1], role_label: 'Father', role_category: null, slot_label: 'Father', position: 'option', fields: null, requirements: null, frame_asset_ids: [], video_asset_id: null, logo_asset_id: null }] });
    if (method === 'GET' && path === `/api/v1/versions/${VERSION}/feedback/summary`) return ok({ version_id: VERSION, per_slide: [{ version_slide_id: VS1, preferred: 2, maybe: 0, not_preferred: 0, comment_count: 1, unresolved_count: 1 }, { version_slide_id: VS2, preferred: 0, maybe: 0, not_preferred: 2, comment_count: 0, unresolved_count: 0 }], totals: { preferred: 2, maybe: 0, not_preferred: 2, comment_count: 1, unresolved_count: 1 } });
    if (method === 'GET' && path === `/api/v1/versions/${VERSION}/feedback`) return ok({ comments, preferences: [], version_id: VERSION, page: { next_cursor: null } });
    // Person feedback of the Selection lane (cycle 12): one row per person with feedback, comments per person.
    if (method === 'GET' && path === `/api/v1/presentation-series/${SERIES}/person-feedback`) {
      const assignment = new URL(request.url()).searchParams.get('assignment_id');
      const slideOf = (row: Record<string, unknown>) => row.version_slide_id === VS2 ? id(51) : id(50);
      const staff = comments.filter(row => !assignment || slideOf(row) === assignment).map(row => ({ id: row.id, assignment_id: slideOf(row), snapshot_id: VERSION, snapshot_kind: 'rendered', version_no: 3, from_earlier_snapshot: false,
        parent_comment_id: row.parent_comment_id ?? null, author_display_name: row.author_display_name, company: row.company ?? null, from_team: row.guest_session_id === null, own: row.guest_session_id === null,
        visibility: row.visibility, link_id: null, link_label: null, body: row.body, resolved: row.resolved, row_version: row.row_version, created_at: row.created_at, updated_at: row.updated_at }));
      const person = (assignmentId: string, likes: number, dislikes: number) => ({ assignment_id: assignmentId, likes, dislikes, old_maybe: 0, reactions: [], comment_count: comments.filter(row => slideOf(row) === assignmentId).length,
        unresolved_count: 0, my_pick: null, picks: [], availability: null });
      return ok({ series_id: SERIES, latest_snapshot_id: VERSION, comments: staff, people: [person(id(50), 2, 0), person(id(51), 0, 2)].filter(row => !assignment || row.assignment_id === assignment), page: { next_cursor: null } });
    }
    if (method === 'POST' && path === `/api/v1/presentation-series/${SERIES}/person-comments`) {
      const input = body(); const comment = { id: id(next++), series_id: SERIES, version_id: VERSION, version_slide_id: input.assignment_id === id(51) ? VS2 : VS1, guest_session_id: null, author_display_name: 'Synthetic Producer', company: null,
        visibility: input.visibility ?? 'internal', body: input.body, parent_comment_id: input.parent_comment_id ?? null, resolved: false, row_version: 1, created_at: stamp, updated_at: stamp };
      comments.push(comment); return ok({ ...comment, assignment_id: input.assignment_id, snapshot_id: VERSION, from_team: true, own: true, link_id: null });
    }
    if (method === 'POST' && path === `/api/v1/versions/${VERSION}/comments`) { const input = body(); const comment = { id: id(next++), series_id: SERIES, version_id: VERSION, version_slide_id: input.version_slide_id, guest_session_id: null, author_display_name: 'Synthetic Producer', company: null, visibility: input.visibility, body: input.body, parent_comment_id: input.parent_comment_id ?? null, resolved: false, row_version: 1, created_at: stamp, updated_at: stamp }; comments.push(comment); return ok(comment); }
    // Package K: project availability (per project person), as central SQL answers it.
    if (path === `/api/v1/workspaces/${W}/availability`) {
      if (method === 'GET') return ok({ workspace_id: W, items: [...availability.values()] });
      const input = body() as { workspace_candidate_ids: string[]; status: string | null; note?: string | null; available_from?: string | null; available_until?: string | null };
      if (options.readOnly) return fail(403, 'CAPABILITY_REQUIRED');
      if (!input.workspace_candidate_ids?.length || !input.workspace_candidate_ids.every(person => POOL.includes(person))) return fail(404, 'RESOURCE_NOT_FOUND');
      const people = input.workspace_candidate_ids.map(person => {
        if (input.status === null) { availability.delete(person); return { workspace_candidate_id: person, availability: null }; }
        const saved = availability.get(person);
        const item = { workspace_candidate_id: person, status: input.status, note: 'note' in input ? input.note ?? null : saved?.note ?? null,
          available_from: 'available_from' in input ? input.available_from ?? null : saved?.available_from ?? null,
          available_until: 'available_until' in input ? input.available_until ?? null : saved?.available_until ?? null,
          changed_by_name: 'Synthetic Producer', changed_at: '2026-12-08T09:30:00.000Z', row_version: (saved?.row_version ?? 0) + 1 };
        availability.set(person, item); return { workspace_candidate_id: person, availability: item }; });
      return ok({ workspace_id: W, status: input.status, people });
    }
    return fail(404, 'NOT_FOUND');
  });
  return { availability, writes, errors, refused, live, rows, bump, pool, frames, PIC, roles, slots, copies, comments, candidateFacts, reviewed, project: () => projectName, coverNote: () => coverNote, laneNote: (output: string) => created[output]?.note ?? null, activeOutput: () => activeOutput };
}

