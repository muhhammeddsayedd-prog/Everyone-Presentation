import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import type { Spec } from '@eps/domain';

// Package B, controlled HTTP only: the breakdown uploads, then "Process this breakdown?" asks before reading;
// "Not now" leaves a Not processed chip; Process sends the same saved original once and the bell follows the job.
const projectId = '92800000-0000-4000-8000-000000000301';
const workspaceId = '93800000-0000-4000-8000-000000000301';
const specId = '94800000-0000-4000-8000-000000000301';
const uploadId = '95800000-0000-4000-8000-000000000301';
const assetId = '96800000-0000-4000-8000-000000000301';
const jobId = '97800000-0000-4000-8000-000000000301';
const storage = 'https://synthetic.supabase.co';
const specsPath = `/api/v1/workspaces/${workspaceId}/specs`;
const brief = { name: 'Synthetic breakdown.txt', mimeType: 'text/plain', buffer: Buffer.from('ROLE 1: Mother, 35-45\nROLE 2: Son, 8-10\n') };

async function mock(page: Page, roles: { row_version: number }[] = [], cast = 0) {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  let spec: Spec = { id: specId, workspace_id: workspaceId, source_asset_id: null, source_text: null, normalized_instructions: null, clarifications: [], row_version: 3, processing_job_id: null };
  let reservation: Record<string, unknown> | null = null; let jobStatus = 'queued';
  const transfers: number[] = []; const submits: unknown[] = [];
  const session = () => ({ id: uploadId, asset_id: assetId, protocol: 'signed_put', status: 'open', maximum_bytes: 20 * 1024 * 1024, expires_at: '2030-01-01T00:00:00Z',
    upload_headers: { 'Content-Type': reservation!.mime_type, 'x-upsert': 'false' },
    upload_url: `${storage}/storage/v1/object/upload/sign/eps-specs-assets/assets/${assetId}/original.txt?token=synthetic-capability` });
  await page.route(`${storage}/**`, route => {
    const headers = { 'Access-Control-Allow-Origin': new URL(page.url()).origin, 'Access-Control-Allow-Methods': 'PUT, OPTIONS', 'Access-Control-Allow-Headers': 'content-type,x-upsert' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    transfers.push(route.request().postDataBuffer()!.length); return route.fulfill({ status: 200, body: '', headers });
  });
  await page.route('**/api/**', async route => {
    const request = route.request(); const url = new URL(request.url()); const path = url.pathname; const method = request.method();
    const ok = (data: unknown, status = 200, extra: Record<string, unknown> = {}) => route.fulfill({ status, json: { request_id: 'controlled-breakdown', data, ...extra } });
    if (path === '/api/session') return ok({ mode: 'supabase', storage_origin: storage, actor: { id: 'synthetic-breakdown-producer', name: 'Synthetic Producer',
      capabilities: ['projects.read', 'workspaces.read', 'workspaces.write'], upload_purposes: ['specs'] }, actors: [] });
    if (path === `/api/v1/projects/${projectId}`) return ok({ id: projectId, name: 'Synthetic coffee campaign', client_id: null, client_name: null, client_logo_asset_id: null,
      row_version: 1, client_row_version: null, casting_workspace_id: workspaceId, can_edit: true });
    if (path === `/api/v1/workspaces/${workspaceId}/roles`) return ok(roles.map((role, index) => ({ id: `r${index}`, workspace_id: workspaceId, name: `Role ${index}`, headcount: 1,
      category: null, requirements: {}, clarifications: [], sort_order: index, archived: false, ...role })), 200, { page: { next_cursor: null } });
    if (path === `/api/v1/workspaces/${workspaceId}/summary`) return ok({ assignment_count: { shortlist: cast, selection: 0, final: 0 } });
    if (path === specsPath && method === 'GET') return ok(spec);
    if (path === '/api/v1/uploads' && method === 'POST') { reservation = request.postDataJSON(); return ok(session(), 201); }
    if (path === `/api/v1/uploads/${uploadId}/complete` && method === 'POST') return ok({ status: 'ready', processing_job_id: null, asset: { id: assetId, purpose: 'specs',
      filename: reservation!.filename, mime_type: reservation!.mime_type, size_bytes: reservation!.size_bytes, sha256: reservation!.sha256, status: 'ready', width: null, height: null,
      duration_ms: null, source_asset_id: null, source_timestamp_ms: null, created_at: '2026-12-07T00:00:00Z' } });
    if (path === specsPath && method === 'POST') {
      submits.push(request.postDataJSON());
      spec = { ...spec, row_version: spec.row_version + 1, source_asset_id: assetId, processing_job_id: jobId };
      return ok({ job_id: jobId, resource_id: specId, poll_url: `/api/v1/jobs/${jobId}`, status: 'queued' }, 202);
    }
    if (path === `/api/v1/jobs/${jobId}`) return ok({ id: jobId, workspace_id: workspaceId, resource_id: specId, kind: 'specs_extract', status: jobStatus,
      stage: jobStatus === 'succeeded' ? 'apply_specs' : jobStatus === 'running' ? 'extract_specs' : 'prepare_document', attempt: 1, progress_completed: 0, progress_total: 0,
      batch_id: null, input_asset_id: assetId, error: null, row_version: 2, created_at: '2026-12-07T00:00:00Z', updated_at: '2026-12-07T00:00:00Z' });
    return route.fulfill({ status: 404, json: { request_id: 'controlled-breakdown', error: { code: 'NOT_FOUND', message: 'Synthetic route unavailable.' } } });
  });
  return { errors, transfers, submits, setJob: (status: string) => { jobStatus = status; } };
}

const drop = (page: Page) => page.locator('.bu input[type="file"]').setInputFiles(brief);

test('upload asks before reading; Not now leaves a Not processed chip; Process reads once and the bell follows it', async ({ page }) => {
  const model = await mock(page);
  await page.goto(`/projects/${projectId}/start?step=breakdown`);
  await drop(page);
  const question = page.getByRole('dialog', { name: 'Process this breakdown?' });
  await expect(question).toBeVisible();
  await expect(question.getByText('Synthetic breakdown.txt', { exact: true })).toBeVisible();
  await expect(question.locator('.bd-preview-text')).toContainText('ROLE 1: Mother');
  await expect(question.getByText(/^The file is read into roles/u)).toBeVisible();
  const audit = await new AxeBuilder({ page }).include('.modal').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(audit.violations).toEqual([]);
  expect(model.submits).toEqual([]);

  await question.getByRole('button', { name: 'Not now', exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(page.getByText('Not processed', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Notifications, 1 new', exact: true })).toBeVisible();
  expect(model.submits).toEqual([]);

  await page.locator('.bd-pending').getByRole('button', { name: 'Process' }).click();
  await question.getByRole('button', { name: 'Process' }).click();
  await expect(question).toHaveCount(0);
  await expect(page.getByRole('progressbar', { name: 'Reading the breakdown' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Notifications, 1 running', exact: true })).toBeVisible();
  expect(model.submits).toEqual([{ source_asset_id: assetId, row_version: 3 }]);
  expect(model.transfers).toHaveLength(1);

  model.setJob('running');
  await expect(page.locator('.bu-read-label')).toHaveText('Finding roles', { timeout: 10_000 });
  model.setJob('succeeded');
  await expect(page).toHaveURL(/step=roles/u, { timeout: 15_000 });
  await page.getByRole('button', { name: /^Notifications, 1 new/u }).click();
  await expect(page.getByRole('dialog', { name: 'Notifications' }).getByText('Breakdown read: 0 roles')).toBeVisible();
  expect(model.submits).toHaveLength(1); expect(model.transfers).toHaveLength(1);
  expect(model.errors).toEqual([]);
});

test('with people cast, Add keeps them by default and Replace says who is taken off before sending replace_all (m69b)', async ({ page }) => {
  const model = await mock(page, [{ row_version: 1 }, { row_version: 3 }], 2);
  await page.goto(`/projects/${projectId}/start?step=breakdown`);
  await drop(page);
  const question = page.getByRole('dialog', { name: 'Process this breakdown?' });
  const choices = question.getByRole('group', { name: 'This project already has 2 roles and 2 people cast.' });
  await expect(choices.getByRole('radio', { name: /Add as new roles/u })).toBeChecked();
  await expect(question.getByRole('button', { name: 'Add the roles' })).toBeEnabled();
  await choices.getByRole('radio', { name: /Replace the roles/u }).check();
  await expect(choices.getByText(/^Takes 2 people off their roles, then replaces the 2 roles/u)).toBeVisible();
  const replace = question.getByRole('button', { name: 'Replace roles and cast' });
  await expect(replace).toHaveClass(/button-danger/u);
  const audit = await new AxeBuilder({ page }).include('.modal').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(audit.violations).toEqual([]);
  await replace.click();
  await expect.poll(() => model.submits.length).toBe(1);
  expect(model.submits).toEqual([{ source_asset_id: assetId, row_version: 3, apply_mode: 'replace_all' }]);
  expect(model.errors).toEqual([]);
});

test('earlier roles with no one cast: Add as new roles sends add; an empty project sends no apply_mode', async ({ page }) => {
  const model = await mock(page, [{ row_version: 1 }, { row_version: 1 }]);
  await page.goto(`/projects/${projectId}/start?step=breakdown`);
  await drop(page);
  const question = page.getByRole('dialog', { name: 'Process this breakdown?' });
  await expect(question.getByRole('group', { name: 'This project already has 2 roles.' })).toBeVisible();
  await question.getByRole('button', { name: 'Add the roles' }).click();
  await expect.poll(() => model.submits.length).toBe(1);
  expect(model.submits).toEqual([{ source_asset_id: assetId, row_version: 3, apply_mode: 'add' }]);
  expect(model.errors).toEqual([]);
});
