import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { ShopSource } from '../src/common/enums/shop-source.enum';
import { channelsFile, shopeeRow, tiktokRow } from './helpers/channel-rows';
import { createTestApp } from './helpers/create-test-app';
import { createDataDir, missingDataDir, removeDataDir } from './helpers/data-dir';
import { fakeBackend } from './helpers/fake-backend';
import { callApi, expectError } from './helpers/http';

const BRAND_TIKTOK = tiktokRow('brand.live', {
  source: ShopSource.BRAND_TIKTOK,
  id: null,
  name: 'Brand Live',
});
const CHANNELS = [
  tiktokRow('unidry_official'),
  shopeeRow(61924024, 'Nivea', { username: 'nivea_sc', shopee_shop_id: 61922582 }),
  shopeeRow(777, ''),
  BRAND_TIKTOK,
];
const COOKIES_JSON = { '61924024': 'SPC_SC_SESSION=fake' };

describe('Channels read from the cached channel list (e2e)', () => {
  const dirs: string[] = [];
  let app: NestFastifyApplication;
  const backend = fakeBackend();

  const start = async (files: Record<string, unknown>): Promise<string> => {
    const dataDir = await createDataDir(files);
    dirs.push(dataDir);
    backend.request.mockClear();
    app = await createTestApp({ dataDir, backendHttp: backend });
    return dataDir;
  };

  afterEach(async () => {
    jest.restoreAllMocks();
    await app.close();
  });

  afterAll(async () => {
    await Promise.all(dirs.map(removeDataDir));
  });

  it('lists the cached channels in order, with their source, channel id and cookie state, and calls no backend', async () => {
    await start({ 'channels.json': channelsFile(CHANNELS), 'shopee_cookies.json': COOKIES_JSON });

    const { items } = (await callApi(app, 'GET', '/shops')).json();

    expect(items).toEqual([
      expect.objectContaining({
        key: 'tiktok_unidry_official',
        label: 'unidry_official',
        source: 'manual',
        channel_id: 'id-unidry_official',
        cookie_set: false,
      }),
      expect.objectContaining({
        key: 'shopee_61924024',
        label: 'Nivea',
        source: 'manual',
        channel_id: 'id-61924024',
        cookie_set: true,
      }),
      expect.objectContaining({ key: 'shopee_777', label: '777', cookie_set: false }),
      expect.objectContaining({
        key: 'tiktok_brand_live',
        label: 'Brand Live',
        source: 'brand_tiktok',
        channel_id: null,
        cookie_set: false,
      }),
    ]);
    expect(items[0]).toMatchObject({
      platform: 'tiktok',
      status: 'not_checked',
      job_state: 'stopped',
      attempts: 0,
      reason_code: null,
      frame_url: null,
    });
    expect(items[0]).not.toHaveProperty('live_url');
    expect(backend.request).not.toHaveBeenCalled();
  });

  it('returns the identity of a manual row without a live_url', async () => {
    await start({ 'channels.json': channelsFile(CHANNELS) });

    const shopee = (await callApi(app, 'GET', '/shops/shopee_61924024')).json();
    const tiktok = (await callApi(app, 'GET', '/shops/tiktok_brand_live')).json();

    expect(shopee).toMatchObject({ session: null, schedules: [], on_air_schedule_id: null });
    expect(shopee.config).toEqual({
      platform: 'shopee',
      username: 'nivea_sc',
      name: 'Nivea',
      user_id: 61924024,
      shop_id: 61922582,
    });
    expect(tiktok.config).toEqual({
      platform: 'tiktok',
      username: 'brand.live',
      name: 'Brand Live',
    });
  });

  it('does not read shops.json any more', async () => {
    await start({ 'shops.json': { shops: [{ platform: 'tiktok', username: 'old' }] } });

    expect((await callApi(app, 'GET', '/shops')).json().items).toEqual([]);
  });

  it('lists nothing when channels.json does not exist yet and there is no backend login', async () => {
    app = await createTestApp({ dataDir: missingDataDir() });

    expect((await callApi(app, 'GET', '/shops')).json().items).toEqual([]);
  });

  it.each([
    ['not valid JSON', '{"items": ['],
    ['a list instead of an object', '[]'],
    ['without an owner', '{"items": []}'],
  ])(
    'reads a channels.json that is %s as empty, logs it once and never fails a read',
    async (_case, text) => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const dataDir = await start({});
      await app.close();
      await writeFile(join(dataDir, 'channels.json'), text, 'utf8');
      app = await createTestApp({ dataDir, backendHttp: backend });

      const response = await callApi(app, 'GET', '/shops');

      expect(response.statusCode).toBe(200);
      expect(response.json().items).toEqual([]);
      const reads = warn.mock.calls.filter(([message]) =>
        String(message).includes('channels.json'),
      );
      expect(reads).toHaveLength(1);
    },
  );

  it('keeps listing channels while shopee_cookies.json cannot be read', async () => {
    const dataDir = await start({ 'channels.json': channelsFile(CHANNELS) });
    await writeFile(join(dataDir, 'shopee_cookies.json'), '{', 'utf8');

    const { items } = (await callApi(app, 'GET', '/shops')).json();

    expect(items).toHaveLength(4);
    expect(items[1].cookie_set).toBe(false);
  });

  it('returns SHOP_NOT_FOUND for an unknown key', async () => {
    await start({ 'channels.json': channelsFile(CHANNELS) });

    const response = await callApi(app, 'GET', '/shops/youtube_skipped');

    expectError(response, 404, 'SHOP_NOT_FOUND');
    expect(response.json().detail).toBe('Không tìm thấy kênh youtube_skipped.');
  });
});
