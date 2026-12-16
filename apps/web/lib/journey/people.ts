import { contactSheet as drawSheet, fitImage, type EncodedImage } from './images';
import { invalid, LANE_NAME, listAll, parseLane, listUnpaged, mapLimit, optional, personName, type JourneyContext, type Lane, type NextAction } from './context';
import { pictureFraming, readFraming, type FramingSource } from './picture';
import { autoFramesActive, type AutoFramesResult } from '../../../../packages/domain/src/auto-frames';
import { mainFrameOf } from '../../../../packages/domain/src/main-frame';

interface Facts { name: string | null; age_or_range: string | null; stated_gender: string | null; city: string | null; languages: string[];
  height_measurements?: string | null; skills_experience?: string | null; classification?: string | null }
interface SearchRow { id: string; facts: Facts; tape_count?: number; portrait_photo?: { asset_id: string; thumb_asset_id: string } | null;
  portrait_frame_asset_id?: string | null; membership?: unknown; role_fit?: { fits: boolean; failed: string[]; unknown: string[] } | null; review_status: string;
  age_kind?: AgeKind; age_span?: [number, number] | null; possible_minor?: boolean;
  // c17: how well a name search matched (only when q is given) and the person's other profiles (duplicate group).
  match?: { tier: number; score: number; reason: string; duplicate_group: string | null; confidence: 'matched' | 'check' | 'not_found' };
  other_profiles?: { id: string; name: string | null }[] }
type AgeKind = 'exact' | 'range' | 'playing_age' | 'unknown';
interface Candidate { id: string; facts: Facts; review_status: string; possible_duplicate: boolean; row_version: number }
interface Photo { id: string; position: number; cover: boolean; asset_id: string; thumb_asset_id: string }
interface Media { id: string; available_frames: { asset_id: string; timestamp_ms: number; auto?: boolean }[]; languages?: string[]; selected_frame_asset_ids?: string[] }
interface PoolRow { id: string; candidate_id: string; portrait_asset_id: string | null; portrait_source: 'frame' | 'photo' | null; media_selection_state: string;
  portrait_crop?: { focal_x: number; focal_y: number; zoom?: number } | null }
interface Assignment { id: string; slot_id: string; workspace_candidate_id: string; position: string; shortlist_included: boolean; final_included: boolean }
interface Role { id: string; name: string; archived: boolean; cast_filters?: Record<string, unknown> | null }
interface Slot { id: string; label: string; archived: boolean }
/** `crop` is the framing the slide uses ({focal_x, focal_y, zoom}); `framing` says where it comes from. Both only for the
 * picture chosen in a presentation. */
interface Picture { kind: 'photo' | 'frame'; asset_id: string; crop?: { focal_x: number; focal_y: number; zoom: number } | null; framing?: FramingSource; framing_note?: string }
type Framing = Awaited<ReturnType<typeof readFraming>>;
/** Reads the face geometry only when a pinned picture without its own crop needs it. */
const framingFor = (ctx: JourneyContext, workspaceId: string | undefined, rows: (PoolRow | undefined)[]): Promise<Framing> =>
  workspaceId && rows.some(row => row?.portrait_asset_id && !row.portrait_crop && row.media_selection_state === 'pinned') ? readFraming(ctx, workspaceId) : Promise.resolve(null);

const facts = (value: Facts) => ({ name: personName(value), age: value.age_or_range ?? 'Not provided', gender: value.stated_gender ?? 'Not provided',
  city: value.city ?? 'Not provided', languages: value.languages ?? [] });

/** m67: an age in plain words, saying how reliable it is ("34 (exact)", "25–34 (range)"). Library bands are often wide. */
export function ageInWords(row: Pick<SearchRow, 'age_kind' | 'age_span'>): string {
  const span = row.age_span;
  if (!row.age_kind || row.age_kind === 'unknown' || !span) return 'Not provided';
  const years = span[0] === span[1] ? `${span[0]}` : span[1] >= 110 ? `${span[0]}+` : `${span[0]}–${span[1]}`;
  return row.age_kind === 'exact' ? `${years} (exact)` : row.age_kind === 'range' ? `${years} (range)` : `${years} (playing age only)`;
}

