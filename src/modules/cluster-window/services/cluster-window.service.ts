import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';

import { settleWithin } from '../../../common/concurrency/settle-within';
import { LiveStatus } from '../../../common/enums/live-status.enum';
import { safeErrorMessage } from '../../../common/utils/safe-error-message';
import { BackendSyncStore } from '../../backend';
import { DetectionStateStore } from '../../detection-state';
import {
  LayoutSettings,
  LayoutSettingsStore,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
} from '../../settings';
import {
  CLUSTER_WINDOW_READY_TIMEOUT_MS,
  CLUSTER_WINDOW_SYNC_MS,
  CLUSTER_WINDOW_WID_TIMEOUT_MS,
  FALLBACK_CLIENT_SIZE,
} from '../constants/cluster-window.constants';
import { TILE_METER_SEND_MS } from '../constants/tile-meter.constants';
import { ClusterLevels, FromWindow } from '../models/cluster-window-messages';
import { clusterView, wantsWindow } from '../utils/cluster-view';
import { EMPTY_TILE_METER, meterPercent, stepTileMeter, TileMeter } from '../utils/tile-meter';
import {
  CLUSTER_WINDOW_LAUNCHER,
  ClusterWindowLauncher,
  ClusterWindowProcess,
} from './cluster-window.process';

interface Size {
  width: number;
  height: number;
}

interface Tile {
  label: string;
  /** Backend brand of the channel, for its schedule; undefined for a local channel. */
  brandId: string | undefined;
  holders: number;
  /** The tile's handle once the window was asked for it; null until then, after the window restarts and after an unanswered ask. */
  wid: Promise<number | null> | null;
  /** The window failed to answer for it once; later retries are not logged again. */
  warned: boolean;
}

/**
 * `MpvLayout` and `ContainerWindow` of mpv_layout.py: one desktop window with a grid tile for every
 * channel whose job runs, "○ chờ live" until its mpv draws into it. A channel joins when its job
 * starts and leaves when the job ends; the window follows the live states and the layout settings,
 * and a move or resize by the operator is saved as the window's place.
 */
@Injectable()
export class ClusterWindowService implements OnModuleDestroy {
  private readonly logger = new Logger(ClusterWindowService.name);
  private starting: Promise<ClusterWindowProcess | null> | null = null;
  private window: ClusterWindowProcess | null = null;
  /** Joined tiles in join order. A restarted job can join before the old one has left, so a tile counts its holders. */
  private readonly joined = new Map<string, Tile>();
  private readonly answers = new Map<string, (wid: number) => void>();
  private size: Size | null = null;
  private lastView = '';
  private timer: NodeJS.Timeout | undefined;
  private destroyed = false;
  /** The newest audio peak (dBFS) of each joined tile whose player reports one. */
  private readonly peaks = new Map<string, number>();
  private readonly meters = new Map<string, TileMeter>();
  private lastLevels = '';
  private lastMeterAt = 0;
  private meterTimer: NodeJS.Timeout | undefined;

  constructor(
    @Inject(CLUSTER_WINDOW_LAUNCHER) private readonly launch: ClusterWindowLauncher,
    private readonly settings: LayoutSettingsStore,
    private readonly detection: DetectionStateStore,
    private readonly backend: BackendSyncStore,
  ) {}

  /** A channel's job started; it gets a tile, and the window opens if the settings show it. Each join needs one `leave`. */
  join(key: string, label: string, brandId?: string): void {
    const tile = this.joined.get(key);
    if (tile) {
      tile.holders += 1;
      return;
    }
    this.joined.set(key, { label, brandId, holders: 1, wid: null, warned: false });
    void this.open();
  }

  /** A channel's job ended; the tile goes once no job holds it. */
  leave(key: string): void {
    const tile = this.joined.get(key);
    if (!tile) return;
    if (tile.holders > 1) {
      tile.holders -= 1;
      return;
    }
    this.joined.delete(key);
    this.meter(key, null);
    if (tile.wid) this.window?.send({ type: 'remove', key });
    void this.sync();
  }

