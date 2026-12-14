/** Cycle 12: feedback anchored to people (Like / Dislike, threaded comments, availability) on live review links. */
import { DomainError, type Page } from './types.ts';
import { guestIdentifier, guestInteger, guestProjected, guestRecord, guestResponseInvalid, guestText, guestTimestamp } from './guest.ts';

export type GuestReaction = 'like' | 'dislike';
export type AvailabilityStatus = 'requested' | 'available' | 'not_available' | 'checking';
export type FeedbackVisibility = 'private' | 'shared';
export interface Availability { status: AvailabilityStatus; note: string | null; requested_at: string; answered_at: string | null; row_version: number }
/** What a guest sees about one person: their own reaction, visible counts and the availability answer. */
export interface GuestPerson { person_key: string; my_reaction: GuestReaction | null; likes: number; dislikes: number; comment_count: number; availability: Availability | null }
export interface PersonComment {
  id: string; person_key: string; snapshot_id: string; parent_comment_id: string | null; author_display_name: string; company: string | null;
  from_team: boolean; own: boolean; body: string; row_version: number; created_at: string; updated_at: string;
}
export interface PersonFeedbackPage { snapshot_id: string; comments: PersonComment[]; people: GuestPerson[]; page: Page }
export interface PersonFeedbackOptions { cursor?: string; limit?: number }
export interface PersonCommentCreate { body: string; parent_comment_id?: string | null }
export interface PersonCommentPatch { body: string; row_version: number }
export interface AvailabilityResult { person_key: string; availability: Availability }

/** Staff view: everything said about each person in a lane, across snapshots. */
export interface StaffAvailability extends Availability { request_count: number; answered_by: string | null }
export interface StaffPerson {
  assignment_id: string; likes: number; dislikes: number; old_maybe: number;
  reactions: { name: string; value: string; link_label: string | null; updated_at: string }[];
  comment_count: number; unresolved_count: number; my_pick: GuestReaction | null; picks: { name: string; value: GuestReaction }[]; availability: StaffAvailability | null;
}
export interface StaffPersonComment {
  id: string; assignment_id: string; snapshot_id: string; snapshot_kind: 'live' | 'rendered' | null; version_no: number | null; from_earlier_snapshot: boolean;
  parent_comment_id: string | null; author_display_name: string; company: string | null; from_team: boolean; own: boolean;
  visibility: 'internal' | 'external'; link_id: string | null; link_label: string | null; body: string; resolved: boolean; row_version: number; created_at: string; updated_at: string;
}
export interface StaffPersonFeedback { series_id: string; latest_snapshot_id: string | null; comments: StaffPersonComment[]; people: StaffPerson[]; page: Page }
export interface StaffPersonFeedbackOptions { assignment_id?: string; cursor?: string; limit?: number }
export interface StaffPersonCommentCreate { assignment_id: string; body: string; visibility?: 'internal' | 'external'; parent_comment_id?: string | null }
export interface StaffPickSet { assignment_id: string; value: GuestReaction | null }
export interface AvailabilityAnswer { assignment_id: string; status: Exclude<AvailabilityStatus, 'requested'>; note?: string | null; row_version?: number }
export interface ReviewLinkHold { held: boolean; row_version: number }

function invalid(): never { throw new DomainError('VALIDATION_FAILED', 'Review data does not match the supported contract.', 400); }
const projected = <T>(response: string, action: () => T): T => guestProjected(response, action);
const isKey = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{32}$/u.test(value);
export function parsePersonKey(value: unknown): string { if (!isKey(value)) invalid(); return value; }
const count = (value: unknown) => guestInteger(value, 0);
const nullableText = (value: unknown, maximum = 10000) => value === null ? null : guestText(value, maximum);
const nullableId = (value: unknown) => value === null ? null : guestIdentifier(value);
const nullableTime = (value: unknown) => value === null ? null : guestTimestamp(value);
function bool(value: unknown): boolean { if (typeof value !== 'boolean') invalid(); return value; }
function list(value: unknown, maximum: number): unknown[] { if (!Array.isArray(value) || value.length > maximum) invalid(); return value as unknown[]; }
function page(value: unknown): Page { const row = guestRecord(value, ['next_cursor']); return { next_cursor: row.next_cursor === null ? null : guestText(row.next_cursor, 200, true) }; }
const CURSOR = /^[0-9]{13}\|[a-f0-9-]{36}$/u;

