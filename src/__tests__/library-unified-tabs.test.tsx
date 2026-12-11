/**
 * Library tabs regression test.
 *
 * The Library page must present ONE tab system: original recordings plus the
 * reusable video/image/audio/generated media assets. Saved exports live in the
 * /exports hub only — duplicating them as a Library tab was confusing and is
 * deliberately covered here so it cannot come back. Export itself is one click
 * from the asset/recording, opening the sheet in place.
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

vi.mock('@/lib/recording-store', () => ({
  saveRecording: (recording: { id: string }) => db.save(recording),
  deleteRecording: async (id: string) => { db.rows.delete(id); },
  getAllRecordings: () => db.all(),
  getLatestRecording: async () => null,
  cleanupExpired: async () => 0,
  getRecording: async (id: string) => (db.rows.get(id) as { id: string } | undefined) ?? null,
  renameRecording: async () => {},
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

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock('@/components/auth/AuthModal', () => ({ AuthModal: () => null }));
vi.mock('@/components/library/ProjectPickerModal', () => ({ ProjectPickerModal: () => null }));

// The export sheet is heavy and has its own suite; here we only assert that the
// Library hands it the right asset in place (no navigation).
vi.mock('@/components/dialogs/ExportModal', () => ({
  ExportModal: ({ isVisible, masterRecording, origin }: { isVisible: boolean; masterRecording: { id: string } | null; origin: string }) => (
    isVisible ? <div data-testid="export-sheet" data-origin={origin} data-master={masterRecording?.id} /> : null
  ),
}));

vi.mock('@/components/library/MediaAssetCard', () => ({
  MediaAssetCard: ({ asset, onDelete, onExport }: { asset: MediaAsset; onDelete: (id: string) => void; onExport?: (asset: MediaAsset) => void }) => (
    <article data-testid={`asset-${asset.id}`}>
      <div>{asset.name}</div>
      {onExport && asset.type === 'video' && (
        <button type="button" onClick={() => onExport(asset)}>Export {asset.name}</button>
      )}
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
    if (url.endsWith('/api/media-assets/asset-1')) {
      return { ok: true, json: async () => ({ asset: { ...MEDIA_ASSET, signedUrl: '/signed/clip.mp4' } }) };
    }
    if (url.includes('/signed/clip.mp4')) {
      return { ok: true, blob: async () => new Blob(['clip-bytes'], { type: 'video/mp4' }) };
    }
    if (url.includes('/api/media-assets')) {
      return { ok: true, json: async () => ({ assets: [MEDIA_ASSET] }) };
    }
    return { ok: true, json: async () => ({}) };
  }));
}

beforeEach(() => {
  db.reset();
  stubFetch();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('RecordingsPanel flat (Library tab) mode', () => {
  it('dashboard mode keeps the boxed layout with the dashboard header', async () => {
    await db.save(storedRow('rec-1', TAKE_A, '2026-01-01T00:00:00.000Z'));
    render(<RecordingsPanel />);

    expect(await screen.findByRole('heading', { name: 'Recordings' })).toBeInTheDocument();
    expect(screen.getByText('Original recordings')).toBeInTheDocument();
    expect(screen.getByText('Available for 24 hours')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Preview video/i })).toBeInTheDocument();
  });

  it('sectionOnly "all" renders recordings flat and drops the dashboard header and boxes', async () => {
    await db.save(storedRow('rec-1', TAKE_A, '2026-01-01T00:00:00.000Z'));
    render(<RecordingsPanel sectionOnly="all" />);

    expect(await screen.findByText('Original recordings')).toBeInTheDocument();
    expect(screen.queryByText('Saved exports')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Recordings' })).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Preview video/i })).toBeInTheDocument();
  });

  it('sectionOnly "recordings" shows recordings and offers one-click Export', async () => {
    await db.save(storedRow('rec-1', TAKE_A, '2026-01-01T00:00:00.000Z'));
    const onExportRecording = vi.fn();
    render(<RecordingsPanel sectionOnly="recordings" onExportRecording={onExportRecording} />);

    expect(await screen.findByRole('button', { name: /Preview video/i })).toBeInTheDocument();
    expect(screen.queryByText('Saved exports')).not.toBeInTheDocument();
    // The card's own Export action hands the stored take straight to the sheet.
    const exportButtons = screen.getAllByRole('button', { name: /^Export/ });
    expect(exportButtons.length).toBeGreaterThan(0);
    fireEvent.click(exportButtons[0]);
    expect(onExportRecording).toHaveBeenCalledTimes(1);
    expect(onExportRecording.mock.calls[0][0].id).toBe('rec-1');
  });
});

describe('Library page — one tab row for everything', () => {
  it('All tab shows recordings and media assets together, with no Exports tab', async () => {
    await db.save(storedRow('rec-1', TAKE_A, '2026-01-01T00:00:00.000Z'));
    render(<LibraryPage />);

    const tabs = await screen.findAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['All', 'Recordings', 'Video', 'Image', 'Audio', 'Generated']);

    expect(await screen.findByText('Original recordings')).toBeInTheDocument();
    expect(screen.getByText('Media assets')).toBeInTheDocument();
    expect(screen.getByTestId('asset-asset-1')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Preview video/i })).toBeInTheDocument();
    expect(screen.queryByText('Saved exports')).not.toBeInTheDocument();
  });

  it('Recordings tab shows only original recordings', async () => {
    await db.save(storedRow('rec-1', TAKE_A, '2026-01-01T00:00:00.000Z'));
    render(<LibraryPage />);

    fireEvent.click(await screen.findByRole('tab', { name: 'Recordings' }));
    expect(await screen.findByRole('button', { name: /Preview video/i })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('asset-asset-1')).not.toBeInTheDocument());
  });

  it('exporting a recording opens the export sheet in place', async () => {
    await db.save(storedRow('rec-1', TAKE_A, '2026-01-01T00:00:00.000Z'));
    render(<LibraryPage />);

    fireEvent.click(await screen.findByRole('tab', { name: 'Recordings' }));
    const exportButtons = await screen.findAllByRole('button', { name: /^Export/ });
    fireEvent.click(exportButtons[0]);

    const sheet = await screen.findByTestId('export-sheet');
    expect(sheet).toHaveAttribute('data-origin', 'library');
    expect(sheet).toHaveAttribute('data-master', 'rec-1');
  });

  it('exporting an imported video asset opens the same sheet in place', async () => {
    render(<LibraryPage />);

    fireEvent.click(await screen.findByRole('tab', { name: 'Video' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Export clip.mp4' }));

    const sheet = await screen.findByTestId('export-sheet');
    expect(sheet).toHaveAttribute('data-origin', 'library');
    expect(sheet).toHaveAttribute('data-master', 'asset-1');
  });

  it('type tabs (Video) show only media assets of that type', async () => {
    await db.save(storedRow('rec-1', TAKE_A, '2026-01-01T00:00:00.000Z'));
    render(<LibraryPage />);

    fireEvent.click(await screen.findByRole('tab', { name: 'Video' }));
    expect(await screen.findByTestId('asset-asset-1')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: /Preview video/i })).not.toBeInTheDocument());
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
