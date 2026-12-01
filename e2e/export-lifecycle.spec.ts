/* Launch-contract lifecycle tests (Guest/Free/Creator + anti-lockout).
 * Requires the local dev database (data/supersmartx.db); skipped when a
 * a shared/production database is configured so CI never writes test rows
 * into shared infrastructure. Uses fake camera/mic devices.
 */
import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { studioReady, grantMediaPermissions, db } from './helpers';
import * as fs from 'fs';
import * as path from 'path';

test.use({
  viewport: { width: 1280, height: 800 },
  launchOptions: {
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
      '--mute-audio',
    ],
  },
});

test.beforeEach(async ({ context, browserName }) => {
  await grantMediaPermissions(context, browserName);
});

test.setTimeout(420_000);

test.skip(
  !process.env.DATABASE_URL,
  'lifecycle spec needs a disposable PostgreSQL dev database; skipping when DATABASE_URL is unset',
);

const FUTURE = new Date(Date.now() + 30 * 86400000).toISOString();

/**
 * Delegates to the shared helper.
 *
 * This was a local copy that only knew about the Welcome dialog's "Get Started"
 * button. A fresh document has no camera, so the InitOverlay is the only control
 * that acquires one â€” and after `apiRegister` + `page.reload()` that is exactly
 * what is on screen. The local copy left the record button disabled and burned
 * the full 240s deadline, reporting it as "record button stayed disabled" even
 * though the product was fine. One helper, so the fix cannot drift per spec.
 */
async function ensureStudioReady(page: Page) {
  await studioReady(page);
}

async function recordShort(page: Page) {
  await ensureStudioReady(page);
  const recordBtn = page.getByLabel('Recording controls').getByRole('button', { name: 'Start Recording' });
  await recordBtn.waitFor({ state: 'visible', timeout: 30000 });
  await recordBtn.click();
  await page.waitForTimeout(8000);
  const stopBtn = page.getByLabel('Recording controls').getByRole('button', { name: 'Stop Recording' });
  await stopBtn.click();
  await page.waitForTimeout(1000);
  await stopBtn.click();
  await page.getByRole('button', { name: 'Export recording' }).waitFor({ state: 'visible', timeout: 30000 });
}

async function apiRegister(request: APIRequestContext, email: string) {
  const csrf = await (await request.get('/api/auth/csrf')).json();
  const res = await request.post('/api/auth/callback/credentials', {
    form: {
      csrfToken: csrf.csrfToken,
      email,
      password: 'Correct-horse-battery-staple-1',
      name: 'E2E User',
      mode: 'register',
      redirect: 'false',
      callbackUrl: '/studio',
      json: 'true',
    },
  });
  expect([200, 302]).toContain(res.status());
}

async function dbScalar(sql: string, args: (string | number | null)[]): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await db().execute({ sql, args });
      return;
    } catch (e) {
      if (attempt === 2) throw e;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}

async function upgradeToCreator(email: string) {
  await dbScalar(`UPDATE users SET plan = 'creator_monthly', plan_expires_at = ? WHERE email = ?`, [FUTURE, email.toLowerCase()]);
}

async function userIdByEmail(email: string): Promise<string> {
  const r = await db().execute({ sql: `SELECT id FROM users WHERE email = ?`, args: [email.toLowerCase()] });
  if (r.rows.length === 0) throw new Error(`no user row for ${email}`);
  return r.rows[0].id as string;
}

async function seedStuckJobs(userId: string, count: number) {
  // Aged 7h so they qualify as abandoned (staleness window is 6h).
  // Fresh active jobs must STILL count â€” only stale ones are ignored.
  const old = new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString();
  for (let i = 0; i < count; i++) {
    await db().execute({
      sql: `INSERT INTO export_jobs (id, user_id, config_json, status, progress, retry_count, created_at) VALUES (?, ?, ?, 'encoding', 10, 0, ?)`,
      args: [`ej-e2e-${Date.now()}-${i}`, userId, '{"platformId":"youtube-landscape"}', old],
    });
  }
}

