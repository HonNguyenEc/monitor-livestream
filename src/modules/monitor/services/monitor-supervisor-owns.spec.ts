import { Platform } from '../../../common/enums/platform.enum';
import { ShopSource } from '../../../common/enums/shop-source.enum';
import { Channel } from '../../shops';
import { MONITOR_PASS_MS, MONITOR_START_STAGGER_MS } from '../constants/monitor.constants';
import { MonitorSelection } from '../models/monitor-selection.model';
import { MonitorSupervisor } from './monitor-supervisor';

const channel = (key: string, platform = Platform.TIKTOK): Channel => ({
  key,
  platform,
  source: ShopSource.MANUAL,
  channelId: null,
  label: key,
});
const A = channel('tiktok_a');
const B = channel('tiktok_b');
const SHOPEE = channel('shopee_a', Platform.SHOPEE);
const ALL_TIKTOK: MonitorSelection = { platforms: [Platform.TIKTOK], keys: null };

describe('MonitorSupervisor owns every running job', () => {
  let channels: Channel[];
  let running: Set<string>;
  let started: string[];
  let supervisor: MonitorSupervisor;
  let backend: { epoch: number; listsCurrent: boolean; channelsSettled: boolean };

  beforeEach(async () => {
    jest.useFakeTimers();
    channels = [A, B, SHOPEE];
    running = new Set();
    started = [];
    backend = { epoch: 1, listsCurrent: true, channelsSettled: true };
    supervisor = new MonitorSupervisor(
      { channels: jest.fn(() => Promise.resolve(channels)) } as never,
      {
        startChannel: jest.fn((c: Channel) => {
          running.add(c.key);
          started.push(c.key);
          return Promise.resolve();
        }),
        stop: jest.fn((key: string) => Promise.resolve(void running.delete(key))),
        isActive: jest.fn((key: string) => running.has(key)),
        activeKeys: jest.fn(() => [...running]),
      } as never,
      backend as never,
      {
        load: jest.fn(() => Promise.resolve(null)),
        store: jest.fn(() => Promise.resolve()),
      } as never,
    );
    await supervisor.onModuleInit();
  });
  afterEach(async () => {
    await supervisor.end();
    jest.useRealTimers();
  });

  const tick = (ms: number): Promise<void> => jest.advanceTimersByTimeAsync(ms);

  it('stops a standalone job outside the selection in the first pass, and keeps a wanted one', async () => {
    running.add('shopee_a');
    running.add('tiktok_a');

    supervisor.begin({ platforms: [Platform.TIKTOK], keys: new Set(['tiktok_a']) });
    await tick(0);

    expect([...running]).toEqual(['tiktok_a']);
    expect(started).toEqual([]);
  });

  it('stops a standalone job when the selection is updated without its key', async () => {
    supervisor.begin(ALL_TIKTOK);
    await tick(MONITOR_START_STAGGER_MS * 2);
    running.add('shopee_a');

    supervisor.begin({ platforms: [Platform.TIKTOK], keys: new Set(['tiktok_a']) });
    await tick(0);

    expect([...running]).toEqual(['tiktok_a']);
  });

  it('stops no job outside the selection while the list is unsettled and empty', async () => {
    backend.channelsSettled = false;
    channels = [];
    running.add('shopee_a');

    supervisor.begin(ALL_TIKTOK);
    await tick(MONITOR_PASS_MS);

    expect(running.has('shopee_a')).toBe(true);
  });

  it('stops a job outside a keyed selection even while the list is unsettled', async () => {
    backend.channelsSettled = false;
    channels = [];
    running.add('shopee_a');
    running.add('tiktok_a');

    supervisor.begin({ platforms: [Platform.TIKTOK], keys: new Set(['tiktok_a']) });
    await tick(0);

    expect([...running]).toEqual(['tiktok_a']);
  });

  it('leaves a job outside the selection alone once the monitor has stopped', async () => {
    supervisor.begin(ALL_TIKTOK);
    await tick(MONITOR_START_STAGGER_MS * 2);
    await supervisor.end();
    running.add('shopee_a');
    await tick(MONITOR_PASS_MS * 2);

    expect(running.has('shopee_a')).toBe(true);
  });

  it('stops a standalone job of another platform when the list is settled and keys is null', async () => {
    running.add('shopee_a');

    supervisor.begin(ALL_TIKTOK);
    await tick(0);

    expect(running.has('shopee_a')).toBe(false);
    expect(running.has('tiktok_a')).toBe(true);
  });
});
