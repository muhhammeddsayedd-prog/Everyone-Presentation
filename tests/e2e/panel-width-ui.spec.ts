import { expect, test, type Page } from '@playwright/test';
import { P, W, workspace } from '../fixtures/panel-workspace';

// The workspace panel can be dragged from 280 px up to the stage's minimum. Every step's content must follow the panel's
// width, not the window's: nothing spills past the panel, nothing is squeezed into a sliver, and wide panels use the room.
test.use({ actionTimeout: 10000 });
const base = `/projects/${P}/casting/${W}`;
const handle = (page: Page) => page.getByRole('separator', { name: /^Resize / });
async function panelTo(page: Page, edge: 'Home' | 'End') { await handle(page).focus(); await page.keyboard.press(edge); await page.waitForTimeout(200); }
async function openLibrary(page: Page) { await page.getByRole('button', { name: 'Choose from Library', exact: true }).first().click(); await expect(page.getByRole('list', { name: 'Cast Library results' })).toBeVisible(); }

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

test('every step keeps its content inside the panel at the narrowest and widest panel', async ({ page }) => {
  const model = await workspace(page); await page.setViewportSize({ width: 1920, height: 1080 });
  for (const step of ['project', 'specs', 'cast', 'library', 'organize', 'presentations', 'share']) {
    await page.goto(`${base}/${step === 'library' ? 'cast' : step}`);
    await expect(handle(page)).toBeVisible();
    if (step === 'library') await openLibrary(page);
    for (const edge of ['Home', 'End'] as const) {
      await panelTo(page, edge);
      expect(await page.evaluate(layoutProblems), `${step} at ${edge === 'Home' ? 'narrowest' : 'widest'} panel`).toEqual([]);
    }
  }
  expect(model.errors).toEqual([]);
});

test('with filters closed, the Cast Library results use the whole width of a wide panel', async ({ page }) => {
  const model = await workspace(page); await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(`${base}/cast`); await openLibrary(page); await panelTo(page, 'End');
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

test('a wide panel shows casting role cards side by side and stretches the casting column', async ({ page }) => {
  const model = await workspace(page); await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(`${base}/organize`); await panelTo(page, 'End');
  const layout = await page.evaluate(() => { const groups = document.querySelector('.casting-board .role-groups')!; const body = document.querySelector('.config-panel-body')!;
    return { groups: groups.getBoundingClientRect().width, body: body.getBoundingClientRect().width, columns: getComputedStyle(groups).gridTemplateColumns.split(' ').length }; });
  expect(layout.groups).toBeGreaterThan(layout.body * 0.9);
  expect(layout.columns).toBeGreaterThanOrEqual(2);
  expect(model.errors).toEqual([]);
});

// Specs: every chapter spans the panel (the brief and the editor column were shrinking to about 72ch), the empty roles
// box is one centred column, and the new-role fields drop to one column before their placeholders are cut off.
test('Specs chapters follow the panel width at both ends', async ({ page }) => {
  const model = await workspace(page, { emptySpecs: true }); await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(`${base}/specs`); await expect(page.getByRole('heading', { name: 'No casting requirements yet' })).toBeVisible();
  const read = () => page.evaluate(() => {
    const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    const body = box('.config-panel-body'); const empty = document.querySelector('.requirements-empty')!;
    const [mark, title, text] = [...empty.children].map(child => child.getBoundingClientRect());
    return { body: body.width, view: box('.specs-view').width, card: box('.source-intake-card').width, editor: box('.specs-editor').width,
      scenesEmpty: box('.specs-scenes-empty').width, scenesChapter: box('#specs-scenes').width,
      stacked: mark.bottom <= title.top + 1 && title.bottom <= text.top + 1,
      addRoleColumns: getComputedStyle(document.querySelector('.add-role-grid')!).gridTemplateColumns.split(' ').length };
  });
  await panelTo(page, 'End'); const wide = await read();
  expect(wide.body).toBeGreaterThan(720);
  expect(wide.card).toBeGreaterThan(wide.view - 4);
  expect(wide.editor).toBeGreaterThan(wide.view - 4);
  expect(wide.scenesEmpty).toBeGreaterThan(wide.scenesChapter - 4);
  expect(wide.stacked).toBe(true);
  expect(wide.addRoleColumns).toBe(2);
  await panelTo(page, 'Home'); const narrow = await read();
  expect(narrow.stacked).toBe(true);
  expect(narrow.addRoleColumns).toBe(1);
  expect(await page.evaluate(layoutProblems)).toEqual([]);
  expect(model.errors).toEqual([]);
});
