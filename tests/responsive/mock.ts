import type { Page, Route } from '@playwright/test';
import { CAND, P, W, studio, type Options } from '../e2e/slide-editor-model';

/* Synthetic data for the responsive suite (package H). Every record is invented. The editor model from the e2e suite
   (`studio`) answers the workspace endpoints; this layer adds the global pages (Home, Projects, Library, Profile,
   Processing, Presentations) and falls through to the editor model for everything else. `arabic` swaps names and
   titles for Arabic ones (the right-to-left runs) and `long` uses long names to stress wrapping. */

export interface MockOptions extends Options { arabic?: boolean; onboarding?: 'done' | 'fresh' | 'welcomed' }
const id = (n: number) => `99400000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const stamp = '2026-12-01T09:00:00.000Z';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const english = {
  projects: ['Synthetic Summer Campaign', 'Synthetic Autumn Film With A Deliberately Long Project Name For Wrapping', 'Synthetic Ramadan Spot', 'Synthetic Brand Refresh', 'Synthetic Winter Tale', 'Synthetic Spring Launch'],
  clients: ['Synthetic Client', 'Synthetic Beverage Company International', 'Synthetic Telecom', 'Synthetic Bank'],
  people: ['Synthetic Actor One', 'Synthetic Actor Two With A Long Family Name', 'Synthetic Actor Three', 'Synthetic Actor Four', 'Synthetic Actor Five', 'Synthetic Actor Six', 'Synthetic Actor Seven', 'Synthetic Actor Eight'],
  city: 'Cairo', producer: 'Alex Producer',
};
const arabic = {
  projects: ['حملة الصيف التجريبية', 'فيلم الخريف التجريبي باسم طويل جداً لاختبار التفاف النص', 'إعلان رمضان التجريبي', 'تحديث العلامة التجريبي', 'حكاية الشتاء', 'إطلاق الربيع'],
  clients: ['عميل تجريبي', 'شركة المشروبات التجريبية الدولية', 'اتصالات تجريبية', 'بنك تجريبي'],
  people: ['محمد أحمد التجريبي', 'يوسف عبد الرحمن السيد التجريبي الطويل', 'أحمد محمود', 'سارة علي', 'نور حسن', 'مريم خالد', 'عمر فاروق', 'ليلى إبراهيم'],
  city: 'القاهرة', producer: 'أليكس المنتج',
};

export async function mockStudio(page: Page, options: MockOptions = {}) {
  const t = options.arabic ? arabic : english;
  const base = await studio(page, options);
  const projects = t.projects.map((name, n) => ({ id: n === 0 ? P : id(n + 1), name, client_id: `synthetic-client-${n % 4}`, client_name: t.clients[n % 4], client_logo_asset_id: null,
    row_version: 1, client_row_version: 1, casting_workspace_id: n === 0 ? W : n % 2 ? id(20 + n) : null, presentation_type: 'casting', can_edit: true, created_at: stamp, updated_at: stamp }));
  const candidate = (n: number) => ({ id: n < CAND.length ? CAND[n] : id(100 + n), facts: { name: t.people[n], casting_id: `EPS-${200 + n}`, age_or_range: String(22 + n * 3), stated_gender: n % 2 ? 'Female' : 'Male',
    height_measurements: `${165 + n} cm`, languages: ['Arabic', 'English'], accents: [], skills_experience: null, city: t.city, previous_projects_roles: null, classification: null },
    review_status: n % 3 ? 'reviewed' : 'unreviewed', reviewed_at: null, reviewed_by: null, search_match: null, possible_duplicate: false, merged_into_candidate_id: null, archived: false, row_version: 1, created_at: stamp, updated_at: stamp });
  const candidates = t.people.map((_, n) => candidate(n));
  const onboarding = options.onboarding ?? 'done';
  const progress = { is_new: onboarding === 'fresh', welcome_completed_at: onboarding === 'fresh' ? null : stamp, checklist_dismissed_at: onboarding === 'done' ? stamp : null,
    tours: onboarding === 'done' ? { workspace: stamp, cast: stamp, presentation: stamp, share: stamp, library: stamp } : {}, dismissed_tips: [], row_version: 1, updated_at: stamp };
  const href = `/projects/${P}/casting/${W}/selection`;
  const home = { generated_at: stamp, available: { projects: true, workspaces: true, jobs: true, sharing: true },
    pulse: { projects: projects.length, open_slots: 4, unreviewed_candidates: 3, ready_versions: 2, active_links: 1, jobs_running: 1 },
    attention: [
      { kind: 'job_failed', tone: 'danger', count: 1, title: '1 processing job failed this week', project_name: null, href: '/processing?status=failed' },
      { kind: 'roles_unclear', tone: 'warning', count: 2, title: '2 roles need clarification', project_name: t.projects[0], href },
      { kind: 'feedback_unresolved', tone: 'info', count: 3, title: '3 guest comments are unresolved', project_name: t.projects[1], href: '/presentations' }],
    workspaces: projects.slice(0, 3).map((project, n) => ({ id: n === 0 ? W : id(20 + n), project_id: project.id, project_name: project.name, client_name: project.client_name, logo_asset_id: null, active_output: 'selection',
      updated_at: stamp, has_unpublished_changes: n === 0, href, lanes: { shortlist: 8 - n, selection: 5 - n, final: 2 }, open_slots: 4 - n, roles_needing_clarification: n, unreviewed_candidates: 3, cast_count: 8, latest_ready: [] })),
    jobs: [{ id: id(501), kind: 'candidate_scan', status: 'running', stage: 'transcribe', progress_completed: 2, progress_total: 5, updated_at: stamp, href: `/processing?job=${id(501)}` }],
    links: [{ id: id(201), series_id: id(301), label: 'Client review', expires_at: '2026-12-20T00:00:00.000Z', expires_in_days: 13, latest_ready_version_id: id(401), href: '/presentations',
      feedback: { preferred: 3, maybe: 1, not_preferred: 1, comment_count: 4, unresolved_count: 3 } }] };
  const job = (n: number, status: string) => ({ id: id(600 + n), workspace_id: W, kind: n % 2 ? 'candidate_scan' : 'specs_extract', status, stage: n % 2 ? 'transcribe' : 'extract_specs', attempt: 1,
    progress_completed: n, progress_total: 5, batch_id: null, input_asset_id: null, resource_id: null,
    error: status === 'failed' ? { code: 'DEPENDENCY_UNAVAILABLE', message: 'Synthetic failure.', details: {}, retryable: true } : null, row_version: 1, created_at: stamp, updated_at: stamp });
  const profile = { display_name: t.producer, full_name: t.producer, job_title: 'Producer', department: 'Casting', phone: null, location: t.city, bio: null, email: 'alex@example.test', provider: 'google',
    last_sign_in_at: stamp, google_picture_url: null, has_photo: false, photo_updated_at: null, is_prefilled: false, row_version: 1, updated_at: stamp };

  await page.route('**/api/**', async (route: Route) => {
    const request = route.request(); const url = new URL(request.url()); const path = url.pathname; const method = request.method();
    const ok = (data: unknown) => route.fulfill({ json: { request_id: 'synthetic-responsive', data } });
    const list = (data: unknown[]) => route.fulfill({ json: { request_id: 'synthetic-responsive', data, page: { next_cursor: null } } });
    if (method !== 'GET') return route.fallback();
    // Producers can create projects (New project drawer) on top of the editor model's actor.
    if (path === '/api/session') return ok({ mode: 'supabase', actor: { id: 'synthetic-c11-producer', name: 'Synthetic Producer', capabilities: ['projects.read', 'projects.write', 'workspaces.read', 'workspaces.write', 'cast.read', 'cast.write'], upload_purposes: [] }, actors: [] });
    // Cast profile page: the person, no media yet and no duplicate matches.
    const person = /^\/api\/v1\/candidates\/([^/]+)(\/(media|duplicates))?$/u.exec(path);
    if (person) { const found = candidates.find(row => row.id === decodeURIComponent(person[1])); if (found) return person[3] ? list([]) : ok(found); }
    if (path === '/api/v1/home') return ok(home);
    if (path === '/api/v1/me/onboarding') return ok(progress);
    if (path === '/api/v1/me/profile') return ok(profile);
    if (path === '/api/v1/me/profile/photo') return route.fulfill({ body: png, contentType: 'image/png' });
    if (path === '/api/v1/projects') return list(projects);
    if (path === '/api/v1/clients') return list(t.clients.map((name, n) => ({ id: `synthetic-client-${n}`, name, logo_asset_id: null, row_version: 1 })));
    if (path === '/api/v1/presentation-types') return ok([{ key: 'casting', label: 'Casting', status: 'available' }]);
    if (path === '/api/v1/audience-presets') return ok([]);
    if (path === '/api/v1/jobs') return list([job(1, 'failed'), job(2, 'running'), job(3, 'succeeded'), job(4, 'queued')]);
    if (path === '/api/v1/candidates' && !url.searchParams.has('ids')) return list(candidates);
    if (/^\/api\/v1\/workspaces\/[^/]+$/u.test(path) && !path.endsWith(W)) {
      const n = Number(path.slice(-2)); const project = projects[n - 20] ?? projects[1];
      return ok({ id: path.split('/').pop(), project_id: project.id, title: project.name, module: 'casting', active_output: 'selection', logo_asset_id: null, logo_placement: 'cover', row_version: 1, draft_revision: 1, has_unpublished_changes: false, created_at: stamp, updated_at: stamp });
    }
    return route.fallback();
  });
  return { ...base, names: t, candidates };
}
