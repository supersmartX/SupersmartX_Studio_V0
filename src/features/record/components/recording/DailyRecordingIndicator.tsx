'use client';

interface DailyRecordingIndicatorProps {
  /** Compatibility props retained for existing transport hosts. */
  remainingSeconds: number | null;
  totalSeconds: number;
  isRecording?: boolean;
}

/** Recording is unlimited for every plan. */
export function DailyRecordingIndicator({
  remainingSeconds: _remainingSeconds,
  totalSeconds: _totalSeconds,
  isRecording: _isRecording,
}: DailyRecordingIndicatorProps) {
  return (
    <div role="status" aria-live="off" aria-label="Unlimited recording duration and teleprompter" className="flex items-center shrink-0">
      <span className="text-[11px] sm:text-[12px] text-text-secondary whitespace-nowrap">
        Unlimited recording duration
      </span>
    </div>
  );
}
