import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DailyRecordingIndicator } from '@/features/record/components/recording/DailyRecordingIndicator';

describe('DailyRecordingIndicator', () => {
  it('communicates unlimited recording for every plan state', () => {
    const { rerender } = render(
      <DailyRecordingIndicator remainingSeconds={0} totalSeconds={600} />,
    );
    expect(screen.getByRole('status')).toHaveAttribute(
      'aria-label',
      'Unlimited recording duration and teleprompter',
    );
    expect(screen.getByText('Unlimited recording duration')).toBeInTheDocument();

    rerender(
      <DailyRecordingIndicator remainingSeconds={null} totalSeconds={600} isRecording />,
    );
    expect(screen.getByText('Unlimited recording duration')).toBeInTheDocument();
  });
});
