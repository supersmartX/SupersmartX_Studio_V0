'use client';

import { useRef, useCallback, useState, useEffect } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import type { RecordingState, CaptureSource } from '@/types';
import { formatTime } from '@/utils/format';
import {
  CameraIcon,
  CameraOffIcon,
  CheckIcon,
  ChevronDownIcon,
  MicrophoneIcon,
  MicrophoneOffIcon,
  PauseIcon,
  PlayIcon,
  RecordIcon,
  RefreshIcon,
  ScreenShareIcon,
  StopIcon,
} from '@/components/icons';
import { DailyRecordingIndicator } from '@/components/studio/DailyRecordingIndicator';

/**
 * Stable id for the line that names the current Start blocker.
 *
 * Exported because it is the `aria-describedby` target of the Start button and
 * therefore part of this component's accessibility contract: it is rendered by
 * the transport itself, so it exists whenever `canRecord` is false and the
 * description can never point at a missing element.
 */
export const RECORD_BLOCKER_HINT_ID = 'studio-record-blocker-hint';

interface TransportBarProps {
  recordingState: RecordingState;
  canRecord: boolean;
  hasRecording: boolean;
  isMicMuted: boolean;
  elapsedSeconds: number;
  /**
   * UX-002: why Start is unavailable right now, already resolved from real
   * application state by the caller. `null` renders no hint and no description.
   * Kept as a prop so this bar never has to know *why* it is disabled.
   */
  recordBlockerHint?: string | null;
  onMicToggle: () => void;
  onCameraToggle: () => void;
  isCameraOn: boolean;
  captureSource: CaptureSource;
  onCaptureSourceChange: (source: CaptureSource) => void;
  isScreenSharing: boolean;
  screenShareSupported: boolean;
  screenShareSurface?: 'monitor' | 'window' | 'browser' | null;
  /**
   * True only while a live capture stream exists. Before permission is granted
   * (or after a failure) the mic/camera chips are not live controls, so they
   * must not claim "Camera on / Mic on" and must not pretend to toggle.
   */
  captureActive: boolean;
  onStart: () => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onConfirmStop?: () => void;
  /**
   * Shown (with the countdown state) as the transport's way out of a 3-2-1
   * that started by accident. The canvas overlay has its own cancel; this
   * keeps the bar from going inert while the countdown runs.
   */
  onCancelCountdown?: () => void;
  /**
   * Device lists come straight from the camera hook (enumerateDevices). Camera
   * selection lives behind the camera chip in Camera mode; Screen + Webcam
   * renders its camera controls in WebcamToolbar to avoid a duplicate.
   */
  videoDevices: MediaDeviceInfo[];
  audioDevices: MediaDeviceInfo[];
  selectedVideoDevice: string;
  selectedAudioDevice: string;
  onVideoDeviceChange: (deviceId: string) => void;
  onAudioDeviceChange: (deviceId: string) => void;
  onRefreshDevices: () => void;
  /** Contextual controls kept visible in the dock for the selected capture mode. */
  captureControls?: ReactNode;
  /**
   * Compatibility input for older hosts. Recording duration is now unlimited,
   * so the indicator no longer renders a countdown or enforces a quota.
   */
  dailyBudget?: { remainingSeconds: number | null; totalSeconds: number } | null;
}

/**
 * UX-016 — narrow live announcement for the recording clock.
 *
 * The elapsed timer ticks once per second and marking it as `aria-live="polite"`
 * would make a screen reader re-announce every second for the whole length of a
 * take: unusable, and the opposite of the intent. So the visible numbers stay
 * outside live regions (the ticking span carries an explicit `aria-live="off"`),
 * and this region speaks only the moments that carry meaning — start, pause,
 * resume, and the final elapsed time on stop.
 *
 * `elapsedSeconds` is read AT the transition rather than on every tick, so the
 * value is announced once at each change instead of continuously. The guard at
 * the top of the effect is what makes that true: the effect still runs every
 * second, but it returns without touching state unless the STATE changed.
 */