export interface FindPeopleInput { workspace_id: string; role_id?: string; role_ids?: string[]; q?: string; fits_role?: boolean; age_or_range?: string; exact_age_only?: boolean; limit?: number;
  cursor?: string; gender?: string; language?: string; skill?: string; city?: string; review_status?: string; detail?: FindPeopleDetail }
/** c19 (S2): 'brief' answers only what an agent needs to pick a person (see BriefPerson); 'full' (default) as before. */
export type FindPeopleDetail = 'brief' | 'full';
export function parseDetail(value: unknown): FindPeopleDetail | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  return value === 'brief' || value === 'full' ? value : invalid('detail is "brief" or "full".');
}
/** c19 (S2): one person in a brief answer. Values that are not on the profile say 'Not provided'. */
export interface BriefPerson { candidate_id: string; name: string; match?: { confidence: 'matched' | 'check' | 'not_found'; reason: string }; gender: string; age: string;
  city: string; tapes: number; reviewed?: boolean; has_picture: boolean; other_profiles?: { candidate_id: string; name: string }[]; excluded_by?: string[] }
/** Cycle 15: up to 50 people per page (was 25), and filters search_candidates already had. */
export const FIND_PEOPLE_MAX = 50;
/** Cycle 15 (A4b): one call searches several roles, 3 searches at a time (each has an 8 s statement budget). */
export const FIND_PEOPLE_ROLES = 6;

/** m67: the search filters find_people passes on (cycle 15: plus paging, gender, language, skill, city and review state). */
export function findPeopleQuery(input: Omit<FindPeopleInput, 'role_ids'>) {
  const limit = Math.min(Math.max(input.limit ?? 12, 1), FIND_PEOPLE_MAX);
  const query: Record<string, unknown> = { workspace_id: input.workspace_id, limit, age_reliability: true };
  if (input.q) query.q = input.q;
  if (input.age_or_range !== undefined) {
    const age = input.age_or_range.trim();
    if (!age || age.length > 100) invalid('age_or_range is an age or a range such as "30" or "25-35".');
    query.age_or_range = age;
  }
  if (input.exact_age_only === true) query.exact_age_only = true;
  if (input.role_id) { query.role_id = input.role_id; if (input.fits_role === false) query.show_all = true; }
  if (input.cursor) query.cursor = input.cursor;
  if (input.gender !== undefined) query.stated_gender = ['female', 'male'].includes(input.gender.toLowerCase()) ? input.gender.toLowerCase() : invalid('gender is female or male.');
  for (const field of ['language', 'skill', 'city'] as const) {
    const value = input[field]?.trim(); if (value) query[field] = value.length <= 200 ? value : invalid(`${field} is too long.`);
  }
  if (input.review_status !== undefined) query.review_status = ['reviewed', 'unreviewed'].includes(input.review_status) ? input.review_status : invalid('review_status is reviewed or unreviewed.');
  return query;
}

type SearchPage = { data: SearchRow[]; page?: { next_cursor: string | null }; role_filter?: { hidden_count: number | null } };
/** One search (the library, or one role): the people, the next page and how many the role's filters hid. */
async function searchOnce(ctx: JourneyContext, input: Omit<FindPeopleInput, 'role_ids'>, role: Role | null) {
  const result = await ctx.call<SearchRow[]>('search_candidates', findPeopleQuery(input)) as unknown as SearchPage;
  // A role with no cast filters says nothing about who fits: report that instead of "fits" for everyone.
  const unfiltered = Boolean(role && !hasCastFilters(role.cast_filters));
  const people = result.data.map(row => {
    const member = row.membership as { workspace_candidate_id?: string } | null | undefined;
    return { candidate_id: row.id, ...facts(row.facts), age: ageInWords(row), age_kind: row.age_kind ?? 'unknown',
      ...(row.facts.age_or_range && row.age_kind !== 'exact' ? { age_as_given: row.facts.age_or_range } : {}),
      ...(row.possible_minor ? { possible_minor: true } : {}), tapes: row.tape_count ?? 0, reviewed: row.review_status === 'reviewed',
      has_picture: Boolean(row.portrait_photo || row.portrait_frame_asset_id),
      // Cycle 15: already in this presentation (cast_people can use the workspace_candidate_id directly).
      in_project: Boolean(member?.workspace_candidate_id), ...(member?.workspace_candidate_id ? { workspace_candidate_id: member.workspace_candidate_id } : {}),
      ...(row.role_fit && !unfiltered ? { role_fit: { fits: row.role_fit.fits, missing: row.role_fit.failed, unknown: row.role_fit.unknown } } : {}),
      ...(row.role_fit && unfiltered ? { role_fit: 'no filters set' } : {}),
      ...(row.match ? { match: { confidence: row.match.confidence, reason: row.match.reason, score: row.match.score } } : {}),
      ...(row.other_profiles?.length ? { other_profiles: row.other_profiles.map(other => ({ candidate_id: other.id, name: other.name ?? 'Not provided' })) } : {}) };
  });
  return { people, unfiltered, next_cursor: result.page?.next_cursor ?? null, hidden_count: result.role_filter?.hidden_count ?? null };
}
type FullPerson = { candidate_id: string; name: string; gender: string; age: string; city: string; tapes: number; reviewed: boolean; has_picture: boolean;
  match?: { confidence: 'matched' | 'check' | 'not_found'; reason: string; score: number }; other_profiles?: { candidate_id: string; name: string }[] };
