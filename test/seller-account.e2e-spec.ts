import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { SellerCenterUnavailableError } from '../src/modules/shopee/errors/seller-center-unavailable.error';
import { SellerAccount } from '../src/modules/shopee/models/seller-account.model';
import { channelsFile, shopeeRow } from './helpers/channel-rows';
import { createTestApp } from './helpers/create-test-app';
import { createDataDir, readDataFile, removeDataDir } from './helpers/data-dir';
import { fakeBackend, loginToFakeBackend } from './helpers/fake-backend';
import { callApi, expectError } from './helpers/http';

const SECRET = 'hunter2-secret-session';
const ACCOUNT: SellerAccount = { user_id: 500, shop_id: 600, username: 'new.seller' };
const OTHER_COOKIES = { '61924024': 'SPC_SC_SESSION=old' };

describe('POST /shopee/seller-account (e2e)', () => {
  let app: NestFastifyApplication;
  let dataDir: string;
  const account = jest.fn<Promise<SellerAccount | null>, [string]>();
  const backend = fakeBackend({ channels: { items: [shopeeRow(500, 'New Seller')] } });

  beforeEach(async () => {
    account.mockReset().mockResolvedValue(ACCOUNT);
    backend.request.mockClear();
    dataDir = await createDataDir({
      'channels.json': channelsFile([shopeeRow(500, 'New Seller')]),
      'shopee_cookies.json': OTHER_COOKIES,
    });
    app = await createTestApp({ dataDir, sellerCenter: { account }, backendHttp: backend });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await app.close();
    await removeDataDir(dataDir);
  });

  const post = (cookie: string): ReturnType<typeof callApi> =>
    callApi(app, 'POST', '/shopee/seller-account', { cookie });
  const storedCookies = async (): Promise<Record<string, unknown>> =>
    JSON.parse(await readDataFile(dataDir, 'shopee_cookies.json'));

  it('checks the cookie with Seller Center, stores only SPC_SC_SESSION by user id and returns the account', async () => {
    const response = await post(`cookie: a=1; SPC_SC_SESSION=${SECRET}; b=2`);

    expect(response.statusCode).toBe(201);
    expect(response.json()).toEqual({
      user_id: 500,
      shop_id: 600,
      username: 'new.seller',
      name: 'new.seller',
    });
    expect(account).toHaveBeenCalledWith(`SPC_SC_SESSION=${SECRET}`);
    expect(await storedCookies()).toEqual({ ...OTHER_COOKIES, '500': `SPC_SC_SESSION=${SECRET}` });
    expect(response.body).not.toContain(SECRET);
  });

  it('names the account by its user id when Seller Center gives no username', async () => {
    account.mockResolvedValue({ ...ACCOUNT, shop_id: null, username: '' });

    expect((await post('SPC_SC_SESSION=x')).json()).toEqual({
      user_id: 500,
      shop_id: null,
      username: '',
      name: '500',
    });
  });

  it('replaces an expired cookie of the same user id, and the manual row then shows cookie_set', async () => {
    expect((await callApi(app, 'GET', '/shops/shopee_500')).json().cookie_set).toBe(false);

    await post('SPC_SC_SESSION=expired-one');
    await post('SPC_SC_SESSION=fresh-one');

    expect((await storedCookies())['500']).toBe('SPC_SC_SESSION=fresh-one');
    expect((await callApi(app, 'GET', '/shops/shopee_500')).json().cookie_set).toBe(true);
  });

  it.each([
    ['a cookie without SPC_SC_SESSION', 'SPC_EC=1'],
    ['a cookie value outside printable ASCII', 'SPC_SC_SESSION=aĀb'],
    ['a cookie over 4096 characters', `SPC_SC_SESSION=${'a'.repeat(4096)}`],
  ])('rejects %s with BAD_REQUEST and stores nothing', async (_case, cookie) => {
    expectError(await post(cookie), 400, 'BAD_REQUEST');

    expect(await storedCookies()).toEqual(OTHER_COOKIES);
  });

  it('rejects an empty or missing cookie and a foreign field with BAD_REQUEST', async () => {
    expectError(await post(''), 400, 'BAD_REQUEST');
    expectError(await callApi(app, 'POST', '/shopee/seller-account', {}), 400, 'BAD_REQUEST');
    expectError(
      await callApi(app, 'POST', '/shopee/seller-account', {
        cookie: 'SPC_SC_SESSION=x',
        user_id: 1,
      }),
      400,
      'BAD_REQUEST',
    );
  });

  it('refuses a cookie Seller Center rejects with BAD_REQUEST and stores nothing', async () => {
    account.mockResolvedValue(null);

    const response = await post(`SPC_SC_SESSION=${SECRET}`);

    expectError(response, 400, 'BAD_REQUEST');
    expect(response.json().detail).not.toContain(SECRET);
    expect(await storedCookies()).toEqual(OTHER_COOKIES);
  });

  it('maps an unreachable Seller Center to 502 SELLER_CENTER_UNAVAILABLE and stores nothing', async () => {
    account.mockRejectedValue(new SellerCenterUnavailableError('fetch failed'));

    expectError(await post('SPC_SC_SESSION=x'), 502, 'SELLER_CENTER_UNAVAILABLE');

    expect(await storedCookies()).toEqual(OTHER_COOKIES);
  });

  it('answers COOKIES_FILE_UNREADABLE and never overwrites a cookie file it cannot read', async () => {
    await writeFile(join(dataDir, 'shopee_cookies.json'), '{', 'utf8');

    expectError(await post('SPC_SC_SESSION=x'), 500, 'COOKIES_FILE_UNREADABLE');

    expect(await readDataFile(dataDir, 'shopee_cookies.json')).toBe('{');
  });

  it('never logs the cookie nor sends it to the backend', async () => {
    const logged: string[] = [];
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) {
      (jest.spyOn(Logger.prototype, level) as jest.SpyInstance).mockImplementation(
        (message: unknown) => {
          logged.push(String(message));
        },
      );
    }
    await loginToFakeBackend(app);
    account.mockRejectedValueOnce(
      new SellerCenterUnavailableError('down', { cause: new Error(`SPC_SC_SESSION=${SECRET}`) }),
    );

    await post(`SPC_SC_SESSION=${SECRET}`);
    await post(`SPC_SC_SESSION=${SECRET}`);
    await callApi(app, 'POST', '/backend/sync');

    expect(logged.join('\n')).not.toContain(SECRET);
    expect(JSON.stringify(backend.request.mock.calls)).not.toContain(SECRET);
  });

  it.each([
    ['POST', '/shops'],
    ['PUT', '/shops/tiktok_a'],
    ['DELETE', '/shops/tiktok_a'],
  ] as const)('no longer serves %s %s', async (method, path) => {
    expectError(
      await callApi(app, method, path, { platform: 'tiktok', username: 'a' }),
      404,
      'NOT_FOUND',
    );
  });
});
