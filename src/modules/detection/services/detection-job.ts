import { Logger } from '@nestjs/common';

import { abortableSleep } from '../../../common/concurrency/abortable-sleep';
import { JobState } from '../../../common/enums/job-state.enum';
import { LiveStatus } from '../../../common/enums/live-status.enum';
import { Platform } from '../../../common/enums/platform.enum';
import { ReasonCode } from '../../../common/enums/reason-code.enum';
import { ShopSource } from '../../../common/enums/shop-source.enum';
import { safeErrorMessage } from '../../../common/utils/safe-error-message';
import { retryDelayMs } from '../../../common/utils/retry-delay';
import { DetectionSnapshot, isJobRunning, liveAudio } from '../../detection-state';
import { Channel, isCookieStoreUnreadable } from '../../shops';
import {
  COOKIE_PARK_AFTER_MISSES,
  COOKIE_PARK_POLL_MS,
  FAILED_RESOLVE_DELAY_MS,
  INTERNAL_ERROR_BACKOFF_MS,
  LOST_FRAMES_DELAY_MS,
  NO_SIGNAL_DELAY_MS,
  STREAMLESS_RECHECK_MS,
} from '../constants/detection.constants';
import { DetectorEnd, DetectorReport, FrameDetector } from '../detectors/frame-detector.interface';
import { pickDetector } from '../detectors/pick-detector';
import { JobContext } from '../models/job-context.model';
import { baseOfflineDelay, delayAfter } from '../utils/attempt-delay';
import { cookieChanged, isCookieFailure } from '../utils/cookie-failure';
import { failureVerdict } from '../utils/failure-verdict';
import { projectJob } from '../utils/job-projection';
import {
  applyVerdict,
  LIVE_OBSERVATION,
  NO_VERDICT,
  Observation,
  VerdictState,
} from '../utils/verdict-reducer';

/** What an attempt asks the loop to do next: wait this long, or `ENDED` when the job is over. */
const ENDED = null;
type Delay = number | typeof ENDED;

/** What a restarted job inherits from the run it replaces, so a live channel does not drop off the wall meanwhile. */
export interface CarriedState {
  verdict: VerdictState;
  streamUrl: string | null;
  sessionId: string | null;
}

type ResolveStep =
  | { kind: 'url'; url: string; title: string | null; sessionId?: string }
  | { kind: 'streamless'; title: string | null; sessionId: string; reasonCode: ReasonCode | null }
  | { kind: 'miss'; observation: Observation; cookie?: string }
  | { kind: 'cancelled' };

/**
 * One run of detection for one channel: resolve, look for frames, record the verdict, wait, repeat.
 * Its AbortController is the ownership token: a stopped run writes nothing, so a newer run of the
 * same key is never overwritten by a stale one.
 */
export class DetectionJob {
  private readonly logger = new Logger(DetectionJob.name);
  private readonly controller = new AbortController();
  private readonly key: string;
  private readonly platform: Platform;
  private readonly startEpoch: number | null;
  /** Who its live cart is read for: a Shopee Open API channel's brand, or the shop of a manual Shopee row. */
  private readonly cartOwner: CartOwner | undefined;
  private verdict: VerdictState = NO_VERDICT;
  private attempts = 0;
  private cookieMisses = 0;
  private internalErrors = 0;
  private offlineMisses = 0;
  private offlineWait = false;
  private brandId: string | undefined;
  /** Unmasked backend session id of the live the last resolve found; null when it had none. */
  sessionId: string | null = null;
  /** Set by a stop that hands the key to a restarted job, which re-tracks the same cart without resetting it. */
  private keepCart = false;
  streamUrl: string | null = null;
  private done: Promise<void> = Promise.resolve();

  private readonly report: DetectorReport = {
    checking: () => this.setState(JobState.CHECKING_IMAGE),
    frame: (hasImage = true) => {
      this.record(LIVE_OBSERVATION);
      this.offlineMisses = 0;
      this.setState(
        JobState.PLAYING,
        hasImage ? { framePath: this.ctx.framePathOf(this.key), frameAtMs: Date.now() } : {},
      );
    },
    audio: (audio) => this.write({ audio }),
  };

