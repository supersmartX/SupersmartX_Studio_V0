import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { dismissWelcomeModal, presetCookieConsent, presetTheme } from './helpers';

/**
 * One product goal, one workspace header, one appearance setting.
 *
 * These journeys are guest-only on purpose: they run without a database and
 * cover the path most first-time creators take — start blank through the
 * global + Create dialog, land in the editor, rename the project where its
 * name is shown, switch appearance from the editor toolbar, and reopen the
 * same device project from the Projects workspace.
 */

/** Projects are home → + Create → Record tab → the record workspace's draft. */
async function startBlankViaCreateDialog(page: Page) {
  await page.goto('/projects');
  // Below md the rail is replaced by the tab bar, whose centre action is the
  // same dialog; above md the rail carries the + Create button.
  const createTrigger = page.getByTestId('rail-create-button');
  if (await createTrigger.isVisible().catch(() => false)) {
    await createTrigger.click();
  } else {
    await page.getByTestId('shell-tab-create').click();
  }
  const create = page.getByRole('dialog', { name: 'Create' });
  await expect(create).toBeVisible();
  // Blank name → "Untitled project"; the draft is created server-free as a
  // device project and the record workspace opens directly on it.
  await create.getByTestId('create-start-recording').click();
  await page.waitForURL(/\/studio\/record\?project=local-/);
}

/** The record header's Edit switch opens the editor on the linked draft. */
async function openEditorFromRecordHeader(page: Page) {
  await dismissWelcomeModal(page);
  await page.getByTestId('segmented-option-edit').click();
  await page.waitForURL(/\/studio\/editor\/local-/);
}

test.describe('creator workspace shell', () => {
  test.beforeEach(async ({ context }) => {
    await presetCookieConsent(context);
    await presetTheme(context, 'light');
  });

  test('guest start-blank opens the editor with one header, live title and device save state', async ({ page }) => {
    await startBlankViaCreateDialog(page);
    await openEditorFromRecordHeader(page);

    const topBar = page.getByTestId('shell-topbar');
    await expect(topBar).toBeVisible();

    // The project's own name is the header title, and it is editable in place.
    const titleInput = page.getByTestId('workspace-title-input');
    await expect(titleInput).toBeVisible();
    await expect(titleInput).not.toHaveValue('');

    // Identity is not duplicated inside the workspace, and the old editor
    // header (logo + product wordmark) is gone.
    await expect(page.getByTestId('editor-export')).toBeVisible();
    await expect(page.getByRole('banner').getByText(/supersmartx/i)).toHaveCount(0);

    // Renaming happens in the header and reaches persistence as a dirty state.
    await titleInput.fill('Launch walkthrough');
    await expect(page.getByTestId('workspace-save-status')).toBeVisible();
    await expect(page.getByTestId('workspace-save-status')).toHaveText(/Unsaved|Saving|Saved/);
    await expect(page.getByTestId('workspace-save-status')).toHaveText('Saved', { timeout: 10_000 });

    // The global appearance control lives with the editor actions.
    const themeToggle = page.getByTestId('theme-toggle');
    await expect(themeToggle).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await themeToggle.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    // …and it is the global preference, not an editor-only flag.
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByTestId('workspace-title-input')).toHaveValue('Launch walkthrough');
  });

  test('a device project reopened from the Projects workspace keeps its identity', async ({ page }) => {
    await startBlankViaCreateDialog(page);
    await openEditorFromRecordHeader(page);

    const titleInput = page.getByTestId('workspace-title-input');
    await expect(titleInput).not.toHaveValue('');
    await titleInput.fill('Device replay');
    await expect(page.getByTestId('workspace-save-status')).toHaveText('Saved', { timeout: 10_000 });

    // The Projects workspace lists on-device projects; reopening must land on
    // the same editor with the stored name. Scoped to the device section: the
    // Continue card legitimately repeats the same name.
    await page.goto('/projects');
    const deviceSection = page.getByTestId('device-projects');
    await expect(deviceSection.getByText('Device replay')).toBeVisible();
    await deviceSection.getByText('Device replay').click();
    await page.waitForURL(/\/studio\/editor\/local-/);

    // The stored name — not "Untitled project" — survives reopening.
    await expect(page.getByTestId('workspace-title-input')).toHaveValue('Device replay');
  });

  test('mobile editor keeps history, add-media and inspector actions reachable', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await startBlankViaCreateDialog(page);
    await openEditorFromRecordHeader(page);

    await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Redo' })).toBeVisible();
    await expect(page.getByRole('button', { name: /\+ Add media/ })).toBeVisible();
    await page.getByRole('button', { name: 'Open editor inspector' }).click();
    await expect(page.getByTestId('inspector')).toBeVisible();
    await expect(page.getByRole('button', { name: 'audio', exact: true })).toBeVisible();
  });
});
