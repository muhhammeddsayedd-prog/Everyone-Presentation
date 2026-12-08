import { expect, type Locator, type Page } from '@playwright/test';

// Shared steps for the specs that use the slide editor's project sheets (Brief & sources, People in this project). Since the step bar went (owner decision 2026-12-02,
// 4f0894e1) the former Specs page is the "Brief & sources" sheet of the slide editor: Project settings → Brief & sources.
// Its four chapters (Source brief, General requirements, Roles and individual slots, Scenes) stay mounted when closed,
// so edits survive, but only the open one can be used. Synthetic data only.

/** Opens the Brief & sources sheet of the workspace on screen (it may already be open: open panels are kept per user). */
export async function openBrief(page: Page): Promise<Locator> {
  const sheet = page.getByRole('dialog', { name: 'Brief & sources' });
  await expect(page.getByRole('button', { name: 'Project settings' })).toBeVisible();
  if (!await sheet.isVisible()) {
    await page.getByRole('button', { name: 'Project settings' }).click();
    await page.getByRole('dialog', { name: 'Project settings' }).getByRole('button', { name: /^Brief & sources/u }).click();
  }
  await expect(sheet).toBeVisible();
  return sheet;
}

export type Chapter = 'Source brief' | 'General requirements' | 'Roles and individual slots' | 'Scenes';
/** Opens one chapter of the sheet (the others close; their content stays mounted). */
export async function chapter(sheet: Locator, name: Chapter): Promise<void> {
  const trigger = sheet.getByRole('button', { name: new RegExp(`^${name}`, 'u') });
  if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
}

/** Opens the "People in this project" sheet (Project settings → People & uploads), the former Cast/Candidates page. */
export async function openPeople(page: Page): Promise<Locator> {
  const sheet = page.getByRole('dialog', { name: 'People in this project' });
  await expect(page.getByRole('button', { name: 'Project settings' })).toBeVisible();
  if (!await sheet.isVisible()) {
    await page.getByRole('button', { name: 'Project settings' }).click();
    await page.getByRole('dialog', { name: 'Project settings' }).getByRole('button', { name: /^People & uploads/u }).click();
  }
  await expect(sheet).toBeVisible();
  return sheet;
}

/** "Your uploads in this project" sits behind the one Uploads button of the People sheet (c11 upload tray, bc607428). */
export async function uploadsRegion(page: Page): Promise<Locator> {
  const region = page.getByRole('region', { name: 'Your uploads in this project' });
  if (!await region.isVisible()) await page.getByRole('button', { name: /^Uploads/u }).click();
  await expect(region).toBeVisible();
  return region;
}
/** "Choose from Library" is one of the People sheet's "Candidate sources" tabs (the Library opens only from it, 7d57989f). */
export const libraryTab = (page: Page) => page.getByRole('tab', { name: 'Choose from Library' });
