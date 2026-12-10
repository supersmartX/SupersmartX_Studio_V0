/**
 * Library unified tabs regression test.
 *
 * The Library page must present ONE tab system for everything: original
 * recordings and saved exports are tabs alongside video/image/audio/generated
 * media assets — they must NOT be laid out as separate dashboard boxes with a
 * different arrangement. The panel's flat `sectionOnly` mode is what makes the
 * recordings/exports content render under the page's tabs, so these tests
 * drive both the panel mode and the real Library page composition.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ShellProvider } from '@/components/shell/ShellContext';
import type { MediaAsset } from '@/components/library/library-filters';
import type { StoredRecording } from '@/lib/recording-store';

/* A real, Map-backed stand-in for the IndexedDB `recordings` store, same
 * pattern as recording-workflow-ownership.test.tsx. */
const { db } = vi.hoisted(() => {
  const rows = new Map<string, unknown>();
  return {
    db: {
      rows,
      reset: () => rows.clear(),
      save: async (recording: { id: string }) => {
        rows.set(recording.id, recording);
      },
      all: async () =>
        [...rows.values()].sort(
          (a, b) => new Date((b as { createdAt: string }).createdAt).getTime() - new Date((a as { createdAt: string }).createdAt).getTime(),
        ),
    },
  };
});

const localExportRows: Array<{ id: string; platform: string; outputWidth: number; outputHeight: number; fileSize: number; createdAt: string; blob: Blob }> = [];

vi.mock('@/lib/recording-store', () => ({
  saveRecording: (recording: { id: string }) => db.save(recording),
  deleteRecording: async (id: string) => { db.rows.delete(id); },
  getAllRecordings: () => db.all(),
  getLatestRecording: async () => null,
  cleanupExpired: async () => 0,
  getRecording: async (id: string) => (db.rows.get(id) as { id: string } | undefined) ?? null,
  renameRecording: async () => {},
}));

vi.mock('@/lib/local-exports-store', () => ({
  LOCAL_EXPORTS_CHANGED_EVENT: 'sxs:local-exports-changed',
  getAllLocalExports: async () => localExportRows,
  deleteLocalExport: async (id: string) => {
    const index = localExportRows.findIndex((e) => e.id === id);
    if (index >= 0) localExportRows.splice(index, 1);
  },
  saveLocalExport: async (exp: { id: string }) => { localExportRows.push(exp as never); },
  cleanupExpiredLocalExports: async () => 0,
}));

vi.mock('next-auth/react', () => ({
  useSession: () => ({
    data: { user: { plan: 'creator_monthly' } },
    status: 'authenticated',
  }),
}));

vi.mock('@/components/shell/AppShell', () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => (
    <ShellProvider>
      <div>{children}</div>
    </ShellProvider>
  ),
}));

// The page routes recording exports to the Studio with a ?recording=<id>
// intent, which needs the App Router context in tests.
const routerPush = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: routerPush, replace: vi.fn() }),
}));

vi.mock('@/components/auth/AuthModal', () => ({ AuthModal: () => null }));
vi.mock('@/components/library/ProjectPickerModal', () => ({ ProjectPickerModal: () => null }));
vi.mock('@/components/library/MediaAssetCard', () => ({
  MediaAssetCard: ({ asset, onDelete }: { asset: MediaAsset; onDelete: (id: string) => void }) => (
    <article data-testid={`asset-${asset.id}`}>
      <div>{asset.name}</div>
      <button type="button" onClick={() => onDelete(asset.id)}>Delete {asset.name}</button>
    </article>
  ),
}));

import { RecordingsPanel } from '@/components/studio/library/LibraryPanel';
import LibraryPage from '@/app/library/page';

const TAKE_A = new Blob(['take-a-bytes'], { type: 'video/webm' });

function storedRow(id: string, blob: Blob, createdAt: string): StoredRecording {
  return {
    id,
    name: '',
    blob,
    mimeType: 'video/webm',
    extension: 'webm',
    duration: 6.4,
    hasAudio: true,
    width: 1920,
    height: 1080,
    aspectRatio: '16:9',
    createdAt,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
}

const CLOUD_EXPORT = {
  id: 'exp-1',
  r2Key: 'exports/exp-1.mp4',
  platform: 'youtube-landscape',
  outputWidth: 1920,
  outputHeight: 1080,
  fileSize: 1024,
  createdAt: '2026-01-02T00:00:00.000Z',
  status: 'ready',
};

const MEDIA_ASSET: MediaAsset = {
  id: 'asset-1',
  userId: 'user-1',
  r2Key: 'media/user-1/clip.mp4',
  name: 'clip.mp4',
  type: 'video',
  metadata: { source: 'upload' },
  durationSeconds: 2,
  width: 640,
  height: 360,
  mimeType: 'video/mp4',
  sizeBytes: 512,
  createdAt: '2026-01-03T00:00:00.000Z',
};

// jsdom implements neither static.
const RealURL = globalThis.URL;
RealURL.createObjectURL = vi.fn(() => 'blob:http://localhost/obj');
RealURL.revokeObjectURL = vi.fn();

function stubFetch() {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/api/media-assets')) {
      return { ok: true, json: async () => ({ assets: [MEDIA_ASSET] }) };
    }
    if (url.includes('/api/exports')) {
      return { ok: true, json: async () => ({ exports: [CLOUD_EXPORT] }) };
    }
    return { ok: true, json: async () => ({}) };
  }));
}

