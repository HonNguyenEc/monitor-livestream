import type { AudioDto } from '../../shops/dtos/audio.dto';
import { AudioState } from '../../../common/enums/audio-state.enum';
import { AudioThresholds } from './audio-level';
import {
  EMPTY_MPV_AUDIO,
  MpvAudioWindow,
  MpvPoll,
  pollOf,
  reduceMpvAudio,
} from './mpv-audio-reducer';

const T: AudioThresholds = { silentMeanDb: -60, clippingPeakDb: -1 };
const NOW = Date.parse('2026-01-01T00:00:00Z');
const sample = (rmsDb: number, peakDb: number): MpvPoll => ({ kind: 'sample', rmsDb, peakDb });
const UNAVAILABLE: MpvPoll = { kind: 'unavailable' };

/** Feeds the polls 2 s apart and returns the last step. */
function feed(
  polls: MpvPoll[],
  thresholds = T,
  start: MpvAudioWindow = EMPTY_MPV_AUDIO,
): { window: MpvAudioWindow; audio: AudioDto | null } {
  let window = start;
  let audio: AudioDto | null = null;
  polls.forEach((poll, i) => {
    const step = reduceMpvAudio(window, poll, thresholds, NOW + i * 2_000);
    window = step.window;
    audio = step.audio ?? audio;
  });
  return { window, audio };
}

describe('reduceMpvAudio', () => {
  it.each([
    ['one quiet poll is ok while the window fills', [sample(-90, -80)], AudioState.OK, -90, -80],
    ['four quiet polls are still ok', Array(4).fill(sample(-90, -80)), AudioState.OK, -90, -80],
    ['a full quiet window is silent', Array(5).fill(sample(-90, -80)), AudioState.SILENT, -90, -80],
    [
      'digital silence is -120 and silent',
      Array(5).fill(sample(-120, -120)),
      AudioState.SILENT,
      -120,
      -120,
    ],
    [
      'a full window at the threshold is ok',
      Array(5).fill(sample(-60, -50)),
      AudioState.OK,
      -60,
      -50,
    ],
    ['one loud poll is not clipping', [sample(-30, -0.5)], AudioState.OK, -30, -0.5],
    [
      'two of five polls at the threshold are clipping',
      [sample(-30, -0.5), sample(-30, -20), sample(-30, -20), sample(-30, -1)],
      AudioState.CLIPPING,
      -30,
      -0.5,
    ],
    [
      'loud, quiet, loud inside the window is clipping',
      [sample(-30, -0.5), sample(-30, -20), sample(-30, -0.5)],
      AudioState.CLIPPING,
      -30,
      -0.5,
    ],
    [
      'a loud poll that left the window is not counted',
      [sample(-30, -0.5), ...Array(4).fill(sample(-30, -20)), sample(-30, -0.5)],
      AudioState.OK,
      -30,
      -0.5,
    ],
    [
      'clipping wins over a silent window',
      [...Array(3).fill(sample(-120, -120)), sample(-120, -0.5), sample(-120, -0.5)],
      AudioState.CLIPPING,
      -120,
      -0.5,
    ],
    [
      'a peak exactly at the threshold counts as loud',
      [sample(-20, -1), sample(-20, -1)],
      AudioState.CLIPPING,
      -20,
      -1,
    ],
  ])('%s', (_name, polls, state, mean, peak) => {
    expect(feed(polls as MpvPoll[]).audio).toMatchObject({
      state,
      mean_db: mean,
      peak_db: peak,
    });
  });

  it('keeps only the last 5 polls and averages power, not dB', () => {
    const { audio } = feed([sample(-10, -5), ...Array(5).fill(sample(-120, -100))]);

    expect(audio).toMatchObject({ state: AudioState.SILENT, mean_db: -120, peak_db: -100 });
    expect(feed([sample(-40, -30), sample(-120, -100)]).audio?.mean_db).toBe(-43);
  });

  it('applies a changed threshold to the next poll', () => {
    const first = feed(Array(5).fill(sample(-70, -50)));
    expect(first.audio?.state).toBe(AudioState.SILENT);

    const next = feed([sample(-70, -50)], { ...T, silentMeanDb: -80 }, first.window);

    expect(next.audio?.state).toBe(AudioState.OK);
  });

  describe('property unavailable', () => {
    it('says nothing for 8 s and is unknown with null values at 10 s', () => {
      expect(feed(Array(5).fill(UNAVAILABLE)).audio).toBeNull();

      const six = feed(Array(6).fill(UNAVAILABLE)).audio;

      expect(six).toMatchObject({ state: AudioState.UNKNOWN, mean_db: null, peak_db: null });
    });

    it('a sample ends the stretch and the window starts afresh after unknown', () => {
      const unknown = feed(Array(6).fill(UNAVAILABLE));
      const recovered = feed([sample(-90, -80)], T, unknown.window);

      expect(recovered.audio).toMatchObject({ state: AudioState.OK, mean_db: -90 });
      expect(recovered.window.unavailableSinceMs).toBeNull();
      expect(recovered.window.samples).toHaveLength(1);
    });
  });
});

describe('pollOf', () => {
  it('reads the astats strings, -inf as -120', () => {
    expect(
      pollOf({
        'lavfi.astats.Overall.RMS_level': '-inf',
        'lavfi.astats.Overall.Peak_level': '-38.500000',
      }),
    ).toEqual({ kind: 'sample', rmsDb: -120, peakDb: -38.5 });
  });

  it('is unavailable for null and no poll for a map without levels', () => {
    expect(pollOf(null)).toEqual({ kind: 'unavailable' });
    expect(pollOf({})).toBeUndefined();
    expect(
      pollOf({ 'lavfi.astats.Overall.RMS_level': ' ', 'lavfi.astats.Overall.Peak_level': '' }),
    ).toBeUndefined();
    expect(
      pollOf({ 'lavfi.astats.Overall.RMS_level': 'x', 'lavfi.astats.Overall.Peak_level': '-3' }),
    ).toBeUndefined();
  });
});