  /** A drawing player's newest audio peak in dBFS; null when it has none, which empties its tile meter. */
  meter(key: string, peakDb: number | null): void {
    if (peakDb === null || !this.joined.has(key)) {
      this.peaks.delete(key);
      this.meters.delete(key);
      return;
    }
    this.peaks.set(key, peakDb);
  }

  /** The handle a joined channel's mpv draws into (`--wid`); null when the window or the tile cannot be had, and mpv then opens its own. */
  async videoWid(key: string): Promise<number | null> {
    const tile = this.joined.get(key);
    if (this.destroyed || !tile) return null;
    const window = await this.ensureWindow();
    if (!window || this.window !== window || this.joined.get(key) !== tile) return null;
    tile.wid ??= this.ask(window, key, tile);
    const wid = await tile.wid;
    return this.window === window && this.joined.get(key) === tile ? wid : null;
  }

  /** The window's client area while it runs and has reported one; the layout grid is sized on it, as in Python. */
  clientSize(): Size | null {
    return this.window ? this.size : null;
  }

  onModuleDestroy(): void {
    this.destroyed = true;
    clearInterval(this.timer);
    clearInterval(this.meterTimer);
    const window = this.window;
    // Cleared first, so the exit that follows is not reported as a crash.
    this.window = null;
    window?.stop();
  }

  /** Opens the window for the joined tiles once the settings would show it; otherwise it waits for a shown player. */
  private async open(): Promise<void> {
    if (this.window || this.destroyed) {
      void this.sync();
      return;
    }
    const settings = await this.settings.read();
    if (settings && wantsWindow(settings) && (await this.ensureWindow())) void this.sync();
  }

  private async ensureWindow(): Promise<ClusterWindowProcess | null> {
    if (this.destroyed) return null;
    const starting = (this.starting ??= this.start());
    const window = await starting;
    // The next join or shown player tries again.
    if (!window && this.starting === starting) this.starting = null;
    return window;
  }

  private async ask(window: ClusterWindowProcess, key: string, tile: Tile): Promise<number | null> {
    let resolve: (wid: number) => void = () => undefined;
    const answer = new Promise<number>((done) => (resolve = done));
    this.answers.set(key, resolve);
    window.send({ type: 'tile', key });
    const wid = await settleWithin(answer, CLUSTER_WINDOW_WID_TIMEOUT_MS, null);
    // A rejoined channel may have asked again meanwhile; its resolver must stay.
    if (this.answers.get(key) === resolve) this.answers.delete(key);
    if (wid === null) {
      // A late answer would leave a tile nobody holds.
      if (!this.joined.has(key)) window.send({ type: 'remove', key });
      // The next sync or mpv launch asks again; the window answers at once for a tile it already has.
      if (this.window === window && this.joined.get(key) === tile) tile.wid = null;
      if (!tile.warned) {
        tile.warned = true;
        this.logger.warn(`The mpv window gave no tile for ${key}; its mpv opens its own window`);
      }
    }
    return wid;
  }

  private async start(): Promise<ClusterWindowProcess | null> {
    let window: ClusterWindowProcess;
    try {
      window = this.launch();
    } catch (error) {
      this.logger.warn(`Cannot start the mpv window: ${safeErrorMessage(error)}`);
      return null;
    }
    let markReady: (ready: boolean) => void = () => undefined;
    const ready = new Promise<boolean>((resolve) => (markReady = resolve));
    window.onMessage((message) =>
      message.type === 'ready' ? markReady(true) : this.handle(message),
    );
    void window.exited.then(() => {
      markReady(false);
      this.ended(window);
    });
    if (!(await settleWithin(ready, CLUSTER_WINDOW_READY_TIMEOUT_MS, false))) {
      this.logger.warn('The mpv window did not start; shown players open their own windows');
      window.kill();
      return null;
    }
    if (this.destroyed) {
      window.stop();
      return null;
    }
    this.window = window;
    this.timer = setInterval(() => void this.sync(), CLUSTER_WINDOW_SYNC_MS);
    this.lastMeterAt = Date.now();
    this.meterTimer = setInterval(() => this.sendLevels(), TILE_METER_SEND_MS);
    return window;
  }

