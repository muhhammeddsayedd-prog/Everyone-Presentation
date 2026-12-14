/** Synthetic live review presentations (cycle 12) for guest view tests: ids, names and text are synthetic only. */
import copiesRegistry from '../../packages/templates/versions/1.4.5/registry.json';
import fixedGridRegistry from '../../packages/templates/versions/1.4.6/registry.json';
import type { PresentationCopyContext } from '../../packages/domain/src/copies-types.ts';
import { slideWordingFields } from '../../packages/domain/src/casting-types.ts';
import type { LivePresentation, GuestVersionSlide } from '../../packages/domain/src/guest-types.ts';
import type { GuestPerson } from '../../packages/domain/src/person-feedback.ts';
import type { ReviewFields } from '../../packages/domain/src/review-types.ts';
import { presentationFixture, presentationRequirements } from './presentation.ts';

export const liveId = (n: number) => `60000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
/** Person keys are 32 base64url characters on a link. */
export const personKey = (n: number) => `pk${String(n).padStart(30, 'x')}`;
const fields = (name: string, age: string): ReviewFields => Object.fromEntries(slideWordingFields.map(key => [key, key === 'name_or_id' ? name : key === 'age_or_range' ? age : 'Not provided'])) as ReviewFields;
export const person = (key: string, overrides: Partial<GuestPerson> = {}): GuestPerson => ({ person_key: key, my_reaction: null, likes: 0, dislikes: 0, comment_count: 0, availability: null, ...overrides });

/** A 1.4.5 Cast Shortlist: cover, then three people on one slot (Main, Option, Option: one grid page), then one
 * person of a second role with no pinned portrait (their first frame is drawn), then the closing page.
 * Shaped exactly as the guest service sends it (m19/m44/m70): per-version role keys ('r' + first slide order) and
 * copies with masked ids ('c1', … and 'slot-' + first slide order of the slot). `template: '1.4.6'` gives the same
 * presentation on the 1.4.6 template. */
export function live145(options: { snapshot?: number; held?: boolean; visibility?: 'private' | 'shared'; people?: GuestPerson[]; names?: string[]; template?: '1.4.5' | '1.4.6'; copies?: PresentationCopyContext[] } = {}): LivePresentation {
  const registry = options.template === '1.4.6' ? fixedGridRegistry : copiesRegistry;
  const snapshot = liveId(options.snapshot ?? 1), series = liveId(100);
  const names = options.names ?? ['Synthetic Mona', 'Synthetic Lina', 'سلمى الاصطناعية', 'Synthetic Omar'];
  const cover: GuestVersionSlide = { id: liveId(200), version_id: snapshot, order: 0, kind: 'cover', person_key: null, role_label: null, role_category: null, slot_label: null, position: null,
    fields: null, requirements: null, frame_asset_ids: [], video_asset_id: null, logo_asset_id: null } as unknown as GuestVersionSlide;
  const candidate = (n: number, role: string, slot: string, position: 'main' | 'option', age: string): GuestVersionSlide => ({ ...cover, id: liveId(200 + n), order: n, kind: 'candidate',
    person_key: personKey(n), role_label: role, role_category: 'Synthetic category', slot_label: slot, position, fields: fields(names[n - 1], age), requirements: presentationRequirements(),
    frame_asset_ids: [liveId(300 + n)], video_asset_id: liveId(400 + n) } as unknown as GuestVersionSlide);
  const slides = [cover, candidate(1, 'Mother', 'Mother', 'main', '34'), candidate(2, 'Mother', 'Mother', 'option', '36'), candidate(3, 'Mother', 'Mother', 'option', '31'), candidate(4, 'Father', 'Father', 'main', '40')];
  const portrait = (n: number) => ({ asset_id: liveId(500 + n), source: 'photo' as const, width: 800, height: 1000, sha256: 'a'.repeat(64), focal: [500, 400] as [number, number], framing: 'pending' as const });
  const context = (n: number) => ({ role_note: null, slot_note: null, picture_state: n === 4 ? 'unset' as const : 'pinned' as const, portrait: n === 4 ? null : portrait(n) });
  return {
    id: snapshot, snapshot_id: snapshot, series_id: series, version_no: null, live: true, title: 'Synthetic Shortlist', output_type: 'shortlist', status: 'ready',
    created_at: '2026-12-05T10:00:00.000Z', updated_at: '2026-12-05T10:00:00.000Z', download_enabled: true,
    cover: { project_name: 'Synthetic Live Project', client_name: 'Synthetic Client', title: 'Synthetic Shortlist', output_type: 'shortlist', logo_asset_id: null, logo_placement: 'cover' },
    template_version: registry.version, template_content_hash: registry.content_sha256, slides,
    presentation: { cover_note: null, scenes: [], slides: [1, 2, 3, 4].map(context), copies: options.copies ?? [] }, presentation_role_keys: ['r1', 'r1', 'r1', 'r4'],
    held: options.held ?? false, feedback_visibility: options.visibility ?? 'private',
    people: options.people ?? [1, 2, 3, 4].map(n => person(personKey(n))),
  } as LivePresentation;
}

/** The 1.1.0 (legacy, non-editorial) live presentation: cover, one candidate with a key, one Pending slide. */
export function liveLegacy(options: { snapshot?: string; people?: GuestPerson[]; download?: boolean; held?: boolean; frames?: 0 | 1 | 2 } = {}): LivePresentation {
  const fixture = presentationFixture({ frames: options.frames ?? 0 }); const snapshot = options.snapshot ?? fixture.version_id;
  // Guest slides carry no internal ids, only the person key.
  const internal = ['assignment_id', 'candidate_id', 'role_id', 'slot_id', 'candidate_media_id', 'provisional', 'review_status', 'frames'];
  const slides = fixture.slides.map(slide => ({ ...Object.fromEntries(Object.entries(slide).filter(([key]) => !internal.includes(key))), version_id: snapshot,
    person_key: slide.kind === 'candidate' ? personKey(slide.order) : null })) as unknown as GuestVersionSlide[];
  return { id: snapshot, snapshot_id: snapshot, series_id: fixture.series_id, version_no: null, live: true, title: fixture.cover.title, cover: fixture.cover, output_type: 'selection',
    template_version: '1.1.0', template_content_hash: fixture.template.content_sha256, status: 'ready', slides, created_at: fixture.created_at, updated_at: fixture.created_at,
    download_enabled: options.download ?? true, held: options.held ?? false, feedback_visibility: 'private',
    people: options.people ?? [person(personKey(1))] } as LivePresentation;
}
