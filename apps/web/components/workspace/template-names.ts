/** The only layout the app offers (owner decision 2026-11-29): Everyone Film Editorial 1.4.3 — the 1.4.2 layout (name,
 * age and height under each portrait; client logo and optional agency logo on the cover) with every portrait framed
 * to the same face size and eye line. New series use it (Studio default); series and saved versions made with earlier
 * templates keep them and stay readable, and new versions are made in a 1.4.3 series. */
export const CURRENT_TEMPLATE = '1.4.3';
export const isCurrentTemplate = (version: string | null | undefined) => version === CURRENT_TEMPLATE;
/** Series that can still generate new versions: 1.4.3 only. Earlier series stay readable (no conversion). */
export const GENERATION_TEMPLATES: readonly string[] = ['1.4.3'];
/** Templates that draw the agency logo (lower left on the cover). */
export const drawsAgencyLogo = (version: string | null | undefined) => version === '1.4.2' || version === '1.4.3';
export const isGenerationTemplate = (version: string | null | undefined) => typeof version === 'string' && GENERATION_TEMPLATES.includes(version);
/** Templates whose pages are the Floward portrait layout (archive photos, scenes, notes). */
export const isPortraitTemplate = (version: string | null | undefined) => version === '1.4.3' || version === '1.4.2' || version === '1.4.1' || version === '1.4.0';
/** Display names for registered presentation templates. */
export const templateName = (version: string) => version === '1.4.3' ? 'Everyone Film Editorial 1.4.3'
  : version === '1.4.2' ? 'Everyone Film Editorial 1.4.2'
  : version === '1.4.1' ? 'Everyone Film Editorial 1.4.1 (no agency logo)'
  : version === '1.4.0' ? 'Everyone Film Editorial 1.4.0 (no captions)'
  : version === '1.3.0' ? 'Everyone Film Editorial 1.3.0 (earlier template)'
  : version === '1.2.0' ? 'Everyone Film Editorial 1.2.0 (earlier template)' : `Everyone Casting ${version} (earlier template)`;
export const isEditorialVersion = (version: string): version is '1.2.0' | '1.3.0' | '1.4.0' | '1.4.1' | '1.4.2' | '1.4.3' => version === '1.2.0' || version === '1.3.0' || version === '1.4.0' || version === '1.4.1' || version === '1.4.2' || version === '1.4.3';
