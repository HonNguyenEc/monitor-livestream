import type { AudioDto } from '../../shops/dtos/audio.dto';
import { AudioState } from '../../../common/enums/audio-state.enum';
import { AudioReading, AudioThresholds } from './audio-level';
import { FfmpegGrab, NEW_FFMPEG_AUDIO, reduceFfmpegAudio } from './ffmpeg-audio-reducer';
import { parseVolumedetect } from './volumedetect-parser';

const T: AudioThresholds = { silentMeanDb: -60 };
const NOW = Date.parse('2026-01-01T00:00:00Z');
const reading = (meanDb: number): FfmpegGrab => ({ kind: 'sample', reading: { meanDb } });
const QUIET = reading(-80);
const NONE: FfmpegGrab = { kind: 'none' };

function feed(grabs: FfmpegGrab[], thresholds = T): AudioDto[] {
  let run = NEW_FFMPEG_AUDIO;
  return grabs.map((grab) => {
    const step = reduceFfmpegAudio(run, grab, thresholds, NOW);
    run = step.run;
    return step.audio;
  });
}

describe('reduceFfmpegAudio', () => {
  it.each([
    ['a normal sample is ok', [reading(-30)], [AudioState.OK]],
    ['the first quiet sample is ok when there was none', [QUIET], [AudioState.OK]],
    ['two quiet samples in a row are silent', [QUIET, QUIET], [AudioState.OK, AudioState.SILENT]],
    [
      'a normal sample between two quiet ones restarts the count',
      [QUIET, reading(-30), QUIET],
      [AudioState.OK, AudioState.OK, AudioState.OK],
    ],
    [
      'quiet samples stay silent',
      [QUIET, QUIET, QUIET],
      [AudioState.OK, AudioState.SILENT, AudioState.SILENT],
    ],
    [
      'a normal sample after silent is ok',
      [QUIET, QUIET, reading(-20)],
      [AudioState.OK, AudioState.SILENT, AudioState.OK],
    ],
    ['a sample after unknown is ok', [NONE, reading(-20)], [AudioState.UNKNOWN, AudioState.OK]],
    [
      'no audio is unknown and a later sample recovers',
      [NONE, QUIET],
      [AudioState.UNKNOWN, AudioState.OK],
    ],
  ])('%s', (_name, grabs, states) => {
    expect(feed(grabs as FfmpegGrab[]).map((audio) => audio.state)).toEqual(states);
  });

  it('always shows the latest values, null only for unknown', () => {
    const [first, second, none] = feed([QUIET, reading(-55), NONE]);

    expect(first).toMatchObject({ mean_db: -80 });
    expect(second).toMatchObject({ state: AudioState.OK, mean_db: -55 });
    expect(none).toMatchObject({ mean_db: null });
  });

  it('reads the thresholds it is given', () => {
    const audio = feed([reading(-80), reading(-80)], { silentMeanDb: -90 })[1];

    expect(audio.state).toBe(AudioState.OK);
  });
});

describe('parseVolumedetect', () => {
  const lines = (mean: string, max: string): string =>
    [
      '[Parsed_volumedetect_0 @ 000001] n_samples: 0',
      `[Parsed_volumedetect_0 @ 000002] n_samples: 133679`,
      `[Parsed_volumedetect_0 @ 000002] mean_volume: ${mean} dB`,
      `[Parsed_volumedetect_0 @ 000002] max_volume: ${max} dB`,
      '[Parsed_volumedetect_0 @ 000002] histogram_38db: 10',
    ].join('\n');

  it.each<[string, string, AudioReading | null]>([
    ['tone', lines('-41.5', '-38.4'), { meanDb: -41.5 }],
    ['silence (-91 is the floor)', lines('-91.0', '-91.0'), { meanDb: -120 }],
    ['below the floor', lines('-95.2', '-91.0'), { meanDb: -120 }],
    ['no mean line', '[Parsed_volumedetect_0 @ 000002] max_volume: -3.0 dB', null],
    ['no audio track', '[Parsed_volumedetect_0 @ 000001] n_samples: 0\n', null],
    ['empty stderr', '', null],
  ])('%s', (_name, stderr, expected) => {
    expect(parseVolumedetect(stderr)).toEqual(expected);
  });
});
