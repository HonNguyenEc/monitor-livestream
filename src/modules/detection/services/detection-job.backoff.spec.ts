import { JobState } from '../../../common/enums/job-state.enum';
import { ResolveFailureCode } from '../../resolvers/enums/resolve-failure-code.enum';
import { failed, resolved } from '../../resolvers/models/resolve-result.model';
import { Channel } from '../../shops';
import { DetectorEnd } from '../detectors/frame-detector.interface';
import { advance, NOT_LIVE, rig, Rig, SECOND, shopee, STREAM, tiktok } from './detection-job.rig';

const BRAND = 'brand-1';
const ERROR = failed(ResolveFailureCode.BACKEND_ERROR, 'x');

describe('DetectionJob offline back-off', () => {
  let current: Rig;

  beforeEach(() => jest.useFakeTimers());
  afterEach(async () => {
    current?.job.stop();
    await current?.job.finished;
    jest.useRealTimers();
  });

  function begin(channel: Channel = tiktok): Rig {
    current = rig(channel);
    return current;
  }

  /** Seconds at which the resolver was called, watching the clock one second at a time. */
  async function callTimes(until: number): Promise<number[]> {
    const times: number[] = [];
    for (let second = 0; second <= until; second += 1) {
      await advance(second === 0 ? 0 : SECOND);
      while (times.length < current.resolve.mock.calls.length) times.push(second);
    }
    return times;
  }

  it('asks a TikTok channel 20 s apart three times, then 60 s, 120 s and 300 s apart', async () => {
    const { job, resolve } = begin();
    resolve.mockResolvedValue(NOT_LIVE);

    job.start();

    expect(await callTimes(860)).toEqual([0, 20, 40, 60, 120, 240, 540, 840]);
  });

  it('asks a Shopee channel 60 s, 120 s, then 300 s apart', async () => {
    const { job, resolve } = begin(shopee);
    resolve.mockResolvedValue(NOT_LIVE);

    job.start();

    expect(await callTimes(800)).toEqual([0, 60, 180, 480, 780]);
  });

  it('goes back to the base delay once the channel is seen live', async () => {
    const { job, resolve, detect } = begin();
    resolve
      .mockResolvedValueOnce(NOT_LIVE)
      .mockResolvedValueOnce(NOT_LIVE)
      .mockResolvedValueOnce(NOT_LIVE)
      .mockResolvedValueOnce(NOT_LIVE)
      .mockResolvedValueOnce(resolved([STREAM], 'ok'))
      .mockResolvedValue(NOT_LIVE);
    detect.mockImplementation(async ({ report }) => {
      report.frame();
      return DetectorEnd.LOST_FRAMES;
    });

    job.start();

    expect(await callTimes(150)).toEqual([0, 20, 40, 60, 120, 123, 143]);
  });

  it('keeps the base delay while the brand has a schedule on air', async () => {
    const { job, resolve, onAirBrands } = begin({ ...tiktok, scheduleBrandId: BRAND });
    onAirBrands.add(BRAND);
    resolve.mockResolvedValue(NOT_LIVE);

    job.start();

    expect(await callTimes(100)).toEqual([0, 20, 40, 60, 80, 100]);
  });

  it('wakes from a long wait when the brand goes on air, and restarts the count', async () => {
    const { job, resolve, onAirBrands } = begin({ ...shopee, scheduleBrandId: BRAND });
    resolve.mockResolvedValue(NOT_LIVE);
    job.start();
    await advance(60 * SECOND);
    expect(resolve).toHaveBeenCalledTimes(2);

    await advance(40 * SECOND);
    onAirBrands.add(BRAND);
    await advance(19 * SECOND);
    expect(resolve).toHaveBeenCalledTimes(2);
    await advance(1 * SECOND);
    expect(resolve).toHaveBeenCalledTimes(3);
    await advance(60 * SECOND);
    expect(resolve).toHaveBeenCalledTimes(4);
  });

  it('ends a long wait when the job is stopped', async () => {
    const { job, resolve } = begin(shopee);
    resolve.mockResolvedValue(NOT_LIVE);
    job.start();
    await advance(60 * SECOND);

    job.stop();
    await job.finished;
    await advance(10 * 60 * SECOND);

    expect(resolve).toHaveBeenCalledTimes(2);
  });

  it('is waiting with the time of the next check, cleared when the next attempt starts', async () => {
    const { job, store, resolve, detect } = begin();
    resolve.mockResolvedValueOnce(NOT_LIVE).mockResolvedValue(resolved([STREAM], 'ok'));
    detect.mockImplementation(({ signal }) => {
      return new Promise((done) =>
        signal.addEventListener('abort', () => done(DetectorEnd.STOPPED)),
      );
    });

    job.start();
    await advance(0);

    expect(store.get(tiktok.key)).toMatchObject({
      jobState: JobState.WAITING,
      nextCheckAt: new Date(Date.now() + 20 * SECOND).toISOString(),
      attempts: 1,
    });
    await advance(20 * SECOND);
    expect(store.get(tiktok.key)).toMatchObject({ nextCheckAt: null, attempts: 2 });
  });

  it('clears the time of the next check when the job ends', async () => {
    const { job, store, resolve, available } = begin();
    resolve.mockResolvedValue(NOT_LIVE);
    available.mockResolvedValueOnce(true).mockResolvedValue(false);

    job.start();
    await advance(20 * SECOND);

    expect(store.get(tiktok.key)).toMatchObject({ jobState: JobState.ERROR, nextCheckAt: null });
  });

  it('does not slice an internal-error wait as an offline wait', async () => {
    const brandChannel = { ...tiktok, scheduleBrandId: BRAND };
    const { job, resolve, channel, onAirBrands } = begin(brandChannel);
    resolve.mockResolvedValue(NOT_LIVE);
    channel
      .mockResolvedValueOnce(brandChannel)
      .mockRejectedValueOnce(new Error('x'))
      .mockRejectedValueOnce(new Error('x'))
      .mockResolvedValue(brandChannel);

    job.start();
    await advance(25 * SECOND);
    expect(channel).toHaveBeenCalledTimes(3);
    onAirBrands.add(BRAND);
    await advance(21 * SECOND);
    expect(channel).toHaveBeenCalledTimes(3);
    await advance(9 * SECOND);
    expect(channel).toHaveBeenCalledTimes(4);
  });

  it('does not count other failed resolves as offline misses', async () => {
    const { job, resolve } = begin(shopee);
    resolve
      .mockResolvedValueOnce(NOT_LIVE)
      .mockResolvedValueOnce(ERROR)
      .mockResolvedValueOnce(ERROR)
      .mockResolvedValue(NOT_LIVE);

    job.start();

    expect(await callTimes(220)).toEqual([0, 60, 75, 90, 210]);
  });
});
