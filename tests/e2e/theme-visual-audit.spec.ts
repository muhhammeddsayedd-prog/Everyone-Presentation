import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { live145 } from '../fixtures/guest-live';
import { guestMock, routeGuest } from './guest-live-mock';
import { NAMES, P, studio, W } from './slide-editor-model';
import { openPeople, people } from './slide-editor-people-model';

// Light / dark visual audit (owner 2026-12-06). Not a pass/fail test: it captures the screens that need the central
// connection (slide editor, side panels, Cast Library, guest review, sign-in) in both themes for review.
// Run: THEME_AUDIT=<folder> npx playwright test theme-visual-audit. Synthetic data and in-memory servers only.
const out = process.env.THEME_AUDIT;
const themes = (process.env.THEME_AUDIT_THEMES ?? 'dark,light').split(',') as ('dark' | 'light')[];
test.skip(!out, 'Set THEME_AUDIT to a folder to capture the theme audit screenshots.');
test.use({ viewport: { width: 1600, height: 1000 }, actionTimeout: 10000 });

async function themed(page: Page, theme: 'dark' | 'light') {
  await page.addInitScript(value => { if (value === 'light') localStorage.setItem('eps.theme.v1', 'light'); else localStorage.removeItem('eps.theme.v1'); }, theme);
}
async function shot(page: Page, name: string, theme: string) {
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(out!, `${name}-${theme}.png`) });
}

for (const theme of themes) {
  test(`slide editor and its panels (${theme})`, async ({ page }) => {
    await themed(page, theme);
    await studio(page, { pictures: true, slides: true, logos: true });
    await page.goto(`/projects/${P}/casting/${W}/selection`);
    await expect(page.getByRole('button', { name: 'Project settings' })).toBeVisible();
    await shot(page, 'editor-selection', theme);
    await page.getByRole('button', { name: 'Project settings' }).click();
    await shot(page, 'editor-project-settings', theme);
    await page.keyboard.press('Escape');
    await page.goto(`/projects/${P}/casting/${W}/shortlist`);
    await expect(page.getByRole('button', { name: 'Project settings' })).toBeVisible();
    await shot(page, 'editor-shortlist', theme);
  });

  test(`share, download, brief, account menu, dock and minimized list (${theme})`, async ({ page }) => {
    await themed(page, theme);
    await studio(page, { pictures: true, series: true });
    await page.goto(`/projects/${P}/casting/${W}/selection`);
    const share = page.getByRole('toolbar', { name: 'Project and sharing' }).getByRole('button', { name: /^Share the Cast Selection/ });
    await share.click();
    await expect(page.getByRole('dialog', { name: 'Share options · Cast Selection' })).toBeVisible();
    await shot(page, 'editor-share-menu', theme);
    await page.getByRole('dialog', { name: 'Share options · Cast Selection' }).getByRole('button', { name: /^Download/ }).click();
    await expect(page.getByRole('dialog', { name: 'Download · Cast Selection' })).toBeVisible();
    await shot(page, 'editor-download', theme);
    await page.goto(`/projects/${P}/casting/${W}/selection`);
    await page.getByRole('button', { name: 'Project settings' }).click();
    await page.getByRole('dialog', { name: 'Project settings' }).getByRole('button', { name: /^Brief & sources/ }).click();
    await expect(page.getByRole('dialog', { name: 'Brief & sources' })).toBeVisible();
    await shot(page, 'editor-brief', theme);
    await page.getByRole('button', { name: 'Minimize Brief & sources' }).click();
    await page.getByRole('button', { name: /^Minimized panels, \d+$/u }).click();
    await expect(page.getByRole('dialog', { name: /^Minimized/u })).toBeVisible();
    await shot(page, 'editor-minimized-list', theme);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /^Account:/u }).click();
    await shot(page, 'account-menu', theme);
  });

  test(`people panel and the Library (${theme})`, async ({ page }) => {
    await themed(page, theme);
    await people(page);
    const sheet = await openPeople(page);
    await shot(page, 'editor-people-panel', theme);
    await sheet.getByRole('tab', { name: 'Choose from Library' }).click();
    await shot(page, 'editor-people-library', theme);
    await sheet.getByRole('button', { name: `Open profile: ${NAMES[0]}` }).click();
    await shot(page, 'editor-profile-panel', theme);
    await page.goto('/library/cast');
    await expect(page.getByRole('list', { name: 'Cast Library results' })).toBeVisible();
    await shot(page, 'cast-library', theme);
  });

  test(`guest review stays a dark theatre (${theme})`, async ({ page }) => {
    await themed(page, theme);
    await routeGuest(page, guestMock(live145()));
    await page.goto(`/r/${'L'.repeat(43)}`);
    await expect(page.getByRole('heading', { name: 'Synthetic Live Project', exact: true })).toBeVisible();
    await shot(page, 'guest-review', theme);
  });

  test(`sign-in stays dark (${theme})`, async ({ page }) => {
    await themed(page, theme);
    await page.route('**/api/**', route => new URL(route.request().url()).pathname === '/api/session'
      ? route.fulfill({ json: { request_id: 'theme-audit', data: { mode: 'supabase', actor: null, actors: [] } } })
      : route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Synthetic route unavailable' } } }));
    await page.goto('/projects');
    await expect(page.getByRole('region', { name: 'Sign in to Everyone Presentation Studio', exact: true })).toBeVisible();
    await shot(page, 'sign-in', theme);
  });
}
