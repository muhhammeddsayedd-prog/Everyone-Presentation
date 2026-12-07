import type { PresentationSeries } from '@eps/domain';
import { invalid, isLane, laneId, LANES, listAll, parseLane, mapLimit, personName, type JourneyContext, type Lane, type NextAction } from './context';

interface Comment { id: string; assignment_id: string; parent_comment_id: string | null; author_display_name: string; company: string | null; from_team: boolean;
  visibility: string; link_label: string | null; body: string; resolved: boolean; created_at: string; from_earlier_snapshot: boolean }
interface Person { assignment_id: string; likes: number; dislikes: number; comment_count: number; unresolved_count: number; picks: unknown[]; availability: unknown; my_pick?: unknown }
interface FeedbackPage { series_id: string; people: Person[]; comments: Comment[]; page?: { next_cursor: string | null } }
interface Assignment { id: string; workspace_candidate_id: string; slot_id: string; position: string }
interface PoolRow { id: string; candidate_id: string }

/** Client feedback on a lane's live links in one read: per person likes, dislikes, comments, availability and staff picks. */
export async function reviewDigest(ctx: JourneyContext, input: { workspace_id: string; lane?: string; since?: string }) {
  const lanes: Lane[] = input.lane === undefined ? [...LANES] : [parseLane(input.lane)];
  const since = input.since ? Date.parse(input.since) : null;
  if (input.since && !Number.isFinite(since)) invalid('since must be a date-time.');
  const series = (await listAll<PresentationSeries>(ctx.call, 'list_presentation_series', { workspace_id: input.workspace_id }))
    .filter(row => !row.archived && lanes.includes(row.output_type as Lane));
  const pages = await mapLimit(series, 3, async row => {
    const people: Person[] = []; const comments: Comment[] = []; let cursor: string | null = null;
    for (let guard = 0; guard < 20; guard++) {
      const data: FeedbackPage = (await ctx.call<FeedbackPage>('list_person_feedback', { series_id: row.id, limit: 100, ...(cursor ? { cursor } : {}) })).data;
      people.push(...data.people); comments.push(...data.comments); cursor = data.page?.next_cursor ?? null;
      if (!cursor) break;
    }
    return { series: row, people, comments };
  });
  const [assignments, pool] = await Promise.all([listAll<Assignment>(ctx.call, 'list_assignments', { workspace_id: input.workspace_id, output_type: 'shortlist' }, 2000),
    listAll<PoolRow>(ctx.call, 'list_workspace_candidates', { workspace_id: input.workspace_id }, 2000)]);
  const assignmentIds = new Set(pages.flatMap(page => [...page.people.map(row => row.assignment_id), ...page.comments.map(row => row.assignment_id)]));
  const candidateOf = new Map<string, string>();
  for (const row of assignments) { const person = pool.find(item => item.id === row.workspace_candidate_id); if (person) candidateOf.set(row.id, person.candidate_id); }
  const names = new Map<string, string>();
  await mapLimit([...new Set([...assignmentIds].map(id => candidateOf.get(id)).filter((id): id is string => Boolean(id)))], 4, async id => {
    try { names.set(id, personName((await ctx.call<{ facts: { name: string | null } }>('get_candidate', { candidate_id: id })).data.facts)); } catch { names.set(id, 'Not provided'); }
  });
  const byPerson = new Map<string, { assignment_id: string; candidate_id: string | null; name: string; lanes: Set<string>; likes: number; dislikes: number; unresolved: number;
    availability: unknown[]; staff_picks: unknown[]; comments: (Comment & { series_id: string })[] }>();
  for (const page of pages) {
    const lane = page.series.output_type;
    const entry = (assignmentId: string) => {
      let value = byPerson.get(assignmentId);
      if (!value) { const candidate = candidateOf.get(assignmentId) ?? null;
        value = { assignment_id: assignmentId, candidate_id: candidate, name: candidate ? names.get(candidate) ?? 'Not provided' : 'No longer cast', lanes: new Set(), likes: 0, dislikes: 0,
          unresolved: 0, availability: [], staff_picks: [], comments: [] }; byPerson.set(assignmentId, value); }
      value.lanes.add(isLane(lane) ? laneId(lane) : lane); return value;
    };
    for (const row of page.people) {
      const value = entry(row.assignment_id); value.likes += row.likes; value.dislikes += row.dislikes; value.unresolved += row.unresolved_count;
      if (row.availability) value.availability.push(row.availability);
      value.staff_picks.push(...row.picks);
    }
    for (const comment of page.comments) if (since === null || Date.parse(comment.created_at) >= since) entry(comment.assignment_id).comments.push({ ...comment, series_id: page.series.id });
  }
  const people = [...byPerson.values()].map(value => ({ assignment_id: value.assignment_id, candidate_id: value.candidate_id, name: value.name, lanes: [...value.lanes],
    likes: value.likes, dislikes: value.dislikes, unresolved_comments: value.unresolved, availability: value.availability, staff_picks: value.staff_picks,
    comment_count: value.comments.length,
    comments: value.comments.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 10).map(comment => ({ comment_id: comment.id, author: comment.author_display_name,
      company: comment.company, from_team: comment.from_team, link: comment.link_label, series_id: comment.series_id, body: comment.body, resolved: comment.resolved, reply_to: comment.parent_comment_id, at: comment.created_at })) }))
    .filter(person => person.likes || person.dislikes || person.comment_count || person.availability.length || person.staff_picks.length)
    .sort((a, b) => (b.likes + b.dislikes + b.comment_count) - (a.likes + a.dislikes + a.comment_count));
  const totals = people.reduce((sum, person) => ({ likes: sum.likes + person.likes, dislikes: sum.dislikes + person.dislikes, comments: sum.comments + person.comment_count,
    unresolved: sum.unresolved + person.unresolved_comments }), { likes: 0, dislikes: 0, comments: 0, unresolved: 0 });
  const next_actions: NextAction[] = [];
  const open = people.flatMap(person => person.comments.filter(comment => !comment.resolved && !comment.from_team).map(comment => ({ person, comment })))[0];
  // A reply keeps the guest comment's visibility; Claude supplies the text and a fresh idempotency key.
  if (open) next_actions.push({ tool: 'reply_to_client', arguments: { series_id: open.comment.series_id, body: { assignment_id: open.person.assignment_id, reply_to: open.comment.comment_id } },
    why: `Reply to ${open.comment.author}'s open comment on ${open.person.name}: add body.comment (your words, agreed with the person) and a new idempotency_key.` });
  if (people[0]?.candidate_id) next_actions.push({ tool: 'view_person', arguments: { candidate_id: people[0].candidate_id, workspace_id: input.workspace_id }, why: `Look at ${people[0].name}, who drew the most feedback.` });
  return { summary: series.length ? `${people.length} ${people.length === 1 ? 'person has' : 'people have'} feedback: ${totals.likes} likes, ${totals.dislikes} dislikes, ${totals.comments} comments (${totals.unresolved} unresolved).`
      + (since === null ? '' : ' Only comments are limited to the given date-time; likes, dislikes, availability and picks are totals.')
      : 'No presentation has been shared for this lane yet.',
    lanes: lanes.map(laneId), series_ids: series.map(row => row.id), lane_series: series.map(row => ({ lane: isLane(row.output_type) ? laneId(row.output_type) : row.output_type, series_id: row.id })),
    since_applies_to: since === null ? null : 'comments', totals, people: people.slice(0, 60), more_people: Math.max(0, people.length - 60), next_actions };
}
