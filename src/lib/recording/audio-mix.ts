export interface RecordingAudioMix {
  stream: MediaStream;
  isMixed: boolean;
  dispose: () => void;
}

const MIX_START_ERROR =
  'Could not combine microphone and screen audio. Retry recording or turn off system audio.';

function setCompressorValue(param: AudioParam, value: number, time: number) {
  param.setValueAtTime(value, time);
}

export async function mixRecordingAudioTracks(stream: MediaStream): Promise<RecordingAudioMix> {
  const videoTracks = stream.getVideoTracks().filter((track) => track.readyState === 'live');
  const seenTrackIds = new Set<string>();
  const audioTracks = stream.getAudioTracks().filter((track) => {
    if (track.readyState !== 'live' || seenTrackIds.has(track.id)) return false;
    seenTrackIds.add(track.id);
    return true;
  });

  if (audioTracks.length <= 1) {
    return {
      stream: new MediaStream([...videoTracks, ...audioTracks]),
      isMixed: false,
      dispose: () => {},
    };
  }

  if (typeof AudioContext === 'undefined') {
    throw new Error(MIX_START_ERROR);
  }

  let context: AudioContext;
  try {
    context = new AudioContext();
  } catch (error) {
    console.error('[recording-audio-mix] Could not create AudioContext', error);
    throw new Error(MIX_START_ERROR);
  }

  const sources: MediaStreamAudioSourceNode[] = [];
  let compressor: DynamicsCompressorNode | null = null;
  let destination: MediaStreamAudioDestinationNode | null = null;

  const disposeNodes = () => {
    for (const source of sources) source.disconnect();
    compressor?.disconnect();
    destination?.stream.getTracks().forEach((track) => track.stop());
  };

  try {
    destination = context.createMediaStreamDestination();
    compressor = context.createDynamicsCompressor();
    setCompressorValue(compressor.threshold, -3, context.currentTime);
    setCompressorValue(compressor.knee, 0, context.currentTime);
    setCompressorValue(compressor.ratio, 12, context.currentTime);
    setCompressorValue(compressor.attack, 0.003, context.currentTime);
    setCompressorValue(compressor.release, 0.2, context.currentTime);

    for (const track of audioTracks) {
      const source = context.createMediaStreamSource(new MediaStream([track]));
      source.connect(compressor);
      sources.push(source);
    }
    compressor.connect(destination);

    if (context.state !== 'running') await context.resume();
    if (context.state !== 'running') throw new Error('AudioContext did not enter the running state.');

    const [mixedTrack] = destination.stream.getAudioTracks();
    if (!mixedTrack || mixedTrack.readyState !== 'live') {
      throw new Error('AudioContext did not provide a live mixed audio track.');
    }

    let disposed = false;
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      disposeNodes();
      void context.close().catch((error: unknown) => {
        console.error('[recording-audio-mix] Could not close AudioContext', error);
      });
    };

    return {
      stream: new MediaStream([...videoTracks, mixedTrack]),
      isMixed: true,
      dispose,
    };
  } catch (error) {
    disposeNodes();
    if (context.state !== 'closed') {
      try {
        await context.close();
      } catch (closeError) {
        console.error('[recording-audio-mix] Could not close AudioContext after setup failure', closeError);
      }
    }
    console.error('[recording-audio-mix] Could not build the mixed recording stream', error);
    throw new Error(MIX_START_ERROR);
  }
}