// Requests ------------------------------------------------------------------------------------------------------------
export function parseGuestReaction(value: unknown): { value: GuestReaction | null } {
  const row = guestRecord(value, ['value']); if (row.value !== null && row.value !== 'like' && row.value !== 'dislike') invalid();
  return { value: row.value as GuestReaction | null };
}
export function parsePersonCommentCreate(value: unknown): PersonCommentCreate {
  const row = guestRecord(value, ['body', 'parent_comment_id'], ['body']);
  return { body: guestText(row.body, 2000, true).trim(), ...(Object.hasOwn(row, 'parent_comment_id') ? { parent_comment_id: nullableId(row.parent_comment_id) } : {}) };
}
export function parsePersonCommentPatch(value: unknown): PersonCommentPatch {
  const row = guestRecord(value, ['body', 'row_version']); return { body: guestText(row.body, 2000, true).trim(), row_version: guestInteger(row.row_version) };
}
export function parsePersonFeedbackOptions(value: unknown = {}): PersonFeedbackOptions {
  const row = guestRecord(value, ['cursor', 'limit'], []);
  if (Object.hasOwn(row, 'cursor') && (typeof row.cursor !== 'string' || !CURSOR.test(row.cursor))) invalid();
  return { ...(Object.hasOwn(row, 'cursor') ? { cursor: row.cursor as string } : {}), ...(Object.hasOwn(row, 'limit') ? { limit: guestInteger(row.limit, 1, 200) } : {}) };
}
export function parseStaffPersonFeedbackOptions(value: unknown = {}): StaffPersonFeedbackOptions {
  const row = guestRecord(value, ['assignment_id', 'cursor', 'limit'], []);
  return { ...parsePersonFeedbackOptions({ ...(Object.hasOwn(row, 'cursor') ? { cursor: row.cursor } : {}), ...(Object.hasOwn(row, 'limit') ? { limit: row.limit } : {}) }),
    ...(Object.hasOwn(row, 'assignment_id') ? { assignment_id: guestIdentifier(row.assignment_id) } : {}) };
}
export function parseStaffPersonCommentCreate(value: unknown): StaffPersonCommentCreate {
  const row = guestRecord(value, ['assignment_id', 'body', 'visibility', 'parent_comment_id'], ['assignment_id', 'body']);
  if (Object.hasOwn(row, 'visibility') && row.visibility !== 'internal' && row.visibility !== 'external') invalid();
  return { assignment_id: guestIdentifier(row.assignment_id), body: guestText(row.body, 2000, true).trim(),
    ...(Object.hasOwn(row, 'visibility') ? { visibility: row.visibility as 'internal' | 'external' } : {}),
    ...(Object.hasOwn(row, 'parent_comment_id') ? { parent_comment_id: nullableId(row.parent_comment_id) } : {}) };
}
export function parseStaffPickSet(value: unknown): StaffPickSet {
  const row = guestRecord(value, ['assignment_id', 'value']); if (row.value !== null && row.value !== 'like' && row.value !== 'dislike') invalid();
  return { assignment_id: guestIdentifier(row.assignment_id), value: row.value as GuestReaction | null };
}
export function parseAvailabilityAnswer(value: unknown): AvailabilityAnswer {
  const row = guestRecord(value, ['assignment_id', 'status', 'note', 'row_version'], ['assignment_id', 'status']);
  if (!['available', 'not_available', 'checking'].includes(row.status as string)) invalid();
  return { assignment_id: guestIdentifier(row.assignment_id), status: row.status as AvailabilityAnswer['status'],
    ...(Object.hasOwn(row, 'note') ? { note: nullableText(row.note, 1000) } : {}), ...(Object.hasOwn(row, 'row_version') ? { row_version: guestInteger(row.row_version) } : {}) };
}
export function parseReviewLinkHold(value: unknown): ReviewLinkHold {
  const row = guestRecord(value, ['held', 'row_version']); return { held: bool(row.held), row_version: guestInteger(row.row_version) };
}
/** The browser's reviewer secret (kept per lane in the browser): 32 random bytes, base64url. Only its digest leaves the web server. */
export function parseReviewerSecret(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/u.test(value)) throw new DomainError('INVALID_REQUEST', 'Use the supported reviewer key.', 400);
  return value;
}