function RecordingAnnouncer({ recordingState, elapsedSeconds }: { recordingState: RecordingState; elapsedSeconds: number }) {
  const [message, setMessage] = useState('');
  const previousState = useRef<RecordingState | null>(null);

  useEffect(() => {
    if (previousState.current === recordingState) return;
    const from = previousState.current;
    previousState.current = recordingState;
    // Never announce on mount — that would describe a state the user never
    // entered.
    if (from === null) return;

    const at = formatTime(elapsedSeconds);
    if (recordingState === 'recording') {
      setMessage(from === 'paused' ? `Recording resumed. Elapsed ${at}.` : 'Recording started.');
    } else if (recordingState === 'paused') {
      setMessage(`Recording paused. Elapsed ${at}.`);
    } else if (recordingState === 'completed') {
      // Cancelling a countdown can return straight to a previous review
      // (`completed`) without ever capturing. That is NOT a stopped take and
      // must not claim a new recording is ready.
      setMessage(
        from === 'countdown'
          ? 'Countdown cancelled.'
          : `Recording stopped. Your recording is ready to review. Elapsed ${at}.`,
      );
    } else if (recordingState === 'idle') {
      setMessage(from === 'countdown' ? 'Countdown cancelled.' : '');
    } else {
      // The countdown overlay owns its own live region; do not double-speak.
      setMessage('');
    }
  }, [recordingState, elapsedSeconds]);

  // Bare live region rather than role="status": the transport already contains a
  // role="status" (the blocker hint, and the REC chip), so adding another would
  // duplicate the landmark and make `getByRole('status')` ambiguous in both this
  // suite and the e2e helpers. aria-live alone announces the same.
  return (
    <span aria-live="polite" aria-atomic="true" className="sr-only">
      {message}
    </span>
  );
}

/** Which (if any) device popover is open. Exclusive — one list at a time. */
type DeviceMenu = 'mic' | 'camera' | 'capture' | null;

/** Behavior of one device picker entry. `null` id text = browser default. */
function deviceLabel(device: MediaDeviceInfo, fallbackPrefix: string): string {
  return device.label || `${fallbackPrefix} ${device.deviceId.slice(0, 8)}`;
}

/**
 * One secondary control cluster: the toggle (mute / camera on-off) plus a
 * chevron that opens the device popover. The toggle keeps its exact historical
 * aria contract (labels + aria-pressed come from tests); the chevron is the
 * progressive-disclosure affordance that replaced the permanent selects.
 */
