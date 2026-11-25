import { AudioState } from '../../../common/enums/audio-state.enum';
import type { AudioDto } from '../../shops/dtos/audio.dto';
import { CLIPPING_SAMPLES, FFMPEG_SILENT_SAMPLES } from '../constants/audio.constants';
import { AudioReading, AudioThresholds, audioOf, isBelowSilent, isClipping } from './audio-level';

/** One good grab: a reading, or a stream with no audio. */
export type FfmpegGrab = { kind: 'sample'; reading: AudioReading } | { kind: 'none' };

export interface FfmpegAudioRun {
  state: AudioState | null;
  belowSamples: number;
  loudSamples: number;
}

export const NEW_FFMPEG_AUDIO: FfmpegAudioRun = { state: null, belowSamples: 0, loudSamples: 0 };

export interface FfmpegAudioStep {
  run: FfmpegAudioRun;
  audio: AudioDto;
}

/** The state a first loud sample leaves unchanged; unknown has no values to show, so it reads ok. */
const keptState = (state: AudioState | null): AudioState =>
  state === null || state === AudioState.UNKNOWN ? AudioState.OK : state;

export function reduceFfmpegAudio(
  run: FfmpegAudioRun,
  grab: FfmpegGrab,
  thresholds: AudioThresholds,
  nowMs: number,
): FfmpegAudioStep {
  if (grab.kind === 'none') {
    return {
      run: { state: AudioState.UNKNOWN, belowSamples: 0, loudSamples: 0 },
      audio: audioOf(AudioState.UNKNOWN, null, nowMs),
    };
  }
  const { reading } = grab;
  const belowSamples = isBelowSilent(reading.meanDb, thresholds) ? run.belowSamples + 1 : 0;
  const loudSamples = isClipping(reading.peakDb, thresholds) ? run.loudSamples + 1 : 0;
  // A single quiet 3 s sample can fall in a pause, so it is ok, never silent.
  let state = AudioState.OK;
  if (loudSamples >= CLIPPING_SAMPLES) state = AudioState.CLIPPING;
  else if (loudSamples > 0) state = keptState(run.state);
  else if (belowSamples >= FFMPEG_SILENT_SAMPLES) state = AudioState.SILENT;
  return {
    run: { state, belowSamples, loudSamples },
    audio: audioOf(state, reading, nowMs),
  };
}
