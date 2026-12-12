// Cycle 15 (WP0): how many internal calls and sequential rounds each journey tool costs, and how many Claude-level
// calls the whole flow takes, on a synthetic 6-role × 5-person project. Deterministic: every internal operation is a
// stand-in that waits ROUND_MS, so wall-clock / ROUND_MS ≈ the number of sequential rounds.
//
//   node --import tsx tools/mcp-timing-harness.mts [--json] [--budget=15] [--path=before]
//
// --path=before replays the flow as it was before cycle 15 (one find_people per role, one set_picture per person).
//
// Exits 1 when the scripted fast path needs more Claude-level calls than --budget (default: report only).
import sharp from 'sharp';
import type { JourneyContext, OperationCall } from '../apps/web/lib/journey/context.ts';
import { projectStatus } from '../apps/web/lib/journey/projects.ts';
import { contactSheet, findPeople, findPeopleForRoles, viewPerson } from '../apps/web/lib/journey/people.ts';
import { castPeople } from '../apps/web/lib/journey/writes-casting.ts';
import { setPicture, setPictures } from '../apps/web/lib/journey/picture.ts';

const ROUND_MS = 10;
const ROLES = 6; const PEOPLE_PER_ROLE = 5;
const W = 'w-harness'; const P = 'p-harness';
const roleIds = Array.from({ length: ROLES }, (_, i) => `r${i + 1}`);
const candidates = roleIds.flatMap(role => Array.from({ length: PEOPLE_PER_ROLE }, (_, i) => `c-${role}-${i + 1}`));

/** The synthetic project as the operations would answer it. Casting writes change it, like the database would. */
function world() {
  const assignments: { id: string; slot_id: string; workspace_candidate_id: string; position: string; shortlist_included: boolean; final_included: boolean; row_version: number }[] = [];
  const pool = candidates.map((id, n) => ({ id: `wc-${id}`, candidate_id: id, row_version: 1, portrait_asset_id: null as string | null, portrait_source: null as string | null,
    media_selection_state: 'library', portrait_crop: null, created_at: new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString() }));
  const person = (id: string) => ({ id, facts: { name: `Person ${id}`, age_or_range: '30', stated_gender: 'Female', city: 'Cairo', languages: ['Arabic'] },
    review_status: 'reviewed', possible_duplicate: false, row_version: 1 });
  const handlers: Record<string, (input: Record<string, unknown>) => unknown> = {
    get_project: () => ({ id: P, name: 'Harness ad', client_name: 'Synthetic', casting_workspace_id: W, can_edit: true, presentation_type: 'casting' }),
    get_workspace: () => ({ id: W, project_id: P, row_version: 4 }),
    get_workspace_summary: () => ({ assignment_count: { shortlist: assignments.length, selection: 0, final: 0 } }),
    list_roles: () => roleIds.map((id, i) => ({ id, name: `Role ${i + 1}`, headcount: 1, archived: false, clarifications: [], row_version: 1, cast_filters: { gender: ['female'] }, requirements: null })),
    list_slots: input => [{ id: `s-${String(input.role_id)}`, role_id: input.role_id, label: '1', archived: false, row_version: 1 }],
    list_presentation_series: () => [], list_review_links: () => [], list_jobs: () => [],
    list_assignments: () => assignments,
    list_workspace_candidates: () => pool,
    search_candidates: () => candidates.slice(0, 12).map(id => ({ id, facts: person(id).facts, tape_count: 1, review_status: 'reviewed', age_kind: 'exact', age_span: [30, 30],
      portrait_photo: { asset_id: `ph-${id}`, thumb_asset_id: `th-${id}` }, role_fit: { fits: true, failed: [], unknown: [] } })),
    get_candidate: input => person(String(input.candidate_id)),
    get_candidate_profile: () => ({ fields: [] }),
    list_candidate_photos: input => [{ id: `photo-${String(input.candidate_id)}`, position: 1, cover: true, asset_id: `ph-${String(input.candidate_id)}`, thumb_asset_id: `th-${String(input.candidate_id)}` }],
    get_candidate_media: input => [{ id: `m-${String(input.candidate_id)}`, source_asset_id: 'src', available_frames: [{ asset_id: `f-${String(input.candidate_id)}`, timestamp_ms: 1500 }] }],
    request_auto_frames: () => ({ items: [] }),
    cast_slot_bulk: input => {
      const body = input.body as { slot_id: string; people: { candidate_id?: string; workspace_candidate_id?: string }[] };
      const rows = body.people.map((p, index) => {
        const wc = p.workspace_candidate_id ?? `wc-${String(p.candidate_id)}`;
        const row = { id: `a-${body.slot_id}-${wc}`, slot_id: body.slot_id, workspace_candidate_id: wc, position: 'option', shortlist_included: false, final_included: false, row_version: 1 };
        if (!assignments.some(a => a.id === row.id)) assignments.push(row);
        return { index, row };
      });
      return { slot: { id: body.slot_id, role_id: 'r', label: '1', sort_order: 0, row_version: 2, archived: false }, changed: true,
        people: rows.map(({ index, row }) => ({ index, candidate_id: 'c', workspace_candidate_id: row.workspace_candidate_id, assignment_id: row.id, outcome: 'created', added_to_presentation: false })),
        removed_assignment_ids: [], demoted_assignment_ids: [], assignments: rows.map(({ row }) => ({ ...row, workspace_id: W, presentation_notes: null, internal_notes: null, slide_wording: {}, sort_order: 0, archived: false })) };
    },
    // Cycle 15: every slot in one call; each group is one cast_slot_bulk (own transaction in the database).
    cast_slots_bulk: input => {
      const body = input.body as { groups: { body: Record<string, unknown>; idempotency_key: string }[] };
      return { workspace_id: input.workspace_id, groups: body.groups.map((group, index) => ({ index, status: 'ok',
        result: handlers.cast_slot_bulk({ workspace_id: input.workspace_id, idempotency_key: group.idempotency_key, body: group.body }) })) };
    },
    update_workspace_candidate: input => { const row = pool.find(item => item.id === input.workspace_candidate_id); if (row) row.row_version++; return { row_version: row?.row_version ?? 1 }; },
  };
  return handlers;
}