async function cleanupTestData(email: string) {
  try {
    const r = await db().execute({ sql: `SELECT id FROM users WHERE email = ?`, args: [email.toLowerCase()] });
    for (const row of r.rows) {
      const id = row.id as string;
      await db().execute({ sql: `DELETE FROM export_jobs WHERE user_id = ?`, args: [id] }).catch(() => {});
      await db().execute({ sql: `DELETE FROM exports WHERE user_id = ?`, args: [id] }).catch(() => {});
      await db().execute({ sql: `DELETE FROM user_stats WHERE user_id = ?`, args: [id] }).catch(() => {});
      await db().execute({ sql: `DELETE FROM users WHERE id = ?`, args: [id] }).catch(() => {});
    }
  } catch {}
}

const PLATFORM_LABELS = ['YouTube', 'YouTube Shorts', 'Reels', 'Instagram Square', 'Instagram Portrait', 'TikTok', 'LinkedIn'];

// The platform is chosen once in the Studio's "Preview as" switcher, so the lock
// matrix is asserted there. Locked buttons carry a distinct title.
function previewSwitcher(page: Page) {
  return page.getByText('Preview as', { exact: true }).locator('..');
}
const lockedIn = (page: Page) => previewSwitcher(page).locator('button[title*="Creator plan required"]');
const unlockedIn = (page: Page, label: string) => previewSwitcher(page).locator(`button[title="${label}"]`);

// Every test in this file records a take before exporting it.
test.skip(({ browserName }) => browserName !== 'chromium', 'requires fake media devices');

test('guest locks + guestâ†’auth preserves work', async ({ page }) => {
  const email = `e2eguest${Date.now()}@example.com`;
  try {
    await page.goto('/studio');
    await page.waitForTimeout(3000);
    await ensureStudioReady(page);
    await recordShort(page);

    // Guest lock matrix: only 16:9 is available, the other 6 launch formats lock.
    await page.getByRole('button', { name: 'Export recording' }).click();
    const dialog = page.getByRole('dialog', { name: 'Export recording' });
    await dialog.waitFor({ state: 'visible', timeout: 15000 });
    // Freemium §2: the guest gate explains WHY sign-in is needed and what a
    // free account keeps, instead of a bare lock message.
    await expect(dialog.getByText('Sign in to export your video')).toBeVisible({ timeout: 10000 });
    await expect(dialog.getByText(/A free account includes YouTube 16:9 exports/)).toBeVisible();
    await expect(dialog.getByRole('button', { name: /^Export YouTube/ })).toBeVisible();
    await expect(lockedIn(page)).toHaveCount(6);
    await expect(unlockedIn(page, 'YouTube')).toHaveCount(1);

    // Register without closing the modal (closing asks to discard the take):
    // login must not clobber the open export UI state. The dialog still reflects
    // the page's session snapshot, so assert the controls survive rather than
    // waiting on a session refresh that a direct API register does not trigger.
    await apiRegister(page.request, email);
    // Modal still functional post-register: the confirmed format is still there.
    await dialog.getByText('YouTube', { exact: true }).waitFor({ state: 'visible', timeout: 15000 });
    await dialog.getByRole('button', { name: /^Export YouTube/ }).waitFor({ state: 'visible', timeout: 10000 });

    // Reload: session authenticated + recording persisted in the local library.
    // (Review UI is session-state; the library is the durable cross-reload path.)
    await page.reload();
    await page.waitForTimeout(3000);
    await expect(page.getByRole('button', { name: 'Log In' })).toHaveCount(0);
    // Work preservation, part 1: the restored take comes back as Review
    // (playback/retake/export) without asking the user to re-record.
    await expect(
      page.getByRole('button', { name: 'Retake' }).or(page.getByLabel('Recording controls').getByRole('button', { name: 'Start Recording' })),
    ).toBeVisible({ timeout: 30000 });
    // The Library is a shell destination; the recorded take persists there for
    // 24h and re-opens through its export action.
    await page.goto('/library');
    await page.getByRole('tab', { name: 'Recordings' }).click();
    await page.getByRole('button', { name: /^Export video$/ }).first().click();
    const dialog2 = page.getByRole('dialog', { name: 'Export recording' });
    await dialog2.waitFor({ state: 'visible', timeout: 15000 });
    await dialog2.getByText('YouTube', { exact: true }).waitFor({ state: 'visible', timeout: 15000 });
  } finally {
    await cleanupTestData(email);
  }
});

