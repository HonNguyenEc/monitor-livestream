import { JobState } from '../../../common/enums/job-state.enum';
import { LiveStatus } from '../../../common/enums/live-status.enum';
import { ReasonCode } from '../../../common/enums/reason-code.enum';
import { ResolveFailureCode } from '../../resolvers/enums/resolve-failure-code.enum';
import {
  failed,
  liveWithoutStream,
  resolved,
  ResolveSuccess,
} from '../../resolvers/models/resolve-result.model';
import { Channel } from '../../shops';
import { DetectorEnd } from '../detectors/frame-detector.interface';
import { STREAMLESS_RECHECK_MS } from '../constants/detection.constants';
import { advance, NOT_LIVE, rig, Rig, SECOND, shopee } from './detection-job.rig';

const SESSION = '123456';
const TITLE = 'POSY LIVE_23.11_AI';
const MISSING = failed(ResolveFailureCode.MISSING_COOKIE, 'x');
const REFUSED = failed(ResolveFailureCode.SELLER_CENTER_AUTH_FAILED, 'x');
const streamless = (noStream = MISSING): ResolveSuccess =>
  liveWithoutStream('d', TITLE, SESSION, noStream);
const manual: Channel = { ...shopee, shopId: 55 };

describe('DetectionJob live without a stream', () => {
  let current: Rig;

  beforeEach(() => jest.useFakeTimers());
  afterEach(async () => {
    current?.job.stop();
    await current?.job.finished;
    jest.useRealTimers();
  });

  function begin(): Rig {
    current = rig(manual);
    return current;
  }

  it('shows live with the title and the cookie reason, and starts no detector', async () => {
    const { job, store, resolve, detect } = begin();
    resolve.mockResolvedValue(streamless());

    job.start();
    await advance(0);

    expect(detect).not.toHaveBeenCalled();
    expect(job.streamUrl).toBeNull();
    expect(store.get(manual.key)).toMatchObject({
      jobState: JobState.WAITING,
      status: LiveStatus.LIVE,
      reasonCode: ReasonCode.COOKIE_MISSING,
      title: TITLE,
      audio: null,
      nextCheckAt: expect.any(String),
    });
  });

  it('reports cookie_invalid when the cookie was refused', async () => {
    const { job, store, resolve } = begin();
    resolve.mockResolvedValue(streamless(REFUSED));

    job.start();
    await advance(0);

    expect(store.get(manual.key)).toMatchObject({
      status: LiveStatus.LIVE,
      reasonCode: ReasonCode.COOKIE_INVALID,
    });
  });

  it('looks again at the constant cadence and tracks the cart by shop id', async () => {
    const { job, resolve, cart } = begin();
    resolve.mockResolvedValue(streamless());

    job.start();
    await advance(0);
    expect(cart.track).toHaveBeenCalledWith(manual.key, { shopId: 55, sessionId: SESSION });
    expect(resolve).toHaveBeenCalledTimes(1);

    await advance(STREAMLESS_RECHECK_MS - SECOND);
    expect(resolve).toHaveBeenCalledTimes(1);
    await advance(SECOND);
    expect(resolve).toHaveBeenCalledTimes(2);
    await advance(STREAMLESS_RECHECK_MS);
    expect(resolve).toHaveBeenCalledTimes(3);
  });

  it('goes offline with the normal back-off and drops the cart once the live ends', async () => {
    const { job, store, resolve, cart } = begin();
    resolve.mockResolvedValueOnce(streamless()).mockResolvedValue(NOT_LIVE);

    job.start();
    await advance(STREAMLESS_RECHECK_MS);
    expect(store.get(manual.key).status).toBe(LiveStatus.LIVE);
    await advance(0);
    await advance(STREAMLESS_RECHECK_MS);

    expect(store.get(manual.key)).toMatchObject({
      status: LiveStatus.OFFLINE,
      reasonCode: ReasonCode.NOT_LIVE,
      title: null,
    });
    expect(cart.drop).toHaveBeenCalledWith(manual.key);
  });

  it('plays the stream once a cookie resolves it, and clears the cookie reason', async () => {
    const { job, store, resolve, detect } = begin();
    resolve
      .mockResolvedValueOnce(streamless())
      .mockResolvedValue(resolved(['https://cdn.example/live.flv'], 'ok', TITLE, SESSION));
    detect.mockImplementation(async ({ report, signal }) => {
      report.frame();
      await new Promise((done) => signal.addEventListener('abort', done));
      return DetectorEnd.STOPPED;
    });

    job.start();
    await advance(STREAMLESS_RECHECK_MS);

    expect(store.get(manual.key)).toMatchObject({
      jobState: JobState.PLAYING,
      status: LiveStatus.LIVE,
      reasonCode: null,
    });
  });
});
