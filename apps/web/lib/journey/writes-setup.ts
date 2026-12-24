import { createHash } from 'node:crypto';
import { invalid, listAll, mapLimit, parseLane, personName, studioUrl, type JourneyContext, type NextAction } from './context';
import { failedWith, object, requireKey, stepKey } from './writes-common';
import { castSlotOnce } from './cast-bulk';

interface Project { id: string; name: string; casting_workspace_id: string | null;
  /** c25: present when the project was created with an owner or people. */
  people?: { email: string; delivery: 'added' | 'link'; invitation_id: string | null; invite_url: string | null; email_sent?: boolean }[] }
const DAY = 86_400_000; const HOUR = 3_600_000;

/** c25 (Kylon agents): start_presentation's owner_email and members (at most 20 of {email, role, access_expires_at? or
 * access_days?}) as the create_project body takes them. A member's access_days becomes an end counted from the start of
 * this hour (so a retry sends the same body); without either, the server gives a guest 30 days (team never ends). */
export function projectPeopleBody(input: Record<string, unknown>, now = Date.now()): { owner_email?: string; members?: Record<string, unknown>[] } {
  const out: { owner_email?: string; members?: Record<string, unknown>[] } = {};
  if (input.owner_email !== undefined) {
    if (typeof input.owner_email !== 'string' || !input.owner_email.trim()) invalid('owner_email is the email address of the person who owns the project.');
    out.owner_email = input.owner_email.trim().toLowerCase();
  }
  if (input.members !== undefined) {
    if (!Array.isArray(input.members) || input.members.length > 20) invalid('members is a list of up to 20 people: {email, role}.');
    out.members = input.members.map((item, index) => {
      const row = object(item, `members[${index}]`);
      const unknown = Object.keys(row).filter(key => !['email', 'role', 'access_expires_at', 'access_days'].includes(key));
      if (unknown.length) invalid(`members[${index}] has unknown key(s) ${unknown.map(key => JSON.stringify(key.slice(0, 40))).join(', ')}. Use email, role and optionally access_days or access_expires_at.`);
      if (typeof row.email !== 'string' || !row.email.trim()) invalid(`members[${index}].email is required.`);
      if (!['viewer', 'editor', 'manager'].includes(row.role as string)) invalid(`members[${index}].role is viewer, editor or manager.`);
      if (row.access_days !== undefined && row.access_expires_at !== undefined) invalid(`members[${index}]: give access_days or access_expires_at, not both.`);
      const days = row.access_days;
      if (days !== undefined && (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > 1825)) invalid(`members[${index}].access_days is 1 to 1825.`);
      const end = typeof days === 'number' ? new Date(Math.floor(now / HOUR) * HOUR + days * DAY).toISOString() : row.access_expires_at;
      return { email: row.email.trim().toLowerCase(), role: row.role, ...(end !== undefined ? { access_expires_at: end } : {}) };
    });
  }
  return out;
}
interface Workspace { id: string; project_id: string; row_version: number; active_output?: string }
interface Specs { id: string; row_version: number; processing_job_id: string | null }
interface Clarification { field_path: string; reason: string; source: unknown; resolved: boolean }
interface Role { id: string; name: string; headcount: number | null; row_version: number; archived: boolean; clarifications: Clarification[]; requirements?: Record<string, unknown> | null }
interface Slot { id: string; label: string; archived: boolean }
interface Assignment { id: string; slot_id: string; workspace_candidate_id: string; position: string; shortlist_included: boolean; final_included: boolean }
interface PoolRow { id: string; candidate_id: string }

const EMPTY_REQUIREMENTS = { age_range: null, gender_requirement: null, appearance_performance: null, languages: [], accents: [], skills: [],
  scene_references: [], shoot_dates: [], location: null, availability_requirements: null, other_instructions: null };

const TEXT_KEYS = ['age_range', 'gender_requirement', 'appearance_performance', 'location', 'availability_requirements', 'other_instructions'];
const LIST_KEYS = ['languages', 'accents', 'skills', 'scene_references', 'shoot_dates'];

/** A caller's partial requirements, checked and normalised to the shape create_role/update_role accept: only the 11 keys,
 * text or null for text keys, a list of strings for list keys (a single string becomes a one-item list, null an empty list). */
