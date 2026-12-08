// Light / dark guardrail (owner 2026-12-06). Counts the colours each stylesheet writes literally instead of through a
// theme token: hex, rgb()/rgba()/hsl(), white/black, and the fixed brand tokens (--brand-white, --brand-black,
// --bi-ink*) that never change with the theme. A literal is not wrong in itself (paper panels, photos, slides and the
// forced-dark areas use them on purpose), but a new one is how light mode quietly breaks. The committed baseline
// (tools/theme-literals.baseline.json) may only go down. Usage: node tools/theme-literals.mjs [--write]
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const styles = path.join(root, 'apps/web/app');
const baselineFile = path.join(root, 'tools/theme-literals.baseline.json');
// Token files define the palettes; the sign-in stage and guest theatre are dark in both themes by design.
const EXEMPT = new Set(['tokens.css', 'styles/bi/latest.tokens.css', 'styles/theme.css', 'styles/theme-light.css', 'styles/sign-in.css', 'guest.css']);
const LITERAL = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(|\b(?:white|black)\b(?!-)|var\(--(?:brand-white|brand-black|bi-ink(?:-2|-3)?)\)/giu;

function cssFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? cssFiles(full) : entry.name.endsWith('.css') ? [full] : [];
  });
}

/** Literal colours per file, ignoring comments and var() fallbacks (those only apply when a token is missing). */
export function countLiterals() {
  const counts = {};
  for (const file of cssFiles(styles)) {
    const name = path.relative(styles, file).split(path.sep).join('/');
    if (EXEMPT.has(name)) continue;
    const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '')
      .replace(/var\(--[\w-]+,\s*(?:[^()]|\([^()]*\))*\)/gu, match => match.slice(0, match.indexOf(',')) + ')');
    const count = (text.match(LITERAL) ?? []).length;
    if (count) counts[name] = count;
  }
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
}

export function readBaseline() { return JSON.parse(readFileSync(baselineFile, 'utf8')); }

/** Files whose count went up (or new files with literals), as [file, baseline, now]. */
export function regressions(counts = countLiterals(), baseline = readBaseline()) {
  return Object.entries(counts).filter(([file, now]) => now > (baseline[file] ?? 0)).map(([file, now]) => [file, baseline[file] ?? 0, now]);
}

/** Every token the light theme sets must also be declared in the dark block (which the forced-dark areas reuse). */
export function undeclaredLightTokens() {
  const theme = readFileSync(path.join(styles, 'styles/theme.css'), 'utf8');
  const block = selector => { const start = theme.indexOf(selector); const open = theme.indexOf('{', start); return theme.slice(open, theme.indexOf('\n}', open)); };
  const names = text => new Set([...text.matchAll(/^\s*(--[\w-]+)\s*:/gmu)].map(match => match[1]));
  const dark = names(block(':root, .theme-dark'));
  return [...names(block(':root[data-theme="light"] {'))].filter(name => !dark.has(name));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const counts = countLiterals();
  if (process.argv.includes('--write')) { writeFileSync(baselineFile, `${JSON.stringify(counts, null, 2)}\n`); console.log(`Baseline written: ${Object.values(counts).reduce((a, b) => a + b, 0)} literals.`); }
  else {
    const worse = regressions(counts); const missing = undeclaredLightTokens();
    for (const [file, before, now] of worse) console.error(`${file}: ${before} → ${now} literal colours (use a theme token)`);
    for (const name of missing) console.error(`${name} is set for light but not declared in the dark block`);
    process.exitCode = worse.length || missing.length ? 1 : 0;
    if (!process.exitCode) console.log('Theme literals: no regressions.');
  }
}
