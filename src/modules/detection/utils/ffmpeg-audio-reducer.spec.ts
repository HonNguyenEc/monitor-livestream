import type { AudioDto } from '../../shops/dtos/audio.dto';
import { AudioState } from '../../../common/enums/audio-state.enum';
import { AudioReading, AudioThresholds } from './audio-level';
import { FfmpegGrab, NEW_FFMPEG_AUDIO, reduceFfmpegAudio } from './ffmpeg-audio-reducer';
import { parseVolumedetect } from './volumedetect-parser';

const T: AudioThresholds = { silentMeanDb: -60, clippingPeakDb: -1 };
const NOW = Date.parse('2026-01-01T00:00:00Z');
const reading = (meanDb: number, peakDb: number): FfmpegGrab => ({
  kind: 'sample',
  reading: { meanDb, peakDb },
});
const QUIET = reading(-80, -70);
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
    ['a normal sample is ok', [reading(-30, -12)], [AudioState.OK]],
    ['the first quiet sample is ok when there was none', [QUIET], [AudioState.OK]],
    ['two quiet samples in a row are silent', [QUIET, QUIET], [AudioState.OK, AudioState.SILENT]],
    [
      'a loud sample between two quiet ones restarts the count',
      [QUIET, reading(-30, -12), QUIET],
      [AudioState.OK, AudioState.OK, AudioState.OK],
    ],
    [
      'quiet samples stay silent',
      [QUIET, QUIET, QUIET],
      [AudioState.OK, AudioState.SILENT, AudioState.SILENT],
    ],
    ['a single loud sample keeps ok when there was no state', [reading(-20, -0.4)], [AudioState.OK]],
    [
      'two loud samples in a row are clipping',
      [reading(-20, -0.4), reading(-20, -0.4)],
      [AudioState.OK, AudioState.CLIPPING],
    ],
    [
      'a quiet sample between loud ones restarts the count',
      [reading(-20, -0.4), reading(-20, -12), reading(-20, -0.4)],
      [AudioState.OK, AudioState.OK, AudioState.OK],
    ],
    [
      'a first loud sample keeps silent',
      [QUIET, QUIET, reading(-20, -0.4)],
      [AudioState.OK, AudioState.SILENT, AudioState.SILENT],
    ],
    [
      'a first loud sample after unknown is ok',
      [NONE, reading(-20, -0.4)],
      [AudioState.UNKNOWN, AudioState.OK],
    ],
    [
      'clipping wins over a quiet mean',
      [reading(-80, -0.4), reading(-80, -0.4)],
      [AudioState.OK, AudioState.CLIPPING],
    ],
    [
      'the first quiet sample after clipping is ok, the second silent',
      [reading(-20, -0.4), reading(-20, -0.4), QUIET, QUIET],
      [AudioState.OK, AudioState.CLIPPING, AudioState.OK, AudioState.SILENT],
    ],
    [
      'no audio is unknown and a later sample recovers',
      [NONE, QUIET],
      [AudioState.UNKNOWN, AudioState.OK],
    ],
  ])('%s', (_name, grabs, states) => {
    expect(feed(grabs as FfmpegGrab[]).map((audio) => audio.state)).toEqual(states);
  });

  it('always shows the latest values, null only for unknown', () => {
    const [first, second, none] = feed([QUIET, reading(-55, -40), NONE]);

    expect(first).toMatchObject({ mean_db: -80, peak_db: -70 });
    expect(second).toMatchObject({ state: AudioState.OK, mean_db: -55, peak_db: -40 });
    expect(none).toMatchObject({ mean_db: null, peak_db: null });
  });

  it('reads the thresholds it is given', () => {
    const audio = feed([reading(-80, -70), reading(-80, -70)], {
      silentMeanDb: -90,
      clippingPeakDb: -75,
    })[1];

    expect(audio.state).toBe(AudioState.CLIPPING);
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
    ['tone', lines('-41.5', '-38.4'), { meanDb: -41.5, peakDb: -38.4 }],
    ['silence (-91 is the floor)', lines('-91.0', '-91.0'), { meanDb: -120, peakDb: -120 }],
    ['clipped', lines('-3.5', '-0.4'), { meanDb: -3.5, peakDb: -0.4 }],
    ['below the floor', lines('-95.2', '-91.0'), { meanDb: -120, peakDb: -120 }],
    ['no audio track', '[Parsed_volumedetect_0 @ 000001] n_samples: 0\n', null],
    ['empty stderr', '', null],
  ])('%s', (_name, stderr, expected) => {
    expect(parseVolumedetect(stderr)).toEqual(expected);
  });
});
