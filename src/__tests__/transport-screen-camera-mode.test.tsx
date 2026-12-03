import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { TransportBar } from '@/components/layout/TransportBar';
import { WebcamToolbar } from '@/components/studio/WebcamToolbar';
import { DEFAULT_WEBCAM_OVERLAY } from '@/lib/recording/webcam-overlay';

/**
 * The capture-options drop-up offers vertically listed modes; contextual
 * controls stay visible in the unified dock while Record remains centered.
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
    isScreenSharing: false,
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
  it('offers vertically listed capture modes in the drop-up', () => {
    render(<TransportBar {...props()} />);
    expect(screen.queryByRole('radiogroup', { name: 'Capture source' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Capture mode and settings' }));
    const group = screen.getByRole('radiogroup', { name: 'Capture source' });
    expect(group).toBeInTheDocument();
    expect(group).toHaveClass('flex-col');
    expect(screen.getByRole('radio', { name: 'Camera' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Screen' })).toBeInTheDocument();
    expect(screen.getAllByRole('radio')).toHaveLength(2);
    expect(screen.queryByRole('radio', { name: 'Screen + Cam' })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Capture mode and settings' })).toHaveClass(
      'w-[min(24rem,calc(100vw-1.5rem))]',
    );
  });

  it('supports arrow-key selection without closing the mode list', () => {
    const p = props();
    render(<TransportBar {...p} />);
    fireEvent.click(screen.getByRole('button', { name: 'Capture mode and settings' }));
    const camera = screen.getByRole('radio', { name: 'Camera' });
    camera.focus();
    fireEvent.keyDown(camera, { key: 'ArrowDown' });

    expect(screen.getByRole('radio', { name: 'Screen' })).toHaveFocus();
    expect(p.onCaptureSourceChange).toHaveBeenCalledWith('screen');
    expect(screen.getByRole('dialog', { name: 'Capture mode and settings' })).toBeInTheDocument();
  });

  it('selects Screen and reveals the optional webcam setting', () => {
    const p = props();
    render(<TransportBar {...p} />);
    fireEvent.click(screen.getByRole('button', { name: 'Capture mode and settings' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Screen' }));
    expect(p.onCaptureSourceChange).toHaveBeenCalledWith('screen');
    expect(screen.getByRole('dialog', { name: 'Capture mode and settings' })).toBeInTheDocument();
  });

  it('disables Screen when screen sharing is unsupported', () => {
    render(<TransportBar {...props({ screenShareSupported: false })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Capture mode and settings' }));
    expect(screen.getByRole('radio', { name: 'Screen' })).toBeDisabled();
  });

  it('toggles webcam inclusion without adding another capture mode', () => {
    const p = props({ captureSource: 'screen-camera' });
    render(<TransportBar {...p} />);
    fireEvent.click(screen.getByRole('button', { name: 'Capture mode and settings' }));

    expect(screen.getByRole('radio', { name: 'Screen' })).toHaveAttribute('aria-checked', 'true');
    const includeWebcam = screen.getByRole('checkbox', { name: 'Include webcam' });
    expect(includeWebcam).toBeChecked();
    fireEvent.click(includeWebcam);
    expect(p.onCaptureSourceChange).toHaveBeenCalledWith('screen');
    expect(screen.getAllByRole('radio')).toHaveLength(2);
  });

  it('keeps webcam inclusion enabled when Screen is already selected', () => {
    const p = props({ captureSource: 'screen-camera' });
    render(<TransportBar {...p} />);
    fireEvent.click(screen.getByRole('button', { name: 'Capture mode and settings' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Screen' }));

    expect(p.onCaptureSourceChange).not.toHaveBeenCalled();
    expect(screen.getByRole('checkbox', { name: 'Include webcam' })).toBeChecked();
  });

  it('shows screen status without duplicating the camera chip in Screen + Webcam mode', () => {
    render(
      <TransportBar
        {...props({
          captureSource: 'screen-camera',
          isScreenSharing: true,
          screenShareSurface: 'monitor',
        })}
      />,
    );
    expect(screen.getByText('Entire Screen')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Turn off camera' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Camera device options' })).not.toBeInTheDocument();
  });

  it('keeps Screen + Webcam controls visible in the dock without opening the mode menu', () => {
    const webcamToolbar = (
      <WebcamToolbar
        overlay={{ ...DEFAULT_WEBCAM_OVERLAY }}
        onOverlayChange={vi.fn()}
        canvasAspect={16 / 9}
        cameraAspect={16 / 9}
        isCameraOn
        onCameraToggle={vi.fn()}
        videoDevices={[
          { deviceId: 'cam-a', kind: 'videoinput', label: 'Built-in Camera', groupId: 'g', toJSON: () => {} } as MediaDeviceInfo,
        ]}
        selectedVideoDevice="cam-a"
        onVideoDeviceChange={vi.fn()}
        deviceChangeLocked={false}
      />
    );
    render(
      <TransportBar
        {...props({ captureSource: 'screen-camera', isScreenSharing: true, captureControls: webcamToolbar })}
      />,
    );

    const contextTools = screen.getByTestId('capture-context-tools');
    expect(contextTools).toBeVisible();
    expect(contextTools).toHaveTextContent('Webcam controls');
    expect(screen.queryByRole('dialog', { name: 'Capture mode and settings' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Turn off camera' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Camera device options' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('combobox', { name: 'Webcam camera device' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Turn camera capture off' })).toHaveLength(1);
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

  it('does not show the camera chip in screen-only mode', () => {
    render(<TransportBar {...props({ captureSource: 'screen', isScreenSharing: true })} />);
    expect(screen.queryByRole('button', { name: 'Turn off camera' })).not.toBeInTheDocument();
  });

  it('locks mode switching while a take is live', () => {
    // The capture-source group renders only in an idle state, while contextual
    // controls stay available during a take and mode switching is blocked.
    render(<TransportBar {...props({ recordingState: 'recording' })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Capture mode and settings' }));
    expect(screen.queryByRole('radiogroup', { name: 'Capture source' })).not.toBeInTheDocument();
    expect(screen.getByText('Capture mode cannot be changed during a recording.')).toBeInTheDocument();
  });

  it('keeps the primary record action in the middle grid column at every width', () => {
    render(<TransportBar {...props()} />);
    const primary = screen.getByRole('button', { name: 'Start Recording' });
    expect(primary.parentElement).toHaveClass('col-start-2');
    expect(primary.parentElement?.parentElement).toHaveClass('grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]');
  });
});
