'use client';

import { useEffect, useState } from 'react';
import { CameraIcon, ExportsIcon, LibraryIcon } from '@/components/icons';
import type { MediaAssetType } from './library-filters';

interface MediaThumbnailProps {
  assetId: string;
  type: MediaAssetType;
  name: string;
}

/**
 * Real preview for a media asset card.
 *
 * The list endpoint (`GET /api/media-assets`) does not return signed URLs, so a
 * signed URL is fetched per card from `GET /api/media-assets/[id]` on mount.
 * Video/generative assets render a `<video preload="metadata">` frame (with a
 * `#t=0.1` fragment so browsers paint the first frame), images render an
 * `<img loading="lazy">`, audio keeps the icon. Any failure falls back to the
 * static type icon.
 */
export function MediaThumbnail({ assetId, type, name }: MediaThumbnailProps) {
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const wantsPreview = type === 'video' || type === 'image' || type === 'generated';

  useEffect(() => {
    if (!wantsPreview) return;
    let cancelled = false;
    setSignedUrl(null);
    setFailed(false);
    (async () => {
      try {
        const res = await fetch(`/api/media-assets/${assetId}`, { cache: 'no-store' });
        const body = await res.json().catch(() => ({}));
        const url = res.ok ? (body.asset?.signedUrl as string | undefined | null) : null;
        if (cancelled) return;
        if (url) setSignedUrl(url);
        else setFailed(true);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => { cancelled = true; };
  }, [assetId, wantsPreview]);

  if (type === 'audio') {
    return (
      <div className="text-text-muted flex flex-col items-center gap-2">
        <ExportsIcon className="w-8 h-8" />
        <span className="text-xs uppercase tracking-wide">audio</span>
      </div>
    );
  }

  if (wantsPreview && signedUrl && !failed) {
    if (type === 'image') {
      return (
        <img
          src={signedUrl}
          alt={name}
          loading="lazy"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover"
        />
      );
    }
    return (
      <video
        src={`${signedUrl}#t=0.1`}
        preload="metadata"
        muted
        playsInline
        tabIndex={-1}
        onError={() => setFailed(true)}
        className="w-full h-full object-contain bg-black"
      />
    );
  }

  if (wantsPreview && !signedUrl && !failed) {
    return <div className="w-6 h-6 rounded-full border-2 border-text-muted/30 border-t-accent animate-spin" />;
  }

  return (
    <div className="text-text-muted flex flex-col items-center gap-2">
      {type === 'image' ? <LibraryIcon className="w-8 h-8" /> : <CameraIcon className="w-8 h-8" />}
      <span className="text-xs uppercase tracking-wide">{type}</span>
    </div>
  );
}
