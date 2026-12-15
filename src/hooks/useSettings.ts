'use client';

import { useState, useCallback, useEffect, useMemo } from 'react';
import type { TeleprompterSettings, AspectRatio, PlatformId, WebcamOverlaySettings } from '@/types';
import { DEFAULT_SETTINGS, PLATFORM_PRESETS, DEFAULT_PLATFORM_ID } from '@/constants';
import { DEFAULT_WEBCAM_OVERLAY, sanitizeWebcamOverlay } from '@/features/record/lib/webcam-overlay';
import { COMPOSITION_ASPECTS, DEFAULT_SOURCE_DIMENSIONS } from '@/config/composition-presets';

const SETTINGS_KEY = 'sxs-studio-settings';

/** Default canvas ratio preference (Settings → Editor preferences). */
export const CANVAS_RATIOS = COMPOSITION_ASPECTS;
export type DefaultCanvasRatio = (typeof CANVAS_RATIOS)[number];

/** Export resolution preference (Settings → Export preferences). */
export const EXPORT_RESOLUTIONS = ['720p', '1080p'] as const;
export type DefaultExportResolution = (typeof EXPORT_RESOLUTIONS)[number];

/** Export container format. MP4 is currently the only supported output. */
export type DefaultExportFormat = 'mp4';

export const EXPORT_QUALITIES = ['low', 'medium', 'high'] as const;
export type DefaultExportQuality = (typeof EXPORT_QUALITIES)[number];

export const DEFAULT_EXPORT_FORMAT: DefaultExportFormat = 'mp4';

function sanitizeCanvasRatio(value: unknown): DefaultCanvasRatio {
  return CANVAS_RATIOS.includes(value as DefaultCanvasRatio) ? (value as DefaultCanvasRatio) : '16:9';
}

function sanitizeExportResolution(value: unknown): DefaultExportResolution {
  return EXPORT_RESOLUTIONS.includes(value as DefaultExportResolution)
    ? (value as DefaultExportResolution)
    : '1080p';
}

function sanitizeExportQuality(value: unknown): DefaultExportQuality {
  return EXPORT_QUALITIES.includes(value as DefaultExportQuality)
    ? (value as DefaultExportQuality)
    : 'medium';
}

