import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ExportModal } from '@/components/dialogs/ExportModal';
import type { ExportConfig, ExportJob, MasterRecording } from '@/types';

/**
 * Freemium access policy §2/§3: a guest never renders an export. The Export
 * button IS the sign-in moment — it must request authentication (preserving
 * the sheet, take and format choice), never start the pipeline, and resume
 * the exact export once the session lands.
 */

const EXPORT_CONFIG = {
  platformId: 'youtube-landscape',
  aspectRatio: '16:9',
  outputWidth: 1280,
  outputHeight: 720,
  crop: { x: 0, y: 0, width: 1280, height: 720 },
} as unknown as ExportConfig;

const MASTER = {
  id: 'master-guest',
  blob: new Blob(['video'], { type: 'video/mp4' }),
  url: 'blob:master-guest',
  mimeType: 'video/mp4',
  extension: 'mp4',
  duration: 6,
  hasAudio: true,
  sourceWidth: 1920,
  sourceHeight: 1080,
  createdAt: new Date().toISOString(),
} as MasterRecording;

beforeEach(() => {
  window.localStorage.clear();
  Object.defineProperty(URL, 'createObjectURL', { value: vi.fn(() => 'blob:mock'), writable: true });
  Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), writable: true });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function baseProps(): ComponentProps<typeof ExportModal> {
  return {
    isVisible: true,
    masterRecording: MASTER,
    onClose: vi.fn(),
    onPracticeAgain: vi.fn(),
    onOpenLibrary: vi.fn(),
    onShare: vi.fn(),
    showToast: vi.fn(),
    isAuthenticated: false,
    userPlan: 'free',
    onAuthRequired: vi.fn(),
    onDownloadLimitReached: vi.fn(),
    onStartUniversalExport: vi.fn(async () => ([
      {
        id: 'job-1',
        masterId: MASTER.id,
        config: EXPORT_CONFIG,
        status: 'done',
        stage: 'completed',
        progress: 100,
        resultBlob: new Blob(['file'], { type: 'video/mp4' }),
      },
    ] as ExportJob[])),
  };
}

describe('ExportModal guest export gate', () => {
  it('asks a guest for sign-in instead of exporting, and keeps the sheet mounted', async () => {
    const props = baseProps();
    const { rerender } = render(<ExportModal {...props} />);

    const dialog = screen.getByRole('dialog', { name: 'Export recording' });
    expect(within(dialog).getByText('Sign in to export your video')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Export video' }));

    await waitFor(() => expect(props.onAuthRequired).toHaveBeenCalledTimes(1));
    expect(props.onStartUniversalExport).not.toHaveBeenCalled();
    // The sheet survives the auth modal — the export workflow is preserved.
    expect(screen.getByRole('dialog', { name: 'Export recording' })).toBeTruthy();

    // Sign-in completes (session lands): the exact export resumes itself.
    rerender(<ExportModal {...props} isAuthenticated />);
    await waitFor(() => expect(props.onStartUniversalExport).toHaveBeenCalledTimes(1));
    // Free plan: exactly the 16:9 variant, watermarked.
    expect(props.onStartUniversalExport).toHaveBeenCalledWith(
      MASTER,
      expect.arrayContaining([expect.objectContaining({ aspectRatio: '16:9' })]),
      expect.objectContaining({ watermarkRequired: true }),
    );
  });

  it('a signed-out export attempt never reaches the pipeline even via handleExport', async () => {
    const props = baseProps();
    render(<ExportModal {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Export video' }));
    await waitFor(() => expect(props.onAuthRequired).toHaveBeenCalled());
    expect(props.onDownloadLimitReached).not.toHaveBeenCalled();
    expect(props.onStartUniversalExport).not.toHaveBeenCalled();
  });

  it('signed-in Free users still export normally (regression guard)', async () => {
    const props = baseProps();
    props.isAuthenticated = true;
    render(<ExportModal {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Export video' }));
    await waitFor(() => expect(props.onStartUniversalExport).toHaveBeenCalledTimes(1));
    expect(props.onAuthRequired).not.toHaveBeenCalled();
  });
});