  private ended(window: ClusterWindowProcess): void {
    if (this.window !== window) return;
    this.logger.warn('The mpv window exited; it starts again with the next shown player');
    clearInterval(this.timer);
    clearInterval(this.meterTimer);
    this.window = null;
    this.starting = null;
    this.size = null;
    this.lastView = '';
    this.lastLevels = '';
    this.meters.clear();
    // The jobs still run; a new window asks for their tiles again.
    for (const tile of this.joined.values()) tile.wid = null;
  }

  private handle(message: FromWindow): void {
    switch (message.type) {
      case 'wid':
        this.answers.get(message.key)?.(message.wid);
        break;
      case 'size':
        if (message.width > 0 && message.height > 0) {
          this.size = { width: message.width, height: message.height };
          void this.sync();
        }
        break;
      case 'geometry':
        void this.remember(message);
        break;
      case 'error':
        this.logger.warn(`The mpv window failed a request: ${message.message}`);
        break;
    }
  }

  private async sync(): Promise<void> {
    const window = this.window;
    if (!window) return;
    try {
      // An unreadable file would turn the window into the defaults (maximized) and that place would then be saved.
      const settings = await this.settings.read();
      if (!settings || this.window !== window) return;
      // A waiting channel needs its tile in the window too, before any mpv draws into it.
      for (const [key, tile] of this.joined) tile.wid ??= this.ask(window, key, tile);
      const joined = [...this.joined].map(([key, { label, brandId }]) => {
        const { status, title, reasonCode } = this.detection.get(key);
        const { kind } = this.backend.liveKind(brandId, title);
        // A live with a reason has no stream here (cookie needed), so there is nothing to draw.
        return { key, label, live: status === LiveStatus.LIVE && reasonCode === null, kind };
      });
      const view = clusterView(joined, settings, this.size ?? fallbackSize(settings));
      const text = JSON.stringify(view);
      if (text === this.lastView) return;
      this.lastView = text;
      window.send(view);
    } catch (error) {
      this.logger.warn(`Cannot update the mpv window: ${safeErrorMessage(error)}`);
    }
  }

  /** Steps every reporting tile's meter by the time since the last send; sends only when a height changed. */
  private sendLevels(): void {
    const window = this.window;
    if (!window) return;
    const now = Date.now();
    const dtMs = now - this.lastMeterAt;
    this.lastMeterAt = now;
    const levels: ClusterLevels['levels'] = {};
    for (const [key, peakDb] of this.peaks) {
      const meter = stepTileMeter(this.meters.get(key) ?? EMPTY_TILE_METER, peakDb, dtMs);
      this.meters.set(key, meter);
      levels[key] = [meterPercent(meter.levelDb), meterPercent(meter.holdDb)];
    }
    const text = JSON.stringify(levels);
    if (text === this.lastLevels) return;
    this.lastLevels = text;
    window.send({ type: 'levels', levels });
  }

  /** `remember_geometry`: the place the operator gave the window, all 0 when maximized. */
  private async remember(
    place: Pick<LayoutSettings, 'x' | 'y' | 'width' | 'height'>,
  ): Promise<void> {
    // The settings turn a size under the minimum into "maximized", which would then maximize the window.
    const tooSmall =
      place.width > 0 && (place.width < MIN_WINDOW_WIDTH || place.height < MIN_WINDOW_HEIGHT);
    if (tooSmall) return;
    try {
      const { x, y, width, height } = await this.settings.get();
      if (x === place.x && y === place.y && width === place.width && height === place.height)
        return;
      await this.settings.update({
        x: place.x,
        y: place.y,
        width: place.width,
        height: place.height,
      });
    } catch (error) {
      this.logger.warn(`Cannot save the mpv window place: ${safeErrorMessage(error)}`);
    }
  }
}

function fallbackSize({ width, height }: LayoutSettings): Size {
  return width && height ? { width, height } : FALLBACK_CLIENT_SIZE;
}
