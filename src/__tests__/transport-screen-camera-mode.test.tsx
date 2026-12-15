import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { TransportBar } from '@/components/layout/TransportBar';
import { WebcamToolbar } from '@/features/record/components/recording/WebcamToolbar';
import { DEFAULT_WEBCAM_OVERLAY } from '@/features/record/lib/webcam-overlay';

/**
 * The recording toolbar is ONE horizontal row: mic + camera chips on the
 * left, the Record action exactly centred (grid column 2), and a single
 * Camera ↔ Screen + Webcam mode toggle on the right — no dropdown, no
 * duplicate capture controls.
 */
function props(overrides: Record<string, unknown> = {}) {
  return {
    recordingState: 'idle' as const,
    canRecord: true,
    hasRecording: false,
    isMicMuted: false,
    elapsedSeconds: 0,
    onMicToggle: vi.fn(),
    captureSource: 'camera' as const,
    onCaptureSourceChange: vi.fn(),
    screenShareSupported: true,
    onCameraToggle: vi.fn(),
    isCameraOn: true,
    onStart: vi.fn(),
    onPause: vi.fn(),
    onResume: vi.fn(),
    onStop: vi.fn(),
    onConfirmStop: vi.fn(),
    onCancelCountdown: vi.fn(),
    videoDevices: [],
    audioDevices: [],
    selectedVideoDevice: '',
    selectedAudioDevice: '',
    onVideoDeviceChange: vi.fn(),
    onAudioDeviceChange: vi.fn(),
    onRefreshDevices: vi.fn(),
    captureActive: true,
    ...overrides,
  };
}

describe('TransportBar recording modes', () => {
  it('offers exactly two recording modes through one toggle, without a dropdown', () => {
    const p = props();
    render(<TransportBar {...p} />);
    expect(screen.queryByRole('radiogroup', { name: 'Capture source' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Capture mode and settings' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Switch to Screen + Webcam mode' }));
    expect(p.onCaptureSourceChange).toHaveBeenCalledWith('screen-camera');
  });

  it('switches back to Camera from Screen + Webcam mode', () => {
    const p = props({ captureSource: 'screen-camera' });
    render(<TransportBar {...p} />);
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Camera mode' }));
    expect(p.onCaptureSourceChange).toHaveBeenCalledWith('camera');
  });

  it('disables the mode toggle when screen sharing is unsupported', () => {
    render(<TransportBar {...props({ screenShareSupported: false })} />);
    expect(screen.getByRole('button', { name: 'Switch to Screen + Webcam mode' })).toBeDisabled();
  });

  it('shows the mic and camera chips on the left in both modes, with no duplicate screen chip', () => {
    const { unmount } = render(<TransportBar {...props()} />);
    expect(screen.getByRole('button', { name: 'Turn off camera' })).toBeInTheDocument();
    unmount();
    render(<TransportBar {...props({ captureSource: 'screen-camera' })} />);
    expect(screen.getByRole('button', { name: 'Turn off camera' })).toBeInTheDocument();
    // The mode toggle already identifies Screen + Webcam mode; a second
    // screen status chip on the left duplicated it.
    expect(screen.queryByText('Entire Screen')).not.toBeInTheDocument();
  });

  it('keeps Screen + Webcam overlay controls visible in the dock without camera duplication', () => {
    const webcamToolbar = (
      <WebcamToolbar
        overlay={{ ...DEFAULT_WEBCAM_OVERLAY }}
        onOverlayChange={vi.fn()}
        canvasAspect={16 / 9}
        cameraAspect={16 / 9}
      />
    );
    render(
      <TransportBar
        {...props({ captureSource: 'screen-camera', captureControls: webcamToolbar })}
      />,
    );

    const contextTools = screen.getByTestId('capture-context-tools');
    expect(contextTools).toBeVisible();
    expect(contextTools).toHaveTextContent('Webcam controls');
    expect(screen.queryByRole('dialog', { name: 'Capture mode and settings' })).not.toBeInTheDocument();
    // Camera on/off and device selection live ONLY in the left camera chip;
    // the overlay tray must not duplicate them.
    expect(screen.getAllByRole('button', { name: 'Turn off camera' })).toHaveLength(1);
    expect(screen.queryByRole('combobox', { name: 'Webcam camera device' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide webcam' })).toBeInTheDocument();
  });

  it('anchors device menus above the relocated dock', () => {
    render(<TransportBar {...props()} />);
    const dock = screen.getByTestId('recording-controls-dock');
    const dockTop = 240;
    vi.spyOn(dock, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: dockTop,
      top: dockTop,
      right: 1440,
      bottom: dockTop + 56,
      left: 0,
      width: 1440,
      height: 56,
      toJSON: () => ({}),
    });

    fireEvent.click(screen.getByRole('button', { name: 'Microphone device options' }));

    const menu = screen.getByRole('menu', { name: 'Microphone' }).closest('.device-popover');
    expect(menu).not.toBeNull();
    expect(menu).toHaveStyle({ bottom: `${window.innerHeight - dockTop + 8}px` });
  });

  it('locks mode switching while a take is live', () => {
    // The mode toggle is idle-only; a live take cannot switch modes.
    render(<TransportBar {...props({ recordingState: 'recording' })} />);
    expect(screen.getByRole('button', { name: 'Switch to Screen + Webcam mode' })).toBeDisabled();
  });

  it('keeps the primary record action in the middle grid column at every width', () => {
    render(<TransportBar {...props()} />);
    const primary = screen.getByRole('button', { name: 'Start Recording' });
    expect(primary.parentElement).toHaveClass('col-start-2');
    expect(primary.parentElement?.parentElement).toHaveClass('grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]');
  });
});