function sanitizeDeviceId(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function restoreWebcamOverlay(value: unknown): WebcamOverlaySettings {
  const overlay = sanitizeWebcamOverlay(value);
  const isLegacyCenteredDefault =
    overlay.visible === DEFAULT_WEBCAM_OVERLAY.visible &&
    overlay.x === 0.5 &&
    overlay.y === 0.5 &&
    overlay.scale === DEFAULT_WEBCAM_OVERLAY.scale &&
    overlay.shape === DEFAULT_WEBCAM_OVERLAY.shape &&
    overlay.mirrored === DEFAULT_WEBCAM_OVERLAY.mirrored &&
    overlay.deviceId === DEFAULT_WEBCAM_OVERLAY.deviceId;

  return isLegacyCenteredDefault
    ? { ...overlay, x: DEFAULT_WEBCAM_OVERLAY.x, y: DEFAULT_WEBCAM_OVERLAY.y }
    : overlay;
}

interface PersistedSettings {
  teleprompter: TeleprompterSettings;
  isMirrored: boolean;
  countdownEnabled: boolean;
  selectedVideoDevice: string;
  selectedAudioDevice: string;
  platformId: PlatformId;
  customAspectRatio: AspectRatio;
  customWidth: number;
  customHeight: number;
  webcamOverlay?: WebcamOverlaySettings;
  /** Default device preferences (Settings); '' means system default. */
  defaultCameraDeviceId: string;
  defaultMicrophoneDeviceId: string;
  defaultCanvasRatio: DefaultCanvasRatio;
  defaultExportResolution: DefaultExportResolution;
  defaultExportFormat: DefaultExportFormat;
  defaultExportQuality: DefaultExportQuality;
  soundEffectsEnabled: boolean;
}

function loadSettings(): PersistedSettings | null {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveSettings(settings: PersistedSettings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage access failures
  }
}

function getPlatformPreset(platformId: PlatformId) {
  return PLATFORM_PRESETS.find((p) => p.id === platformId) ?? PLATFORM_PRESETS[0];
}

function deriveAspectRatio(
  platformId: PlatformId,
  customAspectRatio: AspectRatio,
): AspectRatio {
  if (platformId === 'custom') return customAspectRatio;
  return getPlatformPreset(platformId).aspectRatio;
}

export function useSettings() {
  const [teleprompter, setTeleprompterState] = useState<TeleprompterSettings>(DEFAULT_SETTINGS);
  const [isMirrored, setIsMirrored] = useState(true);
  const [countdownEnabled, setCountdownEnabled] = useState(true);
  const [selectedVideoDevice, setSelectedVideoDevice] = useState('');
  const [selectedAudioDevice, setSelectedAudioDevice] = useState('');
  const [platformId, setPlatformId] = useState<PlatformId>(DEFAULT_PLATFORM_ID);
  const [customAspectRatio, setCustomAspectRatio] = useState<AspectRatio>('16:9');
  const [customWidth, setCustomWidth] = useState<number>(DEFAULT_SOURCE_DIMENSIONS.width);
  const [customHeight, setCustomHeight] = useState<number>(DEFAULT_SOURCE_DIMENSIONS.height);
  const [webcamOverlay, setWebcamOverlayState] = useState<WebcamOverlaySettings>(DEFAULT_WEBCAM_OVERLAY);
  const [defaultCameraDeviceId, setDefaultCameraDeviceId] = useState('');
  const [defaultMicrophoneDeviceId, setDefaultMicrophoneDeviceId] = useState('');
  const [defaultCanvasRatio, setDefaultCanvasRatio] = useState<DefaultCanvasRatio>('16:9');
  const [defaultExportResolution, setDefaultExportResolution] = useState<DefaultExportResolution>('1080p');
  const [defaultExportFormat, setDefaultExportFormat] = useState<DefaultExportFormat>(DEFAULT_EXPORT_FORMAT);
  const [defaultExportQuality, setDefaultExportQuality] = useState<DefaultExportQuality>('medium');
  const [soundEffectsEnabled, setSoundEffectsEnabled] = useState(true);
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    const saved = loadSettings();
    if (saved) {
      setTeleprompterState(saved.teleprompter);
      setIsMirrored(saved.isMirrored);
      setCountdownEnabled(saved.countdownEnabled);
      setSelectedVideoDevice(saved.selectedVideoDevice);
      setSelectedAudioDevice(saved.selectedAudioDevice);
      if (saved.platformId) setPlatformId(saved.platformId);
      if (saved.customAspectRatio) setCustomAspectRatio(saved.customAspectRatio);
      if (saved.customWidth !== undefined) setCustomWidth(saved.customWidth);
      if (saved.customHeight !== undefined) setCustomHeight(saved.customHeight);
      // Screen+webcam composition layout survives reloads; sanitized because a
      // stale or hand-edited payload must never produce an off-canvas overlay.
      if (saved.webcamOverlay) setWebcamOverlayState(restoreWebcamOverlay(saved.webcamOverlay));
      // Preference defaults added after the first release: absent keys fall
      // back to their defaults instead of wiping the stored payload.
      setDefaultCameraDeviceId(sanitizeDeviceId(saved.defaultCameraDeviceId));
      setDefaultMicrophoneDeviceId(sanitizeDeviceId(saved.defaultMicrophoneDeviceId));
      setDefaultCanvasRatio(sanitizeCanvasRatio(saved.defaultCanvasRatio));
      setDefaultExportResolution(sanitizeExportResolution(saved.defaultExportResolution));
      setDefaultExportFormat(DEFAULT_EXPORT_FORMAT);
      setDefaultExportQuality(sanitizeExportQuality(saved.defaultExportQuality));
      if (typeof saved.soundEffectsEnabled === 'boolean') setSoundEffectsEnabled(saved.soundEffectsEnabled);
    }
    setIsLoaded(true);
  }, []);

  const aspectRatio = deriveAspectRatio(platformId, customAspectRatio);

  useEffect(() => {
    if (!isLoaded) return;
    const timer = setTimeout(() => {
      saveSettings({
        teleprompter,
        isMirrored,
        countdownEnabled,
        selectedVideoDevice,
        selectedAudioDevice,
        platformId,
        customAspectRatio,
        customWidth,
        customHeight,
        webcamOverlay,
        defaultCameraDeviceId,
        defaultMicrophoneDeviceId,
        defaultCanvasRatio,
        defaultExportResolution,
        defaultExportFormat,
        defaultExportQuality,
        soundEffectsEnabled,
      });
    }, 500);
    return () => clearTimeout(timer);
  }, [teleprompter, isMirrored, countdownEnabled, selectedVideoDevice, selectedAudioDevice, platformId, customAspectRatio, customWidth, customHeight, webcamOverlay, isLoaded, defaultCameraDeviceId, defaultMicrophoneDeviceId, defaultCanvasRatio, defaultExportResolution, defaultExportFormat, defaultExportQuality, soundEffectsEnabled]);

  const setWebcamOverlay = useCallback((patch: Partial<WebcamOverlaySettings>) => {
    setWebcamOverlayState((prev) => sanitizeWebcamOverlay({ ...prev, ...patch }));
  }, []);

  const setTeleprompter = useCallback((settings: TeleprompterSettings) => {
    setTeleprompterState(settings);
  }, []);

  const updateTeleprompter = useCallback((patch: Partial<TeleprompterSettings>) => {
    setTeleprompterState((prev) => ({ ...prev, ...patch }));
  }, []);

  return useMemo(() => ({
    teleprompter,
    setTeleprompter,
    updateTeleprompter,
    isMirrored,
    setIsMirrored,
    countdownEnabled,
    setCountdownEnabled,
    selectedVideoDevice,
    setSelectedVideoDevice,
    selectedAudioDevice,
    setSelectedAudioDevice,
    platformId,
    setPlatformId,
    customAspectRatio,
    setCustomAspectRatio,
    customWidth,
    setCustomWidth,
    customHeight,
    setCustomHeight,
    webcamOverlay,
    setWebcamOverlay,
    aspectRatio,
    isLoaded,
    defaultCameraDeviceId,
    setDefaultCameraDeviceId,
    defaultMicrophoneDeviceId,
    setDefaultMicrophoneDeviceId,
    defaultCanvasRatio,
    setDefaultCanvasRatio,
    defaultExportResolution,
    setDefaultExportResolution,
    defaultExportFormat,
    setDefaultExportFormat,
    defaultExportQuality,
    soundEffectsEnabled,
    setSoundEffectsEnabled,
    setDefaultExportQuality,
  }), [
    teleprompter, setTeleprompter, updateTeleprompter,
    isMirrored, countdownEnabled,
    selectedVideoDevice, selectedAudioDevice,
    platformId, customAspectRatio, customWidth, customHeight,
    webcamOverlay, setWebcamOverlay,
    aspectRatio, isLoaded,
    defaultCameraDeviceId, defaultMicrophoneDeviceId,
    defaultCanvasRatio, defaultExportResolution, defaultExportFormat, defaultExportQuality, soundEffectsEnabled,
  ]);
}
