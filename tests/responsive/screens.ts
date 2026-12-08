import { expect, type Page } from '@playwright/test';
import { guestMock, routeGuest } from '../e2e/guest-live-mock';
import { CAND, NAMES, P, W } from '../e2e/slide-editor-model';
import { openPeople, people } from '../e2e/slide-editor-people-model';
import { live145 } from '../fixtures/guest-live';
import { mockStudio, type MockOptions } from './mock';

/* The screens the responsive suite captures (package H). One entry per screen, modal, popup, side panel, tutorial or
   empty state that synthetic data can reach; docs/responsive/SCREEN_INVENTORY.md lists every one, including those
   not yet reachable here. `area` follows the fix order of the audit; `owner` is the work package that owns the
   feature, so package O knows who fixes what. `open` gets the page to the state; it throws when the screen cannot be
   reached at this size, which the suite records as a blocker. */

export type Area = 'shell' | 'workspace' | 'modals' | 'library' | 'frame' | 'settings' | 'guest';
export interface Screen { id: string; title: string; area: Area; owner: string; arabic?: boolean; open: (page: Page, arabic: boolean) => Promise<void> }

const editor = (lane = 'selection') => `/projects/${P}/casting/${W}/${lane}`;
const mock = (page: Page, arabic: boolean, options: MockOptions = {}) => mockStudio(page, { arabic, ...options });
const visible = (page: Page, role: Parameters<Page['getByRole']>[0], name: string | RegExp) => expect(page.getByRole(role, { name }).first()).toBeVisible();
/** Clicks a control by role/name; on phones the control may live in an overflow or be hidden, which is the finding. */
const click = (page: Page, role: Parameters<Page['getByRole']>[0], name: string | RegExp) => page.getByRole(role, { name }).first().click({ timeout: 8000 });
async function editorReady(page: Page) { await expect(page.getByRole('button', { name: 'Project settings' })).toBeVisible(); }

