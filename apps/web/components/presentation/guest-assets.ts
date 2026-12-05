import type { VersionSlide } from '../../../../packages/domain/src/presentation-types';
import type { ExternalPresentationVersion } from '../../../../packages/domain/src/guest-types';

/** What the guest editorial page needs to know about the version's template. */
export interface GuestTemplateTraits { version: string; rolePortraits: boolean }

/** Every image a guest page for `slide` draws: logos, this slide's frames, and (by template) the other people the page
 * shows beside it — the rest of the slot in 1.3.0, everyone's portrait in the role for templates with role portrait
 * pages (1.4.0 and later). Without the others' images their pictures would fail to load. */
export function guestSlideAssetIds(version: ExternalPresentationVersion, slide: VersionSlide, template: GuestTemplateTraits | null): string[] {
  const ids = [
    ...slide.logo_asset_id ? [slide.logo_asset_id] : [],
    ...slide.kind === 'cover' && version.cover.agency_logo_asset_id ? [version.cover.agency_logo_asset_id] : [],
    ...slide.frame_asset_ids,
  ];
  if (template?.version === '1.3.0' && slide.kind === 'candidate')
    ids.push(...version.slides.filter(item => item.kind === 'candidate' && item.role_label === slide.role_label && item.slot_label === slide.slot_label).flatMap(item => item.frame_asset_ids.slice(0, 1)));
  if (template?.rolePortraits) {
    const keys = version.presentation_role_keys, own = keys?.[slide.order - 1];
    ids.push(...version.slides.flatMap((item, n) => n > 0 && keys?.[n - 1] === own
      ? [version.presentation?.slides[n - 1]?.portrait?.asset_id ?? item.frame_asset_ids[0]].filter((id): id is string => Boolean(id)) : []));
  }
  return [...new Set(ids)];
}
