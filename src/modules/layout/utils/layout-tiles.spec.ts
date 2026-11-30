import { liveKind } from '../../../common/live-kind/live-kind';
import { JobState } from '../../../common/enums/job-state.enum';
import { LiveStatus } from '../../../common/enums/live-status.enum';
import { Platform } from '../../../common/enums/platform.enum';
import { ShopSource } from '../../../common/enums/shop-source.enum';
import { DetectionStateStore } from '../../detection-state';
import { Channel } from '../../shops';
import { BRAND_ID_FIELD } from '../../shops/constants/shop-fields.constants';
import { StoredShop } from '../../shops/models/stored-shop.model';
import { toChannel } from '../../shops/utils/channel';
import { layoutTiles } from './layout-tiles';

const channel = (key: string): Channel => ({
  key,
  platform: Platform.TIKTOK,
  source: ShopSource.LOCAL,
  label: `label ${key}`,
});
const channels = ['a', 'b', 'c', 'd'].map(channel);
/** Brand `on-air` has a schedule on air. */
const backend = {
  liveKind: (brandId: string | undefined, title: string | null) =>
    liveKind(brandId === 'on-air', title),
};

describe('layoutTiles', () => {
  let store: DetectionStateStore;
  beforeEach(() => {
    store = new DetectionStateStore();
  });

  const job = (key: string, status: LiveStatus, jobState = JobState.PLAYING): void => {
    store.update(key, { status, jobState });
  };

  it('has no tile for a channel without a running job', () => {
    job('a', LiveStatus.NOT_CHECKED, JobState.ERROR);
    job('b', LiveStatus.CHECKING, JobState.STOPPING);

    expect(layoutTiles(channels, store, backend)).toEqual([]);
  });

  it('lists the tiles in the order their jobs started', () => {
    job('c', LiveStatus.OFFLINE, JobState.RETRYING);
    job('a', LiveStatus.LIVE);
    job('d', LiveStatus.CHECKING, JobState.CHECKING_IMAGE);
    job('b', LiveStatus.LIVE);

    expect(layoutTiles(channels, store, backend).map((tile) => [tile.key, tile.live])).toEqual([
      ['c', false],
      ['a', true],
      ['d', false],
      ['b', true],
    ]);
  });

  it('skips a job whose channel no longer exists, and labels the rest', () => {
    job('gone', LiveStatus.LIVE);
    job('a', LiveStatus.LIVE);

    expect(layoutTiles(channels, store, backend)).toEqual([
      { key: 'a', label: 'label a', live: true, title: null, live_kind: null, live_kind_by: null },
    ]);
  });

  it('labels a tile from the schedule of its brand first, then from its title', () => {
    job('a', LiveStatus.LIVE);
    job('b', LiveStatus.LIVE);
    store.update('a', { title: 'Lix Livestream 23.11' });
    store.update('b', { title: 'Lix Livestream 23.11' });
    const scheduled = { ...channel('a'), source: ShopSource.BACKEND, brandId: 'on-air' };

    const tiles = layoutTiles([scheduled, channel('b')], store, backend);

    expect(tiles.map((tile) => [tile.title, tile.live_kind, tile.live_kind_by])).toEqual([
      ['Lix Livestream 23.11', 'ai', 'schedule'],
      ['Lix Livestream 23.11', 'human', 'title'],
    ]);
  });

  it('identifies a backend channel by the same brand id as its row', () => {
    const shop: StoredShop = {
      key: 'shopee_api_x',
      platform: Platform.SHOPEE,
      source: ShopSource.BACKEND,
      record: { [BRAND_ID_FIELD]: 'on-air' },
      index: -1,
    };
    job(shop.key, LiveStatus.LIVE);

    expect(toChannel(shop).brandId).toBe('on-air');
    expect(layoutTiles([toChannel(shop)], store, backend)[0]).toMatchObject({
      live_kind: 'ai',
      live_kind_by: 'schedule',
    });
    expect(toChannel({ ...shop, record: {} }).brandId).toBeUndefined();
  });
});
