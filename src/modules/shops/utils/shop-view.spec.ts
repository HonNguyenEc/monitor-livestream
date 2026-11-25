import { AudioState } from '../../../common/enums/audio-state.enum';
import { CartState } from '../../../common/enums/cart-state.enum';
import { LiveKind } from '../../../common/enums/live-kind.enum';
import { JobState } from '../../../common/enums/job-state.enum';
import { LiveStatus } from '../../../common/enums/live-status.enum';
import { Platform } from '../../../common/enums/platform.enum';
import { ReasonCode } from '../../../common/enums/reason-code.enum';
import { ShopSource } from '../../../common/enums/shop-source.enum';
import { IDLE_DETECTION } from '../../detection-state/models/detection-snapshot.model';
import { Channel } from '../models/channel.model';
import { toShopDetail, toShopRow } from './shop-view';

const SHOP: Channel = {
  key: 'tiktok_a',
  platform: Platform.TIKTOK,
  source: ShopSource.MANUAL,
  label: 'a',
  channelId: 'c-1',
  username: 'a',
};

const NO_KIND = { kind: null, by: null };

describe('toShopRow', () => {
  it('reports the idle state for a channel without a job', () => {
    expect(toShopRow(SHOP, {}, IDLE_DETECTION, NO_KIND)).toMatchObject({
      status: LiveStatus.NOT_CHECKED,
      job_state: JobState.STOPPED,
      attempts: 0,
      message: null,
      reason_code: null,
      checked_at: null,
      live_since: null,
      frame_url: null,
      title: null,
      live_kind: null,
      live_kind_by: null,
      cart: null,
      audio: null,
    });
  });

  it('carries the cart it is given', () => {
    const cart = {
      state: CartState.OK,
      count: 3,
      pinned_item_id: '9',
      pinned_item_name: 'Serum',
      missing_item_ids: [],
      extra_item_ids: [],
      compared: true,
      checked_at: '2026-11-23T01:00:00.000Z',
    };

    expect(toShopRow(SHOP, {}, IDLE_DETECTION, NO_KIND, cart).cart).toBe(cart);
  });

  it('reports the detection state of a running job', () => {
    const row = toShopRow(
      SHOP,
      {},
      {
        status: LiveStatus.OFFLINE,
        jobState: JobState.RETRYING,
        attempts: 3,
        reasonCode: ReasonCode.NOT_LIVE,
        checkedAt: '2026-01-01T00:00:00Z',
        liveSince: null,
        nextCheckAt: null,
        framePath: 'C:\\frames\\a.jpg',
        frameAtMs: 1234,
        title: 'POSY LIVE_23.11_AI',
        audio: null,
      },
      { kind: LiveKind.AI, by: 'brand-live-date-ai' },
    );

    expect(row).toMatchObject({
      status: 'offline',
      job_state: 'retrying',
      attempts: 3,
      reason_code: 'not_live',
      message: null,
      checked_at: '2026-01-01T00:00:00Z',
      frame_url: '/api/v1/shops/tiktok_a/frame?t=1234',
      title: 'POSY LIVE_23.11_AI',
      live_kind: 'ai',
      live_kind_by: 'brand-live-date-ai',
      cart: null,
      audio: null,
    });
  });

  it('shows the audio only while the job runs and sees the live', () => {
    const audio = { state: AudioState.CLIPPING, mean_db: -3, peak_db: -0.4, checked_at: 'now' };
    const live = { ...IDLE_DETECTION, jobState: JobState.PLAYING, status: LiveStatus.LIVE, audio };

    expect(toShopRow(SHOP, {}, live, NO_KIND).audio).toEqual(audio);
    expect(toShopRow(SHOP, {}, { ...live, status: LiveStatus.OFFLINE }, NO_KIND).audio).toBeNull();
    expect(toShopRow(SHOP, {}, { ...live, jobState: JobState.STOPPED }, NO_KIND).audio).toBeNull();
  });

  it('has no frame url while the frame time is unknown', () => {
    const row = toShopRow(SHOP, {}, { ...IDLE_DETECTION, framePath: 'x.jpg' }, NO_KIND);

    expect(row.frame_url).toBeNull();
  });

  it('carries the channel id and the source', () => {
    expect(toShopRow(SHOP, {}, IDLE_DETECTION, NO_KIND)).toMatchObject({
      source: 'manual',
      channel_id: 'c-1',
      label: 'a',
    });
  });

  describe('cookie_set', () => {
    const shopee: Channel = {
      key: 'shopee_7',
      platform: Platform.SHOPEE,
      source: ShopSource.MANUAL,
      label: 'Seller',
      channelId: 'c-2',
      userId: 7,
    };
    const cookiesOf = (channel: Channel, cookies = { '7': 'SPC_SC_SESSION=x' }): boolean =>
      toShopRow(channel, cookies, IDLE_DETECTION, NO_KIND).cookie_set;

    it('is true for a manual Shopee row with a stored cookie', () => {
      expect(cookiesOf(shopee)).toBe(true);
      expect(cookiesOf(shopee, {} as never)).toBe(false);
    });

    it('is false for every other row, even when the user id has a cookie', () => {
      expect(cookiesOf({ ...shopee, source: ShopSource.BACKEND })).toBe(false);
      expect(cookiesOf({ ...SHOP, userId: 7 })).toBe(false);
    });
  });

  describe('config', () => {
    const configOf = (channel: Channel): unknown =>
      toShopDetail(channel, {}, IDLE_DETECTION, NO_KIND).config;

    it('shows the identity of a manual Shopee row without a live_url', () => {
      const shopee: Channel = {
        key: 'shopee_7',
        platform: Platform.SHOPEE,
        source: ShopSource.MANUAL,
        label: 'Seller',
        channelId: 'c-2',
        name: 'Seller',
        username: 'seller',
        userId: 7,
        shopId: 9,
      };

      expect(configOf(shopee)).toEqual({
        platform: 'shopee',
        username: 'seller',
        name: 'Seller',
        user_id: 7,
        shop_id: 9,
      });
    });

    it('shows only platform and name for a backend row', () => {
      const brand: Channel = {
        key: 'shopee_api_x',
        platform: Platform.SHOPEE,
        source: ShopSource.BACKEND,
        label: 'Brand',
        channelId: null,
        name: 'Brand',
        brandId: 'b-1',
      };

      expect(configOf(brand)).toEqual({ platform: 'shopee', name: 'Brand' });
    });
  });
});
