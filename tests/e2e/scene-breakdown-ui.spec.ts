import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { chapter, openBrief } from './workspace-sheets';

// Synthetic HTTP/DOM checks of scenes in the workspace. The canonical transactions (shared casting across occurrences,
// archive/reorder never touching casting) are proven separately by tests/db/cycle7/a2-*.sql.
// The Casting step with its "Standard view | Scene breakdown" toggle was merged into Cast mode on the slides
// (68e5b21c, c11 "/organize redirects to /cast") and the steps were then removed (owner decision 2026-12-02, 4f0894e1).
// Scenes now show in two places: the Scenes chapter of Brief & sources (proposals to confirm or reject, scene
// requirements) and the scene divider pages on the slides. The tests of the removed breakdown view (view toggle,
// scene navigator, Main chosen from a scene, scene edit/reorder/remove, linking a role to a scene) were removed with it.
test.use({ actionTimeout: 10000 });
const project = '89000000-0000-4000-8000-000000000001';
const workspace = '89000000-0000-4000-8000-000000000002';
const path = '/projects/' + project + '/casting/' + workspace + '/shortlist';
const stamp = '2026-11-16T00:00:00Z';

async function studio(page: Page) {
  let version = 1; let revision = 0; let next = 100;
  const roles = [['father', 'Father'], ['father-other', 'Father'], ['mother', 'Mother']].map(([id, name], sort_order) => ({ id, name, workspace_id: workspace, headcount: 1,
    category: id === 'father-other' ? 'Flashback' : null, archived: false, row_version: 1, sort_order, clarifications: [],
    requirements: { age_range: null, gender_requirement: null, appearance_performance: null, languages: [], accents: [], skills: [], scene_references: [], shoot_dates: [], location: null, availability_requirements: null, other_instructions: null } }));
  const slots = [['slot-f', 'father', 'Father 1'], ['slot-o', 'father-other', 'Father 1'], ['slot-m', 'mother', 'Mother 1']]
    .map(([id, role_id, label]) => ({ id, role_id, label, archived: false, row_version: 1, sort_order: 0 }));
  const pool = [1, 2].map(n => ({ id: 'pool-' + n, workspace_id: workspace, candidate_id: 'person-' + n, availability: null, selected_frame_asset_ids: [], fresh_material_required: false }));
  const assignment = (id: string, slot_id: string, pool_id: string, sort_order: number) => ({ id, workspace_id: workspace, slot_id, workspace_candidate_id: pool_id, position: 'option',
    shortlist_included: false, presentation_notes: null, internal_notes: null, sort_order, row_version: 1, archived: false, slide_wording: {}, created_at: stamp, updated_at: stamp });
  const assignments = [assignment('a1', 'slot-f', 'pool-1', 0), assignment('a2', 'slot-f', 'pool-2', 1), assignment('b1', 'slot-o', 'pool-1', 0)];
  type Occurrence = { id: string; role_id: string; row_version: number; archived: boolean; status?: string; deck_placement?: 'auto' | 'repeat' | 'hidden' };
  type SceneRow = { id: string; scene_number: string | null; title: string; setting: string | null; sort_order: number; row_version: number; archived: boolean; occurrences: Occurrence[]; status?: string; quote?: string };
  const link = (id: string, role_id: string): Occurrence => ({ id, role_id, row_version: 1, archived: false });
  const scenes: SceneRow[] = [
    { id: 's1', scene_number: '1', title: 'Kitchen', setting: 'INT. KITCHEN - NIGHT', sort_order: 0, row_version: 1, archived: false, occurrences: [link('o1', 'father'), link('o2', 'mother')] },
    { id: 's2', scene_number: '2', title: 'Office', setting: null, sort_order: 1, row_version: 1, archived: false, occurrences: [link('o3', 'mother')] },
    { id: 's3', scene_number: '3', title: 'Garden', setting: 'EXT. GARDEN - DAY', sort_order: 2, row_version: 1, archived: false, occurrences: [link('o4', 'father')] },
    { id: 's5', scene_number: '5', title: 'Hospital', setting: null, sort_order: 3, row_version: 1, archived: false, occurrences: [link('o5', 'father')] }];
  const sceneDto = (scene: SceneRow) => ({ id: scene.id, workspace_id: workspace, scene_number: scene.scene_number, title: scene.title, sequence_label: null, setting: scene.setting,
    notes: null, requirements: { items: [] }, source_refs: scene.quote ? [{ asset_id: null, page: null, paragraph: 0, segment_index: null, start_ms: null, end_ms: null, quote: scene.quote }] : [],
    status: scene.status ?? 'confirmed', sort_order: scene.sort_order, row_version: scene.row_version, archived: scene.archived,
    occurrences: scene.occurrences.filter(o => !o.archived).map((o, sort_order) => ({ id: o.id, scene_id: scene.id, role_id: o.role_id, role_name: roles.find(r => r.id === o.role_id)!.name,
      slot_ids: [], display_title: null, setting_override: null, presentation_note: null, deck_placement: o.deck_placement ?? 'auto', status: o.status ?? 'confirmed', source_refs: [], sort_order, row_version: o.row_version, proposal_stale: false })) });
  const active = () => scenes.filter(s => !s.archived).sort((a, b) => a.sort_order - b.sort_order);
  const current = () => ({ id: workspace, project_id: project, module: 'casting', title: 'Synthetic scenes project', active_output: 'selection', row_version: version, draft_revision: revision,
    has_unpublished_changes: revision > 0, logo_asset_id: null, logo_placement: 'cover', created_at: stamp, updated_at: stamp });
  const calls: { path: string; method: string; body: Record<string, unknown> }[] = [];
  await page.route('**/api/**', async route => {
    const req = route.request(); const url = new URL(req.url()); const p = url.pathname; const method = req.method();
    const ok = (data: unknown, status = 200) => route.fulfill({ status, json: { request_id: 'synthetic-scenes', data } });
    const list = (data: unknown[]) => route.fulfill({ json: { request_id: 'synthetic-scenes', data, page: { next_cursor: null } } });
    const fail = (status: number, code: string) => route.fulfill({ status, json: { request_id: 'synthetic-scenes', error: { code, message: 'Synthetic refusal.', details: {}, retryable: false } } });
    if (p === '/api/session') return ok({ mode: 'supabase', actor: { id: 'test-producer', name: 'Synthetic Producer', capabilities: ['projects.read', 'workspaces.read', 'workspaces.write', 'cast.read'], upload_purposes: [] }, actors: [] });
    if (method === 'GET') {
      if (p === '/api/v1/projects/' + project) return ok({ id: project, name: 'Synthetic scenes project', client_name: null, client_id: null, client_logo_asset_id: null, row_version: 1, casting_workspace_id: workspace, can_edit: true });
      if (p === '/api/v1/workspaces/' + workspace) return ok(current());
      if (p.endsWith('/scenes')) return list(active().map(sceneDto));
      // The Brief & sources sheet reads the saved specs before its chapters (the Scenes chapter is one of them).
      if (p === '/api/v1/workspaces/' + workspace + '/specs') return ok({ id: 'spec-1', workspace_id: workspace, source_asset_id: null, source_text: null, normalized_instructions: null, clarifications: [], row_version: 1, processing_job_id: null });
      if (p.endsWith('/roles')) return list(roles);
      if (p.endsWith('/slots')) return list(slots.filter(s => p.includes('/' + s.role_id + '/')));
      if (p === '/api/v1/workspaces/' + workspace + '/candidates') return list(pool);
      if (p.endsWith('/assignments')) return list(assignments.filter(a => !a.archived));
      if (p.startsWith('/api/v1/candidates/')) { const id = p.split('/').at(-1)!; return ok({ id, facts: { name: 'Synthetic ' + id, casting_id: id, age_or_range: null, stated_gender: null, height_measurements: null, languages: [], accents: [],
        skills_experience: null, city: null, previous_projects_roles: null, classification: null }, review_status: 'unreviewed', archived: false }); }
      return fail(404, 'NOT_FOUND');
    }
    const body = req.postDataJSON() ?? {}; calls.push({ path: p, method, body });
    const changed = () => { version++; revision++; };
    if (p.startsWith('/api/v1/scenes/') && method === 'PATCH') {
      const scene = scenes.find(s => s.id === p.split('/').at(-1))!; expect(body.row_version).toBe(scene.row_version);
      Object.assign(scene, body, { row_version: scene.row_version + 1 }); changed(); return ok(sceneDto(scene));
    }
    if (p.endsWith('/scene-order') && method === 'PUT') {
      expect(body.row_version).toBe(version); expect(new Set(body.scene_ids as string[])).toEqual(new Set(active().map(s => s.id)));
      (body.scene_ids as string[]).forEach((id, index) => { const scene = scenes.find(s => s.id === id)!; if (scene.sort_order !== index) { scene.sort_order = index; scene.row_version++; } });
      changed(); return ok({ workspace_id: workspace, row_version: version, scene_ids: body.scene_ids });
    }
    if (p.endsWith('/archive') && p.startsWith('/api/v1/scenes/') && method === 'POST') {
      const scene = scenes.find(s => s.id === p.split('/').at(-2))!; expect(body.row_version).toBe(scene.row_version);
      scene.archived = true; scene.row_version++; scene.occurrences.forEach(o => { o.archived = true; }); changed();
      return ok({ success: true, affected_ids: [scene.id, ...scene.occurrences.map(o => o.id)] });
    }
    if (p.startsWith('/api/v1/slots/') && p.endsWith('/main') && method === 'PUT') {
      const slot = slots.find(s => s.id === p.split('/').at(-2))!; expect(body.expected_slot_row_version).toBe(slot.row_version);
      const before = assignments.find(a => a.slot_id === slot.id && a.position === 'main' && !a.archived);
      if (before) { before.position = 'backup'; before.row_version++; }
      const target = assignments.find(a => a.id === body.assignment_id)!; target.position = 'main'; target.row_version++; slot.row_version++; changed();
      return ok({ slot, affected_assignments: [target, ...(before ? [before] : [])], undo: null });
    }
    if (p.endsWith('/occurrences') && p.startsWith('/api/v1/scenes/') && method === 'POST') {
      const scene = scenes.find(s => s.id === p.split('/').at(-2))!; expect(Object.keys(body)).toEqual(['role_id']);
      expect(scene.occurrences.some(o => !o.archived && o.role_id === body.role_id)).toBe(false);
      scene.occurrences.push(link('o' + ++next, body.role_id as string)); changed(); return ok(sceneDto(scene), 201);
    }
    if (p.endsWith('/roles') && method === 'POST') {
      const role = { ...structuredClone(roles[0]), id: 'role-' + ++next, name: body.name as string, category: null, sort_order: roles.length }; roles.push(role);
      slots.push({ id: 'slot-' + next, role_id: role.id, label: role.name + ' 1', archived: false, row_version: 1, sort_order: 0 }); changed(); return ok(role, 201);
    }
    if (p.endsWith('/scene-proposals/confirm') && method === 'POST') {
      expect(body.row_version).toBe(version); const confirmed: string[] = [];
      for (const scene of scenes) if ((body.scene_ids as string[] ?? []).includes(scene.id) && scene.status === 'proposed') { scene.status = 'confirmed'; scene.row_version++; confirmed.push(scene.id); }
      const links = scenes.flatMap(scene => scene.occurrences).filter(o => (body.occurrence_ids as string[] ?? []).includes(o.id) && o.status === 'proposed');
      links.forEach(o => { o.status = 'confirmed'; o.row_version++; }); changed();
      return ok({ workspace_id: workspace, row_version: version, confirmed_scene_ids: confirmed, confirmed_occurrence_ids: links.map(o => o.id), skipped_occurrence_ids: [] });
    }
    if (p.startsWith('/api/v1/scene-occurrences/')) return fail(409, 'SYNTHETIC_NOT_MODELLED');
    return fail(404, 'NOT_FOUND');
  });
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  // Casting identity and choices (row versions move with ordinary reads/writes and are compared separately).
  const casting = () => JSON.stringify({ roles, slots: slots.map(row => [row.id, row.role_id, row.label, row.archived, row.sort_order]), pool,
    assignments: assignments.map(row => [row.id, row.slot_id, row.workspace_candidate_id, row.position, row.shortlist_included, row.archived, row.sort_order]) });
  return { calls, assignments, errors, casting, scenes };
}
const strip = (page: Page) => page.getByRole('navigation', { name: 'Slides' }).getByRole('button', { name: /^Slide \d+ of \d+: /u });
const deck = (page: Page) => strip(page).evaluateAll(nodes => nodes.map(node => (node.getAttribute('aria-label') ?? node.textContent ?? '').replace(/^Slide \d+ of \d+: /u, '')));

