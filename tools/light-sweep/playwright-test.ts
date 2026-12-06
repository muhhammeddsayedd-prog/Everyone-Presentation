// Light sweep wrapper (owner 2026-12-06): the sweep config maps '@playwright/test' here, so every existing e2e test runs
// in light mode with the contrast scanner installed. Findings are appended to $LIGHT_SWEEP_OUT/<test>.jsonl.
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test as base } from '../../node_modules/@playwright/test/index.js';
export * from '../../node_modules/@playwright/test/index.js';

const scanner = readFileSync(path.join(__dirname, 'contrast-scan.js'), 'utf8');
const out = process.env.LIGHT_SWEEP_OUT ?? 'test-results/light-sweep';

export const test = base.extend<{ lightSweep: void }>({
  lightSweep: [async ({ page }, use, info) => {
    mkdirSync(out, { recursive: true });
    const file = path.join(out, `${info.titlePath.join(' › ').replace(/[^\w.-]+/gu, '_').slice(0, 150)}.jsonl`);
    mkdirSync(path.join(out, 'crops'), { recursive: true });
    let shots = 0;
    await page.exposeFunction('__epsContrastReport', async (entry: { rect?: number[] }) => {
      let crop: string | null = null;
      // A crop around the element so each finding can be checked by eye (the first 40 per test).
      if (entry.rect && shots < 40) {
        shots += 1; crop = `${path.basename(file, '.jsonl').slice(0, 80)}-${shots}.png`;
        const [x, y, w, h] = entry.rect; const view = page.viewportSize() ?? { width: 1280, height: 720 };
        const left = Math.max(0, x - 60), top = Math.max(0, y - 40);
        const clip = { x: left, y: top, width: Math.max(1, Math.min(view.width - left, w + 120)), height: Math.max(1, Math.min(view.height - top, h + 80)) };
        await page.screenshot({ path: path.join(out, 'crops', crop), clip }).catch(() => { crop = null; });
      }
      appendFileSync(file, `${JSON.stringify({ test: info.title, file: path.basename(info.file), crop, ...entry })}\n`);
    });
    await page.addInitScript(() => { try { localStorage.setItem('eps.theme.v1', 'light'); } catch { /* opaque origin */ } });
    await page.addInitScript(scanner);
    await use();
    // LIGHT_SWEEP_SHOTS=1: also keep each test's last screen, for review by eye.
    if (process.env.LIGHT_SWEEP_SHOTS) { mkdirSync(path.join(out, 'shots'), { recursive: true }); await page.screenshot({ path: path.join(out, 'shots', `${path.basename(file, '.jsonl').slice(0, 120)}.png`) }).catch(() => undefined); }
    await page.evaluate(() => { const scan = (window as unknown as { __epsContrastScan?: () => number }).__epsContrastScan; scan?.(); scan?.(); }).catch(() => undefined);
  }, { auto: true }],
});