/** c19 (S2): the brief fields of a full row (no languages, role fit, project membership or age details). */
function briefPerson(row: FullPerson): BriefPerson {
  return { candidate_id: row.candidate_id, name: row.name, ...(row.match ? { match: { confidence: row.match.confidence, reason: row.match.reason } } : {}),
    gender: row.gender, age: row.age, city: row.city, tapes: row.tapes, reviewed: row.reviewed, has_picture: row.has_picture,
    ...(row.other_profiles?.length ? { other_profiles: row.other_profiles } : {}) };
}
type Found = Awaited<ReturnType<typeof searchOnce>>;

function ageWords(people: Found['people'], exactOnly?: boolean) {
  const ranges = people.filter(row => row.age_kind !== 'exact').length; const minors = people.filter(row => 'possible_minor' in row).length;
  const ages = people.length ? ` Ages: ${people.length - ranges} exact, ${ranges} only a range or unknown${exactOnly ? '' : ' (add exact_age_only to see only exact ages)'}.` : '';
  const minorNote = minors ? ` ${minors} ${minors === 1 ? 'is a possible minor' : 'are possible minors'} (their age may be under 18): check the age and guardian consent before casting.` : '';
  return ages + minorNote;
}

/** Search the cast library for a workspace, optionally for one role (fit reasons included) or several roles at once
 * (role_ids, cycle 15), with how reliable each age is. */
export async function findPeople(ctx: JourneyContext, input: Omit<FindPeopleInput, 'role_ids'>) {
  // The role is read alongside the search (one round); a role without cast filters then reports 'no filters set'.
  const [found, role] = await Promise.all([searchOnce(ctx, input, null),
    input.role_id ? optional(listAll<Role>(ctx.call, 'list_roles', { workspace_id: input.workspace_id }).then(roles => roles.find(row => row.id === input.role_id) ?? null)) : Promise.resolve(null)]);
  const unfiltered = Boolean(role && !hasCastFilters(role.cast_filters));
  const people = unfiltered ? found.people.map(row => 'role_fit' in row ? { ...row, role_fit: 'no filters set' as const } : row) : found.people;
  const { next_cursor, hidden_count } = found;
  const next_actions: NextAction[] = [];
  if (unfiltered) next_actions.push({ tool: 'run_operation', arguments: { name: 'suggest_candidate_filters', arguments: { role_id: input.role_id } },
    why: 'This role has no cast filters, so everyone is listed. Suggest filters (playing age, gender), then set them with adjust_roles update cast_filters.' });
  if (next_cursor) next_actions.push({ tool: 'find_people', arguments: { ...input, cursor: next_cursor }, why: 'See the next page of people.' });
  if (people.length) next_actions.push({ tool: 'contact_sheet', arguments: { workspace_id: input.workspace_id, candidate_ids: people.slice(0, 16).map(row => row.candidate_id) }, why: 'Compare their faces in one picture.' });
  if (people[0]) next_actions.push({ tool: 'view_person', arguments: { candidate_id: people[0].candidate_id, workspace_id: input.workspace_id }, why: `Open ${people[0].name}'s full profile.` });
  const hidden = typeof hidden_count === 'number' && hidden_count > 0 ? ` ${hidden_count} more match the search but not the role's filters (fits_role: false shows them).` : '';
  return { summary: `${people.length} ${people.length === 1 ? 'person' : 'people'} found${input.role_id ? ' for the role' : ''}${input.exact_age_only ? ' with an exact age' : ''}${unfiltered ? ' (the role has no cast filters yet, so nobody was filtered out)' : ''}${next_cursor ? ' (more on the next page)' : ''}.${hidden}${ageWords(people, input.exact_age_only)}`,
    people, next_cursor, hidden_count, next_actions };
}

