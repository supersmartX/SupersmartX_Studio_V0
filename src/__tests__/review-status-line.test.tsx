import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ReviewStatusLine } from '@/features/record/components/playback/ReviewStatusLine';

/**
 * IA §3.2 — review-time status honesty. The pill that survives into review
 * must keep reporting the local recovery state (the capture-time
 * RecordingStatusLine used to unmount) and must show the cloud save state
 * only when a save actually happened — and then truthfully.
 */

describe('ReviewStatusLine', () => {
  it('renders nothing when there is no backup state and no project save', () => {
    const { container } = render(<ReviewStatusLine backupState="inactive" projectSaveStatus={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('keeps the local recovery state visible during review', () => {
    render(<ReviewStatusLine backupState="saved" projectSaveStatus={null} />);
    expect(screen.getByText('Backup: this browser')).toBeInTheDocument();
  });

  it('reports an unavailable local backup honestly', () => {
    render(<ReviewStatusLine backupState="unavailable" projectSaveStatus={null} />);
    expect(screen.getByText(/Backup: unavailable/)).toBeInTheDocument();
  });

  it('shows the cloud outcome next to the backup line after a save', () => {
    render(
      <ReviewStatusLine
        backupState="saved"
        projectSaveStatus={{ projectName: 'Launch Video', cloud: 'uploaded' }}
      />,
    );
    expect(screen.getByText('Backup: this browser')).toBeInTheDocument();
    expect(screen.getByText('Cloud upload complete')).toBeInTheDocument();
  });

  it('never says "Saved in this browser" — the cloud row owns cloud credit', () => {
    const { container } = render(
      <ReviewStatusLine
        backupState="saved"
        projectSaveStatus={{ projectName: 'P', cloud: 'uploaded' }}
      />,
    );
    expect(container.textContent).not.toMatch(/Saved in this browser/i);
  });

  it('shows a failed cloud upload as failed, with the backup line still truthful', () => {
    render(
      <ReviewStatusLine
        backupState="saved"
        projectSaveStatus={{ projectName: 'P', cloud: 'failed' }}
      />,
    );
    expect(screen.getByText('Backup: this browser')).toBeInTheDocument();
    expect(screen.getByText('Cloud upload failed')).toBeInTheDocument();
    expect(screen.queryByText(/upload complete/i)).not.toBeInTheDocument();
  });

  it('can show the cloud state alone (restored take: no recovery copy ran)', () => {
    render(
      <ReviewStatusLine
        backupState="inactive"
        projectSaveStatus={{ projectName: 'P', cloud: 'uploaded' }}
      />,
    );
    expect(screen.getByText('Cloud upload complete')).toBeInTheDocument();
    expect(screen.queryByText(/Backup:/)).not.toBeInTheDocument();
  });

  it('shows the device-only outcome for a Free-plan save', () => {
    render(
      <ReviewStatusLine
        backupState="saved"
        projectSaveStatus={{ projectName: 'P', cloud: 'device-only' }}
      />,
    );
    expect(screen.getByText('Stored on this device')).toBeInTheDocument();
  });
});
