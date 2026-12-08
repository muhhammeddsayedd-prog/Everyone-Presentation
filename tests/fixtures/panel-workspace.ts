import type { Page } from '@playwright/test';
import { presentationFixture } from './presentation';
import { reviewFromRenderSnapshot } from '../../packages/domain/src/presentation';

// Synthetic casting workspace for the panel-width browser checks: every step has content. Every record is invented.
const id = (n: number) => `99300000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const P = id(1), W = id(2);
const R1 = id(3), R2 = id(4), S1 = id(5), S2 = id(6), S3 = id(60), PL1 = id(7), PL2 = id(8), C1 = id(9), C2 = id(10), M1 = id(11), F1 = id(12), F2 = id(13), V1 = id(14), A1 = id(15), A2 = id(16), SER = id(17);
const stamp = '2026-11-05T00:00:00Z';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const requirements = (age: string | null) => ({ age_range: age, gender_requirement: 'Male', appearance_performance: 'Warm, natural, confident on camera with a calm delivery', languages: ['Arabic', 'English'], accents: ['Egyptian'], skills: ['Swimming', 'Driving'], scene_references: ['Scene 2 kitchen'], shoot_dates: ['12–14 Dec'], location: 'Cairo', availability_requirements: 'Full days', other_instructions: 'Clean shaven preferred' });
const facts = (name: string, casting: string) => ({ name, casting_id: casting, age_or_range: '41', stated_gender: 'Male', height_measurements: '182 cm; weight 77 kg', languages: ['Arabic', 'English'], accents: ['Egyptian'], skills_experience: 'Commercials, theatre and short films over ten years', city: 'Cairo', previous_projects_roles: 'Bank campaign 2025 (father)', classification: null });
const names = ['Ahmed Essam El-Sharqawi', 'Name not provided', 'Ahmed Mahmoud Al-Agayzi', 'Mohamed Atef', 'Ahmed Sherif Matah', 'Youssef Abdelrahman Mostafa Elkholy', 'Omar Khaled', 'Karim Adel', 'Mostafa Hany', 'Ziad Tarek', 'Hassan Ali', 'Seif Eldin Ahmed'];
const library = names.map((name, n) => ({ id: n === 0 ? C1 : n === 1 ? C2 : id(100 + n), review_status: n % 3 ? 'unreviewed' : 'reviewed', archived: false, possible_duplicate: n % 2 === 0, merged_into_candidate_id: null, row_version: 1,
  search_match: null, tape_count: 1, portrait_photo: null, portrait_frame_asset_id: F1, created_at: stamp, updated_at: stamp,
  facts: { ...facts(name === 'Name not provided' ? null as unknown as string : name, `EPS-${n + 1}`), age_or_range: String(13 + n), height_measurements: n % 2 ? null : 'Height: 173 (unit not stated); weight: 77 (unit not stated)' } }));

/** `emptySpecs`: a new workspace with no brief, general instructions, roles or scenes. */
export async function workspace(page: Page, { emptySpecs = false }: { emptySpecs?: boolean } = {}) {
  const errors: string[] = []; const missing = new Set<string>();
  page.on('pageerror', error => errors.push(error.message));
  const assignments = [
    { id: A1, workspace_id: W, slot_id: S1, workspace_candidate_id: PL1, position: 'main', shortlist_included: true, presentation_notes: 'Saved note', internal_notes: null, slide_wording: {}, sort_order: 0, row_version: 1, archived: false },
    { id: A2, workspace_id: W, slot_id: S1, workspace_candidate_id: PL2, position: 'option', shortlist_included: false, presentation_notes: null, internal_notes: null, slide_wording: {}, sort_order: 1, row_version: 1, archived: false }];
  const series = { id: SER, workspace_id: W, title: 'Client selection with a fairly long title', output_type: 'selection', audience_preset_id: id(30), audience_snapshot: { id: id(30), key: 'client', label: 'Client', scope: 'external', archived: false, settings: {}, row_version: 1 },
    template_key: 'everyone-casting', template_version: '1.4.2', template_content_sha256: 'x', font_key: 'x', latest_ready_version_id: null, latest_ready_version_no: null, archived: false, row_version: 1 };
  const current = () => ({ id: W, project_id: P, module: 'casting', title: 'Test', active_output: 'selection', row_version: 4, draft_revision: 3, has_unpublished_changes: true, logo_asset_id: null, logo_placement: 'cover', created_at: stamp, updated_at: stamp });
  await page.route('**/api/**', async route => {
    const request = route.request(); const url = new URL(request.url()); const path = url.pathname; const method = request.method();
    const ok = (data: unknown) => route.fulfill({ json: { request_id: 'synthetic-audit', data } });
    const list = (data: unknown[]) => route.fulfill({ json: { request_id: 'synthetic-audit', data, page: { next_cursor: null } } });
    const fail = (status: number) => route.fulfill({ status, json: { request_id: 'synthetic-audit', error: { code: status === 404 ? 'NOT_FOUND' : 'DEPENDENCY_UNAVAILABLE', message: 'Synthetic failure.', details: {}, retryable: status >= 500 } } });
    if (path === '/api/session') return ok({ mode: 'supabase', actor: { id: 'synthetic-producer', name: 'Synthetic Producer', capabilities: ['projects.read', 'projects.write', 'workspaces.read', 'workspaces.write', 'cast.read', 'cast.write', 'presentations.read', 'presentations.write', 'review.read', 'review.write', 'uploads.write', 'jobs.read', 'review_links.manage'], upload_purposes: [] }, actors: [] });
    if (method === 'GET' && path === `/api/v1/projects/${P}`) return ok({ id: P, name: 'Test', client_id: null, client_name: null, client_logo_asset_id: null, row_version: 1, client_row_version: 1, casting_workspace_id: W, can_edit: true, presentation_type: 'casting', shoot_dates: null, agency_name: null });
    if (method === 'GET' && path === `/api/v1/workspaces/${W}`) return ok(current());
    if (method === 'GET' && path === `/api/v1/workspaces/${W}/summary`) return fail(404);
    if (emptySpecs && method === 'GET' && path === `/api/v1/workspaces/${W}/roles`) return list([]);
    if (method === 'GET' && path === `/api/v1/workspaces/${W}/roles`) return list([
      { id: R1, workspace_id: W, name: 'Father', headcount: 1, category: 'Lead', requirements: requirements('38-45'), clarifications: [], sort_order: 0, row_version: 1, archived: false },
      { id: R2, workspace_id: W, name: 'Kids', headcount: 2, category: 'Supporting', requirements: requirements('8-11'), clarifications: [], sort_order: 1, row_version: 1, archived: false }]);
    if (method === 'GET' && path === `/api/v1/roles/${R1}/slots`) return list([{ id: S1, role_id: R1, label: 'Father', sort_order: 0, row_version: 1, archived: false }]);
    if (method === 'GET' && path === `/api/v1/roles/${R2}/slots`) return list([{ id: S2, role_id: R2, label: 'Kid 1', sort_order: 0, row_version: 1, archived: false }, { id: S3, role_id: R2, label: 'Kid 2', sort_order: 1, row_version: 1, archived: false }]);
    if (method === 'GET' && path === `/api/v1/workspaces/${W}/candidates`) return list([
      { id: PL1, workspace_id: W, candidate_id: C1, selected_candidate_media_id: M1, selected_frame_asset_ids: [F1, F2], availability: 'Available 12–14 Dec', fresh_material_required: false, media_confirmed: true, internal_notes: null, row_version: 1 },
      { id: PL2, workspace_id: W, candidate_id: C2, selected_candidate_media_id: null, selected_frame_asset_ids: [], availability: null, fresh_material_required: false, media_confirmed: false, internal_notes: null, row_version: 1 }]);
    if (method === 'GET' && path === `/api/v1/workspaces/${W}/assignments`) return list(assignments);
    if (emptySpecs && method === 'GET' && path === `/api/v1/workspaces/${W}/specs`) return ok({ id: id(70), workspace_id: W, source_asset_id: null, source_text: null, normalized_instructions: null, clarifications: [], row_version: 1, processing_job_id: null });
    if (method === 'GET' && path === `/api/v1/workspaces/${W}/specs`) return ok({ id: id(70), workspace_id: W, source_asset_id: null, source_text: 'Synthetic brief: a family breakfast commercial in Cairo. Father 38–45, two kids 8–11. Shoot 12–14 December. Clean shaven preferred, natural delivery.', normalized_instructions: 'All talent must be available for three full shoot days. Wardrobe fitting the day before.', clarifications: [{ question: 'Is the mother role still needed?', resolved: false }], row_version: 1, processing_job_id: null });
    if (method === 'GET' && path === '/api/v1/presentation-series') return list([series]);
    if (method === 'GET' && path === '/api/v1/settings') return ok({ template_version: '1.4.2', default_timezone: 'Africa/Cairo', row_version: 1 });
    if (method === 'GET' && path === '/api/v1/candidates') return list(library);
    if (method === 'GET' && path === `/api/v1/candidates/${C1}/media`) return list([{ id: M1, candidate_id: C1, source_asset_id: V1, preview_asset_id: null, transcript_asset_id: null, original_transcript: null, languages: ['ar'],
      available_frames: [F1, F2].map((asset_id, n) => ({ asset_id, source_asset_id: V1, timestamp_ms: 1000 * (n + 1), width: 1080, height: 1350, quality_flags: [] })), selected_frame_asset_ids: [F1, F2], processing_issues: [], row_version: 1 }]);
    if (method === 'GET' && path.startsWith('/api/v1/candidates/') && path.endsWith('/media')) return list([]);
    if (method === 'GET' && /^\/api\/v1\/candidates\/[^/]+$/u.test(path)) {
      const cid = path.split('/').at(-1)!; const row = library.find(item => item.id === cid) ?? library[0];
      return ok({ ...row, reviewed_at: stamp, reviewed_by: null });
    }
    if (method === 'GET' && /^\/api\/v1\/media\/[^/]+\/content$/u.test(path)) return route.fulfill({ status: 200, contentType: 'image/png', body: png });
    if (method === 'GET' && path === `/api/v1/presentation-series/${SER}`) return ok(series);
    if (emptySpecs && method === 'GET' && path === `/api/v1/workspaces/${W}/scenes`) return list([]);
    if (method === 'GET' && path === `/api/v1/workspaces/${W}/scenes`) return list([{ id: id(80), workspace_id: W, scene_number: '1', title: 'Breakfast kitchen', sequence_label: null, setting: 'Interior, morning', notes: null, requirements: { items: ['Father pours tea'] }, source_refs: [], status: 'confirmed', sort_order: 0, row_version: 1, archived: false, occurrences: [{ id: id(81), scene_id: id(80), role_id: R1, role_name: 'Father', slot_ids: [], display_title: null, setting_override: null, presentation_note: null, deck_placement: 'role', status: 'confirmed', source_refs: [], row_version: 1 }] }]);
    if (method === 'GET' && path === `/api/v1/workspaces/${W}/review`) { const snap = { ...presentationFixture({ frames: 0 }), workspace_id: W, series_id: SER, input_draft_revision: 3, input_workspace_row_version: 4 }; const base = reviewFromRenderSnapshot(snap as never);
      return ok({ ...base, can_generate: false, issues: [{ code: 'LAYOUT_OVERFLOW', severity: 'blocking', entity_id: base.slides[0]?.assignment_id ?? A1, field: 'name', message: 'Text exceeds the selected slide layout.', repair_action: null }, { code: 'MISSING_FRAME', severity: 'warning', entity_id: A1, field: null, message: 'Ahmed Essam El-Sharqawi has fewer frames than the template shows. The slide will show the frames that exist.', repair_action: 'Choose frames in Candidates.' }],
        fit: { status: 'measured', input_fingerprint: snap.input_fingerprint, measured_at: stamp, overflows: [{ slide_index: 1, field: 'name', axis: 'horizontal', overflow_px: 14.2 }], error_code: null } }); }
    if (method === 'GET' && path === '/api/v1/review-links') return list(['Client review link for the agency producer team', 'Director'].map((label, n) => ({ id: id(90 + n), label, series_id: SER, expires_at: '2026-12-29T12:00:00Z', download_enabled: n === 0, revoked_at: null, latest_ready_version_id: null, row_version: 1, created_at: stamp })));
    // Project members (m47) answer an object, not a list: without a members service the panel stays out of the way.
    if (method === 'GET' && path === `/api/v1/projects/${P}/members`) return fail(404);
    if (method === 'GET') missing.add(path);
    return method === 'GET' && /s$/u.test(path) ? list([]) : fail(404);
  });
  return { errors, missing };
}
