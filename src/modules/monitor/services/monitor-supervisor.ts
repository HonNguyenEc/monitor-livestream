import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';

import { abortableSleep } from '../../../common/concurrency/abortable-sleep';
import { safeErrorMessage } from '../../../common/utils/safe-error-message';
import { ShopSource } from '../../../common/enums/shop-source.enum';
import { BackendSyncStore } from '../../backend';
import { DetectionService } from '../../detection';
import { Channel, ChannelDirectory } from '../../shops';
import {
  MONITOR_PASS_MS,
  MONITOR_START_STAGGER_MS,
  MonitorEvent,
  UNSYNCED_EPOCH,
} from '../constants/monitor.constants';
import { MonitorSelection } from '../models/monitor-selection.model';
import { MonitorSelectionRepository } from '../repositories/monitor-selection.repository';
import { diffMonitor } from '../utils/diff-monitor';
import { selectChannels } from '../utils/select-channels';

/**
 * Keeps one detection job per monitored channel, as LiveMonitor of monitor.py. Level-triggered: a
 * pass compares what is wanted with what this monitor has started, whatever happened since, then
 * the next pass is armed only after this one ends, so passes never overlap.
 */
@Injectable()
export class MonitorSupervisor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MonitorSupervisor.name);
  private selection: MonitorSelection | null = null;
  /** Channels this monitor started, or adopted because their job already ran. */
  private started = new Set<string>();
  /** Backend session epoch the backend jobs in `started` belong to. */
  private startedEpoch = 0;
  /** Backend session epoch whose first settled sync has pruned the unlisted keys of the selection. */
  private prunedEpoch = 0;
  /** Aborted when the monitor stops: ends the chain and the pass in flight. */
  private session: AbortController | null = null;
  /** Aborted to cut the pass in flight short, so a changed selection applies at once. */
  private passWake: AbortController | null = null;
  private passing: Promise<void> | null = null;
  /** The latest pass of any run: a run that follows an ended one waits for it, so two passes never overlap. */
  private lastPass: Promise<void> = Promise.resolve();
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly directory: ChannelDirectory,
    private readonly detection: DetectionService,
    private readonly backend: BackendSyncStore,
    private readonly store: MonitorSelectionRepository,
  ) {}

  async onModuleInit(): Promise<void> {
    const saved = await this.store.load();
    if (saved) this.begin(saved, true);
  }

  /** The jobs are left to the detection module, which stops its own on shutdown. */
  async onModuleDestroy(): Promise<void> {
    await this.end(false);
  }

  get current(): MonitorSelection | null {
    return this.selection;
  }

  /** Starts monitoring, or changes what a running monitor watches; the change applies on the next pass, which runs at once. */
  begin(selection: MonitorSelection, restored = false): void {
    this.selection = selection;
    if (!restored) void this.store.store(selection);
    if (this.session) {
      this.logger.log(MonitorEvent.updated);
      this.wake();
      return;
    }
    this.session = new AbortController();
    this.started = new Set();
    // A stored login that has not synced since this start is a new session: its first sync prunes the restored keys.
    this.startedEpoch =
      restored && !this.backend.listsCurrent ? UNSYNCED_EPOCH : this.backend.epoch;
    this.prunedEpoch = this.startedEpoch;
    this.logger.log(MonitorEvent.started);
    this.schedule(this.session, 0);
  }

  /**
   * Stops monitoring and the jobs it started; an end that is already over does nothing. It does
   * not wait for a pass in flight: that pass stops what it starts once it sees the monitor is over.
   */
  async end(stopJobs = true): Promise<void> {
    const session = this.session;
    if (!session) {
      if (!stopJobs) return this.store.flush();
      // An operator stop also clears a saved selection that could not be restored.
      await this.store.store(null);
      return;
    }
    this.session = null;
    this.selection = null;
    session.abort();
    this.passWake?.abort();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const keys = [...this.started];
    this.started = new Set();
    // Cleared before the jobs stop, so a slow or failing stop cannot leave a monitor that comes back.
    if (stopJobs) {
      await this.store.store(null);
      await Promise.all(keys.map((key) => this.detection.stop(key)));
    } else {
      // A service shutdown keeps the file, so the next start restores the monitor.
      await this.store.flush();
    }
    this.logger.log(MonitorEvent.stopped);
  }

  private wake(): void {
    if (this.passing) this.passWake?.abort();
    else if (this.session) this.schedule(this.session, 0);
  }

  private schedule(session: AbortController, delayMs: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.tick(session), delayMs);
    this.timer.unref();
  }

  private async tick(session: AbortController): Promise<void> {
    await this.lastPass;
    if (session.signal.aborted) return;
    const wake = new AbortController();
    this.passWake = wake;
    const pass = this.pass(
      session.signal,
      AbortSignal.any([session.signal, wake.signal]),
      this.started,
    );
    this.lastPass = pass;
    this.passing = pass;
    await pass;
    if (this.passing === pass) this.passing = null;
    if (session.signal.aborted) return;
    this.schedule(session, wake.signal.aborted ? 0 : MONITOR_PASS_MS);
  }

  /**
   * One pass; whatever goes wrong in it is logged, because the next pass is the retry. `stopped`
   * ends with the monitor, `signal` also with a changed selection. `started` belongs to this
   * monitor run, so a pass that outlives it cannot touch the next run's set.
   */
  private async pass(
    stopped: AbortSignal,
    signal: AbortSignal,
    started: Set<string>,
  ): Promise<void> {
    try {
      if (!this.selection) return;
      const epoch = this.backend.epoch;
      // Read before the list too: a sync landing during the read must not vouch for an empty list.
      const settled = this.backend.channelsSettled;
      // Read before the list: a sync landing during the read would vouch for a list fetched before it.
      const listsCurrent = this.backend.listsCurrent;
      const newSession = epoch !== this.startedEpoch && listsCurrent;
      const pruneKeys = epoch !== this.prunedEpoch && listsCurrent && settled;
      const channels = await this.directory.channels();
      // A list read across an account switch may still hold the old account's channels; the next pass rereads it.
      if (signal.aborted || epoch !== this.backend.epoch) return;
      if (pruneKeys) {
        this.prunedEpoch = epoch;
        this.dropUnlistedKeys(channels);
      }
      const selection = this.selection;
      if (!selection) return;
      const wanted = selectChannels(channels, selection);
      if (newSession) await this.dropStaleBackendJobs(wanted, started);
      const diff = diffMonitor(wanted.keys(), started);
      // A list emptied by another account's push says nothing about what is gone until a sync lands.
      const stop = settled ? diff.stop : [];
      const { start } = diff;
      stop.push(...this.jobsOutside(settled ? wanted.keys() : selection.keys, stop));
      for (const key of stop) started.delete(key);
      await Promise.all(stop.map((key) => this.detection.stop(key)));
      let pause = false;
      for (const key of start) {
        if (pause && !(await abortableSleep(MONITOR_START_STAGGER_MS, signal))) return;
        if (signal.aborted) return;
        const channel = wanted.get(key);
        if (!channel) continue;
        pause = !(await this.startOne(channel, started, stopped));
      }
    } catch (error) {
      this.logger.error(`Monitor pass failed: ${safeErrorMessage(error)}`);
    }
  }

  /** The monitor owns every job while it runs: running jobs outside `keep` go, standalone ones too. Without a known `keep` (unsettled list, whole platforms) nothing goes. */
  private jobsOutside(keep: Iterable<string> | null, stopping: readonly string[]): string[] {
    if (!keep) return [];
    const kept = new Set(keep);
    return this.detection.activeKeys().filter((key) => !kept.has(key) && !stopping.includes(key));
  }

  /** A new backend session ended the jobs of the old one; forgetting them lets this pass start the channels that are still listed. */
  private async dropStaleBackendJobs(
    wanted: Map<string, Channel>,
    started: Set<string>,
  ): Promise<void> {
    this.startedEpoch = this.backend.epoch;
    const stale = [...wanted.values()].filter(
      ({ key, source }) => source === ShopSource.BACKEND && started.has(key),
    );
    for (const { key } of stale) started.delete(key);
    await Promise.all(stale.map(({ key }) => this.detection.stop(key)));
  }

  /** Keys the new session does not list would wait for an account that may never log in again, and keep counting meanwhile. */
  private dropUnlistedKeys(channels: readonly Channel[]): void {
    const keys = this.selection?.keys;
    if (!this.selection || !keys) return;
    const listed = new Set(channels.map(({ key }) => key));
    const kept = new Set([...keys].filter((key) => listed.has(key)));
    if (kept.size === keys.size) return;
    this.selection = { ...this.selection, keys: kept };
    void this.store.store(this.selection);
    this.logger.log(
      `${MonitorEvent.updated}: ${keys.size - kept.size} unlisted after a backend session change`,
    );
  }

  /** True when the channel needed no start: a job of its own was already running and is adopted. */
  private async startOne(
    channel: Channel,
    started: Set<string>,
    stopped: AbortSignal,
  ): Promise<boolean> {
    started.add(channel.key);
    if (this.detection.isActive(channel.key)) return true;
    try {
      await this.detection.startChannel(channel);
      // The monitor ended while the job was starting, after its stop pass took the list: stop it here.
      if (stopped.aborted) await this.detection.stop(channel.key);
    } catch (error) {
      started.delete(channel.key);
      this.logger.warn(`Cannot start ${channel.key}: ${safeErrorMessage(error)}`);
    }
    return false;
  }
}
