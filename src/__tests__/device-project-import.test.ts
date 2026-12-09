import { beforeEach, describe, expect, it, vi } from 'vitest';

const { saveLocalProject, enqueueDeviceBackup, ensureLocalDurability, probeMediaDuration, mediaTypeOfFile, validateUploadFile } = vi.hoisted(() => ({
  saveLocalProject: vi.fn(),
  enqueueDeviceBackup: vi.fn(),
  ensureLocalDurability: vi.fn(),
  probeMediaDuration: vi.fn(),
  mediaTypeOfFile: vi.fn(),
  validateUploadFile: vi.fn(),
}));

vi.mock('@/lib/local-projects-store', () => ({ saveLocalProject }));
vi.mock('@/lib/media-backup', () => ({ enqueueDeviceBackup }));
vi.mock('@/lib/local-storage-status', () => ({ ensureLocalDurability }));
vi.mock('@/lib/media-import', () => ({ mediaTypeOfFile, probeMediaDuration }));
vi.mock('@/lib/upload-validation', () => ({ validateUploadFile }));
vi.mock('@/lib/project-compositions', () => ({ createDefaultTimeline: () => ({ tracks: [] }) }));

import {
  LOW_STORAGE_WARNING,
  defaultProjectNameForFile,
  importFileAsDeviceProject,
  newDeviceProjectId,
} from '@/lib/device-project-import';

/**
 * The one local-first import path shared by the Studio landing's
 * "Import Video" and the global Create dialog's Edit tab. Pinned here so the
 * two callers cannot drift: identical validation, an orphan-free failure
 * story (no project row for an invalid file), and never reporting success
 * when IndexedDB refused the save.
 */
describe('device project import', () => {
  beforeEach(() => {
    saveLocalProject.mockReset().mockResolvedValue(undefined);
    enqueueDeviceBackup.mockReset().mockResolvedValue(undefined);
    ensureLocalDurability.mockReset().mockResolvedValue({ low: false });
    probeMediaDuration.mockReset().mockResolvedValue(12.5);
    mediaTypeOfFile.mockReset().mockReturnValue('video');
    validateUploadFile.mockReset().mockReturnValue(null);
  });

  const file = (name: string, type = 'video/mp4') => new File(['bytes'], name, { type });

  it('derives the default project name from the filename', () => {
    expect(defaultProjectNameForFile(file('demo.mp4'))).toBe('demo');
    expect(defaultProjectNameForFile(file('lesson 01.mov'))).toBe('lesson 01');
  });

  it('mints device-project ids with the local- prefix the editor keys on', () => {
    expect(newDeviceProjectId()).toMatch(/^local-/);
  });

  it('rejects unsupported files without writing a project row', async () => {
    mediaTypeOfFile.mockReturnValue(null);

    await expect(importFileAsDeviceProject(file('notes.pdf', 'application/pdf'))).rejects.toThrow(
      'Unsupported file: notes.pdf',
    );
    expect(saveLocalProject).not.toHaveBeenCalled();
    expect(enqueueDeviceBackup).not.toHaveBeenCalled();
  });

  it('surfaces validation failures and writes nothing', async () => {
    validateUploadFile.mockReturnValue('File exceeds the 500 MB limit.');

    await expect(importFileAsDeviceProject(file('huge.mp4'))).rejects.toThrow('File exceeds the 500 MB limit.');
    expect(saveLocalProject).not.toHaveBeenCalled();
  });

  it('saves a local- project carrying the probed media and returns its id', async () => {
    const media = file('demo.mp4');

    const result = await importFileAsDeviceProject(media);

    expect(saveLocalProject).toHaveBeenCalledTimes(1);
    const saved = saveLocalProject.mock.calls[0][0];
    expect(saved.id).toMatch(/^local-/);
    expect(saved.name).toBe('demo');
    expect(saved.media).toHaveLength(1);
    expect(saved.media[0]).toMatchObject({
      name: 'demo.mp4',
      type: 'video',
      mimeType: 'video/mp4',
      durationSeconds: 12.5,
      blob: media,
    });
    expect(result).toEqual({
      localId: saved.id,
      name: 'demo',
      type: 'video',
      durationSeconds: 12.5,
    });
  });

  it('honours an explicit name over the filename', async () => {
    const result = await importFileAsDeviceProject(file('demo.mp4'), { name: '  Weekly update  ' });

    expect(saveLocalProject.mock.calls[0][0].name).toBe('Weekly update');
    expect(result.name).toBe('Weekly update');
  });

  it('skips the duration probe when the caller already probed', async () => {
    await importFileAsDeviceProject(file('demo.mp4'), { durationSeconds: 42 });

    expect(probeMediaDuration).not.toHaveBeenCalled();
    expect(saveLocalProject.mock.calls[0][0].media[0].durationSeconds).toBe(42);
  });

  it('queues the background cloud backup only when asked', async () => {
    const media = file('demo.mp4');
    await importFileAsDeviceProject(media, { backup: true });
    expect(enqueueDeviceBackup).toHaveBeenCalledTimes(1);
    expect(enqueueDeviceBackup).toHaveBeenCalledWith(saveLocalProject.mock.calls[0][0]);

    enqueueDeviceBackup.mockClear();
    await importFileAsDeviceProject(media, { backup: false });
    expect(enqueueDeviceBackup).not.toHaveBeenCalled();
  });

  it('warns about low device storage without blocking the import', async () => {
    ensureLocalDurability.mockResolvedValue({ low: true });
    const onStorageWarning = vi.fn();

    const result = await importFileAsDeviceProject(file('demo.mp4'), { onStorageWarning });

    // Navigation-safe: the import resolves first, the warning lands after.
    expect(result.localId).toMatch(/^local-/);
    await vi.waitFor(() => expect(onStorageWarning).toHaveBeenCalledWith(LOW_STORAGE_WARNING));
  });

  it('propagates an IndexedDB save failure instead of reporting success', async () => {
    saveLocalProject.mockRejectedValue(new Error('QuotaExceededError'));

    await expect(importFileAsDeviceProject(file('demo.mp4'))).rejects.toThrow('QuotaExceededError');
    expect(enqueueDeviceBackup).not.toHaveBeenCalled();
  });
});
