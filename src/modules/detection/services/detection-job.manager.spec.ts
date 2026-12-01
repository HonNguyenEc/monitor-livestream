import { join } from 'node:path';

import { Detector } from '../../../common/enums/detector.enum';
import { JobState } from '../../../common/enums/job-state.enum';
import { LiveStatus } from '../../../common/enums/live-status.enum';
import { Platform } from '../../../common/enums/platform.enum';
import { ShopSource } from '../../../common/enums/shop-source.enum';
import { framePathOf } from '../../../config/runtime-artifacts';
import { BackendSyncStore } from '../../backend';
import { CartPoller } from '../../cart';
import { ClusterWindowService } from '../../cluster-window';
import { DetectionStateStore } from '../../detection-state';
import { ResolveFailureCode } from '../../resolvers/enums/resolve-failure-code.enum';
import { failed, resolved, ResolveResult } from '../../resolvers/models/resolve-result.model';
import { Channel } from '../../shops';
import { GONE_SWEEP_MS, STOP_WAIT_MS } from '../constants/detection.constants';
import { DetectorEnd, DetectorRun, FrameDetector } from '../detectors/frame-detector.interface';
import { DetectionJobManager } from './detection-job.manager';

const DATA_DIR = join('C:', 'data');
const local: Channel = {
  key: 'tiktok_a',
  platform: Platform.TIKTOK,
  source: ShopSource.MANUAL,
  channelId: null,
  label: 'a',
  username: 'a',
};
const other: Channel = { ...local, key: 'tiktok_b', label: 'b', username: 'b' };
const shopee: Channel = {
  ...local,
  key: 'shopee_m',
  platform: Platform.SHOPEE,
  shopId: 5,
};
const backend: Channel = {
  ...local,
  key: 'shopee_api_x',
  platform: Platform.SHOPEE,
  source: ShopSource.BACKEND,
};

