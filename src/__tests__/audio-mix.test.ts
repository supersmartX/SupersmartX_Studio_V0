import { afterEach, describe, expect, it, vi } from 'vitest';
import { mixRecordingAudioTracks } from '@/features/record/lib/audio-mix';

class TestMediaStream {
  constructor(private readonly tracks: MediaStreamTrack[] = []) {}

  getTracks() {
    return [...this.tracks];
  }

  getAudioTracks() {
    return this.tracks.filter((track) => track.kind === 'audio');
  }

  getVideoTracks() {
    return this.tracks.filter((track) => track.kind === 'video');
  }
}

function makeTrack(kind: 'audio' | 'video', id: string, readyState: 'live' | 'ended' = 'live') {
  return {
    id,
    kind,
    readyState,
    stop: vi.fn(),
  } as unknown as MediaStreamTrack;
}

function audioParam() {
  return { setValueAtTime: vi.fn() };
}

function installAudioContextMock(state = 'running') {
  const outputTrack = makeTrack('audio', 'mixed-output');
  const outputStream = new TestMediaStream([outputTrack]);
  const sources: Array<{ connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }> = [];
  const sourceTrackSets: MediaStreamTrack[][] = [];
  const threshold = audioParam();
  const knee = audioParam();
  const ratio = audioParam();
  const attack = audioParam();
  const release = audioParam();
  const compressor = {
    threshold,
    knee,
    ratio,
    attack,
    release,
    connect: vi.fn(),
    disconnect: vi.fn(),
  };
  const contextState = { value: state };
  const context = {
    get state() {
      return contextState.value;
    },
    currentTime: 0,
    createMediaStreamDestination: vi.fn(() => ({ stream: outputStream })),
    createDynamicsCompressor: vi.fn(() => compressor),
    createMediaStreamSource: vi.fn((sourceStream: TestMediaStream) => {
      sourceTrackSets.push(sourceStream.getAudioTracks());
      const source = { connect: vi.fn(), disconnect: vi.fn() };
      sources.push(source);
      return source;
    }),
    resume: vi.fn(async () => {
      contextState.value = 'running';
    }),
    close: vi.fn(async () => {
      contextState.value = 'closed';
    }),
  };

  vi.stubGlobal('MediaStream', TestMediaStream);
  vi.stubGlobal(
    'AudioContext',
    vi.fn(function AudioContextMock(this: unknown) {
      return context;
    }),
  );

  return {
    context,
    compressor,
    outputTrack,
    sources,
    sourceTrackSets,
    threshold,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('mixRecordingAudioTracks', () => {
  it('keeps only live tracks and avoids creating an audio context for a single source', async () => {
    const video = makeTrack('video', 'screen');
    const microphone = makeTrack('audio', 'microphone');
    const endedSystemAudio = makeTrack('audio', 'ended-system-audio', 'ended');
    const input = new TestMediaStream([video, microphone, endedSystemAudio]);
    vi.stubGlobal('MediaStream', TestMediaStream);
    const audioContextConstructor = vi.fn();
    vi.stubGlobal('AudioContext', audioContextConstructor);

    const result = await mixRecordingAudioTracks(input as unknown as MediaStream);

    expect(result.isMixed).toBe(false);
    expect(result.stream.getTracks()).toEqual([video, microphone]);
    expect(audioContextConstructor).not.toHaveBeenCalled();
  });

  it('combines multiple live audio sources into one compressed recording track', async () => {
    const video = makeTrack('video', 'screen');
    const microphone = makeTrack('audio', 'microphone');
    const systemAudio = makeTrack('audio', 'system-audio');
    const input = new TestMediaStream([video, microphone, systemAudio]);
    const mock = installAudioContextMock();

    const result = await mixRecordingAudioTracks(input as unknown as MediaStream);

    expect(result.isMixed).toBe(true);
    expect(result.stream.getVideoTracks()).toEqual([video]);
    expect(result.stream.getAudioTracks()).toEqual([mock.outputTrack]);
    expect(mock.sources).toHaveLength(2);
    expect(mock.sourceTrackSets).toEqual([[microphone], [systemAudio]]);
    expect(mock.compressor.connect).toHaveBeenCalledTimes(1);
    expect(mock.threshold.setValueAtTime).toHaveBeenCalledWith(-3, 0);

    result.dispose();
    result.dispose();

    expect(mock.sources.every((source) => source.disconnect.mock.calls.length === 1)).toBe(true);
    expect(mock.compressor.disconnect).toHaveBeenCalledTimes(1);
    expect(mock.outputTrack.stop).toHaveBeenCalledTimes(1);
    expect(mock.context.close).toHaveBeenCalledTimes(1);
  });

  it('cleans up and reports an error if the audio context cannot resume', async () => {
    const input = new TestMediaStream([
      makeTrack('video', 'screen'),
      makeTrack('audio', 'microphone'),
      makeTrack('audio', 'system-audio'),
    ]);
    const mock = installAudioContextMock('suspended');
    mock.context.resume.mockRejectedValue(new Error('resume denied'));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(mixRecordingAudioTracks(input as unknown as MediaStream)).rejects.toThrow(
      'Could not combine microphone and screen audio.',
    );
    expect(mock.context.close).toHaveBeenCalledTimes(1);
    expect(mock.outputTrack.stop).toHaveBeenCalledTimes(1);
  });
});
