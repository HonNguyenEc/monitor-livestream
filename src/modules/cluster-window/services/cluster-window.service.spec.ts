import { Logger } from '@nestjs/common';

import { liveKind } from '../../../common/live-kind/live-kind';
import { LiveStatus } from '../../../common/enums/live-status.enum';
import { ReasonCode } from '../../../common/enums/reason-code.enum';
import { BackendSyncStore } from '../../backend';
import { DetectionStateStore } from '../../detection-state';
import { LayoutSettings, LayoutSettingsStore } from '../../settings';
import { DEFAULT_LAYOUT_SETTINGS } from '../../settings/constants/layout-settings.constants';
import {
  ClusterLevels,
  ClusterView,
  FromWindow,
  ToWindow,
} from '../models/cluster-window-messages';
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

/** Brand `on-air` has a schedule on air. */
const BACKEND = {
  liveKind: (brandId: string | undefined, title: string | null) =>
    liveKind(brandId === 'on-air', title),
} as unknown as BackendSyncStore;

describe('ClusterWindowService', () => {
  let windows: FakeWindow[];
  let saved: LayoutSettings;
  let settings: { get: jest.Mock; read: jest.Mock; update: jest.Mock };
  let detection: DetectionStateStore;
  let service: ClusterWindowService;

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    windows = [];
    saved = { ...DEFAULT_LAYOUT_SETTINGS, show_mpv: true };
    settings = {
      get: jest.fn(() => Promise.resolve(saved)),
      read: jest.fn(() => Promise.resolve(saved)),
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
      BACKEND,
    );
  });
  afterEach(() => {
    service.onModuleDestroy();
    jest.restoreAllMocks();
  });

  const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
  /** A job joins and its shown mpv asks for the tile handle. */
  const shown = (key: string, label: string): Promise<number | null> => {
    service.join(key, label);
    return service.videoWid(key);
  };

  it('opens the window for a channel whose job waits, with a "chờ live" tile', async () => {
    service.join('a', 'Shop A');
    await settle();
    await settle();

    expect(windows).toHaveLength(1);
    expect(windows[0].sent).toContainEqual({ type: 'tile', key: 'a' });
    expect(windows[0].views().at(-1)).toMatchObject({
      show: true,
      tiles: [{ key: 'a', live: false, caption: expect.stringContaining('chờ live') }],
    });
  });

  it('badges a tile from the schedule of its brand, else from the title of its live', async () => {
    service.join('a', 'Shop A', 'on-air');
    service.join('b', 'Shop B');
    service.join('c', 'Shop C');
    detection.update('b', { title: 'Lix Livestream 23.11' });
    await settle();
    await settle();

    expect(windows[0].views().at(-1)?.tiles).toMatchObject([
      { key: 'a', badge: 'AI', badge_ai: true },
      { key: 'b', badge: 'Người', badge_ai: false },
      { key: 'c', badge: '', badge_ai: false },
    ]);
  });

  it('opens no window for a joined channel while the settings do not show mpv', async () => {
    saved = { ...saved, show_mpv: false };
    service.join('a', 'Shop A');
    await settle();
    await settle();

    expect(windows).toEqual([]);
  });

  it('gives no handle to a channel whose job did not join', async () => {
    expect(await service.videoWid('a')).toBeNull();
    expect(windows).toEqual([]);
  });

  it('stops a window that becomes ready after the service was destroyed', async () => {
    service.join('tiktok_a', 'A');
    const asked = service.videoWid('tiktok_a');
    service.onModuleDestroy();

    expect(await asked).toBeNull();
    expect(windows).toHaveLength(1);
    await windows[0].exited;
    expect(windows[0].views()).toEqual([]);
  });

  it('keeps the window as it is while the settings file cannot be read', async () => {
    await shown('tiktok_a', 'A');
    await settle();
    const before = windows[0].views().length;
    settings.read.mockResolvedValue(null);
    saved = { ...saved, gap: 20 };

    service.leave('tiktok_a');
    await settle();

    expect(windows[0].views()).toHaveLength(before);
  });

  it('starts one window for every tile and hands out each tile handle', async () => {
    const [a, b] = await Promise.all([shown('a', 'Shop A'), shown('b', 'Shop B')]);

    expect(windows).toHaveLength(1);
    expect(a).toEqual(expect.any(Number));
    expect(b).toEqual(expect.any(Number));
    expect(a).not.toBe(b);
  });

  it('shows the joined tiles, live first, and follows a live change', async () => {
    await shown('a', 'Shop A');
    await shown('b', 'Shop B');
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

  it('does not draw a live without a stream as a live tile', async () => {
    await shown('a', 'Shop A');
    await settle();
    detection.update('a', { status: LiveStatus.LIVE, reasonCode: ReasonCode.COOKIE_MISSING });
    windows[0].emit({ type: 'size', width: 1000, height: 600 });
    await settle();

    expect(
      windows[0]
        .views()
        .at(-1)
        ?.tiles.map((t) => [t.key, t.live]),
    ).toEqual([['a', false]]);
  });

  it('removes the tile of a channel whose job left and hides the window once none is left', async () => {
    await shown('a', 'Shop A');
    service.leave('a');
    await settle();

    expect(windows[0].sent).toContainEqual({ type: 'remove', key: 'a' });
    expect(windows[0].views().at(-1)).toMatchObject({ show: false, tiles: [] });
  });

  it('reports the client area for the layout grid only while the window runs', async () => {
    await shown('a', 'Shop A');
    windows[0].emit({ type: 'size', width: 1280, height: 700 });

    expect(service.clientSize()).toEqual({ width: 1280, height: 700 });
    windows[0].stop();
    await settle();
    expect(service.clientSize()).toBeNull();
  });

  it('saves the place the operator gives the window, and nothing when it did not change', async () => {
    await shown('a', 'Shop A');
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
      const asked = shown('a', 'Shop A');
      await jest.advanceTimersByTimeAsync(0);
      windows[0].answersTiles = false;
      const second = shown('b', 'Shop B');
      await jest.advanceTimersByTimeAsync(5_000);

      expect(await asked).toEqual(expect.any(Number));
      expect(await second).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('asks again for a tile whose handle timed out once', async () => {
    jest.useFakeTimers();
    try {
      void shown('a', 'Shop A');
      await jest.advanceTimersByTimeAsync(0);
      windows[0].answersTiles = false;
      const first = shown('b', 'Shop B');
      await jest.advanceTimersByTimeAsync(5_000);
      expect(await first).toBeNull();
      windows[0].answersTiles = true;

      const retry = service.videoWid('b');
      await jest.advanceTimersByTimeAsync(0);

      expect(await retry).toEqual(expect.any(Number));
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps the answer of a newer ask when an older ask for the same key times out', async () => {
    jest.useFakeTimers();
    try {
      void shown('a', 'Shop A');
      await jest.advanceTimersByTimeAsync(0);
      windows[0].answersTiles = false;
      const old = shown('b', 'Shop B');
      await jest.advanceTimersByTimeAsync(1_000);
      service.leave('b');
      const rejoined = shown('b', 'Shop B');
      await jest.advanceTimersByTimeAsync(4_000);
      expect(await old).toBeNull();
      expect(windows[0].sent.filter((m) => m.type === 'remove')).toEqual([
        { type: 'remove', key: 'b' },
      ]);

      windows[0].emit({ type: 'wid', key: 'b', wid: 4242 });
      await jest.advanceTimersByTimeAsync(1_000);

      expect(await rejoined).toBe(4242);
    } finally {
      jest.useRealTimers();
    }
  });

  it('removes the tile whose handle came too late for a channel that already left', async () => {
    jest.useFakeTimers();
    try {
      void shown('a', 'Shop A');
      await jest.advanceTimersByTimeAsync(0);
      windows[0].answersTiles = false;
      service.join('b', 'Shop B');
      await jest.advanceTimersByTimeAsync(1_000);
      expect(windows[0].sent).toContainEqual({ type: 'tile', key: 'b' });
      service.leave('b');
      const removes = (): ToWindow[] => windows[0].sent.filter((m) => m.type === 'remove');
      const beforeTimeout = removes().length;

      await jest.advanceTimersByTimeAsync(5_000);

      expect(removes().slice(beforeTimeout)).toEqual([{ type: 'remove', key: 'b' }]);
    } finally {
      jest.useRealTimers();
    }
  });

  it('starts a new window after the old one exits', async () => {
    await shown('a', 'Shop A');
    windows[0].stop();
    await settle();

    expect(await shown('a', 'Shop A')).toEqual(expect.any(Number));
    expect(windows).toHaveLength(2);
  });

  it('keeps a tile while the old job of a restarted channel has not left yet', async () => {
    const first = await shown('a', 'Shop A');
    const second = await shown('a', 'Shop A');
    service.leave('a');
    await settle();

    expect(first).toBe(second);
    expect(windows[0].sent).not.toContainEqual({ type: 'remove', key: 'a' });
    expect(
      windows[0]
        .views()
        .at(-1)
        ?.tiles.map((t) => t.key),
    ).toEqual(['a']);
    service.leave('a');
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
      BACKEND,
    );

    flaky.join('a', 'Shop A');
    expect(await flaky.videoWid('a')).toBeNull();
    fail = false;
    expect(await flaky.videoWid('a')).toEqual(expect.any(Number));
    flaky.onModuleDestroy();
    flaky.join('b', 'Shop B');
    expect(await flaky.videoWid('b')).toBeNull();
    expect(launched).toHaveLength(1);
  });

  it('keeps the last client area while the window is minimized', async () => {
    await shown('a', 'Shop A');
    windows[0].emit({ type: 'size', width: 1280, height: 700 });
    windows[0].emit({ type: 'size', width: 0, height: 0 });

    expect(service.clientSize()).toEqual({ width: 1280, height: 700 });
  });

  it('does not save a place smaller than the settings allow, which would maximize the window', async () => {
    await shown('a', 'Shop A');
    windows[0].emit({ type: 'geometry', x: 50, y: 60, width: 150, height: 700 });
    await settle();

    expect(settings.update).not.toHaveBeenCalled();
  });

  describe('tile meters', () => {
    beforeEach(() =>
      jest.useFakeTimers({ doNotFake: ['setImmediate', 'queueMicrotask', 'nextTick'] }),
    );
    afterEach(() => jest.useRealTimers());

    const levels = (): ClusterLevels[] =>
      windows[0].sent.filter((m): m is ClusterLevels => m.type === 'levels');

    it('sends the meters of reporting tiles every 100 ms; a tile without a level is left out', async () => {
      await shown('a', 'Shop A');
      await shown('b', 'Shop B');
      service.meter('a', -6);
      jest.advanceTimersByTime(100);

      expect(levels().at(-1)).toEqual({ type: 'levels', levels: { a: [90, 90] } });
    });

    it('lets the level fall at the decay rate while the peak line holds', async () => {
      await shown('a', 'Shop A');
      service.meter('a', 0);
      jest.advanceTimersByTime(100);
      service.meter('a', -60);
      jest.advanceTimersByTime(100);

      expect(levels().at(-1)?.levels.a).toEqual([98, 100]);
    });

    it('sends nothing while no height changes', async () => {
      await shown('a', 'Shop A');
      service.meter('a', -6);
      jest.advanceTimersByTime(100);
      const sent = levels().length;
      jest.advanceTimersByTime(500);

      expect(levels()).toHaveLength(sent);
    });

    it('empties a tile on null or when it leaves, and ignores a channel without a tile', async () => {
      await shown('a', 'Shop A');
      await shown('b', 'Shop B');
      service.meter('a', -6);
      service.meter('b', -6);
      service.meter('ghost', -6);
      jest.advanceTimersByTime(100);
      expect(Object.keys(levels().at(-1)?.levels ?? {})).toEqual(['a', 'b']);

      service.meter('a', null);
      service.leave('b');
      jest.advanceTimersByTime(100);
      expect(levels().at(-1)?.levels).toEqual({});
    });
  });
});