function DeviceChip({
  deviceName,
  ariaLabel,
  ariaPressed,
  stateLabel,
  stateLabelOff,
  isOff,
  icon,
  menuKind,
  openMenu,
  setOpenMenu,
  onToggle,
  disabled,
  inactive = false,
  title,
  menu,
  menuBottom,
}: {
  /** Stable name for the chevron's accessible label ("Microphone device options"). */
  deviceName: string;
  ariaLabel: string;
  ariaPressed?: boolean;
  stateLabel: string;
  stateLabelOff: string;
  isOff: boolean;
  icon: ReactNode;
  menuKind: Exclude<DeviceMenu, null>;
  openMenu: DeviceMenu;
  setOpenMenu: (m: DeviceMenu) => void;
  onToggle: () => void;
  disabled: boolean;
  /** No live capture: the chip shows the off state and its toggle is inert. */
  inactive?: boolean;
  title?: string;
  /** The device list, positioned relative to THIS chip (not the bar). */
  menu?: ReactNode;
  menuBottom: number | null;
}) {
  const isOpen = openMenu === menuKind;
  return (
    <div
      className={`relative flex items-center rounded-full transition-colors ${
        inactive
          ? 'bg-hover ring-1 ring-ring-faint'
          : isOff
            ? 'bg-recording/10 ring-1 ring-recording/25'
            : 'bg-hover ring-1 ring-ring-faint hover:bg-hover'
      }`}
    >
      <button
        onClick={onToggle}
        aria-pressed={ariaPressed}
        aria-label={ariaLabel}
        title={title}
        disabled={inactive}
        className={`flex items-center gap-1.5 pl-2.5 pr-1.5 sm:pl-3 sm:pr-2 rounded-full transition-colors min-w-[44px] min-h-[44px] disabled:cursor-not-allowed ${
          isOff ? 'text-white' : inactive ? 'text-text-muted' : 'text-text-secondary hover:text-text-primary'
        }`}
      >
        <span className={isOff ? 'text-recording' : ''}>{icon}</span>
        <span
          className={`hidden 3xl:inline text-[11px] font-medium tracking-[0.01em] whitespace-nowrap ${
            isOff ? 'text-white/90' : inactive ? 'text-text-muted' : 'text-text-secondary'
          }`}
        >
          {isOff || inactive ? stateLabelOff : stateLabel}
        </span>
      </button>
      <button
        onClick={() => setOpenMenu(isOpen ? null : menuKind)}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-label={`${deviceName} device options`}
        title="Device options"
        className="flex items-center justify-center w-7 max-sm:w-6 h-11 rounded-full text-text-muted transition-colors hover:text-text-primary hover:bg-hover disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent"
      >
        <ChevronDownIcon className={`w-3 h-3 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      {/* Keep the sheet fixed to the dock's top edge: the chips row scrolls
          horizontally and clips absolutely positioned children. */}
      {isOpen && menu && (
        <div
          className="device-popover fixed left-1/2 z-30 w-[260px] max-w-[calc(100vw-1.5rem)] -translate-x-1/2 animate-popover-in"
          style={{ bottom: menuBottom === null ? undefined : `${menuBottom}px` }}
        >
          {menu}
        </div>
      )}
    </div>
  );
}

interface DeviceMenuItem {
  deviceId: string;
  label: string;
}

/** The popover body shared by both chips: list + refresh + honest empty state. */
function DeviceMenuList({
  heading,
  emptyText,
  items,
  selectedDeviceId,
  onSelect,
}: {
  heading: string;
  emptyText: string;
  items: DeviceMenuItem[];
  selectedDeviceId: string;
  onSelect: (deviceId: string) => void;
}) {
  return (
    <div role="menu" aria-label={heading} className="max-h-72 overflow-auto py-1.5">
      <p className="px-3.5 pt-1 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-text-muted">
        {heading}
      </p>
      {items.length === 0 ? (
        <p className="px-3.5 py-2 text-[12px] text-text-muted">{emptyText}</p>
      ) : (
        items.map((item) => {
          // An empty persisted selection means "the browser default"; the
          // entry whose id is 'default' is then the active one.
          const selected = selectedDeviceId
            ? item.deviceId === selectedDeviceId
            : item.deviceId === 'default';
          return (
            <button
              key={item.deviceId}
              role="menuitemradio"
              aria-checked={selected}
              onClick={() => onSelect(item.deviceId)}
              className={`mx-1.5 flex w-[calc(100%_-_0.75rem)] items-center justify-between gap-3 rounded-md px-2.5 py-2 text-left text-[12px] transition-colors min-h-10 ${
                selected
                  ? 'bg-accent/10 text-text-primary'
                  : 'text-text-secondary hover:bg-hover hover:text-text-primary'
              }`}
            >
              <span className="truncate">{item.label}</span>
              {selected && <CheckIcon className="w-3.5 h-3.5 text-accent-text shrink-0" />}
            </button>
          );
        })
      )}
    </div>
  );
}

export function TransportBar({
  recordingState,
  canRecord,
  hasRecording,
  isMicMuted,
  isCameraOn,
  captureSource,
  onCaptureSourceChange,
  isScreenSharing,
  screenShareSupported,
  screenShareSurface = null,
  captureActive,
  elapsedSeconds,
  recordBlockerHint = null,
  onMicToggle,
  onCameraToggle,
  onStart,
  onPause,
  onResume,
  onStop,
  onConfirmStop,
  onCancelCountdown,
  videoDevices,
  audioDevices,
  selectedVideoDevice,
  selectedAudioDevice,
  onVideoDeviceChange,
  onAudioDeviceChange,
  onRefreshDevices,
  captureControls,
  dailyBudget = null,
}: TransportBarProps) {
  const isIdle = recordingState === 'idle' || recordingState === 'completed';
  const isRecording = recordingState === 'recording';
  const isPaused = recordingState === 'paused';
  const isCountdown = recordingState === 'countdown';
  const [confirmStop, setConfirmStop] = useState(false);
  const [openMenu, setOpenMenu] = useState<DeviceMenu>(null);
  const [deviceMenuBottom, setDeviceMenuBottom] = useState<number | null>(null);
  const transportRef = useRef<HTMLElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const confirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const updateDeviceMenuPosition = useCallback(() => {
    const top = dockRef.current?.getBoundingClientRect().top;
    if (top !== undefined) {
      setDeviceMenuBottom(Math.max(8, window.innerHeight - top + 8));
    }
  }, []);
  const setDeviceMenu = useCallback((menu: DeviceMenu) => {
    if (menu) updateDeviceMenuPosition();
    setOpenMenu(menu);
  }, [updateDeviceMenuPosition]);

  // The armed "OK?" state belongs to ONE take. Without this reset, a take
  // that ended some other way (auto-stop at the daily/script limit, a
  // cancelled countdown) left the next Stop pre-armed — one click would
  // discard a take the user had just started.
  useEffect(() => {
    setConfirmStop(false);
    if (confirmTimerRef.current) {
      clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = null;
    }
    setOpenMenu(null);
  }, [recordingState]);

  // A tap always STARTS a take; stopping is always an explicit Stop. The old
  // "hold 500ms to start, release to stop" pattern raced the 3-2-1 countdown and
  // dropped accidental near-empty takes: releasing during the countdown left a
  // silently running camera, and holding into the take instantly discarded it.
  const handleStopClick = useCallback(() => {
    if (confirmStop) {
      setConfirmStop(false);
      if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current);
      onConfirmStop ? onConfirmStop() : onStop();
    } else {
      setConfirmStop(true);
      confirmTimerRef.current = setTimeout(() => {
        setConfirmStop(false);
      }, 3000);
    }
  }, [confirmStop, onStop, onConfirmStop]);

  // Device popovers close on Escape and on a click anywhere outside the
  // transport — a pointerdown listener on the document is the small, dependable
  // way to do that without a z-fighting full-screen click-catcher.
  useEffect(() => {
    if (!openMenu) return;
    const onPointerDown = (event: PointerEvent) => {
      if (transportRef.current && !transportRef.current.contains(event.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenu]);

  useEffect(() => {
    if (!openMenu || openMenu === 'capture') return;
    updateDeviceMenuPosition();
    window.addEventListener('resize', updateDeviceMenuPosition);
    return () => window.removeEventListener('resize', updateDeviceMenuPosition);
  }, [openMenu, updateDeviceMenuPosition]);

  useEffect(() => {
    return () => {
      if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current);
    };
  }, []);

  // Device lists are real enumerateDevices output; the anonymous-id labels are
  // the renderer's own fallback used before permission lifts the device names.
  const micItems = audioDevices.map((d) => ({
    deviceId: d.deviceId,
    label: deviceLabel(d, 'Microphone'),
  }));
  const cameraItems = videoDevices.map((d) => ({
    deviceId: d.deviceId,
    label: deviceLabel(d, 'Camera'),
  }));

  // Selecting a device re-acquires the stream (useStudioCamera), which must
  // never happen while (or just before) a capture is in flight. The chevron
  // only reopens in an idle state.
  const devicePickUnavailable = !isIdle;
  const captureModeLabel =
    captureSource === 'camera' ? 'Camera' : captureSource === 'screen' ? 'Screen' : 'Screen + Cam';
  const captureModes = [
    {
      source: 'camera',
      label: 'Camera',
      description: 'Record from your camera.',
      icon: <CameraIcon className="h-4 w-4" />,
      disabled: false,
    },
    {
      source: 'screen',
      label: 'Screen',
      description: 'Capture a screen, window, or tab.',
      icon: <ScreenShareIcon className="h-4 w-4" />,
      disabled: !screenShareSupported,
    },
  ] as const;
  const handleCaptureModeKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const options = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)'),
    );
    if (options.length === 0) return;

    const currentIndex = options.findIndex((option) => option === event.currentTarget.ownerDocument.activeElement);
    let nextIndex: number;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowRight':
        nextIndex = (currentIndex + 1 + options.length) % options.length;
        break;
      case 'ArrowUp':
      case 'ArrowLeft':
        nextIndex = (currentIndex <= 0 ? options.length : currentIndex) - 1;
        break;
      case 'Home':
        nextIndex = 0;
        break;
      case 'End':
        nextIndex = options.length - 1;
        break;
      default:
        return;
    }

    event.preventDefault();
    const nextOption = options[nextIndex];
    nextOption.focus();
    const source = nextOption.dataset.captureSource;
    if (source === 'camera' || source === 'screen') {
      onCaptureSourceChange(source);
    }
  };

  const micMenu = (
    <div className="w-[260px] max-w-full max-sm:w-full overflow-hidden rounded-xl border border-border-default bg-elevated shadow-2xl">
      <DeviceMenuList
        heading="Microphone"
        emptyText="No microphone found — reload devices below."
        items={micItems}
        selectedDeviceId={selectedAudioDevice}
        onSelect={(deviceId) => {
          onAudioDeviceChange(deviceId);
          setOpenMenu(null);
        }}
      />
      <div className="border-t border-border-faint">
        <button
          onClick={onRefreshDevices}
          aria-label="Refresh devices"
          className="w-full flex items-center gap-2 px-3.5 py-2 text-[12px] text-text-muted hover:text-text-primary hover:bg-hover transition-colors min-h-10"
        >
          <RefreshIcon className="w-3.5 h-3.5" />
          <span>Refresh devices</span>
        </button>
      </div>
    </div>
  );

  const cameraMenu = (
    <div className="w-[260px] max-w-full max-sm:w-full overflow-hidden rounded-xl border border-border-default bg-elevated shadow-2xl">
      <DeviceMenuList
        heading="Camera"
        emptyText="No camera found — reload devices below."
        items={cameraItems}
        selectedDeviceId={selectedVideoDevice}
        onSelect={(deviceId) => {
          onVideoDeviceChange(deviceId);
          setOpenMenu(null);
        }}
      />
      <div className="border-t border-border-faint">
        <button
          onClick={onRefreshDevices}
          aria-label="Refresh devices"
          className="w-full flex items-center gap-2 px-3.5 py-2 text-[12px] text-text-muted hover:text-text-primary hover:bg-hover transition-colors min-h-10"
        >
          <RefreshIcon className="w-3.5 h-3.5" />
          <span>Refresh devices</span>
        </button>
      </div>
    </div>
  );

  return (
    <div
      ref={dockRef}
      data-testid="recording-controls-dock"
      className="relative mx-auto flex min-h-16 w-full max-w-[500px] flex-col items-stretch gap-1 rounded-2xl border border-border-default bg-surface/95 p-1.5 shadow-xl shrink-0 z-20 lg:min-h-14"
    >
      {recordBlockerHint && (
        <p
          id={RECORD_BLOCKER_HINT_ID}
          role="status"
          aria-live="polite"
          className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 -translate-x-1/2 max-w-[min(24rem,calc(100vw-2rem))] rounded-md border border-border-subtle bg-surface/95 px-2.5 py-1 text-center text-[11px] leading-snug font-medium text-text-secondary shadow-lg backdrop-blur-sm"
        >
          {recordBlockerHint}
        </p>
      )}
      {!hasRecording && captureControls && (
        <section
          data-testid="capture-context-tools"
          aria-label="Capture-specific controls"
          className="w-full rounded-xl border border-border-subtle bg-surface/50 px-1.5 py-1"
        >
          <p className="px-2 pt-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-text-muted">
            {captureSource === 'screen-camera' ? 'Webcam controls' : 'Screen sharing controls'}
          </p>
          {captureControls}
        </section>
      )}
      <footer
        ref={transportRef}
        // Three grid columns at EVERY width keep the primary action exactly
        // centred inside the unified recording-control dock.
        className="relative h-11 w-full shrink-0 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 max-sm:gap-1.5 px-1.5 sm:px-3"
        aria-label="Recording controls"
      >
      {/* Left: live devices. The mode/settings button sits opposite the Record
          action, keeping the capture controls evenly balanced around it. */}
      <div className="min-w-0 flex items-center gap-1 col-start-1 row-start-1">
        <RecordingAnnouncer recordingState={recordingState} elapsedSeconds={elapsedSeconds} />

        {/* The compact dock leaves the idle clock on the canvas Timer. */}
        {isIdle && !hasRecording && (
          <div className="hidden">
            <span className="text-[15px] font-mono font-semibold text-text-secondary tabular-nums">00:00</span>
            <span className="sr-only">Recording time</span>
          </div>
        )}

        {/* Active clock: the bar only has room for it at lg+. Below that the
            canvas Timer carries elapsed time — one clock per layout, never
            two competing read-outs of the same value. The state itself is
            carried by the canvas badge + the primary control, so no extra
            "Recording"/"Paused" label is repeated here. */}
        {(isRecording || isPaused || elapsedSeconds > 0) && (
          <div className="hidden">
            {/* UX-016: this value changes every 1000ms. It is pinned OUT of any
                live region on purpose — see RecordingAnnouncer above. */}
            <span
              aria-live="off"
              className={`text-[15px] font-mono font-semibold tabular-nums ${
                isPaused ? 'text-warning' : 'text-text-primary'
              }`}
            >
              {formatTime(elapsedSeconds)}
            </span>
          </div>
        )}

        {/* Preparing/recording only. In review the camera and microphone are
            released, so these chips would edit the NEXT take while looking like
            live controls for the finished one. The review surface owns the
            re-acquire/start-fresh path instead. */}
        {!hasRecording && (
          <div className="flex flex-1 items-center gap-1 min-w-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">

            <DeviceChip
              deviceName="Microphone"
              ariaLabel={
                captureActive
                  ? isMicMuted
                    ? 'Unmute microphone'
                    : 'Mute microphone'
                  : 'Mic off — not started'
              }
              ariaPressed={captureActive ? isMicMuted : undefined}
              stateLabel="On"
              stateLabelOff={captureActive ? 'Muted' : 'Off'}
              isOff={!captureActive || isMicMuted}
              icon={
                !captureActive || isMicMuted ? (
                  <MicrophoneOffIcon className="w-4 h-4" />
                ) : (
                  <MicrophoneIcon className="w-4 h-4" />
                )
              }
              menuKind="mic"
              openMenu={openMenu}
              setOpenMenu={setDeviceMenu}
              onToggle={onMicToggle}
              disabled={devicePickUnavailable || !captureActive}
              inactive={!captureActive}
              menu={micMenu}
              menuBottom={deviceMenuBottom}
            />

            {captureSource !== 'camera' && (
              <div
                className="inline-flex h-11 shrink-0 items-stretch overflow-hidden rounded-xl border border-accent/30 bg-accent/10 text-accent"
                title={
                  isScreenSharing
                    ? `Screen sharing active${screenShareSurface ? ` (${screenShareSurface === 'monitor' ? 'Entire Screen' : screenShareSurface === 'window' ? 'Window' : 'Browser Tab'})` : ''}`
                    : 'Screen sharing not started'
                }
              >
                <span className="flex shrink-0 items-center justify-center gap-1.5 px-2.5 sm:px-3 text-sm font-medium">
                  <ScreenShareIcon className="w-4 h-4" />
                  {/* Long source names ("Entire Screen") are the widest thing in
                      the chip row. Below 3xl they stay screen-reader-only so the
                      mic and camera chips keep their slot instead of scrolling
                      out of view on laptop widths. */}
                  <span className="sr-only 3xl:not-sr-only">
                    {isScreenSharing
                      ? screenShareSurface === 'monitor'
                        ? 'Entire Screen'
                        : screenShareSurface === 'window'
                          ? 'Window'
                          : screenShareSurface === 'browser'
                            ? 'Tab'
                            : 'Sharing'
                      : 'Screen'}
                  </span>
                </span>
              </div>
            )}
            {captureSource === 'camera' && (
              <DeviceChip
                deviceName="Camera"
                ariaLabel={
                  captureActive
                    ? isCameraOn
                      ? 'Turn off camera'
                      : 'Turn on camera'
                    : 'Camera off — not started'
                }
                ariaPressed={captureActive ? !isCameraOn : undefined}
                stateLabel="On"
                stateLabelOff="Off"
                isOff={!captureActive || !isCameraOn}
                icon={
                  !captureActive || !isCameraOn ? (
                    <CameraOffIcon className="w-4 h-4" />
                  ) : (
                    <CameraIcon className="w-4 h-4" />
                  )
                }
                menuKind="camera"
                openMenu={openMenu}
                setOpenMenu={setDeviceMenu}
                onToggle={onCameraToggle}
                disabled={devicePickUnavailable || !captureActive}
                inactive={!captureActive}
                menu={cameraMenu}
                menuBottom={deviceMenuBottom}
              />
            )}
          </div>
        )}
      </div>

            {/* Center: the primary action — exact centre of the bar. Secondary
          pause/stop is absolutely positioned so the primary never drifts off
          centre: to its right from sm up, to its left on phones (the device
          chips own the right edge there). */}
      {/* On phones the bar is a straight left→right row: chips get the full
          1fr width and the primary action sits flush right (next to the
          budget pill). The desktop's centred mirror layout was the thing that
          squeezed the device chips into ~120px on a 375px screen, clipping
          half the mic chip behind the Record button. */}
      <div className="relative flex items-center justify-center gap-2 sm:gap-3 shrink-0 col-start-2 row-start-1">
        {/* In review, Export is the primary action and Retake lives on the
            review surface. Leaving a second Record here duplicated the action
            and implied the finished take could be overwritten in place. */}
        {isIdle && !hasRecording && (
          <button
            onClick={onStart}
            disabled={!canRecord}
            className="flex items-center justify-center gap-2 h-11 w-11 sm:h-12 sm:w-auto sm:px-6 rounded-full bg-recording text-white ring-1 ring-white/10 transition-[background-color,box-shadow,transform] duration-200 shadow-lg shadow-recording/30 hover:bg-red-600 active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed disabled:shadow-none select-none shrink-0 animate-scale-in"
            aria-label="Start Recording"
            // Describes the disabled state from the element the screen reader is
            // already on, instead of making the user leave it to find out why.
            aria-describedby={recordBlockerHint ? RECORD_BLOCKER_HINT_ID : undefined}
          >
            <RecordIcon className="w-4 sm:w-5 h-4 sm:h-5" />
            <span className="hidden sm:inline text-[14px] font-semibold tracking-[0.02em]">Record</span>
          </button>
        )}

        {isRecording && (
          <button
            onClick={handleStopClick}
            className={`flex items-center justify-center gap-2 h-11 sm:h-12 rounded-full text-white transition-[background-color,box-shadow,transform] duration-200 shadow-lg active:scale-[0.98] shrink-0 animate-scale-in ${
              // The armed state never widens the pill on phones: the device
              // chips own the bar's right edge there, so an inline "Stop?" would
              // run into them at 375px. The visible cue moves to the secondary
              // slot on the left instead (see below), keeping the red target
              // exactly centred and 44px wide.
              confirmStop ? 'w-11 px-0 sm:w-auto sm:px-6 bg-recording ring-2 ring-white/30 shadow-recording/40' : 'w-11 px-0 sm:w-auto sm:px-6 bg-recording ring-1 ring-white/10 hover:bg-red-600 shadow-recording/30'
            }`}
            aria-label="Stop Recording"
          >
            <StopIcon className="w-4 sm:w-5 h-4 sm:h-5" />
            {confirmStop ? (
              <span className="hidden sm:inline text-[13px] font-bold tracking-[0.02em]">Stop?</span>
            ) : (
              <span className="hidden sm:inline text-[14px] font-semibold tracking-[0.02em]">Stop</span>
            )}
          </button>
        )}

        {/* Armed confirmation on phones: Pause has just vacated this slot, so
            the eye is already here. Plain text rather than a pill so it never
            reads as a third tap target, and it stays inside the bar instead of
            floating over the canvas on short viewports. */}
        {isRecording && confirmStop && (
          <span
            aria-hidden="true"
            className="sm:hidden absolute top-1/2 right-full mr-2 -translate-y-1/2 whitespace-nowrap text-[13px] font-bold tracking-[0.02em] text-white pointer-events-none"
          >
            Stop?
          </span>
        )}

        {isPaused && (
          <button
            onClick={onResume}
            className="flex items-center justify-center gap-2 h-11 w-11 sm:h-12 sm:w-auto sm:px-6 rounded-full bg-accent hover:bg-accent-hover text-white ring-1 ring-white/10 transition-[background-color,box-shadow,transform] duration-200 shadow-lg shadow-accent/30 active:scale-[0.98] shrink-0 animate-scale-in"
            aria-label="Resume Recording"
          >
            <PlayIcon className="w-4 sm:w-5 h-4 sm:h-5" />
            <span className="hidden sm:inline text-[14px] font-semibold tracking-[0.02em]">Resume</span>
          </button>
        )}

        {/* Countdown: the 3-2-1 owns the screen, but the transport must not
            go dead — this is the always-visible way out of a countdown that
            started by accident. Cancels without consuming anything. Named
            distinctly from the overlay's "Cancel countdown" so assistive
            tech (and the e2e locators) never see two identical controls. */}
        {isCountdown && (
          <button
            onClick={onCancelCountdown}
            className="flex items-center justify-center gap-1.5 h-11 sm:h-12 px-4 max-sm:px-2.5 max-sm:min-w-[44px] rounded-full bg-hover ring-1 ring-ring-faint text-text-secondary hover:text-text-primary hover:bg-hover-strong transition-colors shrink-0"
            aria-label="Stop countdown"
          >
            <StopIcon className="w-4 h-4" />
            {/* Icon-only on phones: the labelled pill would collide with the
                device chips now sitting at the right edge of the bar. */}
            <span className="max-sm:hidden text-[12px] font-medium">Cancel</span>
          </button>
        )}

        {/* Pause (secondary) — right of the primary only on desktop; to its
            LEFT below lg: the device chips sit at the bar's right edge there,
            so a right-hand pause would run into them. Absolutely positioned
            either way so the red Stop stays exactly centred. */}
        {isRecording && !confirmStop && (
          <button
            onClick={onPause}
            aria-label="Pause Recording"
            // While Stop is armed ("Stop?") the NEXT click anywhere in this
            // cluster means "stop" — letting Pause take that click would
            // stop the take from a button that says Pause. It is removed
            // rather than merely disabled so a second tap can only mean Stop.
            className="absolute top-1/2 right-full mr-1.5 -translate-y-1/2 flex items-center justify-center gap-1.5 px-2.5 rounded-full transition-colors min-w-[44px] min-h-[44px] shrink-0 text-text-muted hover:text-text-primary hover:bg-hover lg:left-full lg:right-auto lg:ml-1.5 lg:mr-0"
          >
            <PauseIcon className="w-4 h-4" />
          </button>
        )}

        {isPaused && (
          <button
            onClick={handleStopClick}
            // Stable accessible name: the visible label arms Stop → Confirm,
            // but screen readers always hear "Stop Recording".
            aria-label="Stop Recording"
            className={`absolute top-1/2 right-full mr-1.5 -translate-y-1/2 flex items-center justify-center gap-1.5 px-2.5 rounded-full transition-colors min-w-[44px] min-h-[44px] shrink-0 lg:left-full lg:right-auto lg:ml-1.5 lg:mr-0 ${
              confirmStop
                ? 'text-recording bg-recording/10 ring-1 ring-recording/30'
                : 'text-text-muted hover:text-recording hover:bg-recording/10'
            }`}
          >
            <StopIcon className="w-4 h-4" />
            <span className="hidden sm:inline text-[12px] font-medium">{confirmStop ? 'Confirm' : 'Stop'}</span>
          </button>
        )}
      </div>

      {/* Right: capture mode/settings balance the device controls around the
          fixed-centre Record button. */}
      <div className="min-w-0 flex items-center justify-end gap-1 col-start-3 row-start-1">
        {!hasRecording && (
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => setOpenMenu(openMenu === 'capture' ? null : 'capture')}
              aria-haspopup="dialog"
              aria-expanded={openMenu === 'capture'}
              aria-label="Capture mode and settings"
              title={`Capture mode: ${captureModeLabel}`}
              className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-border-default bg-elevated px-2.5 text-[11px] font-medium text-text-secondary transition-colors hover:text-text-primary"
            >
              {captureSource === 'camera' ? (
                <CameraIcon className="h-4 w-4" />
              ) : (
                <ScreenShareIcon className="h-4 w-4" />
              )}
              <span className="max-w-[4.5rem] truncate text-[11px] sm:max-w-[6rem]">{captureModeLabel}</span>
              <ChevronDownIcon className={`h-3 w-3 transition-transform ${openMenu === 'capture' ? 'rotate-180' : ''}`} />
            </button>

            {openMenu === 'capture' && (
              <div
                role="dialog"
                aria-label="Capture mode and settings"
                className="absolute bottom-full right-0 z-30 mb-2 max-h-[min(70vh,32rem)] w-[min(24rem,calc(100vw-1.5rem))] overflow-y-auto rounded-xl border border-border-default bg-elevated p-3 shadow-2xl animate-popover-in"
              >
                {isIdle ? (
                  <>
                    <div
                      className="flex w-full flex-col gap-1"
                      role="radiogroup"
                      aria-label="Capture source"
                      onKeyDown={handleCaptureModeKeyDown}
                    >
                      {captureModes.map(({ source, label, description, icon, disabled }) => {
                        const selected = source === 'camera' ? captureSource === 'camera' : captureSource !== 'camera';
                        return (
                          <button
                            key={source}
                            type="button"
                            role="radio"
                            aria-label={label}
                            aria-checked={selected}
                            aria-describedby={`capture-mode-${source}-description`}
                            data-capture-source={source}
                            tabIndex={selected || (!screenShareSupported && source === 'camera') ? 0 : -1}
                            onClick={() => {
                              if (source === 'screen' && captureSource !== 'camera') {
                                setOpenMenu('capture');
                                return;
                              }
                              onCaptureSourceChange(source);
                              setOpenMenu(source === 'screen' ? 'capture' : null);
                            }}
                            disabled={disabled}
                            className={`flex min-h-[56px] w-full items-center gap-3 rounded-lg border px-3 py-2 text-left transition-colors ${
                              selected
                                ? 'border-accent/40 bg-accent/10 text-text-primary'
                                : 'border-transparent text-text-secondary hover:border-border-default hover:bg-hover'
                            } disabled:cursor-not-allowed disabled:opacity-40`}
                            title={
                              disabled
                                ? 'Screen sharing is not supported in this browser'
                                : description
                            }
                          >
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-elevated text-accent">
                              {icon}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block text-[13px] font-medium">{label}</span>
                              <span
                                id={`capture-mode-${source}-description`}
                                className="mt-0.5 block text-[11px] leading-snug text-text-muted"
                              >
                                {description}
                              </span>
                            </span>
                            <span
                              aria-hidden="true"
                              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                                selected ? 'border-accent' : 'border-border-strong'
                              }`}
                            >
                              {selected && <span className="h-2 w-2 rounded-full bg-accent" />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {captureSource !== 'camera' && (
                      <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border-default px-3 py-2 text-text-secondary transition-colors hover:bg-hover has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-40">
                        <input
                          type="checkbox"
                          aria-label="Include webcam"
                          checked={captureSource === 'screen-camera'}
                          disabled={!screenShareSupported}
                          onChange={(event) =>
                            onCaptureSourceChange(event.target.checked ? 'screen-camera' : 'screen')
                          }
                          className="h-4 w-4 shrink-0 accent-accent"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block text-[12px] font-medium text-text-primary">Include webcam</span>
                          <span className="block text-[11px] leading-snug text-text-muted">
                            Show a movable camera overlay while sharing.
                          </span>
                        </span>
                      </label>
                    )}
                  </>
                ) : (
                  <p className="px-1 py-2 text-[12px] text-text-muted">
                    Capture mode cannot be changed during a recording.
                  </p>
                )}
              </div>
            )}
          </div>
        )}
        {dailyBudget && (
          <DailyRecordingIndicator
            remainingSeconds={dailyBudget.remainingSeconds}
            totalSeconds={dailyBudget.totalSeconds}
            isRecording={isRecording || isPaused}
          />
        )}
      </div>
      </footer>
    </div>
  );
}
