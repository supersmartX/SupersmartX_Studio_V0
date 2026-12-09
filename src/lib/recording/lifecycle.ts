import type { RecordingState } from '@/types';

/**
 * Recording lifecycle is a finite state machine, not a pile of booleans.
 * The recorder itself still owns MediaRecorder mechanics; this module owns the
 * states the UI and recovery policy reason about.
 */
export type RecorderLifecycle =
  | 'setup'      // no usable devices yet
  | 'ready'      // devices live, waiting for the user to start
  | 'recording'
  | 'paused'
  | 'interrupted' // a take exists only as recovery chunks
  | 'completed'   // a take is in review
  | 'failed';     // capture could not start or stopped fatally

export interface RecorderLifecycleSnapshot {
  recordingState: RecordingState;
  hasStream: boolean;
  hasResult: boolean;
  error?: string | null;
  hasRecoverableSession?: boolean;
}

export function deriveRecorderLifecycle({
  recordingState,
  hasStream,
  hasResult,
  error,
  hasRecoverableSession = false,
}: RecorderLifecycleSnapshot): RecorderLifecycle {
  if (hasResult || recordingState === 'completed') return 'completed';
  if (recordingState === 'recording') return 'recording';
  if (recordingState === 'paused') return 'paused';
  if (error) return 'failed';
  if (hasRecoverableSession) return 'interrupted';
  // The countdown is part of becoming ready: no media exists yet.
  if (recordingState === 'countdown') return 'ready';
  return hasStream ? 'ready' : 'setup';
}

export type RecorderEvent =
  | 'DEVICE_READY'
  | 'DEVICE_LOST'
  | 'START'
  | 'PAUSE'
  | 'RESUME'
  | 'STOP'
  | 'FAIL'
  | 'RECOVERY_FOUND'
  | 'RESET';

/** Pure transitions, used by the studio to keep recovery and capture in sync. */
export function reduceRecorderLifecycle(state: RecorderLifecycle, event: RecorderEvent): RecorderLifecycle {
  switch (event) {
    case 'DEVICE_READY': return state === 'setup' || state === 'failed' ? 'ready' : state;
    case 'DEVICE_LOST': return state === 'recording' || state === 'paused' ? 'interrupted' : state === 'ready' ? 'setup' : state;
    case 'START': return state === 'ready' ? 'recording' : state;
    case 'PAUSE': return state === 'recording' ? 'paused' : state;
    case 'RESUME': return state === 'paused' ? 'recording' : state;
    case 'STOP': return state === 'recording' || state === 'paused' ? 'completed' : state;
    case 'FAIL': return state === 'recording' || state === 'paused' || state === 'ready' ? 'failed' : state;
    case 'RECOVERY_FOUND': return state === 'setup' || state === 'ready' ? 'interrupted' : state;
    case 'RESET': return 'setup';
    default: return state;
  }
}

/**
 * A recovered session can be adopted only once. The stored library id is the
 * session id, so an adoption that completed before the tab died is detected
 * rather than charged twice.
 */
export function canAdoptRecovery(alreadyStored: boolean): boolean {
  return !alreadyStored;
}