export const screens: Screen[] = [
  // Shell, navigation, profile menu
  { id: 'sign-in', title: 'Sign-in stage', area: 'shell', owner: 'H', open: async page => {
    await page.route('**/api/**', route => new URL(route.request().url()).pathname === '/api/session'
      ? route.fulfill({ json: { request_id: 'responsive', data: { mode: 'supabase', actor: null, actors: [] } } })
      : route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Synthetic route unavailable' } } }));
    await page.goto('/projects');
    await visible(page, 'region', 'Sign in to Everyone Presentation Studio');
  } },
  { id: 'home', title: 'Home', area: 'shell', owner: 'H', arabic: true, open: async (page, arabic) => { await mock(page, arabic); await page.goto('/home'); await visible(page, 'navigation', 'Main navigation'); } },
  { id: 'home-welcome', title: 'Home · welcome guide (first visit)', area: 'settings', owner: 'tutorials', open: async (page, arabic) => {
    await mock(page, arabic, { onboarding: 'fresh' }); await page.goto('/home'); await expect(page.locator('.wg-dialog')).toBeVisible(); } },
  { id: 'account-menu', title: 'Account menu', area: 'shell', owner: 'H', open: async (page, arabic) => {
    await mock(page, arabic); await page.goto('/home'); await click(page, 'button', /^Account:/u); await expect(page.getByRole('menu').first()).toBeVisible(); } },
  { id: 'help-menu', title: 'Help and guides menu', area: 'shell', owner: 'H', open: async (page, arabic) => {
    await mock(page, arabic); await page.goto('/home'); await click(page, 'button', 'Help and guides'); await expect(page.getByRole('menu').first()).toBeVisible(); } },
  { id: 'not-found', title: '404 page', area: 'settings', owner: 'H', open: async (page, arabic) => { await mock(page, arabic); await page.goto('/no-such-page'); await visible(page, 'navigation', 'Main navigation'); } },

  // Projects
  { id: 'projects', title: 'Projects (folders)', area: 'shell', owner: 'projects', arabic: true, open: async (page, arabic) => {
    await mock(page, arabic); await page.goto('/projects'); await expect(page.getByRole('region', { name: 'Project list' })).toBeVisible(); } },
  { id: 'projects-filters', title: 'Projects · filter panel', area: 'shell', owner: 'projects', open: async (page, arabic) => {
    await mock(page, arabic); await page.goto('/projects'); await click(page, 'button', 'Project filters');
    await expect(page.getByRole('complementary', { name: 'Project filters' })).toBeVisible(); } },
  { id: 'projects-new', title: 'New project drawer', area: 'modals', owner: 'projects', open: async (page, arabic) => {
    await mock(page, arabic); await page.goto('/projects'); await click(page, 'button', /^(New project|Resume project creation)$/u); await visible(page, 'dialog', /project/iu); } },
  { id: 'project-overview', title: 'Project overview', area: 'workspace', owner: 'projects', arabic: true, open: async (page, arabic) => { await mock(page, arabic); await page.goto(`/projects/${P}`); await page.getByRole('heading').first().waitFor(); } },
  { id: 'presentation-start', title: 'Presentation start steps', area: 'workspace', owner: 'projects', open: async (page, arabic) => { await mock(page, arabic); await page.goto(`/projects/${P}/start`); await page.getByRole('heading').first().waitFor(); } },

  // Presentation workspace (slide editor)
  { id: 'editor-selection', title: 'Slide editor · Selection lane', area: 'workspace', owner: 'E', open: async (page, arabic) => { await mock(page, arabic, { pictures: true, slides: true, logos: true }); await page.goto(editor()); await editorReady(page); } },
  { id: 'editor-final', title: 'Slide editor · Final lane', area: 'workspace', owner: 'E', open: async (page, arabic) => { await mock(page, arabic, { pictures: true, slides: true }); await page.goto(editor('final')); await editorReady(page); } },
  { id: 'editor-project-settings', title: 'Editor · Project settings popover', area: 'workspace', owner: 'E', open: async (page, arabic) => {
    await mock(page, arabic, { pictures: true }); await page.goto(editor()); await editorReady(page); await click(page, 'button', 'Project settings'); await visible(page, 'dialog', 'Project settings'); } },
  { id: 'editor-share-menu', title: 'Editor · Share popover', area: 'workspace', owner: 'G', open: async (page, arabic) => {
    await mock(page, arabic, { pictures: true, series: true }); await page.goto(editor()); await editorReady(page);
    await page.getByRole('toolbar', { name: 'Project and sharing' }).getByRole('button', { name: /^Share the Cast Shortlist/u }).click({ timeout: 8000 });
    await visible(page, 'dialog', 'Share options · Cast Shortlist'); } },
  { id: 'editor-download', title: 'Download dialog', area: 'modals', owner: 'export', open: async (page, arabic) => {
    await mock(page, arabic, { pictures: true, series: true }); await page.goto(editor()); await editorReady(page);
    await page.getByRole('toolbar', { name: 'Project and sharing' }).getByRole('button', { name: /^Share the Cast Shortlist/u }).click({ timeout: 8000 });
    await page.getByRole('dialog', { name: 'Share options · Cast Shortlist' }).getByRole('button', { name: /^Download/u }).click({ timeout: 8000 });
    await visible(page, 'dialog', 'Download · Cast Shortlist'); } },
  { id: 'editor-review-link', title: 'Share the lane (review links) modal', area: 'modals', owner: 'G', open: async (page, arabic) => {
    await mock(page, arabic, { pictures: true, series: true }); await page.goto(editor()); await editorReady(page);
    await page.getByRole('toolbar', { name: 'Project and sharing' }).getByRole('button', { name: /^Share the Cast Shortlist/u }).click({ timeout: 8000 });
    await page.getByRole('dialog', { name: 'Share options · Cast Shortlist' }).getByRole('button', { name: /^Review link/u }).click({ timeout: 8000 });
    await visible(page, 'dialog', /^Share the/u); } },
  // Since package D the `selection` route is titled Cast Shortlist (stored ids kept).
  { id: 'editor-invite', title: 'Invite to the project modal', area: 'modals', owner: 'L', open: async (page, arabic) => {
    await mock(page, arabic, { pictures: true, series: true }); await page.goto(editor()); await editorReady(page);
    await page.getByRole('toolbar', { name: 'Project and sharing' }).getByRole('button', { name: /^Share the Cast Shortlist/u }).click({ timeout: 8000 });
    await page.getByRole('dialog', { name: 'Share options · Cast Shortlist' }).getByRole('button', { name: /^Invite/u }).click({ timeout: 8000 });
    await visible(page, 'dialog', 'Invite people'); } },
  { id: 'editor-brief', title: 'Brief & sources side panel', area: 'workspace', owner: 'B', open: async (page, arabic) => {
    await mock(page, arabic, { pictures: true }); await page.goto(editor()); await editorReady(page); await click(page, 'button', 'Project settings');
    await page.getByRole('dialog', { name: 'Project settings' }).getByRole('button', { name: /^Brief & sources/u }).click({ timeout: 8000 }); await visible(page, 'dialog', 'Brief & sources'); } },
  { id: 'editor-project-panel', title: 'Project & logos side panel', area: 'workspace', owner: 'E', open: async (page, arabic) => {
    await mock(page, arabic, { pictures: true, logos: true }); await page.goto(editor()); await editorReady(page); await click(page, 'button', 'Project settings');
    await page.getByRole('dialog', { name: 'Project settings' }).getByRole('button', { name: /^Project & logos/u }).click({ timeout: 8000 }); await visible(page, 'dialog', /^Project/u); } },
  { id: 'editor-people', title: 'People panel', area: 'workspace', owner: 'D', open: async page => { await people(page); await openPeople(page); } },
  { id: 'editor-people-library', title: 'People panel · Choose from Library', area: 'library', owner: 'F', open: async page => {
    await people(page); const sheet = await openPeople(page); await sheet.getByRole('tab', { name: 'Choose from Library' }).click({ timeout: 8000 }); } },
  { id: 'editor-profile-panel', title: 'Cast profile side panel', area: 'library', owner: 'I', open: async page => {
    await people(page); const sheet = await openPeople(page); await sheet.getByRole('tab', { name: 'Choose from Library' }).click({ timeout: 8000 });
    await sheet.getByRole('button', { name: `Open profile: ${NAMES[0]}` }).click({ timeout: 8000 }); await visible(page, 'dialog', /Profile/u); } },
  { id: 'editor-minimized', title: 'Minimized panels list (dock)', area: 'workspace', owner: 'I', open: async (page, arabic) => {
    await mock(page, arabic, { pictures: true }); await page.goto(editor()); await editorReady(page); await click(page, 'button', 'Project settings');
    await page.getByRole('dialog', { name: 'Project settings' }).getByRole('button', { name: /^Brief & sources/u }).click({ timeout: 8000 });
    await click(page, 'button', 'Minimize Brief & sources'); await click(page, 'button', /^Minimized panels, \d+$/u); await visible(page, 'dialog', /^Minimized/u); } },
  { id: 'editor-shortcuts', title: 'Keyboard shortcuts modal', area: 'modals', owner: 'E', open: async (page, arabic) => {
    await mock(page, arabic, { pictures: true }); await page.goto(editor()); await editorReady(page); await click(page, 'button', 'Keyboard shortcuts'); await visible(page, 'dialog', 'Keyboard shortcuts'); } },
  { id: 'editor-add-role', title: 'Add a role modal', area: 'modals', owner: 'D', open: async (page, arabic) => {
    await mock(page, arabic, { pictures: true }); await page.goto(editor()); await editorReady(page); await click(page, 'button', /^(Role|Add a role)$/u); await visible(page, 'dialog', 'Add a role'); } },
  { id: 'editor-tour', title: 'Workspace tour (first visit)', area: 'settings', owner: 'tutorials', open: async (page, arabic) => {
    await mock(page, arabic, { pictures: true, onboarding: 'welcomed' }); await page.goto(editor()); await editorReady(page); await expect(page.locator('.tour-card')).toBeVisible({ timeout: 10000 }); } },

  // Library
  { id: 'library', title: 'Library hub', area: 'library', owner: 'F', open: async (page, arabic) => { await mock(page, arabic); await page.goto('/library'); await page.getByRole('heading').first().waitFor(); } },
  { id: 'cast-library', title: 'Cast Library', area: 'library', owner: 'F', arabic: true, open: async (page, arabic) => {
    await mock(page, arabic); await page.goto('/library/cast'); await expect(page.getByRole('list', { name: 'Cast Library results' })).toBeVisible(); } },
  { id: 'candidate', title: 'Cast profile page', area: 'library', owner: 'F', arabic: true, open: async (page, arabic) => { await mock(page, arabic, { pictures: true }); await page.goto(`/library/cast/${CAND[0]}`); await page.getByRole('heading', { level: 1 }).first().waitFor(); } },

  // Settings, profile, processing, presentations
  { id: 'profile', title: 'Profile page', area: 'settings', owner: 'H', open: async (page, arabic) => { await mock(page, arabic); await page.goto('/profile'); await page.getByRole('heading').first().waitFor(); } },
  { id: 'settings', title: 'Settings', area: 'settings', owner: 'H', open: async (page, arabic) => { await mock(page, arabic); await page.goto('/settings'); await page.getByRole('heading').first().waitFor(); } },
  { id: 'processing', title: 'Processing (jobs)', area: 'settings', owner: 'B', open: async (page, arabic) => { await mock(page, arabic); await page.goto('/processing'); await page.getByRole('heading').first().waitFor(); } },
  { id: 'presentations', title: 'Presentations index', area: 'settings', owner: 'E', open: async (page, arabic) => { await mock(page, arabic, { series: true }); await page.goto('/presentations'); await page.getByRole('heading').first().waitFor(); } },

  // Guest review
  { id: 'guest-review', title: 'Guest review (client link)', area: 'guest', owner: 'G', open: async page => {
    await routeGuest(page, guestMock(live145())); await page.goto(`/r/${'L'.repeat(43)}`); await visible(page, 'heading', 'Synthetic Live Project'); } },
];
