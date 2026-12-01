import { describe, it, expect } from 'vitest';
import {
  canClientTransitionJob,
  isActiveJobStatus,
  isTerminalJobStatus,
  ACTIVE_JOB_STATUSES,
  TERMINAL_JOB_STATUSES,
} from './job-transitions';
import type { ExportJobStatus } from '@/types/db';

const ALL_STATUSES: ExportJobStatus[] = [
  'pending',
  'encoding',
  'uploading',
  'finalizing',
  'completed',
  'failed',
  'cancelled',
];

/**
 * Pure unit tests for the client-authored export-job state machine (no
 * database). The PATCH route (/api/export-jobs/[id]) must accept exactly these
 * transitions and nothing else; the cases below document the contract:
 *
 *  - same-status writes are progress updates, always allowed;
 *  - `cancelled` is reachable ONLY from pending/encoding/uploading;
 *  - terminal states (completed/failed/cancelled) never leave;
 *  - completion is never client-authored (server owns it via
 *    atomicFinalizeExport), and `finalizing` is server-owned too.
 */
describe('canClientTransitionJob (client PATCH state machine)', () => {
  it('allows same-status updates (progress writes) from every state', () => {
    for (const status of ALL_STATUSES) {
      expect(canClientTransitionJob(status, status), status).toBe(true);
    }
  });

  it('allows the forward progress transitions from active states', () => {
    expect(canClientTransitionJob('pending', 'encoding')).toBe(true);
    expect(canClientTransitionJob('pending', 'uploading')).toBe(true);
    expect(canClientTransitionJob('pending', 'failed')).toBe(true);
    expect(canClientTransitionJob('encoding', 'uploading')).toBe(true);
    expect(canClientTransitionJob('encoding', 'failed')).toBe(true);
    expect(canClientTransitionJob('uploading', 'failed')).toBe(true);
  });

  it('allows cancellation from every active progress phase', () => {
    expect(canClientTransitionJob('pending', 'cancelled')).toBe(true);
    expect(canClientTransitionJob('encoding', 'cancelled')).toBe(true);
    expect(canClientTransitionJob('uploading', 'cancelled')).toBe(true);
  });

  it('rejects cancellation from server-owned and terminal states', () => {
    expect(canClientTransitionJob('finalizing', 'cancelled')).toBe(false);
    expect(canClientTransitionJob('completed', 'cancelled')).toBe(false);
    expect(canClientTransitionJob('failed', 'cancelled')).toBe(false);
    expect(canClientTransitionJob('cancelled', 'cancelled')).toBe(true); // same-state no-op
  });

  it('never lets the client author completion', () => {
    expect(canClientTransitionJob('pending', 'completed')).toBe(false);
    expect(canClientTransitionJob('encoding', 'completed')).toBe(false);
    expect(canClientTransitionJob('uploading', 'completed')).toBe(false);
    expect(canClientTransitionJob('finalizing', 'completed')).toBe(false);
  });

  it('treats terminal states as inescapable', () => {
    for (const from of TERMINAL_JOB_STATUSES) {
      for (const to of ALL_STATUSES) {
        if (from === to) continue;
        expect(canClientTransitionJob(from, to), `${from} → ${to}`).toBe(false);
      }
    }
  });

  it('rejects backward and sideways transitions that skip the pipeline', () => {
    expect(canClientTransitionJob('uploading', 'encoding')).toBe(false);
    expect(canClientTransitionJob('encoding', 'pending')).toBe(false);
    expect(canClientTransitionJob('uploading', 'pending')).toBe(false);
    expect(canClientTransitionJob('finalizing', 'uploading')).toBe(false);
    expect(canClientTransitionJob('finalizing', 'failed')).toBe(false);
  });

  it('classifies active and terminal statuses disjointly', () => {
    for (const status of ALL_STATUSES) {
      expect(isActiveJobStatus(status) && isTerminalJobStatus(status), status).toBe(false);
    }
    expect(ACTIVE_JOB_STATUSES).toEqual(['pending', 'encoding', 'uploading']);
    expect(TERMINAL_JOB_STATUSES).toEqual(['completed', 'failed', 'cancelled']);
  });
});
