import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { ErrorMessage } from '../src/common/constants/error-messages.constants';
import { BackendRequestError } from '../src/modules/backend/errors/backend-request.error';
import { createTestApp } from './helpers/create-test-app';
import { channelsFile, tiktokRow } from './helpers/channel-rows';
import { createDataDir, readDataFile, removeDataDir } from './helpers/data-dir';
import {
  ADMIN_ACCESS,
  ADMIN_SESSION,
  BRAND_ID,
  BRAND_KEY,
  BRAND_NAME,
  fakeBackend,
  loginToFakeBackend,
} from './helpers/fake-backend';
import { callApi, expectError } from './helpers/http';

const MINUTE = 60_000;
const SESSION_ID = '88776655';
const LOCAL_ROW = tiktokRow('local_one');

function boardRow(scheduleId: string, startOffsetMs: number): Record<string, unknown> {
  const start = Date.now() + startOffsetMs;
  return {
    schedule_id: scheduleId,
    brand_id: BRAND_ID,
    shop: BRAND_NAME,
    platform: 'shopee',
    account_id: 'private-account',
    session_id: SESSION_ID,
    scheduled_at: new Date(start).toISOString(),
    expected_end_at: new Date(start + 60 * MINUTE).toISOString(),
    status: 'waiting',
    status_label: 'Waiting',
    schedule_status: 'scheduled',
  };
}