beforeEach(() => {
  db.reset();
  localExportRows.length = 0;
  stubFetch();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('RecordingsPanel flat (Library tab) mode', () => {
  it('dashboard mode keeps the boxed two-column layout with the dashboard header', async () => {
    await db.save(storedRow('rec-1', TAKE_A, '2026-01-01T00:00:00.000Z'));
    render(<RecordingsPanel isAuthenticated userPlan="creator_monthly" />);

    expect(await screen.findByRole('heading', { name: 'Recordings' })).toBeInTheDocument();
    expect(screen.getByText('Original recordings')).toBeInTheDocument();
    expect(screen.getByText('Available for 24 hours')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Preview video/i })).toBeInTheDocument();
  });

  it('sectionOnly "all" renders both groups flat and drops the dashboard header and boxes', async () => {
    await db.save(storedRow('rec-1', TAKE_A, '2026-01-01T00:00:00.000Z'));
    render(<RecordingsPanel sectionOnly="all" isAuthenticated userPlan="creator_monthly" />);

    // Group labels orient the combined view; the dashboard chrome is gone.
    expect(await screen.findByText('Original recordings')).toBeInTheDocument();
    expect(screen.getByText('Saved exports')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Recordings' })).not.toBeInTheDocument();
    expect(screen.queryByText('Available for 24 hours')).not.toBeInTheDocument();

    // Recordings and exports content is really there.
    expect(await screen.findByRole('button', { name: /Preview video/i })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Download' })).toBeInTheDocument();
  });

  it('sectionOnly "recordings" shows only the recordings group', async () => {
    await db.save(storedRow('rec-1', TAKE_A, '2026-01-01T00:00:00.000Z'));
    render(<RecordingsPanel sectionOnly="recordings" isAuthenticated userPlan="creator_monthly" />);

    expect(await screen.findByRole('button', { name: /Preview video/i })).toBeInTheDocument();
    expect(screen.queryByText('Saved exports')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download' })).not.toBeInTheDocument();
  });

  it('sectionOnly "exports" shows only the exports group', async () => {
    await db.save(storedRow('rec-1', TAKE_A, '2026-01-01T00:00:00.000Z'));
    render(<RecordingsPanel sectionOnly="exports" isAuthenticated userPlan="creator_monthly" />);

    expect(await screen.findByRole('button', { name: 'Download' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Preview video/i })).not.toBeInTheDocument();
    expect(screen.queryByText('Original recordings')).not.toBeInTheDocument();
  });
});

describe('Library page — one tab row for everything', () => {
  it('All tab shows recordings, exports and media assets together', async () => {
    await db.save(storedRow('rec-1', TAKE_A, '2026-01-01T00:00:00.000Z'));
    render(<LibraryPage />);

    const tabs = await screen.findAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['All', 'Recordings', 'Video', 'Image', 'Audio', 'Generated', 'Exports']);

    expect(await screen.findByText('Original recordings')).toBeInTheDocument();
    expect(screen.getByText('Saved exports')).toBeInTheDocument();
    expect(screen.getByText('Media assets')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Preview video/i })).toBeInTheDocument();
    expect(screen.getByTestId('asset-asset-1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument();
  });

  it('Recordings tab shows only original recordings', async () => {
    await db.save(storedRow('rec-1', TAKE_A, '2026-01-01T00:00:00.000Z'));
    render(<LibraryPage />);

    fireEvent.click(await screen.findByRole('tab', { name: 'Recordings' }));
    expect(await screen.findByRole('button', { name: /Preview video/i })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('asset-asset-1')).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Download' })).not.toBeInTheDocument();
  });

  it('Exports tab shows only saved exports', async () => {
    await db.save(storedRow('rec-1', TAKE_A, '2026-01-01T00:00:00.000Z'));
    render(<LibraryPage />);

    fireEvent.click(await screen.findByRole('tab', { name: 'Exports' }));
    expect(await screen.findByRole('button', { name: 'Download' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: /Preview video/i })).not.toBeInTheDocument());
    expect(screen.queryByTestId('asset-asset-1')).not.toBeInTheDocument();
  });

  it('type tabs (Video) show only media assets of that type', async () => {
    await db.save(storedRow('rec-1', TAKE_A, '2026-01-01T00:00:00.000Z'));
    render(<LibraryPage />);

    fireEvent.click(await screen.findByRole('tab', { name: 'Video' }));
    expect(await screen.findByTestId('asset-asset-1')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: /Preview video/i })).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Download' })).not.toBeInTheDocument();
  });

  it('uses roving arrow-key navigation for the library tabs', async () => {
    render(<LibraryPage />);

    const tabs = await screen.findAllByRole('tab');
    expect(tabs[0]).toHaveAttribute('tabindex', '0');
    fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });

    expect(tabs[1]).toHaveFocus();
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[0]).toHaveAttribute('tabindex', '-1');
  });

  it('searches media assets and exposes a clear-search empty state', async () => {
    render(<LibraryPage />);

    expect(await screen.findByTestId('asset-asset-1')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search media assets' }), { target: { value: 'no-match' } });

    expect(await screen.findByText('No media assets match “no-match”')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(await screen.findByTestId('asset-asset-1')).toBeInTheDocument();
  });

  it('confirms asset deletion in the shared accessible dialog', async () => {
    render(<LibraryPage />);

    expect(await screen.findByTestId('asset-asset-1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete clip.mp4' }));
    expect(await screen.findByRole('alertdialog', { name: 'Delete media asset?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete asset' }));

    await waitFor(() => expect(screen.queryByTestId('asset-asset-1')).not.toBeInTheDocument());
  });
});
