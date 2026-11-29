import { APPEARANCE_PROMPT } from './appearance-v1.ts';

/** appearance-v2 (cycle 10): v1 plus three visible attributes (eye colour, hair style, visible piercings). */
export const APPEARANCE_PROMPT_V2_VERSION = 'appearance-v2';
const V2_RULES = `- eye_colour is the colour visible in this image only; use "unknown" when the eyes are small, shaded, closed, behind tinted glasses or the lighting is coloured. Coloured lenses may change it; describe what is visible.
- hair_style is the visible styling in this image (for example tied back, braids, fringe); use "unknown" when hair is covered or out of frame. It never implies culture, religion or origin.
- piercings means a piercing that is clearly visible in this image; "none" only when the ears, face and nose are clearly visible without one.
- Return only the strict JSON schema.`;
if (!APPEARANCE_PROMPT.endsWith('- Return only the strict JSON schema.')) throw new Error('appearance-v1 prompt ending changed');
export const APPEARANCE_PROMPT_V2 = APPEARANCE_PROMPT.slice(0, -'- Return only the strict JSON schema.'.length) + V2_RULES;
