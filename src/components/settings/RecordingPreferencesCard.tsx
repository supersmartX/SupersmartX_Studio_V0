'use client';

import { useEffect, useState } from 'react';
import { SELECT_CLASS } from '@/components/ui/styles';

/**
 * Recording preferences: default camera/microphone pickers and the
 * countdown/mirror defaults that the Studio already persists via useSettings.
 *
 * Device labels are permission-gated by the browser: enumerateDevices returns
 * empty labels until camera/mic access has been granted, so a single
 * getUserMedia probe is used to request permission, and a denial is reported
 * honestly instead of being hidden.
 */

interface MediaDeviceOption {
  deviceId: string;
  label: string;
}

function toOptions(devices: MediaDeviceInfo[], kind: 'videoinput' | 'audioinput'): MediaDeviceOption[] {
  return devices
    .filter((d) => d.kind === kind)
    .map((d) => ({ deviceId: d.deviceId, label: d.label || `Device ${d.deviceId.slice(0, 8)}` }));
}

interface RecordingPreferencesCardProps {
  settings: {
    defaultCameraDeviceId: string;
    setDefaultCameraDeviceId: (id: string) => void;
    defaultMicrophoneDeviceId: string;
    setDefaultMicrophoneDeviceId: (id: string) => void;
    countdownEnabled: boolean;
    setCountdownEnabled: (enabled: boolean) => void;
    isMirrored: boolean;
    setIsMirrored: (mirrored: boolean) => void;
  };
}

export function RecordingPreferencesCard({ settings }: RecordingPreferencesCardProps) {
  const [cameras, setCameras] = useState<MediaDeviceOption[]>([]);
  const [microphones, setMicrophones] = useState<MediaDeviceOption[]>([]);
  const [permissionError, setPermissionError] = useState<string | null>(null);
  const [devicesLoading, setDevicesLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    const readDevices = async () => {
      if (!navigator.mediaDevices?.enumerateDevices) {
        if (!cancelled) {
          setDevicesLoading(false);
          setPermissionError('This browser does not expose a device list.');
        }
        return;
      }
      try {
        let devices = await navigator.mediaDevices.enumerateDevices();
        const labelsMissing = devices.some((d) => (d.kind === 'videoinput' || d.kind === 'audioinput') && !d.label);
        if (labelsMissing) {
          // Labels are only populated after permission is granted. A short
          // probe requests it; the stream is stopped immediately and never
          // rendered anywhere.
          try {
            const probe = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
            probe.getTracks().forEach((track) => track.stop());
          } catch {
            if (!cancelled) {
              setPermissionError(
                'Device names appear after camera and microphone access is granted. Allow access in your browser, or pick a device the next time the Studio asks for permission.',
              );
            }
          }
          devices = await navigator.mediaDevices.enumerateDevices();
        }
        if (cancelled) return;
        setCameras(toOptions(devices, 'videoinput'));
        setMicrophones(toOptions(devices, 'audioinput'));
      } catch {
        if (!cancelled) setPermissionError('Could not enumerate recording devices.');
      } finally {
        if (!cancelled) setDevicesLoading(false);
      }
    };

    void readDevices();
    return () => {
      cancelled = true;
    };
  }, []);

  // Track device hot-plug (e.g. plugging in a webcam) so the pickers stay
  // current without a remount.
  useEffect(() => {
    if (!navigator.mediaDevices?.addEventListener) return;
    const refresh = () => {
      navigator.mediaDevices
        .enumerateDevices()
        .then((devices) => {
          setCameras(toOptions(devices, 'videoinput'));
          setMicrophones(toOptions(devices, 'audioinput'));
        })
        .catch(() => undefined);
    };
    navigator.mediaDevices.addEventListener('devicechange', refresh);
    return () => navigator.mediaDevices.removeEventListener('devicechange', refresh);
  }, []);

  return (
    <section className="rounded-xl border border-border-default bg-surface p-5">
      <h2 className="font-semibold">Recording preferences</h2>
      <p className="mt-1 text-sm text-text-secondary">
        Defaults applied when you start a recording in the Studio.
      </p>

      {devicesLoading ? (
        <p className="mt-4 text-sm text-text-muted">Loading devices…</p>
      ) : (
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="block text-sm">
            <span className="text-text-secondary">Default camera</span>
            <select
              value={settings.defaultCameraDeviceId}
              onChange={(e) => settings.setDefaultCameraDeviceId(e.target.value)}
              className={SELECT_CLASS}
            >
              <option value="">System default</option>
              {cameras.map((camera) => (
                <option key={camera.deviceId} value={camera.deviceId}>
                  {camera.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="text-text-secondary">Default microphone</span>
            <select
              value={settings.defaultMicrophoneDeviceId}
              onChange={(e) => settings.setDefaultMicrophoneDeviceId(e.target.value)}
              className={SELECT_CLASS}
            >
              <option value="">System default</option>
              {microphones.map((mic) => (
                <option key={mic.deviceId} value={mic.deviceId}>
                  {mic.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {permissionError && (
        <p className="mt-3 text-[13px] text-text-muted" role="note">
          {permissionError}
        </p>
      )}

      <div className="mt-5 space-y-3 border-t border-border-subtle pt-4">
        <label className="flex items-center justify-between gap-4 text-sm">
          <span>
            <span className="font-medium text-text-primary">Recording countdown</span>
            <span className="block text-[13px] text-text-muted">Show a 3-2-1 countdown before capture starts.</span>
          </span>
          <input
            type="checkbox"
            checked={settings.countdownEnabled}
            onChange={(e) => settings.setCountdownEnabled(e.target.checked)}
            className="h-4 w-4 accent-[color:var(--color-accent)]"
          />
        </label>
        <label className="flex items-center justify-between gap-4 text-sm">
          <span>
            <span className="font-medium text-text-primary">Mirror preview</span>
            <span className="block text-[13px] text-text-muted">Mirror the camera preview while recording.</span>
          </span>
          <input
            type="checkbox"
            checked={settings.isMirrored}
            onChange={(e) => settings.setIsMirrored(e.target.checked)}
            className="h-4 w-4 accent-[color:var(--color-accent)]"
          />
        </label>
      </div>
    </section>
  );
}
