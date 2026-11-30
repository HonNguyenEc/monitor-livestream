import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { createTestApp } from './helpers/create-test-app';
import { createDataDir, removeDataDir } from './helpers/data-dir';
import { BRAND_KEY, fakeBackend, loginToFakeBackend } from './helpers/fake-backend';
import { writeFrame } from './helpers/frame-grabs';
import { callApi } from './helpers/http';
import { pollUntil } from './helpers/poll-until';

const SESSION_ID = '88776655';
const WAIT_LIMIT_MS = 5_000;
const CART_ANSWER = {
  session_id: SESSION_ID,
  is_live: true,
  item_set_id: 'set-1',
  cart_item_ids: ['1', '2'],
  cart_count: 2,
  pinned_item_id: '2',
  pinned_item_name: 'Serum',
  missing_item_ids: ['3'],
  extra_item_ids: [],
  truncated: false,
  compared: true,
  checked_at: '2026-11-23T01:00:00.000Z',
};

describe('Live cart (e2e)', () => {
  let app: NestFastifyApplication;
  let dataDir: string;
  let backend: ReturnType<typeof fakeBackend>;

  beforeEach(async () => {
    dataDir = await createDataDir({ 'mpv_layout.json': { detector: 'ffmpeg' } });
    backend = fakeBackend({
      channels: { items: [] },
      playUrl: {
        session_id: SESSION_ID,
        is_live: true,
        play_url: 'https://cdn.example/live.flv',
        title: 'Live',
      },
      sessionCart: CART_ANSWER,
    });
    app = await createTestApp({
      dataDir,
      backendHttp: backend,
      frameGrabber: { grab: writeFrame },
    });
  });
  afterEach(async () => {
    await app.close();
    await removeDataDir(dataDir);
  });

  const row = async (): Promise<{ cart: Record<string, unknown> | null }> =>
    (await callApi(app, 'GET', `/shops/${BRAND_KEY}`)).json();
  const cartCalls = (): string[] =>
    backend.request.mock.calls
      .map(([, url]) => new URL(url as string))
      .filter(({ pathname }) => pathname.endsWith('/session_cart'))
      .map(({ searchParams }) => searchParams.get('session_id') ?? '');

  it('polls the resolved session of a live Shopee Open API channel and shows it on the row and the wall', async () => {
    await loginToFakeBackend(app);
    expect((await row()).cart).toBeNull();

    await callApi(app, 'POST', `/shops/${BRAND_KEY}/detection/start`);
    const live = await pollUntil(row, ({ cart }) => cart !== null, WAIT_LIMIT_MS);

    expect(live.cart).toEqual({
      state: 'missing_items',
      count: 2,
      pinned_item_id: '2',
      pinned_item_name: 'Serum',
      missing_item_ids: ['3'],
      extra_item_ids: [],
      compared: true,
      checked_at: '2026-11-23T01:00:00.000Z',
    });
    expect(new Set(cartCalls())).toEqual(new Set([SESSION_ID]));
    const wall = (await callApi(app, 'GET', '/wall')).json();
    expect(wall.tiles).toEqual([
      expect.objectContaining({
        key: BRAND_KEY,
        cart_state: 'missing_items',
        pinned_item_name: 'Serum',
      }),
    ]);
    const calls = cartCalls().length;
    await callApi(app, 'GET', '/shops');
    await callApi(app, 'GET', `/shops/${BRAND_KEY}`);
    expect(cartCalls()).toHaveLength(calls);
  });

  it('drops the cart when the detection stops and when the backend session is deleted', async () => {
    await loginToFakeBackend(app);
    await callApi(app, 'POST', `/shops/${BRAND_KEY}/detection/start`);
    await pollUntil(row, ({ cart }) => cart !== null, WAIT_LIMIT_MS);

    await callApi(app, 'POST', `/shops/${BRAND_KEY}/detection/stop`);
    expect((await row()).cart).toBeNull();

    await callApi(app, 'POST', `/shops/${BRAND_KEY}/detection/start`);
    await pollUntil(row, ({ cart }) => cart !== null, WAIT_LIMIT_MS);
    await callApi(app, 'DELETE', '/backend/session');
    expect((await callApi(app, 'GET', '/shops')).json().items).toEqual([]);
  });
});
