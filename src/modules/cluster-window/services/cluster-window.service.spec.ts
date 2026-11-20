import { Logger } from '@nestjs/common';

import { LiveStatus } from '../../../common/enums/live-status.enum';
import { DetectionStateStore } from '../../detection-state';
import { LayoutSettings, LayoutSettingsStore } from '../../settings';
import { DEFAULT_LAYOUT_SETTINGS } from '../../settings/constants/layout-settings.constants';
import { ClusterView, FromWindow, ToWindow } from '../models/cluster-window-messages';
import { ClusterWindowProcess } from './cluster-window.process';
import { ClusterWindowService } from './cluster-window.service';

/** A window helper that answers like the real one: ready at start, a handle for every tile. */
class FakeWindow implements ClusterWindowProcess {
  readonly sent: ToWindow[] = [];
  private nextWid = 1000;
  private listener: (message: FromWindow) => void = () => undefined;
  private exit: () => void = () => undefined;
  readonly exited = new Promise<void>((resolve) => (this.exit = resolve));
  answersTiles = true;

  send(message: ToWindow): void {
    this.sent.push(message);
    if (message.type === 'tile' && this.answersTiles) {
      queueMicrotask(() => this.emit({ type: 'wid', key: message.key, wid: ++this.nextWid }));
    }
  }
  onMessage(listener: (message: FromWindow) => void): void {
    this.listener = listener;
    queueMicrotask(() => this.emit({ type: 'ready' }));
  }
  emit(message: FromWindow): void {
    this.listener(message);
  }
  stop(): void {
    this.exit();
  }
  kill(): void {
    this.exit();
  }
  views(): ClusterView[] {
    return this.sent.filter((m): m is ClusterView => m.type === 'view');
  }
}

describe('ClusterWindowService', () => {
  let windows: FakeWindow[];
  let saved: LayoutSettings;
  let settings: { get: jest.Mock; update: jest.Mock };
  let detection: DetectionStateStore;
  let service: ClusterWindowService;

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    windows = [];
    saved = { ...DEFAULT_LAYOUT_SETTINGS, show_mpv: true };
    settings = {
      get: jest.fn(() => Promise.resolve(saved)),
      update: jest.fn((changes: Partial<LayoutSettings>) => {
        saved = { ...saved, ...changes };
        return Promise.resolve({ previous: saved, next: saved });
      }),
    };
    detection = new DetectionStateStore();
    service = new ClusterWindowService(
      () => {
        const window = new FakeWindow();
        windows.push(window);
        return window;
      },
      settings as unknown as LayoutSettingsStore,
      detection,
    );
  });
  afterEach(() => {
    service.onModuleDestroy();
    jest.restoreAllMocks();
  });

  const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

  it('starts one window for every tile and hands out each tile handle', async () => {
    const [a, b] = await Promise.all([
      service.videoWid('a', 'Shop A'),
      service.videoWid('b', 'Shop B'),
    ]);

    expect(windows).toHaveLength(1);
    expect(a).toEqual(expect.any(Number));
    expect(b).toEqual(expect.any(Number));
    expect(a).not.toBe(b);
  });

  it('shows the joined tiles, live first, and follows a live change', async () => {
    await service.videoWid('a', 'Shop A');
    await service.videoWid('b', 'Shop B');
    await settle();
    detection.update('b', { status: LiveStatus.LIVE });
    windows[0].emit({ type: 'size', width: 1000, height: 600 });
    await settle();

    const last = windows[0].views().at(-1);
    expect(last?.tiles.map((t) => [t.key, t.live])).toEqual([
      ['b', true],
      ['a', false],
    ]);
    expect(last?.show).toBe(true);
  });

  it('removes a released tile and hides the window once none is left', async () => {
    await service.videoWid('a', 'Shop A');
    service.release('a');
    await settle();

    expect(windows[0].sent).toContainEqual({ type: 'remove', key: 'a' });
    expect(windows[0].views().at(-1)).toMatchObject({ show: false, tiles: [] });
  });

  it('reports the client area for the layout grid only while the window runs', async () => {
    await service.videoWid('a', 'Shop A');
    windows[0].emit({ type: 'size', width: 1280, height: 700 });

    expect(service.clientSize()).toEqual({ width: 1280, height: 700 });
    windows[0].stop();
    await settle();
    expect(service.clientSize()).toBeNull();
  });

  it('saves the place the operator gives the window, and nothing when it did not change', async () => {
    await service.videoWid('a', 'Shop A');
    windows[0].emit({ type: 'geometry', x: 50, y: 60, width: 900, height: 700 });
    await settle();
    windows[0].emit({ type: 'geometry', x: 50, y: 60, width: 900, height: 700 });
    await settle();

    expect(settings.update).toHaveBeenCalledTimes(1);
    expect(settings.update).toHaveBeenCalledWith({ x: 50, y: 60, width: 900, height: 700 });
  });

  it('gives no handle when the window does not answer, so mpv opens its own window', async () => {
    jest.useFakeTimers();
    try {
      const asked = service.videoWid('a', 'Shop A');
      await jest.advanceTimersByTimeAsync(0);
      windows[0].answersTiles = false;
      const second = service.videoWid('b', 'Shop B');
      await jest.advanceTimersByTimeAsync(5_000);

      expect(await asked).toEqual(expect.any(Number));
      expect(await second).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('starts a new window after the old one exits', async () => {
    await service.videoWid('a', 'Shop A');
    windows[0].stop();
    await settle();

    expect(await service.videoWid('a', 'Shop A')).toEqual(expect.any(Number));
    expect(windows).toHaveLength(2);
  });

  it('keeps a tile while the player of a restarted job still holds it', async () => {
    const [first, second] = await Promise.all([
      service.videoWid('a', 'Shop A'),
      service.videoWid('a', 'Shop A'),
    ]);
    service.release('a');
    await settle();

    expect(first).toBe(second);
    expect(windows[0].sent).not.toContainEqual({ type: 'remove', key: 'a' });
    expect(
      windows[0]
        .views()
        .at(-1)
        ?.tiles.map((t) => t.key),
    ).toEqual(['a']);
    service.release('a');
    expect(windows[0].sent).toContainEqual({ type: 'remove', key: 'a' });
  });

  it('gives no handle when the window cannot be launched, and tries again next time', async () => {
    let fail = true;
    const launched: FakeWindow[] = [];
    const flaky = new ClusterWindowService(
      () => {
        if (fail) throw new Error('spawn EPERM');
        const window = new FakeWindow();
        launched.push(window);
        return window;
      },
      settings as unknown as LayoutSettingsStore,
      detection,
    );

    expect(await flaky.videoWid('a', 'Shop A')).toBeNull();
    fail = false;
    expect(await flaky.videoWid('a', 'Shop A')).toEqual(expect.any(Number));
    flaky.onModuleDestroy();
    expect(await flaky.videoWid('b', 'Shop B')).toBeNull();
    expect(launched).toHaveLength(1);
  });

  it('keeps the last client area while the window is minimized', async () => {
    await service.videoWid('a', 'Shop A');
    windows[0].emit({ type: 'size', width: 1280, height: 700 });
    windows[0].emit({ type: 'size', width: 0, height: 0 });

    expect(service.clientSize()).toEqual({ width: 1280, height: 700 });
  });

  it('does not save a place smaller than the settings allow, which would maximize the window', async () => {
    await service.videoWid('a', 'Shop A');
    windows[0].emit({ type: 'geometry', x: 50, y: 60, width: 150, height: 700 });
    await settle();

    expect(settings.update).not.toHaveBeenCalled();
  });
});