/** c19 (S2): find_people detail "brief" (one search or one role): the brief people and, when there are more, the next page. */
export async function findPeopleBrief(ctx: JourneyContext, input: Omit<FindPeopleInput, 'role_ids'>) {
  const { people, next_cursor, hidden_count } = await searchOnce(ctx, input, null);
  const next_actions: NextAction[] = next_cursor ? [{ tool: 'find_people', arguments: { ...input, cursor: next_cursor }, why: 'Next page.' }] : [];
  const hidden = typeof hidden_count === 'number' && hidden_count > 0 ? ` ${hidden_count} more fail the role's filters.` : '';
  return { summary: `${people.length} ${people.length === 1 ? 'person' : 'people'} found${next_cursor ? ' (more on the next page)' : ''}.${hidden}`,
    people: people.map(briefPerson), next_cursor, hidden_count, next_actions };
}

/** c17 (m79): a list of names in one call (1-100): one block per name with its best people and how sure the match is.
 * matched = cast the first option; check = show a person the options (or contact_sheet); not_found = leave the slot empty. */
export async function findPeopleByNames(ctx: JourneyContext, input: { workspace_id: string; names: unknown; role_id?: string; max_options?: number; detail?: FindPeopleDetail }) {
  const result = await ctx.call<NameBlock[]>('search_candidates', { names: input.names, workspace_id: input.workspace_id,
    ...(input.role_id ? { role_id: input.role_id } : {}), ...(input.max_options !== undefined ? { max_options: input.max_options } : {}) }) as unknown as { data: NameBlock[] };
  const blocks = result.data;
  const count = (level: NameBlock['confidence']) => blocks.filter(block => block.confidence === level).length;
  const toCheck = [...new Set(blocks.filter(block => block.confidence === 'check').flatMap(block => block.options.map(option => option.candidate_id)))];
  const next_actions: NextAction[] = [];
  if (toCheck.length) next_actions.push({ tool: 'contact_sheet', arguments: { workspace_id: input.workspace_id, candidate_ids: toCheck.slice(0, 16) },
    why: 'Compare the faces of the names to check before casting them (or show the options to a person).' });
  const excluded = blocks.filter(block => block.excluded.length).length;
  return { summary: `${blocks.length} ${blocks.length === 1 ? 'name' : 'names'}: ${count('matched')} matched (safe to cast), ${count('check')} to check with a person, `
      + `${count('not_found')} not found (leave those empty).${excluded ? ` Hints ruled people out for ${excluded} ${excluded === 1 ? 'name' : 'names'} (see excluded).` : ''}`,
    people: [], names: input.detail === 'brief' ? blocks.map(briefBlock) : blocks, next_actions };
}
interface NameOption { candidate_id: string; name: string | null; gender: string | null; age_band: string | null; tape_count: number; thumbnail_asset_id: string | null;
  match: { confidence: 'matched' | 'check' | 'not_found'; reason: string }; other_profiles: { id: string; name: string | null }[]; city?: string | null; reviewed?: boolean; excluded_by?: string[] }
interface NameBlock { ref: string | number | null; name: string; confidence: 'matched' | 'check' | 'not_found'; options: NameOption[]; excluded: NameOption[]; hints_ignored: string[] }
/** c19 (S2): a name's block with brief people (reviewed and city need m 20261216190000; reviewed is left out before it). */
function briefBlock(block: NameBlock) {
  const person = (option: NameOption): BriefPerson => ({ candidate_id: option.candidate_id, name: option.name?.trim() || 'Not provided',
    match: { confidence: option.match.confidence, reason: option.match.reason }, gender: option.gender ?? 'Not provided', age: option.age_band ?? 'Not provided',
    city: option.city ?? 'Not provided', tapes: option.tape_count, ...(typeof option.reviewed === 'boolean' ? { reviewed: option.reviewed } : {}),
    has_picture: Boolean(option.thumbnail_asset_id), ...(option.other_profiles.length ? { other_profiles: option.other_profiles.map(other => ({ candidate_id: other.id, name: other.name ?? 'Not provided' })) } : {}),
    ...(option.excluded_by?.length ? { excluded_by: option.excluded_by } : {}) });
  return { ref: block.ref, name: block.name, confidence: block.confidence, options: block.options.map(person),
    ...(block.excluded.length ? { excluded: block.excluded.map(person) } : {}), ...(block.hints_ignored.length ? { hints_ignored: block.hints_ignored } : {}) };
}

