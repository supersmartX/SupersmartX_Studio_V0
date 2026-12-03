import { test, expect } from '@playwright/test';
import { presetCookieConsent, presetTheme } from './helpers';

/**
 * One product goal, one workspace header, one appearance setting.
 *
 * These journeys are guest-only on purpose: they run without a database and
 * cover the path most first-time creators take — start blank, land in the
 * editor, rename the project where its name is shown, switch appearance from
 * the editor toolbar, and reopen the same device project from Create.
 */
test.describe('creator workspace shell', () => {
  test.beforeEach(async ({ context }) => {
    await presetCookieConsent(context);
    await presetTheme(context, 'light');
  });

  test('guest start-blank opens the editor with one header, live title and device save state', async ({ page }) => {
    await page.goto('/create');

    await expect(page.getByTestId('jump-to-recent-projects')).toHaveCount(0);

    await page.getByRole('button', { name: 'Open blank editor' }).click();
    await page.waitForURL(/\/studio\/editor\/local-/);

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

  test('a device project reopened from Create keeps its identity', async ({ page }) => {
    await page.goto('/create');
    await page.getByRole('button', { name: 'Open blank editor' }).click();
    await page.waitForURL(/\/studio\/editor\/local-/);

    const titleInput = page.getByTestId('workspace-title-input');
    await expect(titleInput).not.toHaveValue('');
    await titleInput.fill('Device replay');
    await expect(page.getByTestId('workspace-save-status')).toHaveText('Saved', { timeout: 10_000 });

    await page.goto('/create');
    const recent = page.getByTestId('recent-projects');
    await expect(recent.getByText('Device replay')).toBeVisible();
    await recent.getByText('Device replay').click();
    await page.waitForURL(/\/studio\/editor\/local-/);

    // The stored name — not "Untitled Project" — survives reopening.
    await expect(page.getByTestId('workspace-title-input')).toHaveValue('Device replay');
  });

  test('mobile editor keeps history, add-media and inspector actions reachable', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/create');
    await page.getByRole('button', { name: 'Open blank editor' }).click();
    await page.waitForURL(/\/studio\/editor\/local-/);

    await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Redo' })).toBeVisible();
    await expect(page.getByRole('button', { name: /\+ Add media/ })).toBeVisible();
    await page.getByRole('button', { name: 'Open editor inspector' }).click();
    await expect(page.getByTestId('inspector')).toBeVisible();
    await expect(page.getByRole('button', { name: 'audio', exact: true })).toBeVisible();
  });
});
