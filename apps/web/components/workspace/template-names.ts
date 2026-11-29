/** The template new series use once a Studio manager selects it in Settings (release step, never a migration):
 * Everyone Film Editorial 1.4.2, the 1.4.1 layout (name, age and height under each portrait) with an optional agency
 * logo lower left on the cover. Series and saved versions made with earlier templates (1.4.1, 1.4.0, 1.3.0...) keep
 * them and stay readable. 1.4.3: 1.4.2 with every portrait framed to the same face size and eye line (selectable for a
 * series; not yet the Studio default). */
export const CURRENT_TEMPLATE = '1.4.2';
export const isCurrentTemplate = (version: string | null | undefined) => version === CURRENT_TEMPLATE;
/** Templates an existing series can still generate new versions with: 1.4.3, 1.4.2, 1.4.1, 1.4.0 and the frame-based 1.3.0 (no conversion). */
export const GENERATION_TEMPLATES: readonly string[] = ['1.4.3', '1.4.2', '1.4.1', '1.4.0', '1.3.0'];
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