/** Cycle 15 (A4b): the people for several roles in one call; each role is its own search, with its own fit. */
export async function findPeopleForRoles(ctx: JourneyContext, input: FindPeopleInput) {
  const ids = [...new Set(input.role_ids)];
  if (input.role_id) invalid('Give role_id or role_ids, not both.');
  if (input.cursor) invalid('cursor pages one role: send role_id with it.');
  if (ids.length > FIND_PEOPLE_ROLES) invalid(`Search up to ${FIND_PEOPLE_ROLES} roles at a time.`);
  const roles = await listAll<Role>(ctx.call, 'list_roles', { workspace_id: input.workspace_id });
  const chosen = ids.map(id => roles.find(row => row.id === id && !row.archived) ?? invalid(`Role ${id} is not an active role of this workspace.`));
  const perRole = Math.min(Math.max(input.limit ?? 8, 1), FIND_PEOPLE_MAX);
  const found = await mapLimit(chosen, 3, role => searchOnce(ctx, { ...input, role_id: role.id, limit: perRole }, role));
  const results = chosen.map((role, index) => ({ role_id: role.id, role: role.name, ...found[index] }));
  const next_actions: NextAction[] = results.filter(row => row.unfiltered).slice(0, 1).map(row => ({ tool: 'run_operation', arguments: { name: 'suggest_candidate_filters', arguments: { role_id: row.role_id } },
    why: `${row.role} has no cast filters, so everyone is listed. Suggest filters, then set them with adjust_roles update cast_filters.` }));
  const all = results.flatMap(row => row.people);
  if (all.length) next_actions.push({ tool: 'contact_sheet', arguments: { workspace_id: input.workspace_id, candidate_ids: [...new Set(all.map(row => row.candidate_id))].slice(0, 16) }, why: 'Compare their faces in one picture.' });
  const brief = input.detail === 'brief';
  return { summary: results.map(row => `${row.role}: ${row.people.length}${row.next_cursor ? '+' : ''}${row.unfiltered ? ' (no filters set)' : ''}`).join('; ') + `.${brief ? '' : ageWords(all, input.exact_age_only)}`,
    roles: results.map(({ unfiltered, ...row }) => ({ ...row, ...(brief ? { people: row.people.map(briefPerson) as unknown as typeof row.people /* brief: the BriefPerson fields only */ } : {}), filters_set: !unfiltered })), next_actions };
}

/** True when a role's cast_filters hold at least one real constraint. */
export function hasCastFilters(filters: Record<string, unknown> | null | undefined): boolean {
  if (!filters || typeof filters !== 'object') return false;
  return Object.values(filters).some(value => Array.isArray(value) ? value.length > 0
    : value && typeof value === 'object' ? Object.values(value).some(entry => entry !== null && entry !== undefined)
    : value === true);
}

/** `known` carries photos and media the caller already read (cycle 15, N4), so they are not read twice. */
async function pictureOf(ctx: JourneyContext, candidateId: string, pool?: PoolRow, framing: Framing = null, known?: { photos: Photo[] | null; media: Media[] | null }): Promise<Picture | null> {
  if (pool?.portrait_asset_id && pool.portrait_source && pool.media_selection_state !== 'intentionally_empty') {
    const framed = pictureFraming(pool, framing);
    return { kind: pool.portrait_source, asset_id: pool.portrait_asset_id, crop: framed.crop, framing: framed.framing, framing_note: framed.framing_note };
  }
  // m73: the 0:00 frame of the newest tape first, then the archive cover photo, then any frame.
  const media = known ? known.media : await optional(listAll<Media>(ctx.call, 'get_candidate_media', { candidate_id: candidateId }, 10));
  const zero = mainFrameOf(media);
  if (zero) return { kind: 'frame', asset_id: zero };
  const photos = known ? known.photos : await optional(listUnpaged<Photo>(ctx.call, 'list_candidate_photos', { candidate_id: candidateId }, 20));
  const photo = photos?.find(row => row.cover) ?? photos?.[0];
  if (photo) return { kind: 'photo', asset_id: photo.thumb_asset_id || photo.asset_id };
  const frame = media?.flatMap(row => row.available_frames)[0];
  return frame ? { kind: 'frame', asset_id: frame.asset_id } : null;
}
async function bytesOf(ctx: JourneyContext, picture: Picture | null): Promise<Uint8Array | null> {
  if (!picture) return null;
  try { return picture.kind === 'photo' ? await ctx.images.photo(picture.asset_id) : await ctx.images.media(picture.asset_id); }
  catch { return null; }
}

