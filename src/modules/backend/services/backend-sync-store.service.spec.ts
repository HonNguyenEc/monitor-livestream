import { FakeLoginState } from '../../../../test/helpers/fake-login-state';
import { BackendSchedule } from '../models/backend-schedule.model';
import { BackendSessionInfo } from '../models/backend-session-info.model';
import { BackendSyncStore } from './backend-sync-store.service';
import { fakeChannelCache, noChannelCache } from '../../../../test/helpers/fake-channel-cache';
import { Platform } from '../../../common/enums/platform.enum';
import { ShopSource } from '../../../common/enums/shop-source.enum';
import { BackendChannel } from '../models/backend-channel.model';

const NOW = Date.parse('2026-01-15T10:30:00+07:00');

function row(scheduleId: string, scheduledAt: string): BackendSchedule {
  return {
    scheduleId,
    platform: 'shopee',
    sessionId: scheduleId,
    scheduledAt,
    expectedEndAt: '2026-01-15T12:00:00+07:00',
    status: null,
    statusLabel: null,
    scheduleStatus: 'scheduled',
  };
}

function info(scheduleId: string | null): BackendSessionInfo {
  return {
    sessionId: '•••1234',
    shopeeStatus: 1,
    isLive: true,
    title: null,
    shareUrl: null,
    expiresAt: null,
    source: 'x',
    scheduleId,
    checkedAt: 'now',
  };
}

describe('BackendSyncStore', () => {
  let session: FakeLoginState;
  let store: BackendSyncStore;

  beforeEach(() => {
    session = new FakeLoginState();
    store = new BackendSyncStore(session, noChannelCache);
    store.setBoard(
      new Map([
        [
          'b1',
          [row('early', '2026-01-15T10:00:00+07:00'), row('late', '2026-01-15T10:20:00+07:00')],
        ],
      ]),
    );
  });

  it('prefers the on-air schedule whose session was last found live', () => {
    expect(store.onAirSchedule('b1', NOW)?.scheduleId).toBe('late');

    store.setSession('b1', info('early'));

    expect(store.onAirSchedule('b1', NOW)?.scheduleId).toBe('early');
  });

  it('has no on-air schedule outside the window or for another brand', () => {
    expect(store.onAirSchedule('b1', NOW + 24 * 3600_000)).toBeNull();
    expect(store.onAirSchedule('other', NOW)).toBeNull();
  });

  it('reports the epoch of the login', () => {
    const before = store.epoch;

    session.relogin();

    expect(store.epoch).toBe(before + 1);
  });

  it('counts brands and schedules', () => {
    store.setBrands([{ id: 'b1', name: 'One' }]);

    expect(store.status).toMatchObject({ brands: 1, schedules: 2 });
  });

  it('keeps the error after the login ended, with no counts', () => {
    store.setBrands([{ id: 'b1', name: 'One' }]);
    store.setError('why');

    session.connected = false;

    expect(store.status).toEqual({ syncedAt: null, error: 'why', brands: 0, schedules: 0 });
    expect(store.sessionOf('b1')).toBeNull();
  });

  it('forgets everything on clear', () => {
    store.setBrands([{ id: 'b1', name: 'One' }]);
    store.setSession('b1', info(null));

    store.clear();

    expect(store.brands).toEqual([]);
    expect(store.schedulesOf('b1')).toEqual([]);
    expect(store.sessionOf('b1')).toBeNull();
  });

  it('calls the lists current only after a sync of the current login, or without a login', () => {
    expect(store.listsCurrent).toBe(false);
    store.markSynced('now');
    expect(store.listsCurrent).toBe(true);

    session.relogin();
    expect(store.listsCurrent).toBe(false);
    session.connected = false;
    expect(store.listsCurrent).toBe(true);
  });

  describe('channel list', () => {
    const CHANNEL: BackendChannel = {
      source: ShopSource.MANUAL,
      id: 'c-1',
      platform: Platform.TIKTOK,
      name: '',
      username: 'unidry',
      shopee_user_id: null,
      shopee_shop_id: null,
      brand_id: null,
      is_active: true,
    };

    it('loads the cached list and its owner at start', async () => {
      const { repository } = fakeChannelCache({ user_id: 7, items: [CHANNEL] });
      const cached = new BackendSyncStore(session, repository);

      await cached.onModuleInit();

      expect(cached.channels).toEqual([CHANNEL]);
      expect(cached.channelsSettled).toBe(true);
    });

    it('starts empty without a cache', async () => {
      await store.onModuleInit();

      expect(store.channels).toEqual([]);
    });

    it('caches a successful read with its owner', async () => {
      const { repository, saved } = fakeChannelCache();
      const cached = new BackendSyncStore(session, repository);

      await cached.setChannels([CHANNEL], 7);

      expect(cached.channels).toEqual([CHANNEL]);
      expect(saved).toEqual([{ user_id: 7, items: [CHANNEL] }]);
    });

    it('keeps the list when the login ends or the store is cleared', async () => {
      await store.setChannels([CHANNEL], 7);

      session.connected = false;
      store.clear();

      expect(store.channels).toEqual([CHANNEL]);
    });

    it('keeps the list and the file for the same account', async () => {
      const { repository, saved } = fakeChannelCache();
      const cached = new BackendSyncStore(session, repository);
      await cached.setChannels([CHANNEL], 7);

      await cached.adoptOwner(7);

      expect(cached.channels).toEqual([CHANNEL]);
      expect(cached.channelsSettled).toBe(true);
      expect(saved).toHaveLength(1);
    });

    it('clears the list and the file at once for another account, until a sync lands', async () => {
      const { repository, saved } = fakeChannelCache();
      const cached = new BackendSyncStore(session, repository);
      await cached.setChannels([CHANNEL], 7);

      await cached.adoptOwner(8);

      expect(cached.channels).toEqual([]);
      expect(cached.channelsSettled).toBe(false);
      expect(saved.at(-1)).toEqual({ user_id: 8, items: [] });
      await cached.setChannels([CHANNEL], 8);
      expect(cached.channelsSettled).toBe(true);
    });

    it('treats the cache owner loaded at start as the owner of a push', async () => {
      const { repository } = fakeChannelCache({ user_id: 7, items: [CHANNEL] });
      const cached = new BackendSyncStore(session, repository);
      await cached.onModuleInit();

      await cached.adoptOwner(7);
      expect(cached.channels).toEqual([CHANNEL]);

      await cached.adoptOwner(9);
      expect(cached.channels).toEqual([]);
    });
  });
});