test('the slides print a divider for each confirmed scene with people; a proposal prints nothing until it is confirmed explicitly', async ({ page }) => {
  const model = await studio(page); const before = model.casting();
  // Father prints again in the Garden (repeat), so Scene 3 has its own divider; Office and Hospital print nobody new.
  model.scenes.find(s => s.id === 's3')!.occurrences[0].deck_placement = 'repeat';
  // The specs import proposed Scene 9 with Mother in it (printed again there once confirmed).
  model.scenes.push({ id: 's9', scene_number: '9', title: 'Rooftop', setting: null, sort_order: 4, row_version: 1, archived: false, status: 'proposed', quote: 'SCENE 9 - ROOFTOP',
    occurrences: [{ id: 'o9', role_id: 'mother', row_version: 1, archived: false, status: 'proposed', deck_placement: 'repeat' }] });
  await page.goto(path);
  const confirmed = ['Cover', 'Father 11 person', 'Kitchen | INT. KITCHEN - NIGHT. · Divider', 'Father 12 people', 'Mother 1, OpenNobody yet',
    'Garden | EXT. GARDEN - DAY. · Divider', 'Father 12 people', 'Thank you'];
  await expect(strip(page)).toHaveCount(confirmed.length);
  expect(await deck(page)).toEqual(confirmed);
  // Proposals are listed with their quoted source in the Scenes chapter; nothing is linked to casting until confirmed.
  const sheet = await openBrief(page); await chapter(sheet, 'Scenes');
  const proposals = sheet.getByRole('group', { name: 'Scene proposals from the specs' });
  await expect(proposals).toContainText('SCENE 9 - ROOFTOP');
  await expect(proposals).toContainText('identical names are never linked automatically');
  // Confirming the scene alone does not link Mother to it: the slides are unchanged.
  await proposals.getByRole('listitem').filter({ hasText: 'Scene 9' }).filter({ hasNotText: 'Role in scene' }).getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(proposals.getByRole('listitem')).toHaveCount(1);
  expect(await deck(page)).toEqual(confirmed);
  // Confirming the link (Mother in Scene 9) prints the scene's divider and Mother's page.
  await proposals.getByRole('listitem').filter({ hasText: 'Role in scene' }).getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(sheet.getByRole('group', { name: 'Scene proposals from the specs' })).toHaveCount(0);
  await expect(strip(page)).toHaveCount(confirmed.length + 2);
  expect(await deck(page)).toEqual([...confirmed.slice(0, -1), 'Rooftop. · Divider', 'Mother 1, OpenNobody yet', 'Thank you']);
  expect(model.calls.map(c => `${c.method} ${c.path}`)).toEqual(['POST /api/v1/workspaces/' + workspace + '/scene-proposals/confirm', 'POST /api/v1/workspaces/' + workspace + '/scene-proposals/confirm']);
  expect(model.calls[0].body).toMatchObject({ scene_ids: ['s9'], occurrence_ids: [] });
  expect(model.calls[1].body).toMatchObject({ occurrence_ids: ['o9'] });
  expect(model.casting()).toBe(before); expect(model.errors).toEqual([]);
});

test('the Scenes chapter passes axe and fits a phone without sideways scrolling', async ({ page }) => {
  const model = await studio(page);
  model.scenes.push({ id: 's9', scene_number: '9', title: 'Rooftop', setting: null, sort_order: 4, row_version: 1, archived: false, status: 'proposed', quote: 'SCENE 9 - ROOFTOP',
    occurrences: [{ id: 'o9', role_id: 'mother', row_version: 1, archived: false, status: 'proposed' }] });
  await page.goto(path);
  const sheet = await openBrief(page); await chapter(sheet, 'Scenes');
  await expect(sheet.getByRole('group', { name: 'Scene proposals from the specs' })).toBeVisible();
  // Measure once the sheet and the chapter have finished opening (a fading panel is not its final contrast).
  await sheet.evaluate(node => Promise.allSettled(node.getAnimations({ subtree: true }).map(animation => animation.finished)));
  const results = await new AxeBuilder({ page }).include('.specs-scenes').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(results.violations.map(item => `${item.id}: ${item.nodes.map(node => node.target.join(' ')).join(', ')}`)).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(sheet.getByRole('group', { name: 'Scene proposals from the specs' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(model.calls).toEqual([]); expect(model.errors).toEqual([]);
});