export function roleRequirements(value: unknown, path: string, base: Record<string, unknown> = EMPTY_REQUIREMENTS): Record<string, unknown> {
  const given = value === undefined || value === null ? {} : object(value, path);
  const unknown = Object.keys(given).filter(key => !TEXT_KEYS.includes(key) && !LIST_KEYS.includes(key));
  if (unknown.length) invalid(`${path} has unknown key(s) ${unknown.map(key => JSON.stringify(key.slice(0, 40))).join(', ')}. Use only: ${[...TEXT_KEYS, ...LIST_KEYS].join(', ')}.`);
  const result: Record<string, unknown> = {};
  for (const key of TEXT_KEYS) {
    const entry = key in given ? given[key] : base[key] ?? null;
    if (entry !== null && typeof entry !== 'string') invalid(`${path}.${key} must be text or null.`);
    result[key] = typeof entry === 'string' && entry.trim() ? entry.trim() : null;
  }
  for (const key of LIST_KEYS) {
    const entry = key in given ? given[key] : base[key] ?? [];
    const list = entry === null ? [] : typeof entry === 'string' ? [entry] : entry;
    if (!Array.isArray(list) || list.some(item => typeof item !== 'string')) invalid(`${path}.${key} must be a list of text (or one text).`);
    result[key] = (list as string[]).map(item => item.trim()).filter(Boolean);
  }
  return result;
}

/** Start (or continue) a presentation: the project, its workspace and, with brief text, the reading of the brief. */
export async function startPresentation(ctx: JourneyContext, input: Record<string, unknown>, idempotencyKey?: string) {
  const key = requireKey(idempotencyKey);
  // The lane the editor opens on: pool (everyone, the Selection lane, the default), picked (the Shortlist) or final.
  const lane = input.lane === undefined ? 'shortlist' : parseLane(input.lane);
  const briefText = typeof input.brief_text === 'string' ? input.brief_text.trim() : undefined;
  if (briefText !== undefined && (briefText.length < 1 || Buffer.byteLength(briefText) > 60_000)) invalid('brief_text must be 1 character to 60 KB. Paste the breakdown text, not the file.');
  const people = projectPeopleBody(input);
  if (typeof input.project_id === 'string' && (people.owner_email !== undefined || people.members !== undefined))
    invalid('owner_email and members are for a new project. For an existing project use invite_people (and transfer_project_ownership to change the owner).');
  await ctx.require?.([typeof input.project_id === 'string' ? 'get_project' : 'create_project', 'create_workspace', ...(briefText ? ['get_specs', 'submit_specs'] : [])]);
  let project: Project;
  if (typeof input.project_id === 'string') project = (await ctx.call<Project>('get_project', { project_id: input.project_id })).data;
  else {
    if (typeof input.name !== 'string' || !input.name.trim()) invalid('Give the project name, or project_id to continue an existing project.');
    project = (await ctx.call<Project>('create_project', { idempotency_key: stepKey(key, 'project'), body: { name: input.name.trim(), presentation_type: input.presentation_type ?? 'casting',
      ...(typeof input.client_id === 'string' ? { client_id: input.client_id } : {}), ...people } })).data;
  }
  // Create-or-return: one casting workspace per project.
  const workspace = (await ctx.call<Workspace>('create_workspace', { idempotency_key: stepKey(key, 'workspace', project.id), body: { project_id: project.id, initial_output: lane } })).data;
  let jobId: string | null = null;
  if (briefText) {
    const specs = (await ctx.call<Specs>('get_specs', { workspace_id: workspace.id })).data;
    if (specs.processing_job_id) jobId = specs.processing_job_id; // already reading (a retry): follow that job
    else jobId = (await ctx.call<{ job_id?: string; processing_job_id?: string }>('submit_specs', { workspace_id: workspace.id, idempotency_key: stepKey(key, 'specs', workspace.id),
      body: { source_text: briefText, row_version: specs.row_version } })).data.job_id ?? null;
  }
  const next_actions: NextAction[] = jobId ? [{ tool: 'wait_for_job', arguments: { job_id: jobId }, why: 'The brief is being read into roles; wait for it.' }]
    : [{ tool: 'project_status', arguments: { project_id: project.id }, why: 'See the new presentation.' }];
  const link = studioUrl(ctx.appOrigin, project.id, workspace);
  // c25: who was added at once and who got a link (shown once; the invite email says whether it went out).
  const added = project.people?.filter(row => row.delivery === 'added').length ?? 0;
  const linked = project.people?.filter(row => row.delivery === 'link') ?? [];
  const unsent = linked.filter(row => row.email_sent !== true).length;
  const peopleText = project.people ? `${people.owner_email ? ` Owner: ${people.owner_email}.` : ''}${added ? ` ${added} added at once.` : ''}${linked.length
    ? ` ${linked.length} invited with a link${unsent ? ` (${unsent} invite email(s) could not be sent: pass on their invite_url, shown only here)` : ' by email'}.` : ''}` : '';
  return { summary: `"${project.name}" is ready${jobId ? ' and the brief is being read into roles' : ''}.${peopleText}${link ? ` Open it in the Studio: ${link}` : ''}`, project_id: project.id, workspace_id: workspace.id, job_id: jobId,
    studio_url: link, ...(project.people ? { people: project.people } : {}), next_actions };
}

