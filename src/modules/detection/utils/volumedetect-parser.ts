import { AUDIO_FLOOR_DB, FFMPEG_SILENCE_DB } from '../constants/audio.constants';
import type { AudioReading } from './audio-level';

const MEAN_PATTERN = /mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/;
const MAX_PATTERN = /max_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/;
const VOLUMEDETECT_LINE = /Parsed_volumedetect/;
const LINE_BREAK = /\r?\n/;

const floored = (db: number): number => (db <= FFMPEG_SILENCE_DB ? AUDIO_FLOOR_DB : db);

/** The levels `volumedetect` printed; null when it printed none, i.e. the stream has no audio. */
export function parseVolumedetect(stderr: string): AudioReading | null {
  const mean = MEAN_PATTERN.exec(stderr);
  const max = MAX_PATTERN.exec(stderr);
  if (!mean || !max) return null;
  return { meanDb: floored(Number(mean[1])), peakDb: floored(Number(max[1])) };
}

/** The stderr without the filter's own statistics, so a failure stays visible in a short log excerpt. */
export const withoutVolumedetect = (stderr: string): string =>
  stderr
    .split(LINE_BREAK)
    .filter((line) => !VOLUMEDETECT_LINE.test(line))
    .join(' ');
