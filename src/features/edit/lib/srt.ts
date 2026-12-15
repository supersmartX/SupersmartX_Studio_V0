/**
 * SRT (SubRip) caption import/export. Pure functions so both the editor UI and
 * tests can use them without DOM access.
 */

export interface SrtCue {
  startMs: number;
  endMs: number;
  text: string;
}

const TIME_LINE = /^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/;

function timeToMs(h: string, m: string, s: string, ms: string): number {
  // Millisecond fields may be 1-3 digits; read them literally (left-pad to 3),
  // so ",50" is 50ms, not 500ms.
  const millis = Number(ms.padStart(3, '0'));
  return ((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000 + millis;
}

/**
 * Parse SRT text into cues. Tolerant of: missing numeric index lines, CRLF
 * line endings, extra blank lines, and trailing whitespace. Unparseable blocks
 * are skipped rather than failing the whole file. Cues with crossed or
 * negative times are dropped.
 */
export function parseSrt(raw: string): SrtCue[] {
  const blocks = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split(/\n{2,}/);
  const cues: SrtCue[] = [];
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter((l) => l.length > 0);
    if (lines.length === 0) continue;
    const timeIdx = lines.findIndex((l) => TIME_LINE.test(l));
    if (timeIdx === -1) continue;
    const match = TIME_LINE.exec(lines[timeIdx]);
    if (!match) continue;
    const startMs = timeToMs(match[1], match[2], match[3], match[4]);
    const endMs = timeToMs(match[5], match[6], match[7], match[8]);
    const textLines = lines.slice(timeIdx + 1);
    const text = textLines.join('\n');
    if (!text) continue;
    if (!(endMs > startMs)) continue;
    cues.push({ startMs, endMs, text });
  }
  return cues;
}

function pad(n: number, width: number): string {
  return String(n).padStart(width, '0');
}

function msToSrtTime(ms: number): string {
  const clamped = Math.max(0, Math.floor(ms));
  const millis = clamped % 1000;
  const totalSeconds = Math.floor(clamped / 1000);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  return `${pad(hours, 2)}:${pad(minutes, 2)}:${pad(seconds, 2)},${pad(millis, 3)}`;
}

/** Serialize cues to SRT, sorted by start time and renumbered from 1. */
export function serializeSrt(cues: SrtCue[]): string {
  const body = [...cues]
    .filter((c) => c.endMs > c.startMs)
    .sort((a, b) => a.startMs - b.startMs)
    .map((c, i) => `${i + 1}\n${msToSrtTime(c.startMs)} --> ${msToSrtTime(c.endMs)}\n${c.text}`)
    .join('\n\n');
  return body.length > 0 ? `${body}\n` : '';
}
