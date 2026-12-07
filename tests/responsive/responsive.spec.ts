import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { auditLayout, type Finding } from './layout-audit';
import { screens } from './screens';

/* Responsive suite (package H). For every screen × width project (playwright.responsive.config.ts):
   1. open the screen with synthetic data,
   2. run the automatic layout checks and write the findings to test-results/responsive-findings,
   3. compare against the stored screenshot baseline (RESPONSIVE_VISUAL=off skips this),
   4. fail on a blocker or major finding that is not in known-issues.json, so a change that breaks a layout fails
      the build while the issues already logged for package O stay visible but do not block.
   `npm run responsive:report` turns the findings into docs/responsive/ISSUE_LOG.md. */

const known = new Set<string>((JSON.parse(readFileSync(path.join(process.cwd(), 'tests/responsive/known-issues.json'), 'utf8')) as { keys: string[] }).keys);
export const findingKey = (screen: string, project: string, finding: { rule: string; target: string }) => `${screen}|${project}|${finding.rule}|${finding.target}`;

async function settle(page: Page) {
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => undefined);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.evaluate(() => Promise.all([...document.images].filter(image => !image.complete).map(image => new Promise(done => { image.onload = image.onerror = done; }))));
  await page.waitForTimeout(500);
}

for (const screen of screens) {
  test(screen.id, async ({ page }, info) => {
    const arabic = Boolean(info.project.metadata.arabic);
    test.skip(arabic && !screen.arabic, 'The Arabic (right-to-left text) runs cover the screens with Arabic content.');
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    let findings: (Finding | { rule: 'screen-unreachable'; severity: 'blocker'; target: string; detail: string })[] = [];
    try { await screen.open(page, arabic); }
    catch (error) { findings.push({ rule: 'screen-unreachable', severity: 'blocker', target: screen.id, detail: String((error as Error).message).split('\n').find(line => line.trim())?.slice(0, 240) ?? 'could not open' }); }
    await settle(page);
    findings = [...findings, ...await auditLayout(page)];
    const viewport = page.viewportSize();
    const record = { screen: screen.id, title: screen.title, area: screen.area, owner: screen.owner, project: info.project.name, viewport, pageErrors: errors.slice(0, 3), findings };
    const dir = path.join(process.cwd(), 'test-results','responsive-findings', info.project.name);
    mkdirSync(dir, { recursive: true }); writeFileSync(path.join(dir, `${screen.id}.json`), JSON.stringify(record, null, 2));
    await info.attach('layout-findings', { body: JSON.stringify(record, null, 2), contentType: 'application/json' });

    if (process.env.RESPONSIVE_VISUAL !== 'off')
      await expect.soft(page).toHaveScreenshot(`${screen.id}.png`, { animations: 'disabled', caret: 'hide', maxDiffPixelRatio: 0.01, timeout: 15000 });
    const fresh = findings.filter(item => item.severity !== 'minor' && !known.has(findingKey(screen.id, info.project.name, item)));
    expect(fresh, 'new blocker/major layout findings (add a fix, or log them in known-issues.json with the issue id)').toEqual([]);
  });
}