describe('Backend sync (e2e)', () => {
  let app: NestFastifyApplication;
  let dataDir: string;
  let backend: ReturnType<typeof fakeBackend>;

  const start = async (): Promise<void> => {
    dataDir = await createDataDir({ 'channels.json': channelsFile([LOCAL_ROW]) });
    backend = fakeBackend({
      board: { items: [boardRow('sch-1', -10 * MINUTE)] },
      channels: { items: [LOCAL_ROW] },
    });
    app = await createTestApp({ dataDir, backendHttp: backend });
  };

  beforeEach(start);

  afterEach(async () => {
    await app.close();
    await removeDataDir(dataDir);
  });

  it('shows no backend channel and calls no backend before a session push', async () => {
    const { items } = (await callApi(app, 'GET', '/shops')).json();

    expect(items.map((row: { key: string }) => row.key)).toEqual(['tiktok_local_one']);
    expect(backend.request).not.toHaveBeenCalled();
    expect((await callApi(app, 'GET', `/shops/${BRAND_KEY}`)).statusCode).toBe(404);
  });

  it('syncs on the first session push: the status counts them and the channels follow the local ones', async () => {
    const login = (await callApi(app, 'PUT', '/backend/session', ADMIN_SESSION)).json();

    expect(login).toMatchObject({ connected: true, error: null, brands: 1, schedules: 1 });
    expect(login.synced_at).toEqual(expect.any(String));
    const { items } = (await callApi(app, 'GET', '/shops')).json();
    expect(items.map((row: { key: string }) => row.key)).toEqual(['tiktok_local_one', BRAND_KEY]);
    expect(items[1]).toEqual({
      key: BRAND_KEY,
      platform: 'shopee',
      label: BRAND_NAME,
      source: 'backend',
      channel_id: null,
      status: 'not_checked',
      job_state: 'stopped',
      attempts: 0,
      message: null,
      reason_code: null,
      checked_at: null,
      live_since: null,
      next_check_at: null,
      frame_url: null,
      cookie_set: false,
      title: null,
      live_kind: 'ai',
      live_kind_by: 'schedule',
      cart: null,
      audio: null,
    });
  });

  it("shows today's schedules with a masked session id and no account id, and the on-air one", async () => {
    await loginToFakeBackend(app);

    const detail = (await callApi(app, 'GET', `/shops/${BRAND_KEY}`)).json();

    expect(detail).toMatchObject({
      key: BRAND_KEY,
      source: 'backend',
      config: { platform: 'shopee', name: BRAND_NAME },
      session: null,
      on_air_schedule_id: 'sch-1',
    });
    expect(detail.schedules).toEqual([
      {
        schedule_id: 'sch-1',
        platform: 'shopee',
        scheduled_at: expect.any(String),
        expected_end_at: expect.any(String),
        status: 'waiting',
        status_label: 'Waiting',
        schedule_status: 'scheduled',
        session_id: '•••6655',
      },
    ]);
    expect(JSON.stringify(detail)).not.toContain('private-account');
    expect(JSON.stringify(detail)).not.toContain(SESSION_ID);
  });

  it('decides the live kind of a manual row by the on-air schedule of its brand', async () => {
    backend.data.channels = { items: [tiktokRow('local_one', { brand_id: BRAND_ID })] };
    await loginToFakeBackend(app);

    const row = (await callApi(app, 'GET', '/shops/tiktok_local_one')).json();

    expect(row).toMatchObject({ source: 'manual', live_kind: 'ai', live_kind_by: 'schedule' });
    expect(row.schedules).toEqual([]);
  });

  it('has no on-air schedule when none is within its window', async () => {
    backend.data.board = { items: [boardRow('later', 5 * 60 * MINUTE)] };
    await loginToFakeBackend(app);

    const detail = (await callApi(app, 'GET', `/shops/${BRAND_KEY}`)).json();

    expect(detail.schedules).toHaveLength(1);
    expect(detail.on_air_schedule_id).toBeNull();
  });

  it('only lists the Shopee Open API brands the backend returns for the account', async () => {
    backend.data.brands = [
      { id: BRAND_ID, name: BRAND_NAME, is_connect_shopee: true },
      { id: 'manual-only', name: 'Manual', is_connect_shopee: false },
    ];
    await loginToFakeBackend(app);

    const { items } = (await callApi(app, 'GET', '/shops')).json();

    expect(items).toHaveLength(2);
  });

  it.each([
    ['POST', '/shops'],
    ['PUT', `/shops/${BRAND_KEY}`],
    ['DELETE', `/shops/${BRAND_KEY}`],
  ] as const)('no longer serves %s %s', async (method, path) => {
    await loginToFakeBackend(app);

    expectError(await callApi(app, method, path, {}), 404, 'NOT_FOUND');
  });

  it('POST /backend/sync reads the backend again', async () => {
    await loginToFakeBackend(app);
    backend.data.board = { items: [boardRow('a', -MINUTE), boardRow('b', -2 * MINUTE)] };

    const status = (await callApi(app, 'POST', '/backend/sync')).json();

    expect(status).toMatchObject({ brands: 1, schedules: 2, error: null });
    expect((await callApi(app, 'GET', `/shops/${BRAND_KEY}`)).json().schedules).toHaveLength(2);
  });

  it('keeps the last good rows and reports a masked error when a sync fails', async () => {
    await loginToFakeBackend(app);
    backend.data.failures['/live-monitor/board'] = new BackendRequestError('x', 503, 'down', 30);

    const response = await callApi(app, 'POST', '/backend/sync');

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      brands: 1,
      schedules: 1,
      error: 'Backend trả lỗi HTTP 503: down',
    });
    expect((await callApi(app, 'GET', '/shops')).json().items).toHaveLength(2);
    expect(JSON.stringify(response.json())).not.toContain('access-1');
  });

  it('clears the channels and the counts on DELETE /backend/session, which can be repeated', async () => {
    await loginToFakeBackend(app);

    const status = (await callApi(app, 'DELETE', '/backend/session')).json();
    const again = await callApi(app, 'DELETE', '/backend/session');

    expect(status).toMatchObject({
      connected: false,
      email: '',
      synced_at: null,
      error: null,
      brands: 0,
      schedules: 0,
    });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual({ ...status, api_calls_5m: expect.any(Number) });
    expect((await callApi(app, 'GET', '/shops')).json().items).toHaveLength(1);
    expect((await callApi(app, 'GET', `/shops/${BRAND_KEY}`)).statusCode).toBe(404);
    expectError(await callApi(app, 'POST', '/backend/sync'), 400, 'BACKEND_NOT_CONNECTED');
  });

  it("drops the previous account's channels and syncs when another account is pushed", async () => {
    await loginToFakeBackend(app);
    backend.data.access = { ...ADMIN_ACCESS, user_id: 8, role: 'shop' };
    backend.data.brands = [];
    backend.data.channels = { items: [] };

    const status = (
      await callApi(app, 'PUT', '/backend/session', {
        access_token: 'access-8',
        refresh_token: 'refresh-8',
        email: 'shop@example.com',
      })
    ).json();

    expect(status).toMatchObject({ connected: true, email: 'sh•••@example.com', name: '' });
    expect(status).toMatchObject({ role: 'shop', brands: 0 });
    expect((await callApi(app, 'GET', '/shops')).json().items).toEqual([]);
    expect((await callApi(app, 'GET', `/shops/${BRAND_KEY}`)).statusCode).toBe(404);
    expect(JSON.parse(await readDataFile(dataDir, 'channels.json'))).toEqual({
      user_id: 8,
      items: [],
    });
  });

  it('clears the cached list of another account at once, also when its sync fails', async () => {
    await loginToFakeBackend(app);
    backend.data.access = { ...ADMIN_ACCESS, user_id: 8, role: 'shop' };
    backend.data.failures['/live-qc/channels'] = new BackendRequestError('x', 503, 'down');

    const status = (
      await callApi(app, 'PUT', '/backend/session', {
        access_token: 'access-8',
        refresh_token: 'refresh-8',
      })
    ).json();

    expect(status.error).toBe('Backend trả lỗi HTTP 503: down');
    expect(
      (await callApi(app, 'GET', '/shops')).json().items.map((row: { key: string }) => row.key),
    ).toEqual([BRAND_KEY]);
    expect(JSON.parse(await readDataFile(dataDir, 'channels.json'))).toEqual({
      user_id: 8,
      items: [],
    });
  });

  it('keeps the channel list for the same account after a forget and a new login', async () => {
    await loginToFakeBackend(app);
    await callApi(app, 'DELETE', '/backend/session');
    backend.data.failures['/live-qc/channels'] = new BackendRequestError('x', 503, 'down');

    await loginToFakeBackend(app);

    const { items } = (await callApi(app, 'GET', '/shops')).json();
    expect(items.map((row: { key: string }) => row.key)).toEqual(['tiktok_local_one', BRAND_KEY]);
  });

  it('writes the list and its owner to channels.json after a sync', async () => {
    backend.data.channels = { items: [tiktokRow('fresh_one')] };

    await loginToFakeBackend(app);

    expect(JSON.parse(await readDataFile(dataDir, 'channels.json'))).toEqual(
      channelsFile([tiktokRow('fresh_one')]),
    );
  });

  it('keeps the last good list when a sync fails on the channel read', async () => {
    await loginToFakeBackend(app);
    backend.data.channels = { items: [tiktokRow('fresh_one')] };
    backend.data.failures['/live-qc/channels'] = new BackendRequestError('x', 503, 'down');

    await callApi(app, 'POST', '/backend/sync');

    const { items } = (await callApi(app, 'GET', '/shops')).json();
    expect(items.map((row: { key: string }) => row.key)).toEqual(['tiktok_local_one', BRAND_KEY]);
  });

  it('swaps in newer tokens of the same account without syncing again, and reads with them', async () => {
    await loginToFakeBackend(app);
    backend.request.mockClear();
    const paths = (): string[] =>
      backend.request.mock.calls.map(([, url]) => new URL(url as string).pathname);

    const same = await callApi(app, 'PUT', '/backend/session', ADMIN_SESSION);
    const newer = { access_token: 'access-2', refresh_token: 'refresh-2' };
    const swapped = (await callApi(app, 'PUT', '/backend/session', newer)).json();

    expect(same.statusCode).toBe(200);
    expect(paths()).toEqual(['/api/v1/auth/me/access']);
    expect(swapped).toMatchObject({ connected: true, email: 'ad•••@example.com', brands: 1 });
    await callApi(app, 'POST', '/backend/sync');
    expect(backend.request.mock.calls.at(-1)?.[2]).toMatchObject({ token: 'access-2' });
  });

  it.each([
    ['a line break in a token', { ...ADMIN_SESSION, access_token: 'access\r\nX-Evil: 1' }],
    ['a space in a token', { ...ADMIN_SESSION, refresh_token: 'Bearer refresh' }],
    ['a non-ASCII token', { ...ADMIN_SESSION, access_token: 'truy-cập' }],
    ['a token over 4096 characters', { ...ADMIN_SESSION, access_token: 'a'.repeat(4097) }],
    ['an email over 256 characters', { ...ADMIN_SESSION, email: 'e'.repeat(257) }],
  ])('answers 400 BAD_REQUEST without calling the backend for %s', async (_case, body) => {
    backend.request.mockClear();

    expectError(await callApi(app, 'PUT', '/backend/session', body), 400, 'BAD_REQUEST');

    expect(backend.request).not.toHaveBeenCalled();
  });

  it('answers 400 BACKEND_SESSION_REJECTED for a refused token and stays disconnected', async () => {
    backend.data.failures['/auth/me/access'] = new BackendRequestError('x', 401);

    expectError(
      await callApi(app, 'PUT', '/backend/session', ADMIN_SESSION),
      400,
      'BACKEND_SESSION_REJECTED',
    );
    expect((await callApi(app, 'GET', '/backend/status')).json().connected).toBe(false);
    expect(backend.request).toHaveBeenCalledTimes(1);
  });

  it('refuses a session over plain http to another machine without calling it', async () => {
    await app.close();
    app = await createTestApp({
      dataDir,
      backendHttp: backend,
      backendUrl: 'http://10.0.0.5:8000',
    });

    const response = await callApi(app, 'PUT', '/backend/session', ADMIN_SESSION);

    expectError(response, 400, 'BACKEND_LOGIN_FAILED');
    expect(response.json().detail).toContain('https://');
    expect(backend.request).not.toHaveBeenCalled();
  });

  it('ends the session and sends the operator to the admin when the refresh is refused', async () => {
    await loginToFakeBackend(app);
    backend.data.failures['/brands'] = new BackendRequestError('x', 401);
    backend.data.failures['/auth/refresh'] = new BackendRequestError('x', 401);

    const status = (await callApi(app, 'POST', '/backend/sync')).json();

    expect(status).toMatchObject({ connected: false, email: '', brands: 0 });
    expect(status.error).toBe(ErrorMessage.backendSessionEnded);
    expect((await callApi(app, 'GET', '/shops')).json().items).toHaveLength(1);
    backend.data.failures = {};
    await loginToFakeBackend(app);
    expect((await callApi(app, 'GET', '/shops')).json().items).toHaveLength(2);
  });

  it.each(['/backend/login', '/backend/logout'])('no longer serves POST %s', async (path) => {
    expectError(await callApi(app, 'POST', path, ADMIN_SESSION), 404, 'NOT_FOUND');
  });

  it('still takes the session when the first sync fails, and says so in the status', async () => {
    backend.data.failures['/brands'] = new BackendRequestError('x', 500);

    const login = await callApi(app, 'PUT', '/backend/session', ADMIN_SESSION);

    expect(login.statusCode).toBe(200);
    expect(login.json()).toMatchObject({ connected: true, brands: 0, error: expect.any(String) });
  });
});
