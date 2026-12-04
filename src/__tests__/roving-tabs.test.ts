import { describe, expect, it } from 'vitest';
import { getNextRovingTabValue } from '@/lib/ui/roving-tabs';

const TABS = ['all', 'video', 'audio'] as const;

describe('getNextRovingTabValue', () => {
  it('moves and wraps in either arrow direction', () => {
    expect(getNextRovingTabValue('ArrowRight', TABS, 'all')).toBe('video');
    expect(getNextRovingTabValue('ArrowRight', TABS, 'audio')).toBe('all');
    expect(getNextRovingTabValue('ArrowLeft', TABS, 'all')).toBe('audio');
  });

  it('supports Home and End and ignores unrelated keys', () => {
    expect(getNextRovingTabValue('Home', TABS, 'audio')).toBe('all');
    expect(getNextRovingTabValue('End', TABS, 'all')).toBe('audio');
    expect(getNextRovingTabValue('Escape', TABS, 'all')).toBeNull();
    expect(getNextRovingTabValue('ArrowLeft', [], 'all')).toBeNull();
  });
});