  constructor(
    channel: Channel,
    private readonly ctx: JobContext,
    carried?: CarriedState,
  ) {
    if (carried) {
      this.verdict = carried.verdict;
      this.streamUrl = carried.streamUrl;
      this.sessionId = carried.sessionId;
    }
    this.key = channel.key;
    this.platform = channel.platform;
    this.brandId = channel.scheduleBrandId;
    this.startEpoch = channel.source === ShopSource.BACKEND ? ctx.loginEpoch() : null;
    this.cartOwner = cartOwnerOf(channel);
  }

  /** Settles when the loop is over and it has asked for the processes it started to be killed. Never rejects. */
  get finished(): Promise<void> {
    return this.done;
  }

  start(): void {
    this.done = this.run();
  }

  /** A backend channel's job belongs to the login it started under. */
  loginEnded(): boolean {
    return this.startEpoch !== null && this.ctx.loginEpoch() !== this.startEpoch;
  }

  stop(keepCart = false): void {
    this.keepCart = keepCart;
    this.controller.abort();
    if (!keepCart) this.ctx.cart.drop(this.key);
  }

  private get signal(): AbortSignal {
    return this.controller.signal;
  }

  private async run(): Promise<void> {
    try {
      for (
        let delay = await this.attemptOnce();
        delay !== ENDED;
        delay = await this.attemptOnce()
      ) {
        if (delay > 0 && !(await this.sleep(delay))) return;
      }
    } catch (error) {
      this.logger.error(`Job of ${this.key} stopped: ${safeErrorMessage(error)}`);
    } finally {
      if (!this.keepCart) this.ctx.cart.drop(this.key);
    }
  }

  /** An offline wait is slept in slices of the base delay, so a brand that goes on air is noticed within one base delay. */
  private async sleep(delay: number): Promise<boolean> {
    if (!this.offlineWait) return abortableSleep(delay, this.signal);
    const slice = baseOfflineDelay(this.platform);
    for (let left = delay; left > 0; left -= slice) {
      if (!(await abortableSleep(Math.min(left, slice), this.signal))) return false;
      if (this.brandOnAir()) {
        this.offlineMisses = 0;
        break;
      }
    }
    return true;
  }

  private brandOnAir(): boolean {
    return this.brandId !== undefined && this.ctx.isOnAir(this.brandId);
  }

  /** One pass of the loop, never a rejection. An aborted attempt is handled first and records no verdict; any other error is an `internal_error` verdict. */
  private async attemptOnce(): Promise<Delay> {
    this.offlineWait = false;
    try {
      const delay = await this.attempt();
      this.internalErrors = 0;
      return delay;
    } catch (error) {
      if (this.signal.aborted) return ENDED;
      return this.internalError(error);
    }
  }

  private async attempt(): Promise<Delay> {
    const channel = await this.liveChannel();
    if (!channel) return this.endGone();
    this.brandId = channel.scheduleBrandId;
    const detector = pickDetector(this.ctx.detectors, (await this.ctx.settings.get()).detector);
    if (!(await detector.available())) return this.fail(ReasonCode.TOOL_MISSING);
    this.attempts += 1;
    this.setState(JobState.RETRYING, { attempts: this.attempts });
    const step = await this.resolveStream(channel);
    if (this.signal.aborted) return ENDED;
    if (step.kind === 'cancelled') return FAILED_RESOLVE_DELAY_MS[channel.platform];
    if (step.kind === 'miss') return this.afterMiss(channel, step.observation, step.cookie);
    if (step.kind === 'streamless') return this.afterStreamless(step);
    this.cookieMisses = 0;
    this.streamUrl = step.url;
    this.sessionId = step.sessionId ?? null;
    this.write({ title: step.title });
    return this.detect(channel, step.url, detector);
  }

  /**
   * The channel as it is now, or null when it is gone or, for a backend channel, its login ended. While
   * the list is empty only because no sync has landed, a missing channel is not gone: wait for the sync.
   */
  private async liveChannel(): Promise<Channel | null> {
    for (;;) {
      if (this.loginEnded()) return null;
      const channel = await this.ctx.directory.channel(this.key);
      if (channel || this.ctx.directory.channelsSettled) return channel ?? null;
      if (!(await abortableSleep(FAILED_RESOLVE_DELAY_MS[this.platform], this.signal))) return null;
    }
  }

