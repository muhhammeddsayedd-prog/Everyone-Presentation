import { expect, test, type Page } from '@playwright/test';
import { live145, person, personKey } from '../fixtures/guest-live';
import { guestMock, routeGuest } from './guest-live-mock';

const entry = `/r/${'L'.repeat(43)}`;
const peopleList = (page: Page) => page.getByRole('list', { name: 'People on this slide', exact: true });
async function toGrid(page: Page) {
  await expect(page.getByText(/^Slide 1 of \d+$/u)).toBeVisible();
  // The key listener attaches after the first paint: retry the key until the page turns.
  await expect(async () => { if (await page.getByText(/^Slide 1 of /u).count()) await page.keyboard.press('ArrowRight');
    await expect(peopleList(page).getByRole('listitem')).toHaveCount(3, { timeout: 1000 }); }).toPass();
}
const online = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('online')));

test('desktop 1.4.5: like/dislike are exclusive, comment + reply thread, availability request then answer, live update keeps the draft, held badge', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const state = guestMock(live145()); await routeGuest(page, state);
  await page.goto(entry);
  await expect(page.getByRole('heading', { name: 'Synthetic Live Project', exact: true })).toBeVisible();
  // The fixture's stored output 'shortlist' is the widest lane, printed as Cast Selection since m69d (27231051).
  await expect(page.getByText('Cast Selection', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/r/review\\?session=${state.session}`));
  expect(state.reviewerClaims).toHaveLength(1);
  // The cover has no person actions.
  await expect(peopleList(page).getByRole('listitem')).toHaveCount(0);
  await toGrid(page);
  // Each action cluster sits on its person's portrait (the hotspot covers the portrait box).
  const mona = peopleList(page).locator(`li[data-person-key="${personKey(1)}"]`).first();
  const box = await mona.boundingBox(); expect(box && box.width > 40 && box.height > 40).toBe(true);
  await expect(peopleList(page).getByText('سلمى الاصطناعية')).toHaveCount(0); // names are labels, not text on the overlay

  await mona.hover();
  await page.getByRole('button', { name: 'Like Synthetic Mona', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Before you give feedback' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByText(/visible only to the Everyone team and to reviewers using this link/u)).toBeVisible();
  await sheet.getByLabel('Your name', { exact: true }).fill('Production');
  await sheet.getByRole('button', { name: 'Continue to feedback', exact: true }).click();
  await expect(sheet.getByRole('alert')).toContainText('this one belongs to the Everyone team');
  await sheet.getByLabel('Your name', { exact: true }).fill('Synthetic Client Reviewer');
  await sheet.getByRole('button', { name: 'Continue to feedback', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  const like = page.getByRole('button', { name: 'Like Synthetic Mona', exact: true }), dislike = page.getByRole('button', { name: 'Dislike Synthetic Mona', exact: true });
  await expect(like).toHaveAttribute('aria-pressed', 'true');
  await mona.hover(); await dislike.click();
  await expect(dislike).toHaveAttribute('aria-pressed', 'true'); await expect(like).toHaveAttribute('aria-pressed', 'false');
  await mona.hover(); await dislike.click(); await expect(dislike).toHaveAttribute('aria-pressed', 'false');
  expect(state.writes.filter(write => write.path.endsWith('/reaction')).map(write => (write.body as { value: unknown }).value)).toEqual(['like', 'dislike', null]);
  expect(state.writes.filter(write => write.path.endsWith('/reaction')).every(write => write.key && write.context === state.session)).toBe(true);

  // Comment, then reply to it: the reply nests under the comment.
  await mona.hover(); await page.getByRole('button', { name: 'Comments on Synthetic Mona', exact: true }).click();
  const thread = page.getByRole('dialog', { name: 'Synthetic Mona' });
  await expect(thread.getByText('No comments yet.', { exact: false })).toBeVisible();
  await thread.getByRole('textbox', { name: 'Comment', exact: true }).fill('Strong presence on camera.');
  await thread.getByRole('button', { name: 'Post comment', exact: true }).click();
  await expect(thread.getByText('Strong presence on camera.', { exact: true })).toBeVisible();
  await thread.getByRole('button', { name: 'Reply to Synthetic Client Reviewer', exact: true }).click();
  await expect(thread.getByText('Replying to', { exact: false })).toBeVisible();
  await thread.getByRole('textbox', { name: 'Comment', exact: true }).fill('Agreed, second look please.');
  await thread.getByRole('button', { name: 'Post reply', exact: true }).click();
  await expect(thread.locator('.gv-reply').getByText('Agreed, second look please.', { exact: true })).toBeVisible();
  const posts = state.writes.filter(write => write.path.endsWith('/comments'));
  expect(posts.map(write => write.body)).toEqual([{ body: 'Strong presence on camera.' }, { body: 'Agreed, second look please.', parent_comment_id: state.comments[0].id }]);
  await thread.getByRole('button', { name: 'Edit your comment' }).first().click();
  await thread.getByRole('textbox', { name: 'Edit comment', exact: true }).fill('Strong presence on camera, natural delivery.');
  await thread.getByRole('button', { name: 'Save comment', exact: true }).click();
  await expect(thread.getByText('Strong presence on camera, natural delivery.', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape'); await expect(thread).toHaveCount(0);
  await expect(mona.locator('.gv-badge')).toBeVisible(); // the person now shows a badge without hovering

  // Availability: ask, then the team's answer (with its note) shows on the button.
  const lina = peopleList(page).locator(`li[data-person-key="${personKey(2)}"]`).first();
  await lina.hover(); await page.getByRole('button', { name: 'Ask if Synthetic Lina is available', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Availability of Synthetic Lina: Availability requested', exact: true })).toBeAttached();
  state.live = { ...state.live!, people: state.live!.people.map(item => item.person_key === personKey(2) ? { ...item, availability: { status: 'available', note: 'Free all of March', requested_at: item.availability!.requested_at, answered_at: new Date().toISOString(), row_version: 2 } } : item) };
  await page.getByRole('button', { name: 'Check for updates', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Availability of Synthetic Lina: Available: Free all of March', exact: true })).toBeAttached();

  // A live update (new snapshot) while a comment is unsent: toast, same person, draft and thread kept.
  await mona.hover(); await page.getByRole('button', { name: /^Comments on Synthetic Mona/u }).click();
  await thread.getByRole('textbox', { name: 'Comment', exact: true }).fill('Unsent thought about Mona.');
  state.live = live145({ snapshot: 2, people: state.live!.people });
  await online(page);
  await expect(page.getByText('Updated just now', { exact: true })).toBeVisible();
  await expect(thread.getByRole('textbox', { name: 'Comment', exact: true })).toHaveValue('Unsent thought about Mona.');
  await expect(thread.getByText('Strong presence on camera, natural delivery.', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(peopleList(page).locator(`li[data-person-key="${personKey(1)}"]`)).toHaveCount(1);

  // Held by the producer.
  await expect(page.getByText('Paused by the producer', { exact: true })).toHaveCount(0);
  state.live = { ...state.live!, held: true }; await online(page);
  await expect(page.getByText('Paused by the producer', { exact: true })).toBeVisible();
  // The draft survived in this tab and is offered again.
  await mona.hover(); await page.getByRole('button', { name: /^Comments on Synthetic Mona/u }).click();
  await expect(thread.getByRole('textbox', { name: 'Comment', exact: true })).toHaveValue('Unsent thought about Mona.');
});

test('desktop keyboard and full screen: arrows move, F toggles full screen, Esc leaves it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const state = guestMock(live145()); await routeGuest(page, state);
  await page.goto(entry); await toGrid(page);
  await page.keyboard.press('ArrowLeft'); await expect(page.getByText(/^Slide 1 of /u)).toBeVisible();
  await page.getByRole('button', { name: 'Next slide', exact: true }).click(); await expect(page.getByText(/^Slide 2 of /u)).toBeVisible();
  await page.keyboard.press('f');
  await expect(page.getByRole('button', { name: 'Exit full screen', exact: true })).toBeAttached();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Enter full screen', exact: true })).toBeAttached();
});

test('mobile 390×844: swipe to the next slide, tap a person for their actions, tap outside hides them', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = guestMock(live145({ people: [1, 2, 3, 4].map(n => person(personKey(n))) })); state.displayName = 'Synthetic Phone Reviewer';
  await routeGuest(page, state);
  await page.goto(entry);
  await expect(page.getByText(/^Slide 1 of \d+$/u)).toBeVisible();
  const stage = page.locator('.gv-stage');
  await expect(stage).toHaveCSS('touch-action', 'pan-y pinch-zoom');
  const swipe = async (from: number, to: number) => {
    await stage.dispatchEvent('pointerdown', { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: from, clientY: 420, bubbles: true });
    await stage.dispatchEvent('pointerup', { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: to, clientY: 428, bubbles: true });
  };
  await swipe(320, 80);
  await expect(page.getByText(/^Slide 2 of \d+$/u)).toBeVisible();
  await swipe(80, 320); await expect(page.getByText(/^Slide 1 of \d+$/u)).toBeVisible();
  await swipe(320, 80); await expect(peopleList(page).getByRole('listitem')).toHaveCount(3);
  await expect(page.getByRole('button', { name: 'Like Synthetic Mona', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Synthetic Mona: show feedback actions', exact: true }).click();
  const like = page.getByRole('button', { name: 'Like Synthetic Mona', exact: true });
  await expect(like).toBeVisible();
  const target = await like.boundingBox(); expect(target!.width).toBeGreaterThanOrEqual(44); expect(target!.height).toBeGreaterThanOrEqual(44);
  await like.click(); await expect(like).toHaveAttribute('aria-pressed', 'true');
  await page.getByText(/^Slide 2 of \d+$/u).click();
  await expect(like).toHaveCount(0);
  // Comments open as a bottom sheet.
  await page.getByRole('button', { name: 'Synthetic Lina: show feedback actions', exact: true }).click();
  await page.getByRole('button', { name: 'Comments on Synthetic Lina', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Synthetic Lina' }); await expect(sheet).toBeVisible();
  const sheetBox = await sheet.boundingBox(); expect(Math.round(sheetBox!.y + sheetBox!.height)).toBeGreaterThanOrEqual(843);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
