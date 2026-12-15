import { describe, expect, it } from 'vitest';
import { parseSrt, serializeSrt } from '@/features/edit/lib/srt';

describe('parseSrt', () => {
  it('parses a standard block with index line', () => {
    const srt = '1\n00:00:01,000 --> 00:00:03,500\nHello world\n';
    expect(parseSrt(srt)).toEqual([{ startMs: 1000, endMs: 3500, text: 'Hello world' }]);
  });

  it('parses without index lines and with CRLF endings', () => {
    const srt = '00:00:01,000 --> 00:00:02,000\r\nFirst\r\n\r\n00:00:05,250 --> 00:00:06,000\r\nSecond\r\n';
    const cues = parseSrt(srt);
    expect(cues).toHaveLength(2);
    expect(cues[0]).toEqual({ startMs: 1000, endMs: 2000, text: 'First' });
    expect(cues[1]).toEqual({ startMs: 5250, endMs: 6000, text: 'Second' });
  });

  it('joins multi-line cue text', () => {
    const srt = '00:00:00,000 --> 00:00:01,000\nLine one\nLine two\n';
    expect(parseSrt(srt)[0].text).toBe('Line one\nLine two');
  });

  it('reads short millisecond fields literally (left-padded)', () => {
    expect(parseSrt('00:00:00,5 --> 00:00:01,50\nx\n')[0]).toEqual({ startMs: 5, endMs: 1050, text: 'x' });
  });

  it('skips malformed blocks instead of failing the file', () => {
    const srt = 'garbage block\nno times here\n\n00:00:02,000 --> 00:00:03,000\nValid\n';
    expect(parseSrt(srt)).toEqual([{ startMs: 2000, endMs: 3000, text: 'Valid' }]);
  });

  it('drops cues with crossed or zero-length times and empty text', () => {
    const srt = [
      '00:00:05,000 --> 00:00:04,000\ncrossed',
      '00:00:01,000 --> 00:00:01,000\nzero',
      '00:00:02,000 --> 00:00:03,000\n',
      '00:00:03,000 --> 00:00:04,000\nok',
    ].join('\n\n');
    expect(parseSrt(srt)).toEqual([{ startMs: 3000, endMs: 4000, text: 'ok' }]);
  });

  it('returns an empty array for empty input', () => {
    expect(parseSrt('')).toEqual([]);
    expect(parseSrt('\n\n\n')).toEqual([]);
  });
});

describe('serializeSrt', () => {
  it('sorts by start time and renumbers from 1', () => {
    const out = serializeSrt([
      { startMs: 5000, endMs: 6000, text: 'second' },
      { startMs: 1000, endMs: 2000, text: 'first' },
    ]);
    expect(out).toBe('1\n00:00:01,000 --> 00:00:02,000\nfirst\n\n2\n00:00:05,000 --> 00:00:06,000\nsecond\n');
  });

  it('formats milliseconds with zero padding', () => {
    const out = serializeSrt([{ startMs: 3661500, endMs: 3662000, text: 't' }]);
    expect(out).toContain('01:01:01,500 --> 01:01:02,000');
  });

  it('drops invalid cues', () => {
    expect(serializeSrt([{ startMs: 2000, endMs: 1000, text: 'bad' }])).toBe('');
  });

  it('round-trips through parse', () => {
    const cues = [
      { startMs: 500, endMs: 1500, text: 'Hello' },
      { startMs: 2000, endMs: 3500, text: 'World\nAgain' },
    ];
    expect(parseSrt(serializeSrt(cues))).toEqual(cues);
  });
});
