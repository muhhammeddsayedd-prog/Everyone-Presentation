import { expect, test, type Page } from '@playwright/test';
import { P, W, workspace } from '../fixtures/panel-workspace';

// Since 4f0894e1 (2026-12-02) the workspace has no step panel to drag: its former steps are side panels over the slides
// (People & uploads, Brief & sources, Project & logos) whose width follows the window, from the whole phone screen up to
// 1120 px (760 px for Project & logos). Every panel's content must follow that width: nothing spills past the panel,
// nothing is squeezed into a sliver, and wide panels use the room. The former Casting board (organize) is gone
// (68e5b21c), as are the Presentation and Share steps (4f0894e1).
test.use({ actionTimeout: 10000 });
const lane = `/projects/${P}/casting/${W}/selection`;
const NARROW = { width: 390, height: 900 }, WIDE = { width: 1920, height: 1080 };
type Panel = 'project' | 'specs' | 'cast' | 'library';
const TITLE: Record<Panel, string> = { project: 'Project & logos', specs: 'Brief & sources', cast: 'People in this project', library: 'People in this project' };
async function openPanel(page: Page, panel: Panel) {
  if (panel === 'specs' || panel === 'cast' || panel === 'library') await page.goto(`${lane}?open=${panel === 'specs' ? 'brief' : 'people'}`);
  else {
    await page.goto(lane);
    await page.getByRole('toolbar', { name: 'Project and sharing' }).getByRole('button', { name: 'Project settings' }).click();
    await page.getByRole('dialog', { name: 'Project settings' }).getByRole('button', { name: /^Project & logos/ }).click();
  }
  await expect(page.getByRole('dialog', { name: TITLE[panel] })).toBeVisible();
  if (panel === 'library') await openLibrary(page);
}
// Choose from Library is a tab of the People panel since 5a30e78f.
async function openLibrary(page: Page) { await page.getByRole('tab', { name: 'Choose from Library', exact: true }).click(); await expect(page.getByRole('list', { name: 'Cast Library results' })).toBeVisible(); }

function layoutProblems() {
  const body = document.querySelector('.config-panel-body')!; const b = body.getBoundingClientRect(); const problems: string[] = [];
  const name = (el: Element) => `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} "${(el.textContent ?? '').trim().slice(0, 24)}"`;
  const scrolls = (el: Element) => { for (let p = el.parentElement; p && p !== body; p = p.parentElement) if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(p).overflowX)) return true; return false; };
  for (const el of body.querySelectorAll('*')) {
    const r = el.getBoundingClientRect(); const style = getComputedStyle(el);
    if (!r.width || !r.height || el.closest('svg, [role="menu"], [role="tooltip"]') || parseFloat(style.fontSize) < 1) continue;
    if ((r.right > b.right + 2 || r.left < b.left - 2) && !scrolls(el)) problems.push(`overflows the panel: ${name(el)}`);
    const text = [...el.childNodes].some(node => node.nodeType === 3 && (node.textContent ?? '').trim().length > 4);
    const lineHeight = parseFloat(style.lineHeight) || 18;
    // Text inside a clipped tile (the hidden full-size link of a thumbnail) is never seen, so only visible text counts.
    if (text && !scrolls(el) && r.width < 48 && r.height / lineHeight >= 3) problems.push(`squeezed to ${Math.round(r.width)} px: ${name(el)}`);
  }
  return problems;
}

test('every workspace panel keeps its content inside the panel at the narrowest and widest panel', async ({ page }) => {
  const model = await workspace(page);
  for (const panel of ['project', 'specs', 'cast', 'library'] as const) {
    for (const [label, size] of [['narrowest', NARROW], ['widest', WIDE]] as const) {
      await page.setViewportSize(size); await openPanel(page, panel); await page.waitForTimeout(200);
      expect(await page.evaluate(layoutProblems), `${panel} at the ${label} panel`).toEqual([]);
      // Open panels come back after a reload; close this one so the next starts from the slides.
      await page.getByRole('dialog', { name: TITLE[panel] }).getByRole('button', { name: 'Close', exact: true }).click();
      await expect(page.getByRole('dialog', { name: TITLE[panel] })).toHaveCount(0);
    }
  }
  expect(model.errors).toEqual([]);
});

