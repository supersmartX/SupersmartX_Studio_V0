import { test, expect } from '@playwright/test';
import { dismissWelcomeModal, presetCookieConsent } from './helpers';

/**
 * Cross-viewport regression guard. The transformation added a bottom tab bar
 * and replaced the horizontal-scrolling tables in /exports; both changes are
 * invisible to jsdom, so the layout contract is pinned here against a real
 * engine at the widths that actually exist in the field.
 */

const WIDTHS = [
  { label: 'iPhone SE', width: 320, height: 640 },
  { label: 'iPhone 13 mini', width: 375, height: 812 },
  { label: 'iPhone 14 Pro Max', width: 430, height: 932 },
  { label: 'iPad portrait', width: 768, height: 1024 },
  { label: 'iPad landscape', width: 1024, height: 768 },
];

async function horizontalOverflow(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const root = document.documentElement;
    // 1px of tolerance: sub-pixel rounding on scaled viewports is not a bug.
    return Math.max(0, root.scrollWidth - root.clientWidth);
  });
}

/**
 * Opens the studio shell at a given size, with the two first-visit overlays out
 * of the way:
 *
 *  - the cookie banner is `fixed inset-x-0 bottom-0`, i.e. on top of the tab
 *    bar, until it is answered (it is a one-time prompt, not a layout bug);
 *  - the dev server's error overlay is a portal pinned to the same corner and
 *    intercepts every click there. It only exists under `next dev`; CI runs
 *    the production build.
 */
async function openShell(
  page: import('@playwright/test').Page,
  context: import('@playwright/test').BrowserContext,
  width: number,
  height: number,
) {
  await presetCookieConsent(context);
  await page.setViewportSize({ width, height });
  await page.goto('/studio');
  await page.waitForLoadState('networkidle');
  await dismissWelcomeModal(page);
  await page.addStyleTag({ content: 'nextjs-portal{display:none !important}' });
}

test.describe('responsive shell', () => {
  for (const { label, width, height } of WIDTHS) {
    test(`${label} (${width}px) never scrolls sideways`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/studio');
      await page.waitForLoadState('networkidle');
      await dismissWelcomeModal(page);

      expect(await horizontalOverflow(page), 'no horizontal scroll at ' + width + 'px').toBeLessThanOrEqual(1);
    });
  }

  test('the bottom tab bar replaces the rail below md', async ({ page, context }) => {
    await openShell(page, context, 390, 844);

    const bar = page.getByTestId('shell-tab-bar');
    await expect(bar).toBeVisible();
    await expect(bar.getByRole('link', { name: 'Library' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Primary' })).toHaveCount(0);

    // The rail takes over at md; the bar must be gone, not merely covered.
    await page.setViewportSize({ width: 900, height: 900 });
    await expect(bar).toBeHidden();
  });

  test('a tab navigates directly without opening the drawer', async ({ page, context }) => {
    await openShell(page, context, 390, 844);

    await page.getByTestId('shell-tab-library').click();
    await page.waitForURL('**/library');
    await expect(page.getByTestId('shell-tab-library')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('dialog', { name: 'Navigation' })).toHaveCount(0);
  });

  test('More opens the same drawer the top bar opens', async ({ page, context }) => {
    await openShell(page, context, 390, 844);

    await page.getByTestId('shell-tab-more').click();
    const drawer = page.getByRole('dialog', { name: 'Navigation' });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole('link', { name: 'Settings' })).toBeVisible();
  });

  // The phone header used to lay out in one row that could not hold the
  // project title, the mode switcher, undo/redo and Export: the title
  // collapsed to a few pixels and the switcher sat on top of it. jsdom has no
  // layout, so only a real engine can hold this line.
  test('the phone header lays out in two rows with no overlapping controls', async ({ page, context }) => {
    await openShell(page, context, 375, 812);

    const geometry = await page.evaluate(() => {
      const bar = document.querySelector('[data-testid="shell-topbar"]') as HTMLElement | null;
      if (!bar) return null;
      const visible = [...bar.querySelectorAll('button, a, input, h1')]
        .map((el) => ({ el, rect: el.getBoundingClientRect() }))
        .filter(({ rect }) => rect.width > 0 && rect.height > 0)
        // Nested controls (an icon inside its button) legitimately overlap.
        .filter(({ el }) => !el.querySelector('button, a, input'));
      let overlaps = 0;
      for (let i = 0; i < visible.length; i += 1) {
        for (let j = i + 1; j < visible.length; j += 1) {
          const a = visible[i].rect;
          const b = visible[j].rect;
          if (visible[i].el.contains(visible[j].el) || visible[j].el.contains(visible[i].el)) continue;
          if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) {
            overlaps += 1;
          }
        }
      }
      return { count: visible.length, overlaps };
    });

    expect(geometry).not.toBeNull();
    expect(geometry!.count, 'the header rendered its controls').toBeGreaterThan(2);
    expect(geometry!.overlaps, 'header controls must not sit on top of each other').toBe(0);
  });
});
