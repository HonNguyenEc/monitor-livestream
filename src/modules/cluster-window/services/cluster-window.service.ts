import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';

import { settleWithin } from '../../../common/concurrency/settle-within';
import { LiveStatus } from '../../../common/enums/live-status.enum';
import { safeErrorMessage } from '../../../common/utils/safe-error-message';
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
import { FromWindow } from '../models/cluster-window-messages';
import { clusterView } from '../utils/cluster-view';
import {
  CLUSTER_WINDOW_LAUNCHER,
  ClusterWindowLauncher,
  ClusterWindowProcess,
} from './cluster-window.process';

interface Size {
  width: number;
  height: number;
}

/**
 * `MpvLayout` and `ContainerWindow` of mpv_layout.py: one desktop window that holds every shown mpv
 * as a grid tile. A channel joins when its mpv asks for a tile and leaves when that mpv stops; the
 * window follows the live states and the layout settings, and a move or resize by the operator is
 * saved as the window's place.
 */
@Injectable()
export class ClusterWindowService implements OnModuleDestroy {
  private readonly logger = new Logger(ClusterWindowService.name);
  private starting: Promise<ClusterWindowProcess | null> | null = null;
  private window: ClusterWindowProcess | null = null;
  /** Joined tiles in join order. A restarted job's player can ask before the old one released, so a tile counts its holders. */
  private readonly joined = new Map<string, { label: string; holders: number }>();
  private readonly asking = new Map<string, Promise<number | null>>();
  private readonly answers = new Map<string, (wid: number) => void>();
  private size: Size | null = null;
  private lastView = '';
  private timer: NodeJS.Timeout | undefined;
  private destroyed = false;

  constructor(
    @Inject(CLUSTER_WINDOW_LAUNCHER) private readonly launch: ClusterWindowLauncher,
    private readonly settings: LayoutSettingsStore,
    private readonly detection: DetectionStateStore,
  ) {}

  /** The handle mpv draws into for this channel (`--wid`); null when the window cannot be had, and mpv then opens its own. Each handle given out needs one `release`. */
  async videoWid(key: string, label: string): Promise<number | null> {
    if (this.destroyed) return null;
    const starting = (this.starting ??= this.start());
    const window = await starting;
    if (!window) {
      // The next shown player tries again.
      if (this.starting === starting) this.starting = null;
      return null;
    }
    if (this.destroyed) return null;
    let asking = this.asking.get(key);
    if (!asking) {
      asking = this.ask(window, key).finally(() => this.asking.delete(key));
      this.asking.set(key, asking);
    }
    const wid = await asking;
    if (wid === null || this.window !== window) return null;
    this.joined.set(key, { label, holders: (this.joined.get(key)?.holders ?? 0) + 1 });
    void this.sync();
    return wid;
  }

  /** A player that got a handle stopped; the tile goes once no player holds it. */
  release(key: string): void {
    const tile = this.joined.get(key);
    if (!tile) return;
    if (tile.holders > 1) {
      tile.holders -= 1;
      return;
    }
    this.joined.delete(key);
    this.window?.send({ type: 'remove', key });
    void this.sync();
  }

  /** The window's client area while it runs and has reported one; the layout grid is sized on it, as in Python. */
  clientSize(): Size | null {
    return this.window ? this.size : null;
  }

  onModuleDestroy(): void {
    this.destroyed = true;
    clearInterval(this.timer);
    const window = this.window;
    // Cleared first, so the exit that follows is not reported as a crash.
    this.window = null;
    window?.stop();
  }

  private async ask(window: ClusterWindowProcess, key: string): Promise<number | null> {
    const answer = new Promise<number>((resolve) => this.answers.set(key, resolve));
    window.send({ type: 'tile', key });
    const wid = await settleWithin(answer, CLUSTER_WINDOW_WID_TIMEOUT_MS, null);
    this.answers.delete(key);
    if (wid === null) {
      // A late answer would leave a tile nobody holds.
      if (!this.joined.has(key)) window.send({ type: 'remove', key });
      this.logger.warn(`The mpv window gave no tile for ${key}; its mpv opens its own window`);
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
    this.window = window;
    this.timer = setInterval(() => void this.sync(), CLUSTER_WINDOW_SYNC_MS);
    return window;
  }

  private ended(window: ClusterWindowProcess): void {
    if (this.window !== window) return;
    this.logger.warn('The mpv window exited; it starts again with the next shown player');
    clearInterval(this.timer);
    this.window = null;
    this.starting = null;
    this.size = null;
    this.lastView = '';
    this.joined.clear();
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
      const settings = await this.settings.get();
      if (this.window !== window) return;
      const joined = [...this.joined].map(([key, { label }]) => ({
        key,
        label,
        live: this.detection.get(key).status === LiveStatus.LIVE,
      }));
      const view = clusterView(joined, settings, this.size ?? fallbackSize(settings));
      const text = JSON.stringify(view);
      if (text === this.lastView) return;
      this.lastView = text;
      window.send(view);
    } catch (error) {
      this.logger.warn(`Cannot update the mpv window: ${safeErrorMessage(error)}`);
    }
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