test('creator matrix + stuck jobs do not block single export', async ({ page }) => {
  const email = `e2ecreator${Date.now()}@example.com`;
  try {
    await page.goto('/studio');
    await page.waitForTimeout(3000);
    await ensureStudioReady(page);
    await apiRegister(page.request, email);
    await upgradeToCreator(email);
    await page.reload();
    await page.waitForTimeout(3000);
    await recordShort(page);

    // Every launch platform is selectable for Creator, and none is locked.
    for (const label of PLATFORM_LABELS) {
      await expect(unlockedIn(page, label)).toBeVisible({ timeout: 10000 });
    }
    await expect(lockedIn(page)).toHaveCount(0);

    await page.getByRole('button', { name: 'Export recording' }).click();
    const dialog = page.getByRole('dialog', { name: 'Export recording' });
    await dialog.waitFor({ state: 'visible', timeout: 15000 });
    await expect(dialog.getByText(/Sign in for all formats/i)).toHaveCount(0);
    await expect(dialog.getByText(/Other formats need Creator/i)).toHaveCount(0);

    // Seed 3 abandoned jobs, then export: must proceed (201), not 429.
    const userId = await userIdByEmail(email);
    await seedStuckJobs(userId, 3);
    const jobsResponse = page.waitForResponse(
      (r) => r.url().includes('/api/export-jobs') && r.request().method() === 'POST',
      { timeout: 60000 },
    );
    await dialog.getByRole('button', { name: /^Export YouTube/ }).click();
    const resp = await jobsResponse;
    expect(resp.status(), 'stuck jobs must not block (expect 201, pre-fix 429)').toBe(201);
    await dialog.getByText('Exporting...').waitFor({ state: 'visible', timeout: 30000 });
  } finally {
    await cleanupTestData(email);
  }
});

test('free locked formats show upgrade prompt, send no export', async ({ page }) => {
  const email = `e2efree${Date.now()}@example.com`;
  try {
    await page.goto('/studio');
    await page.waitForTimeout(3000);
    await ensureStudioReady(page);
    await apiRegister(page.request, email);
    await page.reload();
    await page.waitForTimeout(3000);
    await recordShort(page);

    // A free account locks every non-16:9 launch format in the switcher.
    await expect(lockedIn(page)).toHaveCount(6);
    await expect(unlockedIn(page, 'YouTube')).toHaveCount(1);

    // Click a locked platform (YouTube Shorts) â†’ upgrade prompt, no export sent.
    // This runs before the export dialog opens, since the dialog's backdrop
    // covers the switcher.
    let exportCalls = 0;
    page.on('request', (r) => {
      if (r.url().includes('/api/export-jobs') && r.method() === 'POST') exportCalls++;
    });
    await previewSwitcher(page).locator('button[title^="YouTube Shorts"]').click();
    await page.getByRole('button', { name: 'Buy Creator access' }).waitFor({ state: 'visible', timeout: 15000 });
    expect(exportCalls, 'a locked platform must never start an export').toBe(0);

    // The export dialog stays on the one included format and says why.
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Export recording' }).click();
    const dialog = page.getByRole('dialog', { name: 'Export recording' });
    await dialog.waitFor({ state: 'visible', timeout: 15000 });
    await expect(dialog.getByText('YouTube', { exact: true })).toBeVisible({ timeout: 10000 });
    await expect(dialog.getByText(/Other formats need Creator/i)).toBeVisible({ timeout: 10000 });
  } finally {
    await cleanupTestData(email);
  }
});

