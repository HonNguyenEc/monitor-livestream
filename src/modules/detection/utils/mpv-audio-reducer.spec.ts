import type { AudioDto } from '../../shops/dtos/audio.dto';
import { AudioState } from '../../../common/enums/audio-state.enum';
import { AudioThresholds } from './audio-level';
import {
  EMPTY_MPV_AUDIO,
  MpvAudioWindow,
  meterPeakOf,
  MpvPoll,
  pollOf,
  reduceMpvAudio,
} from './mpv-audio-reducer';

const T: AudioThresholds = { silentMeanDb: -60 };
const NOW = Date.parse('2026-01-01T00:00:00Z');
const sample = (rmsDb: number): MpvPoll => ({ kind: 'sample', rmsDb });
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
    ['one quiet poll is ok while the window fills', [sample(-90)], AudioState.OK, -90],
    ['four quiet polls are still ok', Array(4).fill(sample(-90)), AudioState.OK, -90],
    ['a full quiet window is silent', Array(5).fill(sample(-90)), AudioState.SILENT, -90],
    ['digital silence is -120 and silent', Array(5).fill(sample(-120)), AudioState.SILENT, -120],
    ['a full window at the threshold is ok', Array(5).fill(sample(-60)), AudioState.OK, -60],
  ])('%s', (_name, polls, state, mean) => {
    expect(feed(polls as MpvPoll[]).audio).toMatchObject({ state, mean_db: mean });
  });

  it('reports the mean of the window so far on every poll', () => {
    const means: (number | null | undefined)[] = [];
    let window = EMPTY_MPV_AUDIO;
    [-40, -120, -40].forEach((rms, i) => {
      const step = reduceMpvAudio(window, sample(rms), T, NOW + i * 2_000);
      window = step.window;
      means.push(step.audio?.mean_db);
    });

    expect(means).toEqual([-40, -43, -41.8]);
  });

  it('keeps only the last 5 polls and averages power, not dB', () => {
    const { audio } = feed([sample(-10), ...Array(5).fill(sample(-120))]);

    expect(audio).toMatchObject({ state: AudioState.SILENT, mean_db: -120 });
    expect(feed([sample(-40), sample(-120)]).audio?.mean_db).toBe(-43);
  });

  it('applies a changed threshold to the next poll', () => {
    const first = feed(Array(5).fill(sample(-70)));
    expect(first.audio?.state).toBe(AudioState.SILENT);

    const next = feed([sample(-70)], { ...T, silentMeanDb: -80 }, first.window);

    expect(next.audio?.state).toBe(AudioState.OK);
  });

  describe('property unavailable', () => {
    it('says nothing for 8 s and is unknown with null values at 10 s', () => {
      expect(feed(Array(5).fill(UNAVAILABLE)).audio).toBeNull();

      const six = feed(Array(6).fill(UNAVAILABLE)).audio;

      expect(six).toMatchObject({ state: AudioState.UNKNOWN, mean_db: null });
    });

    it('a sample ends the stretch and the window starts afresh after unknown', () => {
      const unknown = feed(Array(6).fill(UNAVAILABLE));
      const recovered = feed([sample(-90)], T, unknown.window);

      expect(recovered.audio).toMatchObject({ state: AudioState.OK, mean_db: -90 });
      expect(recovered.window.unavailableSinceMs).toBeNull();
      expect(recovered.window.samples).toHaveLength(1);
    });
  });
});

describe('pollOf', () => {
  it('reads the astats strings, -inf as -120', () => {
    expect(pollOf({ 'lavfi.astats.Overall.RMS_level': '-inf' })).toEqual({
      kind: 'sample',
      rmsDb: -120,
    });
  });

  it('is unavailable for null and no poll for a map without levels', () => {
    expect(pollOf(null)).toEqual({ kind: 'unavailable' });
    expect(pollOf({})).toBeUndefined();
    expect(pollOf({ 'lavfi.astats.Overall.RMS_level': ' ' })).toBeUndefined();
    expect(pollOf({ 'lavfi.astats.Overall.RMS_level': 'x' })).toBeUndefined();
  });
});

describe('meterPeakOf', () => {
  it('reads the peak, -inf as -120, and null without one', () => {
    expect(meterPeakOf({ 'lavfi.astats.Overall.Peak_level': '-12.5' })).toBe(-12.5);
    expect(meterPeakOf({ 'lavfi.astats.Overall.Peak_level': '-inf' })).toBe(-120);
    expect(meterPeakOf({ 'lavfi.astats.Overall.RMS_level': '-20' })).toBeNull();
    expect(meterPeakOf(null)).toBeNull();
  });
});