interface Meter { calls: number; byName: Map<string, number>; unknown: Set<string> }
async function context(handlers: ReturnType<typeof world>, meter: Meter): Promise<JourneyContext> {
  const tile = await sharp({ create: { width: 300, height: 400, channels: 3, background: '#557799' } }).jpeg().toBuffer();
  const call: OperationCall = async (name, input = {}) => {
    meter.calls++; meter.byName.set(name, (meter.byName.get(name) ?? 0) + 1);
    await new Promise(resolve => setTimeout(resolve, ROUND_MS));
    const handler = handlers[name];
    if (!handler) { meter.unknown.add(name); throw Object.assign(new Error(`not in the harness: ${name}`), { code: 'CAPABILITY_REQUIRED', status: 403 }); }
    return { data: handler(input), page: { next_cursor: null } } as never;
  };
  return { call, images: { photo: async () => { await new Promise(r => setTimeout(r, ROUND_MS)); return tile; }, media: async () => { await new Promise(r => setTimeout(r, ROUND_MS)); return tile; } } };
}

interface Row { tool: string; claude_calls: number; internal_calls: number; rounds: number; ms: number }
async function measure(label: string, claudeCalls: number, handlers: ReturnType<typeof world>, run: (ctx: JourneyContext) => Promise<unknown>, rows: Row[], unknown: Set<string>) {
  const meter: Meter = { calls: 0, byName: new Map(), unknown };
  const ctx = await context(handlers, meter);
  const started = performance.now(); await run(ctx); const ms = performance.now() - started;
  rows.push({ tool: label, claude_calls: claudeCalls, internal_calls: meter.calls, rounds: Math.round(ms / ROUND_MS), ms: Math.round(ms) });
}

