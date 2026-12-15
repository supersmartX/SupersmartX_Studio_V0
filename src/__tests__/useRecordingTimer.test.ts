import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useRecordingTimer } from '@/features/record/hooks/useRecordingTimer';
import { FREE_DAILY_RECORDING_SECONDS } from '@/lib/entitlements';
import type { RecordingState } from '@/types';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function setup(maxDurationSeconds: number | null = FREE_DAILY_RECORDING_SECONDS) {
  const stopRecording = vi.fn();
  const showToast = vi.fn();
  const { result, rerender } = renderHook(() =>
    useRecordingTimer({
      recordingState: 'recording',
      stopRecording,
      showToast,
      maxDurationSeconds,
      resetOnComplete: false,
    }),
  );
  return { result, stopRecording, showToast, rerender };
}

describe('useRecordingTimer — approval wording locks', () => {
  it('shows "1 minute remaining" wording exactly at max-60 seconds', () => {
    const { showToast } = setup(600);

    act(() => {
      vi.advanceTimersByTime(540 * 1000);
    });

    expect(showToast).toHaveBeenCalledWith(
      '1 minute remaining in your device-local Free recording allowance',
    );
    expect(showToast).toHaveBeenCalledTimes(1);
  });

  it('does NOT show "1 minute remaining" at 539 seconds', () => {
    const { showToast } = setup(600);

    act(() => {
      vi.advanceTimersByTime(539 * 1000);
    });

    expect(showToast).not.toHaveBeenCalled();
  });

  it('shows limit-reached wording and stops recording at max duration', () => {
    const { result, stopRecording, showToast } = setup(600);

    act(() => {
      vi.advanceTimersByTime(599 * 1000);
    });
    expect(result.current.elapsedSeconds).toBe(599);
    expect(stopRecording).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current.elapsedSeconds).toBe(600);
    expect(showToast).toHaveBeenCalledWith('Recording stopped — device-local Free recording allowance reached for today');
    expect(showToast).toHaveBeenCalledTimes(2);

    act(() => {
      vi.runOnlyPendingTimers();
    });
    expect(stopRecording).toHaveBeenCalledTimes(1);
  });

  it('does not show minute warning or stop for null max (Creator)', () => {
    const { result, stopRecording, showToast } = setup(null);

    act(() => {
      vi.advanceTimersByTime(700 * 1000);
    });

    expect(result.current.elapsedSeconds).toBe(700);
    expect(showToast).not.toHaveBeenCalled();
    expect(stopRecording).not.toHaveBeenCalled();
  });

  it('does not stop recording when cap not reached', () => {
    const { stopRecording, showToast } = setup(600);

    act(() => {
      vi.advanceTimersByTime(599 * 1000);
    });

    expect(stopRecording).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalledWith(
      'Recording stopped — device-local Free recording allowance reached for today',
    );
  });

  it('increments elapsed by 1 each second during recording', () => {
    const { result } = setup(600);

    act(() => {
      vi.advanceTimersByTime(3000);
    });

    expect(result.current.elapsedSeconds).toBe(3);
  });

  it('pauses timer when recording state switches to paused', () => {
    const stopRecording = vi.fn();
    const showToast = vi.fn();
    const { result, rerender } = renderHook(
      ({ state }) =>
        useRecordingTimer({
          recordingState: state,
          stopRecording,
          showToast,
          maxDurationSeconds: 600,
          resetOnComplete: false,
        }),
      { initialProps: { state: 'recording' as RecordingState } },
    );

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(result.current.elapsedSeconds).toBe(3);

    rerender({ state: 'paused' });

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(result.current.elapsedSeconds).toBe(3);

    rerender({ state: 'recording' });

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(result.current.elapsedSeconds).toBe(5);
  });

  it('consumes no recorded time during the countdown', () => {
    // FC-1.0 countdown rule: the 3-2-1 count is not recording — the timer
    // (and therefore quota burn) must stay at zero until capture begins.
    const stopRecording = vi.fn();
    const showToast = vi.fn();
    const { result, rerender } = renderHook(
      ({ state }) =>
        useRecordingTimer({
          recordingState: state,
          stopRecording,
          showToast,
          maxDurationSeconds: 600,
          resetOnComplete: false,
        }),
      { initialProps: { state: 'countdown' as RecordingState } },
    );

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(result.current.elapsedSeconds).toBe(0);

    rerender({ state: 'recording' });

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(result.current.elapsedSeconds).toBe(2);
  });

  it('resets elapsed on recording completion when resetOnComplete is true', () => {
    const stopRecording = vi.fn();
    const showToast = vi.fn();
    const { result, rerender } = renderHook(
      ({ state }) =>
        useRecordingTimer({
          recordingState: state,
          stopRecording,
          showToast,
          maxDurationSeconds: 600,
          resetOnComplete: true,
        }),
      { initialProps: { state: 'recording' as RecordingState } },
    );

    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(result.current.elapsedSeconds).toBe(10);

    rerender({ state: 'completed' });

    act(() => {
      vi.advanceTimersByTime(0);
    });
    expect(result.current.elapsedSeconds).toBe(0);
  });

  it('counts wall-clock time when hidden-tab throttling skips ticks', () => {
    const { result } = setup(600);

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(result.current.elapsedSeconds).toBe(3);

    // A background tab throttles the interval: one callback arrives after a
    // minute of wall time. A tick-increment counter would report 4 seconds.
    act(() => {
      vi.setSystemTime(new Date(Date.now() + 60_000));
      vi.advanceTimersByTime(1000);
    });

    expect(result.current.elapsedSeconds).toBe(64);
  });

  it('enforces the cap on wall-clock time after a throttled tick', () => {
    const { result, stopRecording, showToast } = setup(600);

    act(() => {
      vi.advanceTimersByTime(3000);
    });

    act(() => {
      vi.setSystemTime(new Date(Date.now() + 700_000));
      vi.advanceTimersByTime(1000);
    });

    expect(result.current.elapsedSeconds).toBe(600);
    expect(showToast).toHaveBeenCalledWith(
      'Recording stopped — device-local Free recording allowance reached for today',
    );

    act(() => {
      vi.runOnlyPendingTimers();
    });
    expect(stopRecording).toHaveBeenCalledTimes(1);
  });
});
