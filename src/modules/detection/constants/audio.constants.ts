import { MS_PER_SECOND } from '../../../common/constants/time.constants';

/** Lowest level reported; digital silence (mpv `-inf`, FFmpeg `-91.0`) maps here. */
export const AUDIO_FLOOR_DB = -120;
/** `volumedetect` never prints less than this, so a reading at or below it is digital silence. */
export const FFMPEG_SILENCE_DB = -91;

export const MPV_AUDIO_POLL_MS = 2 * MS_PER_SECOND;
export const MPV_AUDIO_WINDOW_SAMPLES = 5;
/** How long `property unavailable` must last before the audio is `unknown`. */
export const MPV_AUDIO_UNAVAILABLE_MS = 10 * MS_PER_SECOND;

/** Consecutive samples below the silent threshold that make an FFmpeg channel `silent`. */
export const FFMPEG_SILENT_SAMPLES = 2;

/** Loud samples (peak at or above the clipping threshold) that make a channel `clipping`. */
export const CLIPPING_SAMPLES = 2;

export const ASTATS_RMS_KEY = 'lavfi.astats.Overall.RMS_level';
export const ASTATS_PEAK_KEY = 'lavfi.astats.Overall.Peak_level';
export const ASTATS_SILENCE = '-inf';

/** dB values are reported in 0.1 steps. */
export const DB_STEPS_PER_UNIT = 10;