const args = new Set(process.argv.slice(2));
const budget = [...args].find(arg => arg.startsWith('--budget='))?.split('=')[1];
const rows: Row[] = []; const unknown = new Set<string>();
const handlers = world();
let n = 0; const key = () => `harness-key-${String(++n).padStart(8, '0')}`;

const fast = !args.has('--path=before');
// Before cycle 15, Claude read project_status for the role and slot ids after the brief; wait_for_job now returns them.
if (!fast) await measure('project_status', 1, handlers, ctx => projectStatus(ctx, { project_id: P }), rows, unknown);
if (fast) await measure(`find_people role_ids (${ROLES} roles, one call)`, 1, handlers, ctx => findPeopleForRoles(ctx, { workspace_id: W, role_ids: roleIds }), rows, unknown);
else await measure(`find_people ×${ROLES} (one per role)`, ROLES, handlers, async ctx => { for (const role of roleIds) await findPeople(ctx, { workspace_id: W, role_id: role }); }, rows, unknown);
await measure('contact_sheet (16 people)', 1, handlers, ctx => contactSheet(ctx, { workspace_id: W, candidate_ids: candidates.slice(0, 16) }), rows, unknown);
await measure('view_person', 1, handlers, ctx => viewPerson(ctx, { candidate_id: candidates[0], workspace_id: W }), rows, unknown);
await measure(`cast_people (${candidates.length} moves)`, 1, handlers, ctx => castPeople(ctx, W, { moves: candidates.map((id, i) => ({ candidate_id: id, role_id: roleIds[Math.floor(i / PEOPLE_PER_ROLE)] })) }, key()), rows, unknown);
if (fast) await measure(`set_picture pictures (${candidates.length} people, one call)`, 1, handlers, ctx => setPictures(ctx, W, { pictures: candidates.map(id => ({ candidate_id: id, use: 'library' })) }, key()), rows, unknown);
else await measure(`set_picture ×${candidates.length} (one per person)`, candidates.length, handlers, async ctx => {
  for (const id of candidates) await setPicture(ctx, W, { candidate_id: id, photo_id: `photo-${id}` }, key());
}, rows, unknown);

const total = rows.reduce((sum, row) => ({ claude: sum.claude + row.claude_calls, internal: sum.internal + row.internal_calls, rounds: sum.rounds + row.rounds }), { claude: 0, internal: 0, rounds: 0 });
// The rest of the scripted flow, not measured here (jobs and files): find_project, start_presentation, wait_for_job ×2, export, share_with_client.
const fixed = 6;
const report = { round_ms: ROUND_MS, path: fast ? 'fast' : 'before', scenario: `${ROLES} roles × ${PEOPLE_PER_ROLE} people`, rows, total_claude_calls: total.claude + fixed, measured_internal_calls: total.internal,
  measured_rounds: total.rounds, unmeasured_fixed_calls: fixed, unknown_operations: [...unknown] };
if (args.has('--json')) console.log(JSON.stringify(report, null, 2));
else {
  console.log(`MCP timing harness — ${report.scenario}, each internal call ${ROUND_MS} ms\n`);
  console.log('| Tool | Claude calls | Internal calls | Sequential rounds |\n|---|---|---|---|');
  for (const row of rows) console.log(`| ${row.tool} | ${row.claude_calls} | ${row.internal_calls} | ${row.rounds} |`);
  console.log(`\nClaude-level calls for the whole flow: ${report.total_claude_calls} (measured ${total.claude} + ${fixed} fixed: find_project, start_presentation, wait_for_job ×2, export, share_with_client)`);
  if (unknown.size) console.log(`Operations the harness does not answer (treated as refused): ${[...unknown].join(', ')}`);
}
if (budget && report.total_claude_calls > Number(budget)) { console.error(`Over budget: ${report.total_claude_calls} > ${budget}`); process.exit(1); }
