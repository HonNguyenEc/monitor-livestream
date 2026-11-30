import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { LightMyRequestResponse as Response } from 'fastify';

import { BackendRequestError } from '../src/modules/backend/errors/backend-request.error';
import { LiveStatus } from '../src/common/enums/live-status.enum';
import { JobState } from '../src/common/enums/job-state.enum';
import { DetectionStateStore } from '../src/modules/detection-state/services/detection-state.store';
import { createTestApp } from './helpers/create-test-app';
import {
  ADMIN_ACCESS,
  ADMIN_SESSION,
  BRAND_KEY,
  fakeBackend,
  loginToFakeBackend,
} from './helpers/fake-backend';
import { createDataDir, removeDataDir } from './helpers/data-dir';
import { callApi, expectError, Method } from './helpers/http';
import { JPEG } from './helpers/frame-grabs';

const KNOWN_SHOP = 'tiktok_sample_shop';
const DELETABLE_SHOP = 'tiktok_to_delete';
const SHOPS_JSON = {
  shops: [
    { platform: 'tiktok', username: 'sample_shop' },
    { platform: 'tiktok', username: 'to_delete' },
  ],
};
const BACKEND_SHOP = BRAND_KEY;
const UNKNOWN_SHOP = 'nope';

const nullableString = (value: unknown): boolean => value === null || typeof value === 'string';

const SHOP_ROW_SHAPE = {
  key: expect.any(String),
  platform: expect.stringMatching(/^(tiktok|shopee)$/),
  label: expect.any(String),
  source: expect.stringMatching(/^(local|backend)$/),
  status: expect.stringMatching(/^(live|offline|unknown|no_signal|checking|not_checked)$/),
  job_state: expect.stringMatching(/^(stopped|retrying|checking_image|playing|stopping|error)$/),
  attempts: expect.any(Number),
  reason_code: null,
  cookie_set: expect.any(Boolean),
  title: null,
  live_kind: null,
  live_kind_by: null,
};

const BACKEND_STATUS_SHAPE = {
  connected: expect.any(Boolean),
  backend: expect.any(String),
  email: expect.any(String),
  brands: expect.any(Number),
  schedules: expect.any(Number),
  api_calls_5m: expect.any(Number),
};

