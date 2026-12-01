import { AudioState } from '../../../common/enums/audio-state.enum';
import type { AudioDto } from '../../shops/dtos/audio.dto';
import {
  ASTATS_PEAK_KEY,
  ASTATS_RMS_KEY,
  ASTATS_SILENCE,
  AUDIO_FLOOR_DB,
  MPV_AUDIO_UNAVAILABLE_MS,
  MPV_AUDIO_WINDOW_SAMPLES,
} from '../constants/audio.constants';
import { AudioReading, AudioThresholds, audioOf, isBelowSilent } from './audio-level';

interface MpvSample {
  rmsDb: number;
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

/** The peak dBFS of an `af-metadata/meter` answer; null when it holds none. */
export function meterPeakOf(metadata: Record<string, unknown> | null): number | null {
  return metadata === null ? null : parseAstatsDb(metadata[ASTATS_PEAK_KEY]);
}

/** The poll an `af-metadata/lvl` answer stands for; undefined when it holds no levels yet. */
export function pollOf(metadata: Record<string, unknown> | null): MpvPoll | undefined {
  if (metadata === null) return { kind: 'unavailable' };
  const rmsDb = parseAstatsDb(metadata[ASTATS_RMS_KEY]);
  return rmsDb === null ? undefined : { kind: 'sample', rmsDb };
}

/** Power mean of the RMS levels. */
function windowReading(samples: MpvSample[]): AudioReading {
  const power = samples.reduce((sum, { rmsDb }) => sum + 10 ** (rmsDb / 10), 0) / samples.length;
  return { meanDb: 10 * Math.log10(power) };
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
  const state =
    full && isBelowSilent(reading.meanDb, thresholds) ? AudioState.SILENT : AudioState.OK;
  return { window: { samples, unavailableSinceMs: null }, audio: audioOf(state, reading, nowMs) };
}
