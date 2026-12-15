'use client';

import { Tooltip } from '@/components/ui/Tooltip';

function fmtMs(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  const cs = Math.floor((Math.max(0, ms) % 1000) / 100);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${cs}`;
}

interface TransportBarProps {
  playheadMs: number;
  durationMs: number;
  playing: boolean;
  /** Seeking pauses playback and moves the playhead. */
  onSeek: (ms: number) => void;
  onTogglePlay: () => void;
}

/** Playhead scrubber + start / play / end transport controls. */
export function TransportBar({ playheadMs, durationMs, playing, onSeek, onTogglePlay }: TransportBarProps) {
  return (
    <div className="mt-3 w-full max-w-[560px]">
      <input
        type="range"
        min={0}
        max={Math.max(1, durationMs)}
        step={50}
        value={Math.min(playheadMs, durationMs)}
        onChange={(e) => onSeek(Number(e.target.value))}
        aria-label="Playhead"
        className="w-full accent-[var(--accent)]"
      />
      <div className="mt-1 flex items-center justify-center gap-2">
        <Tooltip content="Go to start" side="bottom">
          <button type="button" onClick={() => onSeek(0)} aria-label="Go to start" className="h-8 w-9 rounded-lg border border-border-default bg-elevated text-xs">⏮</button>
        </Tooltip>
        <button type="button" onClick={onTogglePlay} className="h-8 rounded-lg bg-accent px-4 text-xs font-semibold text-white">{playing ? 'Pause' : 'Play'}</button>
        <Tooltip content="Go to end" side="bottom">
          <button type="button" onClick={() => onSeek(durationMs)} aria-label="Go to end" className="h-8 w-9 rounded-lg border border-border-default bg-elevated text-xs">⏭</button>
        </Tooltip>
        <span className="ml-1 text-[11px] tabular-nums text-text-muted">{fmtMs(playheadMs)} / {fmtMs(durationMs)}</span>
      </div>
    </div>
  );
}