  private async resolveStream(channel: Channel): Promise<ResolveStep> {
    let request;
    try {
      request = await this.ctx.directory.toResolveRequest(channel);
    } catch (error) {
      if (!isCookieStoreUnreadable(error)) throw error;
      return miss(LiveStatus.UNKNOWN, ReasonCode.COOKIE_STORE_UNREADABLE);
    }
    const result = await this.ctx.resolver.resolve({ ...request, signal: this.signal });
    if (result.ok && result.noStream && result.sessionId) {
      const { title, sessionId } = result;
      const reasonCode = failureVerdict(result.noStream)?.reasonCode ?? null;
      return { kind: 'streamless', title, sessionId, reasonCode };
    }
    if (result.ok) {
      const [url] = result.urls;
      return url
        ? { kind: 'url', url, title: result.title, sessionId: result.sessionId }
        : miss(LiveStatus.UNKNOWN, ReasonCode.NO_STREAM_URL);
    }
    const verdict = failureVerdict(result);
    if (!verdict) return { kind: 'cancelled' };
    return { kind: 'miss', observation: verdict, cookie: request.cookie };
  }

  private async afterMiss(
    channel: Channel,
    observation: Observation,
    cookie: string | undefined,
  ): Promise<Delay> {
    this.record(observation);
    if (observation.status === LiveStatus.OFFLINE) {
      this.cookieMisses = 0;
      return this.waitOffline(channel.platform, observation);
    }
    this.setState(JobState.RETRYING);
    const delay = delayAfter(channel.platform, observation);
    if (!isCookieFailure(observation.reasonCode)) {
      this.cookieMisses = 0;
      return delay;
    }
    this.cookieMisses += 1;
    if (this.cookieMisses < COOKIE_PARK_AFTER_MISSES) return delay;
    if (!(await this.waitForCookie(channel, observation.reasonCode, cookie))) return ENDED;
    this.cookieMisses = 0;
    return 0;
  }

  /** Live is known from the lookup but no stream is available: no detector runs, the lookup repeats at a constant cadence. */
  private afterStreamless(step: Extract<ResolveStep, { kind: 'streamless' }>): Delay {
    this.cookieMisses = 0;
    this.offlineMisses = 0;
    this.streamUrl = null;
    this.sessionId = step.sessionId;
    this.record({ status: LiveStatus.LIVE, reasonCode: step.reasonCode });
    this.setState(JobState.WAITING, {
      title: step.title,
      audio: null,
      framePath: null,
      frameAtMs: null,
      nextCheckAt: new Date(Date.now() + STREAMLESS_RECHECK_MS).toISOString(),
    });
    return STREAMLESS_RECHECK_MS;
  }

  /** Inside an on-air window the wait stays at the base delay and the count restarts. */
  private waitOffline(platform: Platform, observation: Observation): number {
    const onAir = this.brandOnAir();
    const delay = delayAfter(platform, observation, onAir ? 0 : this.offlineMisses);
    this.offlineMisses = onAir ? 0 : this.offlineMisses + 1;
    this.offlineWait = true;
    this.setState(JobState.WAITING, {
      title: null,
      nextCheckAt: new Date(Date.now() + delay).toISOString(),
    });
    return delay;
  }

  /** Waits without resolving until the stored cookie can change the outcome; false when the job ends first. */
  private async waitForCookie(
    channel: Channel,
    reason: ReasonCode,
    failedCookie: string | undefined,
  ): Promise<boolean> {
    for (;;) {
      if (!(await abortableSleep(COOKIE_PARK_POLL_MS, this.signal))) return false;
      if (!(await this.liveChannel())) {
        this.endGone();
        return false;
      }
      if (cookieChanged(reason, failedCookie, await this.storedCookie(channel))) return true;
    }
  }