/** A removal preview's fingerprint: the same scope and the same current choices give the same token. */
function token(value: unknown) { return 'confirm-' + createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 32); }

/** One batch of role changes. Removing a role or slots first returns who would be removed and a confirm_token. */
export async function adjustRoles(ctx: JourneyContext, workspaceId: string, body: Record<string, unknown>, idempotencyKey?: string) {
  const key = requireKey(idempotencyKey);
  const changes = Array.isArray(body.changes) ? body.changes.map((change, index) => object(change, `changes[${index}]`)) : invalid('changes must be a list.');
  if (!changes.length || changes.length > 20) invalid('Send 1 to 20 changes.');
  const roles = await listAll<Role>(ctx.call, 'list_roles', { workspace_id: workspaceId });
  const roleOf = (id: unknown) => roles.find(role => role.id === id && !role.archived) ?? invalid(`Role ${String(id)} is not an active role of this workspace.`);
  // Destructive changes: archive a role, or a headcount below its active slots (slots are what a resize retires, whatever
  // the role's stored headcount says), so a removal can never skip the preview.
  const headcounts = await mapLimit(changes.filter(change => change.action === 'set_headcount' && typeof change.headcount === 'number'), 2, async change => {
    const slots = (await listAll<Slot>(ctx.call, 'list_slots', { role_id: roleOf(change.role_id).id })).filter(slot => !slot.archived);
    return { change, slots, active: slots.length };
  });
  const destructive = changes.filter(change => change.action === 'archive'
    || headcounts.some(row => row.change === change && (change.headcount as number) < Math.max(row.active, roleOf(change.role_id).headcount ?? 0)));
  if (destructive.length) {
    const [assignments, pool] = await Promise.all([listAll<Assignment>(ctx.call, 'list_assignments', { workspace_id: workspaceId, output_type: 'shortlist' }, 2000),
      listAll<PoolRow>(ctx.call, 'list_workspace_candidates', { workspace_id: workspaceId }, 2000)]);
    const affected = await mapLimit(destructive, 2, async change => {
      const role = roleOf(change.role_id);
      const slots = (await listAll<Slot>(ctx.call, 'list_slots', { role_id: role.id })).filter(slot => !slot.archived);
      const retired = change.action === 'archive' ? slots : slots.slice(Math.max(0, Number(change.headcount)));
      const rows = assignments.filter(row => retired.some(slot => slot.id === row.slot_id));
      return { role: role.name, role_id: role.id, row_version: role.row_version, slots: retired.map(slot => slot.label), retire_slot_ids: retired.map(slot => slot.id), assignments: rows };
    });
    const people = await mapLimit(affected.flatMap(row => row.assignments), 4, async row => {
      const candidate = pool.find(item => item.id === row.workspace_candidate_id);
      const name = candidate ? personName((await ctx.call<{ facts: { name: string | null } }>('get_candidate', { candidate_id: candidate.candidate_id })).data.facts) : 'Not provided';
      return { assignment_id: row.id, name, position: row.final_included ? row.position : null, in_shortlist: row.shortlist_included, in_final: row.final_included };
    });
    const preview = { removes: affected.map(row => ({ role: row.role, slots: row.slots, people: people.filter(person => row.assignments.some(a => a.id === person.assignment_id)) })) };
    const expected = token({ workspaceId, changes, affected: affected.map(row => [row.role_id, row.row_version, row.retire_slot_ids, row.assignments.map(a => a.id)]) });
    if (body.confirm_token !== expected) {
      return { summary: `Removing ${affected.map(row => row.slots.length).reduce((a, b) => a + b, 0)} slot(s) takes ${people.length} casting choice(s) out of the presentation (people stay in the library). Confirm to apply.`,
        status: 'needs_confirmation', preview, confirm_token: expected, applied: [],
        next_actions: [{ tool: 'adjust_roles', arguments: { workspace_id: workspaceId, body: { ...body, confirm_token: expected } }, why: 'Only after the person agrees: send the same changes with this confirm_token and the same idempotency_key.' }] satisfies NextAction[] };
    }
  }
  const applied: Record<string, unknown>[] = [];
  // Cycle 15 (A11): roles and slots read above are reused; a role is read again only after an earlier change in this
  // call touched it (its row_version moved on).
  const touched = new Set<string>();
  for (const [index, change] of changes.entries()) {
    const k = stepKey(key, index, String(change.action));
    if (change.action === 'add') {
      if (typeof change.name !== 'string' || !change.name.trim()) invalid(`changes[${index}].name is required to add a role.`);
      const headcount = change.headcount ?? 1;
      if (typeof headcount !== 'number' || !Number.isInteger(headcount) || headcount < 1 || headcount > 200) invalid(`changes[${index}].headcount must be a whole number from 1 to 200 when adding a role.`);
      const requirements = roleRequirements(change.requirements, `changes[${index}].requirements`);
      const role = (await ctx.call<Role>('create_role', { workspace_id: workspaceId, idempotency_key: k, body: { name: change.name.trim(), headcount, requirements } })).data;
      applied.push({ action: 'add', role_id: role.id, name: role.name });
    } else {
      const role = touched.has(String(change.role_id))
        ? (await listAll<Role>(ctx.call, 'list_roles', { workspace_id: workspaceId })).find(row => row.id === change.role_id && !row.archived) ?? roleOf(change.role_id)
        : roleOf(change.role_id);
      touched.add(role.id);
      if (change.action === 'update') {
        const patch: Record<string, unknown> = { row_version: role.row_version };
        for (const field of ['name', 'category', 'presentation_note', 'cast_filters']) if (field in change) patch[field] = change[field];
        // Partial requirements merge onto the role's current ones; update_role replaces the whole set.
        if ('requirements' in change) patch.requirements = roleRequirements(change.requirements, `changes[${index}].requirements`, role.requirements ?? EMPTY_REQUIREMENTS);
        if (patch.presentation_note === '') patch.presentation_note = null;
        await ctx.call('update_role', { role_id: role.id, idempotency_key: k, body: patch });
        applied.push({ action: 'update', role_id: role.id, fields: Object.keys(patch).filter(field => field !== 'row_version') });
      } else if (change.action === 'resolve_questions') {
        const paths = Array.isArray(change.field_paths) ? change.field_paths : null;
        const clarifications = role.clarifications.map(item => (!paths || paths.includes(item.field_path) ? { ...item, resolved: true } : item));
        await ctx.call('update_role', { role_id: role.id, idempotency_key: k, body: { row_version: role.row_version, clarifications } });
        applied.push({ action: 'resolve_questions', role_id: role.id, resolved: clarifications.filter((item, i) => item.resolved && !role.clarifications[i].resolved).length });
      } else if (change.action === 'set_headcount') {
        if (typeof change.headcount !== 'number' || !Number.isInteger(change.headcount) || change.headcount < 0) invalid(`changes[${index}].headcount must be a whole number.`);
        const known = headcounts.find(row => row.change === change);
        const slots = known && !touched.has(`slots:${role.id}`) ? known.slots : (await listAll<Slot>(ctx.call, 'list_slots', { role_id: role.id })).filter(slot => !slot.archived);
        touched.add(`slots:${role.id}`);
        await ctx.call('resize_role_slots', { role_id: role.id, idempotency_key: k, body: { row_version: role.row_version, desired_count: change.headcount,
          ...(change.headcount < slots.length ? { retire_slot_ids: slots.slice(change.headcount).map(slot => slot.id) } : {}) } });
        applied.push({ action: 'set_headcount', role_id: role.id, headcount: change.headcount });
      } else if (change.action === 'archive') {
        await ctx.call('archive_role', { role_id: role.id, idempotency_key: k, body: { row_version: role.row_version } });
        applied.push({ action: 'archive', role_id: role.id });
      } else invalid(`changes[${index}].action is add, update, resolve_questions, set_headcount or archive.`);
    }
  }
  return { summary: `${applied.length} role change${applied.length === 1 ? '' : 's'} applied.`, status: 'applied', applied, preview: null, confirm_token: null,
    next_actions: applied.filter(row => row.action === 'add').slice(0, 2).map(row => ({ tool: 'find_people', arguments: { workspace_id: workspaceId, role_id: row.role_id }, why: `Find people for ${String(row.name)}.` })) satisfies NextAction[] };
}

