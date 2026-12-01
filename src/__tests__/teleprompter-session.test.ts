import { describe, it, expect } from 'vitest';
import { getTeleprompterSessionCap, getTeleprompterRemainingInSession } from '@/lib/teleprompter-session';

describe('teleprompter session cap', () => {
  it('is unlimited for Free and Creator plans', () => {
    expect(getTeleprompterSessionCap({ isCreator: false, recordingCapSeconds: null })).toBeNull();
    expect(getTeleprompterSessionCap({ isCreator: false, recordingCapSeconds: 180 })).toBeNull();
    expect(getTeleprompterSessionCap({ isCreator: true, recordingCapSeconds: 300 })).toBeNull();
  });
});

describe('teleprompter remaining in session', () => {
  it('returns null when the cap is unlimited (Creator)', () => {
    expect(getTeleprompterRemainingInSession(null, 60)).toBeNull();
    expect(getTeleprompterRemainingInSession(null, 9999)).toBeNull();
  });

});