  private async storedCookie(
    channel: Channel,
  ): Promise<{ readable: boolean; cookie: string | undefined }> {
    try {
      const { cookie } = await this.ctx.directory.toResolveRequest(channel);
      return { readable: true, cookie };
    } catch (error) {
      if (!isCookieStoreUnreadable(error)) throw error;
      return { readable: false, cookie: undefined };
    }
  }

  private async detect(channel: Channel, url: string, detector: FrameDetector): Promise<Delay> {
    const end = await detector.run({
      channel,
      url,
      signal: this.signal,
      framePath: this.ctx.framePathOf(this.key),
      report: this.report,
    });
    switch (end) {
      case DetectorEnd.STOPPED:
        return ENDED;
      case DetectorEnd.LOST_FRAMES:
        this.setState(JobState.RETRYING);
        return LOST_FRAMES_DELAY_MS;
      case DetectorEnd.NO_SIGNAL:
        this.record({ status: LiveStatus.NO_SIGNAL, reasonCode: ReasonCode.NO_FRAMES });
        this.setState(JobState.RETRYING);
        return NO_SIGNAL_DELAY_MS;
      case DetectorEnd.TOOL_MISSING:
        return this.fail(ReasonCode.TOOL_MISSING);
      case DetectorEnd.PLAYER_FAILED:
        return this.fail(ReasonCode.PLAYER_FAILED);
    }
  }

  private internalError(error: unknown): Delay {
    this.internalErrors += 1;
    this.logger.error(`Attempt of ${this.key} failed: ${safeErrorMessage(error)}`);
    const observation = {
      status: LiveStatus.UNKNOWN,
      reasonCode: ReasonCode.INTERNAL_ERROR,
    } as const;
    this.record(observation);
    this.setState(JobState.RETRYING);
    const normal = delayAfter(this.platform, observation);
    return retryDelayMs(this.internalErrors, [normal, ...INTERNAL_ERROR_BACKOFF_MS]);
  }

  private record(observation: Observation): void {
    const before = this.verdict.status;
    this.verdict = applyVerdict(this.verdict, observation, Date.now());
    if (before !== this.verdict.status) {
      this.logger.log(`${this.key}: ${before} -> ${this.verdict.status}`);
    }
  }

  private setState(jobState: JobState, extra: Partial<DetectionSnapshot> = {}): void {
    this.write({ ...projectJob(jobState, this.verdict), ...extra });
  }

  /** The job ends in `error`: it stops retrying, and starting it again retries. */
  private fail(reasonCode: ReasonCode): Delay {
    this.write({ ...projectJob(JobState.ERROR, this.verdict), reasonCode });
    this.logger.warn(`Job of ${this.key} ended: ${reasonCode}`);
    return ENDED;
  }

  private endGone(): Delay {
    if (!this.signal.aborted) this.ctx.store.delete(this.key);
    return ENDED;
  }

  private write(changes: Partial<DetectionSnapshot>): void {
    if (this.signal.aborted) return;
    const next = this.ctx.store.update(this.key, changes);
    this.syncCart(
      next.audio && !liveAudio(next) ? this.ctx.store.update(this.key, { audio: null }) : next,
    );
  }

  /** The cart is read while the job sees the live and holds the session id that resolved it. */
  private syncCart(snapshot: DetectionSnapshot): void {
    if (!this.cartOwner) return;
    const live =
      snapshot.status === LiveStatus.LIVE && isJobRunning(snapshot) && !this.loginEnded();
    if (live && this.sessionId) {
      this.ctx.cart.track(this.key, { ...this.cartOwner, sessionId: this.sessionId });
    } else {
      this.ctx.cart.drop(this.key);
    }
  }
}

type CartOwner = { brandId: string } | { shopId: number };

function cartOwnerOf(channel: Channel): CartOwner | undefined {
  if (channel.source === ShopSource.BACKEND) {
    return channel.brandId === undefined ? undefined : { brandId: channel.brandId };
  }
  const manualShopee = channel.source === ShopSource.MANUAL && channel.platform === Platform.SHOPEE;
  return manualShopee && channel.shopId !== undefined ? { shopId: channel.shopId } : undefined;
}

function miss(status: Observation['status'], reasonCode: ReasonCode): ResolveStep {
  return { kind: 'miss', observation: { status, reasonCode } };
}