test('with filters closed, the Cast Library results use the whole width of a wide panel', async ({ page }) => {
  const model = await workspace(page); await page.setViewportSize(WIDE);
  await openPanel(page, 'library');
  const widths = await page.evaluate(() => ({ body: document.querySelector('.config-panel-body')!.getBoundingClientRect().width,
    results: document.querySelector('ul[aria-label="Cast Library results"]')!.getBoundingClientRect().width,
    columns: getComputedStyle(document.querySelector('ul[aria-label="Cast Library results"]')!).gridTemplateColumns.split(' ').length }));
  expect(widths.body).toBeGreaterThan(720);
  expect(widths.results).toBeGreaterThan(widths.body * 0.9);
  expect(widths.columns).toBeGreaterThanOrEqual(3);
  // Opening the filters gives them their own column beside the results; closing them returns the room.
  await page.getByRole('button', { name: /^Filters/ }).first().click();
  const open = await page.evaluate(() => document.querySelector('ul[aria-label="Cast Library results"]')!.getBoundingClientRect().width);
  expect(open).toBeLessThan(widths.results);
  // The pressed Grid label stays readable on the paper panel (it is not white on a white pill).
  const grid = page.getByRole('button', { name: 'Grid', exact: true });
  await expect(grid).toHaveAttribute('aria-pressed', 'true');
  const colours = await grid.evaluate(button => ({ text: getComputedStyle(button.querySelector('.segment-label')!).color, pill: getComputedStyle(button.querySelector('.segment-pill')!).backgroundColor }));
  expect(colours.text).not.toBe(colours.pill);
  expect(model.errors).toEqual([]);
});

// Specs: every chapter spans the panel (the brief and the editor column were shrinking to about 72ch), the empty roles
// box is one centred column, and the new-role fields drop to one column before their placeholders are cut off. Brief &
// sources shows one chapter at a time since 182ec1c4, so each chapter is measured while it is open.
test('Specs chapters follow the panel width at both ends', async ({ page }) => {
  const model = await workspace(page, { emptySpecs: true });
  const box = (selector: string) => page.evaluate(selector => document.querySelector(selector)!.getBoundingClientRect().width, selector);
  const chapter = (name: RegExp) => page.getByRole('dialog', { name: 'Brief & sources' }).getByRole('button', { name });
  const widths: Record<string, number> = {};
  for (const [label, size, columns] of [['widest', WIDE, 2], ['narrowest', NARROW, 1]] as const) {
    await page.setViewportSize(size); await openPanel(page, 'specs');
    // A new workspace opens on the brief: its upload card spans the chapter.
    await expect(page.locator('.source-intake-card')).toBeVisible();
    // Brief & sources is one centred column up to 920 px (182ec1c4) that keeps that width whichever chapter is open;
    // the brief card spans its chapter.
    const content = await page.evaluate(() => { const body = document.querySelector('.config-panel-body')!; const style = getComputedStyle(body);
      return body.getBoundingClientRect().width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight); });
    expect(await box('.specs-view'), `brief column at the ${label} panel`).toBeGreaterThan(Math.min(920, content) - 4);
    const brief = await page.evaluate(() => { const card = document.querySelector('.source-intake-card')!;
      return { card: card.getBoundingClientRect().width, chapter: card.closest('.specs-chapter')!.getBoundingClientRect().width }; });
    expect(brief.card, `brief card at the ${label} panel`).toBeGreaterThan(brief.chapter - 4);
    expect(await page.evaluate(layoutProblems), `brief at the ${label} panel`).toEqual([]);
    await chapter(/^Roles and individual slots/).click();
    await expect(page.getByRole('heading', { name: 'No casting requirements yet' })).toBeVisible();
    const roles = await page.evaluate(() => {
      const [mark, title, text] = [...document.querySelector('.requirements-empty')!.children].map(child => child.getBoundingClientRect());
      return { stacked: mark.bottom <= title.top + 1 && title.bottom <= text.top + 1,
        addRoleColumns: getComputedStyle(document.querySelector('.add-role-grid')!).gridTemplateColumns.split(' ').length };
    });
    expect(roles, `roles at the ${label} panel`).toEqual({ stacked: true, addRoleColumns: columns });
    expect(await page.evaluate(layoutProblems), `roles at the ${label} panel`).toEqual([]);
    await chapter(/^Scenes/).click();
    await expect(page.locator('.specs-scenes-empty')).toBeVisible();
    expect(await box('.specs-view'), `scenes column at the ${label} panel`).toBeGreaterThan(Math.min(920, content) - 4);
    expect(await box('.specs-scenes-empty'), `scenes at the ${label} panel`).toBeGreaterThan(await box('#specs-scenes') - 4);
    expect(await page.evaluate(layoutProblems), `scenes at the ${label} panel`).toEqual([]);
    widths[label] = await box('.config-panel-body');
    await page.getByRole('dialog', { name: 'Brief & sources' }).getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Brief & sources' })).toHaveCount(0);
  }
  expect(widths.widest).toBeGreaterThan(720);
  expect(model.errors).toEqual([]);
});
