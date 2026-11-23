import { Logger } from '@nestjs/common';

import { ErrorCode } from '../../../common/constants/error-codes.constants';
import { Platform } from '../../../common/enums/platform.enum';
import { ShopSource } from '../../../common/enums/shop-source.enum';
import { DomainException } from '../../../common/exceptions/domain.exception';
import { BackendBrand } from '../../backend/models/backend-brand.model';
import { BackendChannel } from '../../backend/models/backend-channel.model';
import { BackendSyncStore } from '../../backend/services/backend-sync-store.service';
import { ChannelDirectory } from './channel-directory.service';
import { ShopCookieService } from './shop-cookie.service';

const row = (overrides: Partial<BackendChannel>): BackendChannel => ({
  source: ShopSource.MANUAL,
  id: 'c-1',
  platform: Platform.TIKTOK,
  name: '',
  username: 'unidry',
  shopee_user_id: null,
  shopee_shop_id: null,
  brand_id: null,
  is_active: true,
  ...overrides,
});

const NIVEA = row({
  id: 'c-2',
  platform: Platform.SHOPEE,
  name: 'Nivea',
  username: 'nivea_vn',
  shopee_user_id: 61924024,
  shopee_shop_id: 5,
  brand_id: 'brand-9',
});

describe('ChannelDirectory', () => {
  let cookies: Record<string, unknown>;
  let cookieRead: () => Promise<Record<string, unknown>>;
  let channels: BackendChannel[];
  let brands: BackendBrand[];
  let directory: ChannelDirectory;

  beforeEach(() => {
    cookies = { '61924024': 'SPC_SC_SESSION=first' };
    cookieRead = () => Promise.resolve(cookies);
    channels = [row({}), NIVEA];
    brands = [{ id: 'b-1', name: 'Brand One' }];
    directory = new ChannelDirectory(
      {
        get channels() {
          return channels;
        },
        get brands() {
          return brands;
        },
      } as unknown as BackendSyncStore,
      { load: () => cookieRead() } as unknown as ShopCookieService,
    );
  });

  it('lists the backend channels in order, then the Shopee Open API ones', async () => {
    const listed = await directory.channels();

    expect(listed.map((channel) => channel.key)).toEqual([
      'tiktok_unidry',
      'shopee_61924024',
      expect.stringMatching(/^shopee_api_[0-9a-f]{10}$/) as string,
    ]);
    expect(listed[0]).toMatchObject({
      platform: Platform.TIKTOK,
      source: ShopSource.MANUAL,
      label: 'unidry',
      channelId: 'c-1',
      username: 'unidry',
    });
    expect(listed[1]).toMatchObject({
      label: 'Nivea',
      userId: 61924024,
      shopId: 5,
      channelId: 'c-2',
    });
    expect(listed[1].brandId).toBeUndefined();
    expect(listed[2]).toMatchObject({
      source: ShopSource.BACKEND,
      label: 'Brand One',
      brandId: 'b-1',
      channelId: null,
    });
  });

  it('lists a brand TikTok row without a channel id, keyed by its username', async () => {
    channels = [
      row({ source: ShopSource.BRAND_TIKTOK, id: null, name: 'Brand A', username: 'brand.a' }),
    ];

    expect((await directory.channels())[0]).toMatchObject({
      key: 'tiktok_brand_a',
      source: ShopSource.BRAND_TIKTOK,
      label: 'Brand A',
      channelId: null,
    });
  });

  it('keeps the first of two brand TikTok rows with one username and logs it once', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    channels = [
      row({ source: ShopSource.BRAND_TIKTOK, id: null, name: 'First', username: 'same' }),
      row({ source: ShopSource.BRAND_TIKTOK, id: null, name: 'Second', username: 'same' }),
    ];

    const first = await directory.channels();
    await directory.channels();

    expect(first.map((channel) => channel.label)).toEqual(['First', 'Brand One']);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('finds a channel by key and refuses an unknown one', async () => {
    expect((await directory.channel('shopee_61924024'))?.label).toBe('Nivea');
    expect(await directory.channel('nope')).toBeUndefined();
    await expect(directory.require('nope')).rejects.toMatchObject({
      code: ErrorCode.SHOP_NOT_FOUND,
    });
    await expect(directory.require('nope')).rejects.toBeInstanceOf(DomainException);
  });

  it('builds the request with the cookie found by shopee_user_id at that moment', async () => {
    const channel = await directory.require('shopee_61924024');

    const first = await directory.toResolveRequest(channel);
    cookies['61924024'] = 'SPC_SC_SESSION=second';
    const second = await directory.toResolveRequest(channel);

    expect(first).toMatchObject({
      key: 'shopee_61924024',
      platform: Platform.SHOPEE,
      userId: 61924024,
      cookie: 'SPC_SC_SESSION=first',
    });
    expect(first.brandId).toBeUndefined();
    expect(second.cookie).toBe('SPC_SC_SESSION=second');
  });

  it('fails with COOKIES_FILE_UNREADABLE instead of reading an unreadable cookie file as no cookie', async () => {
    cookieRead = () => Promise.reject(new DomainException(ErrorCode.COOKIES_FILE_UNREADABLE, 'x'));
    const nivea = await directory.require('shopee_61924024');

    await expect(directory.toResolveRequest(nivea)).rejects.toMatchObject({
      code: ErrorCode.COOKIES_FILE_UNREADABLE,
    });
  });

  it('leaves the cookie out when none is stored, and for a TikTok or backend channel', async () => {
    cookies = {};
    const [tiktok, nivea, backend] = await directory.channels();

    expect((await directory.toResolveRequest(nivea)).cookie).toBeUndefined();
    expect(await directory.toResolveRequest(tiktok)).toMatchObject({ username: 'unidry' });
    expect(await directory.toResolveRequest(backend)).toMatchObject({ brandId: 'b-1' });
  });
});
