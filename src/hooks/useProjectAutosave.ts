'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  mergePersistedRevision,
  nextSaveStatus,
  SaveQueue,
  type PersistStatus,
  type SaveOutcome,
} from '@/features/edit/lib/persistence';

interface ProjectAutosaveOptions {
  /** False until the editor has finished loading the project. */
  enabled: boolean;
  /** True only when the current draft contains real user work. */
  meaningful: boolean;
  /** Monotonic local edit counter. */
  revision: number;
  /** True when a persisted version existed when the editor opened. */
  hasPersisted: boolean;
  /** Exporting or a version conflict pauses automatic writes. */
  paused?: boolean;
  save: (revision: number) => Promise<SaveOutcome>;
  debounceMs?: number;
}

export interface ProjectAutosave {
  status: PersistStatus;
  /** Revision has advanced past the last confirmed write. */
  hasUnsavedChanges: boolean;
  retry: () => void;
  /**
   * Leave-without-saving support: cancel every queued/scheduled write, then
   * resolve once the in-flight write (if any) has settled, so a caller can
   * safely restore the persisted baseline without a late draft write landing
   * on top of it.
   */
  stop: () => void;
  whenIdle: () => Promise<void>;
}

/**
 * Serialized autosave. One write at a time, newest revision wins, and every
 * status is derived from confirmed persistence rather than intent.
 */
export function useProjectAutosave({
  enabled,
  meaningful,
  revision,
  hasPersisted,
  paused = false,
  save,
  debounceMs = 700,
}: ProjectAutosaveOptions): ProjectAutosave {
  const [status, setStatus] = useState<PersistStatus>(hasPersisted ? 'saved' : 'idle');
  const [persistedRevision, setPersistedRevision] = useState(hasPersisted ? 0 : -1);

  const revisionRef = useRef(revision);
  revisionRef.current = revision;
  const meaningfulRef = useRef(meaningful);
  meaningfulRef.current = meaningful;
  const hasPersistedRef = useRef(hasPersisted);
  hasPersistedRef.current = hasPersisted;
  const persistedRef = useRef(hasPersisted ? 0 : -1);
  const inFlightRef = useRef(false);
  const failedRef = useRef(false);
  const offlineRef = useRef(false);
  const saveRef = useRef(save);
  saveRef.current = save;
  const disposedRef = useRef(false);
  const stoppedRef = useRef(false);

  const recompute = useCallback(() => {
    if (disposedRef.current) return;
    setStatus(nextSaveStatus({
      meaningful: meaningfulRef.current,
      localRevision: revisionRef.current,
      persistedRevision: persistedRef.current,
      inFlight: inFlightRef.current,
      offline: offlineRef.current,
      failed: failedRef.current,
      hasPersisted: hasPersistedRef.current || persistedRef.current >= 0,
    }));
  }, []);

  const queueRef = useRef<SaveQueue | null>(null);
  if (!queueRef.current) {
    queueRef.current = new SaveQueue(
      (rev) => saveRef.current(rev),
      () => {
        inFlightRef.current = true;
        failedRef.current = false;
        offlineRef.current = false;
        if (!disposedRef.current) setStatus('saving');
      },
      (rev, outcome) => {
        inFlightRef.current = false;
        if (outcome.ok) {
          persistedRef.current = mergePersistedRevision(persistedRef.current, rev);
          failedRef.current = false;
          offlineRef.current = false;
          if (!disposedRef.current) setPersistedRevision(persistedRef.current);
        } else {
          offlineRef.current = Boolean(outcome.offline);
          failedRef.current = !outcome.offline;
        }
        recompute();
        // Edits that arrived while this write was in flight were coalesced
        // out of the schedule (busy); persist the newest one immediately
        // instead of waiting for yet another edit.
        if (outcome.ok && !stoppedRef.current && meaningfulRef.current && revisionRef.current > persistedRef.current) {
          queueRef.current?.enqueue(revisionRef.current);
        }
      },
    );
  }

  const retry = useCallback(() => {
    if (stoppedRef.current) return;
    failedRef.current = false;
    offlineRef.current = false;
    if (revisionRef.current <= persistedRef.current) {
      recompute();
      return;
    }
    setStatus('unsaved');
    queueRef.current?.enqueue(revisionRef.current);
  }, [recompute]);

  const stop = useCallback(() => {
    stoppedRef.current = true;
    queueRef.current?.cancelQueued();
  }, []);

  const whenIdle = useCallback(async () => {
    while (inFlightRef.current || queueRef.current?.busy) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }, []);

  useEffect(() => {
    // React StrictMode mounts, cleans up, then mounts again without recreating
    // this component. Marking the queue permanently disposed on the simulated
    // unmount silently disabled every autosave in development.
    disposedRef.current = false;
    stoppedRef.current = false;
    return () => { disposedRef.current = true; };
  }, []);

  useEffect(() => {
    if (hasPersisted && persistedRef.current < 0) {
      persistedRef.current = 0;
      setPersistedRevision(0);
    }
    if (!enabled) return;
    if (revision <= persistedRef.current) {
      recompute();
      return;
    }
    if (!meaningful || paused) {
      recompute();
      return;
    }
    // Failures are explicit: only manual retry (or a restored network) may
    // start another attempt, so a dead endpoint is not hammered forever.
    if (failedRef.current || offlineRef.current) return;
    if (queueRef.current?.busy) return;
    setStatus('unsaved');
    const timer = setTimeout(() => {
      if (!stoppedRef.current) queueRef.current?.enqueue(revisionRef.current);
    }, debounceMs);
    return () => clearTimeout(timer);
  }, [enabled, meaningful, revision, hasPersisted, paused, debounceMs, recompute]);

  useEffect(() => {
    const handleOnline = () => { if (offlineRef.current) retry(); };
    const handleOffline = () => {
      if (revisionRef.current > persistedRef.current) {
        offlineRef.current = true;
        recompute();
      }
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [retry, recompute]);

  return {
    status,
    hasUnsavedChanges: revision > persistedRevision,
    retry,
    stop,
    whenIdle,
  };
}
