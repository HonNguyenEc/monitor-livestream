import { Platform } from '../../../common/enums/platform.enum';
import { ShopSource } from '../../../common/enums/shop-source.enum';
import { DetectionControl } from '../../detection-state';
import { Channel } from '../../shops';
import { MONITOR_PASS_MS } from '../constants/monitor.constants';
import { MonitorSelection } from '../models/monitor-selection.model';
import { MonitorSupervisor } from './monitor-supervisor';

const local: Channel = {
  key: 'shopee_local',
  platform: Platform.SHOPEE,
  source: ShopSource.LOCAL,
  label: 'local',
};
const remote: Channel = { ...local, key: 'shopee_api_x', source: ShopSource.BACKEND };
const KEYED: MonitorSelection = {
  platforms: [Platform.SHOPEE],
  keys: new Set([local.key, remote.key]),
};

describe('MonitorSupervisor persistence', () => {
  let channels: Channel[];
  let backend: { epoch: number; listsCurrent: boolean };
  let saved: MonitorSelection | null;
  let store: { load: jest.Mock; store: jest.Mock; flush: jest.Mock };
  let supervisor: MonitorSupervisor;
  let control: DetectionControl;
  let running: Set<string>;
  let stop: jest.Mock;

  beforeEach(async () => {
    jest.useFakeTimers();
    channels = [local];
    running = new Set();
    stop = jest.fn((key: string) => Promise.resolve(void running.delete(key)));
    backend = { epoch: 0, listsCurrent: true };
    saved = KEYED;
    store = {
      load: jest.fn(() => Promise.resolve(saved)),
      store: jest.fn(() => Promise.resolve()),
      flush: jest.fn(() => Promise.resolve()),
    };
    control = new DetectionControl();
    supervisor = new MonitorSupervisor(
      { channels: jest.fn(() => Promise.resolve(channels)) } as never,
      {
        startChannel: jest.fn((c: Channel) => Promise.resolve(void running.add(c.key))),
        stop,
        isActive: jest.fn((key: string) => running.has(key)),
      } as never,
      control,
      backend as never,
      store as never,
    );
    await supervisor.onModuleInit();
  });
  afterEach(async () => {
    await supervisor.end(false);
    jest.useRealTimers();
  });

  const tick = (ms: number): Promise<void> => jest.advanceTimersByTimeAsync(ms);

  it('restores the saved selection, without saving it again', () => {
    expect(supervisor.current).toEqual(KEYED);
    expect(store.store).not.toHaveBeenCalled();
  });

  it('starts nothing when nothing was saved', async () => {
    saved = null;
    const fresh = new MonitorSupervisor(
      {} as never,
      {} as never,
      control,
      backend as never,
      store as never,
    );
    await fresh.onModuleInit();

    expect(fresh.current).toBeNull();
  });

  it('keeps a restored backend key while no session has arrived, and starts it once it is listed', async () => {
    await tick(0);
    await tick(MONITOR_PASS_MS * 2);
    expect(supervisor.current?.keys).toEqual(KEYED.keys);

    backend.epoch = 1;
    backend.listsCurrent = false;
    await tick(MONITOR_PASS_MS);
    expect(supervisor.current?.keys).toEqual(KEYED.keys);

    channels = [local, remote];
    backend.listsCurrent = true;
    await tick(MONITOR_PASS_MS);
    expect([...running].sort()).toEqual([remote.key, local.key]);
  });

  it('drops a restored key the stored session does not list, once its first sync landed', async () => {
    jest.clearAllMocks();
    backend = { epoch: 1, listsCurrent: false };
    const waiting = new MonitorSupervisor(
      { channels: jest.fn(() => Promise.resolve(channels)) } as never,
      { startChannel: jest.fn(), stop: jest.fn(), isActive: jest.fn(() => true) } as never,
      control,
      backend as never,
      store as never,
    );
    await waiting.onModuleInit();
    await tick(MONITOR_PASS_MS);
    expect(waiting.current?.keys).toEqual(KEYED.keys);

    backend.listsCurrent = true;
    await tick(MONITOR_PASS_MS);

    expect(waiting.current?.keys).toEqual(new Set([local.key]));
    expect(store.store).toHaveBeenCalledWith({ ...KEYED, keys: new Set([local.key]) });
    await waiting.end(false);
  });

  it('saves a start, a rename and the end; a shutdown keeps the file', async () => {
    const next = { platforms: [Platform.SHOPEE], keys: new Set([local.key]) };
    supervisor.begin(next);
    expect(store.store).toHaveBeenLastCalledWith(next);

    await control.rename(local.key, 'shopee_new');
    expect(store.store).toHaveBeenLastCalledWith({ ...next, keys: new Set(['shopee_new']) });

    store.store.mockClear();
    await supervisor.end(false);
    expect(store.store).not.toHaveBeenCalled();

    supervisor.begin(next);
    await supervisor.end();
    expect(store.store).toHaveBeenLastCalledWith(null);
  });

  it('a stop clears a saved selection that was not restored', async () => {
    await supervisor.end(false);
    store.store.mockClear();

    await supervisor.end();

    expect(store.store).toHaveBeenCalledWith(null);
  });

  it('a shutdown waits for pending saves and keeps the file', async () => {
    await supervisor.end(false);

    expect(store.flush).toHaveBeenCalled();
    expect(store.store).not.toHaveBeenCalledWith(null);
  });

  it('a stop clears the saved selection before it waits for the jobs to stop', async () => {
    const order: string[] = [];
    store.store.mockImplementation(() => Promise.resolve(void order.push('save')));
    stop.mockImplementation(() => Promise.resolve(void order.push('stop')));
    channels = [local];
    await tick(MONITOR_PASS_MS);

    await supervisor.end();

    expect(order).toEqual(['save', 'stop']);
  });
});
