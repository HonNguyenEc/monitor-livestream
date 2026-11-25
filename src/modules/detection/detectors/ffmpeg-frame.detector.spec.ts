import { LayoutSettingsStore } from '../../settings';
import type { AudioReading } from '../utils/audio-level';
import { PLAYING_CHECK_MS } from '../constants/detection.constants';
import { FfmpegFrameGrabber, GrabOutcome } from './ffmpeg-frame-grabber';
import { FfmpegFrameDetector } from './ffmpeg-frame.detector';
import { DetectorEnd, DetectorReport, DetectorRun } from './frame-detector.interface';

describe('FfmpegFrameDetector', () => {
  const grab = jest.fn<
    Promise<GrabOutcome>,
    [string, string, AbortSignal, ((reading: AudioReading | null) => void)?]
  >();
  const settings = {
    get: () => Promise.resolve({ audio_silent_mean_db: -60, audio_clipping_peak_db: -1 }),
  };
  const available = jest.fn<Promise<boolean>, []>();
  const detector = new FfmpegFrameDetector(
    { grab, available } as unknown as FfmpegFrameGrabber,
    settings as unknown as LayoutSettingsStore,
  );
  const report: jest.Mocked<DetectorReport> = {
    checking: jest.fn(),
    frame: jest.fn(),
    audio: jest.fn(),
  };
  const run = (signal: AbortSignal = new AbortController().signal): Promise<DetectorEnd> =>
    detector.run({
      url: 'https://cdn.example/live.flv',
      framePath: 'C:/frames/latest.jpg',
      signal,
      report,
    } as unknown as DetectorRun);

  beforeEach(() => {
    jest.useFakeTimers();
    grab.mockReset();
    report.checking.mockClear();
    report.frame.mockClear();
    report.audio.mockClear();
  });
  afterEach(() => jest.useRealTimers());

  it('is no_signal when the first grab brings no frame', async () => {
    grab.mockResolvedValue(GrabOutcome.NO_FRAME);

    expect(await run()).toBe(DetectorEnd.NO_SIGNAL);
    expect(report.checking).toHaveBeenCalledTimes(1);
    expect(report.frame).not.toHaveBeenCalled();
  });

  it('reports a frame, grabs again every 30 s, and ends as lost frames once one is missing', async () => {
    grab
      .mockResolvedValueOnce(GrabOutcome.FRAME)
      .mockResolvedValueOnce(GrabOutcome.FRAME)
      .mockResolvedValue(GrabOutcome.NO_FRAME);

    const ended = run();
    await jest.advanceTimersByTimeAsync(PLAYING_CHECK_MS - 1);
    expect(grab).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(grab).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(PLAYING_CHECK_MS);

    expect(await ended).toBe(DetectorEnd.LOST_FRAMES);
    expect(report.frame).toHaveBeenCalledTimes(2);
    expect(grab.mock.calls[0].slice(0, 2)).toEqual([
      'https://cdn.example/live.flv',
      'C:/frames/latest.jpg',
    ]);
  });

  it('is available when the grabber finds FFmpeg', async () => {
    available.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    expect(await detector.available()).toBe(true);
    expect(await detector.available()).toBe(false);
  });

  it('a missing FFmpeg ends the run as tool_missing', async () => {
    grab.mockResolvedValue(GrabOutcome.TOOL_MISSING);

    expect(await run()).toBe(DetectorEnd.TOOL_MISSING);
  });

  it('ends as stopped when the job is stopped during the wait, with no timer left', async () => {
    const own = new AbortController();
    grab.mockResolvedValue(GrabOutcome.FRAME);
    const ended = run(own.signal);
    await jest.advanceTimersByTimeAsync(10);

    own.abort();

    expect(await ended).toBe(DetectorEnd.STOPPED);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('reports the level of each grab after its frame; silent needs two quiet samples in a row', async () => {
    const readings: (AudioReading | null)[] = [
      { meanDb: -80, peakDb: -70 },
      { meanDb: -80, peakDb: -70 },
      null,
    ];
    grab.mockImplementation(async (_url, _path, _signal, onAudio) => {
      onAudio?.(readings.shift() ?? null);
      return GrabOutcome.FRAME;
    });
    const own = new AbortController();
    const ended = run(own.signal);

    await jest.advanceTimersByTimeAsync(0);
    await jest.advanceTimersByTimeAsync(PLAYING_CHECK_MS);
    await jest.advanceTimersByTimeAsync(PLAYING_CHECK_MS);

    expect(report.audio.mock.calls.map(([audio]) => [audio.state, audio.mean_db])).toEqual([
      ['ok', -80],
      ['silent', -80],
      ['unknown', null],
    ]);
    expect(report.frame.mock.invocationCallOrder[0]).toBeLessThan(
      report.audio.mock.invocationCallOrder[0],
    );
    own.abort();
    await ended;
  });
});
