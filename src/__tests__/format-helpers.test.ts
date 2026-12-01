import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { humanBytes, formatRelativeDate, summarizeEntitlements } from '@/lib/format';

describe('humanBytes', () => {
  it('formats zero, negative and missing values as 0 B', () => {
    expect(humanBytes(0)).toBe('0 B');
    expect(humanBytes(-5)).toBe('0 B');
    expect(humanBytes(null)).toBe('0 B');
    expect(humanBytes(undefined)).toBe('0 B');
    expect(humanBytes(Number.NaN)).toBe('0 B');
  });

  it('formats plain bytes without decimals', () => {
    expect(humanBytes(1)).toBe('1 B');
    expect(humanBytes(512)).toBe('512 B');
    expect(humanBytes(1023)).toBe('1023 B');
  });

  it('formats KB/MB/GB with one decimal', () => {
    expect(humanBytes(1024)).toBe('1.0 KB');
    expect(humanBytes(1536)).toBe('1.5 KB');
    expect(humanBytes(1024 * 1024)).toBe('1.0 MB');
    expect(humanBytes(5 * 1024 * 1024 * 1024)).toBe('5.0 GB');
  });

  it('stops at the largest unit', () => {
    expect(humanBytes(3 * 1024 ** 4)).toBe('3.0 TB');
    // Beyond TB it must not invent a unit
    expect(humanBytes(2048 * 1024 ** 4)).toBe('2048.0 TB');
  });
});

describe('formatRelativeDate', () => {
  const NOW = new Date('2025-06-15T12:00:00Z').getTime();

  beforeEach(() => {
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns — for missing or invalid input', () => {
    expect(formatRelativeDate(null)).toBe('—');
    expect(formatRelativeDate(undefined)).toBe('—');
    expect(formatRelativeDate('not-a-date')).toBe('—');
  });

  it('says "just now" for anything under a minute', () => {
    expect(formatRelativeDate('2025-06-15T11:59:30Z', NOW)).toBe('just now');
  });

  it('formats minutes, hours and days', () => {
    expect(formatRelativeDate('2025-06-15T11:45:00Z', NOW)).toBe('15m ago');
    expect(formatRelativeDate('2025-06-15T09:00:00Z', NOW)).toBe('3h ago');
    expect(formatRelativeDate('2025-06-13T12:00:00Z', NOW)).toBe('2d ago');
  });

  it('falls back to a locale date beyond a week', () => {
    expect(formatRelativeDate('2025-06-01T12:00:00Z', NOW)).toBe(new Date('2025-06-01T12:00:00Z').toLocaleDateString());
  });
});

describe('summarizeEntitlements', () => {
  it('returns an empty list when nothing was loaded', () => {
    expect(summarizeEntitlements(null)).toEqual([]);
    expect(summarizeEntitlements(undefined)).toEqual([]);
  });

  it('states unlimited when a limit is null instead of hiding it', () => {
    const lines = summarizeEntitlements({
      canExport: true,
      canDownload: true,
      canBatchExport: true,
      maxResolution: { width: 1920, height: 1080 },
      maxDurationSeconds: null,
    });
    const duration = lines.find((l) => l.label === 'Max recording duration');
    expect(duration?.value).toBe('Unlimited');
    const resolution = lines.find((l) => l.label === 'Max resolution');
    expect(resolution?.value).toBe('1920×1080');
  });

  it('formats sub-minute and minute-based durations and disabled features', () => {
    const lines = summarizeEntitlements({
      canExport: false,
      canDownload: true,
      canBatchExport: false,
      maxResolution: { width: 1280, height: 720 },
      maxDurationSeconds: 600,
    });
    expect(lines.find((l) => l.label === 'Max recording duration')?.value).toBe('10 min');
    expect(lines.find((l) => l.label === 'Exports')?.value).toBe('Not included');
    expect(lines.find((l) => l.label === 'Batch export')?.value).toBe('Not included');

    const short = summarizeEntitlements({
      canExport: false,
      canDownload: false,
      canBatchExport: false,
      maxResolution: { width: 1280, height: 720 },
      maxDurationSeconds: 45,
    });
    expect(short.find((l) => l.label === 'Max recording duration')?.value).toBe('45 sec');
  });
});
