export type InteractionSound = 'record-start' | 'record-stop' | 'export-complete';

/** Optional, gesture-triggered UI tones. No audio is created when disabled. */
export function playInteractionSound(kind: InteractionSound, enabled: boolean) {
  if (!enabled || typeof window === 'undefined') return;
  const AudioContextCtor = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextCtor) return;
  try {
    const context = new AudioContextCtor();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const now = context.currentTime;
    const frequencies: Record<InteractionSound, number[]> = {
      'record-start': [520, 720],
      'record-stop': [720, 520],
      'export-complete': [520, 660, 820],
    };
    const notes = frequencies[kind];
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(notes[0], now);
    notes.slice(1).forEach((frequency, index) => oscillator.frequency.setValueAtTime(frequency, now + (index + 1) * 0.08));
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.045, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + Math.max(0.16, notes.length * 0.08 + 0.12));
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(now);
    oscillator.stop(now + Math.max(0.18, notes.length * 0.08 + 0.15));
    oscillator.addEventListener('ended', () => void context.close(), { once: true });
  } catch {
    // Audio is an enhancement; recording and export must never depend on it.
  }
}
