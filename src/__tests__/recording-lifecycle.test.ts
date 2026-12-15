import { describe, expect, it } from 'vitest';
import { canAdoptRecovery, deriveRecorderLifecycle, reduceRecorderLifecycle } from '@/features/record/lib/lifecycle';

describe('deriveRecorderLifecycle', () => {
  it('starts in setup until a capture stream exists', () => {
    expect(deriveRecorderLifecycle({ recordingState: 'idle', hasStream: false, hasResult: false })).toBe('setup');
    expect(deriveRecorderLifecycle({ recordingState: 'idle', hasStream: true, hasResult: false })).toBe('ready');
  });

  it('maps countdown to ready and live capture to recording/paused', () => {
    expect(deriveRecorderLifecycle({ recordingState: 'countdown', hasStream: true, hasResult: false })).toBe('ready');
    expect(deriveRecorderLifecycle({ recordingState: 'recording', hasStream: true, hasResult: false })).toBe('recording');
    expect(deriveRecorderLifecycle({ recordingState: 'paused', hasStream: true, hasResult: false })).toBe('paused');
  });

  it('treats a finished take as completed before any error', () => {
    expect(deriveRecorderLifecycle({ recordingState: 'completed', hasStream: false, hasResult: true, error: 'boom' })).toBe('completed');
  });

  it('surfaces a fatal capture error as failed', () => {
    expect(deriveRecorderLifecycle({ recordingState: 'idle', hasStream: true, hasResult: false, error: 'no codec' })).toBe('failed');
  });

  it('does not claim ready while an interrupted take waits for a decision', () => {
    expect(deriveRecorderLifecycle({ recordingState: 'idle', hasStream: true, hasResult: false, hasRecoverableSession: true })).toBe('interrupted');
  });
});

describe('reduceRecorderLifecycle', () => {
  it('walks setup -> ready -> recording -> paused -> completed', () => {
    let state = reduceRecorderLifecycle('setup', 'DEVICE_READY');
    expect(state).toBe('ready');
    state = reduceRecorderLifecycle(state, 'START');
    expect(state).toBe('recording');
    state = reduceRecorderLifecycle(state, 'PAUSE');
    expect(state).toBe('paused');
    state = reduceRecorderLifecycle(state, 'RESUME');
    expect(state).toBe('recording');
    state = reduceRecorderLifecycle(state, 'STOP');
    expect(state).toBe('completed');
  });

  it('rejects events that do not apply to the current state', () => {
    expect(reduceRecorderLifecycle('setup', 'START')).toBe('setup');
    expect(reduceRecorderLifecycle('recording', 'DEVICE_READY')).toBe('recording');
    expect(reduceRecorderLifecycle('completed', 'FAIL')).toBe('completed');
  });

  it('turns a lost device into interrupted recovery, and a fatal error into failed', () => {
    expect(reduceRecorderLifecycle('recording', 'DEVICE_LOST')).toBe('interrupted');
    expect(reduceRecorderLifecycle('ready', 'FAIL')).toBe('failed');
    expect(reduceRecorderLifecycle('failed', 'DEVICE_READY')).toBe('ready');
  });

  it('resets to setup', () => {
    expect(reduceRecorderLifecycle('completed', 'RESET')).toBe('setup');
  });
});

describe('canAdoptRecovery', () => {
  it('adopts a crash copy at most once', () => {
    expect(canAdoptRecovery(false)).toBe(true);
    expect(canAdoptRecovery(true)).toBe(false);
  });
});
