import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';

import { JobState } from '../../../common/enums/job-state.enum';
import { LiveStatus } from '../../../common/enums/live-status.enum';
import { safeErrorMessage } from '../../../common/utils/safe-error-message';
import { DATA_DIR } from '../../../config/data-dir.module';
import { framePathOf } from '../../../config/runtime-artifacts';
import { BackendSyncStore } from '../../backend';
import { CartPoller } from '../../cart';
import { ClusterWindowService } from '../../cluster-window';
import { DetectionSnapshot, DetectionStateStore } from '../../detection-state';
import { ResolverService } from '../../resolvers';
import { LayoutSettingsStore } from '../../settings';
import { Channel, ChannelDirectory } from '../../shops';
import { GONE_SWEEP_MS, STOP_WAIT_MS } from '../constants/detection.constants';
import { FRAME_DETECTORS, FrameDetector } from '../detectors/frame-detector.interface';
import { JobContext } from '../models/job-context.model';
import { CarriedState, DetectionJob } from './detection-job';
import { settleWithin } from '../../../common/concurrency/settle-within';

/** The running jobs, one per channel key: starts, stops and restarts them, and ends the ones whose channel or login is gone. */
@Injectable()
export class DetectionJobManager implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(DetectionJobManager.name);
  private readonly jobs = new Map<string, DetectionJob>();
  /** A stop in progress per key; a start of the same key waits for it, so two runs never share a frame file or a player. */
  private readonly stopping = new Map<string, Promise<void>>();
  private readonly context: JobContext;
  private sweepTimer: NodeJS.Timeout | null = null;
  private sweeping = false;
  private destroying = false;
  /** Explicit stops per key; a restart that sees the count move knows someone stopped the key while it ran. */
  private readonly stopRequests = new Map<string, number>();
  /** The stream URL of a live key whose job is being replaced, so the wall keeps playing it meanwhile. */
  private readonly restartingUrls = new Map<string, string>();

  constructor(
    private readonly store: DetectionStateStore,
    private readonly directory: ChannelDirectory,
    resolver: ResolverService,
    settings: LayoutSettingsStore,
    @Inject(FRAME_DETECTORS) detectors: FrameDetector[],
    backend: BackendSyncStore,
    @Inject(DATA_DIR) dataDir: string,
    private readonly clusterWindow: ClusterWindowService,
    cart: CartPoller,
  ) {
    this.context = {
      store,
      directory,
      resolver,
      settings,
      detectors,
      cart,
      loginEpoch: () => backend.epoch,
      isOnAir: (brandId) => backend.onAirSchedule(brandId) !== null,
      framePathOf: (key) => framePathOf(dataDir, key),
    };
  }

  onApplicationBootstrap(): void {
    this.sweepTimer = setInterval(() => void this.sweep(), GONE_SWEEP_MS);
    this.sweepTimer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    this.destroying = true;
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.sweepTimer = null;
    await this.stopAll();
  }

  /** Starts the job of a channel, or answers the state of the one already running. */
  async start(channel: Channel, carried?: CarriedState): Promise<DetectionSnapshot> {
    const { key } = channel;
    const stops = this.stopRequests.get(key);
    await this.stopping.get(key);
    // Nothing starts once shutdown began (its stop pass may be over), nor after a stop asked for while this start waited.
    if (this.destroying || this.jobs.has(key) || this.stopRequests.get(key) !== stops) {
      return this.store.get(key);
    }
    if (carried) {
      this.store.update(key, { jobState: JobState.RETRYING, nextCheckAt: null });
    } else {
      // A key that ended in `error` keeps its record until restarted; deleting it first also puts it last in start order.
      this.store.delete(key);
      this.store.update(key, { jobState: JobState.RETRYING, status: LiveStatus.CHECKING });
    }
    const job = new DetectionJob(channel, this.context, carried);
    this.jobs.set(key, job);
    this.clusterWindow.join(key, channel.label, channel.scheduleBrandId);
    job.start();
    void job.finished.then(() => {
      if (this.jobs.get(key) === job) this.jobs.delete(key);
      this.clusterWindow.leave(key);
    });
    return this.store.get(key);
  }

  /** Ends the job of a key, with whatever it started, and forgets its state. Works for a key with no job. */
  async stop(key: string): Promise<void> {
    this.stopRequests.set(key, (this.stopRequests.get(key) ?? 0) + 1);
    this.restartingUrls.delete(key);
    // A restart's wind-down keeps the entry running; a stop hides it at once.
    if (!this.jobs.has(key) && this.stopping.has(key)) {
      this.store.update(key, { jobState: JobState.STOPPING, nextCheckAt: null });
    }
    await this.end(key);
    if (!this.jobs.has(key)) this.forget(key);
  }

  /** Drops what a kept-state restart left behind for a key that has no job. */
  private forget(key: string): void {
    this.store.delete(key);
    this.context.cart.drop(key);
  }

  /** With `keepState` the store entry stays as it is while the job winds down, for a restart that carries it over. */
  private async end(key: string, keepState = false): Promise<void> {
    const job = this.jobs.get(key);
    if (job) {
      this.jobs.delete(key);
      if (!keepState) this.store.update(key, { jobState: JobState.STOPPING, nextCheckAt: null });
      job.stop(keepState);
      const ended = this.waitForEnd(job, key)
        .then(() => {
          if (!keepState) this.store.delete(key);
        })
        .finally(() => this.stopping.delete(key));
      this.stopping.set(key, ended);
    } else if (!this.stopping.has(key)) {
      this.store.delete(key);
    }
    await this.stopping.get(key);
  }

  /** Waits for the job to release its processes, but not longer than STOP_WAIT_MS: a stuck kill must not hold up the request. */
  private async waitForEnd(job: DetectionJob, key: string): Promise<void> {
    const timedOut = await settleWithin(
      job.finished.then(() => false),
      STOP_WAIT_MS,
      true,
    );
    if (timedOut) this.logger.warn(`Job of ${key} is slow to stop`);
  }

  isActive(key: string): boolean {
    return this.jobs.has(key);
  }

  activeKeys(): string[] {
    return [...this.jobs.keys()];
  }

  streamUrl(key: string): string | null {
    return this.jobs.get(key)?.streamUrl ?? this.restartingUrls.get(key) ?? null;
  }

  setStreamUrl(key: string, url: string): void {
    const job = this.jobs.get(key);
    if (job) job.streamUrl = url;
  }

  /**
   * Restarts every running job from its channel as it is now, so a new detector or window mode
   * takes over. The jobs restart side by side. A job that was stopped, replaced or whose channel
   * is gone when its turn comes is left alone, and a stop asked for during its restart wins.
   */
  async restartActive(): Promise<void> {
    await Promise.all([...this.jobs.entries()].map(([key, job]) => this.restartOne(key, job)));
  }

  private async restartOne(key: string, job: DetectionJob): Promise<void> {
    let carried: CarriedState | undefined;
    try {
      const channel = await this.directory.channel(key);
      if (!channel || this.jobs.get(key) !== job) return;
      const stopsBefore = this.stopRequests.get(key);
      carried = this.liveStateOf(key, job);
      if (carried?.streamUrl) this.restartingUrls.set(key, carried.streamUrl);
      await this.end(key, carried !== undefined);
      if (this.stopRequests.get(key) !== stopsBefore) return;
      await this.start(channel, carried);
    } catch (error) {
      this.logger.warn(`Cannot restart the job of ${key}: ${safeErrorMessage(error)}`);
    } finally {
      this.restartingUrls.delete(key);
      if (carried && !this.jobs.has(key)) this.forget(key);
    }
  }

  /** A live channel keeps its verdict and stream URL across a restart; the new job's own checks take over from there. */
  private liveStateOf(key: string, job: DetectionJob): CarriedState | undefined {
    const { status, reasonCode, liveSince, checkedAt } = this.store.get(key);
    if (status !== LiveStatus.LIVE) return undefined;
    return {
      verdict: { status, reasonCode, misses: 0, liveSince, checkedAt },
      streamUrl: job.streamUrl,
      sessionId: job.sessionId,
    };
  }

  private async stopAll(): Promise<void> {
    await Promise.all([...this.jobs.keys(), ...this.stopping.keys()].map((key) => this.end(key)));
  }

  /** Ends the jobs whose channel left the list or whose backend login ended, whichever the job's own attempt has not noticed yet. */
  private async sweep(): Promise<void> {
    if (this.sweeping || this.jobs.size === 0) return;
    this.sweeping = true;
    try {
      const running = [...this.jobs.entries()];
      // Read before the list, so a sync landing during the read cannot vouch for an empty list.
      const settled = this.directory.channelsSettled;
      const present = new Set((await this.directory.channels()).map(({ key }) => key));
      const gone = running.filter(
        ([key, job]) => (settled && !present.has(key)) || job.loginEnded(),
      );
      await Promise.all(gone.map(([key]) => this.stop(key)));
    } catch (error) {
      this.logger.warn(`Job sweep failed: ${safeErrorMessage(error)}`);
    } finally {
      this.sweeping = false;
    }
  }
}
