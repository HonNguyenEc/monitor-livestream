import { AudioState } from '../../../common/enums/audio-state.enum';
import type { AudioDto } from '../../shops/dtos/audio.dto';
import {
  ASTATS_PEAK_KEY,
  ASTATS_RMS_KEY,
  ASTATS_SILENCE,
  AUDIO_FLOOR_DB,
  CLIPPING_SAMPLES,
  MPV_AUDIO_UNAVAILABLE_MS,
  MPV_AUDIO_WINDOW_SAMPLES,
} from '../constants/audio.constants';
import { AudioReading, AudioThresholds, audioOf, isBelowSilent, isClipping } from './audio-level';

interface MpvSample {
  rmsDb: number;
  peakDb: number;
}

/** What one poll of `af-metadata/lvl` told; an IPC error or a map without levels is no poll at all. */
export type MpvPoll = ({ kind: 'sample' } & MpvSample) | { kind: 'unavailable' };

export interface MpvAudioWindow {
  samples: MpvSample[];
  unavailableSinceMs: number | null;
}

export const EMPTY_MPV_AUDIO: MpvAudioWindow = { samples: [], unavailableSinceMs: null };

export interface MpvAudioStep {
  window: MpvAudioWindow;
  /** Null when the poll changes nothing to show. */
  audio: AudioDto | null;
}

/** dBFS of an astats value: `-inf` is the floor; null when it is no level. */
function parseAstatsDb(value: unknown): number | null {
  if (value === ASTATS_SILENCE) return AUDIO_FLOOR_DB;
  if (typeof value === 'string' && value.trim() === '') return null;
  const db = typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN;
  return Number.isFinite(db) ? Math.max(db, AUDIO_FLOOR_DB) : null;
}

/** The poll an `af-metadata/lvl` answer stands for; undefined when it holds no levels yet. */
export function pollOf(metadata: Record<string, unknown> | null): MpvPoll | undefined {
  if (metadata === null) return { kind: 'unavailable' };
  const rmsDb = parseAstatsDb(metadata[ASTATS_RMS_KEY]);
  const peakDb = parseAstatsDb(metadata[ASTATS_PEAK_KEY]);
  return rmsDb === null || peakDb === null ? undefined : { kind: 'sample', rmsDb, peakDb };
}

/** Power mean of the RMS levels and the highest peak. */
function windowReading(samples: MpvSample[]): AudioReading {
  const power = samples.reduce((sum, { rmsDb }) => sum + 10 ** (rmsDb / 10), 0) / samples.length;
  return {
    meanDb: 10 * Math.log10(power),
    peakDb: Math.max(...samples.map(({ peakDb }) => peakDb)),
  };
}

export function reduceMpvAudio(
  window: MpvAudioWindow,
  poll: MpvPoll,
  thresholds: AudioThresholds,
  nowMs: number,
): MpvAudioStep {
  if (poll.kind === 'unavailable') {
    const since = window.unavailableSinceMs ?? nowMs;
    if (nowMs - since < MPV_AUDIO_UNAVAILABLE_MS) {
      return { window: { ...window, unavailableSinceMs: since }, audio: null };
    }
    return {
      window: { samples: [], unavailableSinceMs: since },
      audio: audioOf(AudioState.UNKNOWN, null, nowMs),
    };
  }
  const samples = [...window.samples, poll].slice(-MPV_AUDIO_WINDOW_SAMPLES);
  const reading = windowReading(samples);
  const full = samples.length === MPV_AUDIO_WINDOW_SAMPLES;
  const loud = samples.filter(({ peakDb }) => isClipping(peakDb, thresholds)).length;
  const state = loud >= CLIPPING_SAMPLES
    ? AudioState.CLIPPING
    : full && isBelowSilent(reading.meanDb, thresholds)
      ? AudioState.SILENT
      : AudioState.OK;
  return { window: { samples, unavailableSinceMs: null }, audio: audioOf(state, reading, nowMs) };
}