describe('Monitor Livestream contract v1 (e2e)', () => {
  let app: NestFastifyApplication;
  let dataDir: string;

  beforeAll(async () => {
    dataDir = await createDataDir({ 'shops.json': SHOPS_JSON });
    app = await createTestApp({ dataDir, backendHttp: fakeBackend() });
    await loginToFakeBackend(app);
  });

  afterAll(async () => {
    await app.close();
    await removeDataDir(dataDir);
  });

  // Monitor and detection keep their state in memory and backend sync keeps its lists, so those tests start from a fresh app; layout settings live in the shared data folder.
  const useFreshApp = (): void => {
    beforeEach(async () => {
      await app.close();
      app = await createTestApp({ dataDir });
    });
  };

  const call = (method: Method, path: string, payload?: object): Promise<Response> =>
    callApi(app, method, path, payload);

  it('answers an unknown route with the error envelope', async () => {
    expectError(await call('GET', '/nope'), 404, 'NOT_FOUND');
  });

  describe('shops', () => {
    it('GET /shops lists shop rows', async () => {
      const response = await call('GET', '/shops');

      expect(response.statusCode).toBe(200);
      const { items } = response.json();
      expect(items.length).toBeGreaterThan(0);
      for (const row of items) {
        expect(row).toMatchObject(SHOP_ROW_SHAPE);
        for (const field of ['message', 'checked_at', 'live_since', 'frame_url']) {
          expect(nullableString(row[field])).toBe(true);
        }
      }
    });

    it('GET /shops/:key returns detail with schedules', async () => {
      const response = await call('GET', `/shops/${BACKEND_SHOP}`);

      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        ...SHOP_ROW_SHAPE,
        key: BACKEND_SHOP,
        config: expect.any(Object),
        schedules: expect.any(Array),
      });
    });

    it('POST /shops creates a shop', async () => {
      const response = await call('POST', '/shops', { platform: 'tiktok', username: 'x' });

      expect(response.statusCode).toBe(201);
      expect(response.json()).toMatchObject({ ...SHOP_ROW_SHAPE, platform: 'tiktok' });
    });

    it('PUT /shops/:key returns the shop', async () => {
      const response = await call('PUT', `/shops/${KNOWN_SHOP}`, {
        live_url: 'https://www.tiktok.com/@x/live',
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ key: KNOWN_SHOP });
    });

    it('DELETE /shops/:key answers 204 with no body', async () => {
      const response = await call('DELETE', `/shops/${DELETABLE_SHOP}`);

      expect(response.statusCode).toBe(204);
      expect(response.body).toBe('');
    });

    it.each([
      ['GET', `/shops/${UNKNOWN_SHOP}`],
      ['PUT', `/shops/${UNKNOWN_SHOP}`],
      ['DELETE', `/shops/${UNKNOWN_SHOP}`],
    ] as const)('%s %s returns SHOP_NOT_FOUND', async (method, url) => {
      expectError(
        await call(method, url, method === 'PUT' ? {} : undefined),
        404,
        'SHOP_NOT_FOUND',
      );
    });

    it.each([
      ['an unknown platform', { platform: 'youtube', username: 'x' }],
      ['a TikTok shop without username', { platform: 'tiktok' }],
      ['a Shopee shop without cookie', { platform: 'shopee', name: 'x' }],
      ['an empty name', { platform: 'shopee', name: '', cookie: 'SPC_SC_SESSION=x' }],
      ['a non-integer user_id', { platform: 'tiktok', username: 'x', user_id: 'abc' }],
      [
        'a live_url that is not http(s)',
        { platform: 'tiktok', username: 'x', live_url: 'ftp://x.com' },
      ],
      ['an unknown field', { platform: 'tiktok', username: 'x', brand_id: 1 }],
    ])('POST /shops rejects %s', async (_case, body) => {
      expectError(await call('POST', '/shops', body), 400, 'BAD_REQUEST');
    });

    it('PUT /shops/:key accepts null for the optional fields', async () => {
      const response = await call('PUT', `/shops/${KNOWN_SHOP}`, {
        name: null,
        user_id: null,
        shop_id: null,
        live_url: null,
      });

      expect(response.statusCode).toBe(200);
    });

    it.each([
      ['an empty name', { name: '' }],
      ['a null username', { username: null }],
      ['an empty username', { username: '' }],
      ['a null cookie', { cookie: null }],
      ['an empty live_url', { live_url: '' }],
    ])('PUT /shops/:key rejects %s', async (_case, body) => {
      expectError(await call('PUT', `/shops/${KNOWN_SHOP}`, body), 400, 'BAD_REQUEST');
    });

    it('PUT /shops/:key rejects platform, which cannot change', async () => {
      expectError(
        await call('PUT', `/shops/${KNOWN_SHOP}`, { platform: 'shopee' }),
        400,
        'BAD_REQUEST',
      );
    });
  });

  describe('detection', () => {
    it('start/stop return the job state', async () => {
      const start = await call('POST', `/shops/${KNOWN_SHOP}/detection/start`);
      const stop = await call('POST', `/shops/${KNOWN_SHOP}/detection/stop`);

      expect(start.statusCode).toBe(200);
      expect(start.json()).toEqual({
        key: KNOWN_SHOP,
        state: 'retrying',
        message: null,
        reason_code: null,
      });
      expect(stop.json()).toEqual({
        key: KNOWN_SHOP,
        state: 'stopped',
        message: null,
        reason_code: null,
      });
    });

    it.each([KNOWN_SHOP, BACKEND_SHOP])(
      'GET /shops/:key/frame of %s returns FRAME_NOT_FOUND while frame_url is null',
      async (key) => {
        const shop = (await call('GET', `/shops/${key}`)).json();

        expect(shop.frame_url).toBeNull();
        expectError(await call('GET', `/shops/${key}/frame`), 404, 'FRAME_NOT_FOUND');
      },
    );

    it.each([
      ['POST', `/shops/${UNKNOWN_SHOP}/detection/start`],
      ['GET', `/shops/${UNKNOWN_SHOP}/frame`],
    ] as const)('%s %s returns SHOP_NOT_FOUND', async (method, url) => {
      expectError(await call(method, url), 404, 'SHOP_NOT_FOUND');
    });

    it('stops by key even when the shop does not exist', async () => {
      const stop = await call('POST', `/shops/${UNKNOWN_SHOP}/detection/stop`);

      expect(stop.statusCode).toBe(200);
      expect(stop.json()).toEqual({
        key: UNKNOWN_SHOP,
        state: 'stopped',
        message: null,
        reason_code: null,
      });
    });
  });

  describe('monitor', () => {
    useFreshApp();

    it('start/stop round-trips', async () => {
      const start = await call('POST', '/monitor/start', { platforms: ['tiktok'], keys: ['a'] });
      const current = await call('GET', '/monitor');
      const stop = await call('POST', '/monitor/stop');

      const running = { running: true, platforms: ['tiktok'], keys: ['a'] };
      expect(start.json()).toEqual(running);
      expect(current.json()).toEqual(running);
      expect(stop.json()).toEqual({ running: false, platforms: [], keys: null });
    });

    it('reads keys: null as every shop of the platforms, as the Python tool', async () => {
      const response = await call('POST', '/monitor/start', { platforms: ['tiktok'], keys: null });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ running: true, platforms: ['tiktok'], keys: null });
    });

    it('start without keys monitors every shop, and a second start replaces the set', async () => {
      const all = await call('POST', '/monitor/start', { platforms: ['shopee'] });
      const some = await call('POST', '/monitor/start', { platforms: ['shopee'], keys: ['b'] });

      expect(all.json()).toEqual({ running: true, platforms: ['shopee'], keys: null });
      expect(some.json()).toEqual({ running: true, platforms: ['shopee'], keys: ['b'] });
    });

    it('start with an empty platform list returns NO_PLATFORM_SELECTED', async () => {
      expectError(
        await call('POST', '/monitor/start', { platforms: [] }),
        400,
        'NO_PLATFORM_SELECTED',
      );
    });

    it.each([
      ['a missing body', undefined],
      ['an unknown platform', { platforms: ['youtube'] }],
      ['platforms that is not an array', { platforms: 'tiktok' }],
      ['keys that is not a string array', { platforms: ['tiktok'], keys: 'abc' }],
    ])('start rejects %s', async (_case, body) => {
      expectError(await call('POST', '/monitor/start', body), 400, 'BAD_REQUEST');
    });
  });

  describe('backend', () => {
    let backendDir: string;
    const backendHttp = { request: jest.fn() };

    // Each test gets its own data folder, because a session push writes backend_session.json there.
    beforeEach(async () => {
      backendDir = await createDataDir({});
      backendHttp.request.mockReset().mockResolvedValue(ADMIN_ACCESS);
      await app.close();
      app = await createTestApp({ dataDir: backendDir, backendHttp });
    });

    afterEach(() => removeDataDir(backendDir));

    it('reports disconnected, then connected after a session push, then disconnected after DELETE', async () => {
      const before = await call('GET', '/backend/status');
      const login = await call('PUT', '/backend/session', ADMIN_SESSION);
      const sync = await call('POST', '/backend/sync');
      const logout = await call('DELETE', '/backend/session');

      for (const response of [before, login, sync, logout]) {
        expect(response.statusCode).toBe(200);
        expect(response.json()).toMatchObject(BACKEND_STATUS_SHAPE);
      }
      expect(before.json().connected).toBe(false);
      expect(login.json().connected).toBe(true);
      expect(sync.json().connected).toBe(true);
      expect(logout.json().connected).toBe(false);
      expect(Object.keys(login.json()).sort()).toEqual(Object.keys(before.json()).sort());
      expect(login.json()).toMatchObject({
        backend: 'http://localhost',
        email: 'ad•••@example.com',
        name: 'Sample Admin',
        role: 'admin',
      });
    });

    it('sync without a login is 400 BACKEND_NOT_CONNECTED', async () => {
      expectError(await call('POST', '/backend/sync'), 400, 'BACKEND_NOT_CONNECTED');
    });

    it.each([
      ['a refused token', new BackendRequestError('x', 401), 'BACKEND_SESSION_REJECTED'],
      [
        'a token of a disabled account',
        new BackendRequestError('x', 403),
        'BACKEND_SESSION_REJECTED',
      ],
      ['an unreachable backend', new BackendRequestError('x', 0), 'BACKEND_LOGIN_FAILED'],
    ])('a session push with %s is 400 and stays disconnected', async (_case, error, code) => {
      backendHttp.request.mockRejectedValue(error);

      expectError(await call('PUT', '/backend/session', ADMIN_SESSION), 400, code);
      expect((await call('GET', '/backend/status')).json().connected).toBe(false);
    });

    it('a session push of a shop account is accepted', async () => {
      backendHttp.request.mockResolvedValue({ ...ADMIN_ACCESS, role: 'shop' });

      const response = await call('PUT', '/backend/session', ADMIN_SESSION);

      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ connected: true, role: 'shop' });
    });

    it.each([
      ['an empty access token', { ...ADMIN_SESSION, access_token: '' }],
      ['a missing refresh token', { access_token: 'a' }],
      ['an email that is not a string', { ...ADMIN_SESSION, email: 42 }],
      ['an unknown field', { ...ADMIN_SESSION, password: 'x' }],
    ])('a session push rejects %s', async (_case, body) => {
      expectError(await call('PUT', '/backend/session', body), 400, 'BAD_REQUEST');
    });
  });

  describe('layout', () => {
    useFreshApp();

    it('GET /settings/layout returns the snapshot', async () => {
      const response = await call('GET', '/settings/layout');

      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        settings: expect.objectContaining({ detector: 'mpv', rows: 0 }),
        screen: expect.any(Object),
        area: expect.any(Object),
        aspects: ['9:16', '16:9', '3:4', '1:1'],
        detectors: ['mpv', 'ffmpeg'],
        tiles: expect.any(Array),
      });
    });

    it('PUT /settings/layout changes only the sent fields', async () => {
      const original = (await call('GET', '/settings/layout')).json().settings;
      // Non-default values first, so a PUT that resets the unsent fields cannot pass.
      await call('PUT', '/settings/layout', { detector: 'ffmpeg', live_only: true, rows: 3 });
      const before = (await call('GET', '/settings/layout')).json().settings;

      const response = await call('PUT', '/settings/layout', { gap: 9 });

      expect(response.statusCode).toBe(200);
      expect(before).toMatchObject({ detector: 'ffmpeg', live_only: true, rows: 3 });
      expect(response.json().settings).toEqual({ ...before, gap: 9 });
      // The data folder is shared with the later tests.
      await call('PUT', '/settings/layout', {
        live_only: original.live_only,
        rows: original.rows,
        gap: original.gap,
      });
    });

    it.each([
      ['an unknown aspect', { aspect: 'banana' }],
      ['an unknown detector', { detector: 'vlc' }],
      ['a non-integer number', { rows: 'abc' }],
      ['a negative size', { rows: -1 }],
      ['a negative gap', { gap: -4 }],
      ['a non-boolean flag', { live_only: 'yes' }],
      ['a null flag', { enabled: null }],
      ['a null number', { rows: null }],
      ['an unknown field', { evil: 1 }],
    ])('PUT /settings/layout rejects %s', async (_case, body) => {
      expectError(await call('PUT', '/settings/layout', body), 400, 'BAD_REQUEST');
    });

    it('PUT /settings/layout without a body changes nothing', async () => {
      const before = (await call('GET', '/settings/layout')).json().settings;

      const response = await call('PUT', '/settings/layout');

      expect(response.statusCode).toBe(200);
      expect(response.json().settings).toEqual(before);
    });
  });

  describe('a channel with a running job', () => {
    useFreshApp();

    const startJob = async (): Promise<void> => {
      await writeFile(join(dataDir, 'frame.jpg'), JPEG);
      app.get(DetectionStateStore, { strict: false }).update(KNOWN_SHOP, {
        status: LiveStatus.LIVE,
        jobState: JobState.PLAYING,
        attempts: 2,
        checkedAt: '2026-01-01T00:00:00.000Z',
        liveSince: '2026-01-01T00:00:00.000Z',
        framePath: join(dataDir, 'frame.jpg'),
        frameAtMs: 1700000000000,
      });
    };

    it('shows its detection state in the row and the detail', async () => {
      await startJob();

      const row = (await call('GET', '/shops'))
        .json()
        .items.find((item: { key: string }) => item.key === KNOWN_SHOP);
      const detail = (await call('GET', `/shops/${KNOWN_SHOP}`)).json();

      for (const shop of [row, detail]) {
        expect(shop).toMatchObject({
          status: 'live',
          job_state: 'playing',
          attempts: 2,
          reason_code: null,
          live_since: '2026-01-01T00:00:00.000Z',
          frame_url: `/api/v1/shops/${KNOWN_SHOP}/frame?t=1700000000000`,
        });
      }
    });

    it('serves its frame as a JPEG', async () => {
      await startJob();

      const response = await call('GET', `/shops/${KNOWN_SHOP}/frame`);

      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toBe('image/jpeg');
      expect(response.rawPayload.subarray(0, 2).toString('hex')).toBe('ffd8');
    });

    it('is a live tile on the layout and the wall, with no URL before its job resolved one', async () => {
      await startJob();

      const layout = (await call('GET', '/settings/layout')).json();
      const wall = (await call('GET', '/wall')).json();

      expect(layout.tiles).toEqual([
        {
          key: KNOWN_SHOP,
          label: expect.any(String),
          live: true,
          visible: true,
          title: null,
          live_kind: null,
          live_kind_by: null,
        },
      ]);
      expect(wall.tiles).toEqual([{ ...layout.tiles[0], url: null }]);
    });

    it('goes back to idle once it is stopped', async () => {
      await startJob();

      await call('POST', `/shops/${KNOWN_SHOP}/detection/stop`);

      const detail = (await call('GET', `/shops/${KNOWN_SHOP}`)).json();
      expect(detail).toMatchObject({
        status: 'not_checked',
        job_state: 'stopped',
        frame_url: null,
      });
    });
  });

  describe('wall', () => {
    useFreshApp();

    it('GET /wall follows the saved layout settings, and has no tile without a running job', async () => {
      await call('PUT', '/settings/layout', { detector: 'ffmpeg', gap: 8, live_only: true });
      const wall = (await call('GET', '/wall')).json();

      expect(wall.detector).toBe('ffmpeg');
      expect(wall.settings).toMatchObject({ gap: 8, live_only: true });
      expect(wall.tiles).toEqual([]);
    });

    it('GET /wall tiles are the layout tiles plus a URL for live ones', async () => {
      const layout = (await call('GET', '/settings/layout')).json();
      const wall = (await call('GET', '/wall')).json();

      expect(wall.tiles.map(({ url: _url, ...tile }: { url: string | null }) => tile)).toEqual(
        layout.tiles,
      );
      expect(wall.detector).toMatch(/^(mpv|ffmpeg)$/);
      for (const tile of wall.tiles) {
        expect(tile).toMatchObject({
          key: expect.any(String),
          label: expect.any(String),
          live: expect.any(Boolean),
          visible: expect.any(Boolean),
        });
        expect(tile.url === null).toBe(!tile.live);
      }
    });

    it('POST /wall/:key/refresh is STREAM_UNAVAILABLE when no stream can be resolved', async () => {
      expectError(await call('POST', `/wall/${KNOWN_SHOP}/refresh`), 502, 'STREAM_UNAVAILABLE');
    });

    it('POST /wall/:key/refresh of an unknown shop returns SHOP_NOT_FOUND', async () => {
      expectError(await call('POST', `/wall/${UNKNOWN_SHOP}/refresh`), 404, 'SHOP_NOT_FOUND');
    });
  });
});