/** A person's profile with their current picture as an image, plus the frames and photos that could be chosen. */
export async function viewPerson(ctx: JourneyContext, input: { candidate_id: string; workspace_id?: string }) {
  const [candidate, profile, photos, media, pool] = await Promise.all([
    ctx.call<Candidate>('get_candidate', { candidate_id: input.candidate_id }).then(result => result.data),
    optional(ctx.call<{ fields: { key: string; effective: { value: unknown; source: string } | null }[] }>('get_candidate_profile', { candidate_id: input.candidate_id }).then(result => result.data)),
    optional(listUnpaged<Photo>(ctx.call, 'list_candidate_photos', { candidate_id: input.candidate_id }, 20)),
    optional(listAll<Media>(ctx.call, 'get_candidate_media', { candidate_id: input.candidate_id }, 10)),
    input.workspace_id ? optional(listAll<PoolRow>(ctx.call, 'list_workspace_candidates', { workspace_id: input.workspace_id }, 1000)) : Promise.resolve(null),
  ]);
  const poolRow = pool?.find(row => row.candidate_id === input.candidate_id);
  // Package J: opening a person starts (once per tape) the background search for good frames. Cycle 15 (owner, A7): only
  // for someone in this project whose tapes have no frames yet, so reading people does not fill the queue the
  // interactive jobs wait in. A side effect only: any failure here leaves view_person exactly as it was.
  const wantsFrames = Boolean(poolRow) && (media ?? []).some(row => !row.available_frames.length);
  const autoFrames: Promise<AutoFramesResult | null> = wantsFrames
    ? ctx.call<AutoFramesResult>('request_auto_frames', { candidate_id: input.candidate_id }).then(result => result.data, () => null) : Promise.resolve(null);
  const picture = await pictureOf(ctx, input.candidate_id, poolRow, await framingFor(ctx, input.workspace_id, [poolRow]), { photos: photos ?? null, media: media ?? null });
  const bytes = await bytesOf(ctx, picture);
  const image: EncodedImage | null = bytes ? await fitImage(bytes).catch(() => null) : null;
  // Only provided values; each with where it came from (staff, video, slate, appearance, archive).
  const profileFields = profile ? Object.fromEntries(profile.fields.filter(field => field.effective && field.effective.value !== null
    && !(Array.isArray(field.effective.value) && !field.effective.value.length)).map(field => [field.key, { value: field.effective!.value, source: field.effective!.source }])) : null;
  const name = personName(candidate.facts);
  const frames = (media ?? []).flatMap(row => row.available_frames.map(frame => ({ asset_id: frame.asset_id, candidate_media_id: row.id, timestamp_ms: frame.timestamp_ms, ...(frame.auto ? { auto: true } : {}) })));
  const auto = await autoFrames;
  const finding = (auto?.items ?? []).filter(item => autoFramesActive(item.status));
  const next_actions: NextAction[] = [];
  const own = finding.find(item => item.job_id);
  if (own) next_actions.push({ tool: 'wait_for_job', arguments: { job_id: own.job_id }, why: `Good frames are still being found in ${name}'s video; wait, then open the person again to see the new frames (marked auto).` });
  if (frames.length + (photos?.length ?? 0) > 1) next_actions.push({ tool: 'contact_sheet', arguments: { candidate_id: input.candidate_id, ...(input.workspace_id ? { workspace_id: input.workspace_id } : {}) }, why: `Compare all of ${name}'s photos and frames.` });
  return { summary: `${name}: ${candidate.facts.age_or_range ?? 'age not provided'}, ${candidate.facts.city ?? 'city not provided'}. ${photos?.length ?? 0} photo${photos?.length === 1 ? '' : 's'}, ${frames.length} frame${frames.length === 1 ? '' : 's'}${image ? '' : ', no picture available'}${finding.length ? '; good frames are still being found in the video' : ''}.`,
    person: { candidate_id: candidate.id, ...facts(candidate.facts), height: candidate.facts.height_measurements ?? 'Not provided', skills: candidate.facts.skills_experience ?? 'Not provided',
      classification: candidate.facts.classification ?? 'Not provided', reviewed: candidate.review_status === 'reviewed', possible_duplicate: candidate.possible_duplicate, row_version: candidate.row_version },
    profile: profileFields,
    in_project: poolRow ? { workspace_candidate_id: poolRow.id, picture_chosen: poolRow.media_selection_state === 'pinned',
      ...(poolRow.media_selection_state === 'pinned' ? {} : { framing: 'not_chosen' as const, framing_note: 'No picture is chosen for this presentation yet; the picture shown is from the library. Choose one with set_picture.' }) } : null,
    picture: picture ? { ...picture } : null,
    photos: (photos ?? []).map(row => ({ photo_id: row.id, asset_id: row.asset_id, cover: row.cover })),
    tapes: (media ?? []).map(row => { const run = auto?.items.find(item => item.candidate_media_id === row.id);
      return { candidate_media_id: row.id, frames: row.available_frames.length, languages: row.languages ?? [], ...(run ? { auto_frames: run.status } : {}) }; }),
    frames: frames.slice(0, 40),
    image: image ? { ...image, caption: `${name}${picture ? ` (${picture.kind})` : ''}` } : null,
    next_actions };
}

