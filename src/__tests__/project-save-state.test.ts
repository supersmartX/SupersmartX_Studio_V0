import { describe, it, expect } from 'vitest';
import {
  projectSaveStatusLabel,
  projectSaveStatusSupportsRetry,
  projectSaveCloudChipLabel,
  reviewBackupLabel,
  filterProjectOptions,
  toProjectPickerOption,
} from '@/lib/studio/project-save';

/**
 * IA §3.2 "project association tail" — the save-state wording is a contract:
 * each state claims exactly what happened and nothing more. These tests pin
 * the labels so a future edit cannot make the UI claim a cloud upload that
 * did not happen (or hide one that did).
 */

describe('projectSaveStatusLabel', () => {
  it('reports a completed cloud upload', () => {
    expect(projectSaveStatusLabel({ projectName: 'Launch Video', cloud: 'uploaded' })).toBe(
      'Saved to Launch Video — Cloud upload complete',
    );
  });

  it('reports the Free-plan local-only outcome honestly', () => {
    expect(projectSaveStatusLabel({ projectName: 'Launch Video', cloud: 'device-only' })).toBe(
      'Saved to Launch Video — Stored on this device (Free plan)',
    );
  });

  it('reports a failed cloud upload', () => {
    expect(projectSaveStatusLabel({ projectName: 'Launch Video', cloud: 'failed' })).toBe(
      'Saved to Launch Video — Cloud upload failed',
    );
  });

  it('never says "Saved in this browser" — that line belongs to the local backup only', () => {
    for (const cloud of ['uploaded', 'device-only', 'failed'] as const) {
      expect(projectSaveStatusLabel({ projectName: 'P', cloud })).not.toMatch(/this browser/i);
    }
  });
});

describe('projectSaveStatusSupportsRetry', () => {
  it('offers Retry upload ONLY for a failed upload', () => {
    expect(projectSaveStatusSupportsRetry({ projectName: 'P', cloud: 'failed' })).toBe(true);
    expect(projectSaveStatusSupportsRetry({ projectName: 'P', cloud: 'uploaded' })).toBe(false);
    // Free's local-only answer is a final plan verdict, not a failure to retry.
    expect(projectSaveStatusSupportsRetry({ projectName: 'P', cloud: 'device-only' })).toBe(false);
  });
});

describe('projectSaveCloudChipLabel', () => {
  it('gives a short honest chip per state', () => {
    expect(projectSaveCloudChipLabel('uploaded')).toBe('Cloud upload complete');
    expect(projectSaveCloudChipLabel('device-only')).toBe('Stored on this device');
    expect(projectSaveCloudChipLabel('failed')).toBe('Cloud upload failed');
  });
});

describe('reviewBackupLabel', () => {
  it('wording the backup line as a THIS-BROWSER statement', () => {
    expect(reviewBackupLabel('saved')).toBe('Backup: this browser');
    expect(reviewBackupLabel('inactive')).toBe('Backup: this browser');
  });

  it('keeps the in-progress state visible', () => {
    expect(reviewBackupLabel('saving')).toMatch(/saving/i);
  });

  it('reports an unavailable local backup instead of pretending one exists', () => {
    expect(reviewBackupLabel('unavailable')).toMatch(/unavailable/i);
    expect(reviewBackupLabel('unavailable')).toMatch(/keep this tab open/i);
  });

  it('never claims a cloud upload (that is the cloud row\'s job)', () => {
    for (const state of ['saved', 'saving', 'unavailable', 'inactive'] as const) {
      expect(reviewBackupLabel(state)).not.toMatch(/cloud|upload/i);
    }
  });
});

describe('filterProjectOptions', () => {
  const projects = [
    { id: '1', name: 'Launch Video' },
    { id: '2', name: 'podcast episodes' },
    { id: '3', name: 'Client work' },
  ];

  it('returns everything for a blank query', () => {
    expect(filterProjectOptions(projects, '')).toHaveLength(3);
    expect(filterProjectOptions(projects, '   ')).toHaveLength(3);
  });

  it('filters case-insensitively on a substring', () => {
    expect(filterProjectOptions(projects, 'LAUNCH')).toEqual([{ id: '1', name: 'Launch Video' }]);
    expect(filterProjectOptions(projects, 'cast')).toEqual([{ id: '2', name: 'podcast episodes' }]);
  });

  it('returns nothing when nothing matches', () => {
    expect(filterProjectOptions(projects, 'zzz')).toEqual([]);
  });
});

describe('toProjectPickerOption', () => {
  it('accepts the { project } shape GET/POST /api/projects return', () => {
    expect(toProjectPickerOption({ id: 'p1', name: 'Launch' })).toEqual({ id: 'p1', name: 'Launch' });
  });

  it('falls back to a generic name when the row has none', () => {
    expect(toProjectPickerOption({ id: 'p1', name: '   ' })).toEqual({ id: 'p1', name: 'Project' });
  });

  it('rejects rows without an id (they cannot be linked)', () => {
    expect(toProjectPickerOption(null)).toBeNull();
    expect(toProjectPickerOption('nope')).toBeNull();
    expect(toProjectPickerOption({ name: 'No id' })).toBeNull();
    expect(toProjectPickerOption({ id: '', name: 'Empty id' })).toBeNull();
    expect(toProjectPickerOption(['not', 'an', 'object'])).toBeNull();
  });
});
