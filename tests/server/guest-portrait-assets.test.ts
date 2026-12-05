import test from 'node:test';
import assert from 'node:assert/strict';
import { guestSlideAssetIds } from '../../apps/web/components/presentation/guest-assets.ts';
import { editorialTemplateOf } from '../../apps/web/components/presentation/editorial.ts';
import copiesRegistry from '../../packages/templates/versions/1.4.5/registry.json' with { type: 'json' };
import gridRegistry from '../../packages/templates/versions/1.4.4/registry.json' with { type: 'json' };
import framedRegistry from '../../packages/templates/versions/1.4.3/registry.json' with { type: 'json' };
import slotRegistry from '../../packages/templates/versions/1.3.0/registry.json' with { type: 'json' };
import type { ExternalPresentationVersion } from '../../packages/domain/src/guest-types.ts';
import type { GuestVersionSlide } from '../../packages/domain/src/guest-types.ts';

const slide = (order: number, kind: GuestVersionSlide['kind'], frame: string | null, role = 'Lead'): GuestVersionSlide => ({
  id: `slide-${order}`, order, kind, role_label: kind === 'cover' ? null : role, slot_label: kind === 'cover' ? null : `Slot ${order}`,
  frame_asset_ids: frame ? [frame] : [], logo_asset_id: null, video_asset_id: null,
} as unknown as GuestVersionSlide);

/** A 1.4.5 guest version: cover + three people in one role (each with a framed portrait) + one person in another role. */
function version(template: { key: string; version: string; content_sha256: string }): ExternalPresentationVersion {
  return {
    id: 'version-1', series_id: 'series-1', version_no: 1, title: 'Synthetic', output_type: 'shortlist', status: 'ready', created_at: '2026-12-05T00:00:00Z',
    download_enabled: true, template_version: template.version, template_content_hash: template.content_sha256,
    cover: { project_name: 'Synthetic project', client_name: null, title: 'Synthetic', output_type: 'shortlist', logo_asset_id: null, logo_placement: 'cover', agency_logo_asset_id: null },
    slides: [slide(0, 'cover', null), slide(1, 'candidate', 'frame-a'), slide(2, 'candidate', 'frame-b'), slide(3, 'candidate', 'frame-c'), slide(4, 'candidate', 'frame-d', 'Friend')],
    presentation_role_keys: ['role-lead', 'role-lead', 'role-lead', 'role-friend'],
    presentation: { slides: [{ portrait: { asset_id: 'portrait-a' } }, { portrait: { asset_id: 'portrait-b' } }, { portrait: { asset_id: 'portrait-c' } }, { portrait: { asset_id: 'portrait-d' } }] },
  } as unknown as ExternalPresentationVersion;
}

test('1.4.4 and 1.4.5 are registered with role portrait pages (guest pages load every portrait of the role)', () => {
  for (const registry of [copiesRegistry, gridRegistry, framedRegistry]) assert.equal(editorialTemplateOf(registry)?.rolePortraits, true, registry.version);
  assert.equal(editorialTemplateOf(slotRegistry)?.rolePortraits, false);
});

test('a 1.4.5 guest portrait page with three people requests all three portraits and nobody from another role', () => {
  const v = version(copiesRegistry); const template = editorialTemplateOf(copiesRegistry);
  const ids = guestSlideAssetIds(v, v.slides[2], template);
  for (const id of ['portrait-a', 'portrait-b', 'portrait-c', 'frame-b']) assert.ok(ids.includes(id), id);
  assert.ok(!ids.includes('portrait-d') && !ids.includes('frame-d'));
  assert.equal(new Set(ids).size, ids.length);
});

test('without a portrait the person falls back to their first frame; 1.3.0 keeps its slot rule', () => {
  const v = version(copiesRegistry); (v.presentation!.slides[1] as { portrait?: unknown }).portrait = undefined;
  assert.ok(guestSlideAssetIds(v, v.slides[1], editorialTemplateOf(copiesRegistry)).includes('frame-b'));
  const old = version(slotRegistry);
  assert.deepEqual(guestSlideAssetIds(old, old.slides[1], editorialTemplateOf(slotRegistry)), ['frame-a']);
});
