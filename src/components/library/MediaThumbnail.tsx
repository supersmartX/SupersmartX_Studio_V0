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
 * The list endpoint (`GET /api/media-assets`) does not return signed URLs, so
 * each card needs one from `GET /api/media-assets/[id]`. A module-level cache
 * with in-flight dedup keeps a library grid from firing N identical
 * authenticated requests (and grid re-renders from re-fetching): one request
 * per asset per TTL, shared across every card showing it. The TTL stays under
 * the server's signed-URL lifetime. Revisit for a batch endpoint.
 */
const CACHE_TTL_MS = 4 * 60 * 1000;
const urlCache = new Map<string, { url: string | null; expiresAt: number }>();
const inflight = new Map<string, Promise<string | null>>();

function getSignedUrl(assetId: string): Promise<string | null> {
  const hit = urlCache.get(assetId);
  if (hit && hit.expiresAt > Date.now()) return Promise.resolve(hit.url);
  const pending = inflight.get(assetId);
  if (pending) return pending;
  const p = (async () => {
    try {
      const res = await fetch(`/api/media-assets/${assetId}`, { cache: 'no-store' });
      const body = await res.json().catch(() => ({}));
      const url = res.ok ? ((body.asset?.signedUrl as string | undefined | null) ?? null) : null;
      // Cache only successful resolutions. A null (network error, non-OK
      // response, temporarily unsignable object) must stay uncached so a later
      // request retries instead of being pinned to the failure for the TTL.
      if (url) urlCache.set(assetId, { url, expiresAt: Date.now() + CACHE_TTL_MS });
      else urlCache.delete(assetId);
      return url;
    } catch {
      return null;
    } finally {
      inflight.delete(assetId);
    }
  })();
  inflight.set(assetId, p);
  return p;
}

export function MediaThumbnail({ assetId, type, name }: MediaThumbnailProps) {
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const wantsPreview = type === 'video' || type === 'image' || type === 'generated';

  useEffect(() => {
    if (!wantsPreview) return;
    let cancelled = false;
    setSignedUrl(null);
    setFailed(false);
    getSignedUrl(assetId).then((url) => {
      if (cancelled) return;
      if (url) setSignedUrl(url);
      else setFailed(true);
    });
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