describe('DetectionJobManager', () => {
  let store: DetectionStateStore;
  let channels: Channel[];
  let epoch: number;
  let resolve: jest.Mock<Promise<ResolveResult>, []>;
  let detect: jest.Mock<Promise<DetectorEnd>, [DetectorRun]>;
  let manager: DetectionJobManager;
  let clusterWindow: { join: jest.Mock; leave: jest.Mock };
  let cart: { drop: jest.Mock; track: jest.Mock };
  let settled: boolean;
  let directoryOf: {
    channelsSettled: boolean;
    channels: () => Promise<Channel[]>;
    channel: (key: string) => Promise<Channel | undefined>;
    toResolveRequest: (c: Channel) => Promise<object>;
  };

  beforeEach(() => {
    jest.useFakeTimers();
    store = new DetectionStateStore();
    clusterWindow = { join: jest.fn(), leave: jest.fn() };
    cart = { drop: jest.fn(), track: jest.fn() };
    channels = [local, other, backend, shopee];
    epoch = 1;
    resolve = jest.fn().mockResolvedValue(resolved(['https://cdn/x.flv'], 'ok'));
    detect = jest.fn(
      ({ signal }) =>
        new Promise((done) => signal.addEventListener('abort', () => done(DetectorEnd.STOPPED))),
    );
    const detector: FrameDetector = {
      kind: Detector.FFMPEG,
      available: () => Promise.resolve(true),
      run: detect,
    };
    settled = true;
    directoryOf = {
      get channelsSettled() {
        return settled;
      },
      channels: () => Promise.resolve(channels),
      channel: (key: string) => Promise.resolve(channels.find((c) => c.key === key)),
      toResolveRequest: (c: Channel) => Promise.resolve({ key: c.key, platform: c.platform }),
    };
    manager = new DetectionJobManager(
      store,
      directoryOf as never,
      { resolve } as never,
      { get: () => Promise.resolve({ detector: Detector.FFMPEG }) } as never,
      [detector],
      {
        get epoch() {
          return epoch;
        },
      } as unknown as BackendSyncStore,
      DATA_DIR,
      clusterWindow as unknown as ClusterWindowService,
      cart as unknown as CartPoller,
    );
  });
  afterEach(async () => {
    await manager.onModuleDestroy();
    jest.useRealTimers();
  });

  it('starts a job: a retrying snapshot at once, then the work of an attempt', async () => {
    const started = await manager.start(local);

    expect(started).toMatchObject({ jobState: JobState.RETRYING, status: LiveStatus.CHECKING });
    expect(manager.isActive(local.key)).toBe(true);
    await jest.advanceTimersByTimeAsync(0);
    expect(store.get(local.key)).toMatchObject({ attempts: 1 });
    expect(detect.mock.calls[0][0].framePath).toBe(framePathOf(DATA_DIR, local.key));
  });

  it('gives a started job a tile of the mpv window, and takes it back when the job ends', async () => {
    await manager.start(local);
    expect(clusterWindow.join).toHaveBeenCalledWith(local.key, local.label, undefined);
    expect(clusterWindow.leave).not.toHaveBeenCalled();

    await manager.stop(local.key);

    expect(clusterWindow.leave).toHaveBeenCalledWith(local.key);
  });

  it('answers the running job instead of starting a second one', async () => {
    await manager.start(local);
    await jest.advanceTimersByTimeAsync(0);

    await manager.start(local);
    await jest.advanceTimersByTimeAsync(0);

    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it('stop ends the job, aborts what it started and forgets its state, also for an unknown key', async () => {
    await manager.start(local);
    await jest.advanceTimersByTimeAsync(0);
    const aborted = detect.mock.calls[0][0].signal;

    await manager.stop(local.key);
    await manager.stop('never-started');

    expect(aborted.aborted).toBe(true);
    expect(manager.isActive(local.key)).toBe(false);
    expect(store.keys()).not.toContain(local.key);
  });

  it('forgets the state of a job that ended in error when it is stopped', async () => {
    detect.mockResolvedValue(DetectorEnd.TOOL_MISSING);
    await manager.start(local);
    await jest.advanceTimersByTimeAsync(0);
    expect(store.get(local.key).jobState).toBe(JobState.ERROR);
    expect(manager.isActive(local.key)).toBe(false);

    await manager.stop(local.key);

    expect(store.keys()).not.toContain(local.key);
  });

  it('starting again after an error starts a fresh job', async () => {
    detect.mockResolvedValueOnce(DetectorEnd.TOOL_MISSING);
    await manager.start(local);
    await jest.advanceTimersByTimeAsync(0);

    await manager.start(local);
    await jest.advanceTimersByTimeAsync(0);

    expect(store.get(local.key)).toMatchObject({ jobState: JobState.RETRYING, attempts: 1 });
    expect(manager.isActive(local.key)).toBe(true);
  });

  it('a start right after a stop waits until the old run is gone', async () => {
    await manager.start(local);
    await jest.advanceTimersByTimeAsync(0);
    const first = detect.mock.calls[0][0].signal;

    const stopped = manager.stop(local.key);
    const restarted = manager.start(local);
    await Promise.all([stopped, restarted]);
    await jest.advanceTimersByTimeAsync(0);

    expect(first.aborted).toBe(true);
    expect(store.get(local.key)).toMatchObject({ jobState: JobState.RETRYING, attempts: 1 });
    expect(detect).toHaveBeenCalledTimes(2);
  });

  it('lets a stop asked for while a start waits for the previous stop win', async () => {
    await manager.start(local);
    await jest.advanceTimersByTimeAsync(0);

    const stopped = manager.stop(local.key);
    const restarted = manager.start(local);
    const stoppedAgain = manager.stop(local.key);
    await Promise.all([stopped, restarted, stoppedAgain]);
    await jest.advanceTimersByTimeAsync(0);

    expect(manager.isActive(local.key)).toBe(false);
    expect(detect).toHaveBeenCalledTimes(1);
  });

  it('restartActive restarts every running job from its channel as it is now, with a fresh attempt count', async () => {
    await manager.start(local);
    await manager.start(other);
    await jest.advanceTimersByTimeAsync(0);
    resolve.mockResolvedValue(failed(ResolveFailureCode.NOT_LIVE, 'off'));
    detect.mockClear();

    await manager.restartActive();
    await jest.advanceTimersByTimeAsync(0);

    expect(store.get(local.key).attempts).toBe(1);
    expect(store.get(other.key).attempts).toBe(1);
    expect(manager.isActive(local.key) && manager.isActive(other.key)).toBe(true);
    expect(resolve).toHaveBeenCalledTimes(4);
  });

  it('restartActive leaves a job alone whose channel is gone', async () => {
    await manager.start(local);
    channels = [];

    await manager.restartActive();

    expect(manager.isActive(local.key)).toBe(true);
  });

  describe('restartActive', () => {
    /** Makes the detector take its time to wind down once aborted, like a player being killed. */
    function slowToStop(): () => void {
      let release: () => void = () => undefined;
      const released = new Promise<void>((done) => (release = done));
      detect.mockImplementation(
        ({ signal }) =>
          new Promise((done) =>
            signal.addEventListener(
              'abort',
              () => void released.then(() => done(DetectorEnd.STOPPED)),
            ),
          ),
      );
      return release;
    }

    it('restarts the jobs side by side, so one slow kill does not hold up the others', async () => {
      const release = slowToStop();
      await manager.start(local);
      await manager.start(other);
      await jest.advanceTimersByTimeAsync(0);
      const signals = detect.mock.calls.map(([run]) => run.signal);

      const restarting = manager.restartActive();
      await jest.advanceTimersByTimeAsync(0);

      expect(signals.every((signal) => signal.aborted)).toBe(true);
      release();
      await restarting;
      expect(manager.isActive(local.key) && manager.isActive(other.key)).toBe(true);
    });

    it('leaves a job alone that was stopped while its channel was being read', async () => {
      await manager.start(local);
      await jest.advanceTimersByTimeAsync(0);
      let answer: (channel: Channel) => void = () => undefined;
      const read = new Promise<Channel>((done) => (answer = done));
      directoryOf.channel = () => read;

      const restarting = manager.restartActive();
      await manager.stop(local.key);
      answer(local);
      await restarting;
      await jest.advanceTimersByTimeAsync(0);

      expect(manager.isActive(local.key)).toBe(false);
      expect(store.keys()).not.toContain(local.key);
      expect(detect).toHaveBeenCalledTimes(1);
    });

    it('leaves a job running whose channel the list no longer has', async () => {
      await manager.start(local);
      await jest.advanceTimersByTimeAsync(0);
      directoryOf.channel = () => Promise.resolve(undefined);

      await manager.restartActive();

      expect(manager.isActive(local.key)).toBe(true);
      expect(detect).toHaveBeenCalledTimes(1);
    });

    it('does not restart a job that was replaced while its channel was read', async () => {
      await manager.start(local);
      await jest.advanceTimersByTimeAsync(0);
      let answer: (channel: Channel) => void = () => undefined;
      const read = new Promise<Channel>((done) => (answer = done));
      directoryOf.channel = () => read;

      const restarting = manager.restartActive();
      await manager.stop(local.key);
      await manager.start(local);
      await jest.advanceTimersByTimeAsync(0);
      answer(local);
      await restarting;
      await jest.advanceTimersByTimeAsync(0);

      expect(detect).toHaveBeenCalledTimes(2);
      expect(manager.isActive(local.key)).toBe(true);
    });

    it('keeps restarting the other jobs when one cannot be restarted', async () => {
      await manager.start(local);
      await manager.start(other);
      await jest.advanceTimersByTimeAsync(0);
      directoryOf.channel = (key: string) =>
        key === local.key
          ? Promise.reject(new Error('directory unavailable'))
          : Promise.resolve(channels.find((c) => c.key === key));
      const aborted = detect.mock.calls.map(([run]) => run.signal);

      await manager.restartActive();
      await jest.advanceTimersByTimeAsync(0);

      expect(aborted[0].aborted).toBe(false);
      expect(aborted[1].aborted).toBe(true);
      expect(manager.isActive(other.key)).toBe(true);
    });

    /** A detector that sees a frame at once, then winds down on abort after `release`. */
    function liveUntilStopped(): () => void {
      let release: () => void = () => undefined;
      const released = new Promise<void>((done) => (release = done));
      detect.mockImplementation(({ signal, report }) => {
        report.frame(false);
        return new Promise((done) =>
          signal.addEventListener(
            'abort',
            () => void released.then(() => done(DetectorEnd.STOPPED)),
          ),
        );
      });
      return release;
    }

    it('keeps a live key live with its stream URL while the restarted job spins up', async () => {
      liveUntilStopped()();
      await manager.start(local);
      await jest.advanceTimersByTimeAsync(0);
      let settle: (result: ResolveResult) => void = () => undefined;
      resolve.mockReturnValue(new Promise((done) => (settle = done)));

      await manager.restartActive();
      await jest.advanceTimersByTimeAsync(0);

      expect(store.get(local.key)).toMatchObject({ status: LiveStatus.LIVE });
      expect(manager.streamUrl(local.key)).toBe('https://cdn/x.flv');
      settle(failed(ResolveFailureCode.NOT_LIVE, 'off'));
    });

    it('keeps the tile live with its URL and details while the old job is still winding down', async () => {
      const release = liveUntilStopped();
      await manager.start(local);
      await jest.advanceTimersByTimeAsync(0);
      store.update(local.key, { title: 'T', audio: { rms: 1 } as never });
      const order = store.keys();
      let settle: (result: ResolveResult) => void = () => undefined;
      resolve.mockReturnValue(new Promise((done) => (settle = done)));

      const restarting = manager.restartActive();
      await jest.advanceTimersByTimeAsync(0);

      expect(store.get(local.key)).toMatchObject({
        status: LiveStatus.LIVE,
        jobState: JobState.PLAYING,
      });
      expect(manager.streamUrl(local.key)).toBe('https://cdn/x.flv');
      release();
      await restarting;
      await jest.advanceTimersByTimeAsync(0);
      expect(store.get(local.key)).toMatchObject({ status: LiveStatus.LIVE, title: 'T' });
      expect(store.get(local.key).audio).not.toBeNull();
      expect(store.keys()).toEqual(order);
      expect(manager.streamUrl(local.key)).toBe('https://cdn/x.flv');
      settle(failed(ResolveFailureCode.NOT_LIVE, 'off'));
    });

    it('keeps the cart tracked with the same session across a live restart', async () => {
      const release = liveUntilStopped();
      resolve.mockResolvedValue(resolved(['https://cdn/x.flv'], 'ok', undefined, 'S1'));
      await manager.start(shopee);
      await jest.advanceTimersByTimeAsync(0);
      cart.drop.mockClear();
      cart.track.mockClear();
      let settle: (result: ResolveResult) => void = () => undefined;
      resolve.mockReturnValue(new Promise((done) => (settle = done)));

      const restarting = manager.restartActive();
      await jest.advanceTimersByTimeAsync(0);
      release();
      await restarting;
      await jest.advanceTimersByTimeAsync(0);

      expect(cart.drop).not.toHaveBeenCalled();
      expect(cart.track).toHaveBeenLastCalledWith(shopee.key, { shopId: 5, sessionId: 'S1' });
      settle(failed(ResolveFailureCode.NOT_LIVE, 'off'));
    });

    it('hides the tile at once when a stop arrives during the restart wind-down', async () => {
      const release = liveUntilStopped();
      await manager.start(local);
      await jest.advanceTimersByTimeAsync(0);

      const restarting = manager.restartActive();
      await jest.advanceTimersByTimeAsync(0);
      const stopped = manager.stop(local.key);

      expect(store.get(local.key).jobState).toBe(JobState.STOPPING);
      expect(manager.streamUrl(local.key)).toBeNull();
      release();
      await Promise.all([restarting, stopped]);
    });

    it('forgets the kept state and the cart when the restarted job cannot start', async () => {
      const release = liveUntilStopped();
      await manager.start(local);
      await jest.advanceTimersByTimeAsync(0);

      const restarting = manager.restartActive();
      await jest.advanceTimersByTimeAsync(0);
      const destroying = manager.onModuleDestroy();
      release();
      await Promise.all([restarting, destroying]);

      expect(manager.isActive(local.key)).toBe(false);
      expect(store.keys()).not.toContain(local.key);
      expect(cart.drop).toHaveBeenCalledWith(local.key);
    });

    it('lets the restarted job take over: its first miss is graced, its second one ends the live', async () => {
      liveUntilStopped()();
      await manager.start(local);
      await jest.advanceTimersByTimeAsync(0);
      resolve.mockResolvedValue(failed(ResolveFailureCode.NOT_LIVE, 'off'));

      await manager.restartActive();
      await jest.advanceTimersByTimeAsync(0);
      expect(store.get(local.key).status).toBe(LiveStatus.LIVE);

      await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(store.get(local.key).status).toBe(LiveStatus.OFFLINE);
    });

    it('restarts a key that was not live from a fresh checking state', async () => {
      await manager.start(local);
      await jest.advanceTimersByTimeAsync(0);
      let settle: (result: ResolveResult) => void = () => undefined;
      resolve.mockReturnValue(new Promise((done) => (settle = done)));

      await manager.restartActive();
      await jest.advanceTimersByTimeAsync(0);

      expect(store.get(local.key).status).toBe(LiveStatus.CHECKING);
      expect(manager.streamUrl(local.key)).toBeNull();
      settle(failed(ResolveFailureCode.NOT_LIVE, 'off'));
    });

    it('lets a stop win over the carried live state during a restart', async () => {
      const release = liveUntilStopped();
      await manager.start(local);
      await jest.advanceTimersByTimeAsync(0);

      const restarting = manager.restartActive();
      await jest.advanceTimersByTimeAsync(0);
      const stopped = manager.stop(local.key);
      release();
      await Promise.all([restarting, stopped]);
      await jest.advanceTimersByTimeAsync(0);

      expect(manager.isActive(local.key)).toBe(false);
      expect(store.keys()).not.toContain(local.key);
    });

    it('lets a stop asked for during the restart win, instead of starting the job again', async () => {
      const release = slowToStop();
      await manager.start(local);
      await jest.advanceTimersByTimeAsync(0);

      const restarting = manager.restartActive();
      await jest.advanceTimersByTimeAsync(0);
      const stopped = manager.stop(local.key);
      release();
      await Promise.all([restarting, stopped]);
      await jest.advanceTimersByTimeAsync(0);

      expect(manager.isActive(local.key)).toBe(false);
      expect(store.keys()).not.toContain(local.key);
      expect(manager.streamUrl(local.key)).toBeNull();
    });
  });

  it('stops answering after STOP_WAIT_MS for a job whose process will not die, and forgets its state', async () => {
    detect.mockImplementation(() => new Promise(() => undefined));
    await manager.start(local);
    await jest.advanceTimersByTimeAsync(0);
    let answered = false;

    const stopping = manager.stop(local.key).then(() => (answered = true));
    await jest.advanceTimersByTimeAsync(STOP_WAIT_MS - 1);
    expect(answered).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    await stopping;

    expect(store.keys()).not.toContain(local.key);
    expect(manager.isActive(local.key)).toBe(false);
  });

  it('starts nothing once the service began shutting down', async () => {
    await manager.onModuleDestroy();

    await manager.start(local);

    expect(manager.isActive(local.key)).toBe(false);
    expect(store.keys()).not.toContain(local.key);
  });

  it('keeps the last resolved stream URL of a running job', async () => {
    await manager.start(local);
    await jest.advanceTimersByTimeAsync(0);
    expect(manager.streamUrl(local.key)).toBe('https://cdn/x.flv');

    manager.setStreamUrl(local.key, 'https://cdn/fresh.flv');

    expect(manager.streamUrl(local.key)).toBe('https://cdn/fresh.flv');
    expect(manager.streamUrl(other.key)).toBeNull();
  });

  describe('sweep', () => {
    beforeEach(() => manager.onApplicationBootstrap());

    it('ends the job of a channel that left the list', async () => {
      await manager.start(local);
      await manager.start(other);
      channels = [other, backend];

      await jest.advanceTimersByTimeAsync(GONE_SWEEP_MS);

      expect(manager.isActive(local.key)).toBe(false);
      expect(store.keys()).not.toContain(local.key);
      expect(manager.isActive(other.key)).toBe(true);
    });

    it('ends no job while the list is empty only because no sync has landed, then follows it', async () => {
      await manager.start(local);
      channels = [];
      settled = false;

      await jest.advanceTimersByTimeAsync(GONE_SWEEP_MS);
      expect(manager.isActive(local.key)).toBe(true);

      settled = true;
      await jest.advanceTimersByTimeAsync(GONE_SWEEP_MS);
      expect(manager.isActive(local.key)).toBe(false);
    });

    it('still ends a backend job whose login ended while the list is unsettled', async () => {
      await manager.start(backend);
      await jest.advanceTimersByTimeAsync(0);
      settled = false;

      epoch += 1;
      await jest.advanceTimersByTimeAsync(GONE_SWEEP_MS);

      expect(manager.isActive(backend.key)).toBe(false);
    });

    it('ends a backend channel job when the login epoch changes, and only that one', async () => {
      await manager.start(backend);
      await manager.start(local);
      await jest.advanceTimersByTimeAsync(0);

      epoch += 1;
      await jest.advanceTimersByTimeAsync(GONE_SWEEP_MS);

      expect(manager.isActive(backend.key)).toBe(false);
      expect(store.keys()).not.toContain(backend.key);
      expect(manager.isActive(local.key)).toBe(true);
    });

    it('does not end a job that was started while the channel list was being read', async () => {
      await manager.start(local);
      let answer: (list: Channel[]) => void = () => undefined;
      directoryOf.channels = () => new Promise<Channel[]>((done) => (answer = done));
      await jest.advanceTimersByTimeAsync(GONE_SWEEP_MS);

      await manager.start(other);
      answer([local]);
      await jest.advanceTimersByTimeAsync(0);

      expect(manager.isActive(local.key)).toBe(true);
      expect(manager.isActive(other.key)).toBe(true);
    });

    it('survives a failing channel read and tries again on the next sweep', async () => {
      await manager.start(local);
      const fail = jest.spyOn(channels, 'map').mockImplementation(() => {
        throw new Error('directory unavailable');
      });
      await jest.advanceTimersByTimeAsync(GONE_SWEEP_MS);
      expect(manager.isActive(local.key)).toBe(true);
      fail.mockRestore();
      channels = [];

      await jest.advanceTimersByTimeAsync(GONE_SWEEP_MS);

      expect(manager.isActive(local.key)).toBe(false);
    });
  });

  it('stops every job when the service shuts down, and leaves no timer', async () => {
    manager.onApplicationBootstrap();
    await manager.start(local);
    await manager.start(other);
    await jest.advanceTimersByTimeAsync(0);
    const signals = detect.mock.calls.map(([run]) => run.signal);

    await manager.onModuleDestroy();

    expect(signals.every((signal) => signal.aborted)).toBe(true);
    expect(store.keys()).toEqual([]);
    expect(jest.getTimerCount()).toBe(0);
  });
});