/** Add a person by hand: create them, set profile values, add them to the presentation and optionally place them in a role. */
export async function addPerson(ctx: JourneyContext, workspaceId: string, body: Record<string, unknown>, idempotencyKey?: string) {
  const key = requireKey(idempotencyKey);
  const given = object(body.facts, 'facts');
  if (typeof given.name !== 'string' || !given.name.trim()) invalid('facts.name is required.');
  const facts = { casting_id: null, age_or_range: null, stated_gender: null, height_measurements: null, languages: [], accents: [],
    skills_experience: null, city: null, previous_projects_roles: null, classification: null, ...given, name: given.name.trim() };
  const withProfile = Boolean(body.profile && typeof body.profile === 'object' && Object.values(body.profile as Record<string, unknown>).some(value => value !== undefined && value !== null));
  // With a role or slot the person is added AND placed in one transaction (cast_slot_bulk); before cycle 14 the slot only
  // steered the requirements check and no casting choice was made, although the summary said they were placed.
  const slotId = typeof body.slot_id === 'string' ? body.slot_id : undefined;
  const roleId = typeof body.role_id === 'string' ? body.role_id : undefined;
  const placing = Boolean(slotId || roleId);
  await ctx.require?.(['create_candidate', ...(withProfile ? ['get_candidate_profile', 'update_candidate_profile'] : []), placing ? 'cast_slot_bulk' : 'add_workspace_candidate']);
  const candidate = (await ctx.call<{ id: string; possible_duplicate: boolean; facts: { name: string | null } }>('create_candidate', { idempotency_key: stepKey(key, 'candidate'), body: { facts } })).data;
  if (body.profile && typeof body.profile === 'object') {
    const entries = Object.entries(body.profile as Record<string, unknown>).filter(([, value]) => value !== undefined && value !== null);
    if (entries.length) {
      const profile = (await ctx.call<{ row_version: number }>('get_candidate_profile', { candidate_id: candidate.id })).data;
      await ctx.call('update_candidate_profile', { candidate_id: candidate.id, idempotency_key: stepKey(key, 'profile', candidate.id),
        body: { row_version: profile.row_version, changes: entries.map(([field, value]) => ({ key: field, action: 'set', value })) } });
    }
  }
  const override = body.override_requirements === true;
  const notFitting = () => ({ summary: `${facts.name} was created in the library but does not meet the role's requirements, so they were not added to the presentation yet.`, status: 'needs_confirmation', candidate_id: candidate.id,
    workspace_candidate_id: null, assignment_id: null, possible_duplicate: candidate.possible_duplicate,
    next_actions: [{ tool: 'add_person', arguments: { workspace_id: workspaceId, body: { ...body, override_requirements: true } }, why: 'Only if the person agrees: add them anyway (same idempotency_key, so the same library person is reused).' }] satisfies NextAction[] });
  let added: { id: string }; let placedIn: { assignment_id: string; slot: string } | null = null;
  if (placing) {
    const outcome = await castSlotOnce(ctx, workspaceId, { ...(slotId ? { slot_id: slotId } : { role_id: roleId }), people: [{ candidate_id: candidate.id, ...(override ? { override_requirements: true } : {}) }] },
      stepKey(key, 'place', candidate.id, slotId ?? roleId!, String(override)));
    if (!outcome.ok) return notFitting();
    const row = outcome.result.people[0] ?? invalid('The person could not be placed; check the role with project_status.');
    added = { id: row.workspace_candidate_id }; placedIn = { assignment_id: row.assignment_id, slot: outcome.result.slot.label };
  } else {
    try {
      added = (await ctx.call<{ id: string }>('add_workspace_candidate', { workspace_id: workspaceId, idempotency_key: stepKey(key, 'add', candidate.id, '', String(override)),
        body: { candidate_id: candidate.id, ...(override ? { override_requirements: true } : {}) } })).data;
    } catch (error) {
      if (!failedWith(error, 'ROLE_REQUIREMENTS_NOT_MET')) throw error;
      return notFitting();
    }
  }
  const next_actions: NextAction[] = [{ tool: 'view_person', arguments: { candidate_id: candidate.id, workspace_id: workspaceId }, why: 'Check the new person.' }];
  if (candidate.possible_duplicate) next_actions.unshift({ tool: 'read_operation', arguments: { name: 'list_duplicate_matches', arguments: { candidate_id: candidate.id } }, why: 'They may already be in the library.' });
  return { summary: `${facts.name} was added to the presentation${placedIn ? ` and placed in ${placedIn.slot} (Selection lane)` : ''}.`, status: 'added', candidate_id: candidate.id, workspace_candidate_id: added.id,
    assignment_id: placedIn?.assignment_id ?? null, possible_duplicate: candidate.possible_duplicate, next_actions };
}
