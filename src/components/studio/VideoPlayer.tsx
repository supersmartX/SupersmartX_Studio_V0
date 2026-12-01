'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { PauseIcon, PlayIcon, AudioIcon, SpeakerMutedIcon, FullscreenIcon } from '@/components/icons';
import { formatTime } from '@/utils/format';
import type { AspectRatio } from '@/types';
import { ASPECT_RATIO_PRESETS } from '@/constants';
import { GUEST_PREVIEW_MAX_SECONDS } from '@/lib/preview';
import { Tooltip } from '@/components/ui/Tooltip';

interface VideoPlayerProps {
  videoUrl: string;
  recordedDuration: number;
  onError: (msg: string) => void;
  aspectRatio: AspectRatio;
  isPreview?: boolean;
  maxPreviewSeconds?: number;
  /** Optional shared-geometry crop style (same math as export). The file
      itself is never altered — this only aligns the rendered crop. */
  videoStyle?: React.CSSProperties;
}

export function VideoPlayer({
  videoUrl,
  recordedDuration,
  onError,
  aspectRatio,
  isPreview = false,
  maxPreviewSeconds = GUEST_PREVIEW_MAX_SECONDS,
  videoStyle,
}: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const speedMenuRef = useRef<HTMLDivElement>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [showSpeedMenu, setShowSpeedMenu] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isValidated, setIsValidated] = useState(false);
  const [validationError, setValidationError] = useState('');
  const [controlsVisible, setControlsVisible] = useState(false);
  /** True while keyboard focus sits anywhere inside the controls overlay.
   *  Driven by real DOM focus rather than a keydown flag, so it can never go
   *  stale and strand the controls on screen. */
  const [focusWithinControls, setFocusWithinControls] = useState(false);
  const controlsRef = useRef<HTMLDivElement>(null);
  const hideControlsTimer = useRef<ReturnType<typeof setTimeout>>(null);

  useEffect(() => {
    setValidationError('');
    setIsValidated(false);
  }, [videoUrl]);

  useEffect(() => {
    return () => {
      if (hideControlsTimer.current) clearTimeout(hideControlsTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!showSpeedMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (speedMenuRef.current && !speedMenuRef.current.contains(e.target as Node)) {
        setShowSpeedMenu(false);
      }
    };
    // Escape dismisses the menu and returns focus to its trigger, matching the
    // behaviour of every other menu in the app. Without this a keyboard user
    // had no way to close it other than picking a speed.
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setShowSpeedMenu(false);
        speedMenuRef.current?.querySelector<HTMLElement>('button[aria-haspopup]')?.focus();
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showSpeedMenu]);

  const showControls = useCallback(() => {
    setControlsVisible(true);
    if (hideControlsTimer.current) clearTimeout(hideControlsTimer.current);
    hideControlsTimer.current = setTimeout(() => setControlsVisible(false), 3000);
  }, []);

  /** Focus entering the controls reveals them immediately, even when the overlay
   *  has never been shown - the overlay is only opacity-hidden, so its controls
   *  are already Tab-reachable while invisible. The hide timer is deliberately
   *  left running: when it fires it sets controlsVisible=false, and the
   *  visibility expression then means "stay up while focusWithinControls". So
   *  nothing needs cancelling and re-arming, and the timer cannot be stranded
   *  in a state where the bar can no longer hide itself. */
  const handleControlsFocus = useCallback(() => {
    setFocusWithinControls(true);
  }, []);

  /** Only clear when focus genuinely leaves. relatedTarget is null when focus
   *  moves outside the document, so treat anything not inside the overlay as a
   *  departure and guard the null case. */
  const handleControlsBlur = useCallback((e: React.FocusEvent<HTMLDivElement>) => {
    const next = e.relatedTarget as Node | null;
    const container = controlsRef.current;
    if (next && container && container.contains(next)) return;
    setFocusWithinControls(false);
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (video) video.load();
  }, [videoUrl]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const handleLoadedMetadata = () => {
      const videoDur = video.duration;
      const validVideoDuration = videoDur && !isNaN(videoDur) && videoDur !== Infinity;
      const effectiveDuration = recordedDuration > 0 ? recordedDuration :
        (validVideoDuration ? videoDur : 0);

      if (effectiveDuration <= 0) {
        setValidationError('Invalid video duration');
        onError('Could not read video metadata');
        return;
      }

      setDuration(effectiveDuration);
      setIsValidated(true);
    };

    const handleTimeUpdate = () => {
      const video = videoRef.current;
      if (!video) return;
      setCurrentTime(video.currentTime);
      if (isPreview && video.currentTime >= maxPreviewSeconds) {
        video.pause();
        video.currentTime = maxPreviewSeconds;
      }
    };
    const handlePlay = () => setIsPlaying(true);
    const handlePause = () => setIsPlaying(false);
    const handleEnded = () => setIsPlaying(false);
    const handleError = () => {
      const video = videoRef.current;
      const code = video?.error?.code;
      const msg = code === 4 ? 'Video format not supported' : code === 3 ? 'Video decode failed' : 'Failed to load video';
      setValidationError(msg);
      onError('Video playback failed');
    };

    video.addEventListener('loadedmetadata', handleLoadedMetadata);
    video.addEventListener('timeupdate', handleTimeUpdate);
    video.addEventListener('play', handlePlay);
    video.addEventListener('pause', handlePause);
    video.addEventListener('ended', handleEnded);
    video.addEventListener('error', handleError);

    return () => {
      video.removeEventListener('loadedmetadata', handleLoadedMetadata);
      video.removeEventListener('timeupdate', handleTimeUpdate);
      video.removeEventListener('play', handlePlay);
      video.removeEventListener('pause', handlePause);
      video.removeEventListener('ended', handleEnded);
      video.removeEventListener('error', handleError);
    };
  }, [videoUrl, recordedDuration, onError, isPreview, maxPreviewSeconds]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => {});
    } else {
      video.pause();
    }
  }, []);

  const handleSeek = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const video = videoRef.current;
    const bar = progressRef.current;
    if (!video || !bar || !Number.isFinite(duration)) return;
    const rect = bar.getBoundingClientRect();
    const percent = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const limit = isPreview ? maxPreviewSeconds : duration;
    video.currentTime = percent * limit;
    setCurrentTime(video.currentTime);
  }, [duration, isPreview, maxPreviewSeconds]);

  const handleVolumeChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const video = videoRef.current;
    if (!video) return;
    const val = parseFloat(e.target.value);
    video.volume = val;
    setVolume(val);
    if (val > 0 && video.muted) {
      video.muted = false;
      setIsMuted(false);
    }
  }, []);

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setIsMuted(video.muted);
  }, []);

  const changeSpeed = useCallback((rate: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = rate;
    setPlaybackRate(rate);
    setShowSpeedMenu(false);
  }, []);

  const skip = useCallback((seconds: number) => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(duration)) return;
    const limit = isPreview ? maxPreviewSeconds : duration;
    video.currentTime = Math.max(0, Math.min(limit, video.currentTime + seconds));
  }, [duration, isPreview, maxPreviewSeconds]);

  const toggleFullscreen = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    if (document.fullscreenElement) {
      document.exitFullscreen();
    } else {
      container.requestFullscreen();
    }
  }, []);

  const displayDuration = isPreview ? Math.min(duration, maxPreviewSeconds) : duration;
  const progress = displayDuration > 0 ? (currentTime / displayDuration) * 100 : 0;

  /** Single source of truth for where playback may sit, so pointer and keyboard
   *  seeking can never disagree or escape the preview clamp. */
  const seekToTime = useCallback((seconds: number) => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(duration)) return;
    const limit = isPreview ? maxPreviewSeconds : duration;
    video.currentTime = Math.max(0, Math.min(limit, seconds));
    // Mirror immediately so aria-valuenow does not lag until the next timeupdate.
    setCurrentTime(video.currentTime);
  }, [duration, isPreview, maxPreviewSeconds]);

  /**
   * WCAG 2.2 AA: the seek bar is operable by keyboard (2.1.1) and exposes its
   * position and range (4.1.2). Arrows step, Shift+Arrow fine-steps, Home/End
   * jump to the ends. Keys are handled on the bar itself and stopped there so
   * the surrounding dialog and recording shortcuts never see them.
   */
  const handleSeekKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!Number.isFinite(duration)) return;
    const video = videoRef.current;
    if (!video) return;

    const fine = e.shiftKey ? 1 : 5;
    let next: number | null = null;
    switch (e.key) {
      case 'ArrowRight':
      case 'ArrowUp':
        next = video.currentTime + fine;
        break;
      case 'ArrowLeft':
      case 'ArrowDown':
        next = video.currentTime - fine;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = isPreview ? maxPreviewSeconds : duration;
        break;
      case 'PageUp':
        next = video.currentTime + 30;
        break;
      case 'PageDown':
        next = video.currentTime - 30;
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
    seekToTime(next);
  }, [duration, isPreview, maxPreviewSeconds, seekToTime]);

  if (validationError) {
    return (
      <div className={`${ASPECT_RATIO_PRESETS[aspectRatio].cssClass} bg-canvas rounded-lg flex flex-col items-center justify-center gap-2 p-4`}>
        <p className="text-sm text-recording">{validationError}</p>
        <p className="text-xs text-text-muted text-center">Preview failed, but your export is ready to download below.</p>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="relative bg-black rounded-lg overflow-hidden group" onMouseMove={showControls}>
      <video
        ref={videoRef}
        src={videoUrl}
        style={videoStyle}
        className={`w-full ${ASPECT_RATIO_PRESETS[aspectRatio].cssClass} object-contain`}
        onClick={showControls}
        playsInline
        onContextMenu={(e) => isPreview && e.preventDefault()}
        disablePictureInPicture={isPreview}
        controlsList={isPreview ? 'nodownload noremoteplayback' : undefined}
      />

      {isPreview && (
        <div className="absolute top-2 right-2 z-10 px-2 py-1 rounded bg-black/60 backdrop-blur-sm text-[10px] font-semibold text-white/80 uppercase tracking-wider select-none pointer-events-none">
          Preview
        </div>
      )}

      {!isValidated && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/50">
          <div className="flex flex-col items-center gap-2">
            <div className="w-6 h-6 border-2 border-accent border-t-transparent rounded-full animate-spin" />
            <span className="text-xs text-text-secondary">Loading...</span>
          </div>
        </div>
      )}

      {isValidated && (
        <div
          ref={controlsRef}
          onFocus={handleControlsFocus}
          onBlur={handleControlsBlur}
          /* The overlay used to be only opacity-hidden, so an invisible control
             could still swallow a stray click. `pointer-events-none` blocks that
             while the bar is hidden. It is deliberately NOT visibility/display
             hidden: those would remove the controls from the Tab order, and the
             keyboard path relies on Tab being able to enter the hidden bar
             (focus then reveals it via focusWithinControls). pointer-events does
             not affect keyboard focus, so both behaviours are preserved. */
          className={`absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/80 to-transparent p-3 transition-opacity ${controlsVisible || focusWithinControls ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
        >
          <div
            ref={progressRef}
            role="slider"
            tabIndex={0}
            aria-label="Seek"
            aria-valuemin={0}
            aria-valuemax={Math.round(displayDuration * 10) / 10}
            aria-valuenow={Math.round(currentTime * 10) / 10}
            aria-valuetext={`${formatTime(currentTime)} of ${formatTime(displayDuration)}`}
            onKeyDown={handleSeekKeyDown}
            onClick={handleSeek}
            className="group/progress relative w-full h-1.5 bg-white/20 rounded-full cursor-pointer mb-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-black"
          >
            <div
              className="h-full bg-accent rounded-full relative"
              style={{ width: `${progress}%` }}
            >
              {/* Handle shows on hover AND on keyboard focus, so a keyboard user
                  can see the thumb position they are moving. */}
              <div className="absolute right-0 top-1/2 -translate-y-1/2 w-3 h-3 bg-accent rounded-full opacity-0 group-hover/progress:opacity-100 group-focus/progress:opacity-100 transition-opacity" />
            </div>
          </div>

          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Tooltip content={isPlaying ? 'Pause playback' : 'Play playback'} side="top">
                <button onClick={togglePlay} aria-label={isPlaying ? 'Pause' : 'Play'} className="text-white hover:text-accent transition-colors">
                  {isPlaying ? <PauseIcon className="w-5 h-5" /> : <PlayIcon className="w-5 h-5" />}
                </button>
              </Tooltip>

              {!isPreview && (
                <>
                  <Tooltip content="Skip back 10 seconds" side="top">
                    <button onClick={() => skip(-10)} aria-label="Skip back 10 seconds" className="text-text-secondary hover:text-text-primary text-xs font-mono">-10s</button>
                  </Tooltip>
                  <Tooltip content="Skip forward 10 seconds" side="top">
                    <button onClick={() => skip(10)} aria-label="Skip forward 10 seconds" className="text-text-secondary hover:text-text-primary text-xs font-mono">+10s</button>
                  </Tooltip>
                </>
              )}

              <div className="flex items-center gap-1">
                <Tooltip content={isMuted ? 'Unmute' : 'Mute'} side="top">
                  <button onClick={toggleMute} aria-label={isMuted ? 'Unmute' : 'Mute'} className="text-text-secondary hover:text-text-primary">
                    {isMuted || volume === 0 ? <SpeakerMutedIcon className="w-4 h-4" /> : <AudioIcon className="w-4 h-4" />}
                  </button>
                </Tooltip>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.1"
                  value={isMuted ? 0 : volume}
                  onChange={handleVolumeChange}
                  aria-label="Volume"
                  aria-valuetext={`${Math.round((isMuted ? 0 : volume) * 100)}%`}
                  className="w-16 h-1 accent-accent cursor-pointer"
                />
              </div>

              <span className="text-micro text-text-secondary font-mono">
                {formatTime(currentTime)} / {formatTime(displayDuration)}
                {isPreview && <span className="text-text-muted ml-1">(preview)</span>}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {!isPreview && (
                <div className="relative" ref={speedMenuRef}>
                  <Tooltip content="Change playback speed" side="top">
                    <button
                      onClick={() => setShowSpeedMenu(!showSpeedMenu)}
                      aria-label={`Playback speed: ${playbackRate}x`}
                      aria-haspopup="true"
                      aria-expanded={showSpeedMenu}
                      className="text-micro text-text-secondary hover:text-text-primary font-mono px-1.5 py-0.5 rounded bg-elevated"
                    >
                      {playbackRate}x
                    </button>
                  </Tooltip>
                  {showSpeedMenu && (
                    <div
                      role="menu"
                      aria-label="Playback speed"
                      className="absolute bottom-full right-0 mb-1 bg-surface border border-border-default rounded-lg shadow-xl py-1 z-10"
                    >
                      {[0.5, 0.75, 1, 1.25, 1.5, 2].map((rate) => (
                        <button
                          key={rate}
                          role="menuitemradio"
                          aria-checked={playbackRate === rate}
                          onClick={() => changeSpeed(rate)}
                          className={`block w-full px-3 py-1.5 text-xs text-left hover:bg-elevated transition-colors ${
                            playbackRate === rate ? 'text-accent' : 'text-text-secondary'
                          }`}
                        >
                          {rate}x
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <Tooltip content={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'} side="top">
                <button onClick={toggleFullscreen} aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'} className="text-text-secondary hover:text-text-primary">
                  {isFullscreen ? (
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M9 9V4.5M9 9H4.5M9 9L3.75 3.75M9 15v4.5M9 15H4.5M9 15l-5.25 5.25M15 9h4.5M15 9V4.5M15 9l5.25-5.25M15 15h4.5M15 15v4.5m0-4.5l5.25 5.25" /></svg>
                  ) : <FullscreenIcon className="w-4 h-4" />}
                </button>
              </Tooltip>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
