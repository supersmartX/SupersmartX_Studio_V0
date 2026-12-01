// Recording and teleprompter duration are unlimited for every plan. The helper
// remains as a compatibility boundary for callers and persisted sessions.
export function getTeleprompterSessionCap(options: {
  isCreator?: boolean;
  recordingCapSeconds: number | null;
}): number | null {
  void options;
  return null;
}

// Seconds of teleprompter time left in the current take. elapsedSeconds only advances while
// the recording is actively rolling, so pausing does not consume teleprompter time.
export function getTeleprompterRemainingInSession(cap: number | null, elapsedSeconds: number): number | null {
  if (cap === null) return null;
  return Math.max(0, cap - elapsedSeconds);
}
