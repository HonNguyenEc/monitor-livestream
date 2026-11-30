import { AudioState } from '../../../common/enums/audio-state.enum';
import type { LayoutSettings } from '../../settings/models/layout-settings.model';
import type { AudioDto } from '../../shops/dtos/audio.dto';
import { AUDIO_FLOOR_DB, DB_STEPS_PER_UNIT } from '../constants/audio.constants';

/** The layout threshold, read at every evaluation. */
export interface AudioThresholds {
  silentMeanDb: number;
}

export interface AudioReading {
  meanDb: number;
}

const roundDb = (db: number): number =>
  Math.round(Math.max(db, AUDIO_FLOOR_DB) * DB_STEPS_PER_UNIT) / DB_STEPS_PER_UNIT;

/** The audio of a measurement; the dB values are null exactly when the state is `unknown`. */
export function audioOf(state: AudioState, reading: AudioReading | null, nowMs: number): AudioDto {
  const usable = state !== AudioState.UNKNOWN && reading !== null;
  return {
    state,
    mean_db: usable ? roundDb(reading.meanDb) : null,
    checked_at: new Date(nowMs).toISOString(),
  };
}

export const isBelowSilent = (meanDb: number, { silentMeanDb }: AudioThresholds): boolean =>
  meanDb < silentMeanDb;

export const thresholdsOf = (settings: LayoutSettings): AudioThresholds => ({
  silentMeanDb: settings.audio_silent_mean_db,
});
