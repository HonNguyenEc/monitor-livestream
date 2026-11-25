import { AudioState } from '../../../common/enums/audio-state.enum';
import { ErrorCode } from '../../../common/constants/error-codes.constants';
import { JobState } from '../../../common/enums/job-state.enum';
import { LiveStatus } from '../../../common/enums/live-status.enum';
import { Platform } from '../../../common/enums/platform.enum';
import { ReasonCode } from '../../../common/enums/reason-code.enum';
import { DomainException } from '../../../common/exceptions/domain.exception';
import { ResolveFailureCode } from '../../resolvers/enums/resolve-failure-code.enum';
import { failed, resolved, ResolveResult } from '../../resolvers/models/resolve-result.model';
import { Channel } from '../../shops';
import { DetectorEnd } from '../detectors/frame-detector.interface';
import {
  advance,
  backend,
  FRAME_PATH,
  NOT_LIVE,
  rig,
  Rig,
  SECOND,
  shopee,
  STREAM,
  tiktok,
} from './detection-job.rig';

describe('DetectionJob', () => {
  let current: Rig;

  beforeEach(() => jest.useFakeTimers());
  afterEach(async () => {
    current?.job.stop();
    await current?.job.finished;
    jest.useRealTimers();
  });

  function begin(channel?: Channel): Rig {
    current = rig(channel);
    return current;
  }

  it('records an offline verdict from a failed resolve and waits the platform delay', async () => {
    const { job, store, resolve } = begin();
    resolve.mockResolvedValue(NOT_LIVE);

    job.start();
    await advance(0);

    expect(store.get(tiktok.key)).toMatchObject({
      jobState: JobState.WAITING,
      status: LiveStatus.OFFLINE,
      reasonCode: ReasonCode.NOT_LIVE,
      attempts: 1,
    });
    await advance(19 * SECOND);
    expect(resolve).toHaveBeenCalledTimes(1);
    await advance(1 * SECOND);
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(store.get(tiktok.key).attempts).toBe(2);
  });

  it('waits the shorter delay of another failed resolve, and longer for Shopee', async () => {
    const { job, resolve } = begin(shopee);
    resolve.mockResolvedValue(failed(ResolveFailureCode.BACKEND_ERROR, 'x'));

    job.start();
    await advance(14 * SECOND);
    expect(resolve).toHaveBeenCalledTimes(1);
    await advance(1 * SECOND);

    expect(resolve).toHaveBeenCalledTimes(2);
  });

  it('is live while the detector sees frames, with the frame and the title of the live recorded', async () => {
    const { job, store, resolve, detect } = begin();
    resolve.mockResolvedValue(resolved([STREAM], 'ok', 'POSY LIVE_23.11_AI'));
    detect.mockImplementation(async ({ report, signal }) => {
      report.checking();
      expect(store.get(tiktok.key)).toMatchObject({ jobState: JobState.CHECKING_IMAGE });
      report.frame();
      await new Promise((done) => signal.addEventListener('abort', done));
      return DetectorEnd.STOPPED;
    });

    job.start();
    await advance(0);

    expect(store.get(tiktok.key)).toMatchObject({
      jobState: JobState.PLAYING,
      status: LiveStatus.LIVE,
      reasonCode: null,
      framePath: FRAME_PATH,
      frameAtMs: expect.any(Number),
      liveSince: expect.any(String),
      title: 'POSY LIVE_23.11_AI',
    });
    expect(detect.mock.calls[0][0]).toMatchObject({ url: STREAM, framePath: FRAME_PATH });
  });

  describe('live cart', () => {
    const cartChannel: Channel = { ...backend, brandId: 'brand-1' };
    const liveDetector = (rigged: Rig): void => {
      rigged.detect.mockImplementation(async ({ report, signal }) => {
        report.frame();
        await new Promise((done) => signal.addEventListener('abort', done));
        return DetectorEnd.STOPPED;
      });
    };

    it('tracks the unmasked session id of a live backend channel and drops it when the job stops', async () => {
      const rigged = begin(cartChannel);
      rigged.resolve.mockResolvedValue(resolved([STREAM], 'ok', 'T', 'session-123'));
      liveDetector(rigged);

      rigged.job.start();
      await advance(0);

      expect(rigged.cart.track).toHaveBeenCalledWith(cartChannel.key, {
        brandId: 'brand-1',
        sessionId: 'session-123',
      });
      rigged.cart.drop.mockClear();
      rigged.job.stop();
      expect(rigged.cart.drop).toHaveBeenCalledWith(cartChannel.key);
    });

    it('never tracks a live without a resolved session id, nor a channel that is not a backend one', async () => {
      const noSession = begin(cartChannel);
      noSession.resolve.mockResolvedValue(resolved([STREAM], 'ok'));
      liveDetector(noSession);
      noSession.job.start();
      await advance(0);
      expect(noSession.cart.track).not.toHaveBeenCalled();
      noSession.job.stop();
      await noSession.job.finished;

      const manual = begin(shopee);
      manual.resolve.mockResolvedValue(resolved([STREAM], 'ok', 'T', 'session-123'));
      liveDetector(manual);
      manual.job.start();
      await advance(0);
      expect(manual.cart.track).not.toHaveBeenCalled();
    });

    it('tracks a live manual Shopee channel by shop id, but not one without or a TikTok one', async () => {
      const branded: Channel = { ...shopee, shopId: 55, scheduleBrandId: 'brand-9' };
      const withBrand = begin(branded);
      withBrand.resolve.mockResolvedValue(resolved([STREAM], 'ok', 'T', '123456'));
      liveDetector(withBrand);
      withBrand.job.start();
      await advance(0);
      expect(withBrand.cart.track).toHaveBeenCalledWith(branded.key, {
        shopId: 55,
        sessionId: '123456',
      });
      withBrand.job.stop();
      await withBrand.job.finished;

      const noShop = begin({ ...shopee, scheduleBrandId: 'brand-9' });
      noShop.resolve.mockResolvedValue(resolved([STREAM], 'ok', 'T', '123456'));
      liveDetector(noShop);
      noShop.job.start();
      await advance(0);
      expect(noShop.cart.track).not.toHaveBeenCalled();
      noShop.job.stop();
      await noShop.job.finished;

      const tiktokBranded = begin({ ...tiktok, shopId: 55 });
      tiktokBranded.resolve.mockResolvedValue(resolved([STREAM], 'ok', 'T', '123456'));
      liveDetector(tiktokBranded);
      tiktokBranded.job.start();
      await advance(0);
      expect(tiktokBranded.cart.track).not.toHaveBeenCalled();
    });

    it('does not track a write that lands after the login changed', async () => {
      const rigged = begin(cartChannel);
      rigged.resolve.mockResolvedValue(resolved([STREAM], 'ok', 'T', 'session-123'));
      rigged.detect.mockImplementation(async ({ report, signal }) => {
        rigged.epoch.value += 1;
        report.frame();
        await new Promise((done) => signal.addEventListener('abort', done));
        return DetectorEnd.STOPPED;
      });

      rigged.job.start();
      await advance(0);

      expect(rigged.cart.track).not.toHaveBeenCalled();
      expect(rigged.cart.drop).toHaveBeenCalledWith(cartChannel.key);
    });

    it('drops the cart once the channel is not live any more', async () => {
      const rigged = begin(cartChannel);
      rigged.resolve
        .mockResolvedValueOnce(resolved([STREAM], 'ok', 'T', 'session-123'))
        .mockResolvedValue(NOT_LIVE);
      rigged.detect.mockImplementation(async ({ report }) => {
        report.frame();
        return DetectorEnd.LOST_FRAMES;
      });

      rigged.job.start();
      await advance(300 * SECOND);

      expect(rigged.cart.track).toHaveBeenCalled();
      expect(rigged.cart.drop).toHaveBeenCalledWith(cartChannel.key);
      expect(rigged.store.get(cartChannel.key).status).not.toBe(LiveStatus.LIVE);
    });
  });

  it('clears the title of a live that ended once an attempt finds the channel not live', async () => {
    const { job, store, resolve, detect } = begin();
    resolve
      .mockResolvedValueOnce(resolved([STREAM], 'ok', 'POSY LIVE_23.11_AI'))
      .mockResolvedValue(NOT_LIVE);
    detect.mockImplementationOnce(async ({ report }) => {
      report.frame();
      return DetectorEnd.LOST_FRAMES;
    });

    job.start();
    await advance(0);
    expect(store.get(tiktok.key).title).toBe('POSY LIVE_23.11_AI');
    await advance(3 * SECOND);

    expect(store.get(tiktok.key).title).toBeNull();
  });

  it('keeps the title through an unknown miss and clears it on an offline one', async () => {
    const { job, store, resolve, detect } = begin();
    resolve
      .mockResolvedValueOnce(resolved([STREAM], 'ok', 'POSY LIVE_23.11_AI'))
      .mockResolvedValueOnce(failed(ResolveFailureCode.BACKEND_ERROR, 'x'))
      .mockResolvedValue(NOT_LIVE);
    detect.mockImplementationOnce(async ({ report }) => {
      report.frame();
      return DetectorEnd.LOST_FRAMES;
    });

    job.start();
    await advance(3 * SECOND);
    expect(store.get(tiktok.key)).toMatchObject({ title: 'POSY LIVE_23.11_AI' });
    await advance(4 * SECOND);
    expect(store.get(tiktok.key).title).toBe('POSY LIVE_23.11_AI');
    await advance(15 * SECOND);

    expect(store.get(tiktok.key).title).toBeNull();
  });

  it('lost frames record no verdict: the channel stays live and the job resolves again after 3 s', async () => {
    const { job, store, resolve, detect } = begin();
    resolve.mockResolvedValueOnce(resolved([STREAM], 'ok')).mockResolvedValue(NOT_LIVE);
    detect.mockImplementationOnce(async ({ report }) => {
      report.frame();
      return DetectorEnd.LOST_FRAMES;
    });

    job.start();
    await advance(0);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(store.get(tiktok.key)).toMatchObject({
      status: LiveStatus.LIVE,
      jobState: JobState.RETRYING,
    });
    await advance(3 * SECOND);

    expect(resolve).toHaveBeenCalledTimes(2);
    expect(store.get(tiktok.key)).toMatchObject({ status: LiveStatus.LIVE, attempts: 2 });
  });

  it('reports a live channel as not live only after its 2nd miss in a row', async () => {
    const { job, store, resolve, detect } = begin();
    resolve.mockResolvedValueOnce(resolved([STREAM], 'ok')).mockResolvedValue(NOT_LIVE);
    detect.mockImplementationOnce(async ({ report }) => {
      report.frame();
      return DetectorEnd.LOST_FRAMES;
    });

    job.start();
    await advance(0);
    expect(store.get(tiktok.key)).toMatchObject({ status: LiveStatus.LIVE, reasonCode: null });
    await advance(23 * SECOND);

    expect(store.get(tiktok.key)).toMatchObject({
      status: LiveStatus.OFFLINE,
      reasonCode: ReasonCode.NOT_LIVE,
      liveSince: null,
    });
  });

  it('opened but no frames is no_signal, retried after 3 s', async () => {
    const { job, store, resolve, detect } = begin();
    resolve.mockResolvedValue(resolved([STREAM], 'ok'));
    detect.mockResolvedValue(DetectorEnd.NO_SIGNAL);

    job.start();
    await advance(0);

    expect(store.get(tiktok.key)).toMatchObject({
      status: LiveStatus.NO_SIGNAL,
      reasonCode: ReasonCode.NO_FRAMES,
      jobState: JobState.RETRYING,
    });
    await advance(2 * SECOND);
    expect(resolve).toHaveBeenCalledTimes(1);
    await advance(1 * SECOND);
    expect(resolve).toHaveBeenCalledTimes(2);
  });

  it('a missing tool ends the job before any resolve, whatever the channel does', async () => {
    const { job, store, resolve, available } = begin();
    available.mockResolvedValue(false);

    job.start();
    await advance(0);
    await job.finished;

    expect(store.get(tiktok.key)).toMatchObject({
      jobState: JobState.ERROR,
      reasonCode: ReasonCode.TOOL_MISSING,
      attempts: 0,
    });
    expect(resolve).not.toHaveBeenCalled();
  });

  it('notices a tool that went missing between two attempts', async () => {
    const { job, store, resolve, available } = begin();
    resolve.mockResolvedValue(NOT_LIVE);

    job.start();
    await advance(0);
    available.mockResolvedValue(false);
    await advance(20 * SECOND);

    expect(store.get(tiktok.key)).toMatchObject({
      jobState: JobState.ERROR,
      reasonCode: ReasonCode.TOOL_MISSING,
    });
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it.each([
    [DetectorEnd.TOOL_MISSING, ReasonCode.TOOL_MISSING],
    [DetectorEnd.PLAYER_FAILED, ReasonCode.PLAYER_FAILED],
  ])('a detector that ends %s puts the job in error and stops it retrying', async (end, reason) => {
    const { job, store, resolve, detect } = begin();
    resolve.mockResolvedValue(resolved([STREAM], 'ok'));
    detect.mockResolvedValue(end);

    job.start();
    await advance(0);
    await job.finished;
    await advance(10 * 60 * SECOND);

    expect(store.get(tiktok.key)).toMatchObject({
      jobState: JobState.ERROR,
      status: LiveStatus.NOT_CHECKED,
      reasonCode: reason,
      checkedAt: null,
      liveSince: null,
    });
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it('a resolve cancelled by a stop records no verdict and writes nothing more', async () => {
    const { job, store, resolve } = begin();
    resolve.mockImplementation(
      ({ signal }) =>
        new Promise((done) =>
          signal?.addEventListener('abort', () =>
            done(failed(ResolveFailureCode.CANCELLED, 'cancelled')),
          ),
        ),
    );
    job.start();
    await advance(0);
    const before = { ...store.get(tiktok.key) };

    job.stop();
    await job.finished;

    expect(store.get(tiktok.key)).toEqual(before);
    expect(before.status).toBe(LiveStatus.CHECKING);
  });

  it('a stopped run never overwrites what a newer run of the key wrote', async () => {
    const { job, store, resolve } = begin();
    let finish: (result: ResolveResult) => void = () => undefined;
    resolve.mockImplementation(() => new Promise((done) => (finish = done)));
    job.start();
    await advance(0);

    job.stop();
    store.delete(tiktok.key);
    store.update(tiktok.key, { jobState: JobState.RETRYING, status: LiveStatus.CHECKING });
    finish(NOT_LIVE);
    await job.finished;

    expect(store.get(tiktok.key)).toMatchObject({ status: LiveStatus.CHECKING, attempts: 0 });
  });

  it('turns an unexpected exception into unknown / internal_error and backs off when it repeats', async () => {
    const { job, store, resolve } = begin();
    resolve.mockRejectedValue(new Error('boom'));

    job.start();
    await advance(0);
    expect(store.get(tiktok.key)).toMatchObject({
      status: LiveStatus.UNKNOWN,
      reasonCode: ReasonCode.INTERNAL_ERROR,
      jobState: JobState.RETRYING,
    });
    await advance(5 * SECOND);
    expect(resolve).toHaveBeenCalledTimes(2);
    await advance(29 * SECOND);
    expect(resolve).toHaveBeenCalledTimes(2);
    await advance(1 * SECOND);

    expect(resolve).toHaveBeenCalledTimes(3);
  });

  it('is unknown / cookie_store_unreadable when the cookie file cannot be read', async () => {
    const { job, store, toResolveRequest, resolve } = begin(shopee);
    toResolveRequest.mockRejectedValue(
      new DomainException(ErrorCode.COOKIES_FILE_UNREADABLE, 'unreadable'),
    );

    job.start();
    await advance(0);

    expect(store.get(shopee.key)).toMatchObject({
      status: LiveStatus.UNKNOWN,
      reasonCode: ReasonCode.COOKIE_STORE_UNREADABLE,
    });
    expect(resolve).not.toHaveBeenCalled();
  });

  it('a resolve that comes back cancelled without a stop records no verdict and is tried again after the normal wait', async () => {
    const { job, store, resolve } = begin(shopee);
    resolve.mockResolvedValue(failed(ResolveFailureCode.CANCELLED, 'cancelled'));

    job.start();
    await advance(0);

    expect(store.get(shopee.key)).toMatchObject({ status: LiveStatus.CHECKING, attempts: 1 });
    await advance(15 * SECOND);
    expect(resolve).toHaveBeenCalledTimes(2);
  });

  describe('a cookie failure', () => {
    const MISSING = failed(ResolveFailureCode.MISSING_COOKIE, 'none');

    it('retries once, then waits for the cookie to change instead of retrying every 15 s', async () => {
      const { job, store, resolve, toResolveRequest } = begin(shopee);
      resolve.mockResolvedValue(MISSING);

      job.start();
      await advance(15 * SECOND);
      expect(resolve).toHaveBeenCalledTimes(2);
      await advance(5 * 60 * SECOND);

      expect(resolve).toHaveBeenCalledTimes(2);
      expect(store.get(shopee.key)).toMatchObject({
        status: LiveStatus.UNKNOWN,
        reasonCode: ReasonCode.COOKIE_MISSING,
      });
      toResolveRequest.mockResolvedValue({
        key: shopee.key,
        platform: Platform.SHOPEE,
        cookie: 'SPC_SC_SESSION=new',
      });
      resolve.mockResolvedValue(NOT_LIVE);
      await advance(5 * SECOND);
      expect(resolve).toHaveBeenCalledTimes(3);
    });

    it('stays parked while the refused cookie is unchanged', async () => {
      const { job, resolve, toResolveRequest } = begin(shopee);
      const request = { key: shopee.key, platform: Platform.SHOPEE, cookie: 'SPC_SC_SESSION=old' };
      toResolveRequest.mockResolvedValue(request);
      resolve.mockResolvedValue(failed(ResolveFailureCode.SELLER_CENTER_AUTH_FAILED, 'refused'));

      job.start();
      await advance(15 * SECOND);
      await advance(60 * SECOND);
      expect(resolve).toHaveBeenCalledTimes(2);

      toResolveRequest.mockResolvedValue({ ...request, cookie: 'SPC_SC_SESSION=fresh' });
      await advance(5 * SECOND);

      expect(resolve).toHaveBeenCalledTimes(3);
    });

    it('parks on an unreadable cookie file and resumes once it reads again', async () => {
      const { job, store, resolve, toResolveRequest } = begin(shopee);
      const unreadable = new DomainException(ErrorCode.COOKIES_FILE_UNREADABLE, 'unreadable');
      toResolveRequest.mockRejectedValue(unreadable);

      job.start();
      await advance(15 * SECOND);
      await advance(5 * 60 * SECOND);

      expect(resolve).not.toHaveBeenCalled();
      expect(store.get(shopee.key)).toMatchObject({
        status: LiveStatus.UNKNOWN,
        reasonCode: ReasonCode.COOKIE_STORE_UNREADABLE,
      });
      toResolveRequest.mockResolvedValue({ key: shopee.key, platform: Platform.SHOPEE });
      resolve.mockResolvedValue(NOT_LIVE);
      await advance(5 * SECOND);

      expect(resolve).toHaveBeenCalledTimes(1);
    });

    it('ends when the channel disappears while parked', async () => {
      const { job, store, resolve, channel } = begin(shopee);
      resolve.mockResolvedValue(MISSING);
      job.start();
      await advance(15 * SECOND);

      channel.mockResolvedValue(undefined);
      await advance(5 * SECOND);
      await job.finished;

      expect(store.keys()).not.toContain(shopee.key);
    });
  });

  describe('lifecycle', () => {
    it('ends and forgets its state when the channel no longer exists', async () => {
      const { job, store, resolve, channel } = begin();
      channel.mockResolvedValue(undefined);

      job.start();
      await job.finished;

      expect(store.keys()).not.toContain(tiktok.key);
      expect(resolve).not.toHaveBeenCalled();
    });

    it('waits while the channel is missing only because no sync has landed, then ends once the list is settled', async () => {
      const { job, store, resolve, channel, directory } = begin();
      channel.mockResolvedValue(undefined);
      directory.channelsSettled = false;

      job.start();
      await advance(60 * SECOND);
      expect(resolve).not.toHaveBeenCalled();
      expect(store.keys()).toContain(tiktok.key);

      channel.mockResolvedValue(tiktok);
      resolve.mockResolvedValue(NOT_LIVE);
      await advance(5 * SECOND);
      expect(resolve).toHaveBeenCalledTimes(1);

      channel.mockResolvedValue(undefined);
      directory.channelsSettled = true;
      await advance(60 * SECOND);
      await job.finished;
      expect(store.keys()).not.toContain(tiktok.key);
    });

    it('ends a backend channel job when the login epoch changed', async () => {
      const { job, store, resolve, epoch } = begin(backend);
      resolve.mockResolvedValue(NOT_LIVE);
      job.start();
      await advance(0);
      expect(job.loginEnded()).toBe(false);

      epoch.value += 1;
      await advance(60 * SECOND);
      await job.finished;

      expect(job.loginEnded()).toBe(true);
      expect(store.keys()).not.toContain(backend.key);
      expect(resolve).toHaveBeenCalledTimes(1);
    });

    it('does not tie a local channel to the login', async () => {
      const { job, epoch } = begin();
      epoch.value += 1;

      expect(job.loginEnded()).toBe(false);
    });

    it('keeps the last resolved URL for the wall', async () => {
      const { job, resolve, detect } = begin();
      resolve.mockResolvedValue(resolved([STREAM], 'ok'));
      detect.mockImplementation(
        ({ signal }) =>
          new Promise((done) => signal.addEventListener('abort', () => done(DetectorEnd.STOPPED))),
      );

      job.start();
      await advance(0);

      expect(job.streamUrl).toBe(STREAM);
    });
  });

  describe('audio', () => {
    const audio = { state: AudioState.OK, mean_db: -30, peak_db: -10, checked_at: 'now' };

    it('keeps the audio while live and drops it when the channel is not live any more', async () => {
      const { job, store, resolve, detect } = begin();
      resolve.mockResolvedValueOnce(resolved([STREAM], 'ok', 'T')).mockResolvedValue(NOT_LIVE);
      detect.mockImplementation(async ({ report }) => {
        report.frame();
        report.audio(audio);
        return DetectorEnd.LOST_FRAMES;
      });

      job.start();
      await advance(0);
      expect(store.get(tiktok.key).audio).toEqual(audio);

      await advance(60 * SECOND);
      expect(store.get(tiktok.key).status).not.toBe(LiveStatus.LIVE);
      expect(store.get(tiktok.key).audio).toBeNull();
    });

    it('drops an audio that arrives before the first frame made the channel live', async () => {
      const { job, store, resolve, detect } = begin();
      resolve.mockResolvedValue(resolved([STREAM], 'ok', 'T'));
      detect.mockImplementation(async ({ report, signal }) => {
        report.checking();
        report.audio(audio);
        await new Promise((done) => signal.addEventListener('abort', done));
        return DetectorEnd.STOPPED;
      });

      job.start();
      await advance(0);

      expect(store.get(tiktok.key).audio).toBeNull();
    });
  });
});