// Responses -----------------------------------------------------------------------------------------------------------
export function availabilityDto(value: unknown): Availability {
  const row = guestRecord(value, ['status', 'note', 'requested_at', 'answered_at', 'row_version']);
  if (!['requested', 'available', 'not_available', 'checking'].includes(row.status as string)) invalid();
  return { status: row.status as AvailabilityStatus, note: nullableText(row.note, 1000), requested_at: guestTimestamp(row.requested_at), answered_at: nullableTime(row.answered_at), row_version: guestInteger(row.row_version) };
}
function staffAvailability(value: unknown): StaffAvailability {
  const row = guestRecord(value, ['status', 'note', 'requested_at', 'answered_at', 'row_version', 'request_count', 'answered_by']);
  const { request_count, answered_by, ...rest } = row;
  return { ...availabilityDto(rest), request_count: guestInteger(request_count, 1), answered_by: nullableText(answered_by, 200) };
}
export function guestPersonDto(value: unknown): GuestPerson {
  return projected('guestPersonDto', () => {
    const row = guestRecord(value, ['person_key', 'my_reaction', 'likes', 'dislikes', 'comment_count', 'availability']);
    if (row.my_reaction !== null && row.my_reaction !== 'like' && row.my_reaction !== 'dislike') invalid();
    return { person_key: parsePersonKey(row.person_key), my_reaction: row.my_reaction as GuestReaction | null, likes: count(row.likes), dislikes: count(row.dislikes),
      comment_count: count(row.comment_count), availability: row.availability === null ? null : availabilityDto(row.availability) };
  });
}
export function guestPeopleDto(value: unknown): GuestPerson[] {
  const people = list(value, 1000).map(guestPersonDto); if (new Set(people.map(person => person.person_key)).size !== people.length) guestResponseInvalid(); return people;
}
export function personCommentDto(value: unknown): PersonComment {
  return projected('personCommentDto', () => {
    const row = guestRecord(value, ['id', 'person_key', 'snapshot_id', 'parent_comment_id', 'author_display_name', 'company', 'from_team', 'own', 'body', 'row_version', 'created_at', 'updated_at']);
    return { id: guestIdentifier(row.id), person_key: parsePersonKey(row.person_key), snapshot_id: guestIdentifier(row.snapshot_id), parent_comment_id: nullableId(row.parent_comment_id),
      author_display_name: guestText(row.author_display_name, 200, true), company: nullableText(row.company, 160), from_team: bool(row.from_team), own: bool(row.own),
      body: guestText(row.body, 10000, true), row_version: guestInteger(row.row_version), created_at: guestTimestamp(row.created_at), updated_at: guestTimestamp(row.updated_at) };
  });
}
export function personFeedbackPageDto(value: unknown): PersonFeedbackPage {
  return projected('personFeedbackPageDto', () => {
    const row = guestRecord(value, ['snapshot_id', 'comments', 'people', 'page']);
    const comments = list(row.comments, 200).map(personCommentDto); if (new Set(comments.map(item => item.id)).size !== comments.length) invalid();
    return { snapshot_id: guestIdentifier(row.snapshot_id), comments, people: guestPeopleDto(row.people), page: page(row.page) };
  });
}
export function availabilityResultDto(value: unknown): AvailabilityResult {
  return projected('availabilityResultDto', () => { const row = guestRecord(value, ['person_key', 'availability']); return { person_key: parsePersonKey(row.person_key), availability: availabilityDto(row.availability) }; });
}
export function staffPersonCommentDto(value: unknown): StaffPersonComment {
  return projected('staffPersonCommentDto', () => {
    const row = guestRecord(value, ['id', 'assignment_id', 'snapshot_id', 'snapshot_kind', 'version_no', 'from_earlier_snapshot', 'parent_comment_id', 'author_display_name', 'company', 'from_team', 'own',
      'visibility', 'link_id', 'link_label', 'body', 'resolved', 'row_version', 'created_at', 'updated_at'],
      ['id', 'assignment_id', 'snapshot_id', 'parent_comment_id', 'author_display_name', 'from_team', 'own', 'visibility', 'link_id', 'body', 'resolved', 'row_version', 'created_at', 'updated_at']);
    if (row.visibility !== 'internal' && row.visibility !== 'external') invalid();
    const kind = row.snapshot_kind ?? null; if (kind !== null && kind !== 'live' && kind !== 'rendered') invalid();
    return { id: guestIdentifier(row.id), assignment_id: guestIdentifier(row.assignment_id), snapshot_id: guestIdentifier(row.snapshot_id), snapshot_kind: kind as StaffPersonComment['snapshot_kind'],
      version_no: row.version_no === undefined || row.version_no === null ? null : guestInteger(row.version_no), from_earlier_snapshot: row.from_earlier_snapshot === undefined ? false : bool(row.from_earlier_snapshot),
      parent_comment_id: nullableId(row.parent_comment_id), author_display_name: guestText(row.author_display_name, 200, true), company: row.company === undefined ? null : nullableText(row.company, 160),
      from_team: bool(row.from_team), own: bool(row.own), visibility: row.visibility, link_id: nullableId(row.link_id), link_label: row.link_label === undefined ? null : nullableText(row.link_label, 160),
      body: guestText(row.body, 10000, true), resolved: bool(row.resolved), row_version: guestInteger(row.row_version), created_at: guestTimestamp(row.created_at), updated_at: guestTimestamp(row.updated_at) };
  });
}
function staffPerson(value: unknown): StaffPerson {
  const row = guestRecord(value, ['assignment_id', 'likes', 'dislikes', 'old_maybe', 'reactions', 'comment_count', 'unresolved_count', 'my_pick', 'picks', 'availability']);
  if (row.my_pick !== null && row.my_pick !== 'like' && row.my_pick !== 'dislike') invalid();
  return { assignment_id: guestIdentifier(row.assignment_id), likes: count(row.likes), dislikes: count(row.dislikes), old_maybe: count(row.old_maybe),
    reactions: list(row.reactions, 10000).map(item => { const r = guestRecord(item, ['name', 'value', 'link_label', 'updated_at']);
      if (!['like', 'dislike', 'maybe'].includes(r.value as string)) invalid();
      return { name: guestText(r.name, 200, true), value: r.value as string, link_label: nullableText(r.link_label, 160), updated_at: guestTimestamp(r.updated_at) }; }),
    comment_count: count(row.comment_count), unresolved_count: count(row.unresolved_count), my_pick: row.my_pick as GuestReaction | null,
    picks: list(row.picks, 1000).map(item => { const p = guestRecord(item, ['name', 'value']); if (p.value !== 'like' && p.value !== 'dislike') invalid(); return { name: guestText(p.name, 200, true), value: p.value as GuestReaction }; }),
    availability: row.availability === null ? null : staffAvailability(row.availability) };
}
export function staffPersonFeedbackDto(value: unknown): StaffPersonFeedback {
  return projected('staffPersonFeedbackDto', () => {
    const row = guestRecord(value, ['series_id', 'latest_snapshot_id', 'comments', 'people', 'page']);
    const comments = list(row.comments, 200).map(staffPersonCommentDto); if (new Set(comments.map(item => item.id)).size !== comments.length) invalid();
    return { series_id: guestIdentifier(row.series_id), latest_snapshot_id: nullableId(row.latest_snapshot_id), comments, people: list(row.people, 2000).map(staffPerson), page: page(row.page) };
  });
}
export function staffPickResultDto(value: unknown): StaffPickSet {
  return projected('staffPickResultDto', () => { const row = guestRecord(value, ['assignment_id', 'value']); if (row.value !== null && row.value !== 'like' && row.value !== 'dislike') invalid(); return { assignment_id: guestIdentifier(row.assignment_id), value: row.value as GuestReaction | null }; });
}
export function availabilityAnswerDto(value: unknown): { assignment_id: string; availability: StaffAvailability } {
  return projected('availabilityAnswerDto', () => { const row = guestRecord(value, ['assignment_id', 'availability']); return { assignment_id: guestIdentifier(row.assignment_id), availability: staffAvailability(row.availability) }; });
}
