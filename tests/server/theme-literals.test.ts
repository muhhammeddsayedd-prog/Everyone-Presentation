import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-expect-error -- plain ES module tool without type declarations
import { countLiterals, readBaseline, regressions, undeclaredLightTokens } from '../../tools/theme-literals.mjs';

// Light / dark guardrail (owner 2026-12-06): stylesheets may not add literal colours (they would not follow the theme),
// and every token the light theme changes must exist in the dark block that forced-dark areas reuse.
test('no stylesheet adds literal colours beyond the committed baseline', () => {
  const counts = countLiterals() as Record<string, number>;
  assert.deepEqual(regressions(counts, readBaseline()), [], 'Use a theme token (styles/theme.css), or lower the baseline with `node tools/theme-literals.mjs --write` after removing literals.');
});

test('every light token is declared in the dark block', () => {
  assert.deepEqual(undeclaredLightTokens(), []);
});