/** One labelled grid image: the people in a lane (optionally one role), a list of people, or one person's photos and frames. */
export async function contactSheet(ctx: JourneyContext, input: { workspace_id?: string; lane?: string; role_id?: string; candidate_ids?: string[]; candidate_id?: string }) {
  const modes = [input.candidate_id, input.candidate_ids?.length, input.lane || input.role_id].filter(Boolean).length;
  if (modes !== 1) invalid('Choose one: candidate_id (one person\'s pictures), candidate_ids (several people), or lane/role_id (people cast in the workspace).');
  interface Entry { label: number; title: string; detail: Record<string, unknown>; picture: Picture | null }
  let entries: Omit<Entry, 'label'>[]; let total: number; let title: string;
  if (input.candidate_id) {
    const [candidate, photos, media] = await Promise.all([ctx.call<Candidate>('get_candidate', { candidate_id: input.candidate_id }).then(result => result.data),
      optional(listUnpaged<Photo>(ctx.call, 'list_candidate_photos', { candidate_id: input.candidate_id }, 20)),
      optional(listAll<Media>(ctx.call, 'get_candidate_media', { candidate_id: input.candidate_id }, 10))]);
    const pictures = [...(photos ?? []).map(row => ({ title: `Photo ${row.position}${row.cover ? ' (cover)' : ''}`, detail: { kind: 'photo', photo_id: row.id, asset_id: row.asset_id },
      picture: { kind: 'photo' as const, asset_id: row.thumb_asset_id || row.asset_id } })),
      ...(media ?? []).flatMap(row => row.available_frames.map(frame => ({ title: `Frame at ${(frame.timestamp_ms / 1000).toFixed(1)}s`,
        detail: { kind: 'frame', asset_id: frame.asset_id, candidate_media_id: row.id, timestamp_ms: frame.timestamp_ms }, picture: { kind: 'frame' as const, asset_id: frame.asset_id } })))];
    total = pictures.length; entries = pictures.slice(0, 16); title = `${personName(candidate.facts)}: photos and frames`;
  } else if (input.candidate_ids?.length) {
    if (input.candidate_ids.length > 16) invalid('A contact sheet holds up to 16 people.');
    const pool = input.workspace_id ? await optional(listAll<PoolRow>(ctx.call, 'list_workspace_candidates', { workspace_id: input.workspace_id }, 1000)) : null;
    const framing = await framingFor(ctx, input.workspace_id, input.candidate_ids.map(id => pool?.find(row => row.candidate_id === id)));
    // Cycle 15: the person and their picture are read together, 8 people at a time (read-only calls).
    entries = await mapLimit(input.candidate_ids, 8, async id => {
      const [candidate, picture] = await Promise.all([ctx.call<Candidate>('get_candidate', { candidate_id: id }).then(result => result.data),
        pictureOf(ctx, id, pool?.find(row => row.candidate_id === id), framing)]);
      return { title: personName(candidate.facts), detail: { candidate_id: id, age: candidate.facts.age_or_range ?? 'Not provided' }, picture };
    });
    total = entries.length; title = 'People';
  } else {
    if (!input.workspace_id) invalid('A lane or role needs its workspace_id.');
    const lane: Lane = input.lane === undefined ? 'shortlist' : parseLane(input.lane);
    const [assignments, pool, roles] = await Promise.all([listAll<Assignment>(ctx.call, 'list_assignments', { workspace_id: input.workspace_id, output_type: lane }, 1000),
      listAll<PoolRow>(ctx.call, 'list_workspace_candidates', { workspace_id: input.workspace_id }, 1000),
      listAll<Role>(ctx.call, 'list_roles', { workspace_id: input.workspace_id })]);
    const chosenRoles = roles.filter(role => !role.archived && (!input.role_id || role.id === input.role_id));
    if (input.role_id && !chosenRoles.length) invalid('That role is not in this workspace.');
    const slots = new Map<string, { slot: Slot; role: Role }>();
    // Cycle 15 (B3): the roles' slots are read together (4 at a time), not one role after another.
    const slotLists = await mapLimit(chosenRoles, 4, role => listAll<Slot>(ctx.call, 'list_slots', { role_id: role.id }));
    chosenRoles.forEach((role, index) => { for (const slot of slotLists[index]) if (!slot.archived) slots.set(slot.id, { slot, role }); });
    const rows = assignments.filter(row => slots.has(row.slot_id));
    total = rows.length;
    const framing = await framingFor(ctx, input.workspace_id, rows.slice(0, 16).map(row => pool.find(item => item.id === row.workspace_candidate_id)));
    entries = await mapLimit(rows.slice(0, 16), 8, async row => {
      const poolRow = pool.find(item => item.id === row.workspace_candidate_id);
      const [candidate, picture] = poolRow ? await Promise.all([ctx.call<Candidate>('get_candidate', { candidate_id: poolRow.candidate_id }).then(result => result.data),
        pictureOf(ctx, poolRow.candidate_id, poolRow, framing)]) : [null, null];
      const place = slots.get(row.slot_id)!;
      return { title: candidate ? personName(candidate.facts) : 'Not provided', detail: { candidate_id: poolRow?.candidate_id ?? null, assignment_id: row.id,
        role: place.role.name, role_id: place.role.id, slot: place.slot.label, slot_id: place.slot.id, position: row.final_included ? row.position : null, in_shortlist: row.shortlist_included, in_final: row.final_included },
        picture };
    });
    title = `${LANE_NAME[lane]}${input.role_id ? `: ${chosenRoles[0].name}` : ''}`;
  }
  if (!entries.length) return { summary: `${title}: nobody to show.`, title, legend: [], shown: 0, total, image: null, next_actions: [] as NextAction[] };
  const numbered: Entry[] = entries.map((entry, index) => ({ ...entry, label: index + 1 }));
  const bytes = await mapLimit(numbered, 8, entry => bytesOf(ctx, entry.picture));
  const image = await drawSheet(numbered.map((entry, index) => ({ label: entry.label, bytes: bytes[index], crop: entry.picture?.crop ?? null })));
  const legend: Record<string, unknown>[] = numbered.map((entry, index) => ({ number: entry.label, title: entry.title, has_picture: Boolean(bytes[index]), ...entry.detail }));
  const next_actions: NextAction[] = legend.filter(row => typeof row.candidate_id === 'string').slice(0, 1)
    .map(row => ({ tool: 'view_person', arguments: { candidate_id: row.candidate_id as string, ...(input.workspace_id ? { workspace_id: input.workspace_id } : {}) }, why: `Open ${row.title}'s profile.` }));
  return { summary: `${title}: ${legend.length} shown${total > legend.length ? ` of ${total}` : ''}. ${legend.map(row => `${row.number}. ${row.title}`).join('; ')}`,
    title, legend, shown: legend.length, total, image: { ...image, caption: title }, next_actions };
}
