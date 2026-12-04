import { describe, it, expect } from 'vitest';
import { normalizeTimeline, createDefaultTimeline, findMirroredVideoClip, getCompositionDurationMs, hasMirroredAudioClip } from '@/lib/project-compositions';

describe('project-compositions', () => {
  it('creates a default timeline', () => {
    const t = createDefaultTimeline();
    expect(t.version).toBe(1);
    expect(t.aspectRatio).toBe('16:9');
    expect(t.tracks).toHaveLength(1);
    expect(t.tracks[0].clips).toHaveLength(0);
  });

  it('normalizes invalid input to default timeline', () => {
    const t = normalizeTimeline(null);
    expect(t.version).toBe(1);
    expect(t.tracks.length).toBeGreaterThan(0);
  });

  it('drops retired motion and platform-template data from existing timelines', () => {
    const t = normalizeTimeline({
      ...createDefaultTimeline(),
      motion: { enabled: true, zoomEvents: [{ id: 'old-zoom' }] },
      platformTemplate: { id: 'tiktok-video', label: 'TikTok' },
    });

    expect(t).not.toHaveProperty('motion');
    expect(t).not.toHaveProperty('platformTemplate');
  });

  it('normalizes clips, clamps values, and sorts by startMs', () => {
    const t = normalizeTimeline({
      aspectRatio: '9:16',
      background: '#111111',
      tracks: [
        {
          id: 'track-1',
          kind: 'video',
          label: 'V1',
          order: 0,
          muted: false,
          clips: [
            { id: 'b', mediaAssetId: 'asset-2', startMs: 5000, durationMs: 2000, trimInMs: 0, trimOutMs: 0, speed: 1, volume: 1 },
            { id: 'a', mediaAssetId: 'asset-1', startMs: 0, durationMs: 4000, trimInMs: -10, trimOutMs: 0, speed: 99, volume: 5, transitionIn: { type: 'fade', durationMs: 300 } },
            { id: 'bad', startMs: 0, durationMs: 1000 },
          ],
        },
      ],
    });

    expect(t.aspectRatio).toBe('9:16');
    expect(t.tracks).toHaveLength(1);
    expect(t.tracks[0].clips).toHaveLength(2);
    expect(t.tracks[0].clips[0].id).toBe('a');
    expect(t.tracks[0].clips[0].trimInMs).toBe(0);
    expect(t.tracks[0].clips[0].speed).toBe(4);
    expect(t.tracks[0].clips[0].volume).toBe(2);
    expect(t.tracks[0].clips[0].transitionIn?.type).toBe('fade');
    expect(t.tracks[0].clips[1].id).toBe('b');
  });

  it('computes composition duration from clip ends', () => {
    const t = normalizeTimeline({
      tracks: [
        {
          kind: 'video',
          order: 0,
          clips: [
            { mediaAssetId: 'a', startMs: 0, durationMs: 1000 },
            { mediaAssetId: 'b', startMs: 1000, durationMs: 2500 },
          ],
        },
      ],
    });
    expect(getCompositionDurationMs(t)).toBe(3500);
  });

  it('recognizes mirrored video audio so preview and export use one adjustable audio path', () => {
    const t = createDefaultTimeline();
    const videoTrack = t.tracks[0];
    const videoClip = {
      id: 'video-clip',
      mediaAssetId: 'video-asset',
      startMs: 0,
      durationMs: 1000,
      trimInMs: 0,
      trimOutMs: 0,
      speed: 1,
      volume: 0.75,
    };
    const audioClip = { ...videoClip, id: 'audio-clip', volume: 0.5 };
    videoTrack.clips.push(videoClip);
    t.tracks.push({ id: 'audio-track', kind: 'audio', label: 'Audio', order: 1, muted: false, clips: [audioClip] });

    expect(hasMirroredAudioClip(t, videoClip)).toBe(true);
    expect(findMirroredVideoClip(t, audioClip)).toEqual(videoClip);
    expect(findMirroredVideoClip(t, { ...audioClip, startMs: 1000 })).toBeNull();
  });

  it('keeps mirrored audio paired after edits drift the clips apart (no double audio)', () => {
    const t = createDefaultTimeline();
    const videoTrack = t.tracks[0];
    const videoClip = {
      id: 'video-clip',
      mediaAssetId: 'video-asset',
      startMs: 0,
      durationMs: 4000,
      trimInMs: 0,
      trimOutMs: 0,
      speed: 1,
      volume: 0.75,
    };
    videoTrack.clips.push(videoClip);
    t.tracks.push({
      id: 'audio-track',
      kind: 'audio',
      label: 'Audio',
      order: 1,
      muted: false,
      clips: [],
    });
    const audioTrack = t.tracks[t.tracks.length - 1];

    // Partial overlap after the audio clip was moved.
    const movedAudio = { ...videoClip, id: 'audio-clip', startMs: 500, volume: 0.5 };
    audioTrack.clips.push(movedAudio);
    expect(hasMirroredAudioClip(t, videoClip)).toBe(true);
    expect(findMirroredVideoClip(t, movedAudio)).toEqual(videoClip);

    // Trim/speed edits on either clip must not break the pairing either.
    audioTrack.clips[0] = { ...movedAudio, trimInMs: 250, speed: 1.25 };
    expect(hasMirroredAudioClip(t, { ...videoClip, trimInMs: 100 })).toBe(true);
    expect(findMirroredVideoClip(t, audioTrack.clips[0])).toEqual(videoClip);

    // A fully separated audio clip of the same asset is independent audio.
    const detachedAudio = { ...movedAudio, id: 'audio-clip-2', startMs: 8000 };
    audioTrack.clips[0] = detachedAudio;
    expect(hasMirroredAudioClip(t, videoClip)).toBe(false);
    expect(findMirroredVideoClip(t, detachedAudio)).toBeNull();
  });
});
